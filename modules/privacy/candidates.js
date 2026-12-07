"use strict";

import { canonicalizeIp } from "../ip/validation.js";
import { classifyHost } from "./ip-scope.js";

function normalizeAddress(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^\[|\]$/g, "");
}

function parseCandidateString(raw) {
  const tokens = raw.trim().split(/\s+/);
  if (tokens.length < 8 || !tokens[0].startsWith("candidate:")) return null;

  const address = normalizeAddress(tokens[4]);
  const port = Number(tokens[5]);
  const typIndex = tokens.indexOf("typ");
  const type = typIndex >= 0 ? tokens[typIndex + 1] : null;
  if (!address || !type) return null;

  const relatedAddressIndex = tokens.indexOf("raddr");
  const relatedPortIndex = tokens.indexOf("rport");

  return {
    address,
    port: Number.isFinite(port) ? port : null,
    type,
    protocol: tokens[2] ?? null,
    foundation: tokens[0].slice("candidate:".length) || null,
    component: tokens[1] ?? null,
    priority: Number.isFinite(Number(tokens[3])) ? Number(tokens[3]) : null,
    relatedAddress:
      relatedAddressIndex >= 0 ? normalizeAddress(tokens[relatedAddressIndex + 1]) : null,
    relatedPort:
      relatedPortIndex >= 0 && Number.isFinite(Number(tokens[relatedPortIndex + 1]))
        ? Number(tokens[relatedPortIndex + 1])
        : null,
    raw
  };
}

/**
 * Parses an RTCIceCandidateInit (or an RTCIceCandidate) into the small,
 * serializable subset used by the privacy dashboard. The browser's structured
 * fields are preferred; the SDP candidate line is used as a fallback.
 */
export function parseIceCandidate(candidate) {
  if (!candidate) return null;

  if (typeof candidate === "string") {
    const parsed = parseCandidateString(candidate);
    if (!parsed) return null;
    return decorateCandidate(parsed);
  }

  if (typeof candidate !== "object") return null;

  const fromString =
    typeof candidate.candidate === "string" ? parseCandidateString(candidate.candidate) : null;
  const address = normalizeAddress(candidate.address ?? fromString?.address ?? "");
  const type = candidate.type ?? fromString?.type ?? null;
  if (!address || !type) return null;

  const port = Number(candidate.port ?? fromString?.port);
  const relatedAddress = normalizeAddress(
    candidate.relatedAddress ?? fromString?.relatedAddress ?? ""
  );
  const relatedPort = Number(candidate.relatedPort ?? fromString?.relatedPort);

  return decorateCandidate({
    address,
    port: Number.isFinite(port) ? port : null,
    type,
    protocol: candidate.protocol ?? fromString?.protocol ?? null,
    foundation: candidate.foundation ?? fromString?.foundation ?? null,
    component: candidate.component ?? fromString?.component ?? null,
    priority: Number.isFinite(Number(candidate.priority))
      ? Number(candidate.priority)
      : fromString?.priority ?? null,
    relatedAddress: relatedAddress || null,
    relatedPort: Number.isFinite(relatedPort) ? relatedPort : null,
    raw: typeof candidate.candidate === "string" ? candidate.candidate : null
  });
}

function decorateCandidate(candidate) {
  const classified = classifyHost(candidate.address);
  const canonical = canonicalizeIp(classified.address) ?? classified.address;
  return {
    ...candidate,
    family: classified.family,
    scope: classified.scope,
    scopeReason: classified.reason,
    canonicalAddress: canonical,
    isPublic: classified.scope === "public",
    isMdns: classified.scope === "mdns"
  };
}

function candidateKey(candidate) {
  return `${candidate.type}:${candidate.family ?? "host"}:${candidate.canonicalAddress}`;
}

export function summarizeCandidates(candidates) {
  const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
  const seen = new Set();
  const unique = [];
  for (const candidate of list) {
    const key = candidateKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(candidate);
  }

  const byType = {};
  for (const candidate of unique) {
    byType[candidate.type] = (byType[candidate.type] ?? 0) + 1;
  }

  return {
    candidates: unique,
    publicCandidates: unique.filter((candidate) => candidate.isPublic),
    privateCandidates: unique.filter(
      (candidate) =>
        !candidate.isPublic && !candidate.isMdns && candidate.scope !== "invalid"
    ),
    mdnsCandidates: unique.filter((candidate) => candidate.isMdns),
    invalidCandidates: unique.filter((candidate) => candidate.scope === "invalid"),
    byType
  };
}

export function candidateTypeLabel(type) {
  const labels = {
    host: "Host",
    srflx: "Server reflexive",
    prflx: "Peer reflexive",
    relay: "Relay"
  };
  return labels[type] ?? (typeof type === "string" ? type : "Unknown");
}

export function candidateAddressForDisplay(candidate) {
  if (!candidate) return "—";
  if (candidate.isPublic) return candidate.address;
  if (candidate.isMdns) return "mDNS host address";
  if (candidate.family === "ipv4") return `private IPv4 (${candidate.scopeReason})`;
  if (candidate.family === "ipv6") return `private IPv6 (${candidate.scopeReason})`;
  return `non-public address (${candidate.scopeReason})`;
}

"use strict";

import { canonicalizeIp } from "../ip/validation.js";
import { CHANGE_STATUS } from "./constants.js";

const IP_CHANGE_VALUES = new Set(["unchanged", "added", "removed", "changed"]);
const PROVIDER_CHANGE_VALUES = new Set(["unchanged", "added", "changed"]);

function cleanText(value, maxLength = 200) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? null : cleaned.slice(0, maxLength);
}

function compareIp(previous, current) {
  const before = canonicalizeIp(previous);
  const after = canonicalizeIp(current);

  if (!before && !after) return "unchanged";
  if (!before && after) return "added";
  if (before && !after) return "removed";
  return before === after ? "unchanged" : "changed";
}

function compareProvider(previous, current) {
  const before = cleanText(previous);
  const after = cleanText(current);

  // A temporary provider failure must not look like the ISP/ASN was removed.
  if (!after) return "unchanged";
  if (!before) return "added";
  return before.toUpperCase() === after.toUpperCase() ? "unchanged" : "changed";
}

function changed(value) {
  return value !== "unchanged";
}

export function deriveChangeStatus(changes, { initial = false } = {}) {
  if (initial) return CHANGE_STATUS.INITIAL;

  const ipv4 = changed(changes.ipv4);
  const ipv6 = changed(changes.ipv6);
  const isp = changed(changes.isp);
  const asn = changed(changes.asn);

  if (!ipv4 && !ipv6 && !isp && !asn) return CHANGE_STATUS.UNCHANGED;
  if (ipv4 && ipv6 && !isp && !asn) return CHANGE_STATUS.IP_BOTH_CHANGED;
  if (ipv4 && !ipv6 && !isp && !asn) {
    return changes.ipv4 === "removed"
      ? CHANGE_STATUS.IPV4_UNAVAILABLE
      : CHANGE_STATUS.IPV4_CHANGED;
  }
  if (ipv6 && !ipv4 && !isp && !asn) {
    if (changes.ipv6 === "added") return CHANGE_STATUS.IPV6_AVAILABLE;
    if (changes.ipv6 === "removed") return CHANGE_STATUS.IPV6_UNAVAILABLE;
    return CHANGE_STATUS.IPV6_CHANGED;
  }
  if (!ipv4 && !ipv6 && isp && !asn) return CHANGE_STATUS.ISP_CHANGED;
  if (!ipv4 && !ipv6 && !isp && asn) return CHANGE_STATUS.ASN_CHANGED;
  return CHANGE_STATUS.MULTIPLE_CHANGES;
}

function ipSummary(label, status, previous, current) {
  if (status === "added") return `${label} added: ${current}`;
  if (status === "removed") return `${label} removed (was ${previous})`;
  if (status === "changed") return `${label} changed: ${previous} → ${current}`;
  return null;
}

function providerSummary(label, status, previous, current) {
  if (status === "added") return `${label} recorded: ${current}`;
  if (status === "changed") return `${label} changed: ${previous} → ${current}`;
  return null;
}

/**
 * Compares a new observation with the newest recorded observation. Provider
 * values are only considered changed when both sides are known; a failed
 * intelligence lookup therefore cannot create an "ISP removed" event.
 */
export function compareObservations(previous, current) {
  const initial = !previous;
  const before = previous ?? {};
  const after = current ?? {};

  const changes = {
    ipv4: compareIp(before.ipv4, after.ipv4),
    ipv6: compareIp(before.ipv6, after.ipv6),
    isp: compareProvider(before.isp, after.isp),
    asn: compareProvider(before.asn, after.asn)
  };

  const summary = [
    ipSummary("IPv4", changes.ipv4, before.ipv4, after.ipv4),
    ipSummary("IPv6", changes.ipv6, before.ipv6, after.ipv6),
    providerSummary("ISP", changes.isp, before.isp, after.isp),
    providerSummary("ASN", changes.asn, before.asn, after.asn)
  ].filter(Boolean);

  return {
    initial,
    changes,
    changeStatus: deriveChangeStatus(changes, { initial }),
    changed: Object.values(changes).some(changed),
    summary
  };
}

export function normalizeChanges(raw) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const ipv4 = IP_CHANGE_VALUES.has(input.ipv4) ? input.ipv4 : "unchanged";
  const ipv6 = IP_CHANGE_VALUES.has(input.ipv6) ? input.ipv6 : "unchanged";
  const isp = PROVIDER_CHANGE_VALUES.has(input.isp) ? input.isp : "unchanged";
  const asn = PROVIDER_CHANGE_VALUES.has(input.asn) ? input.asn : "unchanged";
  return { ipv4, ipv6, isp, asn };
}

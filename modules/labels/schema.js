"use strict";

import { normalizeAsn } from "../intelligence/normalize.js";
import {
  cidrToRange,
  isIpv4InPrefix,
  isIpv6InPrefix,
  parseIp
} from "../network-tools/ip-math.js";

export const NETWORK_LABEL_TYPES = Object.freeze(["asn", "prefix"]);
export const MAX_NETWORK_LABELS = 50;
export const MAX_NETWORK_LABEL_NAME = 40;

function cleanText(value, maxLength) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? null : cleaned.slice(0, maxLength);
}

/**
 * Canonicalizes the matcher value. ASN labels use `AS12345`; prefix labels use
 * the network-aligned CIDR form, so `203.0.113.7/24` becomes `203.0.113.0/24`.
 */
export function normalizeNetworkLabelValue(type, value) {
  if (type === "asn") return normalizeAsn(value);
  if (type === "prefix") {
    const range = cidrToRange(typeof value === "string" ? value.trim() : value);
    return range?.cidr ?? null;
  }
  return null;
}

export function normalizeNetworkLabel(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const id = cleanText(raw.id, 100);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) return null;

  const name = cleanText(raw.name, MAX_NETWORK_LABEL_NAME);
  if (!name) return null;

  const type = NETWORK_LABEL_TYPES.includes(raw.type) ? raw.type : null;
  if (!type) return null;

  const value = normalizeNetworkLabelValue(type, raw.value);
  if (!value) return null;

  return { id, name, type, value };
}

/**
 * Validates a label list and removes duplicate IDs and duplicate matchers. A
 * matcher may only point at one label, which keeps popup/history badges
 * unambiguous.
 */
export function normalizeNetworkLabels(raw) {
  if (!Array.isArray(raw)) return [];
  const labels = [];
  const ids = new Set();
  const matchers = new Set();

  for (const item of raw) {
    if (labels.length >= MAX_NETWORK_LABELS) break;
    const label = normalizeNetworkLabel(item);
    if (!label || ids.has(label.id)) continue;
    const matcher = `${label.type}:${label.value}`;
    if (matchers.has(matcher)) continue;
    ids.add(label.id);
    matchers.add(matcher);
    labels.push(label);
  }

  return labels;
}

export function mergeNetworkLabels(current, imported) {
  return normalizeNetworkLabels([...normalizeNetworkLabels(current), ...(Array.isArray(imported) ? imported : [])]);
}

function prefixContains(prefix, observation) {
  const range = cidrToRange(prefix);
  if (!range) return false;
  const base = parseIp(range.startAddress);
  if (!base) return false;

  const candidates = [
    ["ipv4", observation.ipv4],
    ["ipv6", observation.ipv6]
  ];
  for (const [family, address] of candidates) {
    if (family !== range.family) continue;
    const parsed = parseIp(address);
    if (!parsed || parsed.family !== range.family) continue;
    if (range.family === "ipv4" && isIpv4InPrefix(parsed.value, base.value, range.prefix)) {
      return true;
    }
    if (range.family === "ipv6" && isIpv6InPrefix(parsed.value, base.value, range.prefix)) {
      return true;
    }
  }
  return false;
}

export function networkLabelMatches(label, observation = {}) {
  const normalized = normalizeNetworkLabel(label);
  if (!normalized) return false;
  if (normalized.type === "asn") {
    return normalizeAsn(observation.asn) === normalized.value;
  }
  return prefixContains(normalized.value, observation);
}

/**
 * Returns the label definitions that match an address/intelligence snapshot.
 * Matching is independent for ASN and prefixes, so an unavailable provider does
 * not hide a prefix label.
 */
export function matchNetworkLabels(labels, observation = {}) {
  return normalizeNetworkLabels(labels).filter((label) => networkLabelMatches(label, observation));
}

export function networkLabelNames(labels, observation = {}) {
  return matchNetworkLabels(labels, observation).map((label) => label.name);
}

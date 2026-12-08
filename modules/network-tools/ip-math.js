"use strict";

import { canonicalizeIp, classifyIp, isValidIPv4, isValidIPv6 } from "../ip/validation.js";

const IPV4_BITS = 32;
const IPV6_BITS = 128;

export { IPV4_BITS, IPV6_BITS };

/**
 * Parses a validated dotted-quad IPv4 address into an unsigned 32-bit number.
 */
export function parseIPv4(value) {
  if (!isValidIPv4(value)) return null;
  return value
    .split(".")
    .reduce((accumulator, octet) => ((accumulator * 256) + Number(octet)) >>> 0, 0) >>> 0;
}

export function formatIPv4(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return null;
  const unsigned = value >>> 0;
  return [
    unsigned >>> 24,
    (unsigned >>> 16) & 0xff,
    (unsigned >>> 8) & 0xff,
    unsigned & 0xff
  ].join(".");
}

/**
 * Parses an IPv6 address into a 128-bit BigInt. The existing validator handles
 * compression, embedded IPv4 tails and strict syntax before this conversion.
 */
export function parseIPv6(value) {
  if (!isValidIPv6(value)) return null;
  const canonical = canonicalizeIp(value);
  if (!canonical) return null;

  const groups = canonical.split(":");
  if (groups.length !== 8) return null;

  let result = 0n;
  for (const group of groups) {
    result = (result << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return result;
}

/**
 * Formats a 128-bit value in RFC 5952 style: lowercase, no leading zeros and
 * the longest zero run compressed (leftmost run on a tie).
 */
export function formatIPv6(value) {
  if (typeof value !== "bigint" || value < 0n || value >= (1n << 128n)) return null;

  const groups = [];
  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    groups.push(Number((value >> shift) & 0xffffn).toString(16));
  }

  let bestStart = -1;
  let bestLength = 0;
  for (let index = 0; index < groups.length; index += 1) {
    if (groups[index] !== "0") continue;
    let end = index;
    while (end < groups.length && groups[end] === "0") end += 1;
    const length = end - index;
    if (length > bestLength && length >= 2) {
      bestStart = index;
      bestLength = length;
    }
    index = end - 1;
  }

  if (bestStart === -1) return groups.join(":");
  const left = groups.slice(0, bestStart).join(":");
  const right = groups.slice(bestStart + bestLength).join(":");
  if (left === "" && right === "") return "::";
  if (left === "") return `::${right}`;
  if (right === "") return `${left}::`;
  return `${left}::${right}`;
}

/**
 * Parses either family into a comparable numeric value.
 */
export function parseIp(value) {
  const family = classifyIp(value);
  if (family === "ipv4") {
    const number = parseIPv4(value);
    return number === null ? null : { family, value: number, text: formatIPv4(number) };
  }
  if (family === "ipv6") {
    const number = parseIPv6(value);
    return number === null ? null : { family, value: number, text: formatIPv6(number) };
  }
  return null;
}

export function prefixToMask(prefix) {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  if (prefix === 0) return 0;
  return (0xffffffff << (32 - prefix)) >>> 0;
}

export function maskToPrefix(mask) {
  if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) return null;
  const binary = (mask >>> 0).toString(2).padStart(32, "0");
  if (!/^1*0*$/.test(binary)) return null;
  return binary.indexOf("0") === -1 ? 32 : binary.indexOf("0");
}

export function wildcardFromMask(mask) {
  if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) return null;
  return (~mask) >>> 0;
}

/**
 * Accepts "24", "/24" or "255.255.255.0" and returns a validated mask object.
 */
export function parseIPv4Mask(value) {
  if (typeof value === "number") value = String(value);
  if (typeof value !== "string") return null;

  const text = value.trim();
  if (text === "") return null;

  const prefixMatch = /^\/?([0-9]{1,2})$/.exec(text);
  if (prefixMatch) {
    const prefix = Number(prefixMatch[1]);
    const mask = prefixToMask(prefix);
    if (mask === null) return null;
    const wildcard = wildcardFromMask(mask);
    return {
      prefix,
      mask,
      wildcard,
      dotted: formatIPv4(mask),
      wildcardDotted: formatIPv4(wildcard)
    };
  }

  const mask = parseIPv4(text);
  if (mask === null) return null;
  const prefix = maskToPrefix(mask);
  if (prefix === null) return null;
  const wildcard = wildcardFromMask(mask);
  return {
    prefix,
    mask,
    wildcard,
    dotted: formatIPv4(mask),
    wildcardDotted: formatIPv4(wildcard)
  };
}

export function isIpv4InPrefix(value, base, prefix) {
  const mask = prefixToMask(prefix);
  if (mask === null) return false;
  return ((value & mask) >>> 0) === ((base & mask) >>> 0);
}

export function isIpv6InPrefix(value, base, prefix) {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) return false;
  if (typeof value !== "bigint" || typeof base !== "bigint") return false;
  if (prefix === 0) return true;
  const shift = 128n - BigInt(prefix);
  return (value >> shift) === (base >> shift);
}

/**
 * Converts a CIDR to its two endpoint addresses. IPv4 and IPv6 are supported.
 */
export function cidrToRange(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const slash = text.lastIndexOf("/");
  if (slash <= 0 || slash === text.length - 1) return null;

  const address = text.slice(0, slash);
  const prefixText = text.slice(slash + 1);
  if (!/^[0-9]{1,3}$/.test(prefixText)) return null;
  const prefix = Number(prefixText);

  if (isValidIPv4(address)) {
    if (prefix < 0 || prefix > 32) return null;
    const ip = parseIPv4(address);
    const mask = prefixToMask(prefix);
    if (ip === null || mask === null) return null;
    const start = (ip & mask) >>> 0;
    const size = 2 ** (32 - prefix);
    const end = (start + size - 1) >>> 0;
    return {
      family: "ipv4",
      prefix,
      network: formatIPv4(start),
      startAddress: formatIPv4(start),
      endAddress: formatIPv4(end),
      cidr: `${formatIPv4(start)}/${prefix}`
    };
  }

  if (isValidIPv6(address)) {
    if (prefix < 0 || prefix > 128) return null;
    const ip = parseIPv6(address);
    if (ip === null) return null;
    const shift = 128n - BigInt(prefix);
    const start = prefix === 0 ? 0n : (ip >> shift) << shift;
    const end = prefix === 0 ? (1n << 128n) - 1n : start + (1n << shift) - 1n;
    return {
      family: "ipv6",
      prefix,
      network: formatIPv6(start),
      startAddress: formatIPv6(start),
      endAddress: formatIPv6(end),
      cidr: `${formatIPv6(start)}/${prefix}`
    };
  }

  return null;
}

/**
 * Returns the DNS reverse lookup name for a valid IPv4 or IPv6 address.
 */
export function reverseDnsName(value) {
  const parsed = parseIp(value);
  if (!parsed) return null;

  if (parsed.family === "ipv4") {
    return `${value.split(".").reverse().join(".")}.in-addr.arpa`;
  }

  const canonical = canonicalizeIp(value);
  const hex = canonical
    .split(":")
    .map((group) => group.padStart(4, "0"))
    .join("");
  return `${hex.split("").reverse().join(".")}.ip6.arpa`;
}

export function ipFamily(value) {
  return classifyIp(value);
}

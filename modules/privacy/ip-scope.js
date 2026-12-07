"use strict";

import { canonicalizeIp, classifyIp, isValidIPv4 } from "../ip/validation.js";

function ipv4Octets(value) {
  if (!isValidIPv4(value)) return null;
  return value.split(".").map(Number);
}

function ipv4Result(value, scope, reason) {
  return { address: value, family: "ipv4", scope, reason };
}

function ipv6Result(value, scope, reason) {
  return { address: value, family: "ipv6", scope, reason };
}

/**
 * Classifies an IPv4 address into a scope useful to privacy diagnostics.
 *
 * "public" means globally routable according to the special-purpose registries
 * used here. "private" keeps RFC1918 and other non-public operational ranges
 * separate from loopback, link-local, multicast and documentation ranges.
 */
function classifyIPv4(value) {
  const octets = ipv4Octets(value);
  if (!octets) return null;
  const [a, b, c] = octets;

  if (a === 0) return ipv4Result(value, "reserved", "this-network");
  if (a === 10) return ipv4Result(value, "private", "RFC1918");
  if (a === 100 && b >= 64 && b <= 127) {
    return ipv4Result(value, "private", "carrier-grade NAT");
  }
  if (a === 127) return ipv4Result(value, "local", "loopback");
  if (a === 169 && b === 254) return ipv4Result(value, "local", "link-local");
  if (a === 172 && b >= 16 && b <= 31) return ipv4Result(value, "private", "RFC1918");
  if (a === 192 && b === 168) return ipv4Result(value, "private", "RFC1918");
  if (a === 192 && b === 0 && c === 0) return ipv4Result(value, "reserved", "IETF protocol");
  if (a === 192 && b === 0 && c === 2) {
    return ipv4Result(value, "reserved", "documentation");
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return ipv4Result(value, "reserved", "benchmarking");
  }
  if (a === 198 && b === 51 && c === 100) {
    return ipv4Result(value, "reserved", "documentation");
  }
  if (a === 203 && b === 0 && c === 113) {
    return ipv4Result(value, "reserved", "documentation");
  }
  if (a === 192 && b === 88 && c === 99) {
    return ipv4Result(value, "reserved", "6to4 relay anycast");
  }
  if (a >= 224 && a <= 239) return ipv4Result(value, "multicast", "multicast");
  if (a >= 240) return ipv4Result(value, "reserved", "reserved");
  if (a === 255 && b === 255 && c === 255) {
    return ipv4Result(value, "reserved", "limited broadcast");
  }

  return ipv4Result(value, "public", "globally routable");
}

function ipv6Groups(value) {
  const canonical = canonicalizeIp(value);
  if (!canonical) return null;
  return canonical.split(":").map((group) => Number.parseInt(group, 16));
}

function groupBits(groups, start, end) {
  let value = 0n;
  for (let index = start; index <= end; index += 1) {
    value = (value << 16n) | BigInt(groups[index] ?? 0);
  }
  return value;
}

function classifyIPv6(value) {
  const groups = ipv6Groups(value);
  if (!groups) return null;

  // IPv4-mapped addresses are classified using their embedded IPv4 address so
  // a public IPv4 mapped form is not mistaken for a new IPv6 exposure.
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const embedded = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    const classified = classifyIPv4(embedded);
    return classified
      ? { ...classified, address: value, family: "ipv6", embeddedAddress: embedded }
      : ipv6Result(value, "reserved", "IPv4-mapped address");
  }

  if (groups.every((group) => group === 0)) {
    return ipv6Result(value, "reserved", "unspecified");
  }
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) {
    return ipv6Result(value, "local", "loopback");
  }
  if ((groups[0] & 0xffc0) === 0xfe80) {
    return ipv6Result(value, "local", "link-local");
  }
  if ((groups[0] & 0xfe00) === 0xfc00) {
    return ipv6Result(value, "private", "unique-local");
  }
  if ((groups[0] & 0xff00) === 0xff00) {
    return ipv6Result(value, "multicast", "multicast");
  }
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) {
    return ipv6Result(value, "reserved", "documentation");
  }
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return ipv6Result(value, "reserved", "discard-only");
  }
  if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) {
    return ipv6Result(value, "reserved", "ORCHID");
  }
  if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0020) {
    return ipv6Result(value, "reserved", "ORCHIDv2");
  }

  // The deprecated site-local prefix is not globally routable.
  if ((groups[0] & 0xffc0) === 0xfec0) {
    return ipv6Result(value, "private", "site-local");
  }

  // 6to4 and Teredo addresses are globally routed tunnels. They can still be
  // privacy-relevant, but they are not private addresses.
  if (groups[0] === 0x2002) {
    return ipv6Result(value, "public", "6to4 tunnel");
  }
  if (groups[0] === 0x2001 && groups[1] === 0) {
    return ipv6Result(value, "public", "Teredo tunnel");
  }

  return ipv6Result(value, "public", "globally routable");
}

/**
 * Returns a classified address object, or an "invalid" result. Hostnames such
 * as WebRTC mDNS `.local` candidates are handled separately by classifyHost.
 */
export function classifyAddress(value) {
  const kind = classifyIp(value);
  if (kind === "ipv4") return classifyIPv4(value);
  if (kind === "ipv6") return classifyIPv6(value);
  return { address: typeof value === "string" ? value : "", family: null, scope: "invalid", reason: "not an IP address" };
}

export function isPublicAddress(value) {
  return classifyAddress(value).scope === "public";
}

export function isPrivateAddress(value) {
  const scope = classifyAddress(value).scope;
  return scope === "private" || scope === "local" || scope === "reserved";
}

export function classifyHost(value) {
  if (typeof value !== "string") {
    return { address: "", family: null, scope: "invalid", reason: "not a host" };
  }

  const host = value.trim().replace(/^\[|\]$/g, "");
  if (host.toLowerCase().endsWith(".local")) {
    return { address: host, family: null, scope: "mdns", reason: "mDNS host candidate" };
  }

  return classifyAddress(host);
}

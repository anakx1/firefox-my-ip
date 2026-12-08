"use strict";

import { classifyIp } from "../ip/validation.js";
import {
  formatIPv4,
  formatIPv6,
  isIpv4InPrefix,
  isIpv6InPrefix,
  parseIPv4,
  parseIPv6
} from "./ip-math.js";

export const CLASSIFICATIONS = Object.freeze([
  "public",
  "private",
  "loopback",
  "link-local",
  "reserved"
]);

const LABELS = Object.freeze({
  public: "Public",
  private: "Private",
  loopback: "Loopback",
  "link-local": "Link-local",
  reserved: "Reserved"
});

function result(value, family, classification, reason, { range = null, canonical = null, embeddedAddress = null } = {}) {
  return {
    valid: true,
    address: value,
    family,
    canonical,
    classification,
    label: LABELS[classification],
    reason,
    range,
    embeddedAddress
  };
}

function invalid(value) {
  return {
    valid: false,
    address: typeof value === "string" ? value : "",
    family: null,
    canonical: null,
    classification: null,
    label: "Invalid",
    reason: "Not a valid IPv4 or IPv6 address.",
    range: null,
    embeddedAddress: null
  };
}

function v4(value, classification, reason, range) {
  return result(value, "ipv4", classification, reason, { range, canonical: value });
}

const V4 = {
  thisNetwork: parseIPv4("0.0.0.0"),
  private10: parseIPv4("10.0.0.0"),
  cgnat: parseIPv4("100.64.0.0"),
  loopback: parseIPv4("127.0.0.0"),
  linkLocal: parseIPv4("169.254.0.0"),
  private172: parseIPv4("172.16.0.0"),
  private192: parseIPv4("192.168.0.0"),
  ietf: parseIPv4("192.0.0.0"),
  pcpAnycast: parseIPv4("192.0.0.9"),
  turnAnycast: parseIPv4("192.0.0.10"),
  documentation1: parseIPv4("192.0.2.0"),
  sixToFourRelay: parseIPv4("192.88.99.0"),
  benchmark: parseIPv4("198.18.0.0"),
  documentation2: parseIPv4("198.51.100.0"),
  documentation3: parseIPv4("203.0.113.0"),
  multicast: parseIPv4("224.0.0.0"),
  reserved: parseIPv4("240.0.0.0"),
  broadcast: parseIPv4("255.255.255.255")
};

const V6 = {
  unspecified: parseIPv6("::"),
  loopback: parseIPv6("::1"),
  mapped: parseIPv6("::ffff:0:0"),
  translation: parseIPv6("64:ff9b::"),
  localTranslation: parseIPv6("64:ff9b:1::"),
  discard: parseIPv6("100::"),
  teredo: parseIPv6("2001::"),
  special: parseIPv6("2001::"),
  documentation: parseIPv6("2001:db8::"),
  sixToFour: parseIPv6("2002::"),
  documentation2: parseIPv6("3fff::"),
  segmentRouting: parseIPv6("5f00::"),
  uniqueLocal: parseIPv6("fc00::"),
  linkLocal: parseIPv6("fe80::"),
  siteLocal: parseIPv6("fec0::"),
  multicast: parseIPv6("ff00::"),
  globalUnicast: parseIPv6("2000::")
};

function classifyIPv4(value) {
  const ip = parseIPv4(value);
  if (ip === null) return invalid(value);

  if (ip === V4.broadcast) return v4(value, "reserved", "Limited broadcast address.", "255.255.255.255/32");
  if (isIpv4InPrefix(ip, V4.thisNetwork, 8)) {
    return v4(value, "reserved", "\"This network\" special-purpose range.", "0.0.0.0/8");
  }
  if (isIpv4InPrefix(ip, V4.private10, 8)) {
    return v4(value, "private", "RFC 1918 private network.", "10.0.0.0/8");
  }
  if (isIpv4InPrefix(ip, V4.cgnat, 10)) {
    return v4(value, "private", "Carrier-grade NAT shared address space.", "100.64.0.0/10");
  }
  if (isIpv4InPrefix(ip, V4.loopback, 8)) {
    return v4(value, "loopback", "IPv4 loopback range.", "127.0.0.0/8");
  }
  if (isIpv4InPrefix(ip, V4.linkLocal, 16)) {
    return v4(value, "link-local", "Link-local address used on a single link.", "169.254.0.0/16");
  }
  if (isIpv4InPrefix(ip, V4.private172, 12)) {
    return v4(value, "private", "RFC 1918 private network.", "172.16.0.0/12");
  }
  if (isIpv4InPrefix(ip, V4.private192, 16)) {
    return v4(value, "private", "RFC 1918 private network.", "192.168.0.0/16");
  }
  if (ip === V4.pcpAnycast || ip === V4.turnAnycast) {
    return v4(value, "public", "IANA special-purpose anycast address with global reachability.", "192.0.0.0/24 exception");
  }
  if (isIpv4InPrefix(ip, V4.ietf, 24)) {
    return v4(value, "reserved", "IETF protocol assignments special-purpose range.", "192.0.0.0/24");
  }
  if (isIpv4InPrefix(ip, V4.documentation1, 24)) {
    return v4(value, "reserved", "Documentation address range (TEST-NET-1).", "192.0.2.0/24");
  }
  if (isIpv4InPrefix(ip, V4.sixToFourRelay, 24)) {
    return v4(value, "reserved", "Deprecated 6to4 relay anycast range.", "192.88.99.0/24");
  }
  if (isIpv4InPrefix(ip, V4.benchmark, 15)) {
    return v4(value, "reserved", "Network benchmarking range.", "198.18.0.0/15");
  }
  if (isIpv4InPrefix(ip, V4.documentation2, 24)) {
    return v4(value, "reserved", "Documentation address range (TEST-NET-2).", "198.51.100.0/24");
  }
  if (isIpv4InPrefix(ip, V4.documentation3, 24)) {
    return v4(value, "reserved", "Documentation address range (TEST-NET-3).", "203.0.113.0/24");
  }
  if (isIpv4InPrefix(ip, V4.multicast, 4)) {
    return v4(value, "reserved", "IPv4 multicast range.", "224.0.0.0/4");
  }
  if (isIpv4InPrefix(ip, V4.reserved, 4)) {
    return v4(value, "reserved", "Reserved IPv4 range.", "240.0.0.0/4");
  }

  return v4(value, "public", "Globally routable address.", null);
}

function classifyIPv6(value) {
  const ip = parseIPv6(value);
  if (ip === null) return invalid(value);
  const canonical = formatIPv6(ip);
  const v6 = (classification, reason, range, extra = {}) =>
    result(value, "ipv6", classification, reason, { range, canonical, ...extra });

  if (ip === V6.unspecified) return v6("reserved", "Unspecified address.", "::/128");
  if (ip === V6.loopback) return v6("loopback", "IPv6 loopback address.", "::1/128");
  if (isIpv6InPrefix(ip, V6.mapped, 96)) {
    const embedded = formatIPv4(Number(ip & 0xffffffffn));
    const embeddedResult = classifyIPv4(embedded);
    return v6(
      embeddedResult.classification ?? "reserved",
      `IPv4-mapped IPv6 address; embedded IPv4 is ${embeddedResult.label.toLowerCase()}.`,
      "::ffff:0:0/96",
      { embeddedAddress: embedded }
    );
  }
  if (isIpv6InPrefix(ip, V6.translation, 96)) {
    return v6("reserved", "IPv4/IPv6 translation prefix (well-known).", "64:ff9b::/96");
  }
  if (isIpv6InPrefix(ip, V6.localTranslation, 48)) {
    return v6("reserved", "Local-use IPv4/IPv6 translation prefix.", "64:ff9b:1::/48");
  }
  if (isIpv6InPrefix(ip, V6.discard, 64)) {
    return v6("reserved", "Discard-only address block.", "100::/64");
  }
  if (isIpv6InPrefix(ip, V6.teredo, 32)) {
    return v6("public", "Teredo tunnel address (globally routed).", "2001::/32");
  }
  if (isIpv6InPrefix(ip, V6.documentation, 32)) {
    return v6("reserved", "Documentation address range.", "2001:db8::/32");
  }
  if (isIpv6InPrefix(ip, V6.special, 23)) {
    return v6("reserved", "IETF protocol assignments special-purpose range.", "2001::/23");
  }
  if (isIpv6InPrefix(ip, V6.sixToFour, 16)) {
    return v6("public", "6to4 tunnel address (globally routed, deprecated).", "2002::/16");
  }
  if (isIpv6InPrefix(ip, V6.documentation2, 20)) {
    return v6("reserved", "Documentation address range.", "3fff::/20");
  }
  if (isIpv6InPrefix(ip, V6.segmentRouting, 16)) {
    return v6("reserved", "Segment-routing special-purpose block.", "5f00::/16");
  }
  if (isIpv6InPrefix(ip, V6.uniqueLocal, 7)) {
    return v6("private", "Unique-local address range.", "fc00::/7");
  }
  if (isIpv6InPrefix(ip, V6.linkLocal, 10)) {
    return v6("link-local", "IPv6 link-local address.", "fe80::/10");
  }
  if (isIpv6InPrefix(ip, V6.siteLocal, 10)) {
    return v6("private", "Deprecated site-local address range.", "fec0::/10");
  }
  if (isIpv6InPrefix(ip, V6.multicast, 8)) {
    return v6("reserved", "IPv6 multicast range.", "ff00::/8");
  }
  if (isIpv6InPrefix(ip, V6.globalUnicast, 3)) {
    return v6("public", "Globally routable IPv6 unicast address.", "2000::/3");
  }

  return v6("reserved", "Unallocated or special-purpose IPv6 range.", null);
}

/**
 * Classifies a valid address. The five public categories are deliberately
 * broad; the reason and range provide the useful special-purpose detail.
 */
export function classifyAddress(value) {
  const family = classifyIp(value);
  if (family === "ipv4") return classifyIPv4(value);
  if (family === "ipv6") return classifyIPv6(value);
  return invalid(value);
}

export function isPublicAddress(value) {
  return classifyAddress(value).classification === "public";
}

export function canonicalAddress(value) {
  const kind = classifyIp(value);
  if (kind === "ipv4") {
    const ip = parseIPv4(value);
    return ip === null ? null : formatIPv4(ip);
  }
  if (kind === "ipv6") {
    const ip = parseIPv6(value);
    return ip === null ? null : formatIPv6(ip);
  }
  return null;
}

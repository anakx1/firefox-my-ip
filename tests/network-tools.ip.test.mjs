import test from "node:test";
import assert from "node:assert/strict";

import {
  cidrToRange,
  formatIPv4,
  formatIPv6,
  isIpv4InPrefix,
  isIpv6InPrefix,
  maskToPrefix,
  parseIPv4,
  parseIPv4Mask,
  parseIPv6,
  prefixToMask,
  reverseDnsName,
  wildcardFromMask
} from "../modules/network-tools/ip-math.js";
import {
  classifyAddress,
  isPublicAddress,
  canonicalAddress
} from "../modules/network-tools/classify.js";

test("IPv4 numeric helpers round-trip and reject invalid values", () => {
  assert.equal(parseIPv4("0.0.0.0"), 0);
  assert.equal(parseIPv4("255.255.255.255"), 0xffffffff);
  assert.equal(formatIPv4(0), "0.0.0.0");
  assert.equal(formatIPv4(0xffffffff), "255.255.255.255");
  assert.equal(parseIPv4("192.168.01.1"), null);
  assert.equal(parseIPv4("not-an-ip"), null);
  assert.equal(formatIPv4(-1), null);
  assert.equal(formatIPv4(0x100000000), null);
  assert.equal(isIpv4InPrefix(parseIPv4("10.1.2.3"), parseIPv4("10.0.0.0"), 8), true);
  assert.equal(isIpv4InPrefix(parseIPv4("11.1.2.3"), parseIPv4("10.0.0.0"), 8), false);
});

test("IPv4 mask conversion validates continuity and boundaries", () => {
  assert.deepEqual(parseIPv4Mask("/24"), {
    prefix: 24,
    mask: 0xffffff00,
    wildcard: 0xff,
    dotted: "255.255.255.0",
    wildcardDotted: "0.0.0.255"
  });
  assert.equal(parseIPv4Mask("255.255.255.0").prefix, 24);
  assert.equal(parseIPv4Mask("0.0.0.0").prefix, 0);
  assert.equal(parseIPv4Mask("255.255.255.255").prefix, 32);
  assert.equal(parseIPv4Mask("255.0.255.0"), null);
  assert.equal(parseIPv4Mask("/33"), null);
  assert.equal(prefixToMask(0), 0);
  assert.equal(prefixToMask(32), 0xffffffff);
  assert.equal(prefixToMask(33), null);
  assert.equal(maskToPrefix(0), 0);
  assert.equal(maskToPrefix(0xffffff00), 24);
  assert.equal(maskToPrefix(0xffffffff), 32);
  assert.equal(maskToPrefix(0xff00ff00), null);
  assert.equal(wildcardFromMask(0xffffff00), 0xff);
});

test("IPv6 parsing and formatting use canonical compression", () => {
  assert.equal(parseIPv6("::"), 0n);
  assert.equal(parseIPv6("::1"), 1n);
  assert.equal(formatIPv6(parseIPv6("2001:0DB8:0:0:0:0:0:1")), "2001:db8::1");
  assert.equal(formatIPv6(parseIPv6("2001:db8:0:1:1:1:1:1")), "2001:db8:0:1:1:1:1:1");
  assert.equal(formatIPv6(0n), "::");
  assert.equal(formatIPv6((1n << 128n) - 1n), "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
  assert.equal(isIpv6InPrefix(parseIPv6("2001:db8::1"), parseIPv6("2001:db8::"), 32), true);
  assert.equal(isIpv6InPrefix(parseIPv6("2001:db9::1"), parseIPv6("2001:db8::"), 32), false);
  assert.equal(isIpv6InPrefix(1n, 0n, 0), true);
});

test("CIDR ranges work for IPv4 and IPv6", () => {
  assert.deepEqual(cidrToRange("192.168.1.42/24"), {
    family: "ipv4",
    prefix: 24,
    network: "192.168.1.0",
    startAddress: "192.168.1.0",
    endAddress: "192.168.1.255",
    cidr: "192.168.1.0/24"
  });
  assert.deepEqual(cidrToRange("2001:db8::1/32"), {
    family: "ipv6",
    prefix: 32,
    network: "2001:db8::",
    startAddress: "2001:db8::",
    endAddress: "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff",
    cidr: "2001:db8::/32"
  });
  assert.equal(cidrToRange("192.168.1.0/33"), null);
  assert.equal(cidrToRange("not-a-cidr"), null);
});

test("reverse DNS names are generated for both families", () => {
  assert.equal(reverseDnsName("8.8.8.8"), "8.8.8.8.in-addr.arpa");
  const v6 = reverseDnsName("2001:db8::1");
  assert.match(v6, /\.ip6\.arpa$/);
  assert.equal(v6.split(".").length, 34);
  assert.match(v6, /^1\.0\.0\.0\./);
  assert.match(v6, /8\.b\.d\.0\.1\.0\.0\.2\.ip6\.arpa$/);
  assert.equal(reverseDnsName("not-an-ip"), null);
});

test("IPv4 classification covers public, private, loopback, link-local and reserved", () => {
  assert.equal(classifyAddress("8.8.8.8").classification, "public");
  assert.equal(classifyAddress("10.1.2.3").classification, "private");
  assert.equal(classifyAddress("172.16.0.1").classification, "private");
  assert.equal(classifyAddress("192.168.1.1").classification, "private");
  assert.equal(classifyAddress("100.64.0.1").classification, "private");
  assert.equal(classifyAddress("127.0.0.1").classification, "loopback");
  assert.equal(classifyAddress("169.254.1.1").classification, "link-local");
  assert.equal(classifyAddress("192.0.2.1").classification, "reserved");
  assert.equal(classifyAddress("198.18.0.1").classification, "reserved");
  assert.equal(classifyAddress("224.0.0.1").classification, "reserved");
  assert.equal(classifyAddress("240.0.0.1").classification, "reserved");
  assert.equal(classifyAddress("255.255.255.255").classification, "reserved");
  assert.equal(classifyAddress("192.0.0.9").classification, "public");
  assert.equal(classifyAddress("192.0.0.10").classification, "public");
  assert.equal(classifyAddress("192.0.0.8").classification, "reserved");
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(canonicalAddress("2001:0DB8::1"), "2001:db8::1");
});

test("IPv6 classification covers special ranges and embedded IPv4", () => {
  assert.equal(classifyAddress("2001:4860:4860::8888").classification, "public");
  assert.equal(classifyAddress("::1").classification, "loopback");
  assert.equal(classifyAddress("fe80::1").classification, "link-local");
  assert.equal(classifyAddress("fd00::1").classification, "private");
  assert.equal(classifyAddress("2001:db8::1").classification, "reserved");
  assert.equal(classifyAddress("ff02::1").classification, "reserved");
  assert.equal(classifyAddress("2002::1").classification, "public");
  assert.equal(classifyAddress("::ffff:192.168.1.1").classification, "private");
  assert.equal(classifyAddress("::ffff:8.8.8.8").classification, "public");
  assert.equal(classifyAddress("not-an-ip").valid, false);
  assert.equal(classifyAddress("not-an-ip").classification, null);
});

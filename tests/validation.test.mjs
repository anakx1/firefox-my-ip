import test from "node:test";
import assert from "node:assert/strict";

import {
  canonicalizeIp,
  classifyIp,
  extractIp,
  isSameIp,
  isValidIPv4,
  isValidIPv6
} from "../modules/ip/validation.js";

const VALID_V4 = [
  "0.0.0.0",
  "1.2.3.4",
  "10.0.0.1",
  "192.168.0.1",
  "203.0.113.7",
  "255.255.255.255"
];

const INVALID_V4 = [
  "",
  "1.2.3",
  "1.2.3.4.5",
  "256.1.1.1",
  "999.999.999.999",
  "1.2.3.04",
  "01.2.3.4",
  "1.2.3.-1",
  " 1.2.3.4",
  "1.2.3.4 ",
  "1.2.3.4:80",
  "1.2.3.4\n",
  "a.b.c.d",
  null,
  123,
  {}
];

const VALID_V6 = [
  "::",
  "::1",
  "2001:db8::1",
  "fe80::1",
  "ABCD::EF01",
  "2001:0db8:0000:0000:0000:ff00:0042:8329",
  "1:2:3:4:5:6:7:8",
  "::ffff:192.0.2.128",
  "1:2:3:4:5:6:1.2.3.4",
  "2001:db8:0:0:0:0:2:1"
];

const INVALID_V6 = [
  "",
  ":",
  ":::",
  "1::2::3",
  "2001:db8::1::1",
  "12345::",
  "2001:db8:0:0:0:0:0:0:1",
  "1:2:3:4:5:6:7",
  "1:2:3:4:5:6:7:8::",
  "::ffff:999.1.1.1",
  "::ffff:192.0.2.128:1",
  "1.2.3.4::",
  "fe80::1%eth0",
  "::1 ",
  " ::1",
  "2001:db8::g",
  "::ffff:192.168.1",
  null,
  42
];

test("isValidIPv4 accepts valid addresses", () => {
  for (const value of VALID_V4) assert.equal(isValidIPv4(value), true, value);
});

test("isValidIPv4 rejects malformed addresses", () => {
  for (const value of INVALID_V4) assert.equal(isValidIPv4(value), false, String(value));
});

test("isValidIPv6 accepts valid addresses", () => {
  for (const value of VALID_V6) assert.equal(isValidIPv6(value), true, value);
});

test("isValidIPv6 rejects malformed addresses", () => {
  for (const value of INVALID_V6) assert.equal(isValidIPv6(value), false, String(value));
});

test("classifyIp identifies families and invalid values", () => {
  assert.equal(classifyIp("203.0.113.7"), "ipv4");
  assert.equal(classifyIp("2001:db8::1"), "ipv6");
  assert.equal(classifyIp("999.1.1.1"), null);
  assert.equal(classifyIp("not:an:ipv6"), null);
});

test("canonicalizeIp produces a stable comparison form", () => {
  assert.equal(canonicalizeIp("203.0.113.7"), "203.0.113.7");
  assert.equal(canonicalizeIp("2001:0DB8::1"), "2001:db8:0:0:0:0:0:1");
  assert.equal(canonicalizeIp("2001:db8:0:0:0:0:0:1"), "2001:db8:0:0:0:0:0:1");
  assert.equal(canonicalizeIp("::"), "0:0:0:0:0:0:0:0");
  assert.equal(canonicalizeIp("::1"), "0:0:0:0:0:0:0:1");
  assert.equal(canonicalizeIp("::ffff:192.0.2.128"), "0:0:0:0:0:ffff:c000:280");
  assert.equal(canonicalizeIp("999.1.1.1"), null);
  assert.equal(canonicalizeIp("nope"), null);
});

test("isSameIp compares equivalent IPv4 and IPv6 spellings", () => {
  assert.equal(isSameIp("203.0.113.7", "203.0.113.7"), true);
  assert.equal(isSameIp("203.0.113.7", "203.0.113.8"), false);
  assert.equal(isSameIp("2001:0db8::1", "2001:db8:0:0:0:0:0:1"), true);
  assert.equal(isSameIp("2001:db8::1", "2001:db8::2"), false);
  assert.equal(isSameIp("2001:db8::1", "203.0.113.7"), false);
  assert.equal(isSameIp("2001:db8::1", "invalid"), false);
});

test("extractIp trims a valid payload", () => {
  assert.equal(extractIp({ ip: " 203.0.113.7 " }), "203.0.113.7");
  assert.equal(extractIp({ ip: "2001:db8::1" }), "2001:db8::1");
});

test("extractIp rejects malformed payloads", () => {
  const cases = [
    null,
    [],
    {},
    { ip: 123 },
    { ip: "   " },
    { ip: "1.2.3.4 x" },
    { ip: "a".repeat(46) },
    { ip: "1.2.3.4\u0000" }
  ];

  for (const value of cases) {
    assert.throws(
      () => extractIp(value),
      (error) => error.code === "INVALID_RESPONSE",
      String(value)
    );
  }
});

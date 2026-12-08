import test from "node:test";
import assert from "node:assert/strict";

import {
  breakdownSubnets,
  calculateCidr,
  parseCidr,
  prefixConversions
} from "../modules/network-tools/cidr.js";
import { calculateSubnet, parseSubnetInput } from "../modules/network-tools/subnet.js";

test("subnet calculation supports dotted masks and CIDR prefixes", () => {
  const dotted = calculateSubnet({ ip: "192.168.1.10", mask: "255.255.255.0" });
  const cidr = calculateSubnet({ ip: "192.168.1.10/24" });
  assert.equal(dotted.ok, true);
  assert.equal(cidr.ok, true);
  assert.equal(dotted.cidr, "192.168.1.0/24");
  assert.equal(dotted.networkAddress, "192.168.1.0");
  assert.equal(dotted.broadcastAddress, "192.168.1.255");
  assert.equal(dotted.firstUsable, "192.168.1.1");
  assert.equal(dotted.lastUsable, "192.168.1.254");
  assert.equal(dotted.totalAddresses, 256);
  assert.equal(dotted.usableAddresses, 254);
  assert.equal(dotted.subnetMask, "255.255.255.0");
  assert.equal(dotted.wildcardMask, "0.0.0.255");
  assert.match(dotted.notes.join(" "), /Host bits were set/);
  assert.deepEqual(dotted, cidr);
});

test("subnet calculation handles /0, /31 and /32 boundaries", () => {
  const zero = calculateSubnet({ ip: "0.0.0.0", mask: "0" });
  assert.equal(zero.networkAddress, "0.0.0.0");
  assert.equal(zero.broadcastAddress, "255.255.255.255");
  assert.equal(zero.firstUsable, "0.0.0.1");
  assert.equal(zero.lastUsable, "255.255.255.254");
  assert.equal(zero.totalAddresses, 4294967296);
  assert.equal(zero.usableAddresses, 4294967294);

  const pointToPoint = calculateSubnet({ ip: "10.0.0.0", mask: "31" });
  assert.equal(pointToPoint.firstUsable, "10.0.0.0");
  assert.equal(pointToPoint.lastUsable, "10.0.0.1");
  assert.equal(pointToPoint.usableAddresses, 2);
  assert.match(pointToPoint.notes.join(" "), /RFC 3021/);

  const host = calculateSubnet({ ip: "10.0.0.7", mask: "32" });
  assert.equal(host.networkAddress, "10.0.0.7");
  assert.equal(host.firstUsable, "10.0.0.7");
  assert.equal(host.lastUsable, "10.0.0.7");
  assert.equal(host.totalAddresses, 1);
  assert.equal(host.usableAddresses, 1);
  assert.match(host.notes.join(" "), /single-host/);
});

test("subnet input rejects invalid addresses, masks and conflicting prefixes", () => {
  assert.equal(calculateSubnet({ ip: "", mask: "24" }).error.code, "INVALID_IP");
  assert.equal(calculateSubnet({ ip: "999.1.1.1", mask: "24" }).error.code, "INVALID_IP");
  assert.equal(calculateSubnet({ ip: "10.0.0.1", mask: "" }).error.code, "INVALID_MASK");
  assert.equal(calculateSubnet({ ip: "10.0.0.1", mask: "255.0.255.0" }).error.code, "INVALID_MASK");
  assert.equal(calculateSubnet({ ip: "10.0.0.1", mask: "33" }).error.code, "INVALID_MASK");
  assert.equal(
    calculateSubnet({ ip: "10.0.0.1/24", mask: "/25" }).error.code,
    "INVALID_MASK"
  );
  assert.equal(parseSubnetInput({ ip: "10.0.0.1/24" }).ok, true);
  assert.equal(parseSubnetInput({ ip: "10.0.0.1/24", mask: "255.255.255.0" }).ok, true);
});

test("CIDR parser masks host bits and validates prefixes", () => {
  const parsed = parseCidr("10.20.30.40/22");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.cidr, "10.20.28.0/22");
  assert.equal(parseCidr("10.0.0.1").error.code, "INVALID_CIDR");
  assert.equal(parseCidr("10.0.0.1/33").error.code, "INVALID_PREFIX");
  assert.equal(parseCidr("999.0.0.1/24").error.code, "INVALID_IP");
  assert.equal(parseCidr("10.0.0.1/abc").error.code, "INVALID_PREFIX");
});

test("CIDR calculation returns prefix conversion and usable range", () => {
  const result = calculateCidr("10.20.30.40/22");
  assert.equal(result.ok, true);
  assert.equal(result.networkAddress, "10.20.28.0");
  assert.equal(result.broadcastAddress, "10.20.31.255");
  assert.equal(result.firstUsable, "10.20.28.1");
  assert.equal(result.lastUsable, "10.20.31.254");
  assert.equal(result.subnetMask, "255.255.252.0");
  assert.equal(result.wildcardMask, "0.0.3.255");
  assert.deepEqual(result.prefixConversion, {
    prefix: 22,
    mask: "255.255.252.0",
    wildcard: "0.0.3.255"
  });
});

test("subnet breakdown enumerates practical splits and truncates large ones", () => {
  const four = breakdownSubnets({ cidr: "10.0.0.0/8", targetPrefix: 10 });
  assert.equal(four.ok, true);
  assert.equal(four.totalSubnets, 4);
  assert.equal(four.shown, 4);
  assert.equal(four.truncated, false);
  assert.equal(four.rows[0].cidr, "10.0.0.0/10");
  assert.equal(four.rows[3].cidr, "10.192.0.0/10");
  assert.equal(four.targetMask, "255.192.0.0");

  const large = breakdownSubnets({ cidr: "0.0.0.0/0", targetPrefix: 32, limit: 9999 });
  assert.equal(large.ok, true);
  assert.equal(large.totalSubnets, 4294967296);
  assert.equal(large.shown, 256);
  assert.equal(large.truncated, true);
  assert.equal(large.rows[0].cidr, "0.0.0.0/32");
  assert.equal(large.rows[255].cidr, "0.0.0.255/32");

  assert.equal(breakdownSubnets({ cidr: "10.0.0.0/24", targetPrefix: 23 }).error.code, "INVALID_PREFIX");
  assert.equal(breakdownSubnets({ cidr: "10.0.0.0/24", targetPrefix: 33 }).error.code, "INVALID_PREFIX");
});

test("the prefix conversion table covers every IPv4 prefix", () => {
  const table = prefixConversions();
  assert.equal(table.length, 33);
  assert.deepEqual(table[0], { prefix: 0, mask: "0.0.0.0", wildcard: "255.255.255.255" });
  assert.deepEqual(table[24], { prefix: 24, mask: "255.255.255.0", wildcard: "0.0.0.255" });
  assert.deepEqual(table[32], { prefix: 32, mask: "255.255.255.255", wildcard: "0.0.0.0" });
});

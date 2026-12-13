import test from "node:test";
import assert from "node:assert/strict";

import { IPV4_ENDPOINT } from "../modules/ip/ipv4.js";
import { IPV6_ENDPOINT } from "../modules/ip/ipv6.js";
import { lookupAddresses } from "../modules/ip/lookup.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";

function createNetwork(routes) {
  return {
    calls: [],
    async getJson(url) {
      this.calls.push(url);
      const route = routes[url];
      if (!route) throw new Error(`Unexpected URL: ${url}`);
      return route();
    }
  };
}

const v4Ok = () => ({ ip: "203.0.113.7" });
const v6Ok = () => ({ ip: "2001:db8::1" });
const fail = (code = ErrorCode.TIMEOUT) => () => {
  throw new AppError(code);
};

test("the IPv6 lookup uses the IPv6-only hostname", () => {
  assert.equal(new URL(IPV6_ENDPOINT).hostname, "api6.ipify.org");
});

test("lookupAddresses resolves both families", async () => {
  const network = createNetwork({ [IPV4_ENDPOINT]: v4Ok, [IPV6_ENDPOINT]: v6Ok });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, "203.0.113.7");
  assert.equal(result.ipv6, "2001:db8::1");
  assert.equal(result.status, "ok");
  assert.deepEqual(result.errors, { ipv4: null, ipv6: null });
  assert.equal(network.calls.length, 2);
});

test("an IPv4 answer from the IPv6-only endpoint is rejected", async () => {
  const network = createNetwork({
    [IPV4_ENDPOINT]: v4Ok,
    [IPV6_ENDPOINT]: () => ({ ip: "203.0.113.7" })
  });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, "203.0.113.7");
  assert.equal(result.ipv6, null);
  assert.equal(result.status, "ok");
  assert.equal(result.errors.ipv4, null);
  assert.equal(result.errors.ipv6.code, "INVALID_IP");
});

test("lookupAddresses keeps IPv6 when the IPv4 endpoint fails", async () => {
  const network = createNetwork({ [IPV4_ENDPOINT]: fail(ErrorCode.NETWORK), [IPV6_ENDPOINT]: v6Ok });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, null);
  assert.equal(result.ipv6, "2001:db8::1");
  assert.equal(result.status, "partial");
  assert.equal(result.errors.ipv4.code, "NETWORK");
  assert.equal(result.errors.ipv6, null);
});

test("a missing IPv6 network is not reported as a partial failure", async () => {
  const network = createNetwork({ [IPV4_ENDPOINT]: v4Ok, [IPV6_ENDPOINT]: fail(ErrorCode.TIMEOUT) });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, "203.0.113.7");
  assert.equal(result.ipv6, null);
  assert.equal(result.status, "ok");
  assert.equal(result.errors.ipv4, null);
  // Kept as unknown for history/confirmation logic, but the healthy IPv4
  // result means the popup does not show a warning.
  assert.equal(result.errors.ipv6.code, "TIMEOUT");
});

test("lookupAddresses reports a total failure without inventing values", async () => {
  const network = createNetwork({
    [IPV4_ENDPOINT]: fail(ErrorCode.NETWORK),
    [IPV6_ENDPOINT]: fail(ErrorCode.TIMEOUT)
  });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, null);
  assert.equal(result.ipv6, null);
  assert.equal(result.status, "error");
  assert.equal(result.errors.ipv4.code, "NETWORK");
  assert.equal(result.errors.ipv6.code, "TIMEOUT");
});

test("lookupAddresses does not invent IPv4 from the IPv6 endpoint", async () => {
  const network = createNetwork({
    [IPV4_ENDPOINT]: fail(ErrorCode.HTTP_ERROR),
    [IPV6_ENDPOINT]: () => ({ ip: "203.0.113.7" })
  });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, null);
  assert.equal(result.ipv6, null);
  assert.equal(result.status, "error");
  assert.equal(result.errors.ipv4.code, "HTTP_ERROR");
  assert.equal(result.errors.ipv6.code, "INVALID_IP");
});

test("lookupAddresses rejects malformed addresses with INVALID_IP", async () => {
  const network = createNetwork({
    [IPV4_ENDPOINT]: () => ({ ip: "999.999.999.999" }),
    [IPV6_ENDPOINT]: () => ({ ip: "not:an:ipv6" })
  });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.ipv4, null);
  assert.equal(result.ipv6, null);
  assert.equal(result.status, "error");
  assert.equal(result.errors.ipv4.code, "INVALID_IP");
  assert.equal(result.errors.ipv6.code, "INVALID_IP");
});

test("lookupAddresses rejects malformed payloads with INVALID_RESPONSE", async () => {
  const network = createNetwork({
    [IPV4_ENDPOINT]: () => ({ ip: 7 }),
    [IPV6_ENDPOINT]: () => ["203.0.113.7"]
  });
  const result = await lookupAddresses({ network, now: () => 1_000 });

  assert.equal(result.errors.ipv4.code, "INVALID_RESPONSE");
  assert.equal(result.errors.ipv6.code, "INVALID_RESPONSE");
});

test("lookupAddresses records start and completion timestamps", async () => {
  const clock = [1_000, 1_050];
  const now = () => clock.shift();

  const network = createNetwork({ [IPV4_ENDPOINT]: v4Ok, [IPV6_ENDPOINT]: v6Ok });
  const result = await lookupAddresses({ network, now });

  assert.equal(result.startedAt, 1_000);
  assert.equal(result.completedAt, 1_050);
});

import test from "node:test";
import assert from "node:assert/strict";

import { lookupIp } from "../modules/network-tools/lookup.js";

function provider(id, lookup) {
  return { id, name: `${id} provider`, homepage: `https://${id}.example/`, lookup };
}

test("arbitrary IP lookup falls back across providers and keeps earlier failures", async () => {
  let secondCalled = false;
  const result = await lookupIp({
    ip: "8.8.8.8",
    providers: [
      provider("first", async () => {
        throw new Error("first failed");
      }),
      provider("second", async () => {
        secondCalled = true;
        return { address: "8.8.8.8", country: "US", asn: "AS15169" };
      })
    ],
    lookupRdap: async () => ({ ok: false, error: { code: "RDAP_NOT_FOUND", message: "none" } }),
    now: () => 7
  });

  assert.equal(secondCalled, true);
  assert.equal(result.ok, true);
  assert.equal(result.family, "ipv4");
  assert.equal(result.intelligence.status, "ok");
  assert.equal(result.intelligence.provider.id, "second");
  assert.equal(result.intelligence.data.country, "US");
  assert.equal(result.intelligence.errors.length, 1);
  assert.equal(result.intelligence.errors[0].provider, "first");
  assert.equal(result.rdap.ok, false);
  assert.equal(result.queriedAt, 7);
});

test("arbitrary IP lookup still succeeds when only RDAP responds", async () => {
  const result = await lookupIp({
    ip: "2001:4860:4860::8888",
    providers: [
      provider("down", async () => {
        throw new Error("provider down");
      })
    ],
    lookupRdap: async () => ({ ok: true, data: { name: "GOOGLE" } })
  });

  assert.equal(result.ok, true);
  assert.equal(result.family, "ipv6");
  assert.equal(result.intelligence.status, "error");
  assert.equal(result.intelligence.data.country, null);
  assert.equal(result.rdap.ok, true);
});

test("arbitrary IP lookup reports failure only when both paths fail", async () => {
  const result = await lookupIp({
    ip: "203.0.113.1",
    providers: [
      provider("one", async () => {
        throw new Error("one failed");
      }),
      provider("two", async () => {
        throw new Error("two failed");
      })
    ],
    lookupRdap: async () => {
      throw new Error("rdap failed");
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "LOOKUP_FAILED");
  assert.equal(result.intelligence.status, "error");
  assert.equal(result.intelligence.errors.length, 2);
  assert.equal(result.rdap.ok, false);
});

test("arbitrary IP lookup validates input and provider availability before I/O", async () => {
  let called = false;
  const invalid = await lookupIp({
    ip: "not-an-ip",
    providers: [provider("x", async () => { called = true; return {}; })]
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "INVALID_IP");
  assert.equal(called, false);

  const noProviders = await lookupIp({ ip: "8.8.8.8", providers: [] });
  assert.equal(noProviders.error.code, "UNKNOWN");
});

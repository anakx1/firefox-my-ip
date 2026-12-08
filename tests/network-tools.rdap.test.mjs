import test from "node:test";
import assert from "node:assert/strict";

import { lookupRdap, normalizeRdap, rdapUrl } from "../modules/network-tools/rdap.js";

const SAMPLE = {
  handle: "NET-8-8-8-0-2",
  name: "GOGL",
  type: "DIRECT ALLOCATION",
  country: "US",
  ipVersion: "v4",
  startAddress: "8.8.8.0",
  endAddress: "8.8.8.255",
  status: ["active"],
  events: [
    { eventAction: "registration", eventDate: "2014-03-14T00:00:00-04:00" },
    { eventAction: "last changed", eventDate: "2024-01-02T03:04:05-05:00" }
  ],
  cidr0_cidrs: [{ v4prefix: "8.8.8.0", length: 24 }],
  arin_originas0_originautnums: [15169],
  entities: [
    {
      handle: "GOGL",
      roles: ["registrant"],
      vcardArray: [
        "vcard",
        [
          ["fn", {}, "text", "Google LLC"],
          ["org", {}, "text", "Google LLC"],
          ["adr", { label: "1600 Amphitheatre Parkway\nMountain View CA 94043\nUnited States" }, "text", []]
        ]
      ]
    },
    {
      handle: "ABUSE",
      roles: ["abuse"],
      vcardArray: [
        "vcard",
        [
          ["fn", {}, "text", "Abuse Contact"],
          ["email", {}, "text", "network-abuse@google.com"]
        ]
      ]
    }
  ]
};

test("RDAP URLs use the validated address without encoding tricks", () => {
  assert.equal(rdapUrl("8.8.8.8"), "https://rdap.org/ip/8.8.8.8");
  assert.equal(rdapUrl("2001:db8::1"), "https://rdap.org/ip/2001:db8::1");
});

test("RDAP normalization exposes only registration fields present in the payload", () => {
  const data = normalizeRdap(SAMPLE);
  assert.equal(data.handle, "NET-8-8-8-0-2");
  assert.equal(data.name, "GOGL");
  assert.equal(data.type, "DIRECT ALLOCATION");
  assert.equal(data.country, "US");
  assert.equal(data.ipVersion, "v4");
  assert.equal(data.range, "8.8.8.0 - 8.8.8.255");
  assert.deepEqual(data.cidrs, [
    {
      cidr: "8.8.8.0/24",
      family: "ipv4",
      startAddress: "8.8.8.0",
      endAddress: "8.8.8.255"
    }
  ]);
  assert.equal(data.organization, "Google LLC");
  assert.equal(data.registrantName, "Google LLC");
  assert.match(data.registrantAddress, /Mountain View/);
  assert.equal(data.abuseEmail, "network-abuse@google.com");
  assert.equal(data.registrationDate, "2014-03-14T00:00:00-04:00");
  assert.equal(data.lastChangedDate, "2024-01-02T03:04:05-05:00");
  assert.deepEqual(data.status, ["active"]);
  assert.deepEqual(data.asns, ["AS15169"]);
  assert.equal(data.entities.length, 2);
});

test("RDAP normalization rejects non-objects and derives a range from CIDRs", () => {
  assert.equal(normalizeRdap(null), null);
  assert.equal(normalizeRdap([]), null);

  const data = normalizeRdap({
    handle: "TEST",
    cidr0_cidrs: [
      { v4prefix: "192.0.2.0", length: 24 },
      { v6prefix: "2001:db8::", length: 32 },
      { v4prefix: "not-an-ip", length: 24 },
      { v4prefix: "192.0.2.0", length: 99 }
    ]
  });
  assert.equal(data.range, "192.0.2.0/24, 2001:db8::/32");
  assert.equal(data.cidrs.length, 2);
  assert.equal(data.name, null);
  assert.equal(data.organization, "TEST");
});

test("lookupRdap returns normalized data and the registry response URL", async () => {
  let seen;
  const result = await lookupRdap({
    ip: "8.8.8.8",
    fetchJson: async (options) => {
      seen = options;
      return {
        ok: true,
        status: "ok",
        httpStatus: 200,
        elapsedMs: 15,
        finalUrl: "https://rdap.arin.net/registry/ip/8.8.8.8",
        data: SAMPLE
      };
    },
    now: () => 1234
  });

  assert.equal(result.ok, true);
  assert.equal(result.family, "ipv4");
  assert.equal(result.data.organization, "Google LLC");
  assert.equal(result.finalUrl, "https://rdap.arin.net/registry/ip/8.8.8.8");
  assert.equal(result.fetchedAt, 1234);
  assert.match(seen.url, /^https:\/\/rdap\.org\/ip\/8\.8\.8\.8$/);
  assert.equal(seen.headers.accept, "application/rdap+json, application/json");
});

test("lookupRdap distinguishes invalid input, not found, rate limits and malformed data", async () => {
  const invalid = await lookupRdap({ ip: "not-an-ip" });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "INVALID_IP");

  const missing = await lookupRdap({
    ip: "192.0.2.1",
    fetchJson: async () => ({
      ok: false,
      httpStatus: 404,
      error: { code: "HTTP_ERROR", message: "HTTP 404" }
    })
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "RDAP_NOT_FOUND");

  const limited = await lookupRdap({
    ip: "192.0.2.1",
    fetchJson: async () => ({
      ok: false,
      httpStatus: 429,
      error: { code: "RATE_LIMIT", message: "slow down" }
    })
  });
  assert.equal(limited.error.code, "RATE_LIMIT");

  const malformed = await lookupRdap({
    ip: "192.0.2.1",
    fetchJson: async () => ({ ok: true, status: "ok", httpStatus: 200, data: [] })
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, "INVALID_RESPONSE");

  const networkFailure = await lookupRdap({
    ip: "192.0.2.1",
    fetchJson: async () => {
      throw new Error("offline");
    }
  });
  assert.equal(networkFailure.ok, false);
  assert.equal(networkFailure.error.code, "CORS_OR_NETWORK");
});

import test from "node:test";
import assert from "node:assert/strict";

import { createEmptyData } from "../modules/intelligence/normalize.js";
import { buildReport } from "../popup/report.js";

const NOW = 1_700_000_000_000;
const DATA = {
  ...createEmptyData(),
  country: "Australia",
  countryCode: "AU",
  region: "Queensland",
  regionCode: "QLD",
  city: "Brisbane",
  postalCode: "4001",
  latitude: -27.4679371,
  longitude: 153.0280882,
  timezone: "Australia/Brisbane",
  isp: "Cloudflare, Inc.",
  organization: "Apnic Research And Development",
  asn: "AS13335",
  asnOrganization: "Apnic Research And Development"
};

const PROVIDER = { id: "ipwhois", name: "IPWhois", homepage: "https://ipwho.is" };

function result(overrides = {}) {
  return {
    ipv4: "1.1.1.1",
    ipv6: null,
    status: "ok",
    errors: { ipv4: null, ipv6: null },
    completedAt: NOW,
    expiresAt: NOW + 60_000,
    stale: false,
    intelligence: {
      status: "ok",
      ip: "1.1.1.1",
      family: "ipv4",
      cached: false,
      stale: false,
      fetchedAt: NOW,
      provider: PROVIDER,
      data: DATA,
      errors: [],
      retryAfterMs: null
    },
    ...overrides
  };
}

test("the report includes every section and real field value", () => {
  const report = buildReport(result(), NOW);

  assert.match(report, /My IP — Network Identity Report/);
  assert.match(report, /Generated: 2023-11-14T22:13:20\.000Z/);

  for (const section of ["NETWORK IDENTITY", "LOCATION", "NETWORK PROVIDER", "INFORMATION", "PRIVACY"]) {
    assert.match(report, new RegExp(section));
  }

  assert.match(report, /^IPv4: 1\.1\.1\.1$/m);
  assert.match(report, /^IPv6: Not available$/m);
  assert.match(report, /^Country: Australia$/m);
  assert.match(report, /^Country code: AU$/m);
  assert.match(report, /^Region: Queensland$/m);
  assert.match(report, /^Region code: QLD$/m);
  assert.match(report, /^City: Brisbane$/m);
  assert.match(report, /^Postal code: 4001$/m);
  assert.match(report, /^Coordinates: -27\.46794, 153\.02809$/m);
  assert.match(report, /^Timezone: Australia\/Brisbane$/m);
  assert.match(report, /^ISP: Cloudflare, Inc\.$/m);
  assert.match(report, /^Organization: Apnic Research And Development$/m);
  assert.match(report, /^ASN: AS13335$/m);
  assert.match(report, /^ASN organization: Apnic Research And Development$/m);
  assert.match(report, /^Profile address: 1\.1\.1\.1 \(IPv4\)$/m);
  assert.match(report, /^Data source: IPWhois \(https:\/\/ipwho\.is\)$/m);
  assert.match(report, /^Intelligence: fresh$/m);
  assert.match(report, /approximate/);
  assert.match(report, /no browsing history/);
  assert.doesNotMatch(report, /undefined/);
});

test("missing fields are written as Not available, never omitted", () => {
  const report = buildReport(
    result({
      intelligence: {
        ...result().intelligence,
        data: { ...createEmptyData(), country: "Australia" }
      }
    }),
    NOW
  );

  assert.match(report, /^Country: Australia$/m);
  assert.match(report, /^City: Not available$/m);
  assert.match(report, /^Coordinates: Not available$/m);
  assert.match(report, /^Timezone: Not available$/m);
  assert.match(report, /^ISP: Not available$/m);
  assert.match(report, /^ASN: Not available$/m);
  assert.match(report, /^Region code: Not available$/m);
  assert.doesNotMatch(report, /undefined|null/);
});

test("a stale intelligence result includes provider errors and retry information", () => {
  const report = buildReport(
    result({
      stale: true,
      lastSuccessAt: NOW - 120_000,
      status: "error",
      intelligence: {
        ...result().intelligence,
        status: "error",
        cached: true,
        stale: true,
        fetchedAt: NOW - 3_600_000,
        errors: [
          { provider: "ipwhois", code: "TIMEOUT", message: "The IP service took too long." },
          { provider: "ipquery", code: "NETWORK", message: "Could not reach the IP service." }
        ],
        retryAfterMs: 300_000
      }
    }),
    NOW
  );

  assert.match(report, /^Status: last known$/m);
  assert.match(report, /^Last successful address: 2023-11-14T22:11:20\.000Z$/m);
  assert.match(report, /^Intelligence: last known$/m);
  assert.match(report, /^Retry available: in 5 min$/m);
  assert.match(report, /^- ipwhois: The IP service took too long\. \[TIMEOUT\]$/m);
  assert.match(report, /^- ipquery: Could not reach the IP service\. \[NETWORK\]$/m);
});

test("a report can be generated before any result exists", () => {
  const report = buildReport(null, NOW);

  assert.match(report, /^Status: Not available$/m);
  assert.match(report, /^IPv4: Not available$/m);
  assert.match(report, /^IPv6: Not available$/m);
  assert.match(report, /^Profile address: Not available$/m);
  assert.match(report, /^Data source: Not available$/m);
  assert.match(report, /^Intelligence: Not available$/m);
  assert.doesNotMatch(report, /undefined/);
});

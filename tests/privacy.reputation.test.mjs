import test from "node:test";
import assert from "node:assert/strict";

import {
  lookupIpapi,
  lookupIpquery,
  normalizeIpapiSecurity,
  normalizeIpqueryRisk,
  runReputationChecks
} from "../modules/privacy/reputation.js";
import { fakeResponse } from "./helpers/privacy-fakes.mjs";

const ipqueryPayload = {
  ip: "8.8.8.8",
  isp: { asn: "AS15169", org: "Google LLC", isp: "Google LLC" },
  location: { country: "United States", country_code: "US", city: "Mountain View" },
  risk: {
    is_vpn: false,
    is_tor: false,
    is_proxy: false,
    is_datacenter: true,
    risk_score: 0
  }
};

const ipapiPayload = {
  ip: "8.8.8.8",
  is_vpn: true,
  is_tor: false,
  is_proxy: false,
  is_datacenter: true,
  is_abuser: false,
  vpn: { service: "Example VPN" },
  abuser: { source_count: 0, total_sources: 10 },
  asn: { asn: 15169, org: "Google LLC", type: "hosting", abuser_score: "0" },
  company: { name: "Google LLC", type: "hosting", abuser_score: "0" },
  location: { country: "United States", country_code: "US", city: "Mountain View" }
};

function makeFetch({ ipquery = ipqueryPayload, ipapi = ipapiPayload, status = 200 } = {}) {
  const calls = [];
  async function fetchImpl(url, options) {
    calls.push({ url, options });
    if (url === "https://api.ipquery.io/8.8.8.8") {
      return fakeResponse(ipquery, { status });
    }
    if (url === "https://api.ipapi.is/?q=8.8.8.8") {
      return fakeResponse(ipapi, { status });
    }
    throw new TypeError(`Unexpected URL: ${url}`);
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("IPQuery risk and provider attribution are normalized from real fields", () => {
  const data = normalizeIpqueryRisk(ipqueryPayload, "8.8.8.8");
  assert.equal(data.provider, "IPQuery");
  assert.equal(data.isDatacenter, true);
  assert.equal(data.isVpn, false);
  assert.equal(data.riskScore, 0);
  assert.equal(data.asn, "AS15169");
  assert.equal(normalizeIpqueryRisk({ ip: "8.8.8.8" }, "8.8.8.8"), null);
});

test("ipapi.is truthy flags are normalized without leaking the API key", () => {
  const data = normalizeIpapiSecurity(
    { ...ipapiPayload, is_vpn: "true", is_proxy: 1 },
    "8.8.8.8"
  );
  assert.equal(data.provider, "ipapi.is");
  assert.equal(data.isVpn, true);
  assert.equal(data.isProxy, true);
  assert.equal(data.vpnService, "Example VPN");
  assert.equal(data.asnNumber, 15169);
  assert.equal(data.abuserSourceCount, 0);

  const falseString = normalizeIpapiSecurity({ ...ipapiPayload, is_vpn: "false" }, "8.8.8.8");
  assert.equal(falseString.isVpn, false);
  assert.equal(normalizeIpapiSecurity({ ip: "8.8.8.8", company: "Example" }, "8.8.8.8"), null);
});

test("both configured providers run and send the key only in the Authorization header", async () => {
  const fetchImpl = makeFetch();
  const result = await runReputationChecks({
    ip: "8.8.8.8",
    providers: { ipquery: true, ipapi: true },
    ipapiKey: "secret-key",
    fetchImpl,
    timeoutMs: 100
  });

  assert.equal(result.providers.ipquery.status, "ok");
  assert.equal(result.providers.ipapi.status, "ok");
  assert.equal(result.providers.ipapi.data.isVpn, true);
  assert.equal(fetchImpl.calls.length, 2);

  const apiCall = fetchImpl.calls.find((call) => call.url.includes("ipapi.is"));
  assert.equal(apiCall.options.headers.Authorization, "Bearer secret-key");
  assert.doesNotMatch(apiCall.url, /secret-key/);
  assert.doesNotMatch(JSON.stringify(result), /secret-key/);
});

test("provider HTTP errors are retained and do not become fabricated data", async () => {
  const result = await runReputationChecks({
    ip: "8.8.8.8",
    providers: { ipquery: true, ipapi: false },
    fetchImpl: makeFetch({ status: 500 }),
    timeoutMs: 100
  });

  assert.equal(result.providers.ipquery.status, "error");
  assert.equal(result.providers.ipquery.data, null);
  assert.equal(result.errors.length, 1);
});

test("ipapi.is without a key is not tested instead of making a keyless request", async () => {
  const fetchImpl = makeFetch();
  const result = await runReputationChecks({
    ip: "8.8.8.8",
    providers: { ipquery: false, ipapi: true },
    ipapiKey: "",
    fetchImpl,
    timeoutMs: 100
  });

  assert.equal(result.providers.ipapi.status, "not_tested");
  assert.equal(result.providers.ipapi.error.code, "API_KEY_REQUIRED");
  assert.equal(fetchImpl.calls.length, 0);
});

test("individual lookups validate addresses and support cancellation", async () => {
  const invalid = await lookupIpquery({ ip: "not-an-ip", fetchImpl: makeFetch() });
  assert.equal(invalid.status, "error");
  assert.equal(invalid.error.code, "INVALID_IP");

  const controller = new AbortController();
  controller.abort();
  const cancelled = await lookupIpapi({
    ip: "8.8.8.8",
    apiKey: "secret",
    fetchImpl: makeFetch(),
    signal: controller.signal
  });
  assert.equal(cancelled.status, "cancelled");
});

import test from "node:test";
import assert from "node:assert/strict";

import { analyzeDnsLeak, runDnsLeakTest } from "../modules/privacy/dns-leak.js";
import { PRIVACY_STATUS } from "../modules/privacy/constants.js";
import { emptyResponse, fakeResponse } from "./helpers/privacy-fakes.mjs";

function resultsPayload({ conclusion = "No leak detected.", resolvers = true } = {}) {
  const payload = [
    { type: "ip", ip: "198.51.100.7" },
    {
      type: "conclusion",
      ip: conclusion
    }
  ];
  if (resolvers) {
    payload.push(
      {
        type: "dns",
        ip: "8.8.8.8",
        country: "US",
        country_name: "United States",
        asn: "AS15169",
        org: "Google LLC"
      },
      {
        type: "dns",
        ip: "1.1.1.1",
        country: "US",
        country_name: "United States",
        asn: "AS13335",
        org: "Cloudflare, Inc."
      }
    );
  }
  return payload;
}

function makeFetch({ payload = resultsPayload(), idStatus = 200, probeFail = false } = {}) {
  const calls = [];
  async function fetchImpl(url, options) {
    calls.push({ url, options });
    if (url === "https://bash.ws/id") {
      return idStatus === 200
        ? fakeResponse("abc12345")
        : fakeResponse("service unavailable", { status: idStatus });
    }
    if (url.includes("bash.ws/dnsleak/test/abc12345?json")) {
      return fakeResponse(payload);
    }
    if (/^https:\/\/\d+\.abc12345\.bash\.ws\/$/.test(url)) {
      if (probeFail) throw new TypeError("resolver probe failed");
      return emptyResponse();
    }
    throw new TypeError(`Unexpected URL: ${url}`);
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("DNS observation parses resolvers, source IP and service conclusion", async () => {
  const fetchImpl = makeFetch();
  const dns = await runDnsLeakTest({
    fetchImpl,
    probeCount: 2,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });

  assert.equal(dns.status, "ok");
  assert.equal(dns.id, "abc12345");
  assert.equal(dns.resolvers.length, 2);
  assert.equal(dns.resolvers[0].ip, "8.8.8.8");
  assert.equal(dns.conclusion, "No leak detected.");
  assert.equal(dns.sourceIp, "198.51.100.7");
  assert.equal(dns.probes.length, 2);
  assert.equal(fetchImpl.calls[0].url, "https://bash.ws/id");

  const check = analyzeDnsLeak({ dns });
  assert.equal(check.status, PRIVACY_STATUS.PASSED);
  assert.match(check.summary, /covers only the browser's resolver path/);
});

test("a leak conclusion is a warning, not a definitive verdict", async () => {
  const dns = await runDnsLeakTest({
    fetchImpl: makeFetch({ payload: resultsPayload({ conclusion: "Possible DNS leak detected." }) }),
    probeCount: 1,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });
  const check = analyzeDnsLeak({ dns });

  assert.equal(check.status, PRIVACY_STATUS.WARNING);
  assert.match(check.summary, /not a definitive result/);
});

test("missing resolver data or an uninterpretable conclusion is inconclusive", async () => {
  const empty = await runDnsLeakTest({
    fetchImpl: makeFetch({
      payload: resultsPayload({ conclusion: "Observation complete.", resolvers: false })
    }),
    probeCount: 1,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });
  assert.equal(analyzeDnsLeak({ dns: empty }).status, PRIVACY_STATUS.INCONCLUSIVE);

  const unknown = await runDnsLeakTest({
    fetchImpl: makeFetch({
      payload: resultsPayload({ conclusion: "Observation complete.", resolvers: true })
    }),
    probeCount: 1,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });
  assert.equal(analyzeDnsLeak({ dns: unknown }).status, PRIVACY_STATUS.INCONCLUSIVE);
});

test("HTTPS probe failures are expected and do not discard usable resolver data", async () => {
  const dns = await runDnsLeakTest({
    fetchImpl: makeFetch({ probeFail: true }),
    probeCount: 2,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });

  assert.equal(dns.status, "ok");
  assert.equal(dns.probes.every((probe) => probe.status === "network_error"), true);
  assert.deepEqual(dns.errors, []);
  assert.equal(analyzeDnsLeak({ dns }).status, PRIVACY_STATUS.PASSED);
});

test("DNS service failures, permission denial, and cancellation produce honest statuses", async () => {
  const dns = await runDnsLeakTest({
    fetchImpl: makeFetch({ idStatus: 500 }),
    probeCount: 1,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });
  assert.equal(dns.status, "error");
  assert.equal(analyzeDnsLeak({ dns }).status, PRIVACY_STATUS.INCONCLUSIVE);

  const denied = analyzeDnsLeak({ dns: null, enabled: true, permissionGranted: false });
  assert.equal(denied.status, PRIVACY_STATUS.NOT_TESTED);
  assert.match(denied.summary, /permission/);

  const controller = new AbortController();
  controller.abort();
  const cancelled = await runDnsLeakTest({
    fetchImpl: makeFetch(),
    signal: controller.signal,
    probeCount: 1,
    settleMs: 0
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(analyzeDnsLeak({ dns: cancelled }).status, PRIVACY_STATUS.CANCELLED);
});

test("a service-level error entry is inconclusive, not a fabricated conclusion", async () => {
  const dns = await runDnsLeakTest({
    fetchImpl: makeFetch({
      payload: [{ type: "error", text: "Test id not found." }]
    }),
    probeCount: 1,
    settleMs: 0,
    timeoutMs: 100,
    probeTimeoutMs: 100,
    resultTimeoutMs: 100
  });
  assert.equal(dns.status, "error");
  assert.equal(dns.error.code, "SERVICE_ERROR");
  assert.equal(analyzeDnsLeak({ dns }).status, PRIVACY_STATUS.INCONCLUSIVE);
});

test("the DNS module never presents a normal lookup as a complete system-wide test", () => {
  const check = analyzeDnsLeak({
    dns: {
      status: "ok",
      resolvers: [{ ip: "8.8.8.8", org: "Google" }],
      conclusion: "No leak detected.",
      probes: []
    }
  });
  assert.match(check.summary, /browser's resolver path/);
});

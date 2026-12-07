import test from "node:test";
import assert from "node:assert/strict";

import { runPrivacyCheck } from "../modules/privacy/runner.js";
import { PRIVACY_OVERALL, PRIVACY_STATUS } from "../modules/privacy/constants.js";
import { createClock } from "./helpers/fakes.mjs";
import { fakeResponse, fakeRtcFactory, fakeStorageArea } from "./helpers/privacy-fakes.mjs";

const baseResult = {
  ipv4: "8.8.8.8",
  ipv6: "2001:4860:4860::8888",
  status: "ok",
  errors: { ipv4: null, ipv6: null },
  intelligence: {
    provider: "ipwho.is",
    data: {
      asn: "AS15169",
      asnOrganization: "Google LLC",
      isp: "Google LLC"
    }
  }
};

function ipqueryPayload(overrides = {}) {
  return {
    ip: "8.8.8.8",
    isp: { asn: "AS15169", org: "Google LLC", isp: "Google LLC" },
    location: { country: "United States", country_code: "US" },
    risk: {
      is_vpn: false,
      is_tor: false,
      is_proxy: false,
      is_datacenter: false,
      risk_score: 0,
      ...overrides
    }
  };
}

function makeFetch({ risk = {}, fail = false, ipqueryStatus = 200 } = {}) {
  const calls = [];
  async function fetchImpl(url) {
    calls.push(url);
    if (fail) throw new TypeError("network is unreachable");

    const parsed = new URL(url);
    if (parsed.hostname === "api.ipquery.io") {
      return fakeResponse(ipqueryPayload(risk), { status: ipqueryStatus });
    }
    if (
      parsed.hostname === "speed.cloudflare.com" ||
      parsed.hostname === "api.ipify.org" ||
      parsed.hostname === "api64.ipify.org" ||
      parsed.hostname === "api6.ipify.org"
    ) {
      return fakeResponse("{}");
    }
    throw new TypeError(`Unexpected URL: ${url}`);
  }
  fetchImpl.calls = calls;
  return fetchImpl;
}

function makeOptions(overrides = {}) {
  return {
    webRtc: true,
    dns: false,
    indicators: true,
    reputation: false,
    providers: { ipquery: true, ipapi: false },
    ...overrides
  };
}

test("a clean privacy run preserves real measurements and reports OK", async () => {
  const clock = createClock(1_000);
  const rtc = fakeRtcFactory({ candidates: [] });
  const result = await runPrivacyCheck({
    fetchImpl: makeFetch(),
    rtcFactory: rtc,
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    now: clock,
    options: makeOptions()
  });

  assert.equal(result.status, PRIVACY_OVERALL.OK);
  assert.equal(result.connectivity.internet.status, "online");
  assert.equal(result.primary.ipv4, "8.8.8.8");
  assert.equal(result.webrtc.testStatus, "complete");
  assert.equal(result.exposure.webrtc.status, PRIVACY_STATUS.PASSED);
  assert.equal(result.exposure.ipv4.status, PRIVACY_STATUS.PASSED);
  assert.equal(result.exposure.ipv6.status, PRIVACY_STATUS.PASSED);
  assert.equal(result.indicators.status, PRIVACY_STATUS.PASSED);
  assert.equal(result.dns.status, PRIVACY_STATUS.NOT_TESTED);
  assert.equal(result.reputation.status, PRIVACY_STATUS.NOT_TESTED);
  assert.deepEqual(result.errors, []);
  assert.equal(rtc.calls[0].closed, true);
});

test("datacenter classification degrades the result without claiming a VPN", async () => {
  const result = await runPrivacyCheck({
    fetchImpl: makeFetch({ risk: { is_datacenter: true } }),
    rtcFactory: fakeRtcFactory({ candidates: [] }),
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    options: makeOptions()
  });

  assert.equal(result.status, PRIVACY_OVERALL.DEGRADED);
  assert.equal(result.indicators.status, PRIVACY_STATUS.WARNING);
  assert.match(result.indicators.summary, /not proof/);
});

test("offline runs skip network-only checks and never invent candidate or resolver data", async () => {
  const result = await runPrivacyCheck({
    fetchImpl: makeFetch({ fail: true }),
    rtcFactory: fakeRtcFactory({ candidates: [] }),
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    options: makeOptions()
  });

  assert.equal(result.status, PRIVACY_OVERALL.OFFLINE);
  assert.equal(result.connectivity.internet.status, "offline");
  assert.equal(result.webrtc.testStatus, "skipped");
  assert.equal(result.exposure.webrtc.status, PRIVACY_STATUS.NOT_TESTED);
  assert.equal(result.dns.status, PRIVACY_STATUS.NOT_TESTED);
  assert.equal(result.indicators.status, PRIVACY_STATUS.NOT_TESTED);
  assert.match(result.indicators.summary, /offline/);
});

test("denied DNS permission is reported as not tested without a fabricated result", async () => {
  const fetchImpl = makeFetch();
  const result = await runPrivacyCheck({
    fetchImpl,
    rtcFactory: fakeRtcFactory({ candidates: [] }),
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    options: makeOptions({ dns: true, dnsPermissionGranted: false })
  });

  assert.equal(result.dns.status, PRIVACY_STATUS.NOT_TESTED);
  assert.match(result.dns.summary, /permission/);
  assert.equal(
    fetchImpl.calls.some((url) => url.includes("bash.ws")),
    false
  );
});

test("provider failure leaves exposure measurements intact and marks indicators inconclusive", async () => {
  const result = await runPrivacyCheck({
    fetchImpl: makeFetch({ ipqueryStatus: 500 }),
    rtcFactory: fakeRtcFactory({ candidates: [] }),
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    options: makeOptions()
  });

  assert.equal(result.exposure.webrtc.status, PRIVACY_STATUS.PASSED);
  assert.equal(result.indicators.status, PRIVACY_STATUS.INCONCLUSIVE);
  assert.equal(result.status, PRIVACY_OVERALL.DEGRADED);
  assert.match(result.errors[0].scope, /reputation:ipquery/);
});

test("pre-cancelled runs return cancellation instead of an error or empty success", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await runPrivacyCheck({
    fetchImpl: makeFetch(),
    rtcFactory: fakeRtcFactory({ candidates: [] }),
    getBaseResult: async () => baseResult,
    storageArea: fakeStorageArea(),
    signal: controller.signal,
    options: makeOptions()
  });

  assert.equal(result.status, PRIVACY_OVERALL.CANCELLED);
  assert.equal(result.webrtc.testStatus, "skipped");
  assert.equal(result.dns.status, PRIVACY_STATUS.CANCELLED);
  assert.equal(result.exposure.webrtc.status, PRIVACY_STATUS.NOT_TESTED);
});

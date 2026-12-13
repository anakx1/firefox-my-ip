import test from "node:test";
import assert from "node:assert/strict";

import {
  collectErrors,
  computeDataUsage,
  deriveOverallStatus,
  runDiagnostics
} from "../modules/diagnostics/runner.js";
import { createClock } from "./helpers/fakes.mjs";
import {
  fakeXhrFactory,
  okResponse,
  streamResponse
} from "./helpers/diagnostics-fakes.mjs";

function makeFetch({ latencyControl = null } = {}) {
  return async (url, options) => {
    const parsed = new URL(url);

    if (parsed.hostname === "api.ipify.org" || parsed.hostname === "api6.ipify.org") {
      return okResponse();
    }
    if (parsed.hostname === "api64.ipify.org") {
      return okResponse();
    }
    if (parsed.hostname === "speed.cloudflare.com" && parsed.pathname === "/__down") {
      const bytes = Number(parsed.searchParams.get("bytes"));
      if (bytes === 1) return latencyControl?.(options) ?? okResponse({ body: "0" });
      if (bytes > 1_000_000) {
        return streamResponse({
          chunks: [new Uint8Array(bytes)],
          contentLength: bytes
        });
      }
      return okResponse();
    }

    throw new TypeError(`Unexpected URL: ${url}`);
  };
}

function baseConnectivity() {
  return {
    internet: { status: "online", successful: 4, total: 4 },
    ipv4: { state: "available" },
    ipv6: { state: "available" }
  };
}

test("a complete required run reports OK and skips optional speed tests", async () => {
  const clock = createClock(0);
  const result = await runDiagnostics({
    fetchImpl: makeFetch({
      latencyControl: () => {
        clock.advance(25);
        return okResponse({ body: "0" });
      }
    }),
    now: clock,
    latencySamples: 3,
    latencyIntervalMs: 0,
    includeDownload: false,
    includeUpload: false
  });

  assert.equal(result.status, "ok");
  assert.equal(result.connectivity.internet.status, "online");
  assert.equal(result.latency.status, "ok");
  assert.equal(result.latency.stats.count, 3);
  assert.equal(result.download.status, "skipped");
  assert.equal(result.download.reason, "optional");
  assert.equal(result.upload.status, "skipped");
  assert.equal(result.upload.reason, "optional");
  assert.equal(result.dataUsage.total, 0);
  assert.deepEqual(result.errors, []);
});

test("selected speed tests are measured and counted in data usage", async () => {
  const clock = createClock(0);
  const result = await runDiagnostics({
    fetchImpl: makeFetch({
      latencyControl: () => {
        clock.advance(25);
        return okResponse({ body: "0" });
      }
    }),
    xhrFactory: fakeXhrFactory({ progress: [1_000_000] }),
    now: clock,
    latencySamples: 3,
    latencyIntervalMs: 0,
    includeDownload: true,
    includeUpload: true
  });

  assert.equal(result.status, "ok");
  assert.equal(result.download.status, "ok");
  assert.equal(result.download.bytes, 40_000_000);
  assert.equal(result.download.streams, 4);
  assert.equal(result.upload.status, "ok");
  assert.equal(result.upload.bytes, 1_000_000);
  assert.deepEqual(result.dataUsage, {
    downloaded: 40_000_000,
    uploaded: 1_000_000,
    total: 41_000_000
  });
});

test("offline runs skip latency and speed tests instead of fabricating results", async () => {
  const clock = createClock(0);
  const fetchImpl = async () => {
    throw new TypeError("network is unreachable");
  };

  const result = await runDiagnostics({
    fetchImpl,
    now: clock,
    latencySamples: 3,
    latencyIntervalMs: 0,
    includeDownload: true,
    includeUpload: true
  });

  assert.equal(result.status, "offline");
  assert.equal(result.connectivity.internet.status, "offline");
  assert.equal(result.latency.status, "skipped");
  assert.equal(result.latency.reason, "offline");
  assert.equal(result.download.status, "skipped");
  assert.equal(result.upload.status, "skipped");
  assert.equal(result.dataUsage.total, 0);
  assert.equal(result.errors.length, 4);
});

test("cancelling during latency stops the remaining tests and preserves partial results", async () => {
  const clock = createClock(0);
  const controller = new AbortController();
  let latencyCalls = 0;

  const result = await runDiagnostics({
    fetchImpl: makeFetch({
      latencyControl: () => {
        latencyCalls += 1;
        if (latencyCalls === 1) {
          clock.advance(20);
          return okResponse({ body: "0" });
        }
        controller.abort();
        throw new Error("aborted");
      }
    }),
    signal: controller.signal,
    now: clock,
    latencySamples: 5,
    latencyIntervalMs: 0,
    includeDownload: true,
    includeUpload: true
  });

  assert.equal(result.status, "cancelled");
  assert.equal(result.connectivity.internet.status, "online");
  assert.equal(result.latency.status, "cancelled");
  assert.equal(result.download.status, "skipped");
  assert.equal(result.download.reason, "cancelled");
  assert.equal(result.upload.status, "skipped");
  assert.equal(result.upload.reason, "cancelled");
});

test("cancelling during connectivity marks the run cancelled instead of offline", async () => {
  const clock = createClock(0);
  const controller = new AbortController();

  const result = await runDiagnostics({
    fetchImpl: async () => {
      controller.abort();
      throw new Error("aborted");
    },
    signal: controller.signal,
    now: clock,
    latencySamples: 3,
    latencyIntervalMs: 0,
    includeDownload: true,
    includeUpload: true
  });

  assert.equal(result.status, "cancelled");
  assert.equal(result.connectivity.internet.status, "cancelled");
  assert.equal(result.connectivity.ipv4.state, "cancelled");
  assert.equal(result.connectivity.ipv6.state, "cancelled");
  assert.equal(result.latency.status, "skipped");
  assert.equal(result.latency.reason, "cancelled");
  assert.equal(result.download.reason, "cancelled");
  assert.equal(result.upload.reason, "cancelled");
});

test("overall status is degraded for IPv6 unavailability or failed optional tests", () => {
  const ok = {
    connectivity: baseConnectivity(),
    latency: { status: "ok" },
    download: { status: "skipped", reason: "optional" },
    upload: { status: "skipped", reason: "optional" },
    includeDownload: false,
    includeUpload: false,
    cancelled: false
  };
  assert.equal(deriveOverallStatus(ok), "ok");

  const noIpv6 = {
    ...ok,
    connectivity: {
      ...baseConnectivity(),
      ipv6: { state: "unavailable" }
    }
  };
  assert.equal(deriveOverallStatus(noIpv6), "degraded");

  assert.equal(deriveOverallStatus({ ...ok, cancelled: true }), "cancelled");
  assert.equal(
    deriveOverallStatus({
      ...ok,
      connectivity: { ...baseConnectivity(), internet: { status: "offline" } }
    }),
    "offline"
  );
  assert.equal(deriveOverallStatus({ ...ok, connectivity: null }), "error");
  assert.equal(
    deriveOverallStatus({
      ...ok,
      includeDownload: true,
      download: { status: "http_error" }
    }),
    "degraded"
  );
});

test("data usage and collected errors include partial and explicit failures", () => {
  const result = {
    connectivity: {
      endpoints: [
        {
          id: "ipv6-ipify",
          error: { code: "NETWORK", message: "Could not reach the endpoint." }
        }
      ]
    },
    latency: {
      samples: [{ index: 2, error: { code: "TIMEOUT", message: "Timed out." } }]
    },
    download: { bytes: 125, error: { code: "CANCELLED", message: "Cancelled." } },
    upload: { bytes: 50, error: { code: "NETWORK", message: "Unreachable." } },
    runError: { scope: "run", code: "INTERNAL", message: "Stopped." }
  };

  assert.deepEqual(computeDataUsage(result), {
    downloaded: 125,
    uploaded: 50,
    total: 175
  });

  const errors = collectErrors(result);
  assert.equal(errors.length, 5);
  assert.equal(errors[0].scope, "connectivity:ipv6-ipify");
  assert.equal(errors[1].scope, "latency:2");
  assert.equal(errors[2].scope, "download");
  assert.equal(errors[3].scope, "upload");
  assert.equal(errors[4].scope, "run");
});

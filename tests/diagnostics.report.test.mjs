import test from "node:test";
import assert from "node:assert/strict";

import { buildDiagnosticsReport, reportFilename } from "../modules/diagnostics/report.js";

const startedAt = Date.parse("2026-12-07T12:00:00.000Z");
const completedAt = Date.parse("2026-12-07T12:00:12.000Z");

function makeResult() {
  return {
    status: "degraded",
    startedAt,
    completedAt,
    connectivity: {
      internet: { status: "degraded", successful: 3, responded: 4, total: 4 },
      ipv4: {
        state: "available",
        probe: { status: "ok", httpStatus: 200, latencyMs: 120 }
      },
      ipv6: {
        state: "unavailable",
        probe: { status: "network_error", httpStatus: null, latencyMs: 20 }
      },
      endpoints: [
        {
          id: "internet-cloudflare",
          group: "internet",
          family: "dual",
          label: "Cloudflare speed endpoint",
          url: "https://speed.cloudflare.com/__down?bytes=0",
          status: "ok",
          httpStatus: 200,
          latencyMs: 10
        },
        {
          id: "ipv6-ipify",
          group: "ipv6",
          family: "ipv6",
          label: "ipify IPv6-only",
          url: "https://api6.ipify.org?format=json",
          status: "network_error",
          httpStatus: null,
          latencyMs: 20,
          error: { code: "NETWORK", message: "Could not reach the endpoint." }
        }
      ]
    },
    latency: {
      status: "degraded",
      url: "https://speed.cloudflare.com/__down?bytes=1",
      requested: 5,
      successful: 4,
      failed: 1,
      cancelled: 0,
      samples: [],
      stats: { min: 100, max: 400, average: 200, median: 200, count: 4 }
    },
    download: {
      status: "ok",
      bytes: 5_000_000,
      expectedBytes: 5_000_000,
      elapsedMs: 2_000,
      mbps: 20,
      httpStatus: 200,
      error: null
    },
    upload: { status: "skipped", reason: "optional" },
    dataUsage: { downloaded: 5_000_000, uploaded: 0, total: 5_000_000 },
    errors: [
      {
        scope: "connectivity:ipv6-ipify",
        code: "NETWORK",
        message: "Could not reach the endpoint."
      }
    ]
  };
}

test("the report includes every diagnostic section, timestamp and real measurement", () => {
  const report = buildDiagnosticsReport(makeResult(), {
    generatedAt: Date.parse("2026-12-07T12:01:00.000Z"),
    version: "1.3.0"
  });

  assert.match(report, /My IP — Network Diagnostics Report/);
  assert.match(report, /Generated: 2026-12-07T12:01:00\.000Z/);
  assert.match(report, /Extension version: 1\.3\.0/);
  assert.match(report, /Overall status: DEGRADED/);
  assert.match(report, /Run started: 2026-12-07T12:00:00\.000Z/);
  assert.match(report, /Run completed: 2026-12-07T12:00:12\.000Z/);
  assert.match(report, /Internet: Degraded — 3 of 4 endpoints healthy; 4 responded\./);
  assert.match(report, /IPv4: Available — Reachable · HTTP 200 · 120\.0 ms\./);
  assert.match(report, /IPv6: Unavailable — Unreachable · 20\.0 ms\./);
  assert.match(report, /Cloudflare speed endpoint \(dual\): Reachable · HTTP 200 · 10\.0 ms/);
  assert.match(report, /ipify IPv6-only \(ipv6\): Unreachable · 20\.0 ms/);
  assert.match(report, /HTTP LATENCY/);
  assert.match(report, /Minimum: 100\.0 ms/);
  assert.match(report, /Maximum: 400\.0 ms/);
  assert.match(report, /Average: 200\.0 ms/);
  assert.match(report, /Median: 200\.0 ms/);
  assert.match(report, /Successful: 4/);
  assert.match(report, /Failed: 1/);
  assert.match(report, /DOWNLOAD SPEED \(OPTIONAL\)/);
  assert.match(report, /Speed: 20\.00 Mbps/);
  assert.match(report, /UPLOAD SPEED \(OPTIONAL\)/);
  assert.match(report, /Status: Not run \(optional\)\./);
  assert.match(report, /DATA USAGE/);
  assert.match(report, /Total: 5\.00 MB/);
  assert.match(report, /ERRORS/);
  assert.match(report, /connectivity:ipv6-ipify: NETWORK — Could not reach the endpoint\./);
  assert.match(report, /not an ICMP ping/);
  assert.match(report, /generated test data only/);
});

test("missing statistics and skipped tests are reported explicitly, never fabricated", () => {
  const result = makeResult();
  result.latency.status = "failed";
  result.latency.stats = null;
  result.download = { status: "skipped", reason: "offline" };
  result.upload = { status: "skipped", reason: "cancelled" };

  const report = buildDiagnosticsReport(result, { version: "1.3.0" });

  assert.match(report, /Statistics: Not available \(no successful samples\)\./);
  assert.doesNotMatch(report, /Minimum: 0/);
  assert.match(report, /Status: Not run \(offline\)\./);
  assert.match(report, /Status: Not run \(cancelled\)\./);
});

test("a report can be generated before any diagnostics run", () => {
  const report = buildDiagnosticsReport(null, { version: "1.3.0" });
  assert.match(report, /No diagnostics have been run\./);
  assert.doesNotMatch(report, /Overall status:/);
});

test("report filenames are stable and timestamped", () => {
  assert.equal(
    reportFilename({ completedAt: Date.parse("2026-12-07T12:34:56.000Z") }),
    "my-ip-diagnostics-20261207-123456Z.txt"
  );
  assert.equal(reportFilename({ completedAt: "not-a-date" }), "my-ip-diagnostics.txt");
});

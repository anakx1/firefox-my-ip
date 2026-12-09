import test from "node:test";
import assert from "node:assert/strict";

import {
  ACTIVITY_SCHEMA_VERSION,
  DIAGNOSTICS_SUMMARY_KEY,
  PRIVACY_SUMMARY_KEY,
  buildDiagnosticsSummary,
  buildPrivacySummary,
  clearActivitySummaries,
  normalizeDiagnosticsSummary,
  normalizePrivacySummary,
  readDiagnosticsSummary,
  readPrivacySummary,
  saveDiagnosticsSummary,
  savePrivacySummary
} from "../modules/settings/activity.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const NOW = 1_700_000_000_000;

test("diagnostics summaries retain statuses, counts and latency but no network identifiers", () => {
  const summary = buildDiagnosticsSummary({
    status: "partial",
    startedAt: NOW - 1_000,
    completedAt: NOW,
    connectivity: {
      internet: { status: "ok", endpoint: "https://secret.example/path" },
      ipv4: { state: "ok", address: "203.0.113.10" },
      ipv6: { state: "unavailable", address: "2001:db8::1" }
    },
    latency: {
      status: "ok",
      average: 41.2,
      median: 39,
      successful: 4,
      failed: 1,
      samples: [
        { ok: true, endpoint: "https://secret.example/1", ip: "203.0.113.10" },
        { ok: false, endpoint: "https://secret.example/2", ip: "203.0.113.10" }
      ]
    },
    dataUsage: { downloaded: 1024, uploaded: 512, total: 1536 },
    errors: [{ message: "https://secret.example failed for 203.0.113.10" }]
  });

  assert.deepEqual(summary, {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "partial",
    startedAt: NOW - 1_000,
    completedAt: NOW,
    connectivity: { internet: "ok", ipv4: "ok", ipv6: "unavailable" },
    latency: { status: "ok", average: 41.2, median: 39, successful: 4, failed: 1 },
    dataUsage: { downloaded: 1024, uploaded: 512, total: 1536 },
    errorCount: 1
  });

  const serialized = JSON.stringify(summary);
  assert.doesNotMatch(serialized, /203\.0\.113\.10|2001:db8|secret\.example/);
});

test("latency sample counts are derived when explicit totals are absent", () => {
  const summary = buildDiagnosticsSummary({
    status: "ok",
    latency: {
      status: "ok",
      samples: [{ ok: true }, { ok: true }, { ok: false }, null]
    }
  });

  assert.equal(summary.latency.successful, 2);
  assert.equal(summary.latency.failed, 1);
  assert.equal(summary.errorCount, 0);
});

test("privacy summaries retain only check statuses and counts", () => {
  const summary = buildPrivacySummary({
    status: "partial",
    completedAt: NOW,
    exposure: {
      webrtc: {
        status: "exposed",
        candidates: [{ address: "203.0.113.10", type: "srflx" }]
      },
      ipv4: { status: "match", publicAddress: "203.0.113.10" },
      ipv6: { status: "unavailable", publicAddress: "2001:db8::1" }
    },
    dns: {
      status: "observed",
      resolvers: [{ ip: "198.51.100.53", provider: "Secret Resolver" }]
    },
    indicators: { status: "clean", provider: "ipapi.is", apiKey: "secret-key" },
    reputation: { status: "not_tested", apiKey: "secret-key" },
    errors: [{ message: "secret-key was rejected for 203.0.113.10" }]
  });

  assert.deepEqual(summary, {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "partial",
    completedAt: NOW,
    checks: {
      webrtc: "exposed",
      dns: "observed",
      ipv4: "match",
      ipv6: "unavailable",
      indicators: "clean",
      reputation: "not_tested"
    },
    errorCount: 1
  });
  assert.doesNotMatch(
    JSON.stringify(summary),
    /203\.0\.113\.10|2001:db8|198\.51\.100|secret-key|Secret Resolver/
  );
});

test("summary normalization rejects unknown schemas, unsafe text and invalid numbers", () => {
  const emptyDiagnostics = normalizeDiagnosticsSummary({ schemaVersion: 99, status: "ok" });
  assert.equal(emptyDiagnostics.status, "not_run");
  assert.equal(emptyDiagnostics.completedAt, null);

  const diagnostics = normalizeDiagnosticsSummary({
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "ok <script>",
    startedAt: -1,
    connectivity: { internet: "ok", ipv4: "unexpected text", ipv6: "unavailable" },
    latency: { average: "not a number", median: 10, successful: -2 },
    dataUsage: { downloaded: "10", uploaded: null, total: 10 },
    errorCount: -1
  });
  assert.equal(diagnostics.status, "unknown");
  assert.equal(diagnostics.startedAt, null);
  assert.equal(diagnostics.connectivity.ipv4, "unknown");
  assert.equal(diagnostics.latency.average, null);
  assert.equal(diagnostics.latency.median, 10);
  assert.equal(diagnostics.latency.successful, null);
  assert.equal(diagnostics.dataUsage.downloaded, 10);
  assert.equal(diagnostics.dataUsage.uploaded, 0);
  assert.equal(diagnostics.errorCount, 0);

  const privacy = normalizePrivacySummary({
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "ok",
    completedAt: NOW,
    checks: { webrtc: "exposed", dns: "<bad>", ipv4: null, ipv6: "not_tested" }
  });
  assert.equal(privacy.status, "ok");
  assert.equal(privacy.checks.webrtc, "exposed");
  assert.equal(privacy.checks.dns, "not_tested");
  assert.equal(privacy.checks.ipv4, "not_tested");
  assert.equal(privacy.checks.reputation, "not_tested");
});

test("activity summaries save, read and clear through storage.local", async () => {
  const area = createFakeArea();
  const savedDiagnostics = await saveDiagnosticsSummary({
    area,
    result: { status: "ok", completedAt: NOW, dataUsage: { total: 5 } }
  });
  const savedPrivacy = await savePrivacySummary({
    area,
    result: { status: "ok", completedAt: NOW, dns: { status: "not_tested" } }
  });
  assert.equal(savedDiagnostics, true);
  assert.equal(savedPrivacy, true);
  assert.ok(area.data.has(DIAGNOSTICS_SUMMARY_KEY));
  assert.ok(area.data.has(PRIVACY_SUMMARY_KEY));

  const diagnostics = await readDiagnosticsSummary({ area });
  const privacy = await readPrivacySummary({ area });
  assert.equal(diagnostics.status, "ok");
  assert.equal(diagnostics.dataUsage.total, 5);
  assert.equal(privacy.status, "ok");
  assert.equal(privacy.checks.dns, "not_tested");

  assert.equal(await clearActivitySummaries({ area }), true);
  assert.equal(area.data.has(DIAGNOSTICS_SUMMARY_KEY), false);
  assert.equal(area.data.has(PRIVACY_SUMMARY_KEY), false);
});

test("activity storage failures return empty summaries and do not throw", async () => {
  const area = createFakeArea();
  area.failGet = new Error("read failed");
  area.failSet = new Error("write failed");
  const diagnostics = await readDiagnosticsSummary({ area });
  const privacy = await readPrivacySummary({ area });
  assert.equal(diagnostics.status, "not_run");
  assert.equal(privacy.status, "not_run");
  assert.equal(await saveDiagnosticsSummary({ area, result: {} }), false);
  assert.equal(await clearActivitySummaries({ area: null }), false);
});

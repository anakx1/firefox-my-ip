"use strict";

/**
 * Privacy-safe summaries of the last diagnostics/privacy runs.
 *
 * Only statuses, counts, timestamps and latency statistics are stored. Raw
 * findings (IPs, ICE candidates, resolver addresses, API keys, report text) are
 * intentionally excluded.
 */
export const ACTIVITY_SCHEMA_VERSION = 1;
export const DIAGNOSTICS_SUMMARY_KEY = "lastDiagnosticsSummary";
export const PRIVACY_SUMMARY_KEY = "lastPrivacySummary";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeStatus(value, fallback = "unknown") {
  return typeof value === "string" && /^[a-z0-9_]{1,32}$/.test(value) ? value : fallback;
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function safeTimestamp(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function emptyDiagnostics() {
  return {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "not_run",
    startedAt: null,
    completedAt: null,
    connectivity: { internet: "not_run", ipv4: "not_run", ipv6: "not_run" },
    latency: {
      status: "not_run",
      average: null,
      median: null,
      successful: null,
      failed: null
    },
    dataUsage: { downloaded: 0, uploaded: 0, total: 0 },
    errorCount: 0
  };
}

function emptyPrivacy() {
  return {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: "not_run",
    completedAt: null,
    checks: {
      webrtc: "not_tested",
      dns: "not_tested",
      ipv4: "not_tested",
      ipv6: "not_tested",
      indicators: "not_tested",
      reputation: "not_tested"
    },
    errorCount: 0
  };
}

export function normalizeDiagnosticsSummary(raw) {
  const base = emptyDiagnostics();
  if (!isPlainObject(raw) || raw.schemaVersion !== ACTIVITY_SCHEMA_VERSION) return base;

  const connectivity = isPlainObject(raw.connectivity) ? raw.connectivity : {};
  const latency = isPlainObject(raw.latency) ? raw.latency : {};
  const usage = isPlainObject(raw.dataUsage) ? raw.dataUsage : {};

  return {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: safeStatus(raw.status),
    startedAt: safeTimestamp(raw.startedAt),
    completedAt: safeTimestamp(raw.completedAt),
    connectivity: {
      internet: safeStatus(connectivity.internet),
      ipv4: safeStatus(connectivity.ipv4),
      ipv6: safeStatus(connectivity.ipv6)
    },
    latency: {
      status: safeStatus(latency.status),
      average: safeNumber(latency.average),
      median: safeNumber(latency.median),
      successful: safeNumber(latency.successful),
      failed: safeNumber(latency.failed)
    },
    dataUsage: {
      downloaded: safeNumber(usage.downloaded) ?? 0,
      uploaded: safeNumber(usage.uploaded) ?? 0,
      total: safeNumber(usage.total) ?? 0
    },
    errorCount: safeNumber(raw.errorCount) ?? 0
  };
}

export function normalizePrivacySummary(raw) {
  const base = emptyPrivacy();
  if (!isPlainObject(raw) || raw.schemaVersion !== ACTIVITY_SCHEMA_VERSION) return base;

  const checks = isPlainObject(raw.checks) ? raw.checks : {};
  return {
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: safeStatus(raw.status),
    completedAt: safeTimestamp(raw.completedAt),
    checks: {
      webrtc: safeStatus(checks.webrtc, "not_tested"),
      dns: safeStatus(checks.dns, "not_tested"),
      ipv4: safeStatus(checks.ipv4, "not_tested"),
      ipv6: safeStatus(checks.ipv6, "not_tested"),
      indicators: safeStatus(checks.indicators, "not_tested"),
      reputation: safeStatus(checks.reputation, "not_tested")
    },
    errorCount: safeNumber(raw.errorCount) ?? 0
  };
}

export function buildDiagnosticsSummary(result) {
  const latencySamples = Array.isArray(result?.latency?.samples) ? result.latency.samples : [];
  const succeeded = (sample) => sample?.ok === true || sample?.status === "ok";
  const successful = latencySamples.filter(succeeded).length;
  const failed = latencySamples.filter((sample) => sample && !succeeded(sample)).length;

  return normalizeDiagnosticsSummary({
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: result?.status,
    startedAt: result?.startedAt,
    completedAt: result?.completedAt,
    connectivity: {
      internet: result?.connectivity?.internet?.status,
      ipv4: result?.connectivity?.ipv4?.state,
      ipv6: result?.connectivity?.ipv6?.state
    },
    latency: {
      status: result?.latency?.status,
      average: result?.latency?.average,
      median: result?.latency?.median,
      successful: Number.isFinite(result?.latency?.successful)
        ? result.latency.successful
        : successful,
      failed: Number.isFinite(result?.latency?.failed) ? result.latency.failed : failed
    },
    dataUsage: result?.dataUsage,
    errorCount: Array.isArray(result?.errors) ? result.errors.length : 0
  });
}

export function buildPrivacySummary(result) {
  return normalizePrivacySummary({
    schemaVersion: ACTIVITY_SCHEMA_VERSION,
    status: result?.status,
    completedAt: result?.completedAt,
    checks: {
      webrtc: result?.exposure?.webrtc?.status,
      dns: result?.dns?.status,
      ipv4: result?.exposure?.ipv4?.status,
      ipv6: result?.exposure?.ipv6?.status,
      indicators: result?.indicators?.status,
      reputation: result?.reputation?.status
    },
    errorCount: Array.isArray(result?.errors) ? result.errors.length : 0
  });
}

async function readKey(area, key, normalize) {
  if (!area || typeof area.get !== "function") return normalize(null);
  try {
    const data = await area.get(key);
    return normalize(data?.[key]);
  } catch {
    return normalize(null);
  }
}

async function writeKey(area, key, value, onError) {
  if (!area || typeof area.set !== "function") return false;
  try {
    await area.set({ [key]: value });
    return true;
  } catch (error) {
    onError?.(error);
    return false;
  }
}

export function readDiagnosticsSummary({ area, onError } = {}) {
  return readKey(area, DIAGNOSTICS_SUMMARY_KEY, normalizeDiagnosticsSummary).catch((error) => {
    onError?.(error);
    return normalizeDiagnosticsSummary(null);
  });
}

export function readPrivacySummary({ area, onError } = {}) {
  return readKey(area, PRIVACY_SUMMARY_KEY, normalizePrivacySummary).catch((error) => {
    onError?.(error);
    return normalizePrivacySummary(null);
  });
}

export function saveDiagnosticsSummary({ area, result, onError } = {}) {
  return writeKey(area, DIAGNOSTICS_SUMMARY_KEY, buildDiagnosticsSummary(result), onError);
}

export function savePrivacySummary({ area, result, onError } = {}) {
  return writeKey(area, PRIVACY_SUMMARY_KEY, buildPrivacySummary(result), onError);
}

export async function clearActivitySummaries({ area, onError } = {}) {
  if (!area) return false;
  try {
    if (typeof area.remove === "function") {
      await area.remove([DIAGNOSTICS_SUMMARY_KEY, PRIVACY_SUMMARY_KEY]);
    } else if (typeof area.set === "function") {
      await area.set({
        [DIAGNOSTICS_SUMMARY_KEY]: null,
        [PRIVACY_SUMMARY_KEY]: null
      });
    } else {
      return false;
    }
    return true;
  } catch (error) {
    onError?.(error);
    return false;
  }
}


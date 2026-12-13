"use strict";

import { isValidIPv4, isValidIPv6 } from "../ip/validation.js";

/**
 * Cache schema v2.
 *
 * Storage layout:
 *   ipCache    active cache entry (this module)
 *   settings   versioned UI/provider preferences (modules/settings)
 *   ipHistory  local history records (modules/history)
 *
 * A cache entry keeps both the latest attempt and the last successful values.
 * That lets the popup show explicit stale data instead of pretending a failed
 * refresh produced fresh results.
 */
export const SCHEMA_VERSION = 2;
export const SUCCESS_TTL_MS = 60_000;
export const FAILURE_TTL_MS = 10_000;
export const MAX_CLOCK_SKEW_MS = 5_000;

export const CACHE_KEY = "ipCache";
export const LEGACY_CACHE_KEY = "lastResult";
export const SETTINGS_KEY = "settings"; // owned by modules/settings/preferences.js
export const HISTORY_KEY = "ipHistory"; // owned by modules/history/store.js

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeErrorInfo(value) {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return null;
  const code = typeof value.code === "string" && value.code !== "" ? value.code.slice(0, 40) : "INTERNAL";
  const message =
    typeof value.message === "string" && value.message !== ""
      ? value.message.slice(0, 200)
      : "Unknown error.";
  return { code, message };
}

function normalizeErrors(value) {
  if (value === null || value === undefined) return { ipv4: null, ipv6: null };
  if (!isPlainObject(value)) return null;
  return {
    ipv4: normalizeErrorInfo(value.ipv4),
    ipv6: normalizeErrorInfo(value.ipv6)
  };
}

function computeStatus(ipv4, ipv6, errors) {
  if (!ipv4 && !ipv6) return "error";
  // The IPv6 endpoint is IPv6-only. A failed IPv6 lookup with a healthy IPv4
  // address is an unavailable network family, not a partial outage.
  if (errors.ipv4) return "partial";
  return "ok";
}

function normalizeLastSuccess(raw, nowMs) {
  if (!isPlainObject(raw)) return null;

  const ipv4 = raw.ipv4 === null || raw.ipv4 === undefined ? null : raw.ipv4;
  const ipv6 = raw.ipv6 === null || raw.ipv6 === undefined ? null : raw.ipv6;
  if (ipv4 !== null && !isValidIPv4(ipv4)) return null;
  if (ipv6 !== null && !isValidIPv6(ipv6)) return null;
  if (!ipv4 && !ipv6) return null;

  const completedAt = Number(raw.completedAt);
  if (!Number.isFinite(completedAt) || completedAt <= 0) return null;
  if (completedAt > nowMs + MAX_CLOCK_SKEW_MS) return null;

  return { ipv4, ipv6, completedAt };
}

/**
 * Builds a validated cache entry from a lookup attempt. Invalid addresses are
 * dropped, never stored. Failed attempts preserve the previous last success.
 */
export function buildCacheEntry(result, { previous = null, now = Date.now() } = {}) {
  const nowMs = now;

  const ipv4 = isValidIPv4(result?.ipv4) ? result.ipv4 : null;
  const ipv6 = isValidIPv6(result?.ipv6) ? result.ipv6 : null;

  const errors = normalizeErrors(result?.errors) ?? { ipv4: null, ipv6: null };
  if (ipv4) errors.ipv4 = null;
  if (ipv6) errors.ipv6 = null;

  const hasValues = Boolean(ipv4 || ipv6);
  const status = computeStatus(ipv4, ipv6, errors);

  let completedAt = Number(result?.completedAt);
  if (!Number.isFinite(completedAt) || completedAt <= 0) completedAt = nowMs;
  completedAt = Math.min(completedAt, nowMs + MAX_CLOCK_SKEW_MS);

  let startedAt = Number(result?.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > completedAt) {
    startedAt = completedAt;
  }

  const lastSuccess = hasValues
    ? { ipv4, ipv6, completedAt }
    : normalizeLastSuccess(previous?.lastSuccess, nowMs);

  const ttl = hasValues ? SUCCESS_TTL_MS : FAILURE_TTL_MS;

  return {
    schemaVersion: SCHEMA_VERSION,
    result: { ipv4, ipv6, status, errors, startedAt, completedAt },
    lastSuccess,
    completedAt,
    expiresAt: completedAt + ttl
  };
}

/**
 * Validates a stored entry. Expiry is always recomputed from the completion
 * timestamp, so a tampered or stale `expiresAt` cannot extend the cache.
 * Returns null for corrupted, future-dated or legacy-shaped data.
 */
export function normalizeCacheEntry(raw, now = Date.now()) {
  const nowMs = now;
  if (!isPlainObject(raw) || raw.schemaVersion !== SCHEMA_VERSION) return null;
  if (!isPlainObject(raw.result)) return null;

  const { result } = raw;

  if (result.ipv4 !== null && result.ipv4 !== undefined && !isValidIPv4(result.ipv4)) return null;
  if (result.ipv6 !== null && result.ipv6 !== undefined && !isValidIPv6(result.ipv6)) return null;

  const ipv4 = result.ipv4 ?? null;
  const ipv6 = result.ipv6 ?? null;

  const startedAt = Number(result.startedAt);
  const completedAt = Number(result.completedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  if (!Number.isFinite(completedAt) || completedAt <= 0 || completedAt < startedAt) return null;

  if (completedAt > nowMs + MAX_CLOCK_SKEW_MS) return null;

  const errors = normalizeErrors(result.errors);
  if (!errors) return null;
  if (ipv4) errors.ipv4 = null;
  if (ipv6) errors.ipv6 = null;

  const hasValues = Boolean(ipv4 || ipv6);
  const ttl = hasValues ? SUCCESS_TTL_MS : FAILURE_TTL_MS;

  return {
    schemaVersion: SCHEMA_VERSION,
    result: {
      ipv4,
      ipv6,
      status: computeStatus(ipv4, ipv6, errors),
      errors,
      startedAt,
      completedAt
    },
    lastSuccess: normalizeLastSuccess(raw.lastSuccess, nowMs),
    completedAt,
    expiresAt: completedAt + ttl
  };
}

/**
 * One-time reader for the v1 flat `{ ipv4, ipv6, fetchedAt, error }` shape.
 * Legacy entries keep their original 60 s / 10 s expiry instead of gaining one.
 */
export function fromLegacyCache(raw, now = Date.now()) {
  if (!isPlainObject(raw)) return null;

  const nowMs = now;
  const fetchedAt = Number(raw.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  if (fetchedAt > nowMs + MAX_CLOCK_SKEW_MS) return null;

  const ipv4 = isValidIPv4(raw.ipv4) ? raw.ipv4 : null;
  const ipv6 = isValidIPv6(raw.ipv6) ? raw.ipv6 : null;
  const hasValues = Boolean(ipv4 || ipv6);

  const errors = { ipv4: null, ipv6: null };
  if (!hasValues && typeof raw.error === "string" && raw.error.trim() !== "") {
    const message = raw.error.trim().slice(0, 200);
    errors.ipv4 = { code: "NETWORK", message };
    errors.ipv6 = { code: "NETWORK", message };
  }

  const ttl = hasValues ? SUCCESS_TTL_MS : FAILURE_TTL_MS;

  return {
    schemaVersion: SCHEMA_VERSION,
    result: {
      ipv4,
      ipv6,
      status: hasValues ? "ok" : "error",
      errors,
      startedAt: fetchedAt,
      completedAt: fetchedAt
    },
    lastSuccess: hasValues ? { ipv4, ipv6, completedAt: fetchedAt } : null,
    completedAt: fetchedAt,
    expiresAt: fetchedAt + ttl
  };
}

export function isFresh(entry, now = Date.now()) {
  if (!isPlainObject(entry)) return false;
  if (!Number.isFinite(entry.completedAt) || !Number.isFinite(entry.expiresAt)) return false;
  if (entry.completedAt > now + MAX_CLOCK_SKEW_MS) return false;
  return now < entry.expiresAt;
}

/**
 * Converts a cache entry into the shape sent to the popup. When the latest
 * attempt failed but a previous success exists, the old values are returned
 * with `stale: true` plus the per-family errors from the failed attempt.
 */
export function toPublicResult(entry) {
  const attempt = entry.result;
  const errors = {
    ipv4: attempt.errors?.ipv4 ?? null,
    ipv6: attempt.errors?.ipv6 ?? null
  };

  if (attempt.ipv4 || attempt.ipv6) {
    return {
      ipv4: attempt.ipv4 ?? null,
      ipv6: attempt.ipv6 ?? null,
      status: attempt.status,
      errors,
      completedAt: attempt.completedAt,
      expiresAt: entry.expiresAt,
      stale: false,
      lastSuccessAt: entry.lastSuccess?.completedAt ?? attempt.completedAt
    };
  }

  if (entry.lastSuccess) {
    return {
      ipv4: entry.lastSuccess.ipv4 ?? null,
      ipv6: entry.lastSuccess.ipv6 ?? null,
      status: "error",
      errors,
      completedAt: entry.lastSuccess.completedAt,
      expiresAt: entry.expiresAt,
      stale: true,
      lastSuccessAt: entry.lastSuccess.completedAt,
      attemptedAt: attempt.completedAt
    };
  }

  return {
    ipv4: null,
    ipv6: null,
    status: "error",
    errors,
    completedAt: attempt.completedAt,
    expiresAt: entry.expiresAt,
    stale: false,
    lastSuccessAt: null,
    attemptedAt: attempt.completedAt
  };
}

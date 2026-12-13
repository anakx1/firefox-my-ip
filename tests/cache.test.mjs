import test from "node:test";
import assert from "node:assert/strict";

import {
  FAILURE_TTL_MS,
  MAX_CLOCK_SKEW_MS,
  SCHEMA_VERSION,
  SUCCESS_TTL_MS,
  buildCacheEntry,
  fromLegacyCache,
  isFresh,
  normalizeCacheEntry,
  toPublicResult
} from "../modules/storage/cache.js";
import { makeAttempt } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;

function errorInfo(code = "TIMEOUT", message = "Timed out.") {
  return { code, message };
}

function rawEntry(overrides = {}) {
  const completedAt = NOW - 1_000;
  return {
    schemaVersion: SCHEMA_VERSION,
    result: {
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::1",
      status: "ok",
      errors: { ipv4: null, ipv6: null },
      startedAt: completedAt - 50,
      completedAt
    },
    lastSuccess: { ipv4: "203.0.113.7", ipv6: "2001:db8::1", completedAt },
    completedAt,
    expiresAt: completedAt + SUCCESS_TTL_MS,
    ...overrides
  };
}

test("buildCacheEntry stores a successful result and its timestamps", () => {
  const entry = buildCacheEntry(
    makeAttempt({
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::1",
      startedAt: NOW - 100,
      completedAt: NOW
    }),
    { now: NOW }
  );

  assert.equal(entry.schemaVersion, SCHEMA_VERSION);
  assert.equal(entry.result.status, "ok");
  assert.deepEqual(entry.result.errors, { ipv4: null, ipv6: null });
  assert.equal(entry.completedAt, NOW);
  assert.equal(entry.expiresAt, NOW + SUCCESS_TTL_MS);
  assert.deepEqual(entry.lastSuccess, {
    ipv4: "203.0.113.7",
    ipv6: "2001:db8::1",
    completedAt: NOW
  });
});

test("buildCacheEntry keeps a missing IPv6 network out of the warning state", () => {
  const entry = buildCacheEntry(
    makeAttempt({
      ipv4: "203.0.113.7",
      errors: { ipv4: null, ipv6: errorInfo() },
      startedAt: NOW - 50,
      completedAt: NOW
    }),
    { now: NOW }
  );

  assert.equal(entry.result.status, "ok");
  assert.equal(entry.result.ipv4, "203.0.113.7");
  assert.equal(entry.result.ipv6, null);
  // The per-family error remains available so history can treat the family as
  // unknown instead of confirming a removal.
  assert.equal(entry.result.errors.ipv6.code, "TIMEOUT");
  assert.equal(entry.expiresAt, NOW + SUCCESS_TTL_MS);
});

test("buildCacheEntry uses the short retry TTL for total failures", () => {
  const entry = buildCacheEntry(
    makeAttempt({
      errors: { ipv4: errorInfo("NETWORK"), ipv6: errorInfo("TIMEOUT") },
      startedAt: NOW - 50,
      completedAt: NOW
    }),
    { now: NOW }
  );

  assert.equal(entry.result.status, "error");
  assert.equal(entry.lastSuccess, null);
  assert.equal(entry.expiresAt, NOW + FAILURE_TTL_MS);
});

test("buildCacheEntry preserves the last success across a failed refresh", () => {
  const successful = buildCacheEntry(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: NOW - 5_000, completedAt: NOW - 4_000 }),
    { now: NOW }
  );

  const failed = buildCacheEntry(
    makeAttempt({
      errors: { ipv4: errorInfo("NETWORK"), ipv6: errorInfo("NETWORK") },
      startedAt: NOW - 50,
      completedAt: NOW
    }),
    { previous: successful, now: NOW }
  );

  assert.deepEqual(failed.lastSuccess, successful.lastSuccess);
  assert.equal(failed.result.ipv4, null);
  assert.equal(failed.expiresAt, NOW + FAILURE_TTL_MS);
});

test("buildCacheEntry drops invalid addresses instead of caching them", () => {
  const entry = buildCacheEntry(
    makeAttempt({
      ipv4: "999.999.999.999",
      ipv6: "not:an:ipv6",
      startedAt: NOW - 10,
      completedAt: NOW
    }),
    { now: NOW }
  );

  assert.equal(entry.result.ipv4, null);
  assert.equal(entry.result.ipv6, null);
  assert.equal(entry.result.status, "error");
  assert.equal(entry.lastSuccess, null);
});

test("buildCacheEntry clamps future completion timestamps", () => {
  const entry = buildCacheEntry(
    makeAttempt({
      ipv4: "203.0.113.7",
      startedAt: NOW,
      completedAt: NOW + 3_600_000
    }),
    { now: NOW }
  );

  assert.ok(entry.completedAt <= NOW + MAX_CLOCK_SKEW_MS);
});

test("normalizeCacheEntry round-trips a valid entry", () => {
  const entry = normalizeCacheEntry(rawEntry(), NOW);
  assert.ok(entry);
  assert.equal(entry.result.ipv4, "203.0.113.7");
  assert.equal(entry.result.status, "ok");
  assert.equal(entry.expiresAt, entry.completedAt + SUCCESS_TTL_MS);
});

test("normalizeCacheEntry recomputes status and expiry from trusted fields", () => {
  const stale = NOW - 120_000;
  const raw = rawEntry({
    result: {
      ipv4: "203.0.113.7",
      ipv6: null,
      status: "error",
      errors: { ipv4: null, ipv6: null },
      startedAt: stale - 10,
      completedAt: stale
    },
    lastSuccess: null,
    completedAt: stale,
    expiresAt: NOW + 1_000_000_000
  });

  const entry = normalizeCacheEntry(raw, NOW);
  assert.ok(entry);
  assert.equal(entry.result.status, "ok");
  assert.equal(entry.expiresAt, stale + SUCCESS_TTL_MS);
  assert.equal(isFresh(entry, NOW), false);
});

test("normalizeCacheEntry rejects corrupted or future-dated entries", () => {
  const cases = [
    null,
    "cache",
    {},
    { schemaVersion: 1 },
    { schemaVersion: SCHEMA_VERSION },
    rawEntry({ result: { ...rawEntry().result, ipv4: "999.1.1.1" } }),
    rawEntry({ result: { ...rawEntry().result, ipv6: "nope" } }),
    rawEntry({ result: { ...rawEntry().result, startedAt: Number.NaN } }),
    rawEntry({
      result: { ...rawEntry().result, startedAt: NOW, completedAt: NOW - 1 }
    }),
    rawEntry({ completedAt: NOW + MAX_CLOCK_SKEW_MS + 1, result: { ...rawEntry().result, completedAt: NOW + MAX_CLOCK_SKEW_MS + 1 } }),
    rawEntry({ result: { ...rawEntry().result, errors: 5 } })
  ];

  for (const value of cases) {
    assert.equal(normalizeCacheEntry(value, NOW), null, JSON.stringify(value));
  }
});

test("normalizeCacheEntry rejects invalid last-success timestamps", () => {
  const raw = rawEntry({
    lastSuccess: { ipv4: "203.0.113.7", ipv6: null, completedAt: NOW + 60_000 }
  });
  const entry = normalizeCacheEntry(raw, NOW);
  assert.ok(entry);
  assert.equal(entry.lastSuccess, null);
});

test("fromLegacyCache converts a v1 success", () => {
  const legacy = {
    ipv4: "203.0.113.7",
    ipv6: "2001:db8::1",
    fetchedAt: NOW - 1_000,
    error: null
  };

  const entry = fromLegacyCache(legacy, NOW);
  assert.ok(entry);
  assert.equal(entry.result.status, "ok");
  assert.equal(entry.expiresAt, legacy.fetchedAt + SUCCESS_TTL_MS);
  assert.equal(isFresh(entry, NOW), true);
});

test("fromLegacyCache converts a v1 failure and preserves its message", () => {
  const legacy = {
    ipv4: null,
    ipv6: null,
    fetchedAt: NOW - 1_000,
    error: "Could not reach the IP service."
  };

  const entry = fromLegacyCache(legacy, NOW);
  assert.ok(entry);
  assert.equal(entry.result.status, "error");
  assert.equal(entry.result.errors.ipv4.message, "Could not reach the IP service.");
  assert.equal(entry.expiresAt, legacy.fetchedAt + FAILURE_TTL_MS);
  assert.equal(isFresh(entry, NOW), true);
});

test("fromLegacyCache handles invalid and missing data", () => {
  assert.equal(fromLegacyCache(null, NOW), null);
  assert.equal(fromLegacyCache({}, NOW), null);
  assert.equal(fromLegacyCache({ fetchedAt: NOW + 60_000 }, NOW), null);

  const invalidIps = fromLegacyCache(
    { ipv4: "999.1.1.1", ipv6: "nope", fetchedAt: NOW - 1_000, error: null },
    NOW
  );
  assert.ok(invalidIps);
  assert.equal(invalidIps.result.ipv4, null);
  assert.equal(invalidIps.result.ipv6, null);
  assert.equal(invalidIps.result.status, "error");
});

test("fromLegacyCache expires using the original v1 TTL", () => {
  const entry = fromLegacyCache(
    { ipv4: "203.0.113.7", ipv6: null, fetchedAt: NOW - 61_000, error: null },
    NOW
  );
  assert.ok(entry);
  assert.equal(isFresh(entry, NOW), false);
});

test("isFresh enforces the expiry boundary and clock skew", () => {
  const entry = normalizeCacheEntry(rawEntry(), NOW);
  assert.ok(entry);

  assert.equal(isFresh(entry, entry.expiresAt - 1), true);
  assert.equal(isFresh(entry, entry.expiresAt), false);
  assert.equal(isFresh({ ...entry, completedAt: NOW + MAX_CLOCK_SKEW_MS + 1 }, NOW), false);
  assert.equal(isFresh(null, NOW), false);
});

test("toPublicResult exposes successful values as fresh", () => {
  const entry = normalizeCacheEntry(rawEntry(), NOW);
  const result = toPublicResult(entry);

  assert.equal(result.ipv4, "203.0.113.7");
  assert.equal(result.status, "ok");
  assert.equal(result.stale, false);
  assert.equal(result.completedAt, entry.completedAt);
});

test("toPublicResult marks last-known values as stale after a failed refresh", () => {
  const previous = buildCacheEntry(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: NOW - 5_000, completedAt: NOW - 4_000 }),
    { now: NOW }
  );
  const failed = buildCacheEntry(
    makeAttempt({
      errors: { ipv4: errorInfo("NETWORK"), ipv6: errorInfo("TIMEOUT") },
      startedAt: NOW - 50,
      completedAt: NOW
    }),
    { previous, now: NOW }
  );

  const result = toPublicResult(failed);
  assert.equal(result.ipv4, "203.0.113.7");
  assert.equal(result.status, "error");
  assert.equal(result.stale, true);
  assert.equal(result.completedAt, previous.lastSuccess.completedAt);
  assert.equal(result.attemptedAt, NOW);
  assert.equal(result.errors.ipv4.code, "NETWORK");
});

test("toPublicResult returns null values when there is no last success", () => {
  const failed = buildCacheEntry(
    makeAttempt({
      errors: { ipv4: errorInfo("NETWORK"), ipv6: errorInfo("NETWORK") },
      startedAt: NOW - 50,
      completedAt: NOW
    }),
    { now: NOW }
  );

  const result = toPublicResult(failed);
  assert.equal(result.ipv4, null);
  assert.equal(result.ipv6, null);
  assert.equal(result.stale, false);
  assert.equal(result.status, "error");
});

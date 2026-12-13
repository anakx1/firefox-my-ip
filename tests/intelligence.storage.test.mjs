import test from "node:test";
import assert from "node:assert/strict";

import {
  INTELLIGENCE_FAILURE_TTL_MS,
  INTELLIGENCE_SUCCESS_TTL_MS,
  MAX_PROVIDER_COOLDOWN_MS
} from "../modules/intelligence/constants.js";
import { normalizeData } from "../modules/intelligence/normalize.js";
import {
  toPublicIntelligence,
  createUnavailableIntelligence
} from "../modules/intelligence/result.js";
import {
  COOLDOWNS_KEY,
  INTELLIGENCE_CACHE_SCHEMA_VERSION,
  INTELLIGENCE_KEY,
  INTELLIGENCE_SCHEMA_VERSION,
  buildIntelCacheEntry,
  createIntelligenceStorage,
  isIntelFresh,
  normalizeCooldowns,
  normalizeIntelCacheEntry
} from "../modules/storage/intelligence.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { createClock } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;
const PROVIDER = Object.freeze({
  id: "ipwhois",
  name: "IPWhois",
  homepage: "https://ipwho.is"
});
const DATA = normalizeData({
  country: "Australia",
  countryCode: "AU",
  city: "Brisbane",
  latitude: -27.4679371,
  longitude: 153.0280882,
  isp: "Cloudflare, Inc.",
  asn: "AS13335"
});

function success(overrides = {}) {
  return {
    ip: "203.0.113.7",
    family: "ipv4",
    provider: PROVIDER,
    data: DATA,
    errors: [],
    startedAt: NOW - 100,
    completedAt: NOW,
    ...overrides
  };
}

test("a successful attempt is cached for one hour and becomes last success", () => {
  const entry = buildIntelCacheEntry(success(), { now: NOW });

  assert.equal(entry.schemaVersion, INTELLIGENCE_SCHEMA_VERSION);
  assert.equal(entry.result.status, "ok");
  assert.equal(entry.result.provider.id, "ipwhois");
  assert.equal(entry.result.data.city, "Brisbane");
  assert.equal(entry.completedAt, NOW);
  assert.equal(entry.expiresAt, NOW + INTELLIGENCE_SUCCESS_TTL_MS);
  assert.deepEqual(entry.lastSuccess, {
    ip: "203.0.113.7",
    family: "ipv4",
    provider: PROVIDER,
    data: DATA,
    fetchedAt: NOW
  });
});

test("a failed attempt preserves last success only for the same address", () => {
  const previous = buildIntelCacheEntry(success(), { now: NOW });

  const same = buildIntelCacheEntry(
    {
      ip: "203.0.113.7",
      family: "ipv4",
      provider: null,
      data: null,
      errors: [{ provider: "ipwhois", code: "TIMEOUT", message: "Timed out." }],
      startedAt: NOW + 1_000,
      completedAt: NOW + 1_100
    },
    { previous, now: NOW + 1_100 }
  );

  assert.equal(same.result.status, "error");
  assert.equal(same.expiresAt, NOW + 1_100 + INTELLIGENCE_FAILURE_TTL_MS);
  assert.equal(same.lastSuccess.ip, "203.0.113.7");

  const moved = buildIntelCacheEntry(
    {
      ip: "203.0.113.8",
      family: "ipv4",
      provider: null,
      data: null,
      errors: [],
      startedAt: NOW + 1_000,
      completedAt: NOW + 1_100
    },
    { previous, now: NOW + 1_100 }
  );

  assert.equal(moved.lastSuccess, null);
});

test("failed attempts keep prior address success out of public stale data", () => {
  const previous = buildIntelCacheEntry(success(), { now: NOW });
  const moved = buildIntelCacheEntry(
    {
      ip: "203.0.113.8",
      family: "ipv4",
      provider: null,
      data: null,
      errors: [{ provider: "ipwhois", code: "NETWORK", message: "Offline." }],
      startedAt: NOW + 10,
      completedAt: NOW + 20
    },
    { previous, now: NOW + 20 }
  );

  const result = toPublicIntelligence(moved);
  assert.equal(result.stale, false);
  assert.equal(result.data.country, null);
  assert.equal(result.errors[0].code, "NETWORK");
});

test("toPublicIntelligence exposes fresh and stale data explicitly", () => {
  const previous = buildIntelCacheEntry(success(), { now: NOW });
  const fresh = toPublicIntelligence(previous, { cached: true });
  assert.equal(fresh.status, "ok");
  assert.equal(fresh.cached, true);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.fetchedAt, NOW);

  const failed = buildIntelCacheEntry(
    {
      ip: "203.0.113.7",
      family: "ipv4",
      provider: null,
      data: null,
      errors: [{ provider: "ipwhois", code: "TIMEOUT", message: "Timed out." }],
      startedAt: NOW + 10,
      completedAt: NOW + 20
    },
    { previous, now: NOW + 20 }
  );

  const stale = toPublicIntelligence(failed, { retryAfterMs: 5_000 });
  assert.equal(stale.status, "error");
  assert.equal(stale.stale, true);
  assert.equal(stale.cached, true);
  assert.equal(stale.fetchedAt, NOW);
  assert.equal(stale.provider.id, "ipwhois");
  assert.equal(stale.data.city, "Brisbane");
  assert.equal(stale.retryAfterMs, 5_000);
});

test("unavailable intelligence has no fabricated data", () => {
  const result = createUnavailableIntelligence();
  assert.equal(result.status, "unavailable");
  assert.equal(result.ip, null);
  assert.equal(result.fetchedAt, null);
  assert.equal(result.data.country, null);
  assert.deepEqual(result.errors, []);
});

test("normalizeIntelCacheEntry round-trips and recomputes trusted fields", () => {
  const entry = buildIntelCacheEntry(success(), { now: NOW });
  const tampered = {
    ...entry,
    expiresAt: NOW + 1_000_000_000,
    result: { ...entry.result, status: "error" }
  };

  const normalized = normalizeIntelCacheEntry(tampered, NOW);
  assert.ok(normalized);
  assert.equal(normalized.result.status, "ok");
  assert.equal(normalized.expiresAt, NOW + INTELLIGENCE_SUCCESS_TTL_MS);
});

test("normalizeIntelCacheEntry rejects corrupted or future-dated entries", () => {
  const entry = buildIntelCacheEntry(success(), { now: NOW });
  const cases = [
    null,
    "entry",
    {},
    { schemaVersion: 0 },
    { ...entry, schemaVersion: 99 },
    { ...entry, result: { ...entry.result, ip: "999.1.1.1" } },
    { ...entry, result: { ...entry.result, provider: { id: "bad id", name: "Bad" } } },
    { ...entry, result: { ...entry.result, startedAt: NOW + 10 } },
    { ...entry, result: { ...entry.result, errors: "none" } },
    {
      ...entry,
      result: { ...entry.result, completedAt: NOW + 60_000, startedAt: NOW },
      completedAt: NOW + 60_000
    }
  ];

  for (const value of cases) {
    assert.equal(normalizeIntelCacheEntry(value, NOW), null, JSON.stringify(value));
  }
});

test("isIntelFresh enforces expiry and clock skew", () => {
  const entry = buildIntelCacheEntry(success(), { now: NOW });
  assert.equal(isIntelFresh(entry, entry.expiresAt - 1), true);
  assert.equal(isIntelFresh(entry, entry.expiresAt), false);
  assert.equal(isIntelFresh({ ...entry, completedAt: NOW + 10_000 }, NOW), false);
  assert.equal(isIntelFresh(null, NOW), false);
});

test("cooldowns drop expired entries and clamp tampered values", () => {
  const cooldowns = normalizeCooldowns(
    {
      ipwhois: NOW + 60_000,
      expired: NOW - 1,
      huge: NOW + MAX_PROVIDER_COOLDOWN_MS * 3,
      "Bad Key": NOW + 1_000,
      invalid: "later"
    },
    NOW
  );

  assert.deepEqual(cooldowns, {
    ipwhois: NOW + 60_000,
    huge: NOW + MAX_PROVIDER_COOLDOWN_MS
  });
  assert.deepEqual(normalizeCooldowns(null, NOW), {});
});

test("intelligence storage reads, writes and clears safely", async () => {
  const clock = createClock(NOW);
  const area = createFakeArea();
  const errors = [];
  const storage = createIntelligenceStorage({
    area,
    now: clock,
    onError: (error) => errors.push(error)
  });

  const entry = buildIntelCacheEntry(success(), { now: NOW });
  assert.equal(await storage.writeIntel(entry), true);
  assert.ok(area.data.get(INTELLIGENCE_KEY));

  const read = await storage.readIntel();
  assert.equal(read.result.data.city, "Brisbane");

  assert.equal(await storage.writeCooldowns({ ipwhois: NOW + 1_000 }), true);
  assert.deepEqual(await storage.readCooldowns(), { ipwhois: NOW + 1_000 });
  assert.ok(area.data.get(COOLDOWNS_KEY));

  assert.equal(await storage.clearIntel(), true);
  assert.equal(await storage.readIntel(), null);
});

test("intelligence storage migrates the single legacy entry", async () => {
  const clock = createClock(NOW);
  const legacy = buildIntelCacheEntry(success(), { now: NOW });
  const area = createFakeArea({ [INTELLIGENCE_KEY]: legacy });
  const storage = createIntelligenceStorage({ area, now: clock });

  const read = await storage.readIntel("203.0.113.7");
  assert.equal(read.result.ip, "203.0.113.7");
  assert.equal(read.result.data.city, "Brisbane");

  const stored = area.data.get(INTELLIGENCE_KEY);
  assert.equal(stored.schemaVersion, INTELLIGENCE_CACHE_SCHEMA_VERSION);
  assert.equal(stored.entries.length, 1);
  assert.equal(stored.entries[0].entry.result.ip, "203.0.113.7");
});

test("intelligence storage keeps the 20 most recently used IPs", async () => {
  const clock = createClock(NOW);
  const area = createFakeArea();
  const storage = createIntelligenceStorage({ area, now: clock });
  const ipAt = (index) => `198.51.100.${index}`;

  for (let index = 1; index <= 20; index += 1) {
    clock.advance(1_000);
    const entry = buildIntelCacheEntry(success({ ip: ipAt(index) }), {
      now: clock.value()
    });
    assert.equal(await storage.writeIntel(entry), true);
  }

  // Promote IP 1 so IP 2 is now the least recently used entry.
  clock.advance(1_000);
  assert.equal((await storage.readIntel(ipAt(1))).result.ip, ipAt(1));

  clock.advance(1_000);
  await storage.writeIntel(
    buildIntelCacheEntry(success({ ip: ipAt(21) }), { now: clock.value() })
  );

  assert.equal(await storage.readIntel(ipAt(2)), null);
  assert.equal((await storage.readIntel(ipAt(1))).result.ip, ipAt(1));
  assert.equal((await storage.readIntel(ipAt(21))).result.ip, ipAt(21));
  assert.equal((await storage.readIntel(ipAt(3))).result.ip, ipAt(3));
  assert.equal(area.data.get(INTELLIGENCE_KEY).entries.length, 20);
});

test("intelligence storage failures are non-fatal", async () => {
  const clock = createClock(NOW);
  const area = createFakeArea();
  const errors = [];
  const storage = createIntelligenceStorage({
    area,
    now: clock,
    onError: (error) => errors.push(error)
  });

  area.failGet = new Error("read failed");
  assert.equal(await storage.readIntel(), null);
  assert.deepEqual(await storage.readCooldowns(), {});

  area.failSet = new Error("write failed");
  assert.equal(await storage.writeIntel(buildIntelCacheEntry(success(), { now: NOW })), false);
  assert.equal(await storage.writeCooldowns({ ipwhois: NOW + 1_000 }), false);
  assert.ok(errors.length >= 4);
});

test("intelligence storage rejects invalid writes and validates its area", async () => {
  const clock = createClock(NOW);
  const area = createFakeArea();
  const storage = createIntelligenceStorage({ area, now: clock });

  assert.equal(await storage.writeIntel({ schemaVersion: 0 }), false);
  assert.equal(area.data.has(INTELLIGENCE_KEY), false);
  assert.throws(() => createIntelligenceStorage({ area: {} }), TypeError);
});

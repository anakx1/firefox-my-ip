import test from "node:test";
import assert from "node:assert/strict";

import {
  CACHE_KEY,
  LEGACY_CACHE_KEY,
  buildCacheEntry,
  normalizeCacheEntry,
  toPublicResult
} from "../modules/storage/cache.js";
import { createStorage } from "../modules/storage/storage.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { makeAttempt } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;

function successfulEntry(completedAt = NOW - 1_000) {
  return buildCacheEntry(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: completedAt - 50, completedAt }),
    { now: completedAt }
  );
}

test("readCache returns a valid v2 entry", async () => {
  const area = createFakeArea({ [CACHE_KEY]: successfulEntry() });
  const storage = createStorage({ area, now: () => NOW });

  const entry = await storage.readCache();
  assert.ok(entry);
  assert.equal(entry.result.ipv4, "203.0.113.7");
});

test("readCache migrates a legacy v1 entry", async () => {
  const area = createFakeArea({
    [LEGACY_CACHE_KEY]: {
      ipv4: "203.0.113.7",
      ipv6: null,
      fetchedAt: NOW - 1_000,
      error: null
    }
  });
  const storage = createStorage({ area, now: () => NOW });

  const entry = await storage.readCache();
  assert.ok(entry);
  assert.equal(entry.schemaVersion, 2);
  assert.equal(entry.result.ipv4, "203.0.113.7");
});

test("readCache prefers valid v2 data over legacy data", async () => {
  const area = createFakeArea({
    [CACHE_KEY]: successfulEntry(),
    [LEGACY_CACHE_KEY]: {
      ipv4: "198.51.100.9",
      ipv6: null,
      fetchedAt: NOW - 1_000,
      error: null
    }
  });
  const storage = createStorage({ area, now: () => NOW });

  const entry = await storage.readCache();
  assert.equal(entry.result.ipv4, "203.0.113.7");
});

test("readCache ignores corrupted data", async () => {
  const area = createFakeArea({
    [CACHE_KEY]: { schemaVersion: 99, result: "nope" },
    [LEGACY_CACHE_KEY]: { fetchedAt: "yesterday" }
  });
  const storage = createStorage({ area, now: () => NOW });

  assert.equal(await storage.readCache(), null);
});

test("readCache treats storage failures as an empty cache", async () => {
  const area = createFakeArea();
  const errors = [];
  const storage = createStorage({ area, now: () => NOW, onError: (error) => errors.push(error) });
  area.failGet = new Error("storage unavailable");

  assert.equal(await storage.readCache(), null);
  assert.equal(errors.length, 1);
});

test("writeCache persists the entry and removes the legacy key", async () => {
  const area = createFakeArea({
    [LEGACY_CACHE_KEY]: { ipv4: "198.51.100.9", ipv6: null, fetchedAt: NOW - 1_000 }
  });
  const areaStorage = createStorage({ area, now: () => NOW });
  const entry = successfulEntry();

  assert.equal(await areaStorage.writeCache(entry), true);
  assert.ok(area.data.has(CACHE_KEY));
  assert.equal(area.data.has(LEGACY_CACHE_KEY), false);

  const stored = normalizeCacheEntry(area.data.get(CACHE_KEY), NOW);
  assert.deepEqual(toPublicResult(stored).ipv4, "203.0.113.7");
});

test("writeCache reports failure without throwing", async () => {
  const area = createFakeArea();
  const errors = [];
  const storage = createStorage({ area, now: () => NOW, onError: (error) => errors.push(error) });
  area.failSet = new Error("quota exceeded");

  assert.equal(await storage.writeCache(successfulEntry()), false);
  assert.equal(errors.length, 1);
});

test("a legacy cleanup failure does not fail a successful write", async () => {
  const area = createFakeArea({ [LEGACY_CACHE_KEY]: { fetchedAt: NOW } });
  const errors = [];
  const storage = createStorage({ area, now: () => NOW, onError: (error) => errors.push(error) });
  area.failRemove = new Error("remove failed");

  assert.equal(await storage.writeCache(successfulEntry()), true);
  assert.ok(area.data.has(CACHE_KEY));
  assert.equal(errors.length, 1);
});

test("clearCache removes both cache keys", async () => {
  const area = createFakeArea({
    [CACHE_KEY]: successfulEntry(),
    [LEGACY_CACHE_KEY]: { fetchedAt: NOW }
  });
  const storage = createStorage({ area, now: () => NOW });

  assert.equal(await storage.clearCache(), true);
  assert.equal(area.data.has(CACHE_KEY), false);
  assert.equal(area.data.has(LEGACY_CACHE_KEY), false);
});

test("createStorage validates the storage area", () => {
  assert.throws(() => createStorage({}), TypeError);
  assert.throws(() => createStorage({ area: { get() {} } }), TypeError);
});

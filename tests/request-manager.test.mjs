import test from "node:test";
import assert from "node:assert/strict";

import { CACHE_KEY, buildCacheEntry } from "../modules/storage/cache.js";
import { createStorage } from "../modules/storage/storage.js";
import { createRequestManager } from "../background/request-manager.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { createClock, makeAttempt } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;

function setup({ initial = {}, lookup, clock = createClock(NOW), onError } = {}) {
  const area = createFakeArea(initial);
  const storage = createStorage({ area, now: clock, onError });
  const manager = createRequestManager({ storage, lookup, now: clock });
  return { area, storage, manager, clock };
}

function cachedSuccess(clock, ipv4 = "203.0.113.7") {
  const completedAt = clock.value();
  const entry = buildCacheEntry(
    makeAttempt({ ipv4, startedAt: completedAt - 100, completedAt }),
    { now: completedAt }
  );
  return { [CACHE_KEY]: entry };
}

test("a fresh cache is served without a lookup", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  const lookup = async () => {
    calls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: clock.value(), completedAt: clock.value() });
  };

  const { manager } = setup({ initial: cachedSuccess(clock), lookup, clock });
  const output = await manager.getResult();

  assert.equal(calls, 0);
  assert.equal(output.meta.cached, true);
  assert.equal(output.result.ipv4, "203.0.113.7");
});

test("force bypasses a fresh cache", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  const lookup = async () => {
    calls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: clock.value(), completedAt: clock.value() });
  };

  const { manager } = setup({ initial: cachedSuccess(clock), lookup, clock });
  const output = await manager.getResult({ force: true });

  assert.equal(calls, 1);
  assert.equal(output.meta.cached, false);
  assert.equal(output.result.ipv4, "198.51.100.7");
});

test("simultaneous calls share one lookup", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  let resolveLookup;
  const lookup = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveLookup = resolve;
    });
  };

  const { manager } = setup({ lookup, clock });
  const first = manager.getResult();
  const second = manager.getResult({ force: true });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);

  resolveLookup(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: clock.value(), completedAt: clock.value() })
  );

  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.strictEqual(a, b);
  assert.equal(a.result.ipv4, "203.0.113.7");
});

test("an expired cache triggers a lookup", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  const lookup = async () => {
    calls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: clock.value(), completedAt: clock.value() });
  };

  const entry = buildCacheEntry(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: NOW - 61_100, completedAt: NOW - 61_000 }),
    { now: NOW - 61_000 }
  );

  const { manager } = setup({ initial: { [CACHE_KEY]: entry }, lookup, clock });
  const output = await manager.getResult();

  assert.equal(calls, 1);
  assert.equal(output.result.ipv4, "198.51.100.7");
});

test("a failed forced refresh returns last-known values as stale", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  let shouldFail = false;
  const lookup = async ({ now }) => {
    calls += 1;
    if (shouldFail) throw new AppError(ErrorCode.NETWORK);
    return makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });
  };

  const { manager } = setup({ lookup, clock });
  const first = await manager.getResult();
  assert.equal(first.result.stale, false);

  clock.advance(1_000);
  shouldFail = true;
  const failed = await manager.getResult({ force: true });

  assert.equal(failed.result.stale, true);
  assert.equal(failed.result.ipv4, "203.0.113.7");
  assert.equal(failed.result.status, "error");
  assert.equal(failed.result.completedAt, first.result.completedAt);
  assert.equal(failed.result.errors.ipv4.code, "NETWORK");
  assert.equal(calls, 2);

  const cachedFailure = await manager.getResult();
  assert.equal(cachedFailure.meta.cached, true);
  assert.equal(calls, 2);

  clock.advance(10_001);
  await manager.getResult();
  assert.equal(calls, 3);
});

test("a cache write failure still returns the resolved result", async () => {
  const clock = createClock(NOW);
  const lookup = async ({ now }) =>
    makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });

  const { manager, area } = setup({ lookup, clock });
  area.failSet = new Error("quota exceeded");

  const output = await manager.getResult();
  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.equal(output.meta.cacheWriteFailed, true);
});

test("a cache read failure still performs a lookup", async () => {
  const clock = createClock(NOW);
  const lookup = async ({ now }) =>
    makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });

  const { manager, area } = setup({ lookup, clock });
  area.failGet = new Error("storage unavailable");

  const output = await manager.getResult();
  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.equal(output.meta.cached, false);
});

test("an unexpected lookup exception becomes an explicit error result", async () => {
  const clock = createClock(NOW);
  const lookup = async () => {
    throw new TypeError("bug");
  };

  const { manager } = setup({ lookup, clock });
  const output = await manager.getResult();

  assert.equal(output.result.ipv4, null);
  assert.equal(output.result.status, "error");
  assert.equal(output.result.stale, false);
  assert.equal(output.result.errors.ipv4.code, "INTERNAL");
});

test("each request gets a unique id and a non-negative duration", async () => {
  const clock = createClock(NOW);
  const lookup = async ({ now }) =>
    makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });

  const { manager } = setup({ lookup, clock });
  const first = await manager.getResult();
  const second = await manager.getResult({ force: true });

  assert.notEqual(first.meta.requestId, second.meta.requestId);
  assert.ok(first.meta.durationMs >= 0);
  assert.ok(second.meta.durationMs >= 0);
});

test("createRequestManager validates its dependencies", () => {
  assert.throws(() => createRequestManager({}), TypeError);
  assert.throws(() => createRequestManager({ storage: {}, lookup: () => {} }), TypeError);
  assert.throws(
    () => createRequestManager({ storage: { readCache() {}, writeCache() {} }, lookup: null }),
    TypeError
  );
});

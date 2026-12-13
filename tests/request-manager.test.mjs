import test from "node:test";
import assert from "node:assert/strict";

import { CACHE_KEY, buildCacheEntry } from "../modules/storage/cache.js";
import { createStorage } from "../modules/storage/storage.js";
import { createRequestManager } from "../background/request-manager.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { createClock, makeAttempt } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;

function setup({ initial = {}, lookup, intelligence, clock = createClock(NOW), onError } = {}) {
  const area = createFakeArea(initial);
  const storage = createStorage({ area, now: clock, onError });
  const intel =
    intelligence ??
    { getIntelligence: async ({ ip, family }) => ({ status: "unavailable", ip, family }) };
  const manager = createRequestManager({ storage, lookup, intelligence: intel, now: clock });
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

test("forceAddress refreshes the address without forcing intelligence", async () => {
  const clock = createClock(NOW);
  let lookupCalls = 0;
  const intelligenceCalls = [];
  const intelligence = {
    async getIntelligence(options) {
      intelligenceCalls.push({ ...options });
      return { status: "ok", ip: options.ip, family: options.family };
    }
  };
  const lookup = async ({ now }) => {
    lookupCalls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: now(), completedAt: now() });
  };

  const { manager } = setup({
    initial: cachedSuccess(clock, "203.0.113.7"),
    lookup,
    intelligence,
    clock
  });
  const output = await manager.getResult({ forceAddress: true });

  assert.equal(lookupCalls, 1);
  assert.equal(output.meta.cached, false);
  assert.equal(output.result.ipv4, "198.51.100.7");
  assert.deepEqual(intelligenceCalls, [
    { ip: "198.51.100.7", family: "ipv4", force: false }
  ]);
});

test("simultaneous unforced calls share one lookup", async () => {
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
  const second = manager.getResult();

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

test("a forced request waits for an unforced request, then refreshes and shares", async () => {
  const clock = createClock(NOW);
  let lookupCalls = 0;
  const intelligenceCalls = [];
  const intelligence = {
    async getIntelligence(options) {
      intelligenceCalls.push({ ...options });
      return { status: "ok", ip: options.ip, family: options.family };
    }
  };
  const lookup = async ({ now }) => {
    lookupCalls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: now(), completedAt: now() });
  };

  const { manager } = setup({
    initial: cachedSuccess(clock, "203.0.113.7"),
    lookup,
    intelligence,
    clock
  });

  const unforced = manager.getResult();
  const forcedOne = manager.getResult({ force: true });
  const forcedTwo = manager.getResult({ force: true });
  const [first, second, third] = await Promise.all([unforced, forcedOne, forcedTwo]);

  assert.equal(lookupCalls, 1);
  assert.equal(first.meta.cached, true);
  assert.equal(first.result.ipv4, "203.0.113.7");
  assert.equal(second.meta.cached, false);
  assert.equal(second.result.ipv4, "198.51.100.7");
  assert.strictEqual(second, third);
  assert.deepEqual(intelligenceCalls, [
    { ip: "203.0.113.7", family: "ipv4", force: false },
    { ip: "198.51.100.7", family: "ipv4", force: true }
  ]);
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

test("intelligence is fetched for the primary address and prefers IPv4", async () => {
  const clock = createClock(NOW);
  const calls = [];
  const intelligence = {
    async getIntelligence(options) {
      calls.push(options);
      return { status: "ok" };
    }
  };

  const lookup = async ({ now }) =>
    makeAttempt({
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::1",
      startedAt: now(),
      completedAt: now()
    });

  const { manager } = setup({ lookup, intelligence, clock });
  const output = await manager.getResult();

  assert.deepEqual(calls, [{ ip: "203.0.113.7", family: "ipv4", force: false }]);
  assert.equal(output.result.intelligence.status, "ok");
});

test("a fresh address cache still resolves intelligence without a lookup", async () => {
  const clock = createClock(NOW);
  let lookupCalls = 0;
  const calls = [];
  const intelligence = {
    async getIntelligence(options) {
      calls.push(options);
      return { status: "ok" };
    }
  };

  const lookup = async () => {
    lookupCalls += 1;
    return makeAttempt({});
  };

  const { manager } = setup({ initial: cachedSuccess(clock), lookup, intelligence, clock });
  const output = await manager.getResult();

  assert.equal(lookupCalls, 0);
  assert.deepEqual(calls, [{ ip: "203.0.113.7", family: "ipv4", force: false }]);
  assert.equal(output.meta.cached, true);
});

test("force is forwarded to the intelligence engine", async () => {
  const clock = createClock(NOW);
  const calls = [];
  const intelligence = {
    async getIntelligence(options) {
      calls.push(options);
      return { status: "ok" };
    }
  };
  const lookup = async ({ now }) =>
    makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });

  const { manager } = setup({ lookup, intelligence, clock });
  await manager.getResult({ force: true });

  assert.deepEqual(calls, [{ ip: "203.0.113.7", family: "ipv4", force: true }]);
});

test("an intelligence exception never hides the address result", async () => {
  const clock = createClock(NOW);
  const lookup = async ({ now }) =>
    makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });
  const intelligence = {
    async getIntelligence() {
      throw new TypeError("intelligence bug");
    }
  };

  const { manager } = setup({ lookup, intelligence, clock });
  const output = await manager.getResult();

  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.equal(output.result.intelligence.status, "error");
  assert.equal(output.result.intelligence.errors[0].code, "INTERNAL");
});

test("no address means no intelligence request", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  const intelligence = {
    async getIntelligence() {
      calls += 1;
      return { status: "ok" };
    }
  };
  const lookup = async ({ now }) =>
    makeAttempt({
      errors: {
        ipv4: { code: "NETWORK", message: "offline" },
        ipv6: { code: "NETWORK", message: "offline" }
      },
      startedAt: now(),
      completedAt: now()
    });

  const { manager } = setup({ lookup, intelligence, clock });
  const output = await manager.getResult();

  assert.equal(calls, 0);
  assert.equal(output.result.intelligence.status, "unavailable");
  assert.equal(output.result.intelligence.ip, null);
});

test("address-only requests skip intelligence and history side effects", async () => {
  const clock = createClock(NOW);
  let lookupCalls = 0;
  let intelligenceCalls = 0;
  const intelligence = {
    async getIntelligence() {
      intelligenceCalls += 1;
      return { status: "ok" };
    }
  };
  const lookup = async ({ now }) => {
    lookupCalls += 1;
    return makeAttempt({ ipv4: "203.0.113.7", startedAt: now(), completedAt: now() });
  };

  const { manager } = setup({ lookup, intelligence, clock });
  const addressOnly = await manager.getResult({ includeIntelligence: false });

  assert.equal(lookupCalls, 1);
  assert.equal(intelligenceCalls, 0);
  assert.equal(addressOnly.result.ipv4, "203.0.113.7");
  assert.equal(addressOnly.result.intelligence.status, "unavailable");

  const full = await manager.getResult();
  assert.equal(lookupCalls, 1);
  assert.equal(intelligenceCalls, 1);
  assert.equal(full.meta.cached, true);
  assert.equal(full.result.intelligence.status, "ok");
});

test("a fresh cache is still side-effect free for address-only requests", async () => {
  const clock = createClock(NOW);
  let intelligenceCalls = 0;
  const intelligence = {
    async getIntelligence() {
      intelligenceCalls += 1;
      return { status: "ok" };
    }
  };
  const { manager } = setup({
    initial: cachedSuccess(clock),
    lookup: async () => {
      throw new Error("lookup should not run");
    },
    intelligence,
    clock
  });

  const output = await manager.getResult({ includeIntelligence: false });
  assert.equal(output.meta.cached, true);
  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.equal(output.result.intelligence.status, "unavailable");
  assert.equal(intelligenceCalls, 0);
});

test("simultaneous address-only requests share one lookup", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  let resolveLookup;
  const lookup = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveLookup = resolve;
    });
  };
  let intelligenceCalls = 0;
  const intelligence = {
    async getIntelligence() {
      intelligenceCalls += 1;
      return { status: "ok" };
    }
  };

  const { manager } = setup({ lookup, intelligence, clock });
  const first = manager.getResult({ includeIntelligence: false });
  const second = manager.getResult({ includeIntelligence: false });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);

  resolveLookup(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: clock.value(), completedAt: clock.value() })
  );
  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(a.result.ipv4, "203.0.113.7");
  assert.equal(b.result.ipv4, "203.0.113.7");
  assert.equal(intelligenceCalls, 0);
});

test("forced address-only requests wait and share one fresh lookup", async () => {
  const clock = createClock(NOW);
  let calls = 0;
  const lookup = async ({ now }) => {
    calls += 1;
    return makeAttempt({ ipv4: "198.51.100.7", startedAt: now(), completedAt: now() });
  };
  let intelligenceCalls = 0;
  const intelligence = {
    async getIntelligence() {
      intelligenceCalls += 1;
      return { status: "ok" };
    }
  };

  const { manager } = setup({
    initial: cachedSuccess(clock, "203.0.113.7"),
    lookup,
    intelligence,
    clock
  });
  const unforced = manager.getResult({ includeIntelligence: false });
  const forcedOne = manager.getResult({ includeIntelligence: false, force: true });
  const forcedTwo = manager.getResult({ includeIntelligence: false, force: true });
  const [first, second, third] = await Promise.all([unforced, forcedOne, forcedTwo]);

  assert.equal(calls, 1);
  assert.equal(first.meta.cached, true);
  assert.equal(first.result.ipv4, "203.0.113.7");
  assert.equal(second.meta.cached, false);
  assert.equal(second.result.ipv4, "198.51.100.7");
  assert.strictEqual(second, third);
  assert.equal(intelligenceCalls, 0);
});

test("a full request can add intelligence while an address-only request is running", async () => {
  const clock = createClock(NOW);
  let lookupResolve;
  let intelligenceCalls = 0;
  const lookup = () =>
    new Promise((resolve) => {
      lookupResolve = resolve;
    });
  const intelligence = {
    async getIntelligence() {
      intelligenceCalls += 1;
      return { status: "ok" };
    }
  };

  const { manager } = setup({ lookup, intelligence, clock });
  const addressOnly = manager.getResult({ includeIntelligence: false });
  const full = manager.getResult();
  await new Promise((resolve) => setTimeout(resolve, 0));
  lookupResolve(
    makeAttempt({ ipv4: "203.0.113.7", startedAt: clock.value(), completedAt: clock.value() })
  );

  const [a, b] = await Promise.all([addressOnly, full]);
  assert.equal(a.result.intelligence.status, "unavailable");
  assert.equal(b.result.intelligence.status, "ok");
  assert.equal(intelligenceCalls, 1);
});

test("createRequestManager validates its dependencies", () => {
  assert.throws(() => createRequestManager({}), TypeError);
  assert.throws(() => createRequestManager({ storage: {}, lookup: () => {} }), TypeError);
  assert.throws(
    () => createRequestManager({ storage: { readCache() {}, writeCache() {} }, lookup: null }),
    TypeError
  );
  assert.throws(
    () =>
      createRequestManager({
        storage: { readCache() {}, writeCache() {} },
        lookup: () => {},
        intelligence: {}
      }),
    TypeError
  );
});

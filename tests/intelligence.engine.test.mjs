import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PROVIDER_COOLDOWN_MS,
  INTELLIGENCE_FAILURE_TTL_MS,
  MAX_PROVIDER_COOLDOWN_MS
} from "../modules/intelligence/constants.js";
import { normalizeData } from "../modules/intelligence/normalize.js";
import { createIntelligenceEngine } from "../modules/intelligence/engine.js";
import {
  COOLDOWNS_KEY,
  INTELLIGENCE_KEY,
  createIntelligenceStorage
} from "../modules/storage/intelligence.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { createClock } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;
const IP = "203.0.113.7";

const PRIMARY_DATA = normalizeData({
  country: "Australia",
  countryCode: "AU",
  city: "Brisbane",
  isp: "Cloudflare, Inc.",
  asn: "AS13335"
});

const FALLBACK_DATA = normalizeData({
  country: "United States",
  countryCode: "US",
  city: "Mountain View",
  isp: "Google LLC",
  asn: "AS15169"
});

function provider(id, lookup) {
  if (id === "ipwhois") return { id, name: "IPWhois", homepage: "https://ipwho.is", lookup };
  return { id: "ipquery", name: "IPQuery", homepage: "https://ipquery.io", lookup };
}

function setup({ providers, clock = createClock(NOW), area = createFakeArea() } = {}) {
  const storage = createIntelligenceStorage({ area, now: clock });
  const engine = createIntelligenceEngine({ storage, providers, now: clock });
  return { area, storage, engine, clock };
}

test("the primary provider supplies fresh intelligence", async () => {
  let calls = 0;
  const { engine, area } = setup({
    providers: [
      provider("ipwhois", async () => {
        calls += 1;
        return PRIMARY_DATA;
      })
    ]
  });

  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(calls, 1);
  assert.equal(result.status, "ok");
  assert.equal(result.stale, false);
  assert.equal(result.cached, false);
  assert.equal(result.provider.id, "ipwhois");
  assert.equal(result.fetchedAt, NOW);
  assert.equal(result.data.city, "Brisbane");
  assert.deepEqual(result.errors, []);
  assert.ok(area.data.get(INTELLIGENCE_KEY));
});

test("a fresh intelligence cache avoids another provider request", async () => {
  let calls = 0;
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => {
        calls += 1;
        return PRIMARY_DATA;
      })
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  const cached = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(calls, 1);
  assert.equal(cached.cached, true);
  assert.equal(cached.status, "ok");
  assert.equal(cached.data.city, "Brisbane");
});

test("force bypasses the intelligence result cache", async () => {
  let calls = 0;
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => {
        calls += 1;
        return PRIMARY_DATA;
      })
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  const forced = await engine.getIntelligence({ ip: IP, family: "ipv4", force: true });

  assert.equal(calls, 2);
  assert.equal(forced.cached, false);
  assert.equal(forced.status, "ok");
});

test("a changing address invalidates the intelligence result cache", async () => {
  let calls = 0;
  const { engine, clock } = setup({
    providers: [
      provider("ipwhois", async (ip) => {
        calls += 1;
        return normalizeData({ city: ip === IP ? "Brisbane" : "Sydney" });
      })
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  clock.advance(1_000);
  const moved = await engine.getIntelligence({ ip: "203.0.113.8", family: "ipv4" });

  assert.equal(calls, 2);
  assert.equal(moved.data.city, "Sydney");
  assert.equal(moved.fetchedAt, NOW + 1_000);
});

test("a fallback provider is used without merging fields", async () => {
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => {
        throw new AppError(ErrorCode.TIMEOUT);
      }),
      provider("ipquery", async () => FALLBACK_DATA)
    ]
  });

  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(result.status, "ok");
  assert.equal(result.provider.id, "ipquery");
  assert.equal(result.data.country, "United States");
  assert.equal(result.data.city, "Mountain View");
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].provider, "ipwhois");
  assert.equal(result.errors[0].code, "TIMEOUT");
});

test("a primary success with missing fields does not query the fallback", async () => {
  let fallbackCalls = 0;
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => normalizeData({ country: "Australia" })),
      provider("ipquery", async () => {
        fallbackCalls += 1;
        return FALLBACK_DATA;
      })
    ]
  });

  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(fallbackCalls, 0);
  assert.equal(result.provider.id, "ipwhois");
  assert.equal(result.data.country, "Australia");
  assert.equal(result.data.city, null);
  assert.equal(result.data.asn, null);
});

test("all providers failing returns a stale last success when available", async () => {
  let fail = false;
  const { engine, clock } = setup({
    providers: [
      provider("ipwhois", async () => {
        if (fail) throw new AppError(ErrorCode.NETWORK);
        return PRIMARY_DATA;
      }),
      provider("ipquery", async () => {
        if (fail) throw new AppError(ErrorCode.TIMEOUT);
        return FALLBACK_DATA;
      })
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  fail = true;
  clock.advance(1_000);
  const stale = await engine.getIntelligence({ ip: IP, family: "ipv4", force: true });

  assert.equal(stale.status, "error");
  assert.equal(stale.stale, true);
  assert.equal(stale.cached, true);
  assert.equal(stale.provider.id, "ipwhois");
  assert.equal(stale.data.city, "Brisbane");
  assert.equal(stale.fetchedAt, NOW);
  assert.deepEqual(
    stale.errors.map((error) => error.code),
    ["NETWORK", "TIMEOUT"]
  );
  assert.equal(stale.retryAfterMs, INTELLIGENCE_FAILURE_TTL_MS);
});

test("all providers failing without a last success returns empty data", async () => {
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => {
        throw new AppError(ErrorCode.NETWORK);
      }),
      provider("ipquery", async () => {
        throw new AppError(ErrorCode.HTTP_ERROR, { details: { status: 503 } });
      })
    ]
  });

  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(result.status, "error");
  assert.equal(result.stale, false);
  assert.equal(result.provider, null);
  assert.equal(result.data.country, null);
  assert.equal(result.data.asn, null);
  assert.equal(result.errors.length, 2);
  assert.equal(result.retryAfterMs, INTELLIGENCE_FAILURE_TTL_MS);
});

test("a failed result is briefly cached to avoid hammering providers", async () => {
  let calls = 0;
  const { engine, clock } = setup({
    providers: [
      provider("ipwhois", async () => {
        calls += 1;
        throw new AppError(ErrorCode.NETWORK);
      })
    ]
  });

  const first = await engine.getIntelligence({ ip: IP, family: "ipv4" });
  const cached = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(first.cached, false);
  assert.equal(cached.cached, true);
  assert.equal(calls, 1);
  assert.equal(cached.errors[0].code, "NETWORK");

  clock.advance(INTELLIGENCE_FAILURE_TTL_MS + 1);
  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.equal(calls, 2);
});

test("a rate-limited provider is cooled down and skipped on the next force refresh", async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const { engine, area, clock } = setup({
    providers: [
      provider("ipwhois", async () => {
        primaryCalls += 1;
        throw new AppError(ErrorCode.RATE_LIMIT, { details: { retryAfterMs: 60_000 } });
      }),
      provider("ipquery", async () => {
        fallbackCalls += 1;
        return FALLBACK_DATA;
      })
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  const cooldowns = area.data.get(COOLDOWNS_KEY);
  assert.equal(cooldowns.ipwhois, NOW + 60_000);

  const forced = await engine.getIntelligence({ ip: IP, family: "ipv4", force: true });

  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 2);
  assert.equal(forced.provider.id, "ipquery");
  assert.equal(forced.errors[0].code, "RATE_LIMIT");

  clock.advance(60_001);
  await engine.getIntelligence({ ip: IP, family: "ipv4", force: true });
  assert.equal(primaryCalls, 2);
});

test("rate limits without Retry-After use the default cooldown", async () => {
  const { engine, area } = setup({
    providers: [
      provider("ipwhois", async () => {
        throw new AppError(ErrorCode.RATE_LIMIT);
      }),
      provider("ipquery", async () => FALLBACK_DATA)
    ]
  });

  await engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.equal(area.data.get(COOLDOWNS_KEY).ipwhois, NOW + DEFAULT_PROVIDER_COOLDOWN_MS);
});

test("provider cooldowns are capped at 24 hours", async () => {
  const { engine, area } = setup({
    providers: [
      provider("ipwhois", async () => {
        throw new AppError(ErrorCode.RATE_LIMIT, {
          details: { retryAfterMs: MAX_PROVIDER_COOLDOWN_MS * 2 }
        });
      }),
      provider("ipquery", async () => {
        throw new AppError(ErrorCode.NETWORK);
      })
    ]
  });

  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });

  assert.equal(area.data.get(COOLDOWNS_KEY).ipwhois, NOW + MAX_PROVIDER_COOLDOWN_MS);
  assert.equal(result.retryAfterMs, MAX_PROVIDER_COOLDOWN_MS);
});

test("no valid address means no provider request", async () => {
  let calls = 0;
  const { engine } = setup({
    providers: [
      provider("ipwhois", async () => {
        calls += 1;
        return PRIMARY_DATA;
      })
    ]
  });

  const result = await engine.getIntelligence({ ip: null, family: null });

  assert.equal(calls, 0);
  assert.equal(result.status, "unavailable");
  assert.equal(result.ip, null);
  assert.equal(result.data.country, null);
});

test("createIntelligenceEngine validates dependencies and providers", () => {
  const storage = createIntelligenceStorage({ area: createFakeArea() });

  assert.throws(() => createIntelligenceEngine({}), TypeError);
  assert.throws(() => createIntelligenceEngine({ storage, providers: [] }), TypeError);
  assert.throws(
    () => createIntelligenceEngine({ storage, providers: [{ id: "x", lookup() {} }] }),
    (error) => error instanceof TypeError
  );
  assert.throws(
    () =>
      createIntelligenceEngine({
        storage,
        providers: [
          provider("ipwhois", async () => PRIMARY_DATA),
          provider("ipwhois", async () => PRIMARY_DATA)
        ]
      }),
    /Duplicate provider id/
  );
});

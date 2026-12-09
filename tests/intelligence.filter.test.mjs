import test from "node:test";
import assert from "node:assert/strict";

import { createIntelligenceEngine } from "../modules/intelligence/engine.js";
import { normalizeData } from "../modules/intelligence/normalize.js";
import { INTELLIGENCE_KEY, createIntelligenceStorage } from "../modules/storage/intelligence.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";
import { createClock } from "./helpers/fakes.mjs";

const NOW = 1_700_000_000_000;
const IP = "203.0.113.7";
const DATA = normalizeData({ country: "Australia", isp: "Example ISP" });

function setup({ area = createFakeArea(), filter = null } = {}) {
  const calls = [];
  const providers = [
    {
      id: "ipwhois",
      name: "IPWhois",
      homepage: "https://ipwho.is",
      lookup: async () => {
        calls.push("ipwhois");
        return DATA;
      }
    },
    {
      id: "ipquery",
      name: "IPQuery",
      homepage: "https://api.ipquery.io",
      lookup: async () => {
        calls.push("ipquery");
        return DATA;
      }
    }
  ];
  const storage = createIntelligenceStorage({ area, now: createClock(NOW) });
  const engine = createIntelligenceEngine({
    storage,
    providers,
    now: createClock(NOW),
    providerFilter: filter
  });
  return { area, engine, calls };
}

test("provider filtering contacts only the selected intelligence provider", async () => {
  const { engine, calls } = setup({ filter: async () => ["ipquery"] });
  const result = await engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(calls, ["ipquery"]);
  assert.equal(result.status, "ok");
  assert.equal(result.provider.id, "ipquery");
});

test("a cached result from a no-longer selected provider is not reused", async () => {
  const area = createFakeArea();
  const first = setup({ area, filter: async () => ["ipwhois"] });
  await first.engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(first.calls, ["ipwhois"]);
  assert.ok(area.data.has(INTELLIGENCE_KEY));

  const second = setup({ area, filter: async () => ["ipquery"] });
  const result = await second.engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(second.calls, ["ipquery"]);
  assert.equal(result.cached, false);
  assert.equal(result.provider.id, "ipquery");
});

test("a cached result from the selected provider is reused", async () => {
  const area = createFakeArea();
  const first = setup({ area, filter: async () => ["ipquery"] });
  await first.engine.getIntelligence({ ip: IP, family: "ipv4" });

  const second = setup({ area, filter: async () => ["ipquery"] });
  const result = await second.engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(second.calls, []);
  assert.equal(result.cached, true);
  assert.equal(result.provider.id, "ipquery");
});

test("empty or failing provider preferences fall back to the full registry", async () => {
  const empty = setup({ filter: async () => [] });
  const result = await empty.engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(empty.calls, ["ipwhois"]);
  assert.equal(result.provider.id, "ipwhois");

  const failing = setup({
    filter: async () => {
      throw new Error("preferences unavailable");
    }
  });
  const fallback = await failing.engine.getIntelligence({ ip: IP, family: "ipv4" });
  assert.deepEqual(failing.calls, ["ipwhois"]);
  assert.equal(fallback.provider.id, "ipwhois");
});

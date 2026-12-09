import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_ID = "my-ip@test";
const ipwhoisFixture = JSON.parse(
  readFileSync(join(root, "tests/fixtures/ipwhois-ipv4.json"), "utf8")
);

async function loadBackground(area) {
  let listener = null;

  globalThis.browser = {
    runtime: {
      id: RUNTIME_ID,
      onMessage: {
        addListener(fn) {
          listener = fn;
        }
      }
    },
    storage: { local: area }
  };

  await import(
    pathToFileURL(join(root, "background/background.js")).href + `?integration=${Date.now()}`
  );

  return listener;
}

function jsonResponse(body, { status = 200 } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async text() {
      return text;
    }
  };
}

test("background entry handles addresses, intelligence, cache, force and stale results", async () => {
  const area = createFakeArea();
  const calls = [];
  let mode = "good";

  globalThis.fetch = async (url) => {
    calls.push(url);

    if (url.includes("ipwho.is")) {
      if (mode === "bad") return jsonResponse("upstream unavailable", { status: 503 });

      const ip = decodeURIComponent(new URL(url).pathname.slice(1));
      return jsonResponse({ ...ipwhoisFixture, ip });
    }

    if (url.includes("api.ipquery.io")) {
      return jsonResponse("upstream unavailable", { status: 503 });
    }

    const bad = mode === "bad";
    const ip = url.includes("api64")
      ? bad
        ? "not:an:ipv6"
        : "2001:db8::1"
      : bad
        ? "999.999.999.999"
        : "203.0.113.7";

    return jsonResponse({ ip });
  };

  const listener = await loadBackground(area);
  assert.equal(typeof listener, "function");

  const sender = { id: RUNTIME_ID };

  const first = await listener({ type: "ip:get", payload: {} }, sender);
  assert.equal(first.ok, true);
  assert.equal(first.data.ipv4, "203.0.113.7");
  assert.equal(first.data.ipv6, "2001:db8::1");
  assert.equal(first.data.status, "ok");
  assert.equal(first.data.stale, false);
  assert.equal(first.meta.cached, false);
  assert.equal(first.meta.protocolVersion, 4);
  assert.equal(first.data.intelligence.status, "ok");
  assert.equal(first.data.intelligence.provider.id, "ipwhois");
  assert.equal(first.data.intelligence.data.country, "Australia");
  assert.equal(first.data.intelligence.cached, false);
  assert.equal(calls.length, 3);

  const cached = await listener({ type: "ip:get" }, sender);
  assert.equal(cached.ok, true);
  assert.equal(cached.meta.cached, true);
  assert.equal(cached.data.intelligence.cached, true);
  assert.equal(calls.length, 3);

  const forced = await listener({ type: "ip:get", payload: { force: true } }, sender);
  assert.equal(forced.ok, true);
  assert.equal(forced.meta.cached, false);
  assert.equal(forced.data.intelligence.cached, false);
  assert.equal(calls.length, 6);

  const sideEffectFree = await listener(
    {
      type: "ip:get",
      payload: { recordHistory: false, includeIntelligence: false }
    },
    sender
  );
  assert.equal(sideEffectFree.ok, true);
  assert.equal(sideEffectFree.data.ipv4, "203.0.113.7");
  assert.equal(sideEffectFree.data.intelligence.status, "unavailable");
  assert.equal(sideEffectFree.meta.history.recorded, false);
  assert.equal(sideEffectFree.meta.history.reason, "disabled");
  assert.equal(calls.length, 6);

  const history = await listener({ type: "history:list" }, sender);
  assert.equal(history.ok, true);
  assert.equal(history.meta.protocolVersion, 4);
  assert.equal(history.data.records.length, 1);
  assert.equal(history.data.records[0].ipv4, "203.0.113.7");
  assert.equal(history.data.records[0].isp, "Cloudflare, Inc.");
  assert.equal(history.data.settings.monitoring, "manual");

  const unknown = await listener({ type: "ip:get2" }, sender);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "UNKNOWN_MESSAGE");

  assert.equal(listener({ type: "ip:get" }, { id: "other@example" }), false);

  mode = "bad";
  const failed = await listener({ type: "ip:get", payload: { force: true } }, sender);
  assert.equal(failed.ok, true);
  assert.equal(failed.data.stale, true);
  assert.equal(failed.data.ipv4, "203.0.113.7");
  assert.equal(failed.data.ipv6, "2001:db8::1");
  assert.equal(failed.data.status, "error");
  assert.equal(failed.data.errors.ipv4.code, "INVALID_IP");
  assert.equal(failed.data.errors.ipv6.code, "INVALID_IP");
  assert.equal(failed.data.intelligence.status, "error");
  assert.equal(failed.data.intelligence.stale, true);
  assert.equal(failed.data.intelligence.provider.id, "ipwhois");
  assert.deepEqual(
    failed.data.intelligence.errors.map((error) => error.code),
    ["HTTP_ERROR", "HTTP_ERROR"]
  );
  assert.equal(calls.length, 10);
});

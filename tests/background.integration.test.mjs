import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_ID = "my-ip@test";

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

test("background entry handles cache, force, messaging and stale results", async () => {
  const area = createFakeArea();
  const calls = [];
  let mode = "dual";

  globalThis.fetch = async (url) => {
    calls.push(url);
    const bad = mode === "bad";
    const ip = url.includes("api64")
      ? bad
        ? "not:an:ipv6"
        : "2001:db8::1"
      : bad
        ? "999.999.999.999"
        : "203.0.113.7";

    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ ip });
      }
    };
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
  assert.equal(first.meta.protocolVersion, 1);
  assert.equal(calls.length, 2);

  const cached = await listener({ type: "ip:get" }, sender);
  assert.equal(cached.ok, true);
  assert.equal(cached.meta.cached, true);
  assert.equal(calls.length, 2);

  const forced = await listener({ type: "ip:get", payload: { force: true } }, sender);
  assert.equal(forced.ok, true);
  assert.equal(forced.meta.cached, false);
  assert.equal(calls.length, 4);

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
  assert.equal(calls.length, 6);
});

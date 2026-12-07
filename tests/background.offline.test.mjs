import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_ID = "my-ip@test";

test("offline first load reports an error and invents no addresses", async () => {
  const area = createFakeArea();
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

  globalThis.fetch = async () => {
    throw new TypeError("network is unreachable");
  };

  await import(
    pathToFileURL(join(root, "background/background.js")).href + `?offline=${Date.now()}`
  );

  const response = await listener({ type: "ip:get" }, { id: RUNTIME_ID });

  assert.equal(response.ok, true);
  assert.equal(response.data.ipv4, null);
  assert.equal(response.data.ipv6, null);
  assert.equal(response.data.status, "error");
  assert.equal(response.data.stale, false);
  assert.equal(response.data.errors.ipv4.code, "NETWORK");
  assert.equal(response.data.errors.ipv6.code, "NETWORK");
});

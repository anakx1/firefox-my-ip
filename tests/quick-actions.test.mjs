import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createQuickActions } from "../background/quick-actions.js";
import {
  COPY_CURRENT_IP_COMMAND,
  QUICK_LOOKUP_MENU_ID,
  buildNetworkToolsUrl,
  extractLookupTarget,
  readQuickActionPrefill
} from "../modules/quick-actions/targets.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const START = 1_700_000_000_000;

test("context-menu links and selections become IP or DNS prefill targets", () => {
  assert.deepEqual(extractLookupTarget({ selectionText: "8.8.8.8" }), {
    tool: "lookup",
    value: "8.8.8.8"
  });
  assert.deepEqual(extractLookupTarget({ selectionText: "2001:db8::1" }), {
    tool: "lookup",
    value: "2001:db8::1"
  });
  assert.deepEqual(extractLookupTarget({ selectionText: "example.com" }), {
    tool: "dns",
    value: "example.com"
  });
  assert.deepEqual(extractLookupTarget({ selectionText: "https://example.com/path?q=1" }), {
    tool: "dns",
    value: "example.com"
  });
  assert.deepEqual(extractLookupTarget({ linkUrl: "https://[2001:db8::1]/status" }), {
    tool: "lookup",
    value: "2001:db8::1"
  });
  assert.deepEqual(extractLookupTarget({ linkUrl: "https://example.com/a" }), {
    tool: "dns",
    value: "example.com"
  });
  assert.deepEqual(extractLookupTarget({ selectionText: "not an address" }), {
    tool: "lookup",
    value: "not an address"
  });
  assert.equal(extractLookupTarget({ linkUrl: "mailto:test@example.com" }), null);
  assert.equal(extractLookupTarget({}), null);
  assert.equal(extractLookupTarget(null), null);
});

test("Network Tools URLs encode the value and carry no automatic submission", () => {
  const url = buildNetworkToolsUrl(
    { tool: "lookup", value: "2001:db8::1" },
    (path) => `moz-extension://test/${path}`
  );
  assert.match(url, /^moz-extension:\/\/test\/network-tools\/network-tools\.html\?/);
  assert.match(url, /tool=lookup/);
  assert.match(url, /value=2001%3Adb8%3A%3A1/);
  assert.match(url, /#lookup$/);
  assert.equal(buildNetworkToolsUrl({ tool: "bad", value: "x" }, () => "x"), null);
  assert.equal(buildNetworkToolsUrl({ tool: "lookup", value: "" }, () => "x"), null);

  assert.deepEqual(readQuickActionPrefill("?tool=dns&value=example.com#dns"), {
    tool: "dns",
    value: "example.com"
  });
  assert.equal(readQuickActionPrefill("?tool=bad&value=x"), null);
  assert.equal(readQuickActionPrefill("?tool=lookup&value="), null);
  assert.equal(readQuickActionPrefill(""), null);
});

test("installing on a platform without contextMenus or commands is safe", () => {
  const service = createQuickActions({
    api: { runtime: {} },
    getResult: async () => ({ result: { ipv4: "203.0.113.7" } })
  });
  assert.doesNotThrow(() => service.install());
  assert.doesNotThrow(() => service.ensureMenu());
});

test("the keyboard command copies the preferred current address", async () => {
  const copied = [];
  const area = createFakeArea({
    settings: {
      schemaVersion: 1,
      preferredIp: "ipv6"
    }
  });
  const service = createQuickActions({
    api: {
      storage: { local: area },
      runtime: {}
    },
    area,
    clipboard: {
      async writeText(value) {
        copied.push(value);
      }
    },
    getResult: async (options) => {
      assert.deepEqual(options, { recordHistory: false, includeIntelligence: false });
      return {
        result: {
          ipv4: "203.0.113.7",
          ipv6: "2001:db8::1",
          completedAt: START
        }
      };
    }
  });

  const result = await service.handleCommand(COPY_CURRENT_IP_COMMAND);
  assert.deepEqual(result, { handled: true, copied: true, address: "2001:db8::1" });
  assert.deepEqual(copied, ["2001:db8::1"]);
  assert.deepEqual(await service.handleCommand("other-command"), { handled: false });
});

test("the context menu opens Network Tools with the value filled but unsubmitted", async () => {
  const created = [];
  const menus = [];
  let clickListener = null;
  const service = createQuickActions({
    api: {
      runtime: {
        getURL: (path) => `moz-extension://test/${path}`,
        onInstalled: { addListener() {} },
        onStartup: { addListener() {} }
      },
      contextMenus: {
        create(menu, callback) {
          menus.push(menu);
          callback?.();
        },
        removeAll(callback) {
          callback?.();
        },
        onClicked: {
          addListener(listener) {
            clickListener = listener;
          }
        }
      },
      commands: {
        onCommand: {
          addListener() {}
        }
      },
      tabs: {
        async create(options) {
          created.push(options);
        }
      }
    },
    getResult: async () => ({ result: {} })
  });

  service.install();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].id, QUICK_LOOKUP_MENU_ID);
  assert.deepEqual(menus[0].contexts, ["link", "selection"]);

  clickListener({ menuItemId: QUICK_LOOKUP_MENU_ID, selectionText: "example.com" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(created.length, 1);
  assert.match(created[0].url, /tool=dns/);
  assert.match(created[0].url, /value=example.com/);
  assert.match(created[0].url, /#dns$/);

  clickListener({ menuItemId: "other", selectionText: "8.8.8.8" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(created.length, 1);
});

test("manifest and Network Tools expose the quick actions without auto-submitting", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const networkJs = readFileSync(join(root, "network-tools/network-tools.js"), "utf8");
  const targetsJs = readFileSync(join(root, "modules/quick-actions/targets.js"), "utf8");

  assert.ok(manifest.permissions.includes("contextMenus"));
  assert.ok(manifest.permissions.includes("clipboardWrite"));
  assert.deepEqual(manifest.commands[COPY_CURRENT_IP_COMMAND].suggested_key, {
    default: "Alt+Shift+C"
  });
  assert.match(networkJs, /readQuickActionPrefill/);
  assert.match(networkJs, /Nothing has been sent/);
  assert.match(networkJs, /applyQuickActionPrefill/);
  assert.match(targetsJs, /QUICK_LOOKUP_MENU_ID/);
});

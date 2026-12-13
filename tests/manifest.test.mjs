import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

test("manifest and package versions stay in sync", () => {
  assert.equal(manifest.version, pkg.version);
});

test("manifest declares the expected MV3 module background", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, "module");
  assert.deepEqual(manifest.background.scripts, ["background/background.js"]);
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, "140.0");
  assert.equal(
    manifest.browser_specific_settings.gecko_android.strict_min_version,
    "142.0"
  );
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions.required, [
    "none"
  ]);
});

test("manifest requests the expected permissions", () => {
  assert.deepEqual(manifest.permissions, ["storage", "alarms", "contextMenus", "clipboardWrite"]);
  assert.deepEqual(manifest.host_permissions, [
    "https://api.ipify.org/*",
    "https://api64.ipify.org/*",
    "https://api6.ipify.org/*",
    "https://ipwho.is/*",
    "https://api.ipquery.io/*",
    "https://speed.cloudflare.com/*",
    "https://api.ipapi.is/*",
    "https://cloudflare-dns.com/*",
    "https://rdap.org/*",
    "https://rdap.arin.net/*",
    "https://rdap.db.ripe.net/*",
    "https://rdap.apnic.net/*",
    "https://rdap.lacnic.net/*",
    "https://rdap.afrinic.net/*",
    "https://rdap.registro.br/*"
  ]);
  assert.deepEqual(manifest.optional_permissions, ["notifications"]);
  assert.deepEqual(manifest.optional_host_permissions, [
    "https://bash.ws/*",
    "https://*.bash.ws/*",
    "https://dns.google/*",
    "https://*/*"
  ]);
  for (const origin of manifest.optional_host_permissions) {
    assert.equal(manifest.optional_permissions.includes(origin), false);
  }
});

test("manifest declares the quick-action command", () => {
  assert.deepEqual(manifest.commands, {
    "copy-current-ip": {
      suggested_key: { default: "Alt+Shift+C" },
      description: "Copy the current public IP address"
    }
  });
});

test("every file referenced by the manifest exists", () => {
  const files = [
    ...manifest.background.scripts,
    manifest.action.default_popup,
    ...Object.values(manifest.action.default_icon),
    ...Object.values(manifest.icons)
  ];

  for (const file of files) {
    assert.equal(existsSync(join(root, file)), true, file);
  }

  const html = readFileSync(join(root, manifest.action.default_popup), "utf8");
  assert.match(html, /<script type="module" src="popup\.js"><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/); // no inline scripts under the MV3 CSP
});

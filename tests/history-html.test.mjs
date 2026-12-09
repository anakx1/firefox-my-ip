import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "history/history.html"), "utf8");
const js = readFileSync(join(root, "history/history.js"), "utf8");
const css = readFileSync(join(root, "history/history.css"), "utf8");
const build = readFileSync(join(root, "tools/build-xpi.mjs"), "utf8");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

test("the history page exposes current values, previous IPs, search, filters and clearing", () => {
  for (const id of [
    "current-ipv4",
    "current-ipv6",
    "current-isp",
    "current-asn",
    "current-time",
    "previous-ips",
    "history-search",
    "history-filter",
    "history-body",
    "clear-history",
    "delete-selected",
    "check-now",
    "import-history",
    "import-file"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }

  for (const value of ["ip", "ipv4", "ipv6", "isp", "asn", "initial", "multiple"]) {
    assert.match(html, new RegExp(`value="${value}"`), value);
  }

  assert.match(html, /Export/);
  assert.match(html, /Import JSON/);
  assert.match(html, /Clear history/);
  assert.match(js, /parseHistoryImport/);
  assert.match(js, /history:import/);
  assert.match(js, /SEARCH_RENDER_DEBOUNCE_MS/);
});

test("the history page points monitoring, notification and retention controls to Settings", () => {
  assert.match(html, /href="\.\.\/settings\/settings\.html"/);
  assert.match(html, /Monitoring intervals, notifications and retention are managed in Settings/);
  assert.match(html, /storage\.local/);
  assert.match(html, /never uploaded/);
});

test("every element id referenced by history.js exists", () => {
  const ids = [...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 20);

  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test("the history page keeps MV3's no-inline-script rule and local assets", () => {
  assert.match(html, /<script type="module" src="history\.js"><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /onclick=|onload=|onerror=/i);
  assert.match(html, /<link rel="stylesheet" href="history\.css"/);
  assert.doesNotMatch(html, /(?:src|href)="https?:/i);
  assert.doesNotMatch(css, /url\(\s*["']?https?:/i);
  assert.doesNotMatch(css, /color-mix\(/);
});

test("the build and manifest include the history page and shared UI", () => {
  assert.match(build, /const ENTRIES = \[[^\]]*"history"/);
  assert.match(build, /const ENTRIES = \[[^\]]*"ui"/);
  assert.match(build, /const ENTRIES = \[[^\]]*"settings"/);
  assert.equal(manifest.version, "1.8.0");
  assert.ok(manifest.permissions.includes("alarms"));
  assert.ok(manifest.optional_permissions.includes("notifications"));
});

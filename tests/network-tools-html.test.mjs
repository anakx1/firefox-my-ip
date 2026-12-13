import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../network-tools/network-tools.html", import.meta.url), "utf8");
const js = await readFile(new URL("../network-tools/network-tools.js", import.meta.url), "utf8");
const css = await readFile(new URL("../network-tools/network-tools.css", import.meta.url), "utf8");
const build = await readFile(new URL("../tools/build-xpi.mjs", import.meta.url), "utf8");
const manifest = JSON.parse(
  await readFile(new URL("../manifest.json", import.meta.url), "utf8")
);

test("network tools page contains every tool and shared search affordance", () => {
  const toolIds = [...html.matchAll(/data-tool-panel="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(toolIds, [
    "lookup",
    "subnet",
    "cidr",
    "validator",
    "dns",
    "reverse",
    "rdap",
    "endpoint"
  ]);
  assert.equal((html.match(/class="tool-tab/g) ?? []).length, 8);
  assert.match(html, /id="tool-search"/);
  assert.match(html, /id="clear-search"/);
  assert.match(html, /id="no-tools"/);
  assert.match(html, /id="page-status"/);
});

test("every toolbar tool has usage, loading status, error surface and copy control", () => {
  const copyButtons = [...html.matchAll(/id="([a-z]+)-copy"/g)].map((match) => match[1]);
  assert.deepEqual(copyButtons.sort(), [
    "cidr",
    "dns",
    "endpoint",
    "lookup",
    "rdap",
    "reverse",
    "subnet",
    "validator"
  ]);

  for (const tool of ["lookup", "subnet", "cidr", "validator", "dns", "reverse", "rdap", "endpoint"]) {
    assert.match(html, new RegExp(`id="${tool}-status"`));
    assert.match(html, new RegExp(`id="${tool}-error"`));
  }
  assert.equal((html.match(/<details class="usage">/g) ?? []).length, 8);
  assert.match(html, /id="current-status"/);
  assert.match(html, /id="current-error"/);
  assert.match(html, /Firefox grants that host on all ports/);
});

test("all element IDs referenced by page JavaScript exist in the HTML", () => {
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const duplicates = [...html.matchAll(/\bid="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((id, index, all) => all.indexOf(id) !== index);
  assert.deepEqual(duplicates, []);

  const refs = new Set([
    ...[...js.matchAll(/\bel\("([^"]+)"\)/g)].map((match) => match[1])
  ]);
  const missing = [...refs].filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, []);
});

test("network tools page is local-only and uses no inline behavior", () => {
  assert.match(html, /<script type="module" src="network-tools\.js"><\/script>/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /<script(?![^>]*src=)/i);
  assert.doesNotMatch(html, /https?:\/\/[^"]+\.(?:css|js|png|jpg|svg)/i);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/i);
  assert.doesNotMatch(css, /@import\s+url\(/i);
  assert.doesNotMatch(css, /url\(\s*["']?https?:/i);
  assert.doesNotMatch(js, /innerHTML/);
});

test("network tools JavaScript wires the real modules and endpoint permission flow", () => {
  assert.match(js, /from "\.\.\/modules\/network-tools\/lookup\.js"/);
  assert.match(js, /from "\.\.\/modules\/network-tools\/dns\.js"/);
  assert.match(js, /from "\.\.\/modules\/network-tools\/rdap\.js"/);
  assert.match(js, /from "\.\.\/modules\/network-tools\/endpoint\.js"/);
  assert.match(js, /api\.runtime\.sendMessage/);
  assert.match(js, /recordHistory:\s*false/);
  assert.match(js, /includeIntelligence:\s*false/);
  assert.match(js, /api\.permissions\.request/);
  assert.match(js, /parseEndpointInput/);
  assert.match(js, /checkEndpoint/);
  assert.match(js, /copyWithPreferences/);
});

test("network tools are included in packaging and the manifest advertises them", () => {
  assert.match(build, /"network-tools"/);
  assert.match(build, /"ui"/);
  assert.match(build, /"settings"/);
  assert.equal(manifest.version, "1.8.0");
  assert.ok(manifest.host_permissions.includes("https://cloudflare-dns.com/*"));
  assert.ok(manifest.host_permissions.includes("https://rdap.org/*"));
  assert.ok(manifest.optional_host_permissions.includes("https://dns.google/*"));
  assert.ok(manifest.optional_host_permissions.includes("https://*/*"));
  assert.match(manifest.description, /network tools/i);
  assert.match(manifest.description, /dashboard/i);
});

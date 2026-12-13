import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "privacy/privacy.html"), "utf8");
const js = readFileSync(join(root, "privacy/privacy.js"), "utf8");
const css = readFileSync(join(root, "privacy/privacy.css"), "utf8");
const build = readFileSync(join(root, "tools/build-xpi.mjs"), "utf8");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

test("the privacy dashboard exposes every required check and control", () => {
  for (const title of [
    "WebRTC Exposure",
    "DNS Leak (Limited)",
    "IPv4 Exposure",
    "IPv6 Exposure",
    "VPN / Proxy Indicators",
    "IP Reputation",
    "WebRTC Details",
    "DNS Resolver Observation",
    "IP Exposure Comparison",
    "Errors and Incomplete Data"
  ]) {
    assert.ok(html.includes(`>${title}</h2>`), title);
  }

  for (const id of [
    "run",
    "cancel",
    "export",
    "include-webrtc",
    "include-dns",
    "include-indicators",
    "include-reputation",
    "provider-ipquery",
    "provider-ipapi",
    "ipapi-key",
    "save-baseline",
    "clear-baseline"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }

  assert.match(html, />Run Privacy Check</);
  assert.match(html, />Export Report</);
});

test("every element id referenced by privacy.js exists", () => {
  const ids = [...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 30);

  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test("the privacy page keeps MV3's no-inline-script rule", () => {
  assert.match(html, /<script type="module" src="privacy\.js"><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /onclick=|onload=|onerror=/i);
});

test("the page discloses DNS, key-handling, and no-score limitations", () => {
  assert.match(html, /not a complete system-wide DNS leak test/);
  assert.match(html, /normal DoH lookup is not presented as proof/);
  assert.match(html, /never saved,\s+exported, logged/);
  assert.match(html, /No security score is calculated/);
  assert.match(html, /Datacenter or hosting\s+classification is not proof of VPN use/);
  assert.match(html, /false positives/);
});

test("privacy base lookups are side-effect free and the key is cleared", () => {
  assert.match(js, /recordHistory:\s*false/);
  assert.match(js, /includeIntelligence:\s*false/);
  assert.match(js, /api\.permissions\.request\(\{\s*origins:\s*DNS_ORIGINS\s*\}\)/);
  assert.doesNotMatch(js, /permissions\.contains/);
  assert.match(js, /els\.ipapiKey\.value\s*=\s*""/);
  assert.match(html, /cleared from\s+this page after every run/);
});

test("the page uses local styles and no remote assets", () => {
  assert.match(html, /<link rel="stylesheet" href="privacy\.css"/);
  assert.doesNotMatch(html, /(?:src|href)="https?:/i);
  assert.doesNotMatch(css, /url\(\s*["']?https?:/i);
});

test("the build and manifest include the privacy page and optional DNS host", () => {
  assert.match(build, /const ENTRIES = \[[^\]]*"privacy"/);
  assert.equal(manifest.version, "1.8.0");
  assert.ok(manifest.host_permissions.includes("https://api.ipapi.is/*"));
  assert.ok(manifest.optional_host_permissions.includes("https://bash.ws/*"));
  assert.ok(manifest.optional_host_permissions.includes("https://*.bash.ws/*"));
  assert.ok(manifest.optional_permissions.includes("notifications"));
  assert.ok(manifest.optional_host_permissions.includes("https://dns.google/*"));
});

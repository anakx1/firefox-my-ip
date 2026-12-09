import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

const overviewHtml = read("dashboard/overview.html");
const overviewJs = read("dashboard/overview.js");
const identityHtml = read("dashboard/identity.html");
const identityJs = read("dashboard/identity.js");
const settingsHtml = read("settings/settings.html");
const settingsJs = read("settings/settings.js");
const sharedJs = read("dashboard/shared.js");
const shellJs = read("ui/shell.js");
const tokensCss = read("ui/tokens.css");
const baseCss = read("ui/base.css");
const popupHtml = read("popup/popup.html");
const build = read("tools/build-xpi.mjs");
const manifest = JSON.parse(read("manifest.json"));

function referencedIds(source, pattern) {
  return [...new Set([...source.matchAll(pattern)].map((match) => match[1]))];
}

test("the overview exposes reusable data cards and live network values", () => {
  for (const id of [
    "status",
    "refresh",
    "notice",
    "address-cache",
    "primary-address",
    "primary-family",
    "ipv4",
    "ipv6",
    "copy-ipv4",
    "copy-ipv6",
    "isp",
    "organization",
    "copy-isp",
    "country",
    "region",
    "city",
    "coordinates",
    "timezone",
    "asn",
    "asn-organization",
    "copy-asn",
    "ipv4-status",
    "ipv6-status",
    "latency-status",
    "latency-average",
    "latency-median",
    "diagnostics-status",
    "privacy-status",
    "privacy-webrtc",
    "privacy-dns",
    "privacy-exposure",
    "privacy-indicators"
  ]) {
    assert.match(overviewHtml, new RegExp(`id="${id}"`), id);
  }

  for (const card of [
    "publicIp",
    "isp",
    "location",
    "asn",
    "connectivity",
    "latency",
    "diagnostics",
    "privacy"
  ]) {
    assert.match(overviewHtml, new RegExp(`data-card="${card}"`), card);
  }

  assert.match(overviewHtml, /Privacy results/);
  assert.match(overviewHtml, /No IP candidates, resolver addresses, API keys or report/);
  assert.equal((overviewHtml.match(/data-copy-action/g) ?? []).length, 4);
  assert.equal((identityHtml.match(/data-copy-action/g) ?? []).length, 4);
});

test("dashboard scripts only reference elements that exist and use live preferences", () => {
  for (const [source, html] of [
    [overviewJs, overviewHtml],
    [identityJs, identityHtml]
  ]) {
    for (const id of referencedIds(source, /getElementById\("([^"]+)"\)/g)) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
    assert.match(source, /requestAddresses/);
    assert.match(source, /loadActivity|loadPreferences/);
    assert.match(source, /applySectionVisibility/);
  }
  assert.match(sharedJs, /readDiagnosticsSummary/);
  assert.match(sharedJs, /readPrivacySummary/);
  assert.match(sharedJs, /copyWithPreferences/);
});

test("the identity page is distinct from the overview and exposes full fields", () => {
  for (const id of [
    "identity-primary",
    "identity-ipv4",
    "identity-ipv6",
    "country-code",
    "region-code",
    "postal-code",
    "coordinates",
    "timezone",
    "intel-address",
    "source",
    "intel-updated",
    "intel-status",
    "result-source"
  ]) {
    assert.match(identityHtml, new RegExp(`id="${id}"`), id);
  }
  assert.notEqual(overviewHtml, identityHtml);
  assert.match(identityHtml, /Full identity details/);
});

test("settings exposes appearance, dashboard, copy, provider, monitoring and data controls", () => {
  for (const id of [
    "theme",
    "density",
    "refresh-interval",
    "preferred-ip",
    "copy-buttons",
    "copy-format",
    "intelligence-provider",
    "dns-provider",
    "monitoring",
    "notifications-enabled",
    "notify-ip-changed",
    "notify-ipv4-unavailable",
    "notify-ipv6-available",
    "notify-isp-changed",
    "max-records",
    "max-age-days",
    "save-history-settings",
    "clear-activity",
    "clear-cache",
    "clear-history",
    "clear-baseline",
    "clear-all",
    "reset-settings"
  ]) {
    assert.match(settingsHtml, new RegExp(`id="${id}"`), id);
  }

  for (const theme of ["system", "light", "dark"]) {
    assert.match(settingsHtml, new RegExp(`<option value="${theme}"`), theme);
  }
  for (const provider of ["cloudflare", "google"]) {
    assert.match(settingsHtml, new RegExp(`<option value="${provider}"`), provider);
  }
  for (const section of ["public-ip", "location", "privacy"]) {
    assert.match(settingsHtml, new RegExp(`id="section-${section}"`), section);
  }
  assert.match(settingsHtml, /reset all settings/i);
  assert.match(settingsHtml, /IP history and the saved privacy baseline are preserved/);

  const ids = referencedIds(settingsJs, /\bel\("([^"]+)"\)/g);
  assert.ok(ids.length > 25);
  for (const id of ids) {
    assert.match(settingsHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(settingsJs, /writePreferences/);
  assert.match(settingsJs, /history:settings:set/);
  assert.match(settingsJs, /clearActivitySummaries/);
  assert.match(settingsJs, /showConfirm/);
});

test("every full page loads the shared shell, theme bootstrap, tokens and base styles", () => {
  const pages = [
    ["popup/popup.html", "popup"],
    ["dashboard/overview.html", "overview"],
    ["dashboard/identity.html", "identity"],
    ["diagnostics/diagnostics.html", "diagnostics"],
    ["privacy/privacy.html", "privacy"],
    ["history/history.html", "history"],
    ["network-tools/network-tools.html", "tools"],
    ["settings/settings.html", "settings"]
  ];

  for (const [path, page] of pages) {
    const html = read(path);
    assert.match(html, /ui\/theme-init\.js/, path);
    assert.match(html, /ui\/tokens\.css/, path);
    if (page !== "popup") {
      assert.match(html, new RegExp(`data-page="${page}"`), path);
      assert.match(html, /ui\/base\.css/, path);
      assert.match(html, /ui\/shell\.js/, path);
    }
  }
});

test("new pages use unique IDs and external module scripts only", () => {
  for (const [path, html] of [
    ["dashboard/overview.html", overviewHtml],
    ["dashboard/identity.html", identityHtml],
    ["settings/settings.html", settingsHtml]
  ]) {
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
    const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    assert.deepEqual(duplicates, [], path);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i, path);
    assert.doesNotMatch(html, /\son[a-z]+=/i, path);
  }
});

test("the global navigation exposes all seven required destinations", () => {
  const expected = [
    ["overview", "Overview", "../dashboard/overview.html"],
    ["identity", "Network Identity", "../dashboard/identity.html"],
    ["diagnostics", "Diagnostics", "../diagnostics/diagnostics.html"],
    ["privacy", "Privacy", "../privacy/privacy.html"],
    ["history", "IP History", "../history/history.html"],
    ["tools", "Network Tools", "../network-tools/network-tools.html"],
    ["settings", "Settings", "../settings/settings.html"]
  ];

  for (const [id, label, href] of expected) {
    assert.match(shellJs, new RegExp(`id: "${id}", label: "${label}", href: "${href}"`));
  }
  assert.match(shellJs, /aria-current/);
  assert.match(shellJs, /Main navigation/);
  assert.match(shellJs, /Skip to main content/);
});

test("the popup links to the dashboard and settings without requiring a tab API", () => {
  assert.match(popupHtml, /id="dashboard"[\s\S]*?href="\.\.\/dashboard\/overview\.html"/);
  assert.match(popupHtml, /id="settings"[\s\S]*?href="\.\.\/settings\/settings\.html"/);
  assert.match(popupHtml, /data-copy-action/);
  assert.match(popupHtml, /id="address-rows"/);
});

test("shared design tokens and components support themes, density, focus and mobile", () => {
  assert.match(tokensCss, /prefers-color-scheme: dark/);
  assert.match(tokensCss, /:root\[data-theme="dark"\]/);
  assert.match(tokensCss, /prefers-reduced-motion: reduce/);
  assert.match(baseCss, /@media \(max-width: 640px\)/);
  assert.match(baseCss, /:focus-visible/);
  assert.match(baseCss, /\.toast-region/);
  assert.match(baseCss, /\.app-dialog/);
  assert.match(baseCss, /:root\[data-density="compact"\]/);
  assert.match(baseCss, /\.settings-layout/);
  assert.match(baseCss, /\.dashboard-grid/);
});

test("Phase 7 packaging and the manifest version are current", () => {
  assert.equal(manifest.version, "1.7.0");
  for (const entry of ["ui", "dashboard", "settings", "history", "network-tools"]) {
    assert.match(build, new RegExp(`"${entry}"`), entry);
  }
});

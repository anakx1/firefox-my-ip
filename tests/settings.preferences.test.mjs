import test from "node:test";
import assert from "node:assert/strict";

import {
  DASHBOARD_SECTIONS,
  PREFERENCES_SCHEMA_VERSION,
  applyPreferencesToDocument,
  createDefaultPreferences,
  dnsProviderId,
  formatCopyValue,
  intelligenceProviderIds,
  mergePreferences,
  mirrorAppearance,
  normalizePreferences,
  preferredFamilies,
  primaryAddress,
  refreshIntervalMs,
  resetPreferences
} from "../modules/settings/preferences.js";

const NOW = 1_700_000_000_000;

test("default preferences are complete, privacy-safe and stable", () => {
  const defaults = createDefaultPreferences();
  assert.equal(defaults.schemaVersion, PREFERENCES_SCHEMA_VERSION);
  assert.deepEqual(defaults, {
    schemaVersion: 1,
    theme: "system",
    density: "expanded",
    refreshInterval: 0,
    preferredIp: "auto",
    sections: Object.fromEntries(DASHBOARD_SECTIONS.map((key) => [key, true])),
    copy: { showButtons: true, format: "value" },
    intelligenceProvider: "auto",
    dnsProvider: "cloudflare",
    networkLabels: [],
    webhook: { enabled: false, url: "", token: "" },
    watchdog: { enabled: false, expectedCountry: "", expectedAsn: "" },
    updatedAt: null
  });
  assert.equal(Object.keys(defaults.sections).length, DASHBOARD_SECTIONS.length);
  assert.equal(refreshIntervalMs(defaults), 0);
});

test("normalization replaces invalid values and ignores unknown keys", () => {
  const normalized = normalizePreferences({
    schemaVersion: 1,
    theme: "neon",
    density: "tiny",
    refreshInterval: 7,
    preferredIp: "ipv9",
    sections: { publicIp: false, unknown: false },
    copy: { showButtons: false, format: "xml" },
    intelligenceProvider: "other",
    dnsProvider: "other",
    watchdog: {
      enabled: "yes",
      expectedCountry: "usa",
      expectedAsn: "not-an-asn"
    },
    unexpected: "ignored"
  });

  assert.equal(normalized.theme, "system");
  assert.equal(normalized.density, "expanded");
  assert.equal(normalized.refreshInterval, 0);
  assert.equal(normalized.preferredIp, "auto");
  assert.equal(normalized.sections.publicIp, false);
  assert.equal(normalized.sections.isp, true);
  assert.equal("unknown" in normalized.sections, false);
  assert.deepEqual(normalized.copy, { showButtons: false, format: "value" });
  assert.equal(normalized.intelligenceProvider, "auto");
  assert.equal(normalized.dnsProvider, "cloudflare");
  assert.deepEqual(normalized.watchdog, {
    enabled: false,
    expectedCountry: "",
    expectedAsn: ""
  });
  assert.equal("unexpected" in normalized, false);
});

test("network labels are normalized and merged with general preferences", () => {
  const normalized = normalizePreferences({
    networkLabels: [
      { id: "home", name: "Home", type: "asn", value: "64500" },
      { id: "office", name: "Office", type: "prefix", value: "203.0.113.99/24" },
      { id: "bad", name: "", type: "asn", value: "AS1" }
    ]
  });
  assert.deepEqual(normalized.networkLabels, [
    { id: "home", name: "Home", type: "asn", value: "AS64500" },
    { id: "office", name: "Office", type: "prefix", value: "203.0.113.0/24" }
  ]);

  const replaced = mergePreferences(
    { networkLabels: [normalized.networkLabels[0]] },
    { networkLabels: [normalized.networkLabels[1]] },
    NOW
  );
  assert.deepEqual(replaced.networkLabels.map((label) => label.name), ["Office"]);
});

test("webhook preferences preserve endpoint intent but the delivery gate stays closed", () => {
  const normalized = normalizePreferences({
    webhook: {
      enabled: true,
      url: "https://hooks.example.test/my-ip?token=abc",
      token: "shh"
    }
  });
  assert.deepEqual(normalized.webhook, {
    enabled: true,
    url: "https://hooks.example.test/my-ip?token=abc",
    token: "shh"
  });

  const invalid = normalizePreferences({
    webhook: { enabled: true, url: "http://hooks.example.test/x", token: "x" }
  });
  assert.deepEqual(invalid.webhook, { enabled: false, url: "", token: "x" });

  const replaced = mergePreferences(
    { webhook: { enabled: true, url: "https://one.example/hook", token: "one" } },
    { webhook: { url: "https://two.example/hook" } },
    NOW
  );
  assert.deepEqual(replaced.webhook, {
    enabled: true,
    url: "https://two.example/hook",
    token: "one"
  });
});

test("watchdog settings normalize country and ASN values", () => {
  const normalized = normalizePreferences({
    watchdog: {
      enabled: true,
      expectedCountry: "us",
      expectedAsn: "64500"
    }
  });

  assert.deepEqual(normalized.watchdog, {
    enabled: true,
    expectedCountry: "US",
    expectedAsn: "AS64500"
  });
});

test("a mismatched schema version falls back to defaults", () => {
  const defaults = createDefaultPreferences();
  assert.deepEqual(normalizePreferences({ schemaVersion: 99, theme: "dark" }), defaults);
  assert.deepEqual(normalizePreferences(null), defaults);
  assert.deepEqual(normalizePreferences([]), defaults);
});

test("merging preferences preserves nested settings and records a timestamp", () => {
  const current = createDefaultPreferences();
  current.sections.location = false;
  current.copy.format = "labeled";
  current.watchdog.expectedCountry = "US";

  const merged = mergePreferences(
    current,
    {
      theme: "dark",
      sections: { privacy: false },
      copy: { showButtons: false },
      watchdog: { enabled: true }
    },
    NOW
  );

  assert.equal(merged.theme, "dark");
  assert.equal(merged.sections.location, false);
  assert.equal(merged.sections.privacy, false);
  assert.equal(merged.sections.isp, true);
  assert.equal(merged.copy.format, "labeled");
  assert.equal(merged.copy.showButtons, false);
  assert.deepEqual(merged.watchdog, {
    enabled: true,
    expectedCountry: "US",
    expectedAsn: ""
  });
  assert.equal(merged.updatedAt, NOW);
});

test("reset preferences restore defaults without losing the timestamp contract", () => {
  const reset = resetPreferences(NOW);
  assert.equal(reset.theme, "system");
  assert.equal(reset.updatedAt, NOW);
  assert.equal(reset.refreshInterval, 0);
  assert.deepEqual(reset.watchdog, {
    enabled: false,
    expectedCountry: "",
    expectedAsn: ""
  });
});

test("refresh intervals are bounded and converted to milliseconds", () => {
  assert.equal(refreshIntervalMs({ refreshInterval: 30 }), 30_000);
  assert.equal(refreshIntervalMs({ refreshInterval: 900 }), 900_000);
  assert.equal(refreshIntervalMs({ refreshInterval: 0 }), 0);
  assert.equal(refreshIntervalMs({ refreshInterval: 12 }), 0);
  assert.equal(refreshIntervalMs(null), 0);
});

test("preferred families and primary address follow the preference", () => {
  assert.deepEqual(preferredFamilies("auto"), ["ipv4", "ipv6"]);
  assert.deepEqual(preferredFamilies("ipv6"), ["ipv6", "ipv4"]);
  assert.deepEqual(primaryAddress({ ipv4: "192.0.2.1", ipv6: "2001:db8::1" }, "ipv6"), {
    family: "ipv6",
    address: "2001:db8::1"
  });
  assert.deepEqual(primaryAddress({ ipv4: "192.0.2.1", ipv6: null }, "ipv6"), {
    family: "ipv4",
    address: "192.0.2.1"
  });
  assert.deepEqual(primaryAddress({}, "auto"), { family: null, address: null });
});

test("copy formatting supports value, labeled and small JSON formats", () => {
  const prefs = (format) => ({ copy: { format } });
  assert.equal(formatCopyValue("192.0.2.1", prefs("value"), "IPv4 address"), "192.0.2.1");
  assert.equal(
    formatCopyValue("192.0.2.1", prefs("labeled"), "IPv4 address"),
    "IPv4 address: 192.0.2.1"
  );
  assert.deepEqual(JSON.parse(formatCopyValue("AS13335", prefs("json"), "ASN")), {
    label: "ASN",
    value: "AS13335"
  });
  assert.equal(formatCopyValue("AS13335", prefs("labeled"), ""), "AS13335");
  assert.equal(formatCopyValue(null, prefs("value"), "IPv4"), "");
  assert.equal(formatCopyValue(0, prefs("value"), "Zero"), "0");
});

test("provider preferences map to deterministic provider lists", () => {
  assert.deepEqual(intelligenceProviderIds("auto"), ["ipwhois", "ipquery"]);
  assert.deepEqual(intelligenceProviderIds("ipwhois"), ["ipwhois"]);
  assert.deepEqual(intelligenceProviderIds("ipquery"), ["ipquery"]);
  assert.deepEqual(intelligenceProviderIds("unknown"), ["ipwhois", "ipquery"]);
  assert.equal(dnsProviderId("google"), "google");
  assert.equal(dnsProviderId("cloudflare"), "cloudflare");
  assert.equal(dnsProviderId("unknown"), "cloudflare");
});

test("appearance application sets theme and density without requiring a document", () => {
  const root = { dataset: {}, style: {} };
  applyPreferencesToDocument({ theme: "dark", density: "compact" }, root);
  assert.equal(root.dataset.theme, "dark");
  assert.equal(root.dataset.density, "compact");
  assert.equal(root.style.colorScheme, "dark");

  const system = { dataset: {}, style: {} };
  applyPreferencesToDocument({ theme: "system", density: "expanded" }, system);
  assert.equal("theme" in system.dataset, false);
  assert.equal(system.dataset.density, "expanded");
  assert.equal(system.style.colorScheme, "light dark");

  const mirror = new Map();
  mirrorAppearance(
    { theme: "light", density: "compact" },
    { setItem: (key, value) => mirror.set(key, value) }
  );
  assert.equal(mirror.get("myIpTheme"), "light");
  assert.equal(mirror.get("myIpDensity"), "compact");
});

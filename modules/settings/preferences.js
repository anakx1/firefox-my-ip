"use strict";

import {
  createDefaultWatchdogSettings,
  normalizeWatchdogSettings
} from "../watchdog/check.js";
import { normalizeNetworkLabels } from "../labels/schema.js";
import {
  createDefaultWebhookSettings,
  normalizeWebhookSettings
} from "../webhook/webhook.js";

/**
 * Versioned, local-only presentation and provider preferences.
 *
 * History monitoring/retention/notifications intentionally remain in the
 * existing `historySettings` record so the history service keeps owning alarm
 * scheduling. This record covers the application shell and dashboard.
 */
export const PREFERENCES_SCHEMA_VERSION = 1;
export const PREFERENCES_KEY = "settings";

export const THEMES = Object.freeze(["system", "light", "dark"]);
export const DENSITIES = Object.freeze(["expanded", "compact"]);
export const IP_PREFERENCES = Object.freeze(["auto", "ipv4", "ipv6"]);
export const COPY_FORMATS = Object.freeze(["value", "labeled", "json"]);
export const INTELLIGENCE_PROVIDERS = Object.freeze(["auto", "ipwhois", "ipquery"]);
export const DNS_PROVIDER_IDS = Object.freeze(["cloudflare", "google"]);
export const REFRESH_INTERVALS = Object.freeze([0, 30, 60, 300, 900]);

export const DASHBOARD_SECTIONS = Object.freeze([
  "publicIp",
  "isp",
  "location",
  "asn",
  "connectivity",
  "latency",
  "diagnostics",
  "privacy"
]);

const SECTION_LABELS = Object.freeze({
  publicIp: "Public IP",
  isp: "ISP",
  location: "Location",
  asn: "ASN",
  connectivity: "IPv4/IPv6 status",
  latency: "Latency",
  diagnostics: "Diagnostics",
  privacy: "Privacy results"
});

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf(value, allowed, fallback) {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

export function createDefaultSections() {
  const sections = {};
  for (const key of DASHBOARD_SECTIONS) sections[key] = true;
  return sections;
}

export function createDefaultPreferences() {
  return {
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    theme: "system",
    density: "expanded",
    refreshInterval: 0,
    preferredIp: "auto",
    sections: createDefaultSections(),
    copy: {
      showButtons: true,
      format: "value"
    },
    intelligenceProvider: "auto",
    dnsProvider: "cloudflare",
    networkLabels: [],
    webhook: createDefaultWebhookSettings(),
    watchdog: createDefaultWatchdogSettings(),
    updatedAt: null
  };
}

export function normalizePreferences(raw) {
  const defaults = createDefaultPreferences();
  if (!isPlainObject(raw)) return defaults;

  if (
    raw.schemaVersion !== undefined &&
    raw.schemaVersion !== null &&
    raw.schemaVersion !== PREFERENCES_SCHEMA_VERSION
  ) {
    return defaults;
  }

  const sections = isPlainObject(raw.sections) ? raw.sections : {};
  const normalizedSections = {};
  for (const key of DASHBOARD_SECTIONS) {
    normalizedSections[key] = sections[key] !== false;
  }

  const copy = isPlainObject(raw.copy) ? raw.copy : {};
  const refresh = Number(raw.refreshInterval);
  const refreshInterval = REFRESH_INTERVALS.includes(refresh) ? refresh : defaults.refreshInterval;

  return {
    schemaVersion: PREFERENCES_SCHEMA_VERSION,
    theme: oneOf(raw.theme, THEMES, defaults.theme),
    density: oneOf(raw.density, DENSITIES, defaults.density),
    refreshInterval,
    preferredIp: oneOf(raw.preferredIp, IP_PREFERENCES, defaults.preferredIp),
    sections: normalizedSections,
    copy: {
      showButtons: copy.showButtons !== false,
      format: oneOf(copy.format, COPY_FORMATS, defaults.copy.format)
    },
    intelligenceProvider: oneOf(
      raw.intelligenceProvider,
      INTELLIGENCE_PROVIDERS,
      defaults.intelligenceProvider
    ),
    dnsProvider: oneOf(raw.dnsProvider, DNS_PROVIDER_IDS, defaults.dnsProvider),
    networkLabels: normalizeNetworkLabels(raw.networkLabels),
    webhook: normalizeWebhookSettings(raw.webhook),
    watchdog: normalizeWatchdogSettings(raw.watchdog),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
      ? Number(raw.updatedAt)
      : null
  };
}

export function mergePreferences(current, patch, now = Date.now()) {
  const base = normalizePreferences(current);
  const input = isPlainObject(patch) ? patch : {};

  return normalizePreferences({
    ...base,
    ...input,
    sections: {
      ...base.sections,
      ...(isPlainObject(input.sections) ? input.sections : {})
    },
    copy: {
      ...base.copy,
      ...(isPlainObject(input.copy) ? input.copy : {})
    },
    networkLabels: Array.isArray(input.networkLabels)
      ? input.networkLabels
      : base.networkLabels,
    webhook: {
      ...base.webhook,
      ...(isPlainObject(input.webhook) ? input.webhook : {})
    },
    watchdog: {
      ...base.watchdog,
      ...(isPlainObject(input.watchdog) ? input.watchdog : {})
    },
    updatedAt: now
  });
}

export function resetPreferences(now = Date.now()) {
  return {
    ...createDefaultPreferences(),
    updatedAt: now
  };
}

export function sectionLabel(key) {
  return SECTION_LABELS[key] ?? key;
}

export function refreshIntervalMs(preferences) {
  const value = Number(preferences?.refreshInterval);
  return REFRESH_INTERVALS.includes(value) && value > 0 ? value * 1_000 : 0;
}

export function preferredFamilies(preference) {
  if (preference === "ipv6") return ["ipv6", "ipv4"];
  return ["ipv4", "ipv6"];
}

export function primaryAddress(result, preference = "auto") {
  const order = preferredFamilies(preference);
  for (const family of order) {
    const value = result?.[family];
    if (typeof value === "string" && value.trim() !== "") {
      return { family, address: value };
    }
  }
  return { family: null, address: null };
}

export function formatCopyValue(value, preferences, label = "") {
  if (value === null || value === undefined) return "";
  const text = String(value);
  const format = preferences?.copy?.format ?? "value";
  if (format === "json") {
    return JSON.stringify({ label: label || null, value: text });
  }
  if (format === "labeled" && label) {
    return `${label}: ${text}`;
  }
  return text;
}

export function intelligenceProviderIds(preference) {
  if (preference === "ipwhois") return ["ipwhois"];
  if (preference === "ipquery") return ["ipquery"];
  return ["ipwhois", "ipquery"];
}

export function dnsProviderId(preference) {
  return DNS_PROVIDER_IDS.includes(preference) ? preference : "cloudflare";
}

export function applyPreferencesToDocument(preferences, root = globalThis.document?.documentElement) {
  if (!root) return;
  const prefs = normalizePreferences(preferences);
  if (prefs.theme === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = prefs.theme;
  }
  root.dataset.density = prefs.density;
  root.style.colorScheme = prefs.theme === "system" ? "light dark" : prefs.theme;
}

/**
 * Theme/density mirrors allow the external theme-init script to apply the
 * selected appearance before asynchronous extension storage resolves. The
 * canonical record remains `settings` in `storage.local`.
 */
export function mirrorAppearance(preferences, storage = globalThis.localStorage) {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem("myIpTheme", preferences.theme);
    storage.setItem("myIpDensity", preferences.density);
  } catch {
    // Appearance still applies for this document when localStorage is blocked.
  }
}

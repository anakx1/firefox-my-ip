"use strict";

import { copyText } from "./clipboard.js";
import {
  formatCoordinates,
  getIntelligence,
  intelligenceNoticeFor,
  intelligenceStatusLabel,
  isRenderableResult,
  noticeFor,
  relativeTime,
  statusLabel,
  statusState
} from "./format.js";
import { buildReport } from "./report.js";
import {
  formatCopyValue,
  preferredFamilies,
  refreshIntervalMs
} from "../modules/settings/preferences.js";
import {
  applyStoredAppearance,
  readPreferencesState,
  subscribePreferences
} from "../modules/settings/store.js";
import { applyCopyButtonPreference } from "../modules/ui/copy.js";
import { matchNetworkLabels } from "../modules/labels/schema.js";
import { evaluateWatchdog, watchdogWarningText } from "../modules/watchdog/check.js";

const api = globalThis.browser ?? globalThis.chrome;

const REQUEST_TIMEOUT_MS = 25_000;
const CLOCK_TICK_MS = 10_000;
const COPY_FEEDBACK_MS = 1_500;

const els = {
  status: document.getElementById("status"),
  addressRows: document.getElementById("address-rows"),
  ipv4: document.getElementById("ipv4"),
  ipv6: document.getElementById("ipv6"),
  copyIpv4: document.getElementById("copy-ipv4"),
  copyIpv6: document.getElementById("copy-ipv6"),
  notice: document.getElementById("notice"),
  intelNotice: document.getElementById("intel-notice"),
  watchdogNotice: document.getElementById("watchdog-notice"),
  country: document.getElementById("country"),
  countryCode: document.getElementById("country-code"),
  region: document.getElementById("region"),
  regionCode: document.getElementById("region-code"),
  city: document.getElementById("city"),
  postalCode: document.getElementById("postal-code"),
  coordinates: document.getElementById("coordinates"),
  timezone: document.getElementById("timezone"),
  isp: document.getElementById("isp"),
  organization: document.getElementById("organization"),
  asn: document.getElementById("asn"),
  asnOrganization: document.getElementById("asn-organization"),
  networkLabels: document.getElementById("network-labels"),
  copyIsp: document.getElementById("copy-isp"),
  copyAsn: document.getElementById("copy-asn"),
  source: document.getElementById("source"),
  intelAddress: document.getElementById("intel-address"),
  intelUpdated: document.getElementById("intel-updated"),
  intelStatus: document.getElementById("intel-status"),
  addressCache: document.getElementById("address-cache"),
  refresh: document.getElementById("refresh"),
  copyReport: document.getElementById("copy-report"),
  diagnostics: document.getElementById("diagnostics"),
  privacy: document.getElementById("privacy"),
  history: document.getElementById("history"),
  tools: document.getElementById("tools"),
  dashboard: document.getElementById("dashboard"),
  settings: document.getElementById("settings"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

const copyTimers = new WeakMap();

let currentResult = null;
let currentMeta = null;
let loading = false;
let clockTimer = null;
let refreshTimer = null;
let preferences = null;

function setStatus(text, state) {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function setNotice(element, notice) {
  if (!notice) {
    element.hidden = true;
    element.textContent = "";
    delete element.dataset.kind;
    return;
  }

  element.textContent = notice.text;
  element.dataset.kind = notice.kind;
  element.hidden = false;
}

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setDisplay(element, text, available) {
  element.textContent = text;
  element.classList.toggle("is-empty", !available);
}

function renderValue(element, button, value) {
  const available = typeof value === "string" && value.trim() !== "";
  setDisplay(element, available ? value : "Not available", available);
  button.disabled = !available;
}

function setField(element, value) {
  const available =
    value !== null && value !== undefined && typeof value !== "object" && String(value).trim() !== "";
  setDisplay(element, available ? String(value).trim() : "Not available", available);
}

function setFieldWithCopy(element, button, value) {
  const available =
    value !== null && value !== undefined && typeof value !== "object" && String(value).trim() !== "";
  setDisplay(element, available ? String(value).trim() : "Not available", available);
  button.disabled = !available;
}

function renderSource(provider) {
  const name = typeof provider?.name === "string" ? provider.name.trim() : "";
  if (name === "") {
    els.source.textContent = "Not available";
    els.source.classList.add("is-empty");
    els.source.removeAttribute("href");
    return;
  }

  els.source.textContent = name;
  els.source.classList.remove("is-empty");
  if (typeof provider.homepage === "string" && /^https:\/\/[^\s]+$/.test(provider.homepage)) {
    els.source.href = provider.homepage;
  } else {
    els.source.removeAttribute("href");
  }
}

function renderIntelligence(result) {
  const intelligence = getIntelligence(result);
  const data = intelligence.data;

  setField(els.country, data.country);
  setField(els.countryCode, data.countryCode);
  setField(els.region, data.region);
  setField(els.regionCode, data.regionCode);
  setField(els.city, data.city);
  setField(els.postalCode, data.postalCode);

  const hasCoordinates =
    typeof data.latitude === "number" &&
    Number.isFinite(data.latitude) &&
    typeof data.longitude === "number" &&
    Number.isFinite(data.longitude);
  setDisplay(
    els.coordinates,
    hasCoordinates ? formatCoordinates(data) : "Not available",
    hasCoordinates
  );
  setField(els.timezone, data.timezone);

  setFieldWithCopy(els.isp, els.copyIsp, data.isp);
  setField(els.organization, data.organization);
  setFieldWithCopy(els.asn, els.copyAsn, data.asn);
  setField(els.asnOrganization, data.asnOrganization);

  const familyLabel =
    intelligence.family === "ipv4" ? "IPv4" : intelligence.family === "ipv6" ? "IPv6" : null;
  setDisplay(
    els.intelAddress,
    intelligence.ip && familyLabel
      ? `${intelligence.ip} (${familyLabel})`
      : intelligence.ip || "Not available",
    Boolean(intelligence.ip)
  );

  renderSource(intelligence.provider);
  els.intelUpdated.textContent = intelligence.fetchedAt
    ? relativeTime(intelligence.fetchedAt)
    : "Not available";
  els.intelStatus.textContent = intelligenceStatusLabel(intelligence);
}

function renderWatchdogNotice() {
  const evaluation = evaluateWatchdog({
    settings: preferences?.watchdog,
    intelligence: getIntelligence(currentResult)
  });
  const warning = watchdogWarningText(evaluation);
  setNotice(
    els.watchdogNotice,
    warning ? { kind: "warning", text: warning } : null
  );
}

function renderNetworkLabels() {
  const labels = currentResult
    ? matchNetworkLabels(preferences?.networkLabels, {
        ipv4: currentResult.ipv4,
        ipv6: currentResult.ipv6,
        asn: getIntelligence(currentResult).data.asn
      })
    : [];
  setDisplay(
    els.networkLabels,
    labels.length > 0 ? labels.map((label) => label.name).join(", ") : "Not labeled",
    labels.length > 0
  );
}

function addressCacheLabel(result, meta) {
  if (!result) return "—";
  if (result.stale) return "Last known";
  if (meta?.cached === true) return "Cached";
  if (meta?.cached === false) return "Live request";
  return "—";
}

function render(result, meta) {
  currentResult = result;
  currentMeta = meta;

  renderValue(els.ipv4, els.copyIpv4, result.ipv4);
  renderValue(els.ipv6, els.copyIpv6, result.ipv6);
  renderIntelligence(result);

  const hasValues = Boolean(result.ipv4 || result.ipv6);
  els.updated.textContent = hasValues ? relativeTime(result.completedAt) : "";
  els.addressCache.textContent = addressCacheLabel(result, meta);
  els.copyReport.disabled = false;

  setStatus(statusLabel(result), statusState(result));
  setNotice(els.notice, noticeFor(result));
  setNotice(els.intelNotice, intelligenceNoticeFor(result));
  renderNetworkLabels();
  renderWatchdogNotice();
}

function withTimeout(promise, timeoutMs, message) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function unwrapResponse(response) {
  if (!response || typeof response !== "object") {
    throw new Error("The extension returned an unexpected response.");
  }

  if (response.ok === true) {
    if (!isRenderableResult(response.data)) {
      throw new Error("The extension returned an invalid result.");
    }
    return {
      data: response.data,
      meta: typeof response.meta === "object" && response.meta !== null ? response.meta : {}
    };
  }

  if (response.ok === false) {
    const message =
      response.error && typeof response.error.message === "string"
        ? response.error.message
        : "The extension reported an unknown error.";
    throw new Error(message);
  }

  throw new Error("The extension returned an unexpected response.");
}

function renderEmpty() {
  currentResult = null;
  currentMeta = null;
  renderValue(els.ipv4, els.copyIpv4, null);
  renderValue(els.ipv6, els.copyIpv6, null);
  renderIntelligence(null);
  els.updated.textContent = "";
  els.addressCache.textContent = "—";
  els.copyReport.disabled = true;
  setNotice(els.intelNotice, null);
  setNotice(els.watchdogNotice, null);
  renderNetworkLabels();
}

function showLoadFailure(error) {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Could not reach the extension background.";

  const hasValues = Boolean(currentResult?.ipv4 || currentResult?.ipv6);
  if (currentResult && hasValues) {
    // Keep the values visible, but say clearly that they are not fresh.
    setStatus("last known", "stale");
    setNotice(els.notice, { kind: "stale", text: `${message} Showing the last known result.` });
    return;
  }

  renderEmpty();
  setStatus("offline", "error");
  setNotice(els.notice, { kind: "error", text: message });
}

async function load(force = false) {
  if (loading) return;

  loading = true;
  els.refresh.disabled = true;
  els.copyReport.disabled = true;
  setStatus(force ? "refreshing…" : "checking…", "loading");

  try {
    const response = await withTimeout(
      api.runtime.sendMessage({ type: "ip:get", payload: { force } }),
      REQUEST_TIMEOUT_MS,
      "The extension background did not respond in time."
    );
    const { data, meta } = unwrapResponse(response);
    render(data, meta);
  } catch (error) {
    showLoadFailure(error);
  } finally {
    loading = false;
    els.refresh.disabled = false;
    if (currentResult) els.copyReport.disabled = false;
  }
}

function flashButton(button, text, className) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  const original = button.dataset.label;

  const existing = copyTimers.get(button);
  if (existing) clearTimeout(existing);

  button.classList.remove("copied", "copy-error");
  button.textContent = text;
  button.classList.add(className);

  copyTimers.set(
    button,
    setTimeout(() => {
      button.textContent = original;
      button.classList.remove("copied", "copy-error");
      copyTimers.delete(button);
    }, COPY_FEEDBACK_MS)
  );
}

async function handleCopy(button, value, label, successText = "Copied", useFormat = true) {
  if (!value) return;

  let result;
  try {
    result = await copyText(useFormat ? formatCopyValue(value, preferences, label) : value);
  } catch {
    result = { ok: false };
  }

  if (result.ok) {
    flashButton(button, successText, "copied");
    announce(`${label} copied to clipboard.`);
  } else {
    flashButton(button, "Copy failed", "copy-error");
    announce(`Could not copy the ${label}. Select it and copy manually.`);
  }
}

els.refresh.addEventListener("click", () => {
  load(true);
});

els.copyIpv4.addEventListener("click", () => {
  handleCopy(els.copyIpv4, currentResult?.ipv4 ?? null, "IPv4 address");
});

els.copyIpv6.addEventListener("click", () => {
  handleCopy(els.copyIpv6, currentResult?.ipv6 ?? null, "IPv6 address");
});

els.copyIsp.addEventListener("click", () => {
  const isp = getIntelligence(currentResult).data.isp;
  handleCopy(els.copyIsp, isp, "ISP");
});

els.copyAsn.addEventListener("click", () => {
  const asn = getIntelligence(currentResult).data.asn;
  handleCopy(els.copyAsn, asn, "ASN");
});

els.copyReport.addEventListener("click", () => {
  if (!currentResult) return;
  handleCopy(els.copyReport, buildReport(currentResult), "report", "Report copied", false);
});

function openExtensionPage(event, path) {
  if (!api?.tabs?.create || !api?.runtime?.getURL) return;
  event.preventDefault();
  const url = api.runtime.getURL(path);
  try {
    Promise.resolve(api.tabs.create({ url })).catch(() => {
      globalThis.open(url, "_blank", "noopener");
    });
  } catch {
    globalThis.open(url, "_blank", "noopener");
  }
}

els.diagnostics.addEventListener("click", (event) => {
  openExtensionPage(event, "diagnostics/diagnostics.html");
});
els.privacy.addEventListener("click", (event) => {
  openExtensionPage(event, "privacy/privacy.html");
});
els.history.addEventListener("click", (event) => {
  openExtensionPage(event, "history/history.html");
});
els.tools.addEventListener("click", (event) => {
  openExtensionPage(event, "network-tools/network-tools.html");
});
els.dashboard.addEventListener("click", (event) => {
  openExtensionPage(event, "dashboard/overview.html");
});
els.settings.addEventListener("click", (event) => {
  openExtensionPage(event, "settings/settings.html");
});

function applyPreferredOrder(preference) {
  if (!els.addressRows) return;
  for (const family of preferredFamilies(preference)) {
    const row = els.addressRows.querySelector(`[data-address="${family}"]`);
    if (row) els.addressRows.append(row);
  }
}

function applyPreferences(next) {
  preferences = next;
  applyStoredAppearance(next);
  applyCopyButtonPreference(next);
  applyPreferredOrder(next.preferredIp);
  renderNetworkLabels();
  renderWatchdogNotice();
  if (refreshTimer !== null) clearInterval(refreshTimer);
  refreshTimer = null;
  const intervalMs = refreshIntervalMs(next);
  if (intervalMs > 0) refreshTimer = setInterval(() => void load(false), intervalMs);
}

async function initPreferences() {
  const state = await readPreferencesState();
  applyPreferences(state.preferences);
  subscribePreferences(applyPreferences);
}

function stopClock() {
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
}

function startClock() {
  stopClock();
  clockTimer = setInterval(() => {
    if (!currentResult) return;
    const hasValues = Boolean(currentResult.ipv4 || currentResult.ipv6);
    if (hasValues) els.updated.textContent = relativeTime(currentResult.completedAt);

    const intelligence = getIntelligence(currentResult);
    if (intelligence.fetchedAt) {
      els.intelUpdated.textContent = relativeTime(intelligence.fetchedAt);
    }

    const intelNotice = intelligenceNoticeFor(currentResult);
    if (intelNotice) setNotice(els.intelNotice, intelNotice);
  }, CLOCK_TICK_MS);
}

globalThis.addEventListener("pagehide", () => {
  stopClock();
  if (refreshTimer !== null) clearInterval(refreshTimer);
}, { once: true });

void initPreferences();
startClock();
load(false);

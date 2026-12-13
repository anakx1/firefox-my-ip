"use strict";

import {
  DASHBOARD_SECTIONS,
  applyPreferencesToDocument,
  createDefaultPreferences,
  dnsProviderId,
  mirrorAppearance,
  normalizePreferences
} from "../modules/settings/preferences.js";
import {
  applyStoredAppearance,
  readPreferencesState,
  resetStoredPreferences,
  writePreferences
} from "../modules/settings/store.js";
import { clearActivitySummaries } from "../modules/settings/activity.js";
import { clearBaseline } from "../modules/privacy/baseline.js";
import { PRIVACY_BASELINE_KEY } from "../modules/privacy/constants.js";
import { normalizeAsn, normalizeCountryCode } from "../modules/intelligence/normalize.js";
import {
  MAX_NETWORK_LABELS,
  normalizeNetworkLabel
} from "../modules/labels/schema.js";
import {
  WEBHOOK_SENDING_APPROVED,
  buildWebhookPreview,
  normalizeWebhookSettings,
  normalizeWebhookUrl,
  webhookOriginPattern
} from "../modules/webhook/webhook.js";
import { createDefaultHistorySettings, HISTORY_KEY, HISTORY_SETTINGS_KEY } from "../modules/history/constants.js";
import { CACHE_KEY, LEGACY_CACHE_KEY } from "../modules/storage/cache.js";
import { COOLDOWNS_KEY, INTELLIGENCE_KEY } from "../modules/storage/intelligence.js";
import { WATCHDOG_STATE_KEY } from "../modules/watchdog/constants.js";
import { showToast } from "../ui/toast.js";
import { showConfirm } from "../ui/dialog.js";

const api = globalThis.browser ?? globalThis.chrome;
const area = api?.storage?.local ?? null;
const REQUEST_TIMEOUT_MS = 30_000;
const DNS_ORIGINS = ["https://dns.google/*"];

const el = (id) => document.getElementById(id);

const els = {
  status: el("status"),
  storageNotice: el("storage-notice"),
  preferencesStatus: el("preferences-status"),
  theme: el("theme"),
  density: el("density"),
  refreshInterval: el("refresh-interval"),
  preferredIp: el("preferred-ip"),
  copyButtons: el("copy-buttons"),
  copyFormat: el("copy-format"),
  intelligenceProvider: el("intelligence-provider"),
  dnsProvider: el("dns-provider"),
  providerStatus: el("provider-status"),
  labelName: el("label-name"),
  labelType: el("label-type"),
  labelValue: el("label-value"),
  addLabel: el("add-label"),
  labelStatus: el("label-status"),
  networkLabelList: el("network-label-list"),
  webhookState: el("webhook-state"),
  webhookEnabled: el("webhook-enabled"),
  webhookUrl: el("webhook-url"),
  webhookToken: el("webhook-token"),
  webhookPreviewButton: el("webhook-preview-button"),
  webhookTest: el("webhook-test"),
  webhookStatus: el("webhook-status"),
  webhookPreview: el("webhook-preview"),
  webhookNote: el("webhook-note"),
  watchdogEnabled: el("watchdog-enabled"),
  watchdogCountry: el("watchdog-country"),
  watchdogAsn: el("watchdog-asn"),
  watchdogStatus: el("watchdog-status"),
  historySettingsState: el("history-settings-state"),
  monitoring: el("monitoring"),
  notificationsEnabled: el("notifications-enabled"),
  notifyIpChanged: el("notify-ip-changed"),
  notifyIpv4Unavailable: el("notify-ipv4-unavailable"),
  notifyIpv6Available: el("notify-ipv6-available"),
  notifyIspChanged: el("notify-isp-changed"),
  maxRecords: el("max-records"),
  maxAgeDays: el("max-age-days"),
  saveHistorySettings: el("save-history-settings"),
  historySettingsStatus: el("history-settings-status"),
  clearActivity: el("clear-activity"),
  clearCache: el("clear-cache"),
  clearHistory: el("clear-history"),
  clearBaseline: el("clear-baseline"),
  clearAll: el("clear-all"),
  dataStatus: el("data-status"),
  resetSettings: el("reset-settings"),
  live: el("live")
};

const sectionInputs = [...document.querySelectorAll("[data-section]")];
let preferences = createDefaultPreferences();
let historySettings = createDefaultHistorySettings();
let monitoringSupported = true;
let generalQueue = Promise.resolve();
let labelCounter = 0;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setStatus(text, state = "idle") {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function showStorageNotice(error) {
  if (!error) {
    els.storageNotice.hidden = true;
    els.storageNotice.textContent = "";
    return;
  }
  els.storageNotice.textContent = error.message ?? "Local storage is unavailable.";
  els.storageNotice.hidden = false;
}

function setPreferencesStatus(text, state = "idle") {
  els.preferencesStatus.textContent = text;
  els.preferencesStatus.dataset.state = state;
}

function setWatchdogStatus(text, state = "idle") {
  els.watchdogStatus.textContent = text;
  els.watchdogStatus.dataset.state = state;
}

function setLabelStatus(text, state = "idle") {
  els.labelStatus.textContent = text;
  els.labelStatus.dataset.state = state;
}

function setWebhookStatus(text, state = "idle") {
  els.webhookStatus.textContent = text;
  els.webhookStatus.dataset.state = state;
}

function renderWebhook() {
  const webhook = normalizeWebhookSettings(preferences.webhook);
  els.webhookEnabled.checked = WEBHOOK_SENDING_APPROVED && webhook.enabled;
  els.webhookUrl.value = webhook.url;
  els.webhookToken.value = webhook.token;
  els.webhookEnabled.disabled = !WEBHOOK_SENDING_APPROVED;
  els.webhookTest.disabled = !WEBHOOK_SENDING_APPROVED || !webhook.enabled || !webhook.url;

  if (!WEBHOOK_SENDING_APPROVED) {
    els.webhookState.textContent = "Approval required";
    els.webhookState.dataset.state = "warning";
    els.webhookNote.textContent =
      "Delivery is disabled until the data-collection permission change is approved. The endpoint URL and token stay in local settings; they are never included in history exports or logs. Requests use HTTPS only and are sent only after a confirmed IP change.";
    setWebhookStatus("Saving an endpoint does not enable delivery.", "warning");
    return;
  }

  if (webhook.enabled && webhook.url) {
    els.webhookState.textContent = "Enabled";
    els.webhookState.dataset.state = "ok";
    setWebhookStatus("Enabled. A POST is attempted after each confirmed IP change.", "ok");
  } else if (webhook.url) {
    els.webhookState.textContent = "Configured, off";
    els.webhookState.dataset.state = "idle";
    setWebhookStatus("Endpoint saved. Enable the webhook to send changes.", "idle");
  } else {
    els.webhookState.textContent = "Off";
    els.webhookState.dataset.state = "idle";
    setWebhookStatus("Enter an HTTPS endpoint to configure a webhook.", "idle");
  }
}

function makeLabelId() {
  labelCounter += 1;
  return `label-${Date.now().toString(36)}-${labelCounter}`;
}

function labelTypeLabel(type) {
  return type === "prefix" ? "Prefix" : "ASN";
}

function renderNetworkLabels() {
  els.networkLabelList.replaceChildren();
  const labels = preferences.networkLabels ?? [];

  if (labels.length === 0) {
    const item = document.createElement("li");
    item.className = "label-empty";
    item.textContent = "No network labels yet.";
    els.networkLabelList.append(item);
    return;
  }

  for (const label of labels) {
    const item = document.createElement("li");
    item.className = "label-item";

    const text = document.createElement("span");
    text.className = "label-copy";
    const name = document.createElement("strong");
    name.textContent = label.name;
    const detail = document.createElement("span");
    detail.className = "muted";
    detail.textContent = `${labelTypeLabel(label.type)} · ${label.value}`;
    text.append(name, detail);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button danger label-remove";
    remove.dataset.removeLabel = label.id;
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove label ${label.name}`);

    item.append(text, remove);
    els.networkLabelList.append(item);
  }
}

function setHistoryStatus(text, state = "idle") {
  els.historySettingsStatus.textContent = text;
  els.historySettingsStatus.dataset.state = state;
}

function setDataStatus(text, state = "idle") {
  els.dataStatus.textContent = text;
  els.dataStatus.dataset.state = state;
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

async function send(type, payload) {
  if (!api?.runtime?.sendMessage) throw new Error("Extension messaging is unavailable.");
  const response = await withTimeout(
    api.runtime.sendMessage(payload === undefined ? { type } : { type, payload }),
    REQUEST_TIMEOUT_MS,
    "The extension background did not respond in time."
  );
  if (!response || typeof response !== "object") {
    throw new Error("The extension returned an unexpected response.");
  }
  if (response.ok !== true) throw new Error(response.error?.message ?? "The extension request failed.");
  return { data: response.data ?? {}, meta: response.meta ?? {} };
}

function renderWatchdogStatus() {
  const watchdog = preferences.watchdog;
  if (!watchdog.enabled) {
    setWatchdogStatus(
      "Off. The toolbar badge still shows the country code when intelligence is available.",
      "idle"
    );
    return;
  }
  if (!watchdog.expectedCountry && !watchdog.expectedAsn) {
    setWatchdogStatus(
      "Enabled, but no expected country or ASN is set. Add at least one value.",
      "warning"
    );
    return;
  }

  const expected = [
    watchdog.expectedCountry ? `country ${watchdog.expectedCountry}` : null,
    watchdog.expectedAsn ? `ASN ${watchdog.expectedAsn}` : null
  ]
    .filter(Boolean)
    .join(" and ");
  setWatchdogStatus(
    `Enabled. Fresh results are checked for ${expected}. Warnings appear in the popup.`,
    "ok"
  );
}

function renderPreferences(next) {
  preferences = normalizePreferences(next);
  els.theme.value = preferences.theme;
  els.density.value = preferences.density;
  els.refreshInterval.value = String(preferences.refreshInterval);
  els.preferredIp.value = preferences.preferredIp;
  els.copyButtons.checked = preferences.copy.showButtons;
  els.copyFormat.value = preferences.copy.format;
  els.intelligenceProvider.value = preferences.intelligenceProvider;
  els.dnsProvider.value = preferences.dnsProvider;
  renderNetworkLabels();
  renderWebhook();
  els.watchdogEnabled.checked = preferences.watchdog.enabled;
  els.watchdogCountry.value = preferences.watchdog.expectedCountry;
  els.watchdogAsn.value = preferences.watchdog.expectedAsn;
  for (const input of sectionInputs) {
    input.checked = preferences.sections[input.dataset.section] !== false;
  }
  renderWatchdogStatus();
  applyStoredAppearance(preferences);
  setPreferencesStatus("General preferences save automatically.", "ok");
}

function formPreferences() {
  const sections = {};
  for (const key of DASHBOARD_SECTIONS) sections[key] = true;
  for (const input of sectionInputs) {
    sections[input.dataset.section] = input.checked;
  }
  return {
    theme: els.theme.value,
    density: els.density.value,
    refreshInterval: Number(els.refreshInterval.value),
    preferredIp: els.preferredIp.value,
    sections,
    copy: {
      showButtons: els.copyButtons.checked,
      format: els.copyFormat.value
    },
    intelligenceProvider: els.intelligenceProvider.value,
    dnsProvider: els.dnsProvider.value,
    networkLabels: preferences.networkLabels,
    webhook: {
      enabled: els.webhookEnabled.checked,
      url: els.webhookUrl.value,
      token: els.webhookToken.value
    },
    watchdog: {
      enabled: els.watchdogEnabled.checked,
      expectedCountry: els.watchdogCountry.value,
      expectedAsn: els.watchdogAsn.value
    }
  };
}

function addNetworkLabel() {
  const name = els.labelName.value.trim();
  const type = els.labelType.value;
  const value = els.labelValue.value.trim();

  if (name === "") {
    setLabelStatus("Enter a label name such as Home, Office or VPN.", "error");
    els.labelName.focus();
    return;
  }
  if (value === "") {
    setLabelStatus(type === "asn" ? "Enter an ASN such as AS64500." : "Enter a CIDR such as 203.0.113.0/24.", "error");
    els.labelValue.focus();
    return;
  }
  if (preferences.networkLabels.length >= MAX_NETWORK_LABELS) {
    setLabelStatus(`At most ${MAX_NETWORK_LABELS} network labels can be stored.`, "error");
    return;
  }

  const label = normalizeNetworkLabel({ id: makeLabelId(), name, type, value });
  if (!label) {
    setLabelStatus(
      type === "asn"
        ? "ASN must be a positive number, for example AS64500 or 64500."
        : "Enter a valid IPv4 or IPv6 CIDR, for example 203.0.113.0/24 or 2001:db8::/32.",
      "error"
    );
    els.labelValue.focus();
    return;
  }

  if (preferences.networkLabels.some((item) => item.type === label.type && item.value === label.value)) {
    setLabelStatus("A label already matches that ASN or prefix.", "warning");
    return;
  }

  preferences = normalizePreferences({
    ...preferences,
    networkLabels: [...preferences.networkLabels, label]
  });
  renderNetworkLabels();
  els.labelName.value = "";
  els.labelValue.value = "";
  els.labelName.focus();
  setLabelStatus(`Added ${label.name}.`, "ok");
  void queueGeneralSave();
}

function removeNetworkLabel(id) {
  const label = preferences.networkLabels.find((item) => item.id === id);
  if (!label) return;
  preferences = normalizePreferences({
    ...preferences,
    networkLabels: preferences.networkLabels.filter((item) => item.id !== id)
  });
  renderNetworkLabels();
  setLabelStatus(`Removed ${label.name}.`, "ok");
  void queueGeneralSave();
}

function queueGeneralSave() {
  const patch = formPreferences();
  generalQueue = generalQueue
    .then(async () => {
      const result = await writePreferences({
        area,
        patch,
        onError: (error) => showStorageNotice({ message: error.message })
      });
      if (result.error) {
        setStatus("Preferences not saved", "error");
        setPreferencesStatus(result.error.message, "error");
        showToast(result.error.message, { kind: "error" });
        return;
      }
      preferences = result.preferences;
      renderNetworkLabels();
      renderWebhook();
      renderWatchdogStatus();
      applyStoredAppearance(preferences);
      mirrorAppearance(preferences);
      setPreferencesStatus("Saved just now.", "ok");
      setStatus("Preferences saved", "ok");
      announce("General preferences saved.");
    })
    .catch((error) => {
      setStatus("Preferences not saved", "error");
      setPreferencesStatus(error instanceof Error ? error.message : "Preferences could not be saved.", "error");
    });
  return generalQueue;
}

async function requestDnsPermissionIfNeeded() {
  if (els.dnsProvider.value !== "google" || !api?.permissions?.request) {
    els.providerStatus.textContent = "Provider changes are stored locally. Only the selected services are contacted.";
    return true;
  }
  try {
    const granted = await api.permissions.request({ origins: DNS_ORIGINS });
    if (granted) {
      els.providerStatus.textContent = "Google Public DNS permission granted.";
      return true;
    }
  } catch {
    // Fall through to the explicit warning below.
  }
  els.dnsProvider.value = dnsProviderId(preferences.dnsProvider === "google" ? "cloudflare" : preferences.dnsProvider);
  els.providerStatus.textContent = "Google Public DNS permission was not granted; Cloudflare remains selected.";
  showToast("Google Public DNS permission was not granted.", { kind: "warning" });
  return false;
}

function renderHistorySettings() {
  const settings = historySettings ?? createDefaultHistorySettings();
  const notifications = settings.notifications ?? {};
  const retention = settings.retention ?? {};
  els.monitoring.value = settings.monitoring ?? "manual";
  els.monitoring.disabled = !monitoringSupported;
  els.notificationsEnabled.checked = notifications.enabled === true;
  els.notifyIpChanged.checked = notifications.ipChanged !== false;
  els.notifyIpv4Unavailable.checked = notifications.ipv4Unavailable !== false;
  els.notifyIpv6Available.checked = notifications.ipv6BecameAvailable !== false;
  els.notifyIspChanged.checked = notifications.ispChanged !== false;
  els.maxRecords.value = String(retention.maxRecords ?? 500);
  els.maxAgeDays.value = String(retention.maxAgeDays ?? 90);

  if (!monitoringSupported) {
    els.historySettingsState.textContent = "Unsupported";
    els.historySettingsState.dataset.state = "warning";
    setHistoryStatus("The alarms API is unavailable; automatic monitoring cannot be scheduled.", "warning");
  } else if (settings.monitoring && settings.monitoring !== "manual") {
    els.historySettingsState.textContent = "Enabled";
    els.historySettingsState.dataset.state = "ok";
    setHistoryStatus(`Automatic monitoring is enabled every ${settings.monitoring} minutes.`, "ok");
  } else {
    els.historySettingsState.textContent = "Manual";
    els.historySettingsState.dataset.state = "idle";
    setHistoryStatus("Manual only. No automatic checks are scheduled.", "idle");
  }
}

async function loadPreferences() {
  const state = await readPreferencesState({ area });
  if (state.error) showStorageNotice(state.error);
  renderPreferences(state.preferences);
}

async function loadHistorySettings() {
  try {
    const { data } = await send("history:settings:get");
    historySettings = data.settings ?? createDefaultHistorySettings();
    monitoringSupported = data.monitoringSupported !== false;
    if (data.error) showStorageNotice(data.error);
    renderHistorySettings();
  } catch (error) {
    setHistoryStatus(error instanceof Error ? error.message : "History settings could not be loaded.", "error");
    els.historySettingsState.textContent = "Unavailable";
    els.historySettingsState.dataset.state = "error";
  }
}

function formHistorySettings() {
  return {
    monitoring: els.monitoring.value,
    notifications: {
      enabled: els.notificationsEnabled.checked,
      ipChanged: els.notifyIpChanged.checked,
      ipv4Unavailable: els.notifyIpv4Unavailable.checked,
      ipv6BecameAvailable: els.notifyIpv6Available.checked,
      ispChanged: els.notifyIspChanged.checked
    },
    retention: {
      maxRecords: Number(els.maxRecords.value),
      maxAgeDays: Number(els.maxAgeDays.value)
    }
  };
}

async function ensureNotificationPermission() {
  if (!els.notificationsEnabled.checked || !api?.permissions?.request) return true;
  try {
    return Boolean(await api.permissions.request({ permissions: ["notifications"] }));
  } catch {
    return false;
  }
}

async function saveHistorySettings() {
  els.saveHistorySettings.disabled = true;
  setStatus("Saving monitoring settings…", "loading");
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) {
      els.notificationsEnabled.checked = false;
      setHistoryStatus("Notification permission was not granted; notifications remain disabled.", "warning");
    }
    const { data } = await send("history:settings:set", { settings: formHistorySettings() });
    historySettings = data.settings ?? historySettings;
    monitoringSupported = data.monitoring?.supported ?? monitoringSupported;
    renderHistorySettings();
    if (data.monitoring?.error) {
      setStatus("Monitoring saved with a warning", "warning");
      setHistoryStatus(data.monitoring.error.message, "warning");
      showToast(data.monitoring.error.message, { kind: "warning" });
    } else {
      setStatus("Monitoring settings saved", "ok");
      showToast("Monitoring and notification settings saved", { kind: "success" });
      announce("Monitoring settings saved.");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Monitoring settings could not be saved.";
    setStatus("Error", "error");
    setHistoryStatus(message, "error");
    showToast(message, { kind: "error" });
  } finally {
    els.saveHistorySettings.disabled = false;
  }
}

async function clearDashboardSummaries() {
  const confirmed = await showConfirm({
    title: "Clear dashboard summaries?",
    message:
      "This removes the saved last-run diagnostics and privacy summaries shown on the overview. Full reports are not stored by the extension.",
    confirmLabel: "Clear summaries"
  });
  if (!confirmed) return;
  const cleared = await clearActivitySummaries({ area });
  if (cleared) {
    setDataStatus("Dashboard summaries cleared.", "ok");
    setStatus("Summaries cleared", "ok");
    showToast("Dashboard summaries cleared", { kind: "success" });
  } else {
    setDataStatus("Dashboard summaries could not be cleared.", "error");
    showToast("Dashboard summaries could not be cleared", { kind: "error" });
  }
}

async function removeKeys(keys) {
  if (!area) return false;
  try {
    if (typeof area.remove === "function") await area.remove(keys);
    else await area.set(Object.fromEntries(keys.map((key) => [key, null])));
    return true;
  } catch {
    return false;
  }
}

async function clearLookupCache() {
  const confirmed = await showConfirm({
    title: "Clear lookup cache?",
    message:
      "This removes cached addresses, intelligence results and provider cooldowns. The next lookup will contact the network services again.",
    confirmLabel: "Clear cache"
  });
  if (!confirmed) return;
  const cleared = await removeKeys([CACHE_KEY, LEGACY_CACHE_KEY, INTELLIGENCE_KEY, COOLDOWNS_KEY]);
  if (cleared) {
    setDataStatus("Lookup cache cleared.", "ok");
    setStatus("Cache cleared", "ok");
    showToast("Lookup cache cleared", { kind: "success" });
  } else {
    setDataStatus("Lookup cache could not be cleared.", "error");
    showToast("Lookup cache could not be cleared", { kind: "error" });
  }
}

async function clearHistory() {
  const confirmed = await showConfirm({
    title: "Clear all IP history?",
    message: "This removes every locally stored history record. This action cannot be undone.",
    confirmLabel: "Clear history",
    danger: true
  });
  if (!confirmed) return;
  try {
    await send("history:clear");
    setDataStatus("IP history cleared.", "ok");
    setStatus("History cleared", "ok");
    showToast("IP history cleared", { kind: "success" });
    announce("IP history cleared.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "IP history could not be cleared.";
    setDataStatus(message, "error");
    showToast(message, { kind: "error" });
  }
}

async function clearBaselineAction() {
  const confirmed = await showConfirm({
    title: "Clear privacy baseline?",
    message: "The saved snapshot used to point out later address changes will be removed.",
    confirmLabel: "Clear baseline"
  });
  if (!confirmed) return;
  const cleared = await clearBaseline({ area });
  if (cleared) {
    setDataStatus("Privacy baseline cleared.", "ok");
    setStatus("Baseline cleared", "ok");
    showToast("Privacy baseline cleared", { kind: "success" });
  } else {
    setDataStatus("Privacy baseline could not be cleared.", "error");
    showToast("Privacy baseline could not be cleared", { kind: "error" });
  }
}

async function clearAllData() {
  const confirmed = await showConfirm({
    title: "Clear all local extension data?",
    message:
      "This removes history, network labels, the webhook URL and token, cached addresses, intelligence, dashboard summaries, the privacy baseline, the watchdog notification state and all settings. It cannot be undone.",
    confirmLabel: "Clear all data",
    danger: true
  });
  if (!confirmed) return;
  try {
    await send("history:clear");
    await send("history:settings:set", { settings: createDefaultHistorySettings() });
  } catch {
    // Continue clearing the remaining local keys.
  }
  const cleared = await removeKeys([
    CACHE_KEY,
    LEGACY_CACHE_KEY,
    INTELLIGENCE_KEY,
    COOLDOWNS_KEY,
    PRIVACY_BASELINE_KEY,
    HISTORY_KEY,
    HISTORY_SETTINGS_KEY,
    WATCHDOG_STATE_KEY,
    "lastDiagnosticsSummary",
    "lastPrivacySummary",
    "settings"
  ]);
  if (!cleared) {
    setDataStatus("Some local data could not be cleared.", "error");
    showToast("Some local data could not be cleared", { kind: "error" });
    return;
  }
  const reset = await resetStoredPreferences({ area });
  preferences = reset.preferences;
  renderPreferences(preferences);
  historySettings = createDefaultHistorySettings();
  monitoringSupported = true;
  renderHistorySettings();
  setDataStatus("All local extension data was cleared and settings were reset.", "ok");
  setStatus("All local data cleared", "ok");
  showToast("All local extension data cleared", { kind: "success" });
  announce("All local extension data cleared.");
}

async function resetAllSettings() {
  const confirmed = await showConfirm({
    title: "Reset all settings?",
    message:
      "Theme, display, copy, provider, network labels, webhook configuration, watchdog, monitoring, notification and retention settings return to defaults. IP history and the privacy baseline are preserved.",
    confirmLabel: "Reset settings",
    danger: true
  });
  if (!confirmed) return;
  const reset = await resetStoredPreferences({ area });
  if (reset.error) {
    showStorageNotice(reset.error);
    showToast(reset.error.message, { kind: "error" });
    return;
  }
  preferences = reset.preferences;
  renderPreferences(preferences);
  applyPreferencesToDocument(preferences);
  mirrorAppearance(preferences);
  await removeKeys([WATCHDOG_STATE_KEY]);
  try {
    const { data } = await send("history:settings:set", { settings: createDefaultHistorySettings() });
    historySettings = data.settings ?? createDefaultHistorySettings();
    renderHistorySettings();
  } catch {
    setHistoryStatus("General settings were reset, but monitoring settings could not be reset.", "warning");
  }
  setStatus("Settings reset", "ok");
  setPreferencesStatus("Defaults restored.", "ok");
  showToast("Settings reset to defaults", { kind: "success" });
  announce("All settings reset to defaults.");
}

async function requestWatchdogPermissionIfNeeded() {
  if (!els.watchdogEnabled.checked || !api?.permissions?.request) return true;
  try {
    return Boolean(await api.permissions.request({ permissions: ["notifications"] }));
  } catch {
    return false;
  }
}

function commitWatchdogCountry() {
  const raw = els.watchdogCountry.value.trim();
  const normalized = normalizeCountryCode(raw);
  if (raw !== "" && normalized === null) {
    els.watchdogCountry.value = preferences.watchdog.expectedCountry;
    setWatchdogStatus("Country code must contain exactly two letters, for example US.", "error");
    return;
  }
  els.watchdogCountry.value = normalized ?? "";
  void queueGeneralSave();
}

function commitWatchdogAsn() {
  const raw = els.watchdogAsn.value.trim();
  const normalized = normalizeAsn(raw);
  if (raw !== "" && normalized === null) {
    els.watchdogAsn.value = preferences.watchdog.expectedAsn;
    setWatchdogStatus("ASN must be a positive number, for example AS12345 or 12345.", "error");
    return;
  }
  els.watchdogAsn.value = normalized ?? "";
  void queueGeneralSave();
}

function commitWebhookUrl() {
  const raw = els.webhookUrl.value.trim();
  if (raw === "") {
    els.webhookUrl.value = "";
    void queueGeneralSave();
    setWebhookStatus("No endpoint configured.", "idle");
    return;
  }
  const normalized = normalizeWebhookUrl(raw);
  if (!normalized) {
    els.webhookUrl.value = preferences.webhook.url;
    setWebhookStatus("The webhook endpoint must be a plain HTTPS URL without embedded credentials.", "error");
    return;
  }
  if (
    WEBHOOK_SENDING_APPROVED &&
    els.webhookEnabled.checked &&
    normalized !== preferences.webhook.url
  ) {
    els.webhookEnabled.checked = false;
    setWebhookStatus(
      "Endpoint changed. Enable the webhook again to request the new host permission.",
      "warning"
    );
  } else {
    setWebhookStatus("Endpoint saved locally. Delivery remains disabled until approval.", "warning");
  }
  els.webhookUrl.value = normalized;
  void queueGeneralSave();
}

function commitWebhookToken() {
  els.webhookToken.value = els.webhookToken.value.trim();
  void queueGeneralSave();
  setWebhookStatus("Token saved locally. It is never included in exports or logs.", "ok");
}

async function toggleWebhook() {
  if (!WEBHOOK_SENDING_APPROVED) {
    els.webhookEnabled.checked = false;
    setWebhookStatus("Webhook delivery is disabled until the data-collection permission change is approved.", "warning");
    return;
  }

  const url = normalizeWebhookUrl(els.webhookUrl.value);
  if (els.webhookEnabled.checked) {
    if (!url) {
      els.webhookEnabled.checked = false;
      setWebhookStatus("Enter a valid HTTPS endpoint before enabling the webhook.", "error");
      return;
    }
    const origin = webhookOriginPattern(url);
    if (!origin) {
      els.webhookEnabled.checked = false;
      setWebhookStatus("The webhook endpoint host could not be used for a permission request.", "error");
      return;
    }
    if (api?.permissions?.request) {
      try {
        const granted = Boolean(await api.permissions.request({ origins: [origin] }));
        if (!granted) {
          els.webhookEnabled.checked = false;
          setWebhookStatus("Permission for that webhook host was not granted; delivery remains off.", "warning");
          await queueGeneralSave();
          return;
        }
      } catch {
        els.webhookEnabled.checked = false;
        setWebhookStatus("The webhook host permission could not be requested; delivery remains off.", "error");
        await queueGeneralSave();
        return;
      }
    }
  }

  await queueGeneralSave();
  renderWebhook();
}

function previewWebhookPayload() {
  const preview = buildWebhookPreview(Date.now());
  els.webhookPreview.textContent = JSON.stringify(preview, null, 2);
  els.webhookPreview.hidden = false;
  setWebhookStatus("Preview only. No request was sent and the endpoint/token are not in the payload.", "ok");
}

async function testWebhook() {
  if (!WEBHOOK_SENDING_APPROVED) {
    setWebhookStatus("Webhook delivery is disabled until the data-collection permission change is approved.", "warning");
    return;
  }
  els.webhookTest.disabled = true;
  setWebhookStatus("Sending test webhook…", "loading");
  try {
    const { data } = await send("webhook:test");
    if (data.sent) {
      setWebhookStatus(`Test delivered (HTTP ${data.status ?? "ok"}, ${data.attempts} attempt${data.attempts === 1 ? "" : "s"}).`, "ok");
    } else {
      setWebhookStatus(`Test was not delivered (${data.reason ?? "failed"}).`, "warning");
    }
  } catch (error) {
    setWebhookStatus(
      error instanceof Error ? error.message : "The test webhook could not be delivered.",
      "error"
    );
  } finally {
    const webhook = normalizeWebhookSettings(preferences.webhook);
    els.webhookTest.disabled =
      !WEBHOOK_SENDING_APPROVED || !webhook.enabled || !webhook.url;
  }
}

els.addLabel.addEventListener("click", addNetworkLabel);
els.labelType.addEventListener("change", () => {
  const prefix = els.labelType.value === "prefix";
  els.labelValue.placeholder = prefix ? "203.0.113.0/24" : "AS64500";
  els.labelValue.focus();
});
els.networkLabelList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-label]");
  if (!button) return;
  removeNetworkLabel(button.dataset.removeLabel);
});

els.watchdogEnabled.addEventListener("change", async () => {
  const granted = await requestWatchdogPermissionIfNeeded();
  await queueGeneralSave();
  if (!granted) {
    setWatchdogStatus(
      "Enabled. Notification permission was not granted, so mismatches are shown in the popup only.",
      "warning"
    );
  }
});

els.watchdogCountry.addEventListener("change", commitWatchdogCountry);
els.watchdogAsn.addEventListener("change", commitWatchdogAsn);

els.webhookEnabled.addEventListener("change", () => void toggleWebhook());
els.webhookUrl.addEventListener("change", commitWebhookUrl);
els.webhookToken.addEventListener("change", commitWebhookToken);
els.webhookPreviewButton.addEventListener("click", previewWebhookPayload);
els.webhookTest.addEventListener("click", () => void testWebhook());

for (const input of [els.theme, els.density, els.refreshInterval, els.preferredIp, els.copyButtons, els.copyFormat, ...sectionInputs]) {
  input.addEventListener("change", () => {
    if (input === els.theme || input === els.density) {
      const next = normalizePreferences({ ...preferences, ...formPreferences() });
      applyPreferencesToDocument(next);
    }
    void queueGeneralSave();
  });
}

els.dnsProvider.addEventListener("change", async () => {
  const granted = await requestDnsPermissionIfNeeded();
  if (!granted) {
    setStatus("Cloudflare DNS retained", "warning");
  }
  void queueGeneralSave();
});

els.intelligenceProvider.addEventListener("change", async () => {
  await queueGeneralSave();
  await removeKeys([INTELLIGENCE_KEY]);
  els.providerStatus.textContent = "Provider selection saved. Cached intelligence was cleared.";
});

els.saveHistorySettings.addEventListener("click", () => void saveHistorySettings());
els.clearActivity.addEventListener("click", () => void clearDashboardSummaries());
els.clearCache.addEventListener("click", () => void clearLookupCache());
els.clearHistory.addEventListener("click", () => void clearHistory());
els.clearBaseline.addEventListener("click", () => void clearBaselineAction());
els.clearAll.addEventListener("click", () => void clearAllData());
els.resetSettings.addEventListener("click", () => void resetAllSettings());

async function init() {
  try {
    await loadPreferences();
    await loadHistorySettings();
    setStatus("Ready", "ok");
    announce("Settings loaded.");
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({ message: error instanceof Error ? error.message : "Settings could not be loaded." });
  }
}

void init();

"use strict";

import {
  formatCoordinates,
  getIntelligence,
  intelligenceNoticeFor,
  isRenderableResult,
  noticeFor,
  statusLabel,
  statusState
} from "../popup/format.js";
import {
  preferredFamilies,
  primaryAddress
} from "../modules/settings/preferences.js";
import {
  applyStoredAppearance,
  readPreferencesState,
  subscribePreferences
} from "../modules/settings/store.js";
import { readDiagnosticsSummary, readPrivacySummary } from "../modules/settings/activity.js";
import { applyCopyButtonPreference, copyWithPreferences } from "../modules/ui/copy.js";
import { formatBytes } from "../modules/diagnostics/format.js";
import { showToast } from "../ui/toast.js";

const api = globalThis.browser ?? globalThis.chrome;
export const REQUEST_TIMEOUT_MS = 25_000;

export function area() {
  return api?.storage?.local ?? null;
}

export async function loadPreferences() {
  const state = await readPreferencesState({ area: area() });
  applyStoredAppearance(state.preferences);
  applyCopyButtonPreference(state.preferences);
  return state.preferences;
}

export function watchPreferences(callback) {
  return subscribePreferences((next) => {
    applyStoredAppearance(next);
    applyCopyButtonPreference(next);
    callback(next);
  });
}

export async function loadActivity() {
  const [diagnostics, privacy] = await Promise.all([
    readDiagnosticsSummary({ area: area() }),
    readPrivacySummary({ area: area() })
  ]);
  return { diagnostics, privacy };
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

export async function requestAddresses(force = false) {
  if (!api?.runtime?.sendMessage) {
    throw new Error("Extension messaging is unavailable.");
  }
  const response = await withTimeout(
    api.runtime.sendMessage({ type: "ip:get", payload: { force } }),
    REQUEST_TIMEOUT_MS,
    "The extension background did not respond in time."
  );
  if (response?.ok === true && isRenderableResult(response.data)) {
    return { data: response.data, meta: response.meta && typeof response.meta === "object" ? response.meta : {} };
  }
  if (response?.ok === false) {
    throw new Error(response.error?.message ?? "The address lookup failed.");
  }
  throw new Error("The extension returned an unexpected response.");
}

export function setStatus(element, text, state) {
  if (!element) return;
  element.textContent = text;
  element.dataset.state = state;
}

export function setNotice(element, notice) {
  if (!element) return;
  if (!notice) {
    element.hidden = true;
    element.textContent = "";
    delete element.dataset.kind;
    return;
  }
  element.textContent = notice.text;
  element.dataset.kind = notice.kind === "stale" ? "warning" : notice.kind;
  element.hidden = false;
}

export function applySectionVisibility(preferences, root = document) {
  for (const card of root.querySelectorAll("[data-card]")) {
    card.hidden = preferences?.sections?.[card.dataset.card] === false;
  }
}

export function applyPreferredOrder(container, preference) {
  if (!container) return;
  const order = preferredFamilies(preference);
  for (const family of order) {
    const row = container.querySelector(`[data-address="${family}"]`);
    if (row) container.append(row);
  }
}

export function addressSummary(result, preference) {
  const primary = primaryAddress(result, preference);
  return {
    ...primary,
    label:
      primary.family === "ipv4"
        ? "IPv4"
        : primary.family === "ipv6"
          ? "IPv6"
          : "Not available"
  };
}

export function intelligenceView(result) {
  const intelligence = getIntelligence(result);
  return {
    intelligence,
    data: intelligence.data,
    coordinates: formatCoordinates(intelligence.data),
    source: intelligence.provider?.name ?? "Not available",
    fetchedAt: intelligence.fetchedAt,
    status: intelligenceStatus(intelligence),
    notice: intelligenceNoticeFor(result)
  };
}

function intelligenceStatus(intelligence) {
  if (!intelligence || intelligence.status === "unavailable") return "Not available";
  if (intelligence.stale) return "Last known";
  if (intelligence.status === "error") return "Unavailable";
  return intelligence.cached ? "Cached" : "Fresh";
}

export function resultStatus(result) {
  return { label: statusLabel(result), state: statusState(result), notice: noticeFor(result) };
}

export function formatTimestamp(timestamp, empty = "Not run") {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) return empty;
  return new Date(timestamp).toLocaleString();
}

export function formatDurationMs(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)} ms` : "—";
}

export function setText(element, value, fallback = "—") {
  if (!element) return;
  element.textContent =
    value === null || value === undefined || value === "" ? fallback : String(value);
}

export async function copyButtonValue(button, value, label, preferences) {
  const result = await copyWithPreferences(value, { label, preferences });
  if (!result.ok && result.reason === "empty") {
    showToast(`No ${label.toLowerCase()} is available to copy.`, { kind: "warning" });
    return false;
  }
  if (result.ok) {
    showToast(`${label} copied`, { kind: "success" });
    if (button) {
      const original = button.dataset.originalLabel ?? button.textContent;
      button.dataset.originalLabel = original;
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = original;
      }, 1_500);
    }
    return true;
  }
  showToast(`Could not copy the ${label.toLowerCase()}.`, { kind: "error" });
  return false;
}

function readableStatus(value, fallback = "Not tested") {
  if (typeof value !== "string" || value.trim() === "") return fallback;
  return value.replaceAll("_", " ");
}

export function describeDiagnostics(summary) {
  if (!summary || summary.status === "not_run") {
    return {
      status: "Not run",
      state: "idle",
      internet: "—",
      errors: "—",
      usage: "—",
      updated: "No diagnostics summary saved."
    };
  }
  return {
    status: readableStatus(summary.status, "Unknown"),
    state: summary.status === "ok" ? "ok" : summary.status === "error" ? "error" : "warning",
    internet: readableStatus(summary.connectivity?.internet, "unknown"),
    errors: String(summary.errorCount ?? 0),
    usage: formatBytes(summary.dataUsage?.total ?? 0),
    updated: formatTimestamp(summary.completedAt, "Not run")
  };
}

export function describePrivacy(summary) {
  if (!summary || summary.status === "not_run") {
    return {
      status: "Not run",
      state: "idle",
      checks: {
        webrtc: "—",
        dns: "—",
        exposure: "—",
        indicators: "—"
      },
      updated: "No privacy summary saved."
    };
  }
  const checks = summary.checks ?? {};
  const exposure = checks.ipv4 === "not_tested" && checks.ipv6 === "not_tested"
    ? "Not tested"
    : `${readableStatus(checks.ipv4, "unknown")} / ${readableStatus(checks.ipv6, "unknown")}`;
  return {
    status: readableStatus(summary.status, "Unknown"),
    state: summary.status === "ok" ? "ok" : summary.status === "error" ? "error" : "warning",
    checks: {
      webrtc: readableStatus(checks.webrtc),
      dns: readableStatus(checks.dns),
      exposure,
      indicators: readableStatus(checks.indicators)
    },
    updated: formatTimestamp(summary.completedAt, "Not run")
  };
}

export function watchActivity(callback) {
  if (!api?.storage?.onChanged?.addListener) return () => {};
  const listener = (changes, areaName) => {
    if (areaName !== "local") return;
    if (!changes?.lastDiagnosticsSummary && !changes?.lastPrivacySummary) return;
    void loadActivity().then(callback);
  };
  api.storage.onChanged.addListener(listener);
  return () => api.storage.onChanged.removeListener(listener);
}

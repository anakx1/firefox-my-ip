"use strict";

import {
  addressSummary,
  applyPreferredOrder,
  applySectionVisibility,
  copyButtonValue,
  describeDiagnostics,
  describePrivacy,
  formatDurationMs,
  formatTimestamp,
  intelligenceView,
  loadActivity,
  loadPreferences,
  requestAddresses,
  resultStatus,
  setNotice,
  setStatus,
  setText,
  watchActivity,
  watchPreferences
} from "./shared.js";
import { refreshIntervalMs } from "../modules/settings/preferences.js";
import { relativeTime } from "../popup/format.js";
import { showToast } from "../ui/toast.js";

const els = {
  status: document.getElementById("status"),
  refresh: document.getElementById("refresh"),
  refreshed: document.getElementById("refreshed"),
  notice: document.getElementById("notice"),
  addressCache: document.getElementById("address-cache"),
  primaryAddress: document.getElementById("primary-address"),
  primaryFamily: document.getElementById("primary-family"),
  addressStack: document.getElementById("address-stack"),
  ipv4: document.getElementById("ipv4"),
  ipv6: document.getElementById("ipv6"),
  copyIpv4: document.getElementById("copy-ipv4"),
  copyIpv6: document.getElementById("copy-ipv6"),
  updatedTime: document.getElementById("updated-time"),
  isp: document.getElementById("isp"),
  organization: document.getElementById("organization"),
  source: document.getElementById("source"),
  copyIsp: document.getElementById("copy-isp"),
  country: document.getElementById("country"),
  region: document.getElementById("region"),
  city: document.getElementById("city"),
  timezone: document.getElementById("timezone"),
  coordinates: document.getElementById("coordinates"),
  asn: document.getElementById("asn"),
  asnOrganization: document.getElementById("asn-organization"),
  copyAsn: document.getElementById("copy-asn"),
  ipv4Status: document.getElementById("ipv4-status"),
  ipv6Status: document.getElementById("ipv6-status"),
  resultSource: document.getElementById("result-source"),
  latencyStatus: document.getElementById("latency-status"),
  latencyAverage: document.getElementById("latency-average"),
  latencyMedian: document.getElementById("latency-median"),
  latencySuccessful: document.getElementById("latency-successful"),
  latencyUpdated: document.getElementById("latency-updated"),
  diagnosticsStatus: document.getElementById("diagnostics-status"),
  diagnosticsConnectivity: document.getElementById("diagnostics-connectivity"),
  diagnosticsErrors: document.getElementById("diagnostics-errors"),
  diagnosticsUsage: document.getElementById("diagnostics-usage"),
  diagnosticsUpdated: document.getElementById("diagnostics-updated"),
  privacyStatus: document.getElementById("privacy-status"),
  privacyWebrtc: document.getElementById("privacy-webrtc"),
  privacyDns: document.getElementById("privacy-dns"),
  privacyExposure: document.getElementById("privacy-exposure"),
  privacyIndicators: document.getElementById("privacy-indicators"),
  privacyUpdated: document.getElementById("privacy-updated"),
  live: document.getElementById("live")
};

let preferences = null;
let currentResult = null;
let loading = false;
let refreshTimer = null;
let clockTimer = null;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function stateForStatus(result) {
  if (!result) return "loading";
  if (result.stale) return "stale";
  if (result.status === "error") return "error";
  if (result.status === "partial") return "warning";
  return "ok";
}

function renderAddresses(result, meta) {
  const summary = addressSummary(result, preferences?.preferredIp);
  setText(els.ipv4, result?.ipv4, "Not available");
  setText(els.ipv6, result?.ipv6, "Not available");
  els.copyIpv4.disabled = !result?.ipv4;
  els.copyIpv6.disabled = !result?.ipv6;
  els.primaryAddress.textContent = summary.address ?? "Not available";
  els.primaryFamily.textContent =
    summary.family === null ? "Not available" : `${summary.label} · preferred display`;
  els.addressCache.textContent = result
    ? result.stale
      ? "Last known"
      : meta?.cached === true
        ? "Cached"
        : "Live"
    : "—";
  els.addressCache.dataset.state = result ? (result.stale ? "warning" : "ok") : "idle";
  els.updatedTime.textContent = result ? updateRelativeLabel(result.completedAt) : "Not checked yet";
  els.resultSource.textContent = !result
    ? "—"
    : result.stale
      ? "Last known result"
      : meta?.cached === true
        ? "Address cache"
        : "Live request";
  els.ipv4Status.textContent = result?.ipv4 ? "Available" : result ? "Unavailable" : "Not checked";
  els.ipv6Status.textContent = result?.ipv6 ? "Available" : result ? "Unavailable" : "Not checked";
  els.ipv4Status.dataset.state = result?.ipv4 ? "ok" : "warning";
  els.ipv6Status.dataset.state = result?.ipv6 ? "ok" : "warning";
}

function updateRelativeLabel(timestamp) {
  const text = relativeTime(timestamp);
  return text || "Not checked yet";
}

function renderIntelligence(result) {
  const view = intelligenceView(result);
  const data = view.data;
  setText(els.isp, data.isp, "Not available");
  setText(els.organization, data.organization, "Organization not available");
  setText(els.source, view.source, "No intelligence source yet");
  els.copyIsp.disabled = !data.isp;
  setText(els.country, data.country, "Not available");
  setText(els.region, data.region, "Not available");
  setText(els.city, data.city, "Not available");
  setText(els.timezone, data.timezone, "Not available");
  setText(els.coordinates, data.latitude !== null && data.longitude !== null ? view.coordinates : "Not available", "Not available");
  setText(els.asn, data.asn, "Not available");
  setText(els.asnOrganization, data.asnOrganization, "Not available");
  els.copyAsn.disabled = !data.asn;
}

function renderResult(result, meta) {
  currentResult = result;
  const status = resultStatus(result);
  setStatus(els.status, status.label, stateForStatus(result));
  setNotice(els.notice, status.notice);
  renderAddresses(result, meta);
  renderIntelligence(result);
  els.refreshed.textContent = `Last address request: ${formatTimestamp(result.completedAt)}`;
  applyPreferredOrder(els.addressStack, preferences?.preferredIp);
}

function renderActivity({ diagnostics, privacy }) {
  const d = describeDiagnostics(diagnostics);
  setStatus(els.diagnosticsStatus, d.status, d.state);
  setText(els.diagnosticsConnectivity, d.internet, "—");
  setText(els.diagnosticsErrors, d.errors, "—");
  setText(els.diagnosticsUsage, d.usage, "—");
  els.diagnosticsUpdated.textContent = d.updated;

  const latencyState = !diagnostics || diagnostics.latency?.status === "not_run"
    ? "idle"
    : diagnostics.latency?.status === "ok"
      ? "ok"
      : diagnostics.latency?.status === "failed"
        ? "error"
        : "warning";
  setStatus(els.latencyStatus, diagnostics?.latency?.status?.replaceAll("_", " ") ?? "Not run", latencyState);
  setText(els.latencyAverage, formatDurationMs(diagnostics?.latency?.average));
  setText(els.latencyMedian, formatDurationMs(diagnostics?.latency?.median));
  const successful = diagnostics?.latency?.successful;
  const failed = diagnostics?.latency?.failed;
  setText(
    els.latencySuccessful,
    successful === null || successful === undefined
      ? "—"
      : `${successful} ok${failed ? ` / ${failed} failed` : ""}`
  );
  els.latencyUpdated.textContent = d.updated;

  const p = describePrivacy(privacy);
  setStatus(els.privacyStatus, p.status, p.state);
  setText(els.privacyWebrtc, p.checks.webrtc, "Not tested");
  setText(els.privacyDns, p.checks.dns, "Not tested");
  setText(els.privacyExposure, p.checks.exposure, "Not tested");
  setText(els.privacyIndicators, p.checks.indicators, "Not tested");
  els.privacyUpdated.textContent = p.updated;
}

async function load(force = false) {
  if (loading) return;
  loading = true;
  els.refresh.disabled = true;
  setStatus(els.status, force ? "Refreshing…" : "Checking…", "loading");

  try {
    const { data, meta } = await requestAddresses(force);
    renderResult(data, meta);
    announce("Network overview updated.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "The address lookup failed.";
    if (currentResult) {
      setStatus(els.status, "Last known", "stale");
      setNotice(els.notice, {
        kind: "warning",
        text: `${message} Showing the last known result.`
      });
    } else {
      setStatus(els.status, "Unavailable", "error");
      setNotice(els.notice, { kind: "error", text: message });
    }
    showToast(message, { kind: "error" });
    announce(`Address lookup failed. ${message}`);
  } finally {
    loading = false;
    els.refresh.disabled = false;
  }
}

function restartRefreshTimer() {
  if (refreshTimer !== null) clearInterval(refreshTimer);
  refreshTimer = null;
  const intervalMs = refreshIntervalMs(preferences);
  if (intervalMs > 0) {
    refreshTimer = setInterval(() => void load(false), intervalMs);
  }
}

function applyPreferences(next) {
  preferences = next;
  applySectionVisibility(next);
  applyPreferredOrder(els.addressStack, next.preferredIp);
  if (currentResult) renderAddresses(currentResult, {});
  restartRefreshTimer();
}

async function refreshActivity() {
  renderActivity(await loadActivity());
}

els.refresh.addEventListener("click", () => {
  void load(true);
});

els.copyIpv4.addEventListener("click", () => {
  void copyButtonValue(els.copyIpv4, currentResult?.ipv4, "IPv4 address", preferences);
});
els.copyIpv6.addEventListener("click", () => {
  void copyButtonValue(els.copyIpv6, currentResult?.ipv6, "IPv6 address", preferences);
});
els.copyIsp.addEventListener("click", () => {
  const intelligence = intelligenceView(currentResult);
  void copyButtonValue(els.copyIsp, intelligence.data.isp, "ISP", preferences);
});
els.copyAsn.addEventListener("click", () => {
  const intelligence = intelligenceView(currentResult);
  void copyButtonValue(els.copyAsn, intelligence.data.asn, "ASN", preferences);
});

clockTimer = setInterval(() => {
  if (currentResult) {
    els.updatedTime.textContent = updateRelativeLabel(currentResult.completedAt);
  }
}, 10_000);

globalThis.addEventListener("pagehide", () => {
  if (refreshTimer !== null) clearInterval(refreshTimer);
  if (clockTimer !== null) clearInterval(clockTimer);
});

async function init() {
  preferences = await loadPreferences();
  applySectionVisibility(preferences);
  applyPreferredOrder(els.addressStack, preferences.preferredIp);
  restartRefreshTimer();
  watchPreferences(applyPreferences);
  watchActivity(renderActivity);
  await refreshActivity();
  await load(false);
}

void init();

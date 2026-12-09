"use strict";

import {
  addressSummary,
  applySectionVisibility,
  copyButtonValue,
  intelligenceView,
  loadPreferences,
  requestAddresses,
  resultStatus,
  setNotice,
  setStatus,
  setText,
  watchPreferences
} from "./shared.js";
import { relativeTime, statusState } from "../popup/format.js";
import { refreshIntervalMs } from "../modules/settings/preferences.js";
import { showToast } from "../ui/toast.js";

const els = {
  status: document.getElementById("status"),
  refresh: document.getElementById("refresh"),
  updated: document.getElementById("updated"),
  notice: document.getElementById("notice"),
  intelNotice: document.getElementById("intel-notice"),
  addressCache: document.getElementById("address-cache"),
  primary: document.getElementById("identity-primary"),
  primaryFamily: document.getElementById("identity-primary-family"),
  ipv4: document.getElementById("identity-ipv4"),
  ipv6: document.getElementById("identity-ipv6"),
  copyIpv4: document.getElementById("copy-ipv4"),
  copyIpv6: document.getElementById("copy-ipv6"),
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
  copyIsp: document.getElementById("copy-isp"),
  copyAsn: document.getElementById("copy-asn"),
  intelAddress: document.getElementById("intel-address"),
  source: document.getElementById("source"),
  intelUpdated: document.getElementById("intel-updated"),
  intelStatus: document.getElementById("intel-status"),
  ipv4Status: document.getElementById("ipv4-status"),
  ipv6Status: document.getElementById("ipv6-status"),
  resultSource: document.getElementById("result-source"),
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

function render(result, meta) {
  currentResult = result;
  const status = resultStatus(result);
  setStatus(els.status, status.label, statusState(result));
  setNotice(els.notice, status.notice);

  const summary = addressSummary(result, preferences?.preferredIp);
  setText(els.primary, summary.address, "Not available");
  els.primaryFamily.textContent =
    summary.family === null ? "No preferred address" : `${summary.label} preferred display`;
  setText(els.ipv4, result.ipv4, "Not available");
  setText(els.ipv6, result.ipv6, "Not available");
  els.copyIpv4.disabled = !result.ipv4;
  els.copyIpv6.disabled = !result.ipv6;
  els.addressCache.textContent = result.stale
    ? "Last known"
    : meta?.cached === true
      ? "Cached"
      : "Live";
  els.addressCache.dataset.state = result.stale ? "warning" : "ok";
  els.ipv4Status.textContent = result.ipv4 ? "Available" : "Unavailable";
  els.ipv4Status.dataset.state = result.ipv4 ? "ok" : "warning";
  els.ipv6Status.textContent = result.ipv6 ? "Available" : "Unavailable";
  els.ipv6Status.dataset.state = result.ipv6 ? "ok" : "warning";
  els.resultSource.textContent = result.stale
    ? "Last known result"
    : meta?.cached === true
      ? "Address cache"
      : "Live request";

  const view = intelligenceView(result);
  const data = view.data;
  setText(els.country, data.country, "Not available");
  setText(els.countryCode, data.countryCode, "Not available");
  setText(els.region, data.region, "Not available");
  setText(els.regionCode, data.regionCode, "Not available");
  setText(els.city, data.city, "Not available");
  setText(els.postalCode, data.postalCode, "Not available");
  setText(els.coordinates, view.coordinates, "Not available");
  setText(els.timezone, data.timezone, "Not available");
  setText(els.isp, data.isp, "Not available");
  setText(els.organization, data.organization, "Not available");
  setText(els.asn, data.asn, "Not available");
  setText(els.asnOrganization, data.asnOrganization, "Not available");
  els.copyIsp.disabled = !data.isp;
  els.copyAsn.disabled = !data.asn;
  els.intelAddress.textContent = view.intelligence.ip
    ? `${view.intelligence.ip}${view.intelligence.family ? ` (${view.intelligence.family})` : ""}`
    : "Not available";
  els.source.textContent = view.source;
  els.intelUpdated.textContent = view.fetchedAt ? relativeTime(view.fetchedAt) : "Not available";
  els.intelStatus.textContent = view.status;
  setNotice(els.intelNotice, view.notice);
  els.updated.textContent = relativeTime(result.completedAt);
  applyClockText();
}

function applyClockText() {
  if (currentResult) els.updated.textContent = relativeTime(currentResult.completedAt);
  if (currentResult) {
    const intelligence = intelligenceView(currentResult);
    if (intelligence.fetchedAt) els.intelUpdated.textContent = relativeTime(intelligence.fetchedAt);
  }
}

async function load(force = false) {
  if (loading) return;
  loading = true;
  els.refresh.disabled = true;
  setStatus(els.status, force ? "Refreshing…" : "Checking…", "loading");
  try {
    const { data, meta } = await requestAddresses(force);
    render(data, meta);
    announce("Network identity updated.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "The address lookup failed.";
    if (currentResult) {
      setStatus(els.status, "Last known", "stale");
      setNotice(els.notice, { kind: "warning", text: `${message} Showing the last known result.` });
    } else {
      setStatus(els.status, "Unavailable", "error");
      setNotice(els.notice, { kind: "error", text: message });
    }
    showToast(message, { kind: "error" });
    announce(`Network identity lookup failed. ${message}`);
  } finally {
    loading = false;
    els.refresh.disabled = false;
  }
}

function applyPreferences(next) {
  preferences = next;
  applySectionVisibility(next);
  if (currentResult) render(currentResult, {});
  restartRefreshTimer();
}

function restartRefreshTimer() {
  if (refreshTimer !== null) clearInterval(refreshTimer);
  refreshTimer = null;
  const intervalMs = refreshIntervalMs(preferences);
  if (intervalMs > 0) refreshTimer = setInterval(() => void load(false), intervalMs);
}

els.refresh.addEventListener("click", () => void load(true));
els.copyIpv4.addEventListener("click", () => {
  void copyButtonValue(els.copyIpv4, currentResult?.ipv4, "IPv4 address", preferences);
});
els.copyIpv6.addEventListener("click", () => {
  void copyButtonValue(els.copyIpv6, currentResult?.ipv6, "IPv6 address", preferences);
});
els.copyIsp.addEventListener("click", () => {
  void copyButtonValue(els.copyIsp, intelligenceView(currentResult).data.isp, "ISP", preferences);
});
els.copyAsn.addEventListener("click", () => {
  void copyButtonValue(els.copyAsn, intelligenceView(currentResult).data.asn, "ASN", preferences);
});

clockTimer = setInterval(applyClockText, 10_000);
globalThis.addEventListener("pagehide", () => {
  if (refreshTimer !== null) clearInterval(refreshTimer);
  if (clockTimer !== null) clearInterval(clockTimer);
});

async function init() {
  preferences = await loadPreferences();
  applySectionVisibility(preferences);
  restartRefreshTimer();
  watchPreferences(applyPreferences);
  await load(false);
}

void init();

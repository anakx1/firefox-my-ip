"use strict";

import { runDiagnostics } from "../modules/diagnostics/runner.js";
import { buildDiagnosticsReport, reportFilename } from "../modules/diagnostics/report.js";
import {
  familyStateLabel,
  formatBytes,
  formatDuration,
  formatEndpointSummary,
  formatLocalTime,
  formatMbps,
  formatMs,
  latencyStatusLabel,
  overallStatusLabel,
  speedStatusText
} from "../modules/diagnostics/format.js";
import { saveDiagnosticsSummary } from "../modules/settings/activity.js";

const api = globalThis.browser ?? globalThis.chrome;

const els = {
  status: document.getElementById("status"),
  run: document.getElementById("run"),
  cancel: document.getElementById("cancel"),
  export: document.getElementById("export"),
  includeDownload: document.getElementById("include-download"),
  includeUpload: document.getElementById("include-upload"),
  internet: document.getElementById("internet"),
  ipv4: document.getElementById("ipv4"),
  ipv6: document.getElementById("ipv6"),
  endpoints: document.getElementById("endpoints"),
  latencyStatus: document.getElementById("latency-status"),
  latencyEndpoint: document.getElementById("latency-endpoint"),
  latencyMin: document.getElementById("latency-min"),
  latencyMax: document.getElementById("latency-max"),
  latencyAverage: document.getElementById("latency-average"),
  latencyMedian: document.getElementById("latency-median"),
  latencySuccessful: document.getElementById("latency-successful"),
  latencyFailed: document.getElementById("latency-failed"),
  downloadStatus: document.getElementById("download-status"),
  downloadSpeed: document.getElementById("download-speed"),
  downloadBytes: document.getElementById("download-bytes"),
  downloadElapsed: document.getElementById("download-elapsed"),
  downloadProgressWrap: document.getElementById("download-progress-wrap"),
  downloadProgress: document.getElementById("download-progress"),
  downloadProgressText: document.getElementById("download-progress-text"),
  uploadStatus: document.getElementById("upload-status"),
  uploadSpeed: document.getElementById("upload-speed"),
  uploadBytes: document.getElementById("upload-bytes"),
  uploadElapsed: document.getElementById("upload-elapsed"),
  uploadProgressWrap: document.getElementById("upload-progress-wrap"),
  uploadProgress: document.getElementById("upload-progress"),
  uploadProgressText: document.getElementById("upload-progress-text"),
  dataDownloaded: document.getElementById("data-downloaded"),
  dataUploaded: document.getElementById("data-uploaded"),
  dataTotal: document.getElementById("data-total"),
  errors: document.getElementById("errors"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

let currentResult = null;
let controller = null;
let running = false;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setStatus(text, state = "idle") {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function setField(element, text, state) {
  element.textContent = text;
  if (state) {
    element.dataset.state = state;
  } else {
    delete element.dataset.state;
  }
}

function appendEmpty(list, text) {
  const item = document.createElement("li");
  item.className = "empty";
  item.textContent = text;
  list.append(item);
}

function setProgress(prefix, { bytes, total, elapsedMs } = {}) {
  const wrap = els[`${prefix}ProgressWrap`];
  const progress = els[`${prefix}Progress`];
  const label = els[`${prefix}ProgressText`];
  if (!wrap || !progress || !label) return;

  wrap.hidden = false;
  const safeBytes = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  const safeTotal = Number.isFinite(total) && total > 0 ? total : null;

  if (safeTotal === null) {
    progress.removeAttribute("value");
  } else {
    const percent = Math.min(100, Math.max(0, (safeBytes / safeTotal) * 100));
    progress.max = 100;
    progress.value = percent;
  }

  const byteText =
    safeTotal === null
      ? formatBytes(safeBytes)
      : `${formatBytes(safeBytes)} / ${formatBytes(safeTotal)} (${Math.min(
          100,
          Math.round((safeBytes / safeTotal) * 100)
        )}%)`;
  const durationText = Number.isFinite(elapsedMs) ? ` · ${formatDuration(elapsedMs)}` : "";
  label.textContent = `${byteText}${durationText}`;
}

function resetProgress(prefix) {
  const wrap = els[`${prefix}ProgressWrap`];
  const progress = els[`${prefix}Progress`];
  const label = els[`${prefix}ProgressText`];
  if (!wrap || !progress || !label) return;
  wrap.hidden = true;
  progress.removeAttribute("value");
  label.textContent = "";
}

function renderEndpoints(endpoints) {
  els.endpoints.replaceChildren();
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    appendEmpty(els.endpoints, "Not run");
    return;
  }

  for (const endpoint of endpoints) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.className = "endpoint-name";
    name.textContent = `${endpoint.label} (${endpoint.family})`;

    const meta = document.createElement("span");
    meta.className = "endpoint-meta";
    meta.dataset.state = endpoint.status;
    meta.textContent = formatEndpointSummary(endpoint);

    item.append(name, meta);
    els.endpoints.append(item);
  }
}

function renderInternet(internet) {
  if (!internet) {
    setField(els.internet, "Not run");
    return;
  }

  const label =
    internet.status === "online"
      ? "Online"
      : internet.status === "degraded"
        ? "Degraded"
        : internet.status === "cancelled"
          ? "Cancelled"
          : "Offline";
  const responded = internet.responded ?? internet.successful;
  const detail =
    internet.status === "cancelled"
      ? "no endpoint result"
      : internet.status === "offline"
        ? `0 of ${internet.total} endpoints responded`
        : internet.status === "degraded"
          ? `${internet.successful} of ${internet.total} endpoints healthy; ${responded} responded`
          : `${internet.successful} of ${internet.total} endpoints healthy`;
  setField(els.internet, `${label} — ${detail}`, internet.status);
}

function renderFamily(element, family) {
  if (!family) {
    setField(element, "Not run");
    return;
  }

  const detail = family.probe ? ` — ${formatEndpointSummary(family.probe)}` : "";
  setField(element, `${familyStateLabel(family.state)}${detail}`, family.state);
}

function renderConnectivity(connectivity) {
  renderInternet(connectivity?.internet);
  renderFamily(els.ipv4, connectivity?.ipv4);
  renderFamily(els.ipv6, connectivity?.ipv6);
  renderEndpoints(connectivity?.endpoints);
}

function renderLatency(latency) {
  if (!latency) {
    setField(els.latencyStatus, "Not run");
    setField(els.latencyEndpoint, "Not run");
    setField(els.latencyMin, "—");
    setField(els.latencyMax, "—");
    setField(els.latencyAverage, "—");
    setField(els.latencyMedian, "—");
    setField(els.latencySuccessful, "—");
    setField(els.latencyFailed, "—");
    return;
  }

  if (latency.status === "skipped") {
    setField(els.latencyStatus, `Not run (${latency.reason})`);
    setField(els.latencyEndpoint, `Not run (${latency.reason})`);
    setField(els.latencyMin, "—");
    setField(els.latencyMax, "—");
    setField(els.latencyAverage, "—");
    setField(els.latencyMedian, "—");
    setField(els.latencySuccessful, "—");
    setField(els.latencyFailed, "—");
    return;
  }

  const latencyState =
    latency.status === "ok"
      ? "ok"
      : latency.status === "degraded"
        ? "degraded"
        : latency.status === "cancelled"
          ? "cancelled"
          : "error";
  setField(els.latencyStatus, latencyStatusLabel(latency.status), latencyState);
  setField(els.latencyEndpoint, latency.url);
  setField(els.latencyMin, latency.stats ? formatMs(latency.stats.min) : "Not available");
  setField(els.latencyMax, latency.stats ? formatMs(latency.stats.max) : "Not available");
  setField(els.latencyAverage, latency.stats ? formatMs(latency.stats.average) : "Not available");
  setField(els.latencyMedian, latency.stats ? formatMs(latency.stats.median) : "Not available");
  setField(els.latencySuccessful, String(latency.successful));
  const failedText =
    latency.cancelled > 0
      ? `${latency.failed} (${latency.cancelled} cancelled)`
      : String(latency.failed);
  setField(els.latencyFailed, failedText);
}

function renderSpeed(prefix, result) {
  const status = els[`${prefix}Status`];
  const speed = els[`${prefix}Speed`];
  const bytes = els[`${prefix}Bytes`];
  const elapsed = els[`${prefix}Elapsed`];

  if (!result) {
    setField(status, "Not run");
    setField(speed, "—");
    setField(bytes, "—");
    setField(elapsed, "—");
    resetProgress(prefix);
    return;
  }

  if (result.status === "skipped") {
    setField(status, speedStatusText(result));
    setField(speed, "—");
    setField(bytes, "—");
    setField(elapsed, "—");
    resetProgress(prefix);
    return;
  }

  setField(status, speedStatusText(result), result.status);
  setField(speed, formatMbps(result.mbps));
  setField(bytes, Number.isFinite(result.bytes) ? formatBytes(result.bytes) : "—");
  setField(elapsed, Number.isFinite(result.elapsedMs) ? formatDuration(result.elapsedMs) : "—");

  if (Number.isFinite(result.bytes) && result.bytes > 0) {
    setProgress(prefix, {
      bytes: result.bytes,
      total: result.payloadBytes ?? result.expectedBytes ?? result.bytes,
      elapsedMs: result.elapsedMs
    });
  } else {
    resetProgress(prefix);
  }
}

function renderDataUsage(usage) {
  setField(els.dataDownloaded, formatBytes(usage?.downloaded ?? 0));
  setField(els.dataUploaded, formatBytes(usage?.uploaded ?? 0));
  setField(els.dataTotal, formatBytes(usage?.total ?? 0));
}

function renderErrors(errors) {
  els.errors.replaceChildren();
  if (!Array.isArray(errors) || errors.length === 0) {
    appendEmpty(els.errors, "None.");
    return;
  }

  for (const error of errors) {
    const item = document.createElement("li");
    item.textContent = `${error.scope}: ${error.code} — ${error.message}`;
    els.errors.append(item);
  }
}

function resetView() {
  currentResult = null;
  setField(els.internet, "Not run");
  setField(els.ipv4, "Not run");
  setField(els.ipv6, "Not run");
  renderEndpoints(null);
  renderLatency(null);
  renderSpeed("download", null);
  renderSpeed("upload", null);
  renderDataUsage({ downloaded: 0, uploaded: 0, total: 0 });
  renderErrors([]);
  els.updated.textContent = "Not run";
  els.export.disabled = true;
  announce("Diagnostics reset.");
}

function render(result) {
  currentResult = result;
  setStatus(overallStatusLabel(result.status), result.status);
  renderConnectivity(result.connectivity);
  renderLatency(result.latency);
  renderSpeed("download", result.download);
  renderSpeed("upload", result.upload);
  renderDataUsage(result.dataUsage);
  renderErrors(result.errors);
  els.updated.textContent = result.completedAt
    ? `Completed ${formatLocalTime(result.completedAt)}`
    : "Not run";
  els.export.disabled = false;
  announce(`Diagnostics complete: ${overallStatusLabel(result.status)}.`);
  void saveDiagnosticsSummary({
    area: api?.storage?.local,
    result,
    onError: () => announce("The diagnostics summary could not be saved.")
  });
}

function handleSection(section) {
  const labels = {
    connectivity: "Connectivity",
    latency: "HTTP latency",
    download: "Download speed",
    upload: "Upload speed"
  };

  if (section === "complete") return;
  if (labels[section]) {
    setStatus(`Running: ${labels[section]}`, "running");
    announce(`Running ${labels[section].toLowerCase()}.`);
  }

  if (section === "download") {
    setField(els.downloadStatus, "Running…", "running");
  }
  if (section === "upload") {
    setField(els.uploadStatus, "Running…", "running");
  }
}

function handleProgress(progress) {
  if (!progress) return;
  if (progress.test === "download") {
    setField(els.downloadStatus, "Running…", "running");
    setProgress("download", progress);
  } else if (progress.test === "upload") {
    setField(els.uploadStatus, "Running…", "running");
    setProgress("upload", progress);
  }
}

async function start() {
  if (running) return;

  running = true;
  controller = new AbortController();
  resetView();
  els.run.disabled = true;
  els.cancel.disabled = false;
  els.includeDownload.disabled = true;
  els.includeUpload.disabled = true;
  setStatus("Running", "running");
  announce("Diagnostics started.");

  try {
    const result = await runDiagnostics({
      signal: controller.signal,
      includeDownload: els.includeDownload.checked,
      includeUpload: els.includeUpload.checked,
      onSection: handleSection,
      onProgress: handleProgress
    });
    render(result);
  } catch {
    setStatus("Error", "error");
    renderErrors([
      {
        scope: "run",
        code: "INTERNAL",
        message: "The diagnostics page stopped unexpectedly."
      }
    ]);
    announce("Diagnostics failed unexpectedly.");
  } finally {
    running = false;
    controller = null;
    els.run.disabled = false;
    els.cancel.disabled = true;
    els.includeDownload.disabled = false;
    els.includeUpload.disabled = false;
  }
}

function cancel() {
  if (!running || !controller) return;
  controller.abort();
  els.cancel.disabled = true;
  setStatus("Cancelling…", "running");
  announce("Cancelling diagnostics.");
}

function exportReport() {
  if (!currentResult) return;

  const version = api?.runtime?.getManifest?.()?.version ?? "unknown";
  const report = buildDiagnosticsReport(currentResult, { version });
  const blob = new Blob([report], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = reportFilename(currentResult);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
  announce("Diagnostics report exported.");
}

els.run.addEventListener("click", () => {
  void start();
});
els.cancel.addEventListener("click", cancel);
els.export.addEventListener("click", exportReport);
window.addEventListener("pagehide", () => controller?.abort());

resetView();
setStatus("Idle", "idle");

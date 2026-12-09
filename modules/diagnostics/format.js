"use strict";

export const OVERALL_STATUS_LABELS = Object.freeze({
  idle: "Idle",
  running: "Running",
  ok: "OK",
  degraded: "Degraded",
  offline: "Offline",
  cancelled: "Cancelled",
  error: "Error"
});

export const PROBE_STATUS_LABELS = Object.freeze({
  ok: "Reachable",
  http_error: "HTTP error",
  timeout: "Timed out",
  network_error: "Unreachable",
  invalid_response: "Invalid response",
  cancelled: "Cancelled"
});

export const FAMILY_STATE_LABELS = Object.freeze({
  available: "Available",
  unavailable: "Unavailable",
  offline: "Offline",
  cancelled: "Cancelled"
});

export const SPEED_STATUS_LABELS = Object.freeze({
  ok: "Complete",
  skipped: "Not run",
  http_error: "HTTP error",
  timeout: "Timed out",
  network_error: "Unreachable",
  invalid_response: "Invalid response",
  limit: "Download limit",
  cancelled: "Cancelled",
  unavailable: "Unavailable"
});

export const LATENCY_STATUS_LABELS = Object.freeze({
  ok: "Complete",
  degraded: "Partial",
  failed: "Failed",
  cancelled: "Cancelled",
  skipped: "Not run"
});

export function round(value, digits = 1) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function formatMs(value) {
  return Number.isFinite(value) ? `${round(value, 1).toFixed(1)} ms` : "—";
}

export function formatMbps(value) {
  return Number.isFinite(value) ? `${round(value, 2).toFixed(2)} Mbps` : "—";
}

export function formatBytes(value) {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1_000) return `${Math.round(value)} B`;
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1)} KB`;
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(2)} MB`;
  return `${(value / 1_000_000_000).toFixed(2)} GB`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  return `${(ms / 1_000).toFixed(2)} s`;
}

export function formatTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "—";
}

export function formatLocalTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
}

export function overallStatusLabel(status) {
  return OVERALL_STATUS_LABELS[status] ?? "Unknown";
}

export function probeStatusLabel(status) {
  return PROBE_STATUS_LABELS[status] ?? "Unknown";
}

export function familyStateLabel(state) {
  return FAMILY_STATE_LABELS[state] ?? "Unknown";
}

export function speedStatusLabel(status) {
  return SPEED_STATUS_LABELS[status] ?? "Unknown";
}

export function latencyStatusLabel(status) {
  return LATENCY_STATUS_LABELS[status] ?? "Unknown";
}

export function formatEndpointSummary(endpoint) {
  if (!endpoint) return "—";
  const parts = [probeStatusLabel(endpoint.status)];
  if (Number.isFinite(endpoint.httpStatus)) parts.push(`HTTP ${endpoint.httpStatus}`);
  if (Number.isFinite(endpoint.latencyMs)) parts.push(formatMs(endpoint.latencyMs));
  return parts.join(" · ");
}

export function speedStatusText(result) {
  if (!result) return "Not run";
  if (result.status === "skipped") {
    if (result.reason === "optional") return "Not run (optional)";
    if (result.reason === "offline") return "Not run (offline)";
    if (result.reason === "cancelled") return "Not run (cancelled)";
    return "Not run";
  }
  return speedStatusLabel(result.status);
}

"use strict";

import { formatLocalTime, formatTimestamp } from "../diagnostics/format.js";
import { PRIVACY_STATUS } from "./constants.js";
import { candidateAddressForDisplay, candidateTypeLabel } from "./candidates.js";

export const PRIVACY_STATUS_LABELS = Object.freeze({
  [PRIVACY_STATUS.PASSED]: "Passed",
  [PRIVACY_STATUS.WARNING]: "Warning",
  [PRIVACY_STATUS.FAILED]: "Failed",
  [PRIVACY_STATUS.NOT_TESTED]: "Not tested",
  [PRIVACY_STATUS.INCONCLUSIVE]: "Inconclusive",
  [PRIVACY_STATUS.CANCELLED]: "Cancelled"
});

export const PRIVACY_OVERALL_LABELS = Object.freeze({
  ok: "No known issues",
  degraded: "Warnings or incomplete",
  offline: "Offline",
  cancelled: "Cancelled",
  error: "Error",
  running: "Running",
  idle: "Idle"
});

export function privacyStatusLabel(status) {
  return PRIVACY_STATUS_LABELS[status] ?? "Unknown";
}

export function privacyOverallLabel(status) {
  return PRIVACY_OVERALL_LABELS[status] ?? "Unknown";
}

export function privacyStatusState(status) {
  if (status === PRIVACY_STATUS.PASSED) return "passed";
  if (status === PRIVACY_STATUS.WARNING) return "warning";
  if (status === PRIVACY_STATUS.FAILED) return "failed";
  if (status === PRIVACY_STATUS.CANCELLED) return "cancelled";
  if (status === PRIVACY_STATUS.INCONCLUSIVE) return "inconclusive";
  return "not-tested";
}

export function formatCandidate(candidate) {
  if (!candidate) return "—";
  return `${candidateTypeLabel(candidate.type)} — ${candidateAddressForDisplay(candidate)}`;
}

export function formatCandidateTypeCounts(byType) {
  if (!byType || typeof byType !== "object") return "None";
  const parts = Object.entries(byType)
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .map(([type, count]) => `${candidateTypeLabel(type)}: ${count}`);
  return parts.length ? parts.join(", ") : "None";
}

export function formatResolver(resolver) {
  if (!resolver) return "—";
  const organization = resolver.org ?? resolver.asn ?? "Unknown provider";
  const location = resolver.countryName ?? resolver.country ?? null;
  return location ? `${organization} (${location})` : organization;
}

export function formatProviderAttribution(data) {
  if (!data?.provider) return "Unknown provider";
  return data.providerUrl ? `${data.provider} (${data.providerUrl})` : data.provider;
}

export function formatRiskScore(value) {
  return Number.isFinite(value) ? String(value) : "Not reported";
}

export function formatBaseline(baseline) {
  if (!baseline) return "Not saved";
  const addresses = [baseline.ipv4, baseline.ipv6].filter(Boolean);
  if (addresses.length === 0) return "Not saved";
  return `${addresses.join(" / ")} — saved ${formatLocalTime(baseline.savedAt)}`;
}

export { formatTimestamp, formatLocalTime };

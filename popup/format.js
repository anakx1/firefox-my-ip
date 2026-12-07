"use strict";

import { createEmptyData, INTELLIGENCE_FIELDS } from "../modules/intelligence/normalize.js";

const STATUSES = new Set(["ok", "partial", "error"]);
const INTELLIGENCE_STATUSES = new Set(["ok", "error", "unavailable"]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isRenderableProvider(value) {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  if (typeof value.id !== "string" || value.id === "") return false;
  if (typeof value.name !== "string" || value.name === "") return false;
  if (value.homepage !== null && typeof value.homepage !== "string") return false;
  return true;
}

export function isRenderableIntelligence(value) {
  if (!isPlainObject(value)) return false;
  if (!INTELLIGENCE_STATUSES.has(value.status)) return false;
  if (value.ip !== null && typeof value.ip !== "string") return false;
  if (value.family !== null && value.family !== "ipv4" && value.family !== "ipv6") return false;
  if (typeof value.cached !== "boolean") return false;
  if (typeof value.stale !== "boolean") return false;
  if (value.fetchedAt !== null && !isFiniteNumber(value.fetchedAt)) return false;
  if (!isRenderableProvider(value.provider)) return false;
  if (!isPlainObject(value.data)) return false;
  if (!Array.isArray(value.errors)) return false;
  if (value.retryAfterMs !== null && (!isFiniteNumber(value.retryAfterMs) || value.retryAfterMs < 0)) {
    return false;
  }
  return true;
}

export function isRenderableResult(value) {
  if (!isPlainObject(value)) return false;
  if (value.ipv4 !== null && typeof value.ipv4 !== "string") return false;
  if (value.ipv6 !== null && typeof value.ipv6 !== "string") return false;
  if (!STATUSES.has(value.status)) return false;
  if (typeof value.stale !== "boolean") return false;
  if (typeof value.completedAt !== "number" || !Number.isFinite(value.completedAt)) return false;
  if (typeof value.errors !== "object" || value.errors === null) return false;
  if (value.intelligence !== undefined && !isRenderableIntelligence(value.intelligence)) return false;
  return true;
}

export function relativeTime(timestamp, now = Date.now()) {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "";

  const delta = now - timestamp;
  if (delta < 0) return "updated just now";

  const seconds = Math.floor(delta / 1000);
  if (seconds < 5) return "updated just now";
  if (seconds < 60) return `updated ${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `updated ${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `updated ${hours} h ago`;

  return `updated ${Math.floor(hours / 24)} d ago`;
}

export function formatDelay(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `in ${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `in ${hours} h`;
  return `in ${Math.ceil(hours / 24)} d`;
}

export function emptyIntelligence() {
  return {
    status: "unavailable",
    ip: null,
    family: null,
    cached: false,
    stale: false,
    fetchedAt: null,
    provider: null,
    data: createEmptyData(),
    errors: [],
    retryAfterMs: null
  };
}

export function getIntelligence(result) {
  return isRenderableIntelligence(result?.intelligence) ? result.intelligence : emptyIntelligence();
}

export function formatField(value) {
  if (value === null || value === undefined) return "Not available";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "Not available";
  if (typeof value !== "string") return "Not available";
  const text = value.trim();
  return text === "" ? "Not available" : text;
}

export function formatCoordinates(data) {
  if (!isFiniteNumber(data?.latitude) || !isFiniteNumber(data?.longitude)) return "Not available";
  return `${data.latitude.toFixed(5)}, ${data.longitude.toFixed(5)}`;
}

export function hasIntelligenceData(data) {
  return INTELLIGENCE_FIELDS.some(
    (field) => data?.[field] !== null && data?.[field] !== undefined
  );
}

export function providerLabel(intelligence) {
  return intelligence?.provider?.name ?? "Not available";
}

export function intelligenceStatusLabel(intelligence) {
  if (!intelligence || intelligence.status === "unavailable") return "Not available";
  if (intelligence.stale) return "last known";
  if (intelligence.status === "error") return "unavailable";
  return intelligence.cached ? "cached" : "fresh";
}

export function statusLabel(result) {
  if (!result) return "checking…";
  if (result.stale) return "last known";
  if (result.status === "error") return "offline";
  if (result.status === "partial") return result.ipv4 ? "IPv4 only" : "IPv6 only";
  if (result.ipv4 && result.ipv6) return "IPv4 + IPv6";
  if (result.ipv4) return "IPv4";
  if (result.ipv6) return "IPv6";
  return "no address";
}

export function statusState(result) {
  if (!result) return "loading";
  if (result.stale) return "stale";
  if (result.status === "error") return "error";
  if (result.status === "partial") return "warning";
  return "ok";
}

function firstErrorMessage(result) {
  return result?.errors?.ipv4?.message ?? result?.errors?.ipv6?.message ?? null;
}

export function noticeFor(result, now = Date.now()) {
  if (!result) return null;

  if (result.stale) {
    const reason = firstErrorMessage(result) ?? "the refresh failed.";
    return {
      kind: "stale",
      text: `Showing last known result (${relativeTime(result.completedAt, now)}). ${reason}`
    };
  }

  if (result.status === "partial") {
    const failed = result.errors?.ipv4 ? "IPv4" : "IPv6";
    const info = result.errors?.ipv4 ?? result.errors?.ipv6;
    return {
      kind: "warning",
      text: `${failed} lookup failed: ${info?.message ?? "unknown error"}`
    };
  }

  if (result.status === "error") {
    return {
      kind: "error",
      text: firstErrorMessage(result) ?? "Could not determine your public IP address."
    };
  }

  return null;
}

/**
 * Explains intelligence-specific problems without hiding a healthy address
 * result. Returns null when the dashboard has nothing additional to say.
 */
export function intelligenceNoticeFor(result, now = Date.now()) {
  const intelligence = result?.intelligence;
  if (!isRenderableIntelligence(intelligence)) return null;
  if (intelligence.status === "unavailable") return null;

  const errors = intelligence.errors.filter((error) => isPlainObject(error));
  const firstError = errors[0] ?? null;

  if (intelligence.stale) {
    const age = relativeTime(intelligence.fetchedAt, now);
    const reason = firstError?.message ?? "the provider refresh failed.";
    return {
      kind: "stale",
      text: `Network intelligence is from the last successful lookup${
        age ? ` (${age})` : ""
      }. ${reason}`
    };
  }

  if (intelligence.status === "error") {
    let text = firstError?.message ?? "Network intelligence is unavailable.";
    if (errors.length > 1) text += ` (${errors.length} providers failed.)`;
    const delay = formatDelay(intelligence.retryAfterMs);
    if (delay) text += ` Try again ${delay}.`;
    return { kind: "error", text };
  }

  if (errors.length > 0) {
    const failed = errors
      .map((error) => error.provider ?? "A provider")
      .filter((value, index, list) => list.indexOf(value) === index)
      .join(", ");
    return {
      kind: "warning",
      text: `Intelligence fallback: ${failed} failed; showing ${providerLabel(intelligence)}.`
    };
  }

  if (!hasIntelligenceData(intelligence.data)) {
    return {
      kind: "warning",
      text: "The intelligence provider returned no location or network details."
    };
  }

  return null;
}

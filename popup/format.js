"use strict";

const STATUSES = new Set(["ok", "partial", "error"]);

export function isRenderableResult(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (value.ipv4 !== null && typeof value.ipv4 !== "string") return false;
  if (value.ipv6 !== null && typeof value.ipv6 !== "string") return false;
  if (!STATUSES.has(value.status)) return false;
  if (typeof value.stale !== "boolean") return false;
  if (typeof value.completedAt !== "number" || !Number.isFinite(value.completedAt)) return false;
  if (typeof value.errors !== "object" || value.errors === null) return false;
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

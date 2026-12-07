"use strict";

const api = globalThis.browser ?? globalThis.chrome;

const ENDPOINTS = {
  ipv4: "https://api.ipify.org?format=json",
  ipv6: "https://api64.ipify.org?format=json"
};

const CACHE_MS = 60_000;
const TIMEOUT_MS = 8_000;

let inFlight = null;

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function isIPv6(value) {
  return typeof value === "string" && value.includes(":");
}

async function lookup() {
  const result = { ipv4: null, ipv6: null, fetchedAt: Date.now(), error: null };

  const [v4, v6] = await Promise.allSettled([
    fetchJson(ENDPOINTS.ipv4),
    fetchJson(ENDPOINTS.ipv6)
  ]);

  if (v4.status === "fulfilled" && typeof v4.value.ip === "string") {
    result.ipv4 = v4.value.ip;
  }

  if (v6.status === "fulfilled" && typeof v6.value.ip === "string") {
    if (isIPv6(v6.value.ip)) result.ipv6 = v6.value.ip;
    else if (!result.ipv4) result.ipv4 = v6.value.ip;
  }

  if (!result.ipv4 && !result.ipv6) {
    const reason = v4.status === "rejected" ? v4.reason : v6.reason;
    result.error = reason?.name === "AbortError"
      ? "Request timed out. Check your connection and try again."
      : "Could not reach the IP service. Check your connection and try again.";
  }

  await api.storage.local.set({ lastResult: result });
  return result;
}

async function getResult({ force = false } = {}) {
  if (inFlight) return inFlight;

  if (!force) {
    const { lastResult } = await api.storage.local.get("lastResult");
    if (lastResult?.fetchedAt && Date.now() - lastResult.fetchedAt < CACHE_MS) {
      return lastResult;
    }
  }

  inFlight = lookup().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

api.runtime.onMessage.addListener((message) => {
  if (message?.type !== "get-ip") return;
  return getResult({ force: message.force === true });
});

api.runtime.onInstalled.addListener(() => {
  getResult({ force: true }).catch(() => {});
});

"use strict";

import { classifyIp, isSameIp } from "../ip/validation.js";
import {
  INTELLIGENCE_FAILURE_TTL_MS,
  INTELLIGENCE_SUCCESS_TTL_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_PROVIDER_COOLDOWN_MS
} from "../intelligence/constants.js";
import {
  createEmptyData,
  normalizeData,
  normalizeProvider,
  normalizeText
} from "../intelligence/normalize.js";

export const INTELLIGENCE_SCHEMA_VERSION = 1;
export const INTELLIGENCE_CACHE_SCHEMA_VERSION = 2;
export const INTELLIGENCE_CACHE_MAX_IPS = 20;
export const INTELLIGENCE_KEY = "ipIntel";
export const COOLDOWNS_KEY = "intelProviderCooldowns";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeErrorInfo(value) {
  if (!isPlainObject(value)) return null;

  const provider = normalizeText(value.provider, 32);
  const rawCode = normalizeText(value.code, 40);
  const message = normalizeText(value.message, 200);

  return {
    provider: provider && /^[a-z0-9][a-z0-9_-]*$/.test(provider) ? provider : null,
    code: rawCode && /^[A-Z_]{1,40}$/.test(rawCode) ? rawCode : "INTERNAL",
    message: message ?? "Unknown error."
  };
}

function normalizeErrors(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeErrorInfo)
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeLastSuccess(raw, nowMs) {
  if (!isPlainObject(raw)) return null;

  const ip = classifyIp(raw.ip) ? raw.ip : null;
  if (!ip) return null;
  const family = classifyIp(ip);

  const provider = normalizeProvider(raw.provider);
  if (!provider) return null;

  const fetchedAt = Number(raw.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  if (fetchedAt > nowMs + MAX_CLOCK_SKEW_MS) return null;

  return {
    ip,
    family,
    provider,
    data: normalizeData(raw.data),
    fetchedAt
  };
}

/**
 * Builds a validated intelligence cache entry. A successful attempt becomes the
 * new last success; a failed attempt only keeps a prior success for the same
 * address. The short failure TTL prevents a persistent outage from hammering
 * providers on every popup.
 */
export function buildIntelCacheEntry(attempt, { previous = null, now = Date.now() } = {}) {
  const nowMs = now;

  const ip = classifyIp(attempt?.ip) ? attempt.ip : null;
  const family = ip ? classifyIp(ip) : null;
  const provider = normalizeProvider(attempt?.provider);
  const data = normalizeData(attempt?.data);
  const errors = normalizeErrors(attempt?.errors);

  const success = Boolean(ip && provider);

  let completedAt = Number(attempt?.completedAt);
  if (!Number.isFinite(completedAt) || completedAt <= 0) completedAt = nowMs;
  completedAt = Math.min(completedAt, nowMs + MAX_CLOCK_SKEW_MS);

  let startedAt = Number(attempt?.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > completedAt) {
    startedAt = completedAt;
  }

  let lastSuccess = null;
  if (success) {
    lastSuccess = {
      ip,
      family,
      provider,
      data,
      fetchedAt: completedAt
    };
  } else {
    const previousSuccess = normalizeLastSuccess(previous?.lastSuccess, nowMs);
    if (previousSuccess && previousSuccess.ip === ip && previousSuccess.family === family) {
      lastSuccess = previousSuccess;
    }
  }

  const ttl = success ? INTELLIGENCE_SUCCESS_TTL_MS : INTELLIGENCE_FAILURE_TTL_MS;

  return {
    schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
    result: {
      ip,
      family,
      status: success ? "ok" : "error",
      provider: success ? provider : null,
      data: success ? data : createEmptyData(),
      errors,
      startedAt,
      completedAt
    },
    lastSuccess,
    completedAt,
    expiresAt: completedAt + ttl
  };
}

/**
 * Validates stored intelligence. Status and expiry are recomputed from trusted
 * fields, so a tampered `expiresAt` cannot extend the cache.
 */
export function normalizeIntelCacheEntry(raw, now = Date.now()) {
  const nowMs = now;
  if (!isPlainObject(raw) || raw.schemaVersion !== INTELLIGENCE_SCHEMA_VERSION) return null;
  if (!isPlainObject(raw.result)) return null;

  const { result } = raw;

  if (result.ip !== null && result.ip !== undefined && !classifyIp(result.ip)) return null;
  const ip = result.ip ?? null;
  const family = ip ? classifyIp(ip) : null;

  if (result.provider !== null && result.provider !== undefined && !normalizeProvider(result.provider)) {
    return null;
  }
  const provider = normalizeProvider(result.provider);
  if (!ip && provider) return null;

  const startedAt = Number(result.startedAt);
  const completedAt = Number(result.completedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  if (!Number.isFinite(completedAt) || completedAt <= 0 || completedAt < startedAt) return null;
  if (completedAt > nowMs + MAX_CLOCK_SKEW_MS) return null;
  if (!Array.isArray(result.errors)) return null;

  const success = Boolean(ip && provider);
  const ttl = success ? INTELLIGENCE_SUCCESS_TTL_MS : INTELLIGENCE_FAILURE_TTL_MS;

  let lastSuccess = normalizeLastSuccess(raw.lastSuccess, nowMs);
  if (success && !lastSuccess) {
    lastSuccess = {
      ip,
      family,
      provider,
      data: normalizeData(result.data),
      fetchedAt: completedAt
    };
  }

  return {
    schemaVersion: INTELLIGENCE_SCHEMA_VERSION,
    result: {
      ip,
      family,
      status: success ? "ok" : "error",
      provider: success ? provider : null,
      data: success ? normalizeData(result.data) : createEmptyData(),
      errors: normalizeErrors(result.errors),
      startedAt,
      completedAt
    },
    lastSuccess,
    completedAt,
    expiresAt: completedAt + ttl
  };
}

function normalizeIntelCache(raw, nowMs) {
  if (!isPlainObject(raw) || raw.schemaVersion !== INTELLIGENCE_CACHE_SCHEMA_VERSION) return null;
  if (!Array.isArray(raw.entries)) return null;

  const seen = new Set();
  const entries = [];
  for (const item of raw.entries) {
    if (!isPlainObject(item)) continue;
    const entry = normalizeIntelCacheEntry(item.entry, nowMs);
    const ip = entry?.result?.ip ?? null;
    if (!entry || !ip || seen.has(ip)) continue;
    seen.add(ip);

    const lastUsedAt = Number(item.lastUsedAt);
    entries.push({
      entry,
      lastUsedAt:
        Number.isFinite(lastUsedAt) && lastUsedAt > 0
          ? Math.min(lastUsedAt, nowMs + MAX_CLOCK_SKEW_MS)
          : entry.completedAt
    });
  }

  entries.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
  return {
    schemaVersion: INTELLIGENCE_CACHE_SCHEMA_VERSION,
    entries: entries.slice(0, INTELLIGENCE_CACHE_MAX_IPS)
  };
}

function storedIntelCache(raw, nowMs) {
  const cache = normalizeIntelCache(raw, nowMs);
  if (cache) return { cache, legacy: false };

  const legacy = normalizeIntelCacheEntry(raw, nowMs);
  if (legacy?.result?.ip) {
    return {
      cache: {
        schemaVersion: INTELLIGENCE_CACHE_SCHEMA_VERSION,
        entries: [{ entry: legacy, lastUsedAt: legacy.completedAt }]
      },
      legacy: true
    };
  }

  return {
    cache: { schemaVersion: INTELLIGENCE_CACHE_SCHEMA_VERSION, entries: [] },
    legacy: false
  };
}

function cacheContainer(entries) {
  return {
    schemaVersion: INTELLIGENCE_CACHE_SCHEMA_VERSION,
    entries: entries.slice(0, INTELLIGENCE_CACHE_MAX_IPS)
  };
}

function entryIndex(entries, ip) {
  if (!ip) return 0;
  return entries.findIndex((item) => isSameIp(item.entry.result.ip, ip));
}

export function isIntelFresh(entry, now = Date.now()) {
  if (!isPlainObject(entry)) return false;
  if (!Number.isFinite(entry.completedAt) || !Number.isFinite(entry.expiresAt)) return false;
  if (entry.completedAt > now + MAX_CLOCK_SKEW_MS) return false;
  return now < entry.expiresAt;
}

/**
 * Keeps only unexpired provider cooldowns and clamps tampered far-future values
 * to the supported maximum.
 */
export function normalizeCooldowns(raw, now = Date.now()) {
  if (!isPlainObject(raw)) return {};

  const output = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(key)) continue;

    const until = Number(value);
    if (!Number.isFinite(until) || until <= now) continue;

    output[key] = Math.min(until, now + MAX_PROVIDER_COOLDOWN_MS);
  }

  return output;
}

/**
 * Safe wrapper around `browser.storage.local` for intelligence data. Storage
 * failures are non-fatal: reads behave like an empty cache and writes report
 * failure without discarding the fresh in-memory result.
 */
export function createIntelligenceStorage({ area, now = Date.now, onError = () => {} } = {}) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    throw new TypeError("createIntelligenceStorage requires a storage area with get/set");
  }

  return {
    async readIntel(ip = null) {
      try {
        const nowMs = now();
        const data = await area.get([INTELLIGENCE_KEY]);
        const { cache, legacy } = storedIntelCache(data?.[INTELLIGENCE_KEY], nowMs);

        if (legacy) {
          try {
            await area.set({ [INTELLIGENCE_KEY]: cache });
          } catch (error) {
            onError(error);
          }
        }

        const index = entryIndex(cache.entries, ip);
        if (index < 0 || cache.entries.length === 0) return null;
        const found = cache.entries[index];

        // Access promotes the entry for LRU eviction. A failed promotion write
        // is non-fatal; the current read still succeeds.
        if (index > 0) {
          cache.entries.splice(index, 1);
          cache.entries.unshift({ ...found, lastUsedAt: nowMs });
          try {
            await area.set({ [INTELLIGENCE_KEY]: cacheContainer(cache.entries) });
          } catch (error) {
            onError(error);
          }
        }

        return found.entry;
      } catch (error) {
        onError(error);
        return null;
      }
    },

    async writeIntel(entry) {
      try {
        const nowMs = now();
        const normalized = normalizeIntelCacheEntry(entry, nowMs);
        const ip = normalized?.result?.ip ?? null;
        if (!normalized || !ip) return false;

        const data = await area.get([INTELLIGENCE_KEY]);
        const { cache } = storedIntelCache(data?.[INTELLIGENCE_KEY], nowMs);
        const entries = cache.entries.filter(
          (item) => !isSameIp(item.entry.result.ip, ip)
        );
        entries.unshift({ entry: normalized, lastUsedAt: nowMs });
        await area.set({ [INTELLIGENCE_KEY]: cacheContainer(entries) });
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    },

    async readCooldowns() {
      try {
        const data = await area.get([COOLDOWNS_KEY]);
        return normalizeCooldowns(data?.[COOLDOWNS_KEY], now());
      } catch (error) {
        onError(error);
        return {};
      }
    },

    async writeCooldowns(cooldowns) {
      try {
        await area.set({ [COOLDOWNS_KEY]: normalizeCooldowns(cooldowns, now()) });
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    },

    async clearIntel() {
      try {
        if (typeof area.remove === "function") {
          await area.remove([INTELLIGENCE_KEY]);
        } else {
          await area.set({ [INTELLIGENCE_KEY]: null });
        }
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    }
  };
}

"use strict";

import { classifyIp } from "../ip/validation.js";
import {
  DEFAULT_PROVIDER_COOLDOWN_MS,
  INTELLIGENCE_FAILURE_TTL_MS,
  MAX_PROVIDER_COOLDOWN_MS,
  PROVIDER_TIMEOUT_MS
} from "./constants.js";
import { normalizeProvider } from "./normalize.js";
import { createUnavailableIntelligence, toPublicIntelligence } from "./result.js";
import { buildIntelCacheEntry, isIntelFresh } from "../storage/intelligence.js";
import { AppError, ERROR_MESSAGES, ErrorCode, toErrorInfo } from "../utils/errors.js";

function cooldownMs(value) {
  if (!Number.isFinite(value) || value < 0) return DEFAULT_PROVIDER_COOLDOWN_MS;
  return Math.min(value, MAX_PROVIDER_COOLDOWN_MS);
}

function nextCooldown(cooldowns, nowMs, fallbackMs = null) {
  const untils = Object.values(cooldowns).filter(
    (until) => Number.isFinite(until) && until > nowMs
  );
  if (untils.length === 0) return fallbackMs;
  return Math.max(0, Math.min(...untils) - nowMs);
}

/**
 * Provider-independent intelligence engine.
 *
 * Provider order defines preference. If one provider fails, the next is tried
 * once; no fields are merged between providers, so every displayed value has a
 * single, attributable source. Result and provider-cooldown caches are
 * independent of the address cache.
 */
export function createIntelligenceEngine({
  storage,
  providers,
  now = Date.now,
  timeoutMs = PROVIDER_TIMEOUT_MS,
  providerFilter = null
} = {}) {
  if (
    !storage ||
    typeof storage.readIntel !== "function" ||
    typeof storage.writeIntel !== "function" ||
    typeof storage.readCooldowns !== "function" ||
    typeof storage.writeCooldowns !== "function"
  ) {
    throw new TypeError("createIntelligenceEngine requires intelligence storage");
  }
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new TypeError("createIntelligenceEngine requires at least one provider");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive number");
  }
  if (providerFilter !== null && typeof providerFilter !== "function") {
    throw new TypeError("providerFilter must be a function when provided");
  }

  const seen = new Set();
  const registry = providers.map((provider) => {
    const info = normalizeProvider(provider);
    if (!info || typeof provider.lookup !== "function") {
      throw new TypeError("Each provider needs an id, name, homepage and lookup function");
    }
    if (seen.has(info.id)) throw new TypeError(`Duplicate provider id: ${info.id}`);
    seen.add(info.id);

    return {
      ...info,
      lookup: provider.lookup.bind(provider)
    };
  });

  async function getIntelligence({ ip = null, family = null, force = false } = {}) {
    const kind = classifyIp(ip);
    if (!kind) return createUnavailableIntelligence(null, family);

    let requestedIds = null;
    if (providerFilter) {
      try {
        requestedIds = await providerFilter();
      } catch {
        // A preference read failure must not disable intelligence entirely.
        requestedIds = null;
      }
    }
    const allowed = Array.isArray(requestedIds)
      ? new Set(requestedIds.filter((id) => typeof id === "string"))
      : null;
    const activeRegistry =
      allowed && allowed.size > 0
        ? registry.filter((provider) => allowed.has(provider.id))
        : registry;

    const nowMs = now();
    const previous = await storage.readIntel(ip);
    const cooldowns = await storage.readCooldowns();
    const cachedProviderId = previous?.result?.provider?.id ?? null;
    const fullRegistry =
      allowed !== null && registry.every((provider) => allowed.has(provider.id));
    const cacheIsAllowed =
      !allowed ||
      (cachedProviderId !== null ? allowed.has(cachedProviderId) : fullRegistry);

    if (
      !force &&
      cacheIsAllowed &&
      previous &&
      previous.result.ip === ip &&
      isIntelFresh(previous, nowMs)
    ) {
      const retryAfterMs =
        previous.result.status === "ok"
          ? null
          : nextCooldown(cooldowns, nowMs, Math.max(0, previous.expiresAt - nowMs));

      return toPublicIntelligence(previous, { cached: true, retryAfterMs });
    }

    const startedAt = nowMs;
    const errors = [];
    let cooldownsChanged = false;

    for (const provider of activeRegistry) {
      if ((cooldowns[provider.id] ?? 0) > now()) {
        errors.push({
          provider: provider.id,
          code: ErrorCode.RATE_LIMIT,
          message: `${provider.name}: ${ERROR_MESSAGES[ErrorCode.RATE_LIMIT]}`
        });
        continue;
      }

      try {
        const data = await provider.lookup(ip, { timeoutMs });
        const completedAt = Math.max(now(), startedAt);
        const entry = buildIntelCacheEntry(
          {
            ip,
            family: kind,
            provider: { id: provider.id, name: provider.name, homepage: provider.homepage },
            data,
            errors,
            startedAt,
            completedAt
          },
          { previous, now: completedAt }
        );

        await storage.writeIntel(entry);

        if (cooldownsChanged || cooldowns[provider.id] !== undefined) {
          delete cooldowns[provider.id];
          await storage.writeCooldowns(cooldowns);
        }

        return toPublicIntelligence(entry, { cached: false, retryAfterMs: null });
      } catch (error) {
        const info = toErrorInfo(error);
        errors.push({ provider: provider.id, code: info.code, message: info.message });

        if (error instanceof AppError && error.code === ErrorCode.RATE_LIMIT) {
          cooldowns[provider.id] = now() + cooldownMs(error.details?.retryAfterMs);
          cooldownsChanged = true;
        }
      }
    }

    if (cooldownsChanged) await storage.writeCooldowns(cooldowns);

    const completedAt = Math.max(now(), startedAt);
    const entry = buildIntelCacheEntry(
      {
        ip,
        family: kind,
        provider: null,
        data: null,
        errors,
        startedAt,
        completedAt
      },
      { previous, now: completedAt }
    );

    await storage.writeIntel(entry);

    return toPublicIntelligence(entry, {
      cached: false,
      retryAfterMs: nextCooldown(cooldowns, now(), INTELLIGENCE_FAILURE_TTL_MS)
    });
  }

  return { getIntelligence };
}

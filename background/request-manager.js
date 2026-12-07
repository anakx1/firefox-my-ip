"use strict";

import { toErrorInfo } from "../modules/utils/errors.js";
import { buildCacheEntry, isFresh, toPublicResult } from "../modules/storage/cache.js";
import {
  createFailedIntelligence,
  createUnavailableIntelligence
} from "../modules/intelligence/result.js";

let requestCounter = 0;

function defaultRequestId() {
  requestCounter += 1;
  return `req-${Date.now().toString(36)}-${requestCounter}`;
}

function primaryAddress(result) {
  if (result?.ipv4) return { ip: result.ipv4, family: "ipv4" };
  if (result?.ipv6) return { ip: result.ipv6, family: "ipv6" };
  return { ip: null, family: null };
}

/**
 * Serializes lookups behind a single in-flight promise.
 *
 * - The in-flight slot is claimed synchronously, before any `await`, so two
 *   simultaneous popups cannot both start a lookup.
 * - `force` always bypasses address and intelligence result caches, but joins
 *   an already running lookup instead of firing duplicate requests.
 * - A generation guard prevents a superseded attempt from overwriting cache.
 * - Intelligence errors are independent: an address result is still returned
 *   when every intelligence provider fails.
 */
export function createRequestManager({
  storage,
  lookup,
  intelligence,
  now = Date.now,
  generateId = defaultRequestId
} = {}) {
  if (!storage || typeof storage.readCache !== "function" || typeof storage.writeCache !== "function") {
    throw new TypeError("createRequestManager requires storage with readCache/writeCache");
  }
  if (typeof lookup !== "function") {
    throw new TypeError("createRequestManager requires a lookup function");
  }
  if (!intelligence || typeof intelligence.getIntelligence !== "function") {
    throw new TypeError("createRequestManager requires an intelligence engine");
  }

  let inFlight = null;
  let generation = 0;

  async function resolveIntelligence(result, { force }) {
    const primary = primaryAddress(result);
    if (!primary.ip) return createUnavailableIntelligence();

    try {
      return await intelligence.getIntelligence({ ...primary, force });
    } catch (error) {
      return createFailedIntelligence({ ...primary, error });
    }
  }

  function getResult({ force = false } = {}) {
    if (inFlight) return inFlight.promise;

    const id = generateId();
    const requestGeneration = ++generation;
    const promise = execute({ force: force === true, id, generation: requestGeneration }).finally(() => {
      if (inFlight && inFlight.id === id) inFlight = null;
    });

    inFlight = { id, promise };
    return promise;
  }

  async function execute({ force, id, generation: requestGeneration }) {
    const startedAt = now();
    const previous = await storage.readCache();

    if (!force && previous && isFresh(previous, now())) {
      const result = toPublicResult(previous);
      return {
        result: { ...result, intelligence: await resolveIntelligence(result, { force: false }) },
        meta: {
          cached: true,
          cacheWriteFailed: false,
          requestId: id,
          durationMs: Math.max(0, now() - startedAt)
        }
      };
    }

    let attempt;
    try {
      attempt = await lookup({ now });
    } catch (error) {
      // A programming-level failure still yields an explicit error result so
      // the popup can show stale values instead of a broken connection.
      const completedAt = Math.max(now(), startedAt);
      const info = toErrorInfo(error);
      attempt = {
        ipv4: null,
        ipv6: null,
        status: "error",
        errors: { ipv4: info, ipv6: info },
        startedAt,
        completedAt
      };
    }

    const entry = buildCacheEntry(attempt, { previous, now: now() });

    let cacheWriteFailed = false;
    if (requestGeneration === generation) {
      cacheWriteFailed = !(await storage.writeCache(entry));
    }

    const result = toPublicResult(entry);
    return {
      result: { ...result, intelligence: await resolveIntelligence(result, { force }) },
      meta: {
        cached: false,
        cacheWriteFailed,
        requestId: id,
        durationMs: Math.max(0, now() - startedAt)
      }
    };
  }

  return { getResult };
}

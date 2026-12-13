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

  let addressInFlight = null;
  let fullInFlight = null;
  let forcedAddressWait = null;
  let forcedFullWait = null;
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

  function addressOnly(output) {
    return {
      result: {
        ...output.result,
        intelligence: createUnavailableIntelligence()
      },
      meta: output.meta
    };
  }

  function startAddressRequest({ force }) {
    if (addressInFlight) return addressInFlight.promise;

    const id = generateId();
    const requestGeneration = ++generation;
    const promise = executeAddress({
      force,
      id,
      generation: requestGeneration
    }).finally(() => {
      if (addressInFlight && addressInFlight.id === id) addressInFlight = null;
    });

    addressInFlight = { id, promise, force: force === true };
    return promise;
  }

  function startFullRequest({ force }) {
    if (fullInFlight) return fullInFlight.promise;

    const id = generateId();
    const addressPromise = startAddressRequest({ force });
    const promise = addressPromise
      .then(async (output) => ({
        result: {
          ...output.result,
          intelligence: await resolveIntelligence(output.result, { force })
        },
        meta: output.meta
      }))
      .finally(() => {
        if (fullInFlight && fullInFlight.id === id) fullInFlight = null;
      });

    fullInFlight = { id, promise, force: force === true };
    return promise;
  }

  /**
   * A forced request must not join an unforced request because the unforced
   * request may legitimately return cached data. Wait for the current request,
   * then start one fresh forced request shared by every forced caller. The
   * wait slot is cleared before the fresh request starts, so later callers
   * join that request instead of queueing another refresh.
   */
  function forceFullAfterCurrent() {
    if (forcedFullWait) return forcedFullWait;

    const current = fullInFlight?.promise ?? addressInFlight?.promise;
    forcedFullWait = current
      .catch(() => {})
      .then(() => {
        forcedFullWait = null;
        return getFull(true);
      });
    return forcedFullWait;
  }

  function forceAddressAfterCurrent() {
    if (forcedAddressWait) return forcedAddressWait;

    const current = addressInFlight.promise;
    forcedAddressWait = current
      .catch(() => {})
      .then(() => {
        forcedAddressWait = null;
        return getAddressOnly(true);
      });
    return forcedAddressWait;
  }

  function getFull(force) {
    if (!force) {
      if (fullInFlight) return fullInFlight.promise;
      return startFullRequest({ force: false });
    }

    if (fullInFlight) {
      if (fullInFlight.force) return fullInFlight.promise;
      return forceFullAfterCurrent();
    }
    if (addressInFlight && !addressInFlight.force) return forceFullAfterCurrent();
    return startFullRequest({ force: true });
  }

  function getAddressOnly(force) {
    if (!force) {
      if (addressInFlight) return addressInFlight.promise.then(addressOnly);
      return startAddressRequest({ force: false }).then(addressOnly);
    }

    if (addressInFlight) {
      if (addressInFlight.force) return addressInFlight.promise.then(addressOnly);
      return forceAddressAfterCurrent();
    }
    return startAddressRequest({ force: true }).then(addressOnly);
  }

  /**
   * Returns an address result, optionally with intelligence.
   *
   * Address-only requests (used by stateless tools and the privacy baseline)
   * never contact an intelligence provider and never wait for one. They still
   * share the same address lookup/cache as full requests. A later full request
   * can add intelligence without repeating the address lookup.
   */
  function getResult({ force = false, includeIntelligence = true } = {}) {
    return includeIntelligence !== false ? getFull(force === true) : getAddressOnly(force === true);
  }

  async function executeAddress({ force, id, generation: requestGeneration }) {
    const startedAt = now();
    const previous = await storage.readCache();

    if (!force && previous && isFresh(previous, now())) {
      return {
        result: toPublicResult(previous),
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

    return {
      result: toPublicResult(entry),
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

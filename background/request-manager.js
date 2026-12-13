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
  let pendingAddressRefresh = null;
  let pendingFullRefresh = null;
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

  function startFullRequest({ addressForce, intelligenceForce }) {
    if (fullInFlight) return fullInFlight.promise;

    const id = generateId();
    const addressPromise = startAddressRequest({ force: addressForce });
    const promise = addressPromise
      .then(async (output) => ({
        result: {
          ...output.result,
          intelligence: await resolveIntelligence(output.result, { force: intelligenceForce })
        },
        meta: output.meta
      }))
      .finally(() => {
        if (fullInFlight && fullInFlight.id === id) fullInFlight = null;
      });

    fullInFlight = {
      id,
      promise,
      addressForce: addressForce === true,
      intelligenceForce: intelligenceForce === true
    };
    return promise;
  }

  /**
   * A forced request must not join an unforced request because the unforced
   * request may legitimately return cached data. Wait for the current request,
   * then start one fresh request shared by every caller with the same or
   * stronger requirement. A weaker waiter is upgraded instead of allowing a
   * refresh to accidentally reuse cached intelligence.
   */
  function forceFullAfterCurrent({ addressForce, intelligenceForce }) {
    if (!pendingFullRefresh) {
      const current = fullInFlight?.promise ?? addressInFlight?.promise;
      const pending = {
        addressForce,
        intelligenceForce,
        promise: null
      };
      pending.promise = current
        .catch(() => {})
        .then(() => {
          const next = pendingFullRefresh;
          pendingFullRefresh = null;
          return getFull({
            addressForce: next.addressForce,
            intelligenceForce: next.intelligenceForce
          });
        });
      pendingFullRefresh = pending;
    } else {
      pendingFullRefresh.addressForce ||= addressForce;
      pendingFullRefresh.intelligenceForce ||= intelligenceForce;
    }
    return pendingFullRefresh.promise;
  }

  function forceAddressAfterCurrent() {
    if (!pendingAddressRefresh) {
      const current = addressInFlight.promise;
      const pending = { promise: null };
      pending.promise = current
        .catch(() => {})
        .then(() => {
          pendingAddressRefresh = null;
          return getAddressOnly(true);
        });
      pendingAddressRefresh = pending;
    }
    return pendingAddressRefresh.promise;
  }

  function getFull({ addressForce, intelligenceForce }) {
    if (fullInFlight) {
      const needsAddress = addressForce && !fullInFlight.addressForce;
      const needsIntelligence = intelligenceForce && !fullInFlight.intelligenceForce;
      if (!needsAddress && !needsIntelligence) return fullInFlight.promise;
      return forceFullAfterCurrent({ addressForce, intelligenceForce });
    }

    if (addressInFlight && addressForce && !addressInFlight.force) {
      return forceFullAfterCurrent({ addressForce, intelligenceForce });
    }
    return startFullRequest({ addressForce, intelligenceForce });
  }

  function getAddressOnly(addressForce) {
    if (!addressForce) {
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
   * `force` bypasses both caches (the Refresh button). `forceAddress` refreshes
   * only the address; intelligence is reused while its IP-keyed cache is fresh
   * and refetched when the address changes or the cache expires. Address-only
   * requests (used by stateless tools and the privacy baseline) never contact
   * an intelligence provider and never wait for one.
   */
  function getResult({ force = false, forceAddress = false, includeIntelligence = true } = {}) {
    const addressForce = force === true || forceAddress === true;
    const intelligenceForce = force === true;
    return includeIntelligence !== false
      ? getFull({ addressForce, intelligenceForce })
      : getAddressOnly(addressForce);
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

"use strict";

import { isSameIp, isValidIPv4, isValidIPv6 } from "../ip/validation.js";
import {
  HISTORY_MAX_CLOCK_SKEW_MS,
  REMOVAL_CONFIRMATIONS
} from "./constants.js";
import { compareObservations } from "./changes.js";
import { normalizePendingRemovals } from "./schema.js";

let recordCounter = 0;

function defaultRecordId() {
  recordCounter += 1;
  return `hist-${Date.now().toString(36)}-${recordCounter}`;
}

function completionTime(result, now) {
  const value = Number(result?.completedAt);
  if (!Number.isFinite(value) || value <= 0) return now();
  if (value > now() + HISTORY_MAX_CLOCK_SKEW_MS) return now();
  return value;
}

function providerValues(result) {
  const intelligence = result?.intelligence;
  const primary = result?.ipv4 ?? result?.ipv6 ?? null;
  if (
    !intelligence ||
    intelligence.status !== "ok" ||
    intelligence.stale === true ||
    !primary ||
    !isSameIp(intelligence.ip, primary)
  ) {
    return { isp: null, asn: null };
  }

  return {
    isp: typeof intelligence.data?.isp === "string" ? intelligence.data.isp : null,
    asn: typeof intelligence.data?.asn === "string" ? intelligence.data.asn : null
  };
}

function observedAddresses(result) {
  return {
    ipv4: isValidIPv4(result?.ipv4) ? result.ipv4 : null,
    ipv6: isValidIPv6(result?.ipv6) ? result.ipv6 : null
  };
}

/**
 * Records only successful, non-stale, non-cached observations. An unchanged
 * result is not written, and a result older than the newest history record is
 * ignored so a stale cached response cannot rewind the timeline.
 *
 * A failed address family is unknown, not unavailable. Removals must be
 * confirmed by two observations; the confirmation counter lives in history
 * storage so a background unload cannot reset it. During the first
 * confirmation the previous address is carried forward, which prevents a
 * delayed false "removed" or "became available" event.
 */
export function createHistoryRecorder({
  store,
  now = Date.now,
  generateId = defaultRecordId
} = {}) {
  if (!store || typeof store.readHistory !== "function" || typeof store.appendRecord !== "function") {
    throw new TypeError("createHistoryRecorder requires a history store");
  }

  let queue = Promise.resolve();

  function serialized(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  async function recordUnsafe(result, meta = {}) {
    const addresses = observedAddresses(result);
    const read = await store.readHistory();
    const previous = read.history.records[0] ?? null;

    if (result?.stale === true) {
      return {
        recorded: false,
        reason: "stale",
        record: null,
        previous,
        observation: null,
        comparison: null,
        error: null
      };
    }

    if (meta && typeof meta === "object" && meta.cached === true) {
      return {
        recorded: false,
        reason: "cached",
        record: null,
        previous,
        observation: null,
        comparison: null,
        error: null
      };
    }

    if (!addresses.ipv4 && !addresses.ipv6) {
      return {
        recorded: false,
        reason: "not_successful",
        record: null,
        previous,
        observation: null,
        comparison: null,
        error: null
      };
    }

    if (read.error) {
      return {
        recorded: false,
        reason: "storage_error",
        record: null,
        previous,
        observation: null,
        comparison: null,
        error: read.error
      };
    }

    const recordedAt = completionTime(result, now);
    if (previous && recordedAt < previous.recordedAt) {
      return {
        recorded: false,
        reason: "older_than_history",
        record: null,
        previous,
        observation: null,
        comparison: null,
        error: null
      };
    }

    const pending = normalizePendingRemovals(read.history.pendingRemovals);
    const nextPending = { ...pending };
    const observation = { ipv4: null, ipv6: null, ...providerValues(result) };
    let unknownFamily = false;
    let pendingRemoval = false;

    for (const family of ["ipv4", "ipv6"]) {
      const current = addresses[family];
      if (current) {
        nextPending[family] = 0;
        observation[family] = current;
        continue;
      }

      // A failed request is unknown. Do not count it as an absence, and carry
      // the last known value so another family's change can still be recorded.
      if (result?.errors?.[family]) {
        unknownFamily = true;
        observation[family] = previous?.[family] ?? null;
        continue;
      }

      const prior = previous?.[family] ?? null;
      if (!prior) {
        nextPending[family] = 0;
        continue;
      }

      const confirmations = Math.min(REMOVAL_CONFIRMATIONS, pending[family] + 1);
      if (confirmations >= REMOVAL_CONFIRMATIONS) {
        observation[family] = null;
        nextPending[family] = 0;
      } else {
        nextPending[family] = confirmations;
        observation[family] = prior;
        pendingRemoval = true;
      }
    }

    const comparison = compareObservations(previous, observation);
    if (previous && !comparison.changed) {
      const pendingChanged =
        nextPending.ipv4 !== pending.ipv4 || nextPending.ipv6 !== pending.ipv6;
      if (pendingChanged) {
        const write = await store.writePendingRemovals(nextPending);
        if (write.error) {
          return {
            recorded: false,
            reason: "storage_error",
            record: null,
            previous,
            observation,
            comparison,
            error: write.error
          };
        }
      }

      return {
        recorded: false,
        reason: pendingRemoval ? "pending_removal" : unknownFamily ? "unknown" : "unchanged",
        record: null,
        previous,
        observation,
        comparison,
        error: null
      };
    }

    const record = {
      id: generateId(),
      recordedAt,
      ...observation,
      initial: comparison.initial,
      changes: comparison.changes,
      changeSummary: comparison.initial ? ["Initial observation"] : comparison.summary
    };

    const settingsRead = await store.readSettings();
    const append = await store.appendRecord(record, {
      retention: settingsRead.settings.retention,
      pendingRemovals: nextPending
    });

    return {
      recorded: append.saved,
      reason: append.saved ? (comparison.initial ? "initial" : "changed") : "storage_error",
      record: append.saved ? append.record : null,
      previous,
      observation,
      comparison,
      meta: meta && typeof meta === "object" ? meta : {},
      error: append.error
    };
  }

  function record(result, meta = {}) {
    return serialized(() => recordUnsafe(result, meta));
  }

  return { record };
}

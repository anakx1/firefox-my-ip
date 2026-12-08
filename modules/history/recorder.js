"use strict";

import { isSameIp, isValidIPv4, isValidIPv6 } from "../ip/validation.js";
import { HISTORY_MAX_CLOCK_SKEW_MS } from "./constants.js";
import { compareObservations } from "./changes.js";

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

function observationFromResult(result) {
  const ipv4 = isValidIPv4(result?.ipv4) ? result.ipv4 : null;
  const ipv6 = isValidIPv6(result?.ipv6) ? result.ipv6 : null;
  if (!ipv4 && !ipv6) return null;
  return { ipv4, ipv6, ...providerValues(result) };
}

/**
 * Records only successful, non-stale observations. An unchanged result is not
 * written, and a result older than the newest history record is ignored so a
 * stale cached response cannot rewind the timeline.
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
    const observation = observationFromResult(result);
    const read = await store.readHistory();
    const previous = read.history.records[0] ?? null;

    if (result?.stale === true) {
      return {
        recorded: false,
        reason: "stale",
        record: null,
        previous,
        observation,
        comparison: null,
        error: null
      };
    }

    if (!observation) {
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
        observation,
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
        observation,
        comparison: null,
        error: null
      };
    }

    const comparison = compareObservations(previous, observation);
    if (previous && !comparison.changed) {
      return {
        recorded: false,
        reason: "unchanged",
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
      retention: settingsRead.settings.retention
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

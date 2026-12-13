"use strict";

import { canonicalizeIp } from "../ip/validation.js";
import { formatIPv6, parseIPv6 } from "../network-tools/ip-math.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WEEKS = 8;

function validRecord(record) {
  return (
    record &&
    typeof record === "object" &&
    Number.isFinite(Number(record.recordedAt)) &&
    Number(record.recordedAt) > 0
  );
}

function utcDayStart(timestamp) {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function weekStart(timestamp) {
  const day = utcDayStart(timestamp);
  const weekday = new Date(day).getUTCDay();
  const mondayOffset = (weekday + 6) % 7;
  return day - mondayOffset * DAY_MS;
}

function isChange(record) {
  if (record?.initial === true || record?.changeStatus === "initial") return false;
  const changes = record?.changes;
  if (!changes || typeof changes !== "object") return true;
  return ["ipv4", "ipv6", "isp", "asn"].some(
    (field) => typeof changes[field] === "string" && changes[field] !== "unchanged"
  );
}

function addAddress(map, address, recordedAt, family) {
  const canonical = canonicalizeIp(address);
  if (!canonical) return;
  const display =
    family === "ipv6" && canonical.includes(":")
      ? formatIPv6(parseIPv6(address)) ?? canonical
      : canonical;
  const existing = map.get(canonical);
  if (existing) {
    existing.lastSeen = Math.max(existing.lastSeen, recordedAt);
    existing.firstSeen = Math.min(existing.firstSeen, recordedAt);
    existing.observations += 1;
    existing.families.add(family);
    return;
  }
  map.set(canonical, {
    address: display,
    firstSeen: recordedAt,
    lastSeen: recordedAt,
    observations: 1,
    families: new Set([family])
  });
}

/**
 * Builds the history page's derived timeline data. The observed time for an IP
 * is the first-to-last span in which that address appeared in a recorded check;
 * it is not continuous uptime, because checks can be missing between records.
 */
export function buildHistoryInsights(records, { now = Date.now(), weeks = DEFAULT_WEEKS } = {}) {
  const valid = (Array.isArray(records) ? records : [])
    .filter(validRecord)
    .slice()
    .sort((left, right) => {
      if (left.recordedAt !== right.recordedAt) return left.recordedAt - right.recordedAt;
      return String(left.id ?? "").localeCompare(String(right.id ?? ""));
    });

  const currentWeek = weekStart(now);
  const count = Number.isInteger(weeks) && weeks > 0 ? Math.min(52, weeks) : DEFAULT_WEEKS;
  const weekly = Array.from({ length: count }, (_, index) => {
    const start = currentWeek - (count - 1 - index) * 7 * DAY_MS;
    return {
      weekStart: start,
      changes: 0,
      observations: 0
    };
  });
  const byWeek = new Map(weekly.map((bucket) => [bucket.weekStart, bucket]));

  const addresses = new Map();
  let changes = 0;
  let firstAt = null;
  let lastAt = null;

  for (const record of valid) {
    const recordedAt = Number(record.recordedAt);
    if (firstAt === null || recordedAt < firstAt) firstAt = recordedAt;
    if (lastAt === null || recordedAt > lastAt) lastAt = recordedAt;

    const bucket = byWeek.get(weekStart(recordedAt));
    if (bucket) {
      bucket.observations += 1;
      if (isChange(record)) {
        bucket.changes += 1;
        changes += 1;
      }
    } else if (isChange(record)) {
      changes += 1;
    }

    addAddress(addresses, record.ipv4, recordedAt, "ipv4");
    addAddress(addresses, record.ipv6, recordedAt, "ipv6");
  }

  return {
    timeline: valid,
    weekly,
    changes,
    observations: valid.length,
    firstAt,
    lastAt,
    addresses: [...addresses.values()]
      .map((entry) => ({
        ...entry,
        families: [...entry.families],
        observedMs: Math.max(0, entry.lastSeen - entry.firstSeen)
      }))
      .sort((left, right) => {
        if (right.observedMs !== left.observedMs) return right.observedMs - left.observedMs;
        return right.lastSeen - left.lastSeen;
      })
  };
}

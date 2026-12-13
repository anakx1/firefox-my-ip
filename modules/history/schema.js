"use strict";

import { isValidIPv4, isValidIPv6 } from "../ip/validation.js";
import {
  CHANGE_STATUS,
  DEFAULT_RETENTION,
  HISTORY_MAX_CLOCK_SKEW_MS,
  HISTORY_SCHEMA_VERSION,
  MONITOR_MODES,
  NOTIFICATION_EVENTS,
  REMOVAL_CONFIRMATIONS,
  RETENTION_LIMITS,
  createDefaultHistorySettings,
  createDefaultNotificationState,
  createDefaultPendingRemovals
} from "./constants.js";
import { deriveChangeStatus, normalizeChanges } from "./changes.js";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value, maxLength = 200) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? null : cleaned.slice(0, maxLength);
}

function normalizeTimestamp(value, now, { nullable = false } = {}) {
  if (nullable && (value === null || value === undefined)) return null;
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  if (timestamp > now + HISTORY_MAX_CLOCK_SKEW_MS) return null;
  return timestamp;
}

function clampInteger(value, fallback, min, max) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function normalizeMonitoring(value) {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return "manual";
  const normalized = value.trim().toLowerCase();
  return MONITOR_MODES.includes(normalized) ? normalized : "manual";
}

export function normalizeHistorySettings(raw, now = Date.now()) {
  const defaults = createDefaultHistorySettings();
  if (!isPlainObject(raw)) return defaults;

  if (
    raw.schemaVersion !== undefined &&
    raw.schemaVersion !== null &&
    raw.schemaVersion !== HISTORY_SCHEMA_VERSION
  ) {
    return defaults;
  }

  const notifications = isPlainObject(raw.notifications) ? raw.notifications : {};
  const retention = isPlainObject(raw.retention) ? raw.retention : {};

  return {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    monitoring: normalizeMonitoring(raw.monitoring),
    notifications: {
      enabled: notifications.enabled === true,
      ipChanged: notifications.ipChanged !== false,
      ipv4Unavailable: notifications.ipv4Unavailable !== false,
      ipv6BecameAvailable: notifications.ipv6BecameAvailable !== false,
      ispChanged: notifications.ispChanged !== false
    },
    retention: {
      maxRecords: clampInteger(
        retention.maxRecords,
        DEFAULT_RETENTION.maxRecords,
        RETENTION_LIMITS.minRecords,
        RETENTION_LIMITS.maxRecords
      ),
      maxAgeDays: clampInteger(
        retention.maxAgeDays,
        DEFAULT_RETENTION.maxAgeDays,
        RETENTION_LIMITS.minAgeDays,
        RETENTION_LIMITS.maxAgeDays
      )
    },
    updatedAt: normalizeTimestamp(raw.updatedAt, now, { nullable: true })
  };
}

export function mergeHistorySettings(current, patch, now = Date.now()) {
  const base = normalizeHistorySettings(current, now);
  const input = isPlainObject(patch) ? patch : {};
  const notifications = isPlainObject(input.notifications) ? input.notifications : {};
  const retention = isPlainObject(input.retention) ? input.retention : {};

  return normalizeHistorySettings(
    {
      schemaVersion: HISTORY_SCHEMA_VERSION,
      monitoring: input.monitoring ?? base.monitoring,
      notifications: { ...base.notifications, ...notifications },
      retention: { ...base.retention, ...retention },
      updatedAt: now
    },
    now
  );
}

function defaultSummary(changes) {
  const summary = [];
  if (changes.ipv4 !== "unchanged") summary.push(`IPv4 ${changes.ipv4}`);
  if (changes.ipv6 !== "unchanged") summary.push(`IPv6 ${changes.ipv6}`);
  if (changes.isp !== "unchanged") summary.push(`ISP ${changes.isp}`);
  if (changes.asn !== "unchanged") summary.push(`ASN ${changes.asn}`);
  return summary;
}

export function normalizeHistoryRecord(raw, now = Date.now()) {
  if (!isPlainObject(raw)) return null;

  const id = cleanText(raw.id, 100);
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) return null;

  const recordedAt = normalizeTimestamp(raw.recordedAt, now);
  if (recordedAt === null) return null;

  const ipv4 = raw.ipv4 === null || raw.ipv4 === undefined ? null : raw.ipv4;
  const ipv6 = raw.ipv6 === null || raw.ipv6 === undefined ? null : raw.ipv6;
  if (ipv4 !== null && !isValidIPv4(ipv4)) return null;
  if (ipv6 !== null && !isValidIPv6(ipv6)) return null;
  if (!ipv4 && !ipv6) return null;

  const changes = normalizeChanges(raw.changes);
  const initial = raw.initial === true || raw.changeStatus === CHANGE_STATUS.INITIAL;
  const changeStatus = deriveChangeStatus(changes, { initial });
  if (!initial && changeStatus === CHANGE_STATUS.UNCHANGED) return null;

  const summary = Array.isArray(raw.changeSummary)
    ? raw.changeSummary
        .map((item) => cleanText(item, 300))
        .filter(Boolean)
        .slice(0, 12)
    : defaultSummary(changes);

  return {
    id,
    recordedAt,
    ipv4,
    ipv6,
    isp: cleanText(raw.isp),
    asn: cleanText(raw.asn, 64),
    initial,
    changes,
    changeStatus,
    changeSummary: summary
  };
}

function normalizeQueuedNotification(raw, now) {
  if (!isPlainObject(raw)) return null;

  const validEvents = new Set(Object.values(NOTIFICATION_EVENTS));
  const events = Array.isArray(raw.events)
    ? [...new Set(raw.events.filter((event) => validEvents.has(event)))].slice(0, 4)
    : [];
  const lines = Array.isArray(raw.lines)
    ? raw.lines.map((line) => cleanText(line, 300)).filter(Boolean).slice(0, 12)
    : [];
  const firstQueuedAt = normalizeTimestamp(raw.firstQueuedAt, now, { nullable: true });
  const lastQueuedAt = normalizeTimestamp(raw.lastQueuedAt, now, { nullable: true });

  if (events.length === 0 && lines.length === 0) return null;

  return {
    events,
    lines,
    lastRecordId: cleanText(raw.lastRecordId, 100),
    firstQueuedAt,
    lastQueuedAt
  };
}

export function normalizeNotificationState(raw, now = Date.now()) {
  const defaults = createDefaultNotificationState();
  if (!isPlainObject(raw)) return defaults;

  return {
    lastSignature: cleanText(raw.lastSignature, 200),
    lastNotifiedAt: normalizeTimestamp(raw.lastNotifiedAt, now, { nullable: true }),
    queued: normalizeQueuedNotification(raw.queued, now)
  };
}

/**
 * Counts consecutive confirmations that a previously known family is absent.
 * The counter is internal, additive state: history schema 1 data without it
 * remains readable and starts at zero.
 */
export function normalizePendingRemovals(raw) {
  const defaults = createDefaultPendingRemovals();
  if (!isPlainObject(raw)) return defaults;

  const count = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 0;
    return Math.min(REMOVAL_CONFIRMATIONS, Math.trunc(number));
  };

  return {
    ipv4: count(raw.ipv4),
    ipv6: count(raw.ipv6)
  };
}

/**
 * Validates the complete stored history object. A wrong schema or malformed
 * container is rejected; individual invalid records are dropped while valid
 * records remain usable.
 */
export function normalizeHistory(raw, now = Date.now()) {
  if (!isPlainObject(raw) || raw.schemaVersion !== HISTORY_SCHEMA_VERSION) return null;
  if (!Array.isArray(raw.records)) return null;

  const records = [];
  const ids = new Set();
  for (const item of raw.records) {
    const record = normalizeHistoryRecord(item, now);
    if (!record || ids.has(record.id)) continue;
    ids.add(record.id);
    records.push(record);
  }

  records.sort((left, right) => {
    if (right.recordedAt !== left.recordedAt) return right.recordedAt - left.recordedAt;
    return right.id.localeCompare(left.id);
  });

  return {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    records: records.slice(0, RETENTION_LIMITS.maxRecords),
    notificationState: normalizeNotificationState(raw.notificationState, now),
    pendingRemovals: normalizePendingRemovals(raw.pendingRemovals),
    updatedAt: normalizeTimestamp(raw.updatedAt, now, { nullable: true })
  };
}

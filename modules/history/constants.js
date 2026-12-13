"use strict";

/**
 * Persistent IP history and optional monitoring.
 *
 * History is deliberately local-only. Nothing in this module contacts a
 * network service; records are built from the existing address and
 * intelligence results.
 */
export const HISTORY_SCHEMA_VERSION = 1;
export const HISTORY_KEY = "ipHistory";
export const HISTORY_SETTINGS_KEY = "historySettings";
export const HISTORY_MAX_CLOCK_SKEW_MS = 5_000;

export const MONITOR_ALARM_NAME = "my-ip-monitor";
export const MONITOR_INTERVALS = Object.freeze([5, 15, 30, 60]);
export const MONITOR_MODES = Object.freeze(["manual", "5", "15", "30", "60"]);

export const DEFAULT_RETENTION = Object.freeze({
  maxRecords: 500,
  maxAgeDays: 90
});

export const RETENTION_LIMITS = Object.freeze({
  minRecords: 1,
  maxRecords: 2_000,
  minAgeDays: 1,
  maxAgeDays: 3_650
});

export const NOTIFICATION_ID = "my-ip-history";
export const NOTIFICATION_ALARM_NAME = "my-ip-notification";
export const NOTIFICATION_COOLDOWN_MS = 10 * 60 * 1000;
export const REMOVAL_CONFIRMATIONS = 2;

export const CHANGE_STATUS = Object.freeze({
  INITIAL: "initial",
  UNCHANGED: "unchanged",
  IPV4_CHANGED: "ipv4_changed",
  IPV6_CHANGED: "ipv6_changed",
  IPV6_UNAVAILABLE: "ipv6_unavailable",
  IPV4_UNAVAILABLE: "ipv4_unavailable",
  IPV6_AVAILABLE: "ipv6_available",
  IP_BOTH_CHANGED: "ip_both_changed",
  ISP_CHANGED: "isp_changed",
  ASN_CHANGED: "asn_changed",
  MULTIPLE_CHANGES: "multiple_changes"
});

export const NOTIFICATION_EVENTS = Object.freeze({
  IP_CHANGED: "ip_changed",
  IPV4_UNAVAILABLE: "ipv4_unavailable",
  IPV6_BECAME_AVAILABLE: "ipv6_became_available",
  ISP_CHANGED: "isp_changed"
});

export function createDefaultHistorySettings() {
  return {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    monitoring: "manual",
    notifications: {
      enabled: false,
      ipChanged: true,
      ipv4Unavailable: true,
      ipv6BecameAvailable: true,
      ispChanged: true
    },
    retention: { ...DEFAULT_RETENTION },
    updatedAt: null
  };
}

export function createDefaultNotificationState() {
  return {
    lastSignature: null,
    lastNotifiedAt: null,
    queued: null
  };
}

export function createDefaultPendingRemovals() {
  return { ipv4: 0, ipv6: 0 };
}

export function createEmptyHistory(now = Date.now) {
  return {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    records: [],
    notificationState: createDefaultNotificationState(),
    pendingRemovals: createDefaultPendingRemovals(),
    updatedAt: now()
  };
}

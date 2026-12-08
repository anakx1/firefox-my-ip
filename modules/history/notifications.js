"use strict";

import {
  NOTIFICATION_COOLDOWN_MS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_ID
} from "./constants.js";

const EVENT_LABELS = Object.freeze({
  [NOTIFICATION_EVENTS.IP_CHANGED]: "IP changed",
  [NOTIFICATION_EVENTS.IPV4_UNAVAILABLE]: "IPv4 unavailable",
  [NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE]: "IPv6 became available",
  [NOTIFICATION_EVENTS.ISP_CHANGED]: "ISP changed"
});

function enabled(settings, key) {
  return settings?.notifications?.enabled === true && settings.notifications[key] !== false;
}

/**
 * Chooses transition events, not steady-state observations. The initial record
 * never notifies, and an unchanged/error observation produces no events.
 */
export function selectNotificationEvents({ initial, changes, settings } = {}) {
  if (initial || !settings?.notifications?.enabled || !changes) return [];

  const events = [];
  const ipChanged = changes.ipv4 !== "unchanged" || changes.ipv6 !== "unchanged";
  if (ipChanged && enabled(settings, "ipChanged")) {
    events.push(NOTIFICATION_EVENTS.IP_CHANGED);
  }
  if (changes.ipv4 === "removed" && enabled(settings, "ipv4Unavailable")) {
    events.push(NOTIFICATION_EVENTS.IPV4_UNAVAILABLE);
  }
  if (changes.ipv6 === "added" && enabled(settings, "ipv6BecameAvailable")) {
    events.push(NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE);
  }
  // "added" means the previous provider value was unknown, not that the ISP
  // changed. Only a known-to-known difference is an ISP-change notification.
  if (changes.isp === "changed" && enabled(settings, "ispChanged")) {
    events.push(NOTIFICATION_EVENTS.ISP_CHANGED);
  }
  return [...new Set(events)];
}

function display(value, fallback = "Not available") {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback;
}

function changeLine(label, status, before, after) {
  if (status === "added") return `${label} added: ${display(after)}`;
  if (status === "removed") return `${label} unavailable (was ${display(before)})`;
  if (status === "changed") return `${label} changed: ${display(before)} → ${display(after)}`;
  return null;
}

export function buildNotificationPayload({ events, record, previous, changes }) {
  const lines = [];
  const add = (line) => {
    if (line && !lines.includes(line)) lines.push(line);
  };

  if (events.includes(NOTIFICATION_EVENTS.IP_CHANGED)) {
    if (!(events.includes(NOTIFICATION_EVENTS.IPV4_UNAVAILABLE) && changes?.ipv4 === "removed")) {
      add(changeLine("IPv4", changes?.ipv4, previous?.ipv4, record?.ipv4));
    }
    if (
      !(
        events.includes(NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE) &&
        changes?.ipv6 === "added"
      )
    ) {
      add(changeLine("IPv6", changes?.ipv6, previous?.ipv6, record?.ipv6));
    }
  }
  if (events.includes(NOTIFICATION_EVENTS.IPV4_UNAVAILABLE)) {
    add(`IPv4 is unavailable. IPv6: ${display(record?.ipv6)}`);
  }
  if (events.includes(NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE)) {
    add(`IPv6 became available: ${display(record?.ipv6)}`);
  }
  if (events.includes(NOTIFICATION_EVENTS.ISP_CHANGED)) {
    add(`ISP changed: ${display(previous?.isp)} → ${display(record?.isp)}`);
  }

  const title =
    events.length === 1
      ? EVENT_LABELS[events[0]] ?? "My IP changed"
      : "My IP network changes";

  return {
    title,
    message: (lines.join("\n") || "Network information changed.").slice(0, 600)
  };
}

export function createNotificationService({
  api,
  store,
  now = Date.now,
  cooldownMs = NOTIFICATION_COOLDOWN_MS,
  iconUrl = null,
  onError = () => {}
} = {}) {
  if (!store || typeof store.readHistory !== "function") {
    throw new TypeError("createNotificationService requires a history store");
  }

  const notifications = api?.notifications;
  const permissions = api?.permissions;

  async function permissionGranted() {
    if (typeof permissions?.contains !== "function") return true;
    try {
      return Boolean(await permissions.contains({ permissions: ["notifications"] }));
    } catch {
      return false;
    }
  }

  async function notify({ record, previous, changes, initial, settings } = {}) {
    const events = selectNotificationEvents({ initial, changes, settings });
    if (events.length === 0) return { sent: false, reason: "no_events", events };

    if (!notifications || typeof notifications.create !== "function") {
      return { sent: false, reason: "unsupported", events };
    }
    if (!(await permissionGranted())) {
      return { sent: false, reason: "permission_denied", events };
    }

    const read = await store.readHistory();
    const state = read.history.notificationState;
    if (state.lastSignature === record?.id) {
      return { sent: false, reason: "duplicate", events };
    }
    if (
      Number.isFinite(state.lastNotifiedAt) &&
      state.lastNotifiedAt > 0 &&
      now() - state.lastNotifiedAt < cooldownMs
    ) {
      return { sent: false, reason: "cooldown", events };
    }

    const payload = buildNotificationPayload({ events, record, previous, changes });
    const resolvedIcon =
      iconUrl ?? api?.runtime?.getURL?.("icons/ip-48.png") ?? null;
    if (!resolvedIcon) {
      return { sent: false, reason: "unsupported_icon", events };
    }

    try {
      await notifications.create(NOTIFICATION_ID, {
        type: "basic",
        iconUrl: resolvedIcon,
        title: payload.title,
        message: payload.message
      });
      await store.writeNotificationState({
        lastSignature: record.id,
        lastNotifiedAt: now()
      });
      return { sent: true, events, ...payload };
    } catch (error) {
      onError(error);
      return {
        sent: false,
        reason: "notification_error",
        events,
        error: { code: "NOTIFICATION_ERROR", message: "A notification could not be shown." }
      };
    }
  }

  return { notify };
}

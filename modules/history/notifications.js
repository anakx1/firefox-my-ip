"use strict";

import {
  NOTIFICATION_ALARM_NAME,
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

function mergeQueued(previous, events, payload, record, nowMs) {
  const lines = [...(previous?.lines ?? [])];
  for (const line of payload.message.split("\n")) {
    if (line && !lines.includes(line)) lines.push(line);
  }

  return {
    events: [...new Set([...(previous?.events ?? []), ...events])],
    lines: lines.slice(0, 12),
    lastRecordId: record?.id ?? previous?.lastRecordId ?? null,
    firstQueuedAt: previous?.firstQueuedAt ?? nowMs,
    lastQueuedAt: nowMs
  };
}

export function buildQueuedNotificationPayload(queued) {
  const events = Array.isArray(queued?.events) ? queued.events : [];
  const lines = Array.isArray(queued?.lines) ? queued.lines : [];
  return {
    title:
      events.length === 1
        ? EVENT_LABELS[events[0]] ?? "My IP changed"
        : "My IP network changes",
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
  const alarms = api?.alarms;
  const resolvedIcon = iconUrl ?? api?.runtime?.getURL?.("icons/ip-48.png") ?? null;
  let operation = Promise.resolve();

  function serialized(task) {
    const run = operation.then(task, task);
    operation = run.catch(() => {});
    return run;
  }

  async function permissionGranted() {
    if (typeof permissions?.contains !== "function") return true;
    try {
      return Boolean(await permissions.contains({ permissions: ["notifications"] }));
    } catch {
      return false;
    }
  }

  async function send(payload) {
    if (!notifications || typeof notifications.create !== "function") {
      return { sent: false, reason: "unsupported" };
    }
    if (!(await permissionGranted())) {
      return { sent: false, reason: "permission_denied" };
    }
    if (!resolvedIcon) {
      return { sent: false, reason: "unsupported_icon" };
    }

    try {
      await notifications.create(NOTIFICATION_ID, {
        type: "basic",
        iconUrl: resolvedIcon,
        title: payload.title,
        message: payload.message
      });
      return { sent: true };
    } catch (error) {
      onError(error);
      return {
        sent: false,
        reason: "notification_error",
        error: { code: "NOTIFICATION_ERROR", message: "A notification could not be shown." }
      };
    }
  }

  function coolingDown(state, nowMs) {
    return (
      Number.isFinite(state?.lastNotifiedAt) &&
      state.lastNotifiedAt > 0 &&
      nowMs - state.lastNotifiedAt < cooldownMs
    );
  }

  async function scheduleFlush(state) {
    if (!alarms || typeof alarms.create !== "function") return false;
    const last = Number(state?.lastNotifiedAt);
    const remaining =
      Number.isFinite(last) && last > 0 ? Math.max(0, cooldownMs - (now() - last)) : 0;
    const delayInMinutes = Math.max(1, Math.ceil(remaining / 60_000));
    try {
      await alarms.create(NOTIFICATION_ALARM_NAME, { delayInMinutes });
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  async function clearAlarm() {
    if (!alarms || typeof alarms.clear !== "function") return;
    try {
      await alarms.clear(NOTIFICATION_ALARM_NAME);
    } catch (error) {
      onError(error);
    }
  }

  async function writeState(state) {
    try {
      const write = await store.writeNotificationState(state);
      return write?.saved === false ? write?.error ?? { code: "STORAGE_ERROR" } : null;
    } catch (error) {
      onError(error);
      return { code: "STORAGE_ERROR" };
    }
  }

  async function notifyUnsafe({ record, previous, changes, initial, settings } = {}) {
    const events = selectNotificationEvents({ initial, changes, settings });
    if (events.length === 0) return { sent: false, reason: "no_events", events };

    if (!notifications || typeof notifications.create !== "function") {
      return { sent: false, reason: "unsupported", events };
    }
    if (!(await permissionGranted())) {
      return { sent: false, reason: "permission_denied", events };
    }
    if (!resolvedIcon) {
      return { sent: false, reason: "unsupported_icon", events };
    }

    const read = await store.readHistory();
    const state = read.history.notificationState;
    if (state.lastSignature === record?.id) {
      return { sent: false, reason: "duplicate", events };
    }
    if (record?.id && state.queued?.lastRecordId === record.id) {
      return { sent: false, reason: "duplicate", events };
    }

    const nowMs = now();
    const payload = buildNotificationPayload({ events, record, previous, changes });

    if (coolingDown(state, nowMs)) {
      const queued = mergeQueued(state.queued, events, payload, record, nowMs);
      const error = await writeState({ ...state, queued });
      if (error) {
        return { sent: false, reason: "storage_error", events, error };
      }
      const alarmScheduled = await scheduleFlush(state);
      return { sent: false, reason: "queued", events, queued: true, alarmScheduled };
    }

    // If an alarm was missed or unavailable, include everything queued during
    // the cooldown in the single summary that is sent now.
    const queued = state.queued
      ? mergeQueued(state.queued, events, payload, record, nowMs)
      : null;
    const finalEvents = queued?.events ?? events;
    const finalPayload = queued ? buildQueuedNotificationPayload(queued) : payload;

    const sent = await send(finalPayload);
    if (!sent.sent) return { ...sent, events: finalEvents };

    const error = await writeState({
      lastSignature: record?.id ?? null,
      lastNotifiedAt: nowMs,
      queued: null
    });
    if (error) return { sent: true, events: finalEvents, ...finalPayload, stateError: error };

    await clearAlarm();
    return { sent: true, events: finalEvents, ...finalPayload };
  }

  async function flushUnsafe() {
    const read = await store.readHistory();
    const state = read.history.notificationState;
    const queued = state.queued;
    if (!queued) return { sent: false, reason: "empty" };

    const nowMs = now();
    if (coolingDown(state, nowMs)) {
      const alarmScheduled = await scheduleFlush(state);
      return { sent: false, reason: "cooldown", alarmScheduled };
    }

    const payload = buildQueuedNotificationPayload(queued);
    const sent = await send(payload);
    if (!sent.sent) {
      if (sent.reason === "notification_error") await scheduleFlush(state);
      return { ...sent, events: queued.events };
    }

    const error = await writeState({
      lastSignature: queued.lastRecordId ?? null,
      lastNotifiedAt: nowMs,
      queued: null
    });
    if (error) {
      return { sent: true, queued: true, events: queued.events, ...payload, stateError: error };
    }

    await clearAlarm();
    return { sent: true, queued: true, events: queued.events, ...payload };
  }

  function install() {
    if (typeof alarms?.onAlarm?.addListener !== "function") return false;
    alarms.onAlarm.addListener((alarm) => {
      if (alarm?.name !== NOTIFICATION_ALARM_NAME) return;
      void flush();
    });
    return true;
  }

  function notify(options) {
    return serialized(() => notifyUnsafe(options));
  }

  function flush() {
    return serialized(flushUnsafe);
  }

  return { notify, flush, install };
}

"use strict";

import {
  MONITOR_ALARM_NAME,
  MONITOR_INTERVALS,
  MONITOR_MODES
} from "./constants.js";

export function monitoringPeriod(mode) {
  if (typeof mode === "number" && Number.isFinite(mode)) mode = String(mode);
  if (typeof mode !== "string") return null;
  const normalized = mode.trim().toLowerCase();
  if (!MONITOR_MODES.includes(normalized) || normalized === "manual") return null;
  const minutes = Number(normalized);
  return MONITOR_INTERVALS.includes(minutes) ? minutes : null;
}

/**
 * Owns the single monitoring alarm. Firefox events are registered at the top
 * level by the background page; no in-memory timer is used as a fallback.
 */
export function createMonitoring({ alarms, onAlarm, onError = () => {} } = {}) {
  const supported = Boolean(alarms && typeof alarms.create === "function");
  let running = false;

  async function sync(settings) {
    if (!supported) {
      return { supported: false, scheduled: false, period: null, error: null };
    }

    const period = monitoringPeriod(settings?.monitoring);
    try {
      if (!period) {
        if (typeof alarms.clear === "function") await alarms.clear(MONITOR_ALARM_NAME);
        return { supported: true, scheduled: false, period: null, error: null };
      }

      let existing = null;
      if (typeof alarms.get === "function") {
        existing = await alarms.get(MONITOR_ALARM_NAME);
      }
      if (existing?.periodInMinutes !== period) {
        if (typeof alarms.clear === "function") await alarms.clear(MONITOR_ALARM_NAME);
        await alarms.create(MONITOR_ALARM_NAME, {
          periodInMinutes: period,
          delayInMinutes: period
        });
      }

      return { supported: true, scheduled: true, period, error: null };
    } catch (error) {
      onError(error);
      return {
        supported: true,
        scheduled: false,
        period,
        error: { code: "MONITOR_ERROR", message: "Monitoring alarm could not be scheduled." }
      };
    }
  }

  async function trigger() {
    if (running) return { skipped: true, reason: "already_running" };
    running = true;
    try {
      return await onAlarm?.();
    } catch (error) {
      onError(error);
      return {
        skipped: false,
        error: { code: "MONITOR_ERROR", message: "The monitoring check failed." }
      };
    } finally {
      running = false;
    }
  }

  function install() {
    if (typeof alarms?.onAlarm?.addListener !== "function") return false;
    alarms.onAlarm.addListener((alarm) => {
      if (alarm?.name !== MONITOR_ALARM_NAME) return;
      void trigger();
    });
    return true;
  }

  return { supported, sync, trigger, install };
}

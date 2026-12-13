"use strict";

import {
  HISTORY_SETTINGS_KEY
} from "../modules/history/constants.js";
import { mergeHistorySettings } from "../modules/history/schema.js";
import { createHistoryRecorder } from "../modules/history/recorder.js";
import { createHistoryStore } from "../modules/history/store.js";
import { createMonitoring, monitoringPeriod } from "../modules/history/monitoring.js";
import { createNotificationService } from "../modules/history/notifications.js";

/**
 * Wires history recording, settings and alarms into the existing background
 * request manager. History failures never prevent an address result from
 * reaching the popup.
 */
export function createHistoryService({
  area,
  getResult,
  api = globalThis.browser ?? globalThis.chrome,
  now = Date.now,
  onError = () => {},
  generateId,
  onIpChange = null
} = {}) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    throw new TypeError("createHistoryService requires a storage area");
  }
  if (typeof getResult !== "function") {
    throw new TypeError("createHistoryService requires a getResult function");
  }

  const store = createHistoryStore({ area, now, onError });
  const recorder = createHistoryRecorder({ store, now, generateId });
  const notifications = createNotificationService({
    api,
    store,
    now,
    iconUrl: api?.runtime?.getURL?.("icons/ip-48.png") ?? null,
    onError
  });
  const monitoring = createMonitoring({
    alarms: api?.alarms,
    onAlarm: () => monitorOnce(),
    now,
    onError
  });

  let initialized = false;

  async function observe(result, meta) {
    const outcome = await recorder.record(result, meta);
    if (outcome.recorded && outcome.previous) {
      const settingsRead = await store.readSettings();
      outcome.notification = settingsRead.error
        ? { sent: false, reason: "storage_error", error: settingsRead.error }
        : await notifications.notify({
            record: outcome.record,
            previous: outcome.previous,
            changes: outcome.comparison?.changes,
            initial: false,
            settings: settingsRead.settings
          });

      if (typeof onIpChange === "function") {
        try {
          outcome.webhook = await onIpChange({
            record: outcome.record,
            previous: outcome.previous,
            changes: outcome.comparison?.changes
          });
        } catch (error) {
          onError(error);
          outcome.webhook = {
            sent: false,
            reason: "delivery_error"
          };
        }
      }
    }
    return outcome;
  }

  async function getResultWithHistory(options = {}) {
    const output = await getResult(options);
    if (options?.recordHistory === false) {
      return {
        ...output,
        meta: {
          ...(output?.meta && typeof output.meta === "object" ? output.meta : {}),
          history: {
            recorded: false,
            reason: "disabled",
            error: null
          }
        }
      };
    }

    let history;
    try {
      history = await observe(output?.result, output?.meta);
    } catch (error) {
      onError(error);
      history = {
        recorded: false,
        reason: "history_error",
        error: { code: "STORAGE_ERROR", message: "IP history could not be updated." }
      };
    }

    return {
      ...output,
      meta: {
        ...(output?.meta && typeof output.meta === "object" ? output.meta : {}),
        history: {
          recorded: history.recorded === true,
          reason: history.reason ?? null,
          error: history.error ?? null
        }
      }
    };
  }

  async function monitorOnce() {
    const settingsRead = await store.readSettings();
    if (settingsRead.error) {
      return { checked: false, reason: "storage_error", error: settingsRead.error };
    }
    if (monitoringPeriod(settingsRead.settings.monitoring) === null) {
      await monitoring.sync(settingsRead.settings);
      return { checked: false, reason: "manual" };
    }

    try {
      // Scheduled checks need a fresh address but should not force every
      // intelligence provider. The IP-keyed intelligence cache is reused while
      // fresh and naturally refetched when the address changes or it expires.
      const output = await getResult({ forceAddress: true });
      const history = await observe(output?.result, output?.meta);
      return {
        checked: true,
        recorded: history.recorded === true,
        reason: history.reason ?? null,
        error: history.error ?? null
      };
    } catch (error) {
      onError(error);
      return {
        checked: false,
        error: { code: "MONITOR_ERROR", message: "The monitoring lookup failed." }
      };
    }
  }

  async function init() {
    const settingsRead = await store.readSettings();
    if (settingsRead.error) {
      return {
        settings: settingsRead.settings,
        monitor: {
          supported: monitoring.supported,
          scheduled: false,
          period: null,
          error: settingsRead.error
        }
      };
    }
    const monitor = await monitoring.sync(settingsRead.settings);
    await store.prune(settingsRead.settings.retention);
    await notifications.flush();
    initialized = true;
    return { settings: settingsRead.settings, monitor };
  }

  async function list() {
    const historyRead = await store.readHistory();
    const settingsRead = await store.readSettings();
    return {
      records: historyRead.history.records,
      settings: settingsRead.settings,
      monitoringSupported: monitoring.supported,
      initialized,
      error: historyRead.error ?? settingsRead.error ?? null
    };
  }

  async function getSettings() {
    const settingsRead = await store.readSettings();
    return {
      settings: settingsRead.settings,
      monitoringSupported: monitoring.supported,
      initialized,
      error: settingsRead.error ?? null
    };
  }

  async function setSettings(patch) {
    const current = await store.readSettings();
    if (current.error) {
      return {
        settings: current.settings,
        monitoring: null,
        error: current.error
      };
    }
    const merged = mergeHistorySettings(current.settings, patch, now());
    const written = await store.writeSettings(merged);
    if (!written.settings) {
      return {
        settings: current.settings,
        monitoring: null,
        error: written.error
      };
    }

    await store.prune(written.settings.retention);
    const monitor = await monitoring.sync(written.settings);
    return {
      settings: written.settings,
      monitoring: monitor,
      error: null
    };
  }

  async function clearHistory() {
    return store.clearHistory();
  }

  async function deleteRecords(ids) {
    return store.deleteRecords(ids);
  }

  async function importRecords(records) {
    const settingsRead = await store.readSettings();
    const result = await store.importRecords(records, {
      retention: settingsRead.settings.retention
    });
    return {
      ...result,
      settingsError: settingsRead.error ?? null
    };
  }

  function install() {
    monitoring.install();
    notifications.install();
    api?.runtime?.onStartup?.addListener(() => {
      void init();
    });
    api?.runtime?.onInstalled?.addListener(() => {
      void init();
    });
    api?.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName === "local" && changes?.[HISTORY_SETTINGS_KEY]) {
        void init();
      }
    });
  }

  return {
    install,
    init,
    getResult: getResultWithHistory,
    monitorOnce,
    list,
    getSettings,
    setSettings,
    clearHistory,
    deleteRecords,
    importRecords
  };
}

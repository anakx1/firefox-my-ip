"use strict";

import { readPreferences as readStoredPreferences } from "../modules/settings/store.js";
import { evaluateWatchdog, mismatchKey } from "../modules/watchdog/check.js";
import {
  WATCHDOG_BADGE_DEFAULT_COLOR,
  WATCHDOG_BADGE_MISMATCH_COLOR,
  WATCHDOG_NOTIFICATION_ID,
  WATCHDOG_STATE_KEY
} from "../modules/watchdog/constants.js";

function defaultState() {
  return { lastMismatchKey: null, lastNotifiedAt: null };
}

function normalizeState(raw) {
  return {
    lastMismatchKey:
      typeof raw?.lastMismatchKey === "string" && raw.lastMismatchKey !== ""
        ? raw.lastMismatchKey
        : null,
    lastNotifiedAt:
      Number.isFinite(Number(raw?.lastNotifiedAt)) && Number(raw.lastNotifiedAt) > 0
        ? Number(raw.lastNotifiedAt)
        : null
  };
}

function mismatchLine(mismatch) {
  return mismatch.field === "country"
    ? `Expected country ${mismatch.expected}, found ${mismatch.actual}.`
    : `Expected ASN ${mismatch.expected}, found ${mismatch.actual}.`;
}

export function buildWatchdogNotification(evaluation) {
  const lines = (evaluation?.mismatches ?? []).map(mismatchLine);
  return {
    title: "My IP network check mismatch",
    message: `${lines.join("\n")}\nThis is a periodic check, not a kill switch.`.slice(0, 600)
  };
}

/**
 * Applies the expected-network check to a completed address/intelligence
 * result. Badge and notification failures are reported through `onError` but
 * never change or delay the address result beyond the awaited bookkeeping.
 */
export function createWatchdogService({
  area,
  api = globalThis.browser ?? globalThis.chrome,
  readPreferences = readStoredPreferences,
  now = Date.now,
  onError = () => {}
} = {}) {
  const action = api?.action ?? api?.browserAction ?? null;
  const notifications = api?.notifications;
  const permissions = api?.permissions;
  const iconUrl = api?.runtime?.getURL?.("icons/ip-48.png") ?? null;
  let operation = Promise.resolve();

  function serialized(task) {
    const run = operation.then(task, task);
    operation = run.catch(() => {});
    return run;
  }

  async function readState() {
    if (!area || typeof area.get !== "function") return defaultState();
    try {
      const data = await area.get(WATCHDOG_STATE_KEY);
      return normalizeState(data?.[WATCHDOG_STATE_KEY]);
    } catch (error) {
      onError(error);
      return defaultState();
    }
  }

  async function writeState(state) {
    if (!area || typeof area.set !== "function") return false;
    try {
      await area.set({ [WATCHDOG_STATE_KEY]: normalizeState(state) });
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  async function updateBadge(evaluation) {
    if (!action || typeof action.setBadgeText !== "function") {
      return { supported: false, text: "", color: null };
    }

    const text = evaluation?.countryCode ?? "";
    const color =
      evaluation?.status === "mismatch"
        ? WATCHDOG_BADGE_MISMATCH_COLOR
        : WATCHDOG_BADGE_DEFAULT_COLOR;

    try {
      await action.setBadgeText({ text });
      if (typeof action.setBadgeBackgroundColor === "function") {
        await action.setBadgeBackgroundColor({ color });
      }
      return { supported: true, text, color };
    } catch (error) {
      onError(error);
      return { supported: true, text, color, error: true };
    }
  }

  async function permissionGranted() {
    if (typeof permissions?.contains !== "function") return true;
    try {
      return Boolean(await permissions.contains({ permissions: ["notifications"] }));
    } catch {
      return false;
    }
  }

  async function sendNotification(evaluation) {
    if (!notifications || typeof notifications.create !== "function") {
      return { sent: false, reason: "unsupported" };
    }
    if (!(await permissionGranted())) {
      return { sent: false, reason: "permission_denied" };
    }
    if (!iconUrl) {
      return { sent: false, reason: "unsupported_icon" };
    }

    try {
      await notifications.create(WATCHDOG_NOTIFICATION_ID, {
        type: "basic",
        iconUrl,
        ...buildWatchdogNotification(evaluation)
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

  async function updateNotificationState(evaluation) {
    const key = mismatchKey(evaluation);
    const state = await readState();

    if (!key) {
      // Unknown results leave a previous mismatch key in place, so a provider
      // outage does not cause the same mismatch to notify again afterwards.
      if (evaluation?.status === "unknown") {
        return { sent: false, reason: "unknown" };
      }
      if (state.lastMismatchKey !== null) {
        await writeState({ lastMismatchKey: null, lastNotifiedAt: state.lastNotifiedAt });
      }
      return { sent: false, reason: "not_mismatch" };
    }

    if (state.lastMismatchKey === key) {
      return { sent: false, reason: "already_notified", key };
    }

    const sent = await sendNotification(evaluation);
    if (sent.sent) {
      await writeState({ lastMismatchKey: key, lastNotifiedAt: now() });
    }
    return { ...sent, key };
  }

  async function observeUnsafe(output, options = {}) {
    if (options?.includeIntelligence === false) return output;

    const preferences = await readPreferences({
      area,
      onError
    });
    const evaluation = evaluateWatchdog({
      settings: preferences?.watchdog,
      intelligence: output?.result?.intelligence
    });
    const badge = await updateBadge(evaluation);
    const notification = await updateNotificationState(evaluation);

    return {
      ...output,
      meta: {
        ...(output?.meta && typeof output.meta === "object" ? output.meta : {}),
        watchdog: { ...evaluation, badge, notification }
      }
    };
  }

  function observe(output, options = {}) {
    return serialized(async () => {
      try {
        return await observeUnsafe(output, options);
      } catch (error) {
        onError(error);
        return output;
      }
    });
  }

  return { observe, evaluate: (result, settings) =>
    evaluateWatchdog({ settings, intelligence: result?.intelligence }) };
}

"use strict";

import { readPreferences } from "../modules/settings/store.js";
import {
  WEBHOOK_SENDING_APPROVED,
  buildWebhookPreview,
  buildWebhookPayload,
  deliverWebhook,
  isConfirmedIpChange,
  normalizeWebhookSettings,
  webhookOriginPattern
} from "../modules/webhook/webhook.js";

/**
 * Sends an opt-in webhook after the recorder has already confirmed an IP
 * change. Delivery is gated by WEBHOOK_SENDING_APPROVED until the data
 * collection permission change is approved. Only the endpoint hostname is used
 * for the permission check; the URL and token are never logged or exported.
 */
export function createWebhookService({
  area,
  api = globalThis.browser ?? globalThis.chrome,
  now = Date.now,
  fetchImpl = globalThis.fetch,
  approved = WEBHOOK_SENDING_APPROVED,
  onError = () => {}
} = {}) {
  function safeError() {
    return { code: "WEBHOOK_ERROR", message: "The webhook could not be delivered." };
  }

  async function readSettings() {
    const preferences = await readPreferences({
      area,
      onError: () => {}
    });
    return normalizeWebhookSettings(preferences.webhook);
  }

  async function onIpChange({ record, previous, changes } = {}) {
    if (!approved) {
      return { sent: false, reason: "approval_required", attempts: 0 };
    }
    if (!isConfirmedIpChange(changes)) {
      return { sent: false, reason: "not_ip_change", attempts: 0 };
    }

    const settings = await readSettings();
    if (!settings.enabled || !settings.url) {
      return { sent: false, reason: "disabled", attempts: 0 };
    }

    const origin = webhookOriginPattern(settings.url);
    if (!origin) {
      return { sent: false, reason: "invalid_url", attempts: 0 };
    }

    let granted = true;
    if (api?.permissions?.contains) {
      try {
        granted = Boolean(await api.permissions.contains({ origins: [origin] }));
      } catch {
        granted = false;
      }
    }
    if (!granted) {
      return { sent: false, reason: "permission", attempts: 0 };
    }

    const payload = buildWebhookPayload({ record, previous, changes });
    if (!payload) {
      return { sent: false, reason: "invalid_payload", attempts: 0 };
    }

    const result = await deliverWebhook({
      url: settings.url,
      token: settings.token,
      payload,
      fetchImpl
    });
    if (!result.sent) {
      onError(safeError());
    }
    return result;
  }

  async function test() {
    if (!approved) {
      return { sent: false, reason: "approval_required", attempts: 0 };
    }
    const settings = await readSettings();
    if (!settings.url) {
      return { sent: false, reason: "unconfigured", attempts: 0 };
    }
    const origin = webhookOriginPattern(settings.url);
    if (!origin) {
      return { sent: false, reason: "invalid_url", attempts: 0 };
    }
    if (api?.permissions?.contains) {
      let granted = false;
      try {
        granted = Boolean(await api.permissions.contains({ origins: [origin] }));
      } catch {
        granted = false;
      }
      if (!granted) return { sent: false, reason: "permission", attempts: 0 };
    }

    const result = await deliverWebhook({
      url: settings.url,
      token: settings.token,
      payload: {
        ...buildWebhookPreview(now()),
        event: "webhook_test"
      },
      fetchImpl
    });
    if (!result.sent) onError(safeError());
    return result;
  }

  return { onIpChange, test };
}

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createWebhookService } from "../background/webhook-service.js";
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_SENDING_APPROVED,
  buildWebhookPayload,
  buildWebhookPreview,
  createDefaultWebhookSettings,
  deliverWebhook,
  describeWebhookSettings,
  isConfirmedIpChange,
  normalizeWebhookSettings,
  normalizeWebhookUrl,
  webhookOriginPattern
} from "../modules/webhook/webhook.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const START = 1_700_000_000_000;
const URL_VALUE = "https://hooks.example.test/my-ip?token=abc";
const TOKEN = "super-secret-token";

function record(overrides = {}) {
  return {
    id: "hist-2",
    recordedAt: START,
    ipv4: "198.51.100.42",
    ipv6: null,
    isp: "Example ISP",
    asn: "AS64500",
    changeSummary: ["IPv4 changed: 203.0.113.7 → 198.51.100.42"],
    ...overrides
  };
}

function previous(overrides = {}) {
  return {
    ipv4: "203.0.113.7",
    ipv6: null,
    isp: "Example ISP",
    asn: "AS64500",
    ...overrides
  };
}

test("webhook settings default to off and only accept credential-free HTTPS URLs", () => {
  assert.deepEqual(createDefaultWebhookSettings(), { enabled: false, url: "", token: "" });
  assert.equal(WEBHOOK_SENDING_APPROVED, false);
  assert.equal(normalizeWebhookUrl(URL_VALUE), URL_VALUE);
  assert.equal(normalizeWebhookUrl("http://example.test/hook"), "");
  assert.equal(normalizeWebhookUrl("https://user:pass@example.test/hook"), "");
  assert.equal(normalizeWebhookUrl("ftp://example.test/hook"), "");
  assert.equal(normalizeWebhookUrl("not a url"), "");

  assert.deepEqual(
    normalizeWebhookSettings({ enabled: true, url: "http://example.test", token: "x" }),
    { enabled: false, url: "", token: "x" }
  );
  assert.deepEqual(normalizeWebhookSettings({ enabled: true, url: URL_VALUE, token: TOKEN }), {
    enabled: true,
    url: URL_VALUE,
    token: TOKEN
  });
  assert.equal(webhookOriginPattern(URL_VALUE), "https://hooks.example.test/*");
  assert.deepEqual(describeWebhookSettings({ enabled: true, url: URL_VALUE, token: TOKEN }), {
    enabled: true,
    configured: true,
    tokenConfigured: true
  });
  assert.equal(
    JSON.stringify(describeWebhookSettings({ enabled: true, url: URL_VALUE, token: TOKEN })).includes(
      "hooks.example"
    ),
    false
  );
});

test("payloads contain only bounded change data and never the endpoint or token", () => {
  assert.equal(isConfirmedIpChange({ ipv4: "changed", ipv6: "unchanged" }), true);
  assert.equal(isConfirmedIpChange({ ipv4: "added", ipv6: "unchanged" }), true);
  assert.equal(isConfirmedIpChange({ ipv4: "removed", ipv6: "unchanged" }), true);
  assert.equal(isConfirmedIpChange({ ipv4: "unchanged", ipv6: "unchanged" }), false);

  const payload = buildWebhookPayload({
    record: record(),
    previous: previous(),
    changes: { ipv4: "changed", ipv6: "unchanged" }
  });
  const text = JSON.stringify(payload);
  assert.equal(payload.event, "ip_changed");
  assert.equal(payload.previous.ipv4, "203.0.113.7");
  assert.equal(payload.current.ipv4, "198.51.100.42");
  assert.equal(payload.changes.ipv4, "changed");
  assert.match(payload.observedAt, /^2023-/);
  assert.equal(text.includes(URL_VALUE), false);
  assert.equal(text.includes(TOKEN), false);

  const preview = buildWebhookPreview(START);
  assert.equal(preview.event, "ip_changed");
  assert.equal(preview.current.ipv4, "198.51.100.42");
});

test("delivery retries only transient failures and never returns the URL or token", async () => {
  const calls = [];
  const slept = [];
  const responses = [
    { ok: false, status: 500 },
    { ok: false, status: 429 },
    { ok: true, status: 204 }
  ];
  const result = await deliverWebhook({
    url: URL_VALUE,
    token: TOKEN,
    payload: { event: "ip_changed" },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return responses.shift();
    },
    sleep: async (ms) => slept.push(ms)
  });

  assert.deepEqual(result, { sent: true, attempts: 3, status: 204, reason: null });
  assert.equal(calls.length, WEBHOOK_MAX_ATTEMPTS);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(JSON.stringify(result).includes(URL_VALUE), false);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
  assert.deepEqual(slept, [400, 800]);
});

test("a permanent client error is not retried", async () => {
  let calls = 0;
  const result = await deliverWebhook({
    url: URL_VALUE,
    payload: { event: "ip_changed" },
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status: 400 };
    },
    sleep: async () => {}
  });
  assert.deepEqual(result, { sent: false, attempts: 1, status: 400, reason: "http" });
  assert.equal(calls, 1);
});

test("network failures exhaust the bounded retry count", async () => {
  let calls = 0;
  const result = await deliverWebhook({
    url: URL_VALUE,
    payload: { event: "ip_changed" },
    attempts: 9,
    fetchImpl: async () => {
      calls += 1;
      throw new Error(`network failure at ${URL_VALUE}`);
    },
    sleep: async () => {}
  });
  assert.deepEqual(result, { sent: false, attempts: 5, status: null, reason: "retry_exhausted" });
  assert.equal(calls, 5);
  assert.equal(JSON.stringify(result).includes(URL_VALUE), false);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
});

function webhookArea() {
  return createFakeArea({
    settings: {
      schemaVersion: 1,
      webhook: { enabled: true, url: URL_VALUE, token: TOKEN }
    }
  });
}

test("the service stays inert while approval is closed", async () => {
  let calls = 0;
  const service = createWebhookService({
    area: webhookArea(),
    api: { permissions: { contains: async () => true } },
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 204 };
    }
  });
  const result = await service.onIpChange({
    record: record(),
    previous: previous(),
    changes: { ipv4: "changed", ipv6: "unchanged" }
  });
  assert.deepEqual(result, { sent: false, reason: "approval_required", attempts: 0 });
  assert.equal(calls, 0);
  assert.equal((await service.test()).reason, "approval_required");
  assert.equal(calls, 0);
});

test("an approved service checks the single-host permission and posts a confirmed change", async () => {
  const calls = [];
  const permissionOrigins = [];
  const service = createWebhookService({
    area: webhookArea(),
    approved: true,
    api: {
      permissions: {
        contains: async ({ origins }) => {
          permissionOrigins.push(origins);
          return true;
        }
      }
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200 };
    }
  });

  const result = await service.onIpChange({
    record: record(),
    previous: previous(),
    changes: { ipv4: "changed", ipv6: "unchanged" }
  });
  assert.equal(result.sent, true);
  assert.deepEqual(permissionOrigins, [["https://hooks.example.test/*"]]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(JSON.parse(calls[0].options.body).event, "ip_changed");

  const providerOnly = await service.onIpChange({
    record: record(),
    previous: previous(),
    changes: { ipv4: "unchanged", ipv6: "unchanged", isp: "changed" }
  });
  assert.equal(providerOnly.reason, "not_ip_change");
  assert.equal(calls.length, 1);
});

test("permission denial and the disabled flag suppress delivery", async () => {
  let calls = 0;
  const denied = createWebhookService({
    area: webhookArea(),
    approved: true,
    api: { permissions: { contains: async () => false } },
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 204 };
    }
  });
  const deniedResult = await denied.onIpChange({
    record: record(),
    previous: previous(),
    changes: { ipv4: "changed" }
  });
  assert.equal(deniedResult.reason, "permission");
  assert.equal(calls, 0);

  const area = createFakeArea({
    settings: {
      schemaVersion: 1,
      webhook: { enabled: false, url: URL_VALUE, token: TOKEN }
    }
  });
  const disabled = createWebhookService({
    area,
    approved: true,
    api: { permissions: { contains: async () => true } },
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 204 };
    }
  });
  assert.equal(
    (
      await disabled.onIpChange({
        record: record(),
        previous: previous(),
        changes: { ipv4: "changed" }
      })
    ).reason,
    "disabled"
  );
  assert.equal(calls, 0);
});

test("settings expose the webhook controls, payload preview and approval gate", () => {
  const html = readFileSync(join(root, "settings/settings.html"), "utf8");
  const js = readFileSync(join(root, "settings/settings.js"), "utf8");
  for (const id of [
    "webhook-title",
    "webhook-state",
    "webhook-enabled",
    "webhook-url",
    "webhook-token",
    "webhook-preview-button",
    "webhook-test",
    "webhook-status",
    "webhook-preview",
    "webhook-note"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /Approval required/i);
  assert.match(html, /never included in history exports or logs/i);
  assert.match(js, /WEBHOOK_SENDING_APPROVED/);
  assert.match(js, /buildWebhookPreview/);
  assert.match(js, /permissionsRequest|permissions\.request/);
});

"use strict";

/**
 * Webhook delivery is implemented but deliberately gated until the proposed
 * data-collection permission change is approved. Flipping this constant must
 * be paired with the manifest/data-collection update and a new review.
 */
export const WEBHOOK_SENDING_APPROVED = false;
export const WEBHOOK_MAX_ATTEMPTS = 3;
export const WEBHOOK_TIMEOUT_MS = 5_000;
const MAX_URL_LENGTH = 2_048;
const MAX_TOKEN_LENGTH = 512;

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanNullable(value, maxLength = 200) {
  const cleaned = cleanText(value, maxLength);
  return cleaned === "" ? null : cleaned;
}

export function createDefaultWebhookSettings() {
  return { enabled: false, url: "", token: "" };
}

/**
 * Accepts only credential-free HTTPS URLs. Query strings are allowed because
 * some webhook providers use them as secrets; they are stored locally and are
 * never added to exports or log messages.
 */
export function normalizeWebhookUrl(value) {
  const text = cleanText(value, MAX_URL_LENGTH);
  if (text === "") return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return "";
  return url.toString();
}

export function normalizeWebhookSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return createDefaultWebhookSettings();
  }
  const url = normalizeWebhookUrl(raw.url);
  const token = cleanText(raw.token, MAX_TOKEN_LENGTH);
  return {
    // Stored intent is preserved so approval can be flipped without losing the
    // configuration. WEBHOOK_SENDING_APPROVED still gates every send path.
    enabled: raw.enabled === true && url !== "",
    url,
    token
  };
}

export function webhookOriginPattern(url) {
  const normalized = normalizeWebhookUrl(url);
  if (!normalized) return null;
  const hostname = new URL(normalized).hostname.toLowerCase();
  return hostname ? `https://${hostname}/*` : null;
}

/**
 * Non-secret summary for UI and diagnostics. It intentionally omits the URL
 * and token entirely; callers must never send this through console logging.
 */
export function describeWebhookSettings(settings) {
  const normalized = normalizeWebhookSettings(settings);
  return {
    enabled: normalized.enabled,
    configured: normalized.url !== "",
    tokenConfigured: normalized.token !== ""
  };
}

export function isConfirmedIpChange(changes) {
  return ["ipv4", "ipv6"].some((field) =>
    ["added", "removed", "changed"].includes(changes?.[field])
  );
}

function addressSnapshot(record) {
  return {
    ipv4: cleanNullable(record?.ipv4, 45),
    ipv6: cleanNullable(record?.ipv6, 45),
    isp: cleanNullable(record?.isp, 200),
    asn: cleanNullable(record?.asn, 32)
  };
}

export function buildWebhookPayload({ record, previous, changes } = {}) {
  if (!record || typeof record !== "object") return null;
  const timestamp = Number(record.recordedAt);
  return {
    schemaVersion: 1,
    event: "ip_changed",
    observedAt:
      Number.isFinite(timestamp) && timestamp > 0
        ? new Date(timestamp).toISOString()
        : new Date(0).toISOString(),
    previous: addressSnapshot(previous),
    current: addressSnapshot(record),
    changes: {
      ipv4: cleanNullable(changes?.ipv4, 16) ?? "unchanged",
      ipv6: cleanNullable(changes?.ipv6, 16) ?? "unchanged"
    },
    changeSummary: Array.isArray(record.changeSummary)
      ? record.changeSummary.map((line) => cleanText(line, 200)).filter(Boolean).slice(0, 8)
      : []
  };
}

export function buildWebhookPreview(now = Date.now()) {
  return buildWebhookPayload({
    previous: {
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::7",
      isp: "Example ISP",
      asn: "AS64500"
    },
    record: {
      recordedAt: now,
      ipv4: "198.51.100.42",
      ipv6: "2001:db8::42",
      isp: "Example ISP",
      asn: "AS64500",
      changeSummary: [
        "IPv4 changed: 203.0.113.7 → 198.51.100.42",
        "IPv6 changed: 2001:db8::7 → 2001:db8::42"
      ]
    },
    changes: { ipv4: "changed", ipv6: "changed" }
  });
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends one payload with bounded retries. Only network failures, 408, 425, 429
 * and 5xx responses are retried. The URL and token are never included in the
 * returned result, so callers can surface it safely.
 */
export async function deliverWebhook({
  url,
  token = "",
  payload,
  fetchImpl = globalThis.fetch,
  attempts = WEBHOOK_MAX_ATTEMPTS,
  timeoutMs = WEBHOOK_TIMEOUT_MS,
  sleep = defaultSleep
} = {}) {
  const normalized = normalizeWebhookUrl(url);
  if (!normalized) return { sent: false, attempts: 0, status: null, reason: "invalid_url" };
  if (typeof fetchImpl !== "function") {
    return { sent: false, attempts: 0, status: null, reason: "fetch_unavailable" };
  }
  if (!payload || typeof payload !== "object") {
    return { sent: false, attempts: 0, status: null, reason: "invalid_payload" };
  }

  const limit = Math.min(5, Math.max(1, Number.isFinite(Number(attempts)) ? Number(attempts) : WEBHOOK_MAX_ATTEMPTS));
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json"
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let status = null;
  for (let attempt = 1; attempt <= limit; attempt += 1) {
    let timer = null;
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    if (controller) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
      const response = await fetchImpl(normalized, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        credentials: "omit",
        referrerPolicy: "no-referrer",
        ...(controller ? { signal: controller.signal } : {})
      });
      status = Number(response?.status) || null;
      if (response?.ok) {
        return { sent: true, attempts: attempt, status, reason: null };
      }
      const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
      if (!retryable) {
        return { sent: false, attempts: attempt, status, reason: "http" };
      }
    } catch {
      status = null;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }

    if (attempt < limit) await sleep(400 * attempt);
  }

  return { sent: false, attempts: limit, status, reason: "retry_exhausted" };
}

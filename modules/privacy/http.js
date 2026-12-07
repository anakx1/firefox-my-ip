"use strict";

import { createAbortScope } from "../diagnostics/probe.js";

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_CHARS = 200_000;

export const HTTP_STATUS = Object.freeze({
  OK: "ok",
  HTTP_ERROR: "http_error",
  TIMEOUT: "timeout",
  NETWORK_ERROR: "network_error",
  INVALID_RESPONSE: "invalid_response",
  CANCELLED: "cancelled"
});

const STATUS_MESSAGES = Object.freeze({
  [HTTP_STATUS.HTTP_ERROR]: "The provider returned an HTTP error.",
  [HTTP_STATUS.TIMEOUT]: "The provider did not respond in time.",
  [HTTP_STATUS.NETWORK_ERROR]: "Could not reach the provider.",
  [HTTP_STATUS.INVALID_RESPONSE]: "The provider returned an unexpected response.",
  [HTTP_STATUS.CANCELLED]: "The request was cancelled."
});

function errorInfo(status, message = STATUS_MESSAGES[status]) {
  return { code: status.toUpperCase(), message };
}

function failed(status, startedAt, httpStatus, message, now) {
  return {
    ok: false,
    status,
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    elapsedMs: Math.max(0, now() - startedAt),
    text: null,
    data: null,
    error: errorInfo(status, message)
  };
}

/**
 * Fetches a small text/JSON response with an abort-aware timeout. This is
 * intentionally separate from the diagnostics probe because privacy providers
 * need request headers and a parsed response body.
 */
export async function fetchText({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
  headers,
  maxChars = DEFAULT_MAX_CHARS,
  now = Date.now
} = {}) {
  if (typeof url !== "string" || url.trim() === "") {
    return {
      ok: false,
      status: HTTP_STATUS.INVALID_RESPONSE,
      httpStatus: null,
      elapsedMs: 0,
      text: null,
      data: null,
      error: errorInfo(HTTP_STATUS.INVALID_RESPONSE, "No endpoint URL was provided.")
    };
  }

  if (signal?.aborted) {
    return {
      ok: false,
      status: HTTP_STATUS.CANCELLED,
      httpStatus: null,
      elapsedMs: 0,
      text: null,
      data: null,
      error: errorInfo(HTTP_STATUS.CANCELLED)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      status: HTTP_STATUS.NETWORK_ERROR,
      httpStatus: null,
      elapsedMs: 0,
      text: null,
      data: null,
      error: errorInfo(HTTP_STATUS.NETWORK_ERROR)
    };
  }

  const startedAt = now();
  const scope = createAbortScope(signal, timeoutMs);

  try {
    const response = await fetchImpl(url, {
      cache: "no-store",
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: headers && typeof headers === "object" ? headers : undefined,
      signal: scope.signal
    });

    if (!response || typeof response.ok !== "boolean") {
      return failed(
        HTTP_STATUS.INVALID_RESPONSE,
        startedAt,
        null,
        STATUS_MESSAGES[HTTP_STATUS.INVALID_RESPONSE],
        now
      );
    }

    if (!response.ok) {
      const status = response.status;
      return failed(
        HTTP_STATUS.HTTP_ERROR,
        startedAt,
        status,
        `The provider returned HTTP ${Number.isFinite(status) ? status : "error"}.`,
        now
      );
    }

    if (typeof response.text !== "function") {
      return failed(
        HTTP_STATUS.INVALID_RESPONSE,
        startedAt,
        response.status,
        STATUS_MESSAGES[HTTP_STATUS.INVALID_RESPONSE],
        now
      );
    }

    const text = await response.text();
    if (typeof text !== "string" || text.length === 0 || text.length > maxChars) {
      return failed(
        HTTP_STATUS.INVALID_RESPONSE,
        startedAt,
        response.status,
        STATUS_MESSAGES[HTTP_STATUS.INVALID_RESPONSE],
        now
      );
    }

    return {
      ok: true,
      status: HTTP_STATUS.OK,
      httpStatus: Number.isFinite(response.status) ? response.status : 200,
      elapsedMs: Math.max(0, now() - startedAt),
      text,
      data: null,
      error: null
    };
  } catch {
    const status = scope.timedOut()
      ? HTTP_STATUS.TIMEOUT
      : signal?.aborted
        ? HTTP_STATUS.CANCELLED
        : HTTP_STATUS.NETWORK_ERROR;
    return failed(status, startedAt, null, STATUS_MESSAGES[status], now);
  } finally {
    scope.cleanup();
  }
}

export async function fetchJson(options = {}) {
  const result = await fetchText(options);
  if (!result.ok) return result;

  try {
    return { ...result, data: JSON.parse(result.text) };
  } catch {
    return {
      ...result,
      ok: false,
      status: HTTP_STATUS.INVALID_RESPONSE,
      data: null,
      error: errorInfo(HTTP_STATUS.INVALID_RESPONSE, "The provider returned invalid JSON.")
    };
  }
}

"use strict";

import { AppError, ErrorCode } from "./errors.js";

export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_RESPONSE_CHARS = 4_096;
export const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1_000;

/**
 * Parses an HTTP `Retry-After` header (delta-seconds or HTTP-date) into a
 * bounded millisecond delay. Invalid or missing values return null.
 */
export function parseRetryAfter(value, nowMs = Date.now()) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.startsWith("-")) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(Math.round(seconds * 1_000), MAX_RETRY_AFTER_MS);
  }

  const date = Date.parse(trimmed);
  if (!Number.isFinite(date)) return null;
  return Math.min(Math.max(0, date - nowMs), MAX_RETRY_AFTER_MS);
}

/**
 * Small JSON fetch helper with an abort-based timeout, response-size guard and
 * error classification. The fetch implementation and clock are injectable for
 * tests.
 */
export function createNetwork({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseChars = DEFAULT_MAX_RESPONSE_CHARS,
  now = Date.now
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("createNetwork requires a fetch implementation");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive number");
  }

  return {
    async getJson(url, { timeout = timeoutMs } = {}) {
      const effectiveTimeout = Number.isFinite(timeout) && timeout > 0 ? timeout : timeoutMs;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), effectiveTimeout);

      try {
        const response = await fetchImpl(url, {
          cache: "no-store",
          credentials: "omit",
          redirect: "follow",
          signal: controller.signal
        });

        if (!response || typeof response.ok !== "boolean") {
          throw new AppError(ErrorCode.INVALID_RESPONSE);
        }
        if (!response.ok) {
          const status = response.status ?? null;
          if (status === 429) {
            const retryAfterMs = parseRetryAfter(response.headers?.get?.("retry-after"), now());
            throw new AppError(ErrorCode.RATE_LIMIT, { details: { status, retryAfterMs } });
          }

          throw new AppError(ErrorCode.HTTP_ERROR, {
            message: `The IP service returned HTTP ${status ?? "error"}.`,
            details: { status }
          });
        }

        const text = await response.text();
        if (typeof text !== "string" || text.length === 0 || text.length > maxResponseChars) {
          throw new AppError(ErrorCode.INVALID_RESPONSE, {
            details: { reason: "empty-or-oversized-body", length: typeof text === "string" ? text.length : null }
          });
        }

        try {
          return JSON.parse(text);
        } catch (error) {
          throw new AppError(ErrorCode.INVALID_RESPONSE, { cause: error, details: { reason: "invalid-json" } });
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (controller.signal.aborted) {
          throw new AppError(ErrorCode.TIMEOUT, { cause: error });
        }
        throw new AppError(ErrorCode.NETWORK, { cause: error });
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

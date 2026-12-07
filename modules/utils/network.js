"use strict";

import { AppError, ErrorCode } from "./errors.js";

export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_RESPONSE_CHARS = 4_096;

/**
 * Small JSON fetch helper with an abort-based timeout, response-size guard and
 * error classification. The fetch implementation is injectable for tests.
 */
export function createNetwork({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseChars = DEFAULT_MAX_RESPONSE_CHARS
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
          throw new AppError(ErrorCode.HTTP_ERROR, {
            message: `The IP service returned HTTP ${response.status ?? "error"}.`,
            details: { status: response.status ?? null }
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

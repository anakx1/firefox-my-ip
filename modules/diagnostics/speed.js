"use strict";

import {
  DOWNLOAD_BYTES,
  DOWNLOAD_URL,
  SPEED_TIMEOUT_MS,
  UPLOAD_BYTES,
  UPLOAD_URL
} from "./endpoints.js";
import { createAbortScope } from "./probe.js";

function defaultNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function withCacheBust(url, value) {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}_diag=${Math.floor(value)}`;
}

function safeProgress(onProgress, progress) {
  try {
    onProgress?.(progress);
  } catch {
    // A rendering callback must never abort a measurement.
  }
}

function cancelBody(response) {
  try {
    const pending = response?.body?.cancel?.();
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch {
    // The limit failure is still reported if cancellation is unavailable.
  }
}

function speedError(status, timeoutMs) {
  const messages = {
    timeout: `The speed test timed out after ${Math.round(timeoutMs / 1_000)} s.`,
    network_error: "Could not reach the speed-test endpoint.",
    cancelled: "The speed test was cancelled.",
    invalid_response: "The speed-test endpoint returned an unexpected response.",
    limit: "The speed-test response exceeded the download limit.",
    unavailable: "Speed testing is not available in this browser context."
  };
  return {
    code: status.toUpperCase(),
    message: messages[status] ?? "The speed test failed."
  };
}

export function calculateMbps(bytes, elapsedMs) {
  if (!Number.isFinite(bytes) || bytes <= 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return null;
  }
  return (bytes * 8) / (elapsedMs / 1_000) / 1_000_000;
}

export function createTestPayload(sizeBytes) {
  const size = Math.max(0, Math.floor(Number(sizeBytes) || 0));
  const payload = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) {
    payload[index] = (index * 31 + 17) & 0xff;
  }
  return payload;
}

export async function runDownloadTest({
  url = DOWNLOAD_URL,
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = SPEED_TIMEOUT_MS,
  maxBytes = DOWNLOAD_BYTES,
  now = defaultNow,
  onProgress = () => {}
} = {}) {
  const byteLimit =
    Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : DOWNLOAD_BYTES;
  if (signal?.aborted) {
    return {
      status: "cancelled",
      url,
      bytes: 0,
      expectedBytes: null,
      elapsedMs: 0,
      mbps: null,
      httpStatus: null,
      partial: false,
      error: speedError("cancelled", timeoutMs)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      status: "network_error",
      url,
      bytes: 0,
      expectedBytes: null,
      elapsedMs: 0,
      mbps: null,
      httpStatus: null,
      partial: false,
      error: speedError("network_error", timeoutMs)
    };
  }

  const startedAt = now();
  const requestUrl = withCacheBust(url, startedAt);
  const scope = createAbortScope(signal, timeoutMs);
  let bytes = 0;
  let expectedBytes = null;

  try {
    safeProgress(onProgress, { bytes: 0, total: null, elapsedMs: 0 });
    const response = await fetchImpl(requestUrl, {
      cache: "no-store",
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: scope.signal
    });

    if (!response || typeof response.ok !== "boolean") {
      return {
        status: "invalid_response",
        url,
        bytes,
        expectedBytes,
        elapsedMs: Math.max(0, now() - startedAt),
        mbps: null,
        httpStatus: null,
        partial: false,
        error: speedError("invalid_response", timeoutMs)
      };
    }

    const contentLength = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 0) {
      expectedBytes = contentLength;
    }

    if (!response.ok) {
      return {
        status: "http_error",
        url,
        bytes: 0,
        expectedBytes,
        elapsedMs: Math.max(0, now() - startedAt),
        mbps: null,
        httpStatus: Number.isFinite(response.status) ? response.status : null,
        partial: false,
        error: {
          code: "HTTP_ERROR",
          message: `The speed-test endpoint returned HTTP ${Number.isFinite(response.status) ? response.status : "error"}.`
        }
      };
    }

    if (expectedBytes !== null && expectedBytes > byteLimit) {
      cancelBody(response);
      return {
        status: "limit",
        url,
        bytes: 0,
        expectedBytes,
        elapsedMs: Math.max(0, now() - startedAt),
        mbps: null,
        httpStatus: Number.isFinite(response.status) ? response.status : null,
        limitBytes: byteLimit,
        partial: false,
        error: speedError("limit", timeoutMs)
      };
    }

    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      let limitExceeded = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value?.byteLength ?? 0;
          safeProgress(onProgress, {
            bytes,
            total: expectedBytes,
            elapsedMs: Math.max(0, now() - startedAt)
          });
          if (bytes > byteLimit) {
            limitExceeded = true;
            try {
              await reader.cancel();
            } catch {
              // The explicit limit result is more useful than cancellation noise.
            }
            break;
          }
        }
      } finally {
        try {
          reader.releaseLock?.();
        } catch {
          // Ignore an already-released stream.
        }
      }

      if (limitExceeded) {
        return {
          status: "limit",
          url,
          bytes,
          expectedBytes,
          elapsedMs: Math.max(0, now() - startedAt),
          mbps: null,
          httpStatus: Number.isFinite(response.status) ? response.status : null,
          limitBytes: byteLimit,
          partial: bytes > 0,
          error: speedError("limit", timeoutMs)
        };
      }
    } else if (typeof response.arrayBuffer === "function") {
      const buffer = await response.arrayBuffer();
      bytes = buffer && Number.isFinite(buffer.byteLength) ? buffer.byteLength : 0;
      safeProgress(onProgress, {
        bytes,
        total: expectedBytes,
        elapsedMs: Math.max(0, now() - startedAt)
      });
      if (bytes > byteLimit) {
        return {
          status: "limit",
          url,
          bytes,
          expectedBytes,
          elapsedMs: Math.max(0, now() - startedAt),
          mbps: null,
          httpStatus: Number.isFinite(response.status) ? response.status : null,
          limitBytes: byteLimit,
          partial: false,
          error: speedError("limit", timeoutMs)
        };
      }
    } else {
      return {
        status: "invalid_response",
        url,
        bytes,
        expectedBytes,
        elapsedMs: Math.max(0, now() - startedAt),
        mbps: null,
        httpStatus: Number.isFinite(response.status) ? response.status : null,
        partial: false,
        error: speedError("invalid_response", timeoutMs)
      };
    }

    const elapsedMs = Math.max(0, now() - startedAt);
    if (bytes <= 0) {
      return {
        status: "invalid_response",
        url,
        bytes,
        expectedBytes,
        elapsedMs,
        mbps: null,
        httpStatus: Number.isFinite(response.status) ? response.status : null,
        partial: false,
        error: speedError("invalid_response", timeoutMs)
      };
    }

    return {
      status: "ok",
      url,
      bytes,
      expectedBytes,
      elapsedMs,
      mbps: calculateMbps(bytes, elapsedMs),
      httpStatus: Number.isFinite(response.status) ? response.status : 200,
      contentLengthMismatch: expectedBytes !== null && expectedBytes !== bytes,
      partial: false,
      error: null
    };
  } catch {
    const status = scope.timedOut()
      ? "timeout"
      : signal?.aborted
        ? "cancelled"
        : "network_error";

    return {
      status,
      url,
      bytes,
      expectedBytes,
      elapsedMs: Math.max(0, now() - startedAt),
      mbps: null,
      httpStatus: null,
      partial: bytes > 0,
      error: speedError(status, timeoutMs)
    };
  } finally {
    scope.cleanup();
  }
}

function defaultXhrFactory() {
  if (typeof globalThis.XMLHttpRequest !== "function") return null;
  return new globalThis.XMLHttpRequest();
}

export async function runUploadTest({
  url = UPLOAD_URL,
  sizeBytes = UPLOAD_BYTES,
  xhrFactory = defaultXhrFactory,
  signal,
  timeoutMs = SPEED_TIMEOUT_MS,
  now = defaultNow,
  onProgress = () => {}
} = {}) {
  const payloadSize = Math.max(1, Math.floor(Number(sizeBytes) || UPLOAD_BYTES));

  if (signal?.aborted) {
    return {
      status: "cancelled",
      url,
      bytes: 0,
      payloadBytes: payloadSize,
      elapsedMs: 0,
      mbps: null,
      httpStatus: null,
      partial: false,
      error: speedError("cancelled", timeoutMs)
    };
  }

  if (typeof xhrFactory !== "function") {
    return {
      status: "unavailable",
      url,
      bytes: 0,
      payloadBytes: payloadSize,
      elapsedMs: 0,
      mbps: null,
      httpStatus: null,
      partial: false,
      error: speedError("unavailable", timeoutMs)
    };
  }

  let xhr;
  try {
    xhr = xhrFactory();
  } catch {
    xhr = null;
  }

  if (!xhr || typeof xhr.open !== "function" || typeof xhr.send !== "function") {
    return {
      status: "unavailable",
      url,
      bytes: 0,
      payloadBytes: payloadSize,
      elapsedMs: 0,
      mbps: null,
      httpStatus: null,
      partial: false,
      error: speedError("unavailable", timeoutMs)
    };
  }

  const payload = createTestPayload(payloadSize);
  const requestUrl = withCacheBust(url, now());
  const startedAt = now();

  return new Promise((resolve) => {
    let settled = false;
    let loadedBytes = 0;
    let cancelledByUser = false;

    const cleanup = () => {
      signal?.removeEventListener?.("abort", onAbort);
    };

    const complete = (status, { httpStatus = null, bytes = loadedBytes, error = null } = {}) => {
      if (settled) return;
      settled = true;
      cleanup();
      const elapsedMs = Math.max(0, now() - startedAt);
      resolve({
        status,
        url,
        bytes,
        payloadBytes: payloadSize,
        elapsedMs,
        mbps: status === "ok" ? calculateMbps(payloadSize, elapsedMs) : null,
        httpStatus,
        partial: bytes > 0 && bytes < payloadSize,
        error
      });
    };

    const onAbort = () => {
      cancelledByUser = true;
      try {
        xhr.abort?.();
      } catch {
        // The completion below still records the cancellation.
      }
      complete("cancelled", {
        bytes: loadedBytes,
        error: speedError("cancelled", timeoutMs)
      });
    };

    if (xhr.upload) {
      xhr.upload.onprogress = (event) => {
        const loaded = Number(event?.loaded);
        if (Number.isFinite(loaded)) {
          loadedBytes = Math.max(loadedBytes, Math.min(Math.max(0, loaded), payloadSize));
          safeProgress(onProgress, {
            bytes: loadedBytes,
            total: payloadSize,
            elapsedMs: Math.max(0, now() - startedAt)
          });
        }
      };
    }

    xhr.onload = () => {
      const status = Number.isFinite(xhr.status) ? xhr.status : 0;
      if (status >= 200 && status < 300) {
        loadedBytes = payloadSize;
        safeProgress(onProgress, {
          bytes: payloadSize,
          total: payloadSize,
          elapsedMs: Math.max(0, now() - startedAt)
        });
        complete("ok", { httpStatus: status, bytes: payloadSize });
      } else {
        complete("http_error", {
          httpStatus: status,
          bytes: loadedBytes,
          error: {
            code: "HTTP_ERROR",
            message: `The speed-test endpoint returned HTTP ${status || "error"}.`
          }
        });
      }
    };

    xhr.onerror = () => {
      complete("network_error", {
        bytes: loadedBytes,
        error: speedError("network_error", timeoutMs)
      });
    };

    xhr.ontimeout = () => {
      complete("timeout", {
        bytes: loadedBytes,
        error: speedError("timeout", timeoutMs)
      });
    };

    xhr.onabort = () => {
      if (cancelledByUser) return;
      complete("cancelled", {
        bytes: loadedBytes,
        error: speedError("cancelled", timeoutMs)
      });
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    safeProgress(onProgress, { bytes: 0, total: payloadSize, elapsedMs: 0 });

    try {
      xhr.open("POST", requestUrl, true);
      xhr.setRequestHeader?.("Content-Type", "application/octet-stream");
      xhr.withCredentials = false;
      xhr.timeout = timeoutMs;
      xhr.send(payload);
    } catch {
      complete("network_error", {
        bytes: 0,
        error: speedError("network_error", timeoutMs)
      });
    }
  });
}

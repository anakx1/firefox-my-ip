"use strict";

/**
 * Small request helper for diagnostics. It deliberately does not reuse the
 * intelligence JSON helper because diagnostics also needs cancellation and
 * HTTP-level availability information, not parsed JSON.
 */
export const PROBE_STATUS = Object.freeze({
  OK: "ok",
  HTTP_ERROR: "http_error",
  TIMEOUT: "timeout",
  NETWORK_ERROR: "network_error",
  INVALID_RESPONSE: "invalid_response",
  CANCELLED: "cancelled"
});

const FALLBACK_TIMEOUT_MS = 5_000;
const ERROR_MESSAGES = Object.freeze({
  [PROBE_STATUS.TIMEOUT]: "The endpoint did not respond in time.",
  [PROBE_STATUS.NETWORK_ERROR]: "Could not reach the endpoint.",
  [PROBE_STATUS.INVALID_RESPONSE]: "The endpoint returned an unexpected response.",
  [PROBE_STATUS.CANCELLED]: "The request was cancelled."
});

function defaultNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function roundOne(value) {
  return Math.round(value * 10) / 10;
}

function withCacheBust(url, value) {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}_diag=${Math.floor(value)}`;
}

function errorInfo(status, message = ERROR_MESSAGES[status]) {
  return {
    code: status.toUpperCase(),
    message: message ?? ERROR_MESSAGES[PROBE_STATUS.NETWORK_ERROR]
  };
}

/**
 * Creates an abort signal that follows a parent signal and also times out.
 * The linking is explicit so diagnostics remain testable with simple
 * AbortController fakes and do not depend on AbortSignal.any().
 */
export function createAbortScope(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const effectiveTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : FALLBACK_TIMEOUT_MS;
  let timedOut = false;
  let cleanedUp = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup() {
      if (cleanedUp) return;
      cleanedUp = true;
      clearTimeout(timer);
      parentSignal?.removeEventListener?.("abort", onParentAbort);
    }
  };
}

async function consumeBody(response) {
  if (typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    return buffer && Number.isFinite(buffer.byteLength) ? buffer.byteLength : null;
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value?.byteLength ?? 0;
    }
    return bytes;
  }

  return null;
}

/**
 * Probes one endpoint and returns a stable, serializable classification.
 * A rejected fetch is not assumed to mean the internet is down; callers must
 * combine several probes before making that claim.
 */
export async function probeEndpoint({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = FALLBACK_TIMEOUT_MS,
  signal,
  now = defaultNow,
  cacheBust = false
} = {}) {
  if (typeof url !== "string" || url.trim() === "") {
    return {
      status: PROBE_STATUS.INVALID_RESPONSE,
      latencyMs: null,
      httpStatus: null,
      bytes: null,
      error: errorInfo(PROBE_STATUS.INVALID_RESPONSE, "No endpoint URL was provided.")
    };
  }

  if (signal?.aborted) {
    return {
      status: PROBE_STATUS.CANCELLED,
      latencyMs: null,
      httpStatus: null,
      bytes: null,
      error: errorInfo(PROBE_STATUS.CANCELLED)
    };
  }

  if (typeof fetchImpl !== "function") {
    return {
      status: PROBE_STATUS.NETWORK_ERROR,
      latencyMs: null,
      httpStatus: null,
      bytes: null,
      error: errorInfo(PROBE_STATUS.NETWORK_ERROR)
    };
  }

  const startedAt = now();
  const scope = createAbortScope(signal, timeoutMs);
  const requestUrl = cacheBust ? withCacheBust(url, startedAt) : url;

  try {
    const response = await fetchImpl(requestUrl, {
      cache: "no-store",
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: scope.signal
    });

    if (!response || typeof response.ok !== "boolean") {
      return {
        status: PROBE_STATUS.INVALID_RESPONSE,
        latencyMs: roundOne(Math.max(0, now() - startedAt)),
        httpStatus: null,
        bytes: null,
        error: errorInfo(PROBE_STATUS.INVALID_RESPONSE)
      };
    }

    if (!response.ok) {
      return {
        status: PROBE_STATUS.HTTP_ERROR,
        latencyMs: roundOne(Math.max(0, now() - startedAt)),
        httpStatus: Number.isFinite(response.status) ? response.status : null,
        bytes: null,
        error: errorInfo(
          PROBE_STATUS.HTTP_ERROR,
          `The endpoint returned HTTP ${Number.isFinite(response.status) ? response.status : "error"}.`
        )
      };
    }

    const bytes = await consumeBody(response);
    return {
      status: PROBE_STATUS.OK,
      latencyMs: roundOne(Math.max(0, now() - startedAt)),
      httpStatus: Number.isFinite(response.status) ? response.status : 200,
      bytes,
      error: null
    };
  } catch (error) {
    const status = scope.timedOut()
      ? PROBE_STATUS.TIMEOUT
      : signal?.aborted
        ? PROBE_STATUS.CANCELLED
        : PROBE_STATUS.NETWORK_ERROR;

    return {
      status,
      latencyMs: roundOne(Math.max(0, now() - startedAt)),
      httpStatus: null,
      bytes: null,
      error: errorInfo(status)
    };
  } finally {
    scope.cleanup();
  }
}

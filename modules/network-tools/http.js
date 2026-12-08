"use strict";

import { createAbortScope } from "../diagnostics/probe.js";
import {
  TOOL_ERRORS,
  TOOL_MAX_HEADER_CHARS,
  TOOL_MAX_HEADERS,
  TOOL_MAX_RESPONSE_CHARS,
  TOOL_TIMEOUT_MS
} from "./constants.js";

function toolError(code, message) {
  return { code, message };
}

function defaultNetworkMessage(status) {
  if (status === TOOL_ERRORS.TIMEOUT) return "The request timed out.";
  if (status === TOOL_ERRORS.CANCELLED) return "The request was cancelled.";
  if (status === TOOL_ERRORS.INVALID_RESPONSE) return "The service returned an unexpected response.";
  return "Could not reach the service. The network or browser security policy may have blocked it.";
}

function failure({
  startedAt,
  now,
  status,
  httpStatus = null,
  message,
  headers = null,
  finalUrl = null
}) {
  return {
    ok: false,
    status,
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    statusText: null,
    elapsedMs: Math.max(0, now() - startedAt),
    finalUrl,
    headers,
    data: null,
    error: toolError(status, message ?? defaultNetworkMessage(status))
  };
}

/**
 * Converts a Headers-like object into a bounded plain object. The endpoint
 * checker displays only this snapshot; it never reads a response body.
 */
export function headersToObject(headers, {
  maxHeaders = TOOL_MAX_HEADERS,
  maxChars = TOOL_MAX_HEADER_CHARS
} = {}) {
  const output = {};
  if (!headers || typeof headers.forEach !== "function") return output;

  let chars = 0;
  let count = 0;
  headers.forEach((value, key) => {
    if (count >= maxHeaders || chars >= maxChars) return;
    const name = String(key).toLowerCase().slice(0, 100);
    const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 500);
    if (name === "" || text === "") return;
    output[name] = text;
    chars += name.length + text.length;
    count += 1;
  });
  return output;
}

function requestInit({ signal, headers, method }) {
  return {
    cache: "no-store",
    credentials: "omit",
    redirect: "follow",
    referrerPolicy: "no-referrer",
    headers: headers && typeof headers === "object" ? headers : undefined,
    method: method ?? "GET",
    signal
  };
}

/**
 * Fetches and parses a small JSON response with a timeout and response-size
 * guard. This is separate from the intelligence client because RDAP and DoH
 * need request headers and larger bodies.
 */
export async function fetchJson({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  headers,
  maxChars = TOOL_MAX_RESPONSE_CHARS,
  now = Date.now
} = {}) {
  if (typeof url !== "string" || url.trim() === "") {
    return failure({
      startedAt: now(),
      now,
      status: TOOL_ERRORS.INVALID_RESPONSE,
      message: "No endpoint URL was provided."
    });
  }

  if (signal?.aborted) {
    return failure({
      startedAt: now(),
      now,
      status: TOOL_ERRORS.CANCELLED
    });
  }

  if (typeof fetchImpl !== "function") {
    return failure({
      startedAt: now(),
      now,
      status: TOOL_ERRORS.NETWORK
    });
  }

  const startedAt = now();
  const scope = createAbortScope(signal, timeoutMs);

  try {
    const response = await fetchImpl(url, requestInit({ signal: scope.signal, headers }));
    const finalUrl = typeof response?.url === "string" && response.url !== "" ? response.url : url;
    const responseHeaders = headersToObject(response?.headers);

    if (!response || typeof response.ok !== "boolean" || !Number.isFinite(response.status)) {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.INVALID_RESPONSE,
        headers: responseHeaders,
        finalUrl
      });
    }

    if (!response.ok) {
      const httpStatus = response.status;
      const status = httpStatus === 429 ? TOOL_ERRORS.RATE_LIMIT : TOOL_ERRORS.HTTP_ERROR;
      return failure({
        startedAt,
        now,
        status,
        httpStatus,
        headers: responseHeaders,
        finalUrl,
        message: httpStatus === 429
          ? "The service is rate limiting requests. Try again later."
          : `The service returned HTTP ${httpStatus}.`
      });
    }

    if (typeof response.text !== "function") {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.INVALID_RESPONSE,
        httpStatus: response.status,
        headers: responseHeaders,
        finalUrl
      });
    }

    const text = await response.text();
    if (typeof text !== "string" || text.length === 0 || text.length > maxChars) {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.INVALID_RESPONSE,
        httpStatus: response.status,
        headers: responseHeaders,
        finalUrl,
        message: text === ""
          ? "The service returned an empty response."
          : "The service response was too large."
      });
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.INVALID_RESPONSE,
        httpStatus: response.status,
        headers: responseHeaders,
        finalUrl,
        message: "The service returned invalid JSON."
      });
    }

    return {
      ok: true,
      status: "ok",
      httpStatus: response.status,
      statusText: response.statusText ?? null,
      elapsedMs: Math.max(0, now() - startedAt),
      finalUrl,
      headers: responseHeaders,
      data,
      error: null
    };
  } catch {
    const status = scope.timedOut()
      ? TOOL_ERRORS.TIMEOUT
      : signal?.aborted
        ? TOOL_ERRORS.CANCELLED
        : TOOL_ERRORS.CORS_OR_NETWORK;
    return failure({
      startedAt,
      now,
      status,
      message: status === TOOL_ERRORS.CORS_OR_NETWORK
        ? "The request was blocked or the endpoint could not be reached. Check the host, network, host permission and CORS policy."
        : undefined
    });
  } finally {
    scope.cleanup();
  }
}

/**
 * Performs an HTTP request and captures only metadata. Non-2xx responses are
 * successful observations for the endpoint checker; no body is downloaded.
 */
export async function fetchEndpointResponse({
  url,
  method = "HEAD",
  fetchImpl = globalThis.fetch,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  if (typeof url !== "string" || url.trim() === "") {
    return failure({
      startedAt: now(),
      now,
      status: TOOL_ERRORS.INVALID_URL,
      message: "No endpoint URL was provided."
    });
  }

  if (signal?.aborted) {
    return failure({ startedAt: now(), now, status: TOOL_ERRORS.CANCELLED });
  }

  if (typeof fetchImpl !== "function") {
    return failure({ startedAt: now(), now, status: TOOL_ERRORS.NETWORK });
  }

  const startedAt = now();
  const scope = createAbortScope(signal, timeoutMs);

  try {
    const response = await fetchImpl(url, requestInit({ signal: scope.signal, method }));
    if (!response || typeof response.ok !== "boolean" || !Number.isFinite(response.status)) {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.INVALID_RESPONSE,
        message: "The endpoint returned an unreadable response."
      });
    }

    if (response.type === "opaque") {
      return failure({
        startedAt,
        now,
        status: TOOL_ERRORS.CORS_OR_NETWORK,
        httpStatus: response.status,
        message: "The browser returned an opaque response. The request cannot be inspected without host permission."
      });
    }

    // Endpoint checks do not need response content. Cancel it immediately so a
    // GET cannot consume an unexpected amount of data.
    if (method === "GET" && response.body && typeof response.body.cancel === "function") {
      try {
        Promise.resolve(response.body.cancel()).catch(() => {});
      } catch {
        // The metadata is still useful even if the body cannot be cancelled.
      }
    }

    return {
      ok: true,
      status: "ok",
      httpStatus: response.status,
      statusText: response.statusText ?? null,
      elapsedMs: Math.max(0, now() - startedAt),
      finalUrl: typeof response.url === "string" && response.url !== "" ? response.url : url,
      redirected: response.redirected === true,
      responseType: response.type ?? null,
      headers: headersToObject(response.headers),
      data: null,
      error: null
    };
  } catch {
    const status = scope.timedOut()
      ? TOOL_ERRORS.TIMEOUT
      : signal?.aborted
        ? TOOL_ERRORS.CANCELLED
        : TOOL_ERRORS.CORS_OR_NETWORK;
    return failure({
      startedAt,
      now,
      status,
      message: status === TOOL_ERRORS.CORS_OR_NETWORK
        ? "The request was blocked or the endpoint could not be reached. Check the host, network, host permission and CORS policy."
        : undefined
    });
  } finally {
    scope.cleanup();
  }
}

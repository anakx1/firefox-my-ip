"use strict";

import { ENDPOINT_METHODS, TOOL_ERRORS, TOOL_TIMEOUT_MS } from "./constants.js";
import { fetchEndpointResponse as defaultFetchEndpointResponse } from "./http.js";

function failure(code, message, extra = {}) {
  return { ok: false, error: { code, message }, ...extra };
}

/**
 * Validates an endpoint URL. Only HTTPS is supported because the extension
 * cannot safely offer raw TCP/port scanning and should not imply that it can.
 */
export function parseEndpointInput(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return failure(TOOL_ERRORS.INVALID_URL, "Enter an HTTPS endpoint URL.");
  }

  const raw = value.trim();
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    return failure(TOOL_ERRORS.INVALID_URL, "The endpoint URL contains control characters.");
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    return failure(
      TOOL_ERRORS.INVALID_URL,
      "Enter an absolute URL such as https://example.com:8443/health."
    );
  }

  if (url.protocol !== "https:") {
    return failure(TOOL_ERRORS.INVALID_URL, "Only HTTPS endpoints are supported. This tool does not scan raw TCP ports.");
  }
  if (url.username !== "" || url.password !== "") {
    return failure(TOOL_ERRORS.INVALID_URL, "Credentials embedded in the URL are not supported.");
  }
  if (url.hostname === "") {
    return failure(TOOL_ERRORS.INVALID_URL, "The endpoint URL must include a hostname.");
  }
  if (url.port !== "" && (!/^[0-9]+$/.test(url.port) || Number(url.port) < 1 || Number(url.port) > 65535)) {
    return failure(TOOL_ERRORS.INVALID_URL, "The port must be between 1 and 65535.");
  }

  url.hash = "";
  return {
    ok: true,
    url: url.href,
    origin: url.origin,
    host: url.host,
    hostname: url.hostname,
    port: url.port === "" ? "443" : url.port,
    path: `${url.pathname}${url.search}`,
    permissionPattern: `https://${url.hostname}/*`
  };
}

export function endpointOriginPattern(value) {
  const parsed = parseEndpointInput(value);
  return parsed.ok ? parsed.permissionPattern : null;
}

export async function checkEndpoint({
  url,
  method = "HEAD",
  fetchEndpointResponse = defaultFetchEndpointResponse,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  const parsed = parseEndpointInput(url);
  if (!parsed.ok) return parsed;

  const normalizedMethod = typeof method === "string" ? method.toUpperCase() : "";
  if (!ENDPOINT_METHODS.includes(normalizedMethod)) {
    return failure(TOOL_ERRORS.INVALID_METHOD, "Choose HEAD or GET.");
  }

  let response;
  try {
    response = await fetchEndpointResponse({
      url: parsed.url,
      method: normalizedMethod,
      timeoutMs,
      signal
    });
  } catch {
    return failure(TOOL_ERRORS.CORS_OR_NETWORK, "The endpoint request failed.");
  }

  if (!response?.ok) {
    return failure(
      response?.error?.code ?? TOOL_ERRORS.CORS_OR_NETWORK,
      response?.error?.message ?? "The endpoint request failed.",
      {
        url: parsed.url,
        httpStatus: response?.httpStatus ?? null
      }
    );
  }

  return {
    ok: true,
    url: parsed.url,
    method: normalizedMethod,
    port: parsed.port,
    permissionPattern: parsed.permissionPattern,
    httpStatus: response.httpStatus,
    statusText: response.statusText,
    elapsedMs: response.elapsedMs,
    finalUrl: response.finalUrl,
    redirected: response.redirected === true,
    responseType: response.responseType,
    headers: response.headers,
    suggestGet: normalizedMethod === "HEAD" && (response.httpStatus === 405 || response.httpStatus === 501),
    note: "An HTTP response was received. This does not prove that a raw TCP port is open or that a service is authorized for unrestricted access.",
    fetchedAt: now()
  };
}

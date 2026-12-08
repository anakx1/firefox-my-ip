import test from "node:test";
import assert from "node:assert/strict";

import {
  endpointOriginPattern,
  parseEndpointInput,
  checkEndpoint
} from "../modules/network-tools/endpoint.js";
import {
  fetchEndpointResponse,
  fetchJson,
  headersToObject
} from "../modules/network-tools/http.js";

function headersObject(values) {
  return {
    forEach(callback) {
      for (const [name, value] of Object.entries(values)) callback(value, name);
    }
  };
}

function fakeResponse({
  status = 200,
  statusText = "OK",
  url = "https://example.com/",
  type = "basic",
  headers = {},
  text = "",
  redirected = false,
  body = null
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    url,
    type,
    redirected,
    headers: headersObject(headers),
    text: async () => text,
    body
  };
}

test("endpoint URLs must be absolute HTTPS URLs and produce host permission patterns", () => {
  const parsed = parseEndpointInput("https://example.com:8443/health?x=1#fragment");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.url, "https://example.com:8443/health?x=1");
  assert.equal(parsed.origin, "https://example.com:8443");
  assert.equal(parsed.port, "8443");
  assert.equal(parsed.path, "/health?x=1");
  assert.equal(parsed.permissionPattern, "https://example.com/*");
  assert.equal(endpointOriginPattern("https://example.com:8443/health"), "https://example.com/*");

  assert.equal(parseEndpointInput("http://example.com").error.code, "INVALID_URL");
  assert.equal(parseEndpointInput("example.com").error.code, "INVALID_URL");
  assert.equal(parseEndpointInput("https://user:pass@example.com").error.code, "INVALID_URL");
  assert.equal(parseEndpointInput("https://").error.code, "INVALID_URL");
  assert.equal(parseEndpointInput("").error.code, "INVALID_URL");
  assert.equal(endpointOriginPattern("http://example.com"), null);
});

test("endpoint checks capture status, headers and latency without reading a body", async () => {
  let seen;
  const result = await checkEndpoint({
    url: "https://example.com/health",
    method: "head",
    fetchEndpointResponse: async (options) => {
      seen = options;
      return {
        ok: true,
        status: "ok",
        httpStatus: 204,
        statusText: "No Content",
        elapsedMs: 23,
        finalUrl: "https://example.com/health",
        redirected: false,
        responseType: "basic",
        headers: { "content-type": "text/plain" }
      };
    },
    now: () => 99
  });

  assert.equal(result.ok, true);
  assert.equal(result.method, "HEAD");
  assert.equal(result.httpStatus, 204);
  assert.equal(result.elapsedMs, 23);
  assert.equal(result.permissionPattern, "https://example.com/*");
  assert.equal(result.fetchedAt, 99);
  assert.equal(seen.method, "HEAD");
  assert.equal(seen.url, "https://example.com/health");
});

test("endpoint checks report non-2xx responses as reachable and suggest GET after HEAD rejection", async () => {
  const result = await checkEndpoint({
    url: "https://example.com/",
    method: "HEAD",
    fetchEndpointResponse: async () => ({
      ok: true,
      status: "ok",
      httpStatus: 405,
      statusText: "Method Not Allowed",
      elapsedMs: 4,
      finalUrl: "https://example.com/",
      redirected: false,
      responseType: "basic",
      headers: {}
    })
  });
  assert.equal(result.ok, true);
  assert.equal(result.httpStatus, 405);
  assert.equal(result.suggestGet, true);
});

test("endpoint checks reject invalid methods and map request failures", async () => {
  const badMethod = await checkEndpoint({ url: "https://example.com/", method: "POST" });
  assert.equal(badMethod.error.code, "INVALID_METHOD");

  const failed = await checkEndpoint({
    url: "https://example.com/",
    fetchEndpointResponse: async () => ({
      ok: false,
      httpStatus: null,
      error: { code: "CORS_OR_NETWORK", message: "blocked" }
    })
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "CORS_OR_NETWORK");

  const thrown = await checkEndpoint({
    url: "https://example.com/",
    fetchEndpointResponse: async () => {
      throw new Error("boom");
    }
  });
  assert.equal(thrown.ok, false);
  assert.equal(thrown.error.code, "CORS_OR_NETWORK");
});

test("header snapshots are bounded and normalized", () => {
  const headers = headersToObject(headersObject({
    "Content-Type": "text/plain",
    "X-Test": "a\nb",
    Empty: ""
  }));
  assert.equal(headers["content-type"], "text/plain");
  assert.equal(headers["x-test"], "a b");
  assert.equal(headers.empty, undefined);

  const many = {};
  for (let index = 0; index < 80; index += 1) many[`x-${index}`] = "v";
  assert.ok(Object.keys(headersToObject(headersObject(many))).length <= 32);
});

test("fetchJson parses JSON and preserves HTTP metadata", async () => {
  const result = await fetchJson({
    url: "https://example.com/data",
    fetchImpl: async () => fakeResponse({
      status: 200,
      url: "https://example.com/final",
      headers: { "content-type": "application/json" },
      text: "{\"ok\":true}"
    })
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.finalUrl, "https://example.com/final");
  assert.equal(result.headers["content-type"], "application/json");
});

test("fetchJson reports HTTP errors, rate limits and malformed payloads", async () => {
  const httpError = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse({ status: 500, statusText: "Server Error", text: "{}" })
  });
  assert.equal(httpError.ok, false);
  assert.equal(httpError.error.code, "HTTP_ERROR");
  assert.equal(httpError.httpStatus, 500);

  const rateLimited = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse({ status: 429, text: "{}" })
  });
  assert.equal(rateLimited.error.code, "RATE_LIMIT");

  const invalid = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse({ status: 200, text: "not json" })
  });
  assert.equal(invalid.error.code, "INVALID_RESPONSE");

  const empty = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse({ status: 200, text: "" })
  });
  assert.equal(empty.error.code, "INVALID_RESPONSE");

  const tooLarge = await fetchJson({
    url: "https://example.com/",
    maxChars: 1,
    fetchImpl: async () => fakeResponse({ status: 200, text: "{}" })
  });
  assert.equal(tooLarge.error.code, "INVALID_RESPONSE");
});

test("fetchJson distinguishes cancellation, timeout and network failures", async () => {
  const controller = new AbortController();
  controller.abort();
  const cancelled = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse(),
    signal: controller.signal
  });
  assert.equal(cancelled.error.code, "CANCELLED");

  const network = await fetchJson({
    url: "https://example.com/",
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  assert.equal(network.error.code, "CORS_OR_NETWORK");

  const timeout = await fetchJson({
    url: "https://example.com/",
    timeoutMs: 5,
    fetchImpl: async (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    })
  });
  assert.equal(timeout.error.code, "TIMEOUT");
});

test("endpoint response inspection does not download a body and handles opaque responses", async () => {
  let cancelled = false;
  const body = { cancel: () => { cancelled = true; } };
  const result = await fetchEndpointResponse({
    url: "https://example.com/",
    method: "GET",
    fetchImpl: async () => fakeResponse({
      status: 200,
      body,
      headers: { server: "example" }
    })
  });
  assert.equal(result.ok, true);
  assert.equal(result.httpStatus, 200);
  assert.equal(result.headers.server, "example");
  assert.equal(cancelled, true);

  const opaque = await fetchEndpointResponse({
    url: "https://example.com/",
    fetchImpl: async () => fakeResponse({ status: 0, type: "opaque" })
  });
  assert.equal(opaque.ok, false);
  assert.equal(opaque.error.code, "CORS_OR_NETWORK");
});

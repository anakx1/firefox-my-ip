import test from "node:test";
import assert from "node:assert/strict";

import { MAX_RETRY_AFTER_MS, createNetwork, parseRetryAfter } from "../modules/utils/network.js";

function response(
  body,
  { status = 200, ok = status >= 200 && status < 300, headers = {} } = {}
) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    async text() {
      return text;
    }
  };
}

function expectCode(code) {
  return (error) => {
    assert.equal(error.name, "AppError");
    assert.equal(error.code, code);
    return true;
  };
}

test("getJson returns parsed JSON", async () => {
  const network = createNetwork({ fetchImpl: async () => response({ ip: "203.0.113.7" }) });
  assert.deepEqual(await network.getJson("https://example.test"), { ip: "203.0.113.7" });
});

test("getJson reports HTTP errors with the status in the message", async () => {
  const network = createNetwork({ fetchImpl: async () => response("nope", { status: 503 }) });
  await assert.rejects(
    network.getJson("https://example.test"),
    (error) => {
      expectCode("HTTP_ERROR")(error);
      assert.match(error.message, /503/);
      return true;
    }
  );
});

test("getJson rejects invalid JSON", async () => {
  const network = createNetwork({ fetchImpl: async () => response("<html>not json</html>") });
  await assert.rejects(network.getJson("https://example.test"), expectCode("INVALID_RESPONSE"));
});

test("getJson rejects empty and oversized bodies", async () => {
  const empty = createNetwork({ fetchImpl: async () => response("") });
  await assert.rejects(empty.getJson("https://example.test"), expectCode("INVALID_RESPONSE"));

  const small = createNetwork({
    fetchImpl: async () => response({ ip: "203.0.113.7" }),
    maxResponseChars: 5
  });
  await assert.rejects(small.getJson("https://example.test"), expectCode("INVALID_RESPONSE"));
});

test("getJson maps transport failures to NETWORK", async () => {
  const network = createNetwork({
    fetchImpl: async () => {
      throw new TypeError("connection refused");
    }
  });
  await assert.rejects(network.getJson("https://example.test"), expectCode("NETWORK"));
});

test("getJson rejects a non-Response value", async () => {
  const network = createNetwork({ fetchImpl: async () => ({}) });
  await assert.rejects(network.getJson("https://example.test"), expectCode("INVALID_RESPONSE"));
});

test("getJson aborts and reports TIMEOUT", async () => {
  const fetchImpl = (url, { signal }) =>
    new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      });
    });

  const network = createNetwork({ fetchImpl, timeoutMs: 20 });
  await assert.rejects(network.getJson("https://example.test"), expectCode("TIMEOUT"));
});

test("parseRetryAfter handles seconds, HTTP dates and invalid values", () => {
  const now = Date.UTC(2026, 11, 7, 12, 0, 0);

  assert.equal(parseRetryAfter("120", now), 120_000);
  assert.equal(parseRetryAfter("0", now), 0);
  assert.equal(parseRetryAfter("Wed, 07 Dec 2026 12:05:00 GMT", now), 300_000);
  assert.equal(parseRetryAfter("Wed, 07 Dec 2026 11:59:00 GMT", now), 0);
  assert.equal(parseRetryAfter("999999999", now), MAX_RETRY_AFTER_MS);
  assert.equal(parseRetryAfter("not a delay", now), null);
  assert.equal(parseRetryAfter("-5", now), null);
  assert.equal(parseRetryAfter(null, now), null);
});

test("HTTP 429 becomes RATE_LIMIT with a parsed Retry-After", async () => {
  const network = createNetwork({
    now: () => 1_700_000_000_000,
    fetchImpl: async () =>
      response("slow down", { status: 429, headers: { "retry-after": "90" } })
  });

  await assert.rejects(
    network.getJson("https://example.test"),
    (error) => {
      expectCode("RATE_LIMIT")(error);
      assert.equal(error.details.status, 429);
      assert.equal(error.details.retryAfterMs, 90_000);
      return true;
    }
  );
});

test("HTTP 429 without Retry-After still reports RATE_LIMIT", async () => {
  const network = createNetwork({ fetchImpl: async () => response("slow down", { status: 429 }) });

  await assert.rejects(
    network.getJson("https://example.test"),
    (error) => {
      expectCode("RATE_LIMIT")(error);
      assert.equal(error.details.retryAfterMs, null);
      return true;
    }
  );
});

test("createNetwork validates its dependencies", () => {
  assert.throws(() => createNetwork({ fetchImpl: null }), TypeError);
  assert.throws(() => createNetwork({ fetchImpl: async () => response("{}"), timeoutMs: 0 }), RangeError);
});

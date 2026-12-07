import test from "node:test";
import assert from "node:assert/strict";

import { createNetwork } from "../modules/utils/network.js";

function response(body, { status = 200, ok = status >= 200 && status < 300 } = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok,
    status,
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

test("createNetwork validates its dependencies", () => {
  assert.throws(() => createNetwork({ fetchImpl: null }), TypeError);
  assert.throws(() => createNetwork({ fetchImpl: async () => response("{}"), timeoutMs: 0 }), RangeError);
});

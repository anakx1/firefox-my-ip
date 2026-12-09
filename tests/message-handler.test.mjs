import test from "node:test";
import assert from "node:assert/strict";

import { createMessageHandler } from "../background/message-handler.js";
import { AppError, ErrorCode } from "../modules/utils/errors.js";

const RUNTIME_ID = "my-ip@test";
const sender = { id: RUNTIME_ID };

const sampleResult = {
  ipv4: "203.0.113.7",
  ipv6: null,
  status: "ok",
  errors: { ipv4: null, ipv6: null },
  completedAt: 1_000,
  expiresAt: 61_000,
  stale: false,
  lastSuccessAt: 1_000
};

function handlerWith(getResult) {
  return createMessageHandler({ getResult, runtimeId: RUNTIME_ID });
}

test("a valid request returns a success envelope", async () => {
  const handler = handlerWith(async () => ({
    result: sampleResult,
    meta: { cached: false, requestId: "req-1" }
  }));

  const response = await handler({ type: "ip:get" }, sender);

  assert.equal(response.ok, true);
  assert.deepEqual(response.data, sampleResult);
  assert.equal(response.meta.protocolVersion, 4);
  assert.equal(response.meta.requestId, "req-1");
});

test("force is forwarded to the request manager", async () => {
  const seen = [];
  const handler = handlerWith(async (options) => {
    seen.push(options);
    return { result: sampleResult, meta: {} };
  });

  await handler({ type: "ip:get", payload: { force: true } }, sender);
  await handler({ type: "ip:get", payload: {} }, sender);

  assert.deepEqual(seen, [{ force: true }, { force: false }]);
});

test("history and intelligence side-effect flags are validated and forwarded", async () => {
  const seen = [];
  const handler = handlerWith(async (options) => {
    seen.push(options);
    return { result: sampleResult, meta: {} };
  });

  const response = await handler(
    {
      type: "ip:get",
      payload: { recordHistory: false, includeIntelligence: false }
    },
    sender
  );
  assert.equal(response.ok, true);
  assert.deepEqual(seen, [{ force: false, recordHistory: false, includeIntelligence: false }]);

  for (const payload of [
    { recordHistory: "no" },
    { includeIntelligence: 0 }
  ]) {
    const invalid = await handler({ type: "ip:get", payload }, sender);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, "INVALID_MESSAGE");
  }
});

test("unknown message types get a structured error", async () => {
  const handler = handlerWith(async () => ({ result: sampleResult, meta: {} }));

  const response = await handler({ type: "ip:delete" }, sender);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "UNKNOWN_MESSAGE");
});

test("malformed messages and payloads are rejected", async () => {
  const handler = handlerWith(async () => ({ result: sampleResult, meta: {} }));

  const missingType = await handler({}, sender);
  assert.equal(missingType.error.code, "UNKNOWN_MESSAGE");

  const nullMessage = await handler(null, sender);
  assert.equal(nullMessage.error.code, "UNKNOWN_MESSAGE");

  const badPayload = await handler({ type: "ip:get", payload: [] }, sender);
  assert.equal(badPayload.error.code, "INVALID_MESSAGE");

  const nullPayload = await handler({ type: "ip:get", payload: null }, sender);
  assert.equal(nullPayload.error.code, "INVALID_MESSAGE");

  const badForce = await handler({ type: "ip:get", payload: { force: "yes" } }, sender);
  assert.equal(badForce.error.code, "INVALID_MESSAGE");
});

test("messages from an unexpected sender are not handled", () => {
  const handler = handlerWith(async () => ({ result: sampleResult, meta: {} }));

  assert.equal(handler({ type: "ip:get" }, { id: "other@example" }), false);
  assert.equal(handler({ type: "ip:get" }, undefined), false);
});

test("omitting runtimeId disables the sender check for tests", async () => {
  const handler = createMessageHandler({
    getResult: async () => ({ result: sampleResult, meta: {} })
  });

  const response = await handler({ type: "ip:get" }, { id: "anyone" });
  assert.equal(response.ok, true);
});

test("AppError codes are preserved in the error envelope", async () => {
  const handler = handlerWith(async () => {
    throw new AppError(ErrorCode.TIMEOUT);
  });

  const response = await handler({ type: "ip:get" }, sender);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "TIMEOUT");
  assert.match(response.error.message, /too long/);
  assert.equal("stack" in response.error, false);
});

test("unexpected exceptions become INTERNAL without leaking details", async () => {
  const handler = handlerWith(async () => {
    throw new Error("secret implementation detail");
  });

  const response = await handler({ type: "ip:get" }, sender);
  assert.equal(response.error.code, "INTERNAL");
  assert.doesNotMatch(response.error.message, /secret/);
});

test("an invalid manager response becomes INTERNAL", async () => {
  const handler = handlerWith(async () => ({ result: "not an object" }));

  const response = await handler({ type: "ip:get" }, sender);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "INTERNAL");
});

test("createMessageHandler validates getResult", () => {
  assert.throws(() => createMessageHandler({}), TypeError);
});

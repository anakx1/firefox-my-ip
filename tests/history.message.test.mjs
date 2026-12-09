import test from "node:test";
import assert from "node:assert/strict";

import { createMessageHandler } from "../background/message-handler.js";

const RUNTIME_ID = "my-ip@test";
const sender = { id: RUNTIME_ID };

const historyData = {
  records: [
    {
      id: "hist-1",
      recordedAt: 1_000,
      ipv4: "203.0.113.7",
      ipv6: null,
      isp: "Example ISP",
      asn: "AS64500",
      initial: true,
      changeStatus: "initial"
    }
  ],
  settings: {
    schemaVersion: 1,
    monitoring: "manual",
    notifications: { enabled: false },
    retention: { maxRecords: 500, maxAgeDays: 90 }
  },
  monitoringSupported: true,
  error: null
};

function makeHistory(overrides = {}) {
  const calls = [];
  return {
    calls,
    async list() {
      calls.push(["list"]);
      return historyData;
    },
    async getSettings() {
      calls.push(["getSettings"]);
      return historyData;
    },
    async setSettings(settings) {
      calls.push(["setSettings", settings]);
      return {
        settings: { ...historyData.settings, ...settings },
        monitoring: { supported: true, scheduled: false, period: null, error: null },
        error: null
      };
    },
    async deleteRecords(ids) {
      calls.push(["deleteRecords", ids]);
      return { deleted: ids.length, history: historyData, error: null };
    },
    async importRecords(records) {
      calls.push(["importRecords", records]);
      return {
        imported: records.length,
        skipped: 0,
        total: records.length,
        history: historyData,
        error: null
      };
    },
    async clearHistory() {
      calls.push(["clearHistory"]);
      return { cleared: true, error: null };
    },
    ...overrides
  };
}

function makeHandler(history = makeHistory()) {
  return createMessageHandler({
    getResult: async () => ({
      result: { ipv4: "203.0.113.7", ipv6: null, status: "ok" },
      meta: {}
    }),
    history,
    runtimeId: RUNTIME_ID
  });
}

test("history list returns records and settings with protocol 4", async () => {
  const response = await makeHandler()({ type: "history:list" }, sender);
  assert.equal(response.ok, true);
  assert.equal(response.meta.protocolVersion, 4);
  assert.equal(response.data.records.length, 1);
  assert.equal(response.data.settings.monitoring, "manual");
});

test("history settings can be read and written through the protocol", async () => {
  const history = makeHistory();
  const handler = makeHandler(history);

  const read = await handler({ type: "history:settings:get" }, sender);
  assert.equal(read.ok, true);
  assert.deepEqual(history.calls[0], ["getSettings"]);

  const settings = {
    monitoring: "15",
    notifications: { enabled: true },
    retention: { maxRecords: 100, maxAgeDays: 30 }
  };
  const written = await handler(
    { type: "history:settings:set", payload: { settings } },
    sender
  );
  assert.equal(written.ok, true);
  assert.equal(written.data.settings.monitoring, "15");
  assert.deepEqual(history.calls[1], ["setSettings", settings]);
});

test("history delete validates IDs and forwards the allowed list", async () => {
  const history = makeHistory();
  const handler = makeHandler(history);

  const response = await handler(
    { type: "history:delete", payload: { ids: ["hist-1", "hist-2"] } },
    sender
  );
  assert.equal(response.ok, true);
  assert.equal(response.data.deleted, 2);
  assert.deepEqual(history.calls[0], ["deleteRecords", ["hist-1", "hist-2"]]);

  for (const payload of [
    {},
    { ids: "hist-1" },
    { ids: [null] },
    { ids: ["x".repeat(101)] }
  ]) {
    const invalid = await handler({ type: "history:delete", payload }, sender);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, "INVALID_MESSAGE");
  }
});

test("history import validates record arrays and forwards normalized candidates", async () => {
  const history = makeHistory();
  const handler = makeHandler(history);
  const records = [historyData.records[0]];

  const response = await handler({ type: "history:import", payload: { records } }, sender);
  assert.equal(response.ok, true);
  assert.equal(response.data.imported, 1);
  assert.deepEqual(history.calls[0], ["importRecords", records]);

  for (const payload of [{}, { records: "nope" }, { records: [null] }, { records: [{}, "x"] }]) {
    const invalid = await handler({ type: "history:import", payload }, sender);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, "INVALID_MESSAGE");
  }
});

test("history import reports invalid background data as INVALID_MESSAGE", async () => {
  const history = makeHistory({
    async importRecords() {
      return {
        imported: 0,
        skipped: 0,
        total: 0,
        history: null,
        error: { code: "TOO_MANY_RECORDS", message: "Too many records." }
      };
    }
  });
  const response = await makeHandler(history)(
    { type: "history:import", payload: { records: [historyData.records[0]] } },
    sender
  );
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "INVALID_MESSAGE");
});

test("history clear works and invalid payloads are rejected", async () => {
  const history = makeHistory();
  const handler = makeHandler(history);

  const cleared = await handler({ type: "history:clear" }, sender);
  assert.equal(cleared.ok, true);
  assert.equal(history.calls[0][0], "clearHistory");

  const invalid = await handler({ type: "history:clear", payload: [] }, sender);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "INVALID_MESSAGE");
});

test("history storage errors become a STORAGE_ERROR envelope", async () => {
  const history = makeHistory({
    async setSettings() {
      return {
        settings: null,
        monitoring: null,
        error: { code: "STORAGE_ERROR", message: "Could not write history settings." }
      };
    }
  });
  const handler = makeHandler(history);

  const response = await handler(
    { type: "history:settings:set", payload: { settings: { monitoring: "5" } } },
    sender
  );
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "STORAGE_ERROR");
  assert.match(response.error.message, /Could not write/);
});

test("history messages are unsupported when no history service is supplied", async () => {
  const handler = createMessageHandler({
    getResult: async () => ({ result: { ipv4: "203.0.113.7" }, meta: {} })
  });

  const response = await handler({ type: "history:list" }, sender);
  assert.equal(response.ok, false);
  assert.equal(response.error.code, "UNKNOWN_MESSAGE");
});

test("history messages still obey sender validation", () => {
  const handler = makeHandler();
  assert.equal(handler({ type: "history:list" }, { id: "other@example" }), false);
});

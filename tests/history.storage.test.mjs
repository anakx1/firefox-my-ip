import test from "node:test";
import assert from "node:assert/strict";

import {
  HISTORY_KEY,
  HISTORY_SETTINGS_KEY
} from "../modules/history/constants.js";
import {
  normalizeHistory,
  normalizeHistoryRecord,
  normalizeHistorySettings
} from "../modules/history/schema.js";
import { createHistoryStore, pruneHistory } from "../modules/history/store.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const START = 1_700_000_000_000;

function makeRecord(overrides = {}) {
  return {
    id: "hist-1",
    recordedAt: START,
    ipv4: "203.0.113.7",
    ipv6: null,
    isp: "Example ISP",
    asn: "AS64500",
    initial: false,
    changes: {
      ipv4: "changed",
      ipv6: "unchanged",
      isp: "unchanged",
      asn: "unchanged"
    },
    changeSummary: ["IPv4 changed"],
    ...overrides
  };
}

function makeStore(area, now = START) {
  return createHistoryStore({ area, now: () => now });
}

test("history persists across a new store instance using the same storage area", async () => {
  const area = createFakeArea();
  const first = makeStore(area);
  const append = await first.appendRecord(makeRecord());

  assert.equal(append.saved, true);
  assert.equal(append.history.records.length, 1);
  assert.equal(area.data.get(HISTORY_KEY).schemaVersion, 1);

  const second = makeStore(area);
  const read = await second.readHistory();
  assert.equal(read.error, null);
  assert.equal(read.history.records.length, 1);
  assert.equal(read.history.records[0].ipv4, "203.0.113.7");
  assert.equal(read.history.records[0].isp, "Example ISP");
});

test("queued notification summaries persist with history state", async () => {
  const area = createFakeArea();
  const store = makeStore(area);
  const written = await store.writeNotificationState({
    lastSignature: "hist-1",
    lastNotifiedAt: START,
    queued: {
      events: ["ip_changed"],
      lines: ["IPv4 changed: 203.0.113.7 → 203.0.113.8"],
      lastRecordId: "hist-2",
      firstQueuedAt: START + 1_000,
      lastQueuedAt: START + 2_000
    }
  });

  assert.equal(written.error, null);
  const read = await store.readHistory();
  assert.deepEqual(read.history.notificationState, {
    lastSignature: "hist-1",
    lastNotifiedAt: START,
    queued: {
      events: ["ip_changed"],
      lines: ["IPv4 changed: 203.0.113.7 → 203.0.113.8"],
      lastRecordId: "hist-2",
      firstQueuedAt: START + 1_000,
      lastQueuedAt: START + 2_000
    }
  });
});

test("settings are validated, clamped and persisted", async () => {
  const area = createFakeArea();
  const store = makeStore(area);
  const written = await store.writeSettings({
    monitoring: "15",
    notifications: { enabled: true, ipChanged: false },
    retention: { maxRecords: 1, maxAgeDays: 99_999 }
  });

  assert.equal(written.error, null);
  assert.equal(written.settings.monitoring, "15");
  assert.equal(written.settings.notifications.enabled, true);
  assert.equal(written.settings.notifications.ipChanged, false);
  assert.equal(written.settings.notifications.ipv4Unavailable, true);
  assert.equal(written.settings.retention.maxRecords, 1);
  assert.equal(written.settings.retention.maxAgeDays, 3_650);

  const read = await store.readSettings();
  assert.deepEqual(read.settings, written.settings);
  assert.ok(area.data.has(HISTORY_SETTINGS_KEY));
});

test("an invalid settings object falls back to safe defaults", () => {
  const settings = normalizeHistorySettings("not settings", START);
  assert.equal(settings.monitoring, "manual");
  assert.equal(settings.notifications.enabled, false);
  assert.equal(settings.retention.maxRecords, 500);
});

test("duplicate record IDs are not appended", async () => {
  const store = makeStore(createFakeArea());
  await store.appendRecord(makeRecord());
  const second = await store.appendRecord(makeRecord({ ipv4: "203.0.113.8" }));

  assert.equal(second.saved, false);
  assert.equal(second.reason, "duplicate_id");
  const read = await store.readHistory();
  assert.equal(read.history.records.length, 1);
});

test("maximum record count is enforced on append", async () => {
  const store = makeStore(createFakeArea());
  for (let index = 0; index < 30; index += 1) {
    await store.appendRecord(
      makeRecord({
        id: `hist-${index}`,
        recordedAt: START + index,
        ipv4: `203.0.113.${index + 1}`
      }),
      { retention: { maxRecords: 25, maxAgeDays: 90 } }
    );
  }

  const read = await store.readHistory();
  assert.equal(read.history.records.length, 25);
  assert.equal(read.history.records[0].id, "hist-29");
  assert.equal(read.history.records[24].id, "hist-5");
});

test("age retention removes old records and can leave an empty history", async () => {
  const store = makeStore(createFakeArea(), START + 3 * 24 * 60 * 60 * 1000);
  await store.appendRecord(
    makeRecord({ recordedAt: START, id: "hist-old" }),
    { retention: { maxRecords: 500, maxAgeDays: 1 } }
  );

  const read = await store.readHistory();
  assert.equal(read.history.records.length, 0);
});

test("manual deletion and full clearing leave other settings intact", async () => {
  const area = createFakeArea();
  const store = makeStore(area);
  await store.writeSettings({ monitoring: "30", retention: { maxRecords: 100, maxAgeDays: 30 } });
  await store.appendRecord(makeRecord({ id: "a" }));
  await store.appendRecord(makeRecord({ id: "b", ipv4: "203.0.113.8" }));

  const deleted = await store.deleteRecords(["a"]);
  assert.equal(deleted.error, null);
  assert.equal(deleted.deleted, 1);
  assert.equal(deleted.history.records.length, 1);

  const cleared = await store.clearHistory();
  assert.equal(cleared.cleared, true);
  assert.equal((await store.readHistory()).history.records.length, 0);
  assert.equal((await store.readSettings()).settings.monitoring, "30");
});

test("corrupted records are dropped without discarding valid records", () => {
  const history = normalizeHistory(
    {
      schemaVersion: 1,
      records: [
        makeRecord({ id: "valid" }),
        makeRecord({ id: "bad-ip", ipv4: "999.999.999.999" }),
        makeRecord({ id: "valid", ipv4: "203.0.113.9" }),
        makeRecord({ id: "bad-time", recordedAt: START + 999_999_999 })
      ],
      notificationState: { lastSignature: "sig", lastNotifiedAt: START }
    },
    START
  );

  assert.equal(history.records.length, 1);
  assert.equal(history.records[0].id, "valid");
  assert.equal(history.notificationState.lastSignature, "sig");
});

test("an unchanged record without an initial marker is rejected", () => {
  const record = normalizeHistoryRecord(
    makeRecord({
      changes: {
        ipv4: "unchanged",
        ipv6: "unchanged",
        isp: "unchanged",
        asn: "unchanged"
      },
      changeSummary: []
    }),
    START
  );
  assert.equal(record, null);
});

test("pruneHistory sorts newest first and preserves notification state", () => {
  const records = Array.from({ length: 30 }, (_, index) =>
    makeRecord({ id: `record-${index}`, recordedAt: START + index })
  );
  const pruned = pruneHistory(
    {
      schemaVersion: 1,
      records,
      notificationState: { lastSignature: "x", lastNotifiedAt: START },
      updatedAt: START
    },
    { maxRecords: 25, maxAgeDays: 90 },
    START + 100
  );

  assert.equal(pruned.records.length, 25);
  assert.equal(pruned.records[0].id, "record-29");
  assert.equal(pruned.records[24].id, "record-5");
  assert.equal(pruned.notificationState.lastSignature, "x");
});

test("storage failures are reported as errors, not thrown", async () => {
  const area = createFakeArea();
  const store = makeStore(area);
  area.failSet = new Error("quota");

  const append = await store.appendRecord(makeRecord());
  assert.equal(append.saved, false);
  assert.equal(append.error.code, "STORAGE_ERROR");

  area.failSet = null;
  area.failGet = new Error("read failed");
  const read = await store.readHistory();
  assert.equal(read.error.code, "STORAGE_ERROR");
  assert.deepEqual(read.history.records, []);
});

test("invalid records fail without overwriting existing history", async () => {
  const store = makeStore(createFakeArea());
  await store.appendRecord(makeRecord({ id: "good" }));
  const invalid = await store.appendRecord(makeRecord({ id: "bad", ipv4: "not-an-ip" }));

  assert.equal(invalid.saved, false);
  assert.equal(invalid.error.code, "INVALID_RECORD");
  const read = await store.readHistory();
  assert.equal(read.history.records.length, 1);
});

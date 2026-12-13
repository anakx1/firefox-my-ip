import test from "node:test";
import assert from "node:assert/strict";

import { HISTORY_KEY } from "../modules/history/constants.js";
import { toJson } from "../modules/history/export.js";
import {
  MAX_IMPORT_CHARS,
  MAX_IMPORT_RECORDS,
  parseHistoryImport
} from "../modules/history/import.js";
import { createHistoryStore } from "../modules/history/store.js";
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
    initial: true,
    changes: {
      ipv4: "initial",
      ipv6: "unchanged",
      isp: "unchanged",
      asn: "unchanged"
    },
    changeStatus: "initial",
    changeSummary: ["Initial observation"],
    ...overrides
  };
}

function exportText(records) {
  return toJson(records, { exportedAt: START });
}

test("a valid JSON export is parsed into normalized records", () => {
  const parsed = parseHistoryImport(exportText([makeRecord()]), { now: () => START });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].id, "hist-1");
  assert.equal(parsed.records[0].ipv4, "203.0.113.7");
  assert.equal(parsed.total, 1);
  assert.equal(parsed.skipped, 0);
});

test("malformed, empty, wrong-schema and wrong-shape imports are rejected", () => {
  assert.equal(parseHistoryImport(null).error.code, "INVALID_IMPORT");
  assert.equal(parseHistoryImport("").error.code, "EMPTY_IMPORT");
  assert.equal(parseHistoryImport("{").error.code, "INVALID_JSON");
  assert.equal(
    parseHistoryImport(JSON.stringify({ schemaVersion: 99, records: [] })).error.code,
    "UNSUPPORTED_SCHEMA"
  );
  assert.equal(
    parseHistoryImport(JSON.stringify({ schemaVersion: 1, records: {} })).error.code,
    "INVALID_IMPORT"
  );
});

test("JSON imports normalize and return network labels", () => {
  const text = JSON.stringify({
    schemaVersion: 1,
    exportedAt: new Date(START).toISOString(),
    selection: "complete",
    count: 1,
    labels: [
      { id: "home", name: "Home", type: "asn", value: "64500" },
      { id: "office", name: "Office", type: "prefix", value: "203.0.113.77/24" },
      { id: "bad", name: "", type: "asn", value: "AS1" }
    ],
    records: [makeRecord()]
  });
  const parsed = parseHistoryImport(text, { now: () => START });

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.labels, [
    { id: "home", name: "Home", type: "asn", value: "AS64500" },
    { id: "office", name: "Office", type: "prefix", value: "203.0.113.0/24" }
  ]);
  assert.equal(parsed.labelCount, 2);
  assert.equal(parsed.labelsSkipped, 1);
});

test("individual invalid and duplicate records are skipped", () => {
  const parsed = parseHistoryImport(
    exportText([
      makeRecord(),
      makeRecord({ ipv4: "203.0.113.8" }),
      makeRecord({ id: "bad", ipv4: "999.1.1.1" }),
      makeRecord({ id: "old", recordedAt: START + 999_999_999 })
    ]),
    { now: () => START }
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.duplicates, 1);
  assert.equal(parsed.invalid, 2);
  assert.equal(parsed.skipped, 3);
});

test("imports of empty, oversized or too-many-record files are rejected", () => {
  assert.equal(parseHistoryImport(exportText([]), { now: () => START }).error.code, "NO_VALID_RECORDS");
  assert.equal(
    parseHistoryImport("x".repeat(MAX_IMPORT_CHARS + 1), { now: () => START }).error.code,
    "IMPORT_TOO_LARGE"
  );

  const tooMany = {
    schemaVersion: 1,
    records: Array.from({ length: MAX_IMPORT_RECORDS + 1 }, (_, index) =>
      makeRecord({ id: `hist-${index}`, recordedAt: START + index })
    )
  };
  assert.equal(parseHistoryImport(JSON.stringify(tooMany), { now: () => START }).error.code, "TOO_MANY_RECORDS");
});

test("store import merges valid records, skips existing IDs and prunes retention", async () => {
  const area = createFakeArea();
  const store = createHistoryStore({ area, now: () => START + 10 });
  await store.appendRecord(makeRecord({ id: "existing" }));

  const result = await store.importRecords(
    [
      makeRecord({ id: "imported-new", recordedAt: START + 5 }),
      makeRecord({ id: "existing", recordedAt: START + 6 }),
      makeRecord({ id: "invalid", ipv4: "not-an-ip" })
    ],
    { retention: { maxRecords: 2, maxAgeDays: 90 } }
  );

  assert.equal(result.error, null);
  assert.equal(result.total, 3);
  assert.equal(result.imported, 1);
  assert.equal(result.skipped, 2);
  assert.equal(result.history.records.length, 2);
  assert.deepEqual(
    result.history.records.map((record) => record.id),
    ["imported-new", "existing"]
  );
  assert.equal(area.data.get(HISTORY_KEY).records.length, 2);
});

test("store import is explicit about empty, oversized and storage failures", async () => {
  const area = createFakeArea();
  const store = createHistoryStore({ area, now: () => START });

  assert.equal((await store.importRecords(null)).error.code, "INVALID_RECORD");
  const tooMany = Array.from({ length: MAX_IMPORT_RECORDS + 1 }, () => ({}));
  assert.equal((await store.importRecords(tooMany)).error.code, "TOO_MANY_RECORDS");

  area.failSet = new Error("quota");
  const failed = await store.importRecords([makeRecord({ id: "write-failure" })]);
  assert.equal(failed.imported, 0);
  assert.equal(failed.error.code, "STORAGE_ERROR");
});

test("store import does not overwrite existing history when no record is valid", async () => {
  const store = createHistoryStore({ area: createFakeArea(), now: () => START });
  await store.appendRecord(makeRecord({ id: "existing" }));
  const result = await store.importRecords([makeRecord({ id: "bad", ipv4: "not-an-ip" })]);

  assert.equal(result.imported, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.history.records.length, 1);
  assert.equal(result.history.records[0].id, "existing");
});

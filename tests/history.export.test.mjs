import test from "node:test";
import assert from "node:assert/strict";

import {
  historyExportFilename,
  toCsv,
  toJson
} from "../modules/history/export.js";

const START = 1_700_000_000_000;

function record(overrides = {}) {
  return {
    id: "hist-1",
    recordedAt: START,
    ipv4: "203.0.113.7",
    ipv6: null,
    isp: "Example ISP",
    asn: "AS64500",
    initial: true,
    changeStatus: "initial",
    changeSummary: ["Initial observation"],
    ...overrides
  };
}

test("CSV contains the header and escaped values for every record", () => {
  const csv = toCsv([
    record(),
    record({
      id: "hist-2",
      ipv4: null,
      ipv6: "2001:db8::1",
      isp: "ISP, Inc.",
      asn: "AS64501",
      changeStatus: "ipv4_unavailable",
      changeSummary: ["IPv4 removed (was 203.0.113.7)"]
    })
  ]);

  assert.match(csv, /^recorded_at,ipv4,ipv6,isp,asn,change_status,change_summary,record_id\r\n/);
  assert.match(csv, /203\.0\.113\.7/);
  assert.match(csv, /"ISP, Inc\."/);
  assert.match(csv, /ipv4_unavailable/);
  assert.equal(csv.endsWith("\r\n"), true);
});

test("CSV neutralizes spreadsheet formulas in provider fields", () => {
  const csv = toCsv([
    record({
      isp: "=HYPERLINK(\"https://example.test\")",
      asn: "+123",
      changeSummary: ["@SUM(1,1)"]
    })
  ]);

  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'\+123/);
  assert.match(csv, /'@SUM/);
});

test("JSON exports include metadata, selection, count and records", () => {
  const json = toJson([record()], { selection: "selected", exportedAt: START });
  const parsed = JSON.parse(json);

  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.selection, "selected");
  assert.equal(parsed.count, 1);
  assert.equal(parsed.exportedAt, new Date(START).toISOString());
  assert.equal(parsed.records[0].id, "hist-1");
  assert.equal(parsed.records[0].ipv4, "203.0.113.7");
});

test("an empty complete export is explicit and does not invent records", () => {
  const parsed = JSON.parse(toJson([], { selection: "complete", exportedAt: START }));
  assert.equal(parsed.count, 0);
  assert.deepEqual(parsed.records, []);
  assert.deepEqual(parsed.labels, []);
  assert.equal(parsed.labelCount, 0);
});

test("JSON exports include network labels but never webhook configuration", () => {
  const labels = [{ id: "home", name: "Home", type: "asn", value: "AS64500" }];
  const parsed = JSON.parse(
    toJson([record()], {
      selection: "complete",
      exportedAt: START,
      labels,
      webhook: { url: "https://secret.example/hook?token=abc", token: "abc" }
    })
  );

  assert.deepEqual(parsed.labels, labels);
  assert.equal(parsed.labelCount, 1);
  assert.equal(JSON.stringify(parsed).includes("secret.example"), false);
  assert.equal(JSON.stringify(parsed).includes("token"), false);
});

test("export filenames are stable and timestamped", () => {
  assert.equal(historyExportFilename("csv", START), "my-ip-history-2023-11-14T22-13-20-000Z.csv");
  assert.equal(historyExportFilename("json", START), "my-ip-history-2023-11-14T22-13-20-000Z.json");
  assert.equal(historyExportFilename("unknown", START).endsWith(".csv"), true);
});

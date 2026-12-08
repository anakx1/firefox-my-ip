import test from "node:test";
import assert from "node:assert/strict";

import {
  changeStatusLabel,
  changeStatusState,
  changeSummaryText,
  filterHistoryRecords,
  formatHistoryTime
} from "../modules/history/format.js";

function record(overrides = {}) {
  return {
    id: "hist-1",
    recordedAt: 1_700_000_000_000,
    ipv4: "203.0.113.7",
    ipv6: null,
    isp: "Example ISP",
    asn: "AS64500",
    initial: false,
    changeStatus: "ipv4_changed",
    changes: {
      ipv4: "changed",
      ipv6: "unchanged",
      isp: "unchanged",
      asn: "unchanged"
    },
    changeSummary: ["IPv4 changed: 203.0.113.7 → 203.0.113.8"],
    ...overrides
  };
}

test("status labels and CSS states cover every history status", () => {
  assert.equal(changeStatusLabel("initial"), "Initial observation");
  assert.equal(changeStatusLabel("ipv4_changed"), "IPv4 changed");
  assert.equal(changeStatusLabel("ipv6_available"), "IPv6 became available");
  assert.equal(changeStatusLabel("ipv4_unavailable"), "IPv4 unavailable");
  assert.equal(changeStatusLabel("multiple_changes"), "Multiple changes");
  assert.equal(changeStatusLabel("unknown"), "Changed");

  assert.equal(changeStatusState("initial"), "initial");
  assert.equal(changeStatusState("ipv4_unavailable"), "warning");
  assert.equal(changeStatusState("ipv6_available"), "available");
  assert.equal(changeStatusState("isp_changed"), "changed");
});

test("change summaries fall back to their status label", () => {
  assert.equal(
    changeSummaryText(record()),
    "IPv4 changed: 203.0.113.7 → 203.0.113.8"
  );
  assert.equal(
    changeSummaryText(record({ changeSummary: [], changeStatus: "isp_changed" })),
    "ISP changed"
  );
});

test("search matches addresses, providers, statuses and summaries", () => {
  const records = [
    record(),
    record({
      id: "hist-2",
      ipv4: null,
      ipv6: "2001:db8::1",
      isp: "New ISP",
      asn: "AS64501",
      changeStatus: "ipv6_available",
      changes: {
        ipv4: "unchanged",
        ipv6: "added",
        isp: "unchanged",
        asn: "unchanged"
      },
      changeSummary: ["IPv6 added"]
    })
  ];

  assert.equal(filterHistoryRecords(records, { query: "203.0.113.7" }).length, 1);
  assert.equal(filterHistoryRecords(records, { query: "new isp" }).length, 1);
  assert.equal(filterHistoryRecords(records, { query: "64501" }).length, 1);
  assert.equal(filterHistoryRecords(records, { query: "IPv6 changed" }).length, 0);
  assert.equal(filterHistoryRecords(records, { query: "ipv6" }).length, 1);
});

test("history filters distinguish IP families, provider changes and initial rows", () => {
  const records = [
    record({ id: "v4" }),
    record({
      id: "v6",
      ipv4: null,
      ipv6: "2001:db8::1",
      changeStatus: "ipv6_available",
      changes: { ipv4: "unchanged", ipv6: "added", isp: "unchanged", asn: "unchanged" }
    }),
    record({
      id: "isp",
      changeStatus: "isp_changed",
      changes: { ipv4: "unchanged", ipv6: "unchanged", isp: "changed", asn: "unchanged" }
    }),
    record({
      id: "asn",
      changeStatus: "asn_changed",
      changes: { ipv4: "unchanged", ipv6: "unchanged", isp: "unchanged", asn: "changed" }
    }),
    record({
      id: "initial",
      initial: true,
      changeStatus: "initial",
      changes: { ipv4: "unchanged", ipv6: "unchanged", isp: "unchanged", asn: "unchanged" }
    })
  ];

  assert.deepEqual(filterHistoryRecords(records, { filter: "ipv4" }).map((r) => r.id), ["v4"]);
  assert.deepEqual(filterHistoryRecords(records, { filter: "ipv6" }).map((r) => r.id), ["v6"]);
  assert.deepEqual(filterHistoryRecords(records, { filter: "ip" }).map((r) => r.id), ["v4", "v6"]);
  assert.deepEqual(filterHistoryRecords(records, { filter: "isp" }).map((r) => r.id), ["isp"]);
  assert.deepEqual(filterHistoryRecords(records, { filter: "asn" }).map((r) => r.id), ["asn"]);
  assert.deepEqual(filterHistoryRecords(records, { filter: "initial" }).map((r) => r.id), [
    "initial"
  ]);
});

test("time formatting is explicit for invalid timestamps", () => {
  assert.equal(formatHistoryTime(0), "Not available");
  assert.equal(formatHistoryTime("nope"), "Not available");
  assert.match(formatHistoryTime(1_700_000_000_000, "en-US"), /2023/);
});

import test from "node:test";
import assert from "node:assert/strict";

import { buildHistoryInsights } from "../modules/history/insights.js";
import {
  formatHistoryWeek,
  formatObservedDuration
} from "../modules/history/format.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2023, 10, 15, 12, 0, 0); // Wednesday

function record(overrides = {}) {
  return {
    id: "hist-1",
    recordedAt: NOW,
    ipv4: "203.0.113.7",
    ipv6: null,
    initial: false,
    changeStatus: "ipv4_changed",
    changes: {
      ipv4: "changed",
      ipv6: "unchanged",
      isp: "unchanged",
      asn: "unchanged"
    },
    ...overrides
  };
}

test("observed time per IP is the first-to-last span in recorded checks", () => {
  const insights = buildHistoryInsights(
    [
      record({ id: "a", recordedAt: NOW - 3 * DAY, ipv4: "203.0.113.7" }),
      record({ id: "b", recordedAt: NOW - 2 * DAY, ipv4: "203.0.113.8" }),
      record({ id: "c", recordedAt: NOW - DAY, ipv4: "203.0.113.7" })
    ],
    { now: NOW }
  );

  assert.equal(insights.observations, 3);
  assert.equal(insights.changes, 3);
  assert.equal(insights.addresses[0].address, "203.0.113.7");
  assert.equal(insights.addresses[0].observedMs, 2 * DAY);
  assert.equal(insights.addresses[0].observations, 2);
  assert.equal(insights.addresses[1].address, "203.0.113.8");
  assert.equal(insights.addresses[1].observedMs, 0);
});

test("IPv4 and IPv6 are tracked separately and canonical IPv6 forms merge", () => {
  const insights = buildHistoryInsights(
    [
      record({ id: "a", recordedAt: NOW - DAY, ipv4: "203.0.113.7", ipv6: "2001:0db8::1" }),
      record({ id: "b", recordedAt: NOW, ipv4: "203.0.113.7", ipv6: "2001:db8:0:0:0:0:0:1" })
    ],
    { now: NOW }
  );

  assert.deepEqual(
    insights.addresses.map((entry) => [entry.address, entry.families.join("/")]),
    [
      ["203.0.113.7", "ipv4"],
      ["2001:db8::1", "ipv6"]
    ]
  );
});

test("weekly buckets count change records and keep zero-filled weeks", () => {
  const insights = buildHistoryInsights(
    [
      record({ id: "initial", recordedAt: NOW - 21 * DAY, initial: true, changeStatus: "initial" }),
      record({ id: "old", recordedAt: NOW - 16 * DAY }),
      record({ id: "recent-a", recordedAt: NOW - 2 * DAY }),
      record({ id: "recent-b", recordedAt: NOW - DAY }),
      record({ id: "unchanged", recordedAt: NOW, changes: {
        ipv4: "unchanged",
        ipv6: "unchanged",
        isp: "unchanged",
        asn: "unchanged"
      } })
    ],
    { now: NOW, weeks: 4 }
  );

  assert.equal(insights.weekly.length, 4);
  assert.equal(insights.weekly[1].changes, 1);
  assert.equal(insights.weekly[2].changes, 0);
  assert.equal(insights.weekly[3].changes, 2);
  assert.equal(insights.changes, 3);
  assert.equal(insights.observations, 5);
});

test("the weekly window is bounded and invalid records are ignored", () => {
  const insights = buildHistoryInsights(null, { now: NOW, weeks: 999 });
  assert.equal(insights.weekly.length, 52);
  assert.equal(insights.observations, 0);
  assert.equal(insights.firstAt, null);

  const filtered = buildHistoryInsights(
    [record({ recordedAt: 0 }), record({ recordedAt: "bad" }), record()],
    { now: NOW, weeks: 2 }
  );
  assert.equal(filtered.observations, 1);
});

test("duration and week labels are explicit about short spans", () => {
  assert.equal(formatObservedDuration(0), "one observation");
  assert.equal(formatObservedDuration(30_000), "less than a minute");
  assert.equal(formatObservedDuration(5 * 60_000), "5 min");
  assert.equal(formatObservedDuration(90 * 60_000), "1 hr 30 min");
  assert.equal(formatObservedDuration(50 * 60 * 60_000), "2 days 2 hr");
  assert.match(formatHistoryWeek(NOW, "en-US"), /Nov/);
});

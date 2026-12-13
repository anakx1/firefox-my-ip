import test from "node:test";
import assert from "node:assert/strict";

import { createHistoryStore } from "../modules/history/store.js";
import { createHistoryRecorder } from "../modules/history/recorder.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const START = 1_700_000_000_000;

function makeResult({
  ipv4 = "203.0.113.7",
  ipv6 = null,
  isp = "Example ISP",
  asn = "AS64500",
  completedAt = START,
  stale = false,
  intelligenceStatus = "ok",
  errors = { ipv4: null, ipv6: null }
} = {}) {
  return {
    ipv4,
    ipv6,
    status: ipv4 || ipv6 ? "ok" : "error",
    errors,
    completedAt,
    stale,
    intelligence: {
      status: intelligenceStatus,
      stale: stale || intelligenceStatus !== "ok",
      ip: ipv4 ?? ipv6,
      data: { isp, asn }
    }
  };
}

function makeHarness() {
  let current = START;
  let counter = 0;
  const now = () => current;
  now.advance = (ms) => {
    current += ms;
  };
  const area = createFakeArea();
  const store = createHistoryStore({ area, now });
  const recorder = createHistoryRecorder({
    store,
    now,
    generateId: () => `hist-${++counter}`
  });
  return { area, store, recorder, now };
}

test("the first successful observation becomes an initial history record", async () => {
  const { store, recorder } = makeHarness();
  const outcome = await recorder.record(makeResult());

  assert.equal(outcome.recorded, true);
  assert.equal(outcome.reason, "initial");
  assert.equal(outcome.record.initial, true);
  assert.equal(outcome.record.changeStatus, "initial");
  assert.equal(outcome.record.ipv4, "203.0.113.7");
  assert.equal(outcome.record.isp, "Example ISP");
  assert.equal(outcome.record.asn, "AS64500");
  assert.deepEqual((await store.readHistory()).history.records, [outcome.record]);
});

test("unchanged observations do not create duplicate records", async () => {
  const { store, recorder, now } = makeHarness();
  await recorder.record(makeResult());
  now.advance(5_000);
  const second = await recorder.record(makeResult({ completedAt: now() }));

  assert.equal(second.recorded, false);
  assert.equal(second.reason, "unchanged");
  assert.equal((await store.readHistory()).history.records.length, 1);
});

test("IPv4, IPv6 and both-changing observations append one record each", async () => {
  const { recorder, now } = makeHarness();
  await recorder.record(makeResult({ ipv6: "2001:db8::1" }));
  now.advance(1_000);

  const ipv4 = await recorder.record(
    makeResult({ ipv4: "203.0.113.8", ipv6: "2001:db8::1", completedAt: now() })
  );
  assert.equal(ipv4.record.changeStatus, "ipv4_changed");

  now.advance(1_000);
  const both = await recorder.record(
    makeResult({ ipv4: "203.0.113.9", ipv6: "2001:db8::2", completedAt: now() })
  );
  assert.equal(both.record.changeStatus, "ip_both_changed");

  now.advance(1_000);
  const ipv6 = await recorder.record(
    makeResult({ ipv4: "203.0.113.9", ipv6: "2001:db8::3", completedAt: now() })
  );
  assert.equal(ipv6.record.changeStatus, "ipv6_changed");
});

test("ISP and ASN changes are recorded even when the IP is unchanged", async () => {
  const { recorder, now } = makeHarness();
  await recorder.record(makeResult());
  now.advance(1_000);

  const isp = await recorder.record(makeResult({ isp: "New ISP", completedAt: now() }));
  assert.equal(isp.record.changeStatus, "isp_changed");
  assert.equal(isp.record.ipv4, "203.0.113.7");

  now.advance(1_000);
  const asn = await recorder.record(
    makeResult({ isp: "New ISP", asn: "AS64501", completedAt: now() })
  );
  assert.equal(asn.record.changeStatus, "asn_changed");
});

test("a temporary intelligence failure does not erase ISP or create a false change", async () => {
  const { recorder, now } = makeHarness();
  await recorder.record(makeResult());
  now.advance(1_000);
  const failedProvider = await recorder.record(
    makeResult({ intelligenceStatus: "error", completedAt: now() })
  );

  assert.equal(failedProvider.recorded, false);
  assert.equal(failedProvider.reason, "unchanged");
});

test("a failed family is unknown and does not record a removal", async () => {
  const { store, recorder, now } = makeHarness();
  await recorder.record(makeResult({ ipv6: "2001:db8::1" }));
  now.advance(1_000);

  const failed = await recorder.record(
    makeResult({
      ipv4: null,
      ipv6: "2001:db8::1",
      completedAt: now(),
      errors: {
        ipv4: { code: "NETWORK", message: "The IPv4 lookup failed." },
        ipv6: null
      }
    })
  );

  assert.equal(failed.recorded, false);
  assert.equal(failed.reason, "unknown");
  const read = await store.readHistory();
  assert.equal(read.history.records.length, 1);
  assert.deepEqual(read.history.pendingRemovals, { ipv4: 0, ipv6: 0 });
});

test("a removal is recorded only after two confirmed absences and survives a restart", async () => {
  const { area, store, recorder, now } = makeHarness();
  await recorder.record(makeResult({ ipv6: "2001:db8::1" }));
  now.advance(1_000);

  const firstAbsence = await recorder.record(
    makeResult({ ipv4: null, ipv6: "2001:db8::1", completedAt: now() })
  );
  assert.equal(firstAbsence.recorded, false);
  assert.equal(firstAbsence.reason, "pending_removal");
  assert.deepEqual((await store.readHistory()).history.pendingRemovals, {
    ipv4: 1,
    ipv6: 0
  });

  const restarted = createHistoryStore({ area, now });
  const restartedRecorder = createHistoryRecorder({
    store: restarted,
    now,
    generateId: () => "hist-removal"
  });
  now.advance(1_000);
  const secondAbsence = await restartedRecorder.record(
    makeResult({ ipv4: null, ipv6: "2001:db8::1", completedAt: now() })
  );

  assert.equal(secondAbsence.recorded, true);
  assert.equal(secondAbsence.record.changeStatus, "ipv4_unavailable");
  assert.equal(secondAbsence.record.ipv4, null);
  assert.equal(secondAbsence.record.ipv6, "2001:db8::1");
  const read = await restarted.readHistory();
  assert.equal(read.history.records.length, 2);
  assert.deepEqual(read.history.pendingRemovals, { ipv4: 0, ipv6: 0 });
});

test("cached results do not count as new observations", async () => {
  const { store, recorder, now } = makeHarness();
  await recorder.record(makeResult({ ipv6: "2001:db8::1" }));
  now.advance(1_000);
  await recorder.record(makeResult({ ipv4: null, ipv6: "2001:db8::1", completedAt: now() }));

  const cached = await recorder.record(
    makeResult({ ipv4: null, ipv6: "2001:db8::1", completedAt: now() }),
    { cached: true }
  );
  assert.equal(cached.recorded, false);
  assert.equal(cached.reason, "cached");
  assert.deepEqual((await store.readHistory()).history.pendingRemovals, {
    ipv4: 1,
    ipv6: 0
  });

  now.advance(1_000);
  const confirmed = await recorder.record(
    makeResult({ ipv4: null, ipv6: "2001:db8::1", completedAt: now() })
  );
  assert.equal(confirmed.recorded, true);
  assert.equal(confirmed.record.changeStatus, "ipv4_unavailable");
});

test("stale and failed results are never written to history", async () => {
  const { recorder, now } = makeHarness();
  await recorder.record(makeResult());
  now.advance(1_000);

  const stale = await recorder.record(makeResult({ stale: true, completedAt: now() }));
  assert.equal(stale.recorded, false);
  assert.equal(stale.reason, "stale");

  const empty = await recorder.record(
    makeResult({ ipv4: null, ipv6: null, intelligenceStatus: "error", completedAt: now() })
  );
  assert.equal(empty.recorded, false);
  assert.equal(empty.reason, "not_successful");
});

test("an older cached result cannot rewind the history timeline", async () => {
  const { recorder, now } = makeHarness();
  await recorder.record(makeResult({ completedAt: START }));
  now.advance(10_000);
  await recorder.record(makeResult({ ipv4: "203.0.113.8", completedAt: now() }));

  const old = await recorder.record(
    makeResult({ ipv4: "203.0.113.7", completedAt: START })
  );
  assert.equal(old.recorded, false);
  assert.equal(old.reason, "older_than_history");
});

test("concurrent identical observations produce only one record", async () => {
  const { store, recorder } = makeHarness();
  const [first, second] = await Promise.all([
    recorder.record(makeResult()),
    recorder.record(makeResult())
  ]);

  assert.equal([first.recorded, second.recorded].filter(Boolean).length, 1);
  assert.equal((await store.readHistory()).history.records.length, 1);
});

test("a history read failure does not overwrite or append to unknown history", async () => {
  let appended = 0;
  const recorder = createHistoryRecorder({
    store: {
      async readHistory() {
        return {
          history: { records: [], notificationState: {} },
          error: { code: "STORAGE_ERROR", message: "read failed" }
        };
      },
      async appendRecord() {
        appended += 1;
        return { saved: false, history: null, record: null, error: null };
      },
      async readSettings() {
        return { settings: { retention: { maxRecords: 500, maxAgeDays: 90 } }, error: null };
      }
    },
    now: () => START
  });

  const outcome = await recorder.record(makeResult());
  assert.equal(outcome.recorded, false);
  assert.equal(outcome.reason, "storage_error");
  assert.equal(outcome.error.code, "STORAGE_ERROR");
  assert.equal(appended, 0);
});

test("history records survive a recorder restart through storage", async () => {
  const { area, recorder, now } = makeHarness();
  await recorder.record(makeResult());
  now.advance(1_000);
  await recorder.record(makeResult({ ipv4: "203.0.113.8", completedAt: now() }));

  const restarted = createHistoryStore({ area, now });
  const read = await restarted.readHistory();
  assert.equal(read.history.records.length, 2);
  assert.equal(read.history.records[0].ipv4, "203.0.113.8");
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  MONITOR_ALARM_NAME
} from "../modules/history/constants.js";
import { createMonitoring, monitoringPeriod } from "../modules/history/monitoring.js";

function makeAlarms() {
  const listeners = [];
  const calls = [];
  const active = new Map();
  return {
    calls,
    active,
    listeners,
    async get(name) {
      return active.get(name) ?? null;
    },
    async create(name, options) {
      calls.push({ type: "create", name, options });
      active.set(name, { name, ...options });
    },
    async clear(name) {
      calls.push({ type: "clear", name });
      return active.delete(name);
    },
    onAlarm: {
      addListener(listener) {
        listeners.push(listener);
      }
    }
  };
}

test("only the supported monitoring intervals map to alarm periods", () => {
  assert.equal(monitoringPeriod("manual"), null);
  assert.equal(monitoringPeriod("5"), 5);
  assert.equal(monitoringPeriod("15"), 15);
  assert.equal(monitoringPeriod("30"), 30);
  assert.equal(monitoringPeriod("60"), 60);
  assert.equal(monitoringPeriod("7"), null);
});

test("manual mode clears the alarm and an interval creates it", async () => {
  const alarms = makeAlarms();
  const monitoring = createMonitoring({ alarms, onAlarm: async () => ({ checked: true }) });

  const manual = await monitoring.sync({ monitoring: "manual" });
  assert.equal(manual.scheduled, false);
  assert.equal(alarms.active.has(MONITOR_ALARM_NAME), false);

  const enabled = await monitoring.sync({ monitoring: "15" });
  assert.equal(enabled.scheduled, true);
  assert.equal(enabled.period, 15);
  assert.deepEqual(alarms.active.get(MONITOR_ALARM_NAME), {
    name: MONITOR_ALARM_NAME,
    periodInMinutes: 15,
    delayInMinutes: 15
  });
});

test("reconciliation does not recreate an alarm with the same period", async () => {
  const alarms = makeAlarms();
  const monitoring = createMonitoring({ alarms, onAlarm: async () => ({}) });
  await monitoring.sync({ monitoring: "30" });
  const creates = alarms.calls.filter((call) => call.type === "create").length;

  await monitoring.sync({ monitoring: "30" });
  assert.equal(alarms.calls.filter((call) => call.type === "create").length, creates);
});

test("changing the interval replaces the existing alarm", async () => {
  const alarms = makeAlarms();
  const monitoring = createMonitoring({ alarms, onAlarm: async () => ({}) });
  await monitoring.sync({ monitoring: "5" });
  await monitoring.sync({ monitoring: "60" });

  assert.equal(alarms.active.get(MONITOR_ALARM_NAME).periodInMinutes, 60);
  assert.equal(alarms.calls.filter((call) => call.type === "clear").length >= 1, true);
});

test("monitoring degrades safely when alarms are unavailable", async () => {
  const monitoring = createMonitoring({ alarms: null, onAlarm: async () => ({}) });
  const result = await monitoring.sync({ monitoring: "5" });
  assert.equal(result.supported, false);
  assert.equal(result.scheduled, false);
  assert.equal(monitoring.install(), false);
});

test("alarm creation errors are reported without throwing", async () => {
  const errors = [];
  const alarms = makeAlarms();
  alarms.create = async () => {
    throw new Error("alarm denied");
  };
  const monitoring = createMonitoring({
    alarms,
    onAlarm: async () => ({}),
    onError: (error) => errors.push(error)
  });

  const result = await monitoring.sync({ monitoring: "5" });
  assert.equal(result.error.code, "MONITOR_ERROR");
  assert.equal(errors.length, 1);
});

test("the installed listener runs only for the monitoring alarm and prevents overlap", async () => {
  const alarms = makeAlarms();
  let release;
  let calls = 0;
  const running = new Promise((resolve) => {
    release = resolve;
  });
  const monitoring = createMonitoring({
    alarms,
    onAlarm: async () => {
      calls += 1;
      await running;
      return { checked: true };
    }
  });
  monitoring.install();

  const first = alarms.listeners[0]({ name: "other-alarm" });
  assert.equal(first, undefined);

  const resultPromise = alarms.listeners[0]({ name: MONITOR_ALARM_NAME });
  const skipped = await monitoring.trigger();
  assert.equal(skipped.skipped, true);
  release();
  await resultPromise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
});

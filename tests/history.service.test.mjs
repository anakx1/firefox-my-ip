import test from "node:test";
import assert from "node:assert/strict";

import { createHistoryService } from "../background/history-service.js";
import { MONITOR_ALARM_NAME } from "../modules/history/constants.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const START = 1_700_000_000_000;

function makeApi() {
  const alarmListeners = [];
  const alarms = new Map();
  const created = [];
  return {
    alarmListeners,
    alarms,
    created,
    api: {
      runtime: {
        getURL: (path) => `moz-extension://test/${path}`,
        onStartup: { addListener() {} },
        onInstalled: { addListener() {} }
      },
      storage: {
        onChanged: { addListener() {} }
      },
      permissions: {
        contains: async () => true
      },
      notifications: {
        create: async (id, options) => {
          created.push({ id, options });
          return id;
        }
      },
      alarms: {
        async get(name) {
          return alarms.get(name) ?? null;
        },
        async create(name, options) {
          alarms.set(name, { name, ...options });
        },
        async clear(name) {
          return alarms.delete(name);
        },
        onAlarm: {
          addListener(listener) {
            alarmListeners.push(listener);
          }
        }
      }
    }
  };
}

function makeResult(overrides = {}) {
  return {
    ipv4: "203.0.113.7",
    ipv6: null,
    status: "ok",
    errors: { ipv4: null, ipv6: null },
    completedAt: START,
    stale: false,
    intelligence: {
      status: "ok",
      stale: false,
      ip: "203.0.113.7",
      data: { isp: "Example ISP", asn: "AS64500" }
    },
    ...overrides
  };
}

function makeHarness() {
  const area = createFakeArea();
  const fakeApi = makeApi();
  const calls = [];
  let current = START;
  let overrides = {};
  const service = createHistoryService({
    area,
    api: fakeApi.api,
    now: () => current,
    getResult: async (options) => {
      calls.push(options);
      return {
        result: makeResult({ ...overrides, completedAt: current }),
        meta: { cached: false, requestId: "req-1" }
      };
    }
  });
  service.install();
  return {
    area,
    api: fakeApi.api,
    fakeApi,
    service,
    calls,
    now: () => current,
    advance(ms) {
      current += ms;
    },
    setResult(next) {
      overrides = next;
    }
  };
}

test("history service records the first result without affecting the address result", async () => {
  const { service } = makeHarness();
  const output = await service.getResult({ force: true });

  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.equal(output.meta.history.recorded, true);
  assert.equal(output.meta.history.reason, "initial");
  assert.equal(output.meta.history.error, null);

  const list = await service.list();
  assert.equal(list.records.length, 1);
  assert.equal(list.records[0].ipv4, "203.0.113.7");
  assert.equal(list.records[0].isp, "Example ISP");
  assert.equal(list.settings.monitoring, "manual");
});

test("history service does not create duplicate rows for unchanged results", async () => {
  const { service, advance } = makeHarness();
  await service.getResult();
  advance(1_000);
  const output = await service.getResult();

  assert.equal(output.meta.history.recorded, false);
  assert.equal(output.meta.history.reason, "unchanged");
  assert.equal((await service.list()).records.length, 1);
});

test("a failed family does not notify or record a removal", async () => {
  const { service, fakeApi, advance, setResult } = makeHarness();
  await service.setSettings({ notifications: { enabled: true } });
  setResult({ ipv6: "2001:db8::1" });
  await service.getResult();

  advance(1_000);
  setResult({
    ipv4: null,
    ipv6: "2001:db8::1",
    errors: {
      ipv4: { code: "NETWORK", message: "The IPv4 lookup failed." },
      ipv6: null
    }
  });
  const output = await service.getResult();

  assert.equal(output.meta.history.recorded, false);
  assert.equal(output.meta.history.reason, "unknown");
  assert.equal(fakeApi.created.length, 0);
  assert.equal((await service.list()).records.length, 1);
});

test("recordHistory false returns the address without writing history", async () => {
  const { service } = makeHarness();
  const output = await service.getResult({ recordHistory: false, includeIntelligence: false });

  assert.equal(output.result.ipv4, "203.0.113.7");
  assert.deepEqual(output.meta.history, {
    recorded: false,
    reason: "disabled",
    error: null
  });
  assert.equal((await service.list()).records.length, 0);
});

test("history service imports validated records through the current retention settings", async () => {
  const { service } = makeHarness();
  await service.setSettings({ retention: { maxRecords: 2, maxAgeDays: 90 } });

  const imported = await service.importRecords([
    {
      id: "import-a",
      recordedAt: START - 1_000,
      ipv4: "198.51.100.1",
      ipv6: null,
      isp: "Imported ISP",
      asn: "AS64501",
      initial: true,
      changes: {
        ipv4: "initial",
        ipv6: "unchanged",
        isp: "initial",
        asn: "initial"
      },
      changeStatus: "initial",
      changeSummary: ["Imported observation"]
    },
    {
      id: "import-b",
      recordedAt: START - 2_000,
      ipv4: "198.51.100.2",
      ipv6: null,
      isp: "Imported ISP 2",
      asn: "AS64502",
      initial: true,
      changes: {
        ipv4: "initial",
        ipv6: "unchanged",
        isp: "initial",
        asn: "initial"
      },
      changeStatus: "initial",
      changeSummary: ["Imported observation"]
    }
  ]);

  assert.equal(imported.error, null);
  assert.equal(imported.imported, 2);
  assert.equal((await service.list()).records.length, 2);
});

test("settings changes are persisted and schedule the real monitoring alarm", async () => {
  const { service, fakeApi } = makeHarness();
  const saved = await service.setSettings({
    monitoring: "15",
    notifications: { enabled: true },
    retention: { maxRecords: 100, maxAgeDays: 30 }
  });

  assert.equal(saved.error, null);
  assert.equal(saved.settings.monitoring, "15");
  assert.equal(saved.settings.notifications.enabled, true);
  assert.deepEqual(fakeApi.alarms.get(MONITOR_ALARM_NAME), {
    name: MONITOR_ALARM_NAME,
    periodInMinutes: 15,
    delayInMinutes: 15
  });
  assert.equal(fakeApi.alarmListeners.length, 2);
  assert.equal((await service.getSettings()).settings.monitoring, "15");
});

test("switching back to manual clears the alarm", async () => {
  const { service, fakeApi } = makeHarness();
  await service.setSettings({ monitoring: "5" });
  await service.setSettings({ monitoring: "manual" });
  assert.equal(fakeApi.alarms.has(MONITOR_ALARM_NAME), false);
});

test("a monitoring alarm performs a forced check and records only real changes", async () => {
  const { service, calls, advance, setResult } = makeHarness();
  await service.setSettings({ monitoring: "5" });
  await service.getResult();

  advance(5_000);
  const unchanged = await service.monitorOnce();
  assert.equal(unchanged.checked, true);
  assert.equal(unchanged.recorded, false);
  assert.equal(calls.at(-1).forceAddress, true);
  assert.notEqual(calls.at(-1).force, true);
  assert.equal((await service.list()).records.length, 1);

  advance(5_000);
  setResult({ ipv4: "203.0.113.8" });
  const changed = await service.monitorOnce();
  assert.equal(changed.checked, true);
  assert.equal(changed.recorded, true);
  assert.equal((await service.list()).records.length, 2);
});

test("history and settings survive a background restart through the same storage", async () => {
  const { area, service, advance } = makeHarness();
  await service.setSettings({ monitoring: "30", retention: { maxRecords: 50, maxAgeDays: 20 } });
  await service.getResult();
  advance(1_000);

  const restartedApi = makeApi();
  const restarted = createHistoryService({
    area,
    api: restartedApi.api,
    now: () => START + 1_000,
    getResult: async () => ({ result: makeResult(), meta: {} })
  });
  await restarted.init();
  const list = await restarted.list();
  assert.equal(list.records.length, 1);
  assert.equal(list.settings.monitoring, "30");
  assert.equal(list.settings.retention.maxRecords, 50);
  assert.deepEqual(restartedApi.alarms.get(MONITOR_ALARM_NAME), {
    name: MONITOR_ALARM_NAME,
    periodInMinutes: 30,
    delayInMinutes: 30
  });
});

test("manual deletion and clearing are exposed through the service", async () => {
  const { service, advance, setResult } = makeHarness();
  await service.getResult();
  advance(1_000);
  setResult({ ipv4: "203.0.113.8" });
  await service.getResult();

  const list = await service.list();
  assert.equal(list.records.length, 2);
  const deleted = await service.deleteRecords([list.records[0].id]);
  assert.equal(deleted.deleted, 1);
  assert.equal((await service.list()).records.length, 1);

  await service.clearHistory();
  assert.equal((await service.list()).records.length, 0);
});

test("init is safe when the alarms API is missing", async () => {
  const area = createFakeArea();
  const service = createHistoryService({
    area,
    api: {},
    now: () => START,
    getResult: async () => ({ result: makeResult(), meta: {} })
  });
  const result = await service.init();
  assert.equal(result.monitor.supported, false);
  assert.equal((await service.list()).monitoringSupported, false);
  assert.equal((await service.setSettings({ monitoring: "5" })).monitoring.error, null);
});

test("a storage read failure does not clear monitoring or overwrite settings", async () => {
  const { area, fakeApi, service } = makeHarness();
  await service.setSettings({ monitoring: "15" });
  assert.equal(fakeApi.alarms.get(MONITOR_ALARM_NAME).periodInMinutes, 15);

  area.failGet = new Error("read failed");

  const init = await service.init();
  assert.equal(init.monitor.error.code, "STORAGE_ERROR");
  assert.equal(fakeApi.alarms.get(MONITOR_ALARM_NAME).periodInMinutes, 15);

  const settings = await service.setSettings({ monitoring: "5" });
  assert.equal(settings.error.code, "STORAGE_ERROR");
  assert.equal(fakeApi.alarms.get(MONITOR_ALARM_NAME).periodInMinutes, 15);

  const monitored = await service.monitorOnce();
  assert.equal(monitored.checked, false);
  assert.equal(monitored.reason, "storage_error");
  assert.equal(fakeApi.alarms.get(MONITOR_ALARM_NAME).periodInMinutes, 15);
});

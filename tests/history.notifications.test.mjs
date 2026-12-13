import test from "node:test";
import assert from "node:assert/strict";

import {
  buildNotificationPayload,
  createNotificationService,
  selectNotificationEvents
} from "../modules/history/notifications.js";
import {
  NOTIFICATION_ALARM_NAME,
  NOTIFICATION_COOLDOWN_MS,
  NOTIFICATION_EVENTS,
  createDefaultHistorySettings
} from "../modules/history/constants.js";

const START = 1_700_000_000_000;

const previous = {
  id: "hist-1",
  ipv4: "203.0.113.7",
  ipv6: null,
  isp: "Example ISP",
  asn: "AS64500"
};

function settings(overrides = {}) {
  const value = createDefaultHistorySettings();
  value.notifications.enabled = true;
  value.notifications = { ...value.notifications, ...overrides.notifications };
  return value;
}

function changes(overrides = {}) {
  return {
    ipv4: "unchanged",
    ipv6: "unchanged",
    isp: "unchanged",
    asn: "unchanged",
    ...overrides
  };
}

function makeStore(initialState = {}) {
  const state = {
    lastSignature: null,
    lastNotifiedAt: null,
    ...initialState
  };
  return {
    state,
    async readHistory() {
      return { history: { records: [], notificationState: { ...state } }, error: null };
    },
    async writeNotificationState(next) {
      Object.assign(state, next);
      return { saved: true, error: null };
    }
  };
}

function makeApi({ granted = true, createError = null } = {}) {
  const created = [];
  const alarms = new Map();
  const alarmListeners = [];
  return {
    created,
    alarms,
    alarmListeners,
    api: {
      runtime: {
        getURL: (path) => `moz-extension://test/${path}`
      },
      permissions: {
        contains: async () => granted
      },
      notifications: {
        create: async (id, options) => {
          if (createError) throw createError;
          created.push({ id, options });
          return id;
        }
      },
      alarms: {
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

test("the initial observation never notifies", () => {
  assert.deepEqual(
    selectNotificationEvents({
      initial: true,
      changes: changes({ ipv4: "changed" }),
      settings: settings()
    }),
    []
  );
});

test("notifications disabled suppresses every event", () => {
  const disabled = settings();
  disabled.notifications.enabled = false;
  assert.deepEqual(
    selectNotificationEvents({
      initial: false,
      changes: changes({ ipv4: "changed", isp: "changed" }),
      settings: disabled
    }),
    []
  );
});

test("IP, IPv4 unavailable, IPv6 available and ISP events are selected independently", () => {
  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ ipv4: "changed" }),
      settings: settings()
    }),
    [NOTIFICATION_EVENTS.IP_CHANGED]
  );

  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ ipv4: "removed" }),
      settings: settings()
    }),
    [NOTIFICATION_EVENTS.IP_CHANGED, NOTIFICATION_EVENTS.IPV4_UNAVAILABLE]
  );

  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ ipv6: "added" }),
      settings: settings()
    }),
    [NOTIFICATION_EVENTS.IP_CHANGED, NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE]
  );

  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ isp: "changed" }),
      settings: settings()
    }),
    [NOTIFICATION_EVENTS.ISP_CHANGED]
  );
});

test("individual notification checkboxes suppress only their event", () => {
  const configured = settings({
    notifications: { ipChanged: false, ipv4Unavailable: true, ispChanged: false }
  });
  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ ipv4: "removed", isp: "changed" }),
      settings: configured
    }),
    [NOTIFICATION_EVENTS.IPV4_UNAVAILABLE]
  );
});

test("ASN-only changes and provider values becoming known do not notify", () => {
  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ asn: "changed" }),
      settings: settings()
    }),
    []
  );
  assert.deepEqual(
    selectNotificationEvents({
      changes: changes({ isp: "added", asn: "added" }),
      settings: settings()
    }),
    []
  );
});

test("a notification payload combines one observation's events", () => {
  const payload = buildNotificationPayload({
    events: [
      NOTIFICATION_EVENTS.IP_CHANGED,
      NOTIFICATION_EVENTS.IPV4_UNAVAILABLE,
      NOTIFICATION_EVENTS.IPV6_BECAME_AVAILABLE,
      NOTIFICATION_EVENTS.ISP_CHANGED
    ],
    record: {
      ipv4: null,
      ipv6: "2001:db8::1",
      isp: "New ISP"
    },
    previous,
    changes: changes({ ipv4: "removed", ipv6: "added", isp: "changed" })
  });

  assert.equal(payload.title, "My IP network changes");
  assert.match(payload.message, /IPv4 is unavailable/);
  assert.match(payload.message, /IPv6 became available: 2001:db8::1/);
  assert.match(payload.message, /Example ISP → New ISP/);
});

test("a successful notification is shown once and its signature is stored", async () => {
  const store = makeStore();
  const { api, created } = makeApi();
  let current = START;
  const service = createNotificationService({
    api,
    store,
    now: () => current,
    cooldownMs: NOTIFICATION_COOLDOWN_MS
  });
  const record = {
    ...previous,
    id: "hist-2",
    ipv4: "203.0.113.8"
  };

  const result = await service.notify({
    record,
    previous,
    changes: changes({ ipv4: "changed" }),
    initial: false,
    settings: settings()
  });

  assert.equal(result.sent, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].id, "my-ip-history");
  assert.equal(created[0].options.title, "IP changed");
  assert.match(created[0].options.message, /203\.0\.113\.7 → 203\.0\.113\.8/);
  assert.equal(store.state.lastSignature, record.id);

  current += 1_000;
  const duplicate = await service.notify({
    record,
    previous,
    changes: changes({ ipv4: "changed" }),
    initial: false,
    settings: settings()
  });
  assert.equal(duplicate.sent, false);
  assert.equal(duplicate.reason, "duplicate");
  assert.equal(created.length, 1);
});

test("the cooldown prevents notification spam across rapid changes", async () => {
  const store = makeStore();
  const { api, created } = makeApi();
  let current = START;
  const service = createNotificationService({
    api,
    store,
    now: () => current,
    cooldownMs: 10 * 60 * 1000
  });

  await service.notify({
    record: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    previous,
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });

  current += 5 * 60 * 1000;
  const cooled = await service.notify({
    record: { ...previous, id: "hist-3", ipv4: "203.0.113.9" },
    previous: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(cooled.sent, false);
  assert.equal(cooled.reason, "queued");
  assert.equal(created.length, 1);
  assert.match(store.state.queued.lines.join(" "), /203\.0\.113\.8 → 203\.0\.113\.9/);

  current += 10 * 60 * 1000;
  const later = await service.notify({
    record: { ...previous, id: "hist-4", ipv4: "203.0.113.10" },
    previous: { ...previous, id: "hist-3", ipv4: "203.0.113.9" },
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(later.sent, true);
  assert.equal(created.length, 2);
  assert.match(created[1].options.message, /203\.0\.113\.8 → 203\.0\.113\.9/);
  assert.match(created[1].options.message, /203\.0\.113\.9 → 203\.0\.113\.10/);
  assert.equal(store.state.queued, null);
});

test("changes during cooldown are flushed by one alarm summary", async () => {
  const store = makeStore();
  const { api, created, alarms, alarmListeners } = makeApi();
  let current = START;
  const service = createNotificationService({
    api,
    store,
    now: () => current,
    cooldownMs: 10 * 60 * 1000
  });
  service.install();
  assert.equal(alarmListeners.length, 1);

  await service.notify({
    record: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    previous,
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  current += 5 * 60 * 1000;
  const queued = await service.notify({
    record: { ...previous, id: "hist-3", ipv4: "203.0.113.9" },
    previous: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });

  assert.equal(queued.reason, "queued");
  assert.equal(queued.alarmScheduled, true);
  assert.deepEqual(alarms.get(NOTIFICATION_ALARM_NAME), {
    name: NOTIFICATION_ALARM_NAME,
    delayInMinutes: 5
  });
  assert.equal(created.length, 1);

  current += 2 * 60 * 1000;
  const queuedAgain = await service.notify({
    record: { ...previous, id: "hist-4", ipv4: "203.0.113.10" },
    previous: { ...previous, id: "hist-3", ipv4: "203.0.113.9" },
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(queuedAgain.reason, "queued");
  assert.deepEqual(alarms.get(NOTIFICATION_ALARM_NAME), {
    name: NOTIFICATION_ALARM_NAME,
    delayInMinutes: 3
  });

  current += 3 * 60 * 1000;
  const flushed = await service.flush();
  assert.equal(flushed.sent, true);
  assert.equal(flushed.queued, true);
  assert.equal(created.length, 2);
  assert.match(created[1].options.message, /203\.0\.113\.8 → 203\.0\.113\.9/);
  assert.match(created[1].options.message, /203\.0\.113\.9 → 203\.0\.113\.10/);
  assert.equal(store.state.queued, null);
  assert.equal(store.state.lastSignature, "hist-4");
  assert.equal(alarms.has(NOTIFICATION_ALARM_NAME), false);
});

test("denied permission and notification failures are reported without throwing", async () => {
  const deniedStore = makeStore();
  const denied = makeApi({ granted: false });
  const deniedService = createNotificationService({
    api: denied.api,
    store: deniedStore,
    now: () => START
  });
  const deniedResult = await deniedService.notify({
    record: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    previous,
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(deniedResult.sent, false);
  assert.equal(deniedResult.reason, "permission_denied");

  const errors = [];
  const failedStore = makeStore();
  const failed = makeApi({ createError: new Error("notification blocked") });
  const failedService = createNotificationService({
    api: failed.api,
    store: failedStore,
    now: () => START,
    onError: (error) => errors.push(error)
  });
  const failedResult = await failedService.notify({
    record: { ...previous, id: "hist-3", ipv4: "203.0.113.9" },
    previous,
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(failedResult.sent, false);
  assert.equal(failedResult.reason, "notification_error");
  assert.equal(errors.length, 1);
});

test("unsupported notification APIs and icons fail safely", async () => {
  const store = makeStore();
  const unsupported = createNotificationService({
    api: {},
    store,
    now: () => START
  });
  const result = await unsupported.notify({
    record: { ...previous, id: "hist-2", ipv4: "203.0.113.8" },
    previous,
    changes: changes({ ipv4: "changed" }),
    settings: settings()
  });
  assert.equal(result.sent, false);
  assert.equal(result.reason, "unsupported");
});

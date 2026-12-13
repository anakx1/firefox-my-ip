import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createWatchdogService, buildWatchdogNotification } from "../background/watchdog-service.js";
import {
  createDefaultWatchdogSettings,
  evaluateWatchdog,
  mismatchKey,
  normalizeWatchdogSettings,
  watchdogWarningText
} from "../modules/watchdog/check.js";
import {
  WATCHDOG_BADGE_MISMATCH_COLOR,
  WATCHDOG_NOTIFICATION_ID,
  WATCHDOG_STATE_KEY
} from "../modules/watchdog/constants.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const START = 1_700_000_000_000;

function intelligence(overrides = {}) {
  return {
    status: "ok",
    stale: false,
    cached: false,
    data: { countryCode: "US", asn: "AS64500" },
    ...overrides
  };
}

function settings(overrides = {}) {
  return {
    ...createDefaultWatchdogSettings(),
    enabled: true,
    expectedCountry: "US",
    expectedAsn: "AS64500",
    ...overrides
  };
}

function makeApi({ granted = true, badge = true } = {}) {
  const created = [];
  const badgeState = { text: null, color: null };
  return {
    created,
    badgeState,
    api: {
      runtime: {
        getURL: (path) => `moz-extension://test/${path}`
      },
      permissions: {
        contains: async () => granted
      },
      notifications: {
        create: async (id, options) => {
          created.push({ id, options });
          return id;
        }
      },
      ...(badge
        ? {
            action: {
              async setBadgeText({ text }) {
                badgeState.text = text;
              },
              async setBadgeBackgroundColor({ color }) {
                badgeState.color = color;
              }
            }
          }
        : {})
    }
  };
}

function makeResult(overrides = {}) {
  return {
    ipv4: "203.0.113.7",
    ipv6: null,
    status: "ok",
    stale: false,
    completedAt: START,
    errors: { ipv4: null, ipv6: null },
    intelligence: intelligence(),
    ...overrides
  };
}

test("watchdog settings default to off and normalize user values", () => {
  assert.deepEqual(createDefaultWatchdogSettings(), {
    enabled: false,
    expectedCountry: "",
    expectedAsn: ""
  });
  assert.deepEqual(
    normalizeWatchdogSettings({ enabled: true, expectedCountry: "us", expectedAsn: "64500" }),
    { enabled: true, expectedCountry: "US", expectedAsn: "AS64500" }
  );
  assert.deepEqual(
    normalizeWatchdogSettings({ enabled: true, expectedCountry: "USA", expectedAsn: "nope" }),
    { enabled: true, expectedCountry: "", expectedAsn: "" }
  );
});

test("a matching country and ASN is a match", () => {
  const evaluation = evaluateWatchdog({
    settings: settings(),
    intelligence: intelligence()
  });

  assert.equal(evaluation.status, "match");
  assert.equal(evaluation.countryCode, "US");
  assert.equal(evaluation.asn, "AS64500");
  assert.deepEqual(evaluation.mismatches, []);
  assert.deepEqual(evaluation.unknownFields, []);
});

test("country and ASN differences are both reported as a mismatch", () => {
  const evaluation = evaluateWatchdog({
    settings: settings(),
    intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } })
  });

  assert.equal(evaluation.status, "mismatch");
  assert.deepEqual(evaluation.mismatches, [
    { field: "country", expected: "US", actual: "CA" },
    { field: "asn", expected: "AS64500", actual: "AS64501" }
  ]);
  assert.match(mismatchKey(evaluation), /country:US:CA/);
  assert.match(mismatchKey(evaluation), /asn:AS64500:AS64501/);
});

test("failed, stale and incomplete intelligence is unknown, never a mismatch", () => {
  const failed = evaluateWatchdog({
    settings: settings(),
    intelligence: intelligence({ status: "error", stale: true, data: { countryCode: "CA" } })
  });
  assert.equal(failed.status, "unknown");
  assert.deepEqual(failed.mismatches, []);
  assert.equal(failed.countryCode, "CA");

  const incomplete = evaluateWatchdog({
    settings: settings({ expectedCountry: "US", expectedAsn: "AS64500" }),
    intelligence: intelligence({ data: { countryCode: "US", asn: null } })
  });
  assert.equal(incomplete.status, "unknown");
  assert.deepEqual(incomplete.mismatches, []);
  assert.deepEqual(incomplete.unknownFields, ["asn"]);
});

test("a known difference still counts when another expected field is unknown", () => {
  const evaluation = evaluateWatchdog({
    settings: settings(),
    intelligence: intelligence({ data: { countryCode: "CA", asn: null } })
  });

  assert.equal(evaluation.status, "mismatch");
  assert.deepEqual(evaluation.mismatches, [
    { field: "country", expected: "US", actual: "CA" }
  ]);
  assert.deepEqual(evaluation.unknownFields, ["asn"]);
});

test("disabled and unconfigured checks never warn", () => {
  const disabled = evaluateWatchdog({
    settings: { enabled: false, expectedCountry: "US" },
    intelligence: intelligence({ data: { countryCode: "CA" } })
  });
  assert.equal(disabled.status, "disabled");
  assert.equal(disabled.countryCode, "CA");
  assert.equal(watchdogWarningText(disabled), "");

  const unconfigured = evaluateWatchdog({
    settings: { enabled: true, expectedCountry: "", expectedAsn: "" },
    intelligence: intelligence()
  });
  assert.equal(unconfigured.status, "unconfigured");
  assert.equal(watchdogWarningText(unconfigured), "");
});

test("the warning text names the mismatch and says it is not a kill switch", () => {
  const evaluation = evaluateWatchdog({
    settings: settings(),
    intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } })
  });

  const text = watchdogWarningText(evaluation);
  assert.match(text, /Expected country US, found CA/);
  assert.match(text, /Expected ASN AS64500, found AS64501/);
  assert.match(text, /periodic check, not a kill switch/);
});

test("watchdog notifications and the badge fire once per distinct mismatch", async () => {
  const area = createFakeArea();
  const fake = makeApi();
  const service = createWatchdogService({
    area,
    api: fake.api,
    now: () => START,
    readPreferences: async () => ({ watchdog: settings() })
  });

  const first = await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } }) }),
      meta: { cached: false }
    },
    { includeIntelligence: true }
  );

  assert.equal(first.meta.watchdog.status, "mismatch");
  assert.equal(first.meta.watchdog.badge.text, "CA");
  assert.equal(first.meta.watchdog.badge.color, WATCHDOG_BADGE_MISMATCH_COLOR);
  assert.equal(first.meta.watchdog.notification.sent, true);
  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0].id, WATCHDOG_NOTIFICATION_ID);
  assert.match(fake.created[0].options.message, /Expected country US, found CA/);

  const duplicate = await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } }) }),
      meta: { cached: false }
    },
    { includeIntelligence: true }
  );
  assert.equal(duplicate.meta.watchdog.notification.reason, "already_notified");
  assert.equal(fake.created.length, 1);

  const matched = await service.observe(
    { result: makeResult(), meta: { cached: false } },
    { includeIntelligence: true }
  );
  assert.equal(matched.meta.watchdog.notification.reason, "not_mismatch");
  assert.equal(matched.meta.watchdog.badge.color, "#1f6feb");
  assert.equal(area.data.get(WATCHDOG_STATE_KEY).lastMismatchKey, null);

  const again = await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } }) }),
      meta: { cached: false }
    },
    { includeIntelligence: true }
  );
  assert.equal(again.meta.watchdog.notification.sent, true);
  assert.equal(fake.created.length, 2);
});

test("an unknown result neither notifies nor clears the previous mismatch key", async () => {
  const area = createFakeArea();
  const fake = makeApi();
  const service = createWatchdogService({
    area,
    api: fake.api,
    now: () => START,
    readPreferences: async () => ({ watchdog: settings() })
  });

  await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA", asn: "AS64501" } }) })
    },
    { includeIntelligence: true }
  );
  const key = area.data.get(WATCHDOG_STATE_KEY).lastMismatchKey;
  assert.equal(typeof key, "string");

  const unknown = await service.observe(
    {
      result: makeResult({
        intelligence: intelligence({ status: "error", stale: true, data: { countryCode: "CA" } })
      })
    },
    { includeIntelligence: true }
  );
  assert.equal(unknown.meta.watchdog.status, "unknown");
  assert.equal(unknown.meta.watchdog.badge.color, "#1f6feb");
  assert.equal(area.data.get(WATCHDOG_STATE_KEY).lastMismatchKey, key);
  assert.equal(fake.created.length, 1);
});

test("watchdog skips badges that are unsupported and address-only requests", async () => {
  const area = createFakeArea();
  const fake = makeApi({ badge: false });
  const service = createWatchdogService({
    area,
    api: fake.api,
    readPreferences: async () => ({ watchdog: settings() })
  });

  const output = { result: makeResult(), meta: {} };
  const skipped = await service.observe(output, { includeIntelligence: false });
  assert.equal(skipped, output);
  assert.equal("watchdog" in skipped.meta, false);

  const observed = await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA" } }) })
    },
    { includeIntelligence: true }
  );
  assert.equal(observed.meta.watchdog.status, "mismatch");
  assert.equal(observed.meta.watchdog.badge.supported, false);
});

test("a denied notification permission still leaves the popup warning available", async () => {
  const area = createFakeArea();
  const fake = makeApi({ granted: false });
  const service = createWatchdogService({
    area,
    api: fake.api,
    readPreferences: async () => ({ watchdog: settings() })
  });

  const output = await service.observe(
    {
      result: makeResult({ intelligence: intelligence({ data: { countryCode: "CA" } }) })
    },
    { includeIntelligence: true }
  );

  assert.equal(output.meta.watchdog.notification.sent, false);
  assert.equal(output.meta.watchdog.notification.reason, "permission_denied");
  assert.equal(fake.created.length, 0);
  assert.equal(area.data.has(WATCHDOG_STATE_KEY), false);
});

test("notification payload is bounded and labels the check accurately", () => {
  const payload = buildWatchdogNotification({
    mismatches: [{ field: "country", expected: "US", actual: "CA" }]
  });
  assert.equal(payload.title, "My IP network check mismatch");
  assert.match(payload.message, /Expected country US, found CA/);
  assert.match(payload.message, /not a kill switch/);
  assert.ok(payload.message.length <= 600);
});

test("settings and popup expose the watchdog controls and the kill-switch note", () => {
  const settingsHtml = readFileSync(join(root, "settings/settings.html"), "utf8");
  const popupHtml = readFileSync(join(root, "popup/popup.html"), "utf8");
  const popupJs = readFileSync(join(root, "popup/popup.js"), "utf8");

  for (const id of [
    "watchdog-title",
    "watchdog-enabled",
    "watchdog-country",
    "watchdog-asn",
    "watchdog-status"
  ]) {
    assert.match(settingsHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(settingsHtml, /off by default/);
  assert.match(settingsHtml, /does not run continuously/);
  assert.match(settingsHtml, /not a kill switch/);
  assert.match(settingsHtml, /Unknown or failed intelligence never counts as a mismatch/);

  assert.match(popupHtml, /id="watchdog-notice"/);
  assert.match(popupJs, /evaluateWatchdog/);
  assert.match(popupJs, /watchdogWarningText/);
});

import test from "node:test";
import assert from "node:assert/strict";

import { PREFERENCES_KEY } from "../modules/settings/preferences.js";
import {
  readPreferences,
  readPreferencesState,
  resetStoredPreferences,
  subscribePreferences,
  writePreferences
} from "../modules/settings/store.js";
import { createFakeArea } from "./helpers/fake-storage.mjs";

const NOW = 1_700_000_000_000;

test("reading missing preferences returns safe defaults", async () => {
  const area = createFakeArea();
  const state = await readPreferencesState({ area });
  assert.equal(state.available, true);
  assert.equal(state.error, null);
  assert.equal(state.preferences.theme, "system");
  assert.equal(state.preferences.copy.showButtons, true);
});

test("preference writes merge with stored values and persist", async () => {
  const area = createFakeArea();
  await writePreferences({ area, patch: { theme: "dark", copy: { format: "labeled" } }, now: () => NOW });
  const result = await writePreferences({
    area,
    patch: { density: "compact", sections: { asn: false } },
    now: () => NOW + 1
  });

  assert.equal(result.error, null);
  assert.equal(result.preferences.theme, "dark");
  assert.equal(result.preferences.density, "compact");
  assert.equal(result.preferences.copy.format, "labeled");
  assert.equal(result.preferences.sections.asn, false);
  assert.equal(result.preferences.updatedAt, NOW + 1);

  const stored = area.data.get(PREFERENCES_KEY);
  assert.equal(stored.theme, "dark");
  assert.equal(stored.density, "compact");
  assert.equal(stored.sections.asn, false);
});

test("preference reads and writes report storage failures without throwing", async () => {
  const area = createFakeArea();
  area.failGet = new Error("read failed");
  const read = await readPreferencesState({ area, onError: () => {} });
  assert.equal(read.error.code, "STORAGE_ERROR");
  assert.equal(read.preferences.theme, "system");

  area.failGet = null;
  area.failSet = new Error("write failed");
  const write = await writePreferences({ area, patch: { theme: "dark" }, onError: () => {} });
  assert.equal(write.error.code, "STORAGE_ERROR");
  assert.equal(write.preferences.theme, "system");
});

test("preferences can be reset and missing storage is explicit", async () => {
  const area = createFakeArea({ [PREFERENCES_KEY]: { schemaVersion: 1, theme: "dark" } });
  const reset = await resetStoredPreferences({ area, now: () => NOW });
  assert.equal(reset.error, null);
  assert.equal(reset.preferences.theme, "system");
  assert.equal(reset.preferences.updatedAt, NOW);

  const unavailable = await resetStoredPreferences({ area: null });
  assert.equal(unavailable.error.code, "STORAGE_ERROR");
  assert.equal(unavailable.preferences.theme, "system");

  const defaults = await readPreferences({ area: null });
  assert.equal(defaults.density, "expanded");
});

test("preference subscriptions only react to local settings changes and unsubscribe", () => {
  const listeners = new Set();
  const api = {
    storage: {
      onChanged: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener)
      }
    }
  };
  const seen = [];
  const unsubscribe = subscribePreferences((preferences) => seen.push(preferences), { api });
  assert.equal(listeners.size, 1);

  for (const listener of listeners) {
    listener({ other: { newValue: true } }, "local");
    listener({ [PREFERENCES_KEY]: { newValue: { schemaVersion: 1, theme: "dark" } } }, "sync");
    listener(
      { [PREFERENCES_KEY]: { newValue: { schemaVersion: 1, theme: "dark", refreshInterval: 60 } } },
      "local"
    );
  }

  assert.equal(seen.length, 1);
  assert.equal(seen[0].theme, "dark");
  assert.equal(seen[0].refreshInterval, 60);
  unsubscribe();
  assert.equal(listeners.size, 0);
});

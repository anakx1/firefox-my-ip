"use strict";

import {
  PREFERENCES_KEY,
  applyPreferencesToDocument,
  createDefaultPreferences,
  mergePreferences,
  mirrorAppearance,
  normalizePreferences,
  resetPreferences
} from "./preferences.js";

function storageArea(area) {
  return area ?? globalThis.browser?.storage?.local ?? globalThis.chrome?.storage?.local ?? null;
}

export async function readPreferencesState({
  area = storageArea(),
  onError = () => {}
} = {}) {
  if (!area || typeof area.get !== "function") {
    return { preferences: createDefaultPreferences(), error: null, available: false };
  }
  try {
    const data = await area.get(PREFERENCES_KEY);
    return {
      preferences: normalizePreferences(data?.[PREFERENCES_KEY]),
      error: null,
      available: true
    };
  } catch (error) {
    onError(error);
    return {
      preferences: createDefaultPreferences(),
      error: {
        code: "STORAGE_ERROR",
        message: "Preferences could not be read; defaults are in use."
      },
      available: true
    };
  }
}

export async function readPreferences(options = {}) {
  return (await readPreferencesState(options)).preferences;
}

export async function writePreferences({
  area = storageArea(),
  patch = {},
  now = Date.now,
  onError = () => {}
} = {}) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    return {
      preferences: mergePreferences(createDefaultPreferences(), patch, now()),
      error: {
        code: "STORAGE_ERROR",
        message: "Preferences storage is unavailable."
      }
    };
  }

  try {
    const data = await area.get(PREFERENCES_KEY);
    const preferences = mergePreferences(data?.[PREFERENCES_KEY], patch, now());
    await area.set({ [PREFERENCES_KEY]: preferences });
    mirrorAppearance(preferences);
    return { preferences, error: null };
  } catch (error) {
    onError(error);
    return {
      preferences: createDefaultPreferences(),
      error: {
        code: "STORAGE_ERROR",
        message: "Preferences could not be saved."
      }
    };
  }
}

export async function resetStoredPreferences({
  area = storageArea(),
  now = Date.now,
  onError = () => {}
} = {}) {
  const preferences = resetPreferences(now());
  if (!area || typeof area.set !== "function") {
    return {
      preferences,
      error: {
        code: "STORAGE_ERROR",
        message: "Preferences storage is unavailable."
      }
    };
  }
  try {
    await area.set({ [PREFERENCES_KEY]: preferences });
    mirrorAppearance(preferences);
    return { preferences, error: null };
  } catch (error) {
    onError(error);
    return {
      preferences,
      error: {
        code: "STORAGE_ERROR",
        message: "Preferences could not be reset."
      }
    };
  }
}

export function applyStoredAppearance(preferences) {
  applyPreferencesToDocument(preferences);
  mirrorAppearance(preferences);
}

export function subscribePreferences(listener, { api = globalThis.browser ?? globalThis.chrome } = {}) {
  if (!api?.storage?.onChanged?.addListener || typeof listener !== "function") return () => {};
  const onChange = (changes, areaName) => {
    if (areaName !== "local" || !changes?.[PREFERENCES_KEY]) return;
    listener(normalizePreferences(changes[PREFERENCES_KEY].newValue));
  };
  api.storage.onChanged.addListener(onChange);
  return () => api.storage.onChanged.removeListener(onChange);
}

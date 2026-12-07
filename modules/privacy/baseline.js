"use strict";

import { isValidIPv4, isValidIPv6 } from "../ip/validation.js";
import {
  PRIVACY_BASELINE_KEY,
  PRIVACY_BASELINE_SCHEMA_VERSION
} from "./constants.js";

const MAX_CLOCK_SKEW_MS = 5_000;

function normalizeBaseline(raw, now) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.schemaVersion !== PRIVACY_BASELINE_SCHEMA_VERSION) return null;

  const ipv4 = raw.ipv4 === null || raw.ipv4 === undefined ? null : raw.ipv4;
  const ipv6 = raw.ipv6 === null || raw.ipv6 === undefined ? null : raw.ipv6;
  if (ipv4 !== null && !isValidIPv4(ipv4)) return null;
  if (ipv6 !== null && !isValidIPv6(ipv6)) return null;
  if (!ipv4 && !ipv6) return null;

  const savedAt = Number(raw.savedAt);
  if (!Number.isFinite(savedAt) || savedAt <= 0) return null;
  if (savedAt > now + MAX_CLOCK_SKEW_MS) return null;

  return { schemaVersion: PRIVACY_BASELINE_SCHEMA_VERSION, ipv4, ipv6, savedAt };
}

/**
 * Reads the user-saved privacy baseline. Corrupt, future-dated or legacy data
 * is treated as absent rather than trusted.
 */
export async function readBaseline({ area, now = Date.now, onError = () => {} } = {}) {
  if (!area || typeof area.get !== "function") return null;
  try {
    const data = await area.get(PRIVACY_BASELINE_KEY);
    return normalizeBaseline(data?.[PRIVACY_BASELINE_KEY], now());
  } catch (error) {
    onError(error);
    return null;
  }
}

/**
 * Saves only validated public addresses from the current lookup. A baseline is
 * explicit: it is never overwritten automatically by a privacy run.
 */
export async function saveBaseline({
  area,
  ipv4 = null,
  ipv6 = null,
  now = Date.now,
  onError = () => {}
} = {}) {
  const safeV4 = isValidIPv4(ipv4) ? ipv4 : null;
  const safeV6 = isValidIPv6(ipv6) ? ipv6 : null;
  if (!safeV4 && !safeV6) return null;
  if (!area || typeof area.set !== "function") return null;

  const baseline = {
    schemaVersion: PRIVACY_BASELINE_SCHEMA_VERSION,
    ipv4: safeV4,
    ipv6: safeV6,
    savedAt: now()
  };

  try {
    await area.set({ [PRIVACY_BASELINE_KEY]: baseline });
    return baseline;
  } catch (error) {
    onError(error);
    return null;
  }
}

export async function clearBaseline({ area, onError = () => {} } = {}) {
  if (!area) return false;
  try {
    if (typeof area.remove === "function") {
      await area.remove(PRIVACY_BASELINE_KEY);
    } else if (typeof area.set === "function") {
      await area.set({ [PRIVACY_BASELINE_KEY]: null });
    } else {
      return false;
    }
    return true;
  } catch (error) {
    onError(error);
    return false;
  }
}

export { normalizeBaseline };

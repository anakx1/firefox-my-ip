"use strict";

import { normalizeAsn, normalizeCountryCode } from "../intelligence/normalize.js";

/**
 * Expected-network watchdog.
 *
 * The check is deliberately advisory: it compares a successful, non-stale
 * intelligence result with a user-provided country code and/or ASN. Missing or
 * failed intelligence is unknown, never a mismatch, because a provider failure
 * must not look like a VPN or network change.
 */
export const WATCHDOG_STATUSES = Object.freeze([
  "disabled",
  "unconfigured",
  "unknown",
  "match",
  "mismatch"
]);

export function createDefaultWatchdogSettings() {
  return {
    enabled: false,
    expectedCountry: "",
    expectedAsn: ""
  };
}

export function normalizeWatchdogSettings(raw) {
  return {
    enabled: raw?.enabled === true,
    expectedCountry: normalizeCountryCode(raw?.expectedCountry) ?? "",
    expectedAsn: normalizeAsn(raw?.expectedAsn) ?? ""
  };
}

export function evaluateWatchdog({ settings, intelligence } = {}) {
  const config = normalizeWatchdogSettings(settings);
  const data =
    intelligence && typeof intelligence.data === "object" && intelligence.data !== null
      ? intelligence.data
      : {};
  const countryCode = normalizeCountryCode(data.countryCode);
  const asn = normalizeAsn(data.asn);
  const evaluation = {
    status: "disabled",
    enabled: config.enabled,
    expectedCountry: config.expectedCountry,
    expectedAsn: config.expectedAsn,
    countryCode,
    asn,
    mismatches: [],
    unknownFields: []
  };

  if (!config.enabled) return evaluation;
  if (!config.expectedCountry && !config.expectedAsn) {
    return { ...evaluation, status: "unconfigured" };
  }

  // A failed or stale result is unknown. Its last-known values may still be
  // useful for a neutral badge, but it must never produce a mismatch.
  if (intelligence?.status !== "ok" || intelligence?.stale === true) {
    return { ...evaluation, status: "unknown" };
  }

  const mismatches = [];
  const unknownFields = [];

  if (config.expectedCountry) {
    if (!countryCode) unknownFields.push("country");
    else if (countryCode !== config.expectedCountry) {
      mismatches.push({
        field: "country",
        expected: config.expectedCountry,
        actual: countryCode
      });
    }
  }

  if (config.expectedAsn) {
    if (!asn) unknownFields.push("asn");
    else if (asn !== config.expectedAsn) {
      mismatches.push({ field: "asn", expected: config.expectedAsn, actual: asn });
    }
  }

  return {
    ...evaluation,
    status: mismatches.length > 0 ? "mismatch" : unknownFields.length > 0 ? "unknown" : "match",
    mismatches,
    unknownFields
  };
}

export function mismatchKey(evaluation) {
  if (!evaluation || evaluation.status !== "mismatch") return null;
  return evaluation.mismatches
    .map((mismatch) => `${mismatch.field}:${mismatch.expected}:${mismatch.actual}`)
    .join("|");
}

export function watchdogWarningText(evaluation) {
  if (!evaluation || evaluation.status !== "mismatch") return "";
  const lines = evaluation.mismatches.map((mismatch) =>
    mismatch.field === "country"
      ? `Expected country ${mismatch.expected}, found ${mismatch.actual}.`
      : `Expected ASN ${mismatch.expected}, found ${mismatch.actual}.`
  );
  return `${lines.join(" ")} This is a periodic check, not a kill switch.`;
}

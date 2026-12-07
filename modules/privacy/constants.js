"use strict";

/**
 * Fixed endpoints and limits for the privacy toolkit.
 *
 * These checks are deliberately separate from the Phase 2 intelligence
 * providers and the Phase 3 diagnostics pipeline. A privacy-provider failure
 * must not invalidate the address or intelligence caches.
 */
export const WEBRTC_TIMEOUT_MS = 8_000;
export const DNS_TIMEOUT_MS = 15_000;
export const DNS_PROBE_TIMEOUT_MS = 4_000;
export const DNS_RESULT_TIMEOUT_MS = 8_000;
export const DNS_PROBE_COUNT = 5;
export const DNS_SETTLE_MS = 2_000;
export const REPUTATION_TIMEOUT_MS = 8_000;
export const CONNECTIVITY_TIMEOUT_MS = 5_000;

/**
 * Both endpoints are documented public STUN services. No TURN credentials,
 * media permissions, or microphone/camera access are used.
 */
export const STUN_URLS = Object.freeze([
  "stun:stun.cloudflare.com:3478",
  "stun:stun.l.google.com:19302"
]);

export const DNS_SERVICE_ORIGIN = "https://bash.ws";
export const DNS_ID_URL = `${DNS_SERVICE_ORIGIN}/id`;
export const DNS_RESULT_URL = (id) =>
  `${DNS_SERVICE_ORIGIN}/dnsleak/test/${encodeURIComponent(id)}?json`;
export const DNS_PROBE_URL = (id, index) =>
  `https://${index}.${encodeURIComponent(id)}.bash.ws/`;

export const IPQUERY_BASE_URL = "https://api.ipquery.io";
export const IPQUERY_URL = (ip) => `${IPQUERY_BASE_URL}/${encodeURIComponent(ip)}`;
export const IPAPI_IS_URL = (ip) => `https://api.ipapi.is/?q=${encodeURIComponent(ip)}`;

export const PRIVACY_BASELINE_KEY = "privacyBaseline";
export const PRIVACY_BASELINE_SCHEMA_VERSION = 1;

export const PRIVACY_STATUS = Object.freeze({
  PASSED: "passed",
  WARNING: "warning",
  FAILED: "failed",
  NOT_TESTED: "not_tested",
  INCONCLUSIVE: "inconclusive",
  CANCELLED: "cancelled"
});

export const PRIVACY_OVERALL = Object.freeze({
  OK: "ok",
  DEGRADED: "degraded",
  OFFLINE: "offline",
  CANCELLED: "cancelled",
  ERROR: "error"
});

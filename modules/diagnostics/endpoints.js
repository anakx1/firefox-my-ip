"use strict";

/**
 * Fixed, no-key endpoints used by the diagnostics page. They are deliberately
 * separate from the intelligence providers: a diagnostics failure should not
 * affect the Phase 2 address or intelligence caches.
 */
export const CONNECTIVITY_TIMEOUT_MS = 5_000;
export const LATENCY_TIMEOUT_MS = 5_000;
export const SPEED_TIMEOUT_MS = 45_000;
export const LATENCY_SAMPLES = 5;
export const LATENCY_INTERVAL_MS = 100;

export const DOWNLOAD_DURATION_MS = 8_000;
export const DOWNLOAD_STREAMS = 4;
export const DOWNLOAD_MAX_BYTES = 40_000_000;
export const DOWNLOAD_BYTES = DOWNLOAD_MAX_BYTES;
export const UPLOAD_BYTES = 1_000_000;

export const LATENCY_URL = "https://speed.cloudflare.com/__down?bytes=1";
export const DOWNLOAD_URL = "https://speed.cloudflare.com/__down";
export const UPLOAD_URL = "https://speed.cloudflare.com/__up";

export const CONNECTIVITY_ENDPOINTS = Object.freeze([
  Object.freeze({
    id: "internet-cloudflare",
    group: "internet",
    family: "dual",
    label: "Cloudflare speed endpoint",
    url: "https://speed.cloudflare.com/__down?bytes=0"
  }),
  Object.freeze({
    id: "internet-ipify",
    group: "internet",
    family: "dual",
    label: "ipify dual-stack",
    url: "https://api64.ipify.org?format=json"
  }),
  Object.freeze({
    id: "ipv4-ipify",
    group: "ipv4",
    family: "ipv4",
    label: "ipify IPv4-only",
    url: "https://api.ipify.org?format=json"
  }),
  Object.freeze({
    id: "ipv6-ipify",
    group: "ipv6",
    family: "ipv6",
    label: "ipify IPv6-only",
    url: "https://api6.ipify.org?format=json"
  })
]);

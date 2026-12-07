"use strict";

import { classifyIp } from "../ip/validation.js";
import { IPAPI_IS_URL, IPQUERY_URL, REPUTATION_TIMEOUT_MS } from "./constants.js";
import { fetchJson } from "./http.js";

export const REPUTATION_PROVIDERS = Object.freeze({
  IPQUERY: "ipquery",
  IPAPI_IS: "ipapi"
});

function bool(value) {
  return value === true;
}

function flag(value) {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return !["", "0", "false", "no", "none", "null", "undefined"].includes(normalized);
  }
  return Boolean(value);
}

function text(value, maxLength = 200) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? null : cleaned.slice(0, maxLength);
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Normalizes the documented IPQuery risk response. Missing fields stay null;
 * booleans are not inferred from strings or provider narrative text.
 */
export function normalizeIpqueryRisk(payload, ip) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const risk = payload.risk;
  if (!risk || typeof risk !== "object" || Array.isArray(risk)) return null;

  const isp = payload.isp && typeof payload.isp === "object" ? payload.isp : {};
  const location = payload.location && typeof payload.location === "object" ? payload.location : {};

  return {
    provider: "IPQuery",
    providerUrl: "https://ipquery.io",
    ip: text(payload.ip, 64) ?? ip,
    isVpn: bool(risk.is_vpn),
    isTor: bool(risk.is_tor),
    isProxy: bool(risk.is_proxy),
    isDatacenter: bool(risk.is_datacenter),
    riskScore: numberOrNull(risk.risk_score),
    asn: text(isp.asn, 40),
    org: text(isp.org, 160),
    isp: text(isp.isp, 160),
    country: text(location.country, 80),
    countryCode: text(location.country_code, 8),
    city: text(location.city, 100),
    fetchedAt: null
  };
}

/**
 * Normalizes the keyed ipapi.is response. ipapi.is documents that `is_vpn` may
 * be a truthy value rather than a strict boolean, so Boolean() is intentional.
 */
export function normalizeIpapiSecurity(payload, ip) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const securityFields = [
    "is_vpn",
    "is_proxy",
    "is_tor",
    "is_datacenter",
    "is_abuser"
  ];
  if (!securityFields.some((field) => Object.prototype.hasOwnProperty.call(payload, field))) {
    return null;
  }

  const asn = payload.asn && typeof payload.asn === "object" ? payload.asn : {};
  const company = payload.company && typeof payload.company === "object" ? payload.company : {};
  const vpn = payload.vpn && typeof payload.vpn === "object" ? payload.vpn : {};
  const abuser = payload.abuser && typeof payload.abuser === "object" ? payload.abuser : {};
  const location = payload.location && typeof payload.location === "object" ? payload.location : {};

  return {
    provider: "ipapi.is",
    providerUrl: "https://ipapi.is",
    ip: text(payload.ip, 64) ?? ip,
    isVpn: flag(payload.is_vpn),
    isTor: flag(payload.is_tor),
    isProxy: flag(payload.is_proxy),
    isDatacenter: flag(payload.is_datacenter),
    isAbuser: flag(payload.is_abuser),
    vpnService: text(vpn.service, 120),
    abuserSourceCount: numberOrNull(abuser.source_count),
    abuserTotalSources: numberOrNull(abuser.total_sources),
    companyName: text(company.name, 160),
    companyType: text(company.type, 40),
    companyAbuserScore: text(company.abuser_score, 80),
    asnNumber: numberOrNull(asn.asn),
    asnOrg: text(asn.org, 160),
    asnType: text(asn.type, 40),
    asnAbuserScore: text(asn.abuser_score, 80),
    country: text(location.country, 80),
    countryCode: text(location.country_code, 8),
    city: text(location.city, 100),
    fetchedAt: null
  };
}

function providerResult(provider, status, data, error, startedAt, completedAt) {
  return {
    provider,
    status,
    data: data ?? null,
    error: error ?? null,
    startedAt,
    completedAt
  };
}

export async function lookupIpquery({
  ip,
  fetchImpl = globalThis.fetch,
  timeoutMs = REPUTATION_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  const startedAt = now();
  if (classifyIp(ip) !== "ipv4" && classifyIp(ip) !== "ipv6") {
    return providerResult(
      REPUTATION_PROVIDERS.IPQUERY,
      "error",
      null,
      { code: "INVALID_IP", message: "A valid public IP address is required." },
      startedAt,
      now()
    );
  }

  const result = await fetchJson({
    url: IPQUERY_URL(ip),
    fetchImpl,
    timeoutMs,
    signal,
    now
  });
  const completedAt = now();

  if (!result.ok) {
    return providerResult(
      REPUTATION_PROVIDERS.IPQUERY,
      result.status === "cancelled" ? "cancelled" : "error",
      null,
      result.error,
      startedAt,
      completedAt
    );
  }

  const data = normalizeIpqueryRisk(result.data, ip);
  if (!data) {
    return providerResult(
      REPUTATION_PROVIDERS.IPQUERY,
      "error",
      null,
      { code: "INVALID_RESPONSE", message: "IPQuery returned an unexpected risk response." },
      startedAt,
      completedAt
    );
  }

  data.fetchedAt = completedAt;
  return providerResult(REPUTATION_PROVIDERS.IPQUERY, "ok", data, null, startedAt, completedAt);
}

export async function lookupIpapi({
  ip,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = REPUTATION_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  const startedAt = now();
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (key === "") {
    return providerResult(
      REPUTATION_PROVIDERS.IPAPI_IS,
      "not_tested",
      null,
      { code: "API_KEY_REQUIRED", message: "An ipapi.is API key is required." },
      startedAt,
      now()
    );
  }

  if (classifyIp(ip) !== "ipv4" && classifyIp(ip) !== "ipv6") {
    return providerResult(
      REPUTATION_PROVIDERS.IPAPI_IS,
      "error",
      null,
      { code: "INVALID_IP", message: "A valid public IP address is required." },
      startedAt,
      now()
    );
  }

  const result = await fetchJson({
    url: IPAPI_IS_URL(ip),
    fetchImpl,
    timeoutMs,
    signal,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${key}`
    },
    now
  });
  const completedAt = now();

  if (!result.ok) {
    return providerResult(
      REPUTATION_PROVIDERS.IPAPI_IS,
      result.status === "cancelled" ? "cancelled" : "error",
      null,
      result.error,
      startedAt,
      completedAt
    );
  }

  const data = normalizeIpapiSecurity(result.data, ip);
  if (!data) {
    return providerResult(
      REPUTATION_PROVIDERS.IPAPI_IS,
      "error",
      null,
      { code: "INVALID_RESPONSE", message: "ipapi.is returned an unexpected response." },
      startedAt,
      completedAt
    );
  }

  data.fetchedAt = completedAt;
  return providerResult(REPUTATION_PROVIDERS.IPAPI_IS, "ok", data, null, startedAt, completedAt);
}

/**
 * Runs only the providers selected by the user. A key is passed directly to
 * ipapi.is in an Authorization header and is never copied into the result.
 */
export async function runReputationChecks({
  ip,
  providers = {},
  ipapiKey = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = REPUTATION_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  const selected = {
    ipquery: providers?.ipquery !== false,
    ipapi: providers?.ipapi === true
  };

  const jobs = [];
  if (selected.ipquery) {
    jobs.push(lookupIpquery({ ip, fetchImpl, timeoutMs, signal, now }));
  }
  if (selected.ipapi) {
    jobs.push(lookupIpapi({ ip, apiKey: ipapiKey, fetchImpl, timeoutMs, signal, now }));
  }

  const results = await Promise.all(jobs);
  const byProvider = {
    [REPUTATION_PROVIDERS.IPQUERY]: results.find(
      (result) => result.provider === REPUTATION_PROVIDERS.IPQUERY
    ) ?? providerResult(REPUTATION_PROVIDERS.IPQUERY, "not_tested", null, null, now(), now()),
    [REPUTATION_PROVIDERS.IPAPI_IS]: results.find(
      (result) => result.provider === REPUTATION_PROVIDERS.IPAPI_IS
    ) ?? providerResult(REPUTATION_PROVIDERS.IPAPI_IS, "not_tested", null, null, now(), now())
  };

  const errors = [];
  for (const provider of [REPUTATION_PROVIDERS.IPQUERY, REPUTATION_PROVIDERS.IPAPI_IS]) {
    const result = byProvider[provider];
    if (result.error && result.status !== "not_tested") {
      errors.push({
        scope: `reputation:${provider}`,
        code: result.error.code,
        message: result.error.message
      });
    }
  }

  return {
    ip: ip ?? null,
    selected,
    providers: byProvider,
    errors
  };
}

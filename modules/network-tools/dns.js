"use strict";

import {
  DNS_DOH_URL,
  DNS_PROVIDER,
  DNS_RCODES,
  DNS_TYPES,
  DNS_TYPE_NUMBERS,
  TOOL_ERRORS,
  TOOL_MAX_DNS_RECORDS,
  TOOL_TIMEOUT_MS,
  getDnsProvider
} from "./constants.js";
import { reverseDnsName } from "./ip-math.js";
import { fetchJson as defaultFetchJson } from "./http.js";

function failure(code, message, extra = {}) {
  return { ok: false, error: { code, message }, ...extra };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value, maxLength = 4_000) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  if (cleaned === "") return null;
  return cleaned.slice(0, maxLength);
}

/**
 * Validates a DNS query name. Underscores are allowed because service records
 * such as _dmarc.example.com are legitimate query names.
 */
export function normalizeDnsName(value) {
  if (typeof value !== "string") return null;
  let name = value.trim().toLowerCase();
  if (name.endsWith(".")) name = name.slice(0, -1);
  if (name.length === 0 || name.length > 253) return null;
  if (/[\s/\\?#@]/.test(name)) return null;

  const labels = name.split(".");
  if (labels.length < 1) return null;
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return null;
    if (!/^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label)) return null;
  }
  return name;
}

export function dnsQueryUrl({ name, type, baseUrl = DNS_DOH_URL } = {}) {
  if (typeof name !== "string" || typeof type !== "string") return null;
  const url = new URL(baseUrl);
  url.searchParams.set("name", name);
  url.searchParams.set("type", type.toUpperCase());
  return url.href;
}

export function normalizeDnsResponse(payload, {
  name,
  type,
  provider = DNS_PROVIDER,
  elapsedMs = null,
  now = Date.now
} = {}) {
  if (!isPlainObject(payload)) {
    return failure(TOOL_ERRORS.INVALID_RESPONSE, "The DNS service returned an unexpected response.");
  }

  const status = payload.Status;
  if (!Number.isInteger(status) || status < 0 || status > 15) {
    return failure(TOOL_ERRORS.INVALID_RESPONSE, "The DNS response did not include a valid status.");
  }

  const rcode = DNS_RCODES[status] ?? `RCODE${status}`;
  if (status === 3) {
    return failure(TOOL_ERRORS.DNS_NXDOMAIN, "The DNS name does not exist (NXDOMAIN).", { rcode });
  }
  if (status !== 0) {
    return failure(
      TOOL_ERRORS.DNS_ERROR,
      `The DNS resolver returned ${rcode}.`,
      { rcode }
    );
  }

  if (payload.Answer !== undefined && !Array.isArray(payload.Answer)) {
    return failure(TOOL_ERRORS.INVALID_RESPONSE, "The DNS answer was not an array.");
  }

  const answers = Array.isArray(payload.Answer) ? payload.Answer : [];
  const records = [];
  for (const answer of answers) {
    if (!isPlainObject(answer)) continue;
    const typeCode = Number(answer.type);
    const ttl = Number(answer.TTL);
    const data = cleanText(answer.data);
    if (!Number.isInteger(typeCode) || !Number.isFinite(ttl) || ttl < 0 || !data) continue;
    records.push({
      name: cleanText(answer.name, 300),
      type: DNS_TYPE_NUMBERS[typeCode] ?? `TYPE${typeCode}`,
      typeCode,
      ttl: Math.floor(ttl),
      data
    });
    if (records.length >= TOOL_MAX_DNS_RECORDS) break;
  }

  return {
    ok: true,
    status: "ok",
    rcode,
    query: {
      name: name ?? null,
      type: type ? type.toUpperCase() : null
    },
    records,
    truncated: answers.length > records.length,
    noRecords: records.length === 0,
    provider,
    elapsedMs,
    fetchedAt: now()
  };
}

export async function lookupDns({
  name,
  type,
  fetchJson = defaultFetchJson,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  providerId = "cloudflare",
  baseUrl = null,
  now = Date.now
} = {}) {
  const normalizedName = normalizeDnsName(name);
  if (!normalizedName) {
    return failure(TOOL_ERRORS.INVALID_DOMAIN, "Enter a valid DNS name, for example example.com.");
  }

  const normalizedType = typeof type === "string" ? type.toUpperCase() : "";
  if (!DNS_TYPES.includes(normalizedType)) {
    return failure(TOOL_ERRORS.INVALID_TYPE, `Choose one of: ${DNS_TYPES.join(", ")}.`);
  }

  const provider = getDnsProvider(providerId);
  const url = dnsQueryUrl({
    name: normalizedName,
    type: normalizedType,
    baseUrl: baseUrl || provider.baseUrl || DNS_DOH_URL
  });
  if (!url) {
    return failure(TOOL_ERRORS.INVALID_DOMAIN, "Could not build the DNS query.");
  }

  let response;
  try {
    response = await fetchJson({
      url,
      timeoutMs,
      signal,
      headers: { accept: "application/dns-json" }
    });
  } catch {
    return failure(TOOL_ERRORS.CORS_OR_NETWORK, "Could not reach the DNS-over-HTTPS service.", { url });
  }

  if (!response?.ok) {
    return failure(
      response?.error?.code ?? TOOL_ERRORS.CORS_OR_NETWORK,
      response?.error?.message ?? "The DNS-over-HTTPS request failed.",
      { url, httpStatus: response?.httpStatus ?? null }
    );
  }

  return normalizeDnsResponse(response.data, {
    name: normalizedName,
    type: normalizedType,
    provider,
    elapsedMs: response.elapsedMs,
    now
  });
}

export async function lookupReverseDns({
  ip,
  fetchJson = defaultFetchJson,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  providerId = "cloudflare",
  baseUrl = null,
  now = Date.now
} = {}) {
  const queryName = reverseDnsName(ip);
  if (!queryName) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 or IPv6 address.");
  }

  const result = await lookupDns({
    name: queryName,
    type: "PTR",
    fetchJson,
    timeoutMs,
    signal,
    providerId,
    baseUrl,
    now
  });

  return {
    ...result,
    ip,
    reverseName: queryName
  };
}

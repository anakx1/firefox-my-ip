"use strict";

import { classifyIp } from "../ip/validation.js";
import { normalizeText } from "../intelligence/normalize.js";
import { RDAP_PROVIDER, RDAP_URL, TOOL_ERRORS, TOOL_TIMEOUT_MS } from "./constants.js";
import { cidrToRange } from "./ip-math.js";
import { fetchJson as defaultFetchJson } from "./http.js";

function failure(code, message, extra = {}) {
  return { ok: false, error: { code, message }, ...extra };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value, maxLength = 300) {
  return normalizeText(value, maxLength);
}

function arrayOfText(value, maxLength = 120) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item, maxLength)).filter((item) => item !== null);
}

function vcardField(vcardArray, key) {
  if (!Array.isArray(vcardArray) || vcardArray[0] !== "vcard" || !Array.isArray(vcardArray[1])) {
    return null;
  }
  for (const entry of vcardArray[1]) {
    if (!Array.isArray(entry) || entry[0] !== key) continue;
    const value = entry[3];
    if (typeof value === "string") return text(value, 300);
    if (Array.isArray(value)) {
      const joined = value.filter((part) => typeof part === "string" && part.trim() !== "").join(" ");
      return text(joined, 300);
    }
  }
  return null;
}

function vcardAddress(vcardArray) {
  if (!Array.isArray(vcardArray) || !Array.isArray(vcardArray[1])) return null;
  for (const entry of vcardArray[1]) {
    if (!Array.isArray(entry) || entry[0] !== "adr") continue;
    const label = entry[1] && typeof entry[1] === "object" ? entry[1].label : null;
    if (typeof label === "string") return text(label.replace(/\s+/g, " "), 400);
  }
  return null;
}

function entityInfo(entity) {
  if (!isPlainObject(entity)) return null;
  const vcard = entity.vcardArray;
  return {
    handle: text(entity.handle, 100),
    name: vcardField(vcard, "fn") ?? vcardField(vcard, "org") ?? text(entity.handle, 100),
    organization: vcardField(vcard, "org"),
    email: vcardField(vcard, "email"),
    address: vcardAddress(vcard),
    roles: arrayOfText(entity.roles, 40)
  };
}

function collectEntities(entities, output = []) {
  if (!Array.isArray(entities)) return output;
  for (const entity of entities) {
    const info = entityInfo(entity);
    if (info) output.push(info);
    collectEntities(entity?.entities, output);
  }
  return output;
}

function findEvent(payload, action) {
  if (!Array.isArray(payload.events)) return null;
  for (const event of payload.events) {
    if (isPlainObject(event) && text(event.eventAction, 80)?.toLowerCase() === action) {
      return text(event.eventDate, 60);
    }
  }
  return null;
}

function cidrValues(payload) {
  if (!Array.isArray(payload.cidr0_cidrs)) return [];
  const output = [];
  for (const item of payload.cidr0_cidrs) {
    if (!isPlainObject(item) || !Number.isInteger(item.length)) continue;
    const raw = item.v4prefix
      ? `${item.v4prefix}/${item.length}`
      : item.v6prefix
        ? `${item.v6prefix}/${item.length}`
        : null;
    if (!raw) continue;
    const range = cidrToRange(raw);
    if (!range) continue;
    output.push({
      cidr: range.cidr,
      family: range.family,
      startAddress: range.startAddress,
      endAddress: range.endAddress
    });
  }
  return output;
}

/**
 * Normalizes the parts of an RDAP IP response that the tools display. Unknown
 * or missing fields become null/empty arrays; no registration data is inferred.
 */
export function normalizeRdap(payload) {
  if (!isPlainObject(payload)) return null;

  const entities = collectEntities(payload.entities);
  const registrant = entities.find((entity) => entity.roles.includes("registrant"));
  const abuse = entities.find((entity) => entity.roles.includes("abuse"));
  const cidrs = cidrValues(payload);
  const startAddress = text(payload.startAddress, 64);
  const endAddress = text(payload.endAddress, 64);

  const range = startAddress && endAddress
    ? `${startAddress} - ${endAddress}`
    : cidrs.length > 0
      ? cidrs.map((item) => item.cidr).join(", ")
      : null;

  return {
    handle: text(payload.handle, 160),
    name: text(payload.name, 200),
    type: text(payload.type, 120),
    country: text(payload.country, 20),
    ipVersion: text(payload.ipVersion, 20),
    startAddress,
    endAddress,
    range,
    cidrs,
    status: arrayOfText(payload.status, 80),
    registrationDate: findEvent(payload, "registration"),
    lastChangedDate: findEvent(payload, "last changed"),
    organization: registrant?.organization ?? registrant?.name ?? text(payload.name, 200) ?? text(payload.handle, 160),
    registrantName: registrant?.name ?? null,
    registrantAddress: registrant?.address ?? null,
    abuseEmail: abuse?.email ?? null,
    entities,
    asns: Array.isArray(payload.arin_originas0_originautnums)
      ? payload.arin_originas0_originautnums
        .map((value) => Number(value))
        .filter((value) => Number.isSafeInteger(value) && value > 0)
        .map((value) => `AS${value}`)
      : []
  };
}

export function rdapUrl(ip) {
  return `${RDAP_URL}/${ip}`;
}

/**
 * Looks up an address in RDAP. rdap.org routes to the responsible registry and
 * returns CORS-enabled RDAP data; the UI displays the final registry URL when
 * the browser exposes it.
 */
export async function lookupRdap({
  ip,
  fetchJson = defaultFetchJson,
  timeoutMs = TOOL_TIMEOUT_MS,
  signal,
  now = Date.now
} = {}) {
  if (typeof ip !== "string" || classifyIp(ip) === null) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 or IPv6 address.");
  }

  const url = rdapUrl(ip);
  let response;
  try {
    response = await fetchJson({
      url,
      timeoutMs,
      signal,
      headers: { accept: "application/rdap+json, application/json" }
    });
  } catch {
    return failure(TOOL_ERRORS.CORS_OR_NETWORK, "Could not reach the RDAP service.", { url });
  }

  if (!response?.ok) {
    if (response?.httpStatus === 404) {
      return failure(TOOL_ERRORS.RDAP_NOT_FOUND, "No RDAP registration was found for this address.", {
        url,
        httpStatus: 404
      });
    }
    if (response?.httpStatus === 429) {
      return failure(TOOL_ERRORS.RATE_LIMIT, "The RDAP service is rate limiting requests. Try again later.", {
        url,
        httpStatus: 429
      });
    }
    return failure(
      response?.error?.code ?? TOOL_ERRORS.CORS_OR_NETWORK,
      response?.error?.message ?? "Could not retrieve RDAP data.",
      { url, httpStatus: response?.httpStatus ?? null }
    );
  }

  const data = normalizeRdap(response.data);
  if (!data) {
    return failure(TOOL_ERRORS.INVALID_RESPONSE, "The RDAP service returned an unexpected response.", { url });
  }

  return {
    ok: true,
    ip,
    family: classifyIp(ip),
    data,
    provider: RDAP_PROVIDER,
    url,
    finalUrl: response.finalUrl ?? url,
    fetchedAt: now()
  };
}

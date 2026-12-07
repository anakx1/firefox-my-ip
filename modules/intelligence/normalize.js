"use strict";

import { isSameIp } from "../ip/validation.js";
import { AppError, ErrorCode } from "../utils/errors.js";

/**
 * Canonical intelligence fields shared by every provider.
 *
 * Missing values are always `null`; normalizers never guess a country, ASN or
 * coordinate. A provider response may legitimately contain only a subset of
 * these fields.
 */
export const INTELLIGENCE_FIELDS = Object.freeze([
  "country",
  "countryCode",
  "region",
  "regionCode",
  "city",
  "postalCode",
  "latitude",
  "longitude",
  "timezone",
  "isp",
  "organization",
  "asn",
  "asnOrganization"
]);

export function createEmptyData() {
  return {
    country: null,
    countryCode: null,
    region: null,
    regionCode: null,
    city: null,
    postalCode: null,
    latitude: null,
    longitude: null,
    timezone: null,
    isp: null,
    organization: null,
    asn: null,
    asnOrganization: null
  };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeText(value, maxLength = 200) {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return cleaned.slice(0, maxLength);
}

export function normalizeCountryCode(value) {
  const text = normalizeText(value, 8);
  if (!text) return null;
  const upper = text.toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : null;
}

export function normalizeRegionCode(value) {
  const text = normalizeText(value, 16);
  if (!text) return null;
  const upper = text.toUpperCase();
  return /^[A-Z0-9-]{1,8}$/.test(upper) ? upper : null;
}

export function normalizePostalCode(value) {
  let raw = value;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) return null;
    raw = String(raw);
  }
  const text = normalizeText(raw, 20);
  if (!text) return null;
  return /^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(text) ? text : null;
}

export function normalizeCoordinate(value, minimum, maximum) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;

  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < minimum || number > maximum) return null;
  return number;
}

export function normalizeTimezone(value) {
  const text = normalizeText(value, 64);
  if (!text) return null;
  if (text === "UTC") return text;
  return /^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+)*$/.test(text) ? text : null;
}

export function normalizeAsn(value) {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value <= 0) return null;
    return `AS${value}`;
  }

  const text = normalizeText(value, 16);
  if (!text) return null;

  const match = /^(?:AS)?\s*([0-9]{1,10})$/i.exec(text);
  if (!match) return null;

  const number = Number(match[1]);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  return `AS${number}`;
}

export function normalizeProvider(value) {
  if (!isPlainObject(value)) return null;

  const id = normalizeText(value.id, 32);
  const name = normalizeText(value.name, 80);
  const homepage = normalizeText(value.homepage, 200);

  if (!id || !/^[a-z0-9][a-z0-9_-]*$/.test(id)) return null;
  if (!name) return null;
  if (homepage !== null && !/^https:\/\/[^\s]+$/.test(homepage)) return null;

  return { id, name, homepage: homepage ?? null };
}

/**
 * Coerces an already-normalized or provider-shaped object into the canonical
 * field set. Unknown fields are dropped; wrong types become null.
 */
export function normalizeData(raw) {
  if (!isPlainObject(raw)) return createEmptyData();

  return {
    country: normalizeText(raw.country, 100),
    countryCode: normalizeCountryCode(raw.countryCode ?? raw.country_code),
    region: normalizeText(raw.region, 100),
    regionCode: normalizeRegionCode(raw.regionCode ?? raw.region_code),
    city: normalizeText(raw.city, 100),
    postalCode: normalizePostalCode(raw.postalCode ?? raw.postal_code ?? raw.postal),
    latitude: normalizeCoordinate(raw.latitude, -90, 90),
    longitude: normalizeCoordinate(raw.longitude, -180, 180),
    timezone: normalizeTimezone(raw.timezone),
    isp: normalizeText(raw.isp, 160),
    organization: normalizeText(raw.organization ?? raw.org, 160),
    asn: normalizeAsn(raw.asn),
    asnOrganization: normalizeText(raw.asnOrganization ?? raw.asnOrg ?? raw.asn_org, 160)
  };
}

export function dataHasValues(data) {
  return INTELLIGENCE_FIELDS.some((field) => data?.[field] !== null && data?.[field] !== undefined);
}

function invalidResponse(reason) {
  return new AppError(ErrorCode.INVALID_RESPONSE, { details: { reason } });
}

function requirePlainObject(payload) {
  if (!isPlainObject(payload)) throw invalidResponse("payload-not-object");
}

function requireMatchingIp(payload, expectedIp) {
  if (typeof payload.ip !== "string" || !isSameIp(payload.ip, expectedIp)) {
    throw invalidResponse("ip-mismatch");
  }
}

/**
 * IPWhois (`ipwho.is`) response mapping. `timezone` is an object there and the
 * postal code lives in `postal`.
 */
export function normalizeIpwhois(payload, expectedIp) {
  requirePlainObject(payload);
  if (payload.success === false) throw invalidResponse("provider-reported-failure");
  requireMatchingIp(payload, expectedIp);

  const connection = isPlainObject(payload.connection) ? payload.connection : {};
  const timezone = isPlainObject(payload.timezone) ? payload.timezone.id : payload.timezone;

  return normalizeData({
    country: payload.country,
    countryCode: payload.country_code,
    region: payload.region,
    regionCode: payload.region_code,
    city: payload.city,
    postalCode: payload.postal,
    latitude: payload.latitude,
    longitude: payload.longitude,
    timezone,
    isp: connection.isp,
    organization: connection.org,
    asn: connection.asn,
    asnOrganization: connection.org
  });
}

/**
 * IPQuery (`api.ipquery.io`) response mapping. The provider has no ASN
 * organization separate from the organization/ISP name, so the same real value
 * is used where it applies and region code stays unavailable.
 */
export function normalizeIpquery(payload, expectedIp) {
  requirePlainObject(payload);
  requireMatchingIp(payload, expectedIp);

  const isp = isPlainObject(payload.isp) ? payload.isp : {};
  const location = isPlainObject(payload.location) ? payload.location : {};

  return normalizeData({
    country: location.country,
    countryCode: location.country_code,
    region: location.state,
    regionCode: location.state_code ?? location.region_code,
    city: location.city,
    postalCode: location.zipcode ?? location.postal,
    latitude: location.latitude,
    longitude: location.longitude,
    timezone: location.timezone,
    isp: isp.isp,
    organization: isp.org,
    asn: isp.asn,
    asnOrganization: isp.org
  });
}

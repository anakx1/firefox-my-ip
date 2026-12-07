"use strict";

import { classifyIp } from "../../ip/validation.js";
import { AppError, ErrorCode } from "../../utils/errors.js";
import { PROVIDER_TIMEOUT_MS } from "../constants.js";
import { normalizeIpwhois } from "../normalize.js";

export const IPWHOIS_PROVIDER = Object.freeze({
  id: "ipwhois",
  name: "IPWhois",
  homepage: "https://ipwho.is"
});

// Ask only for fields the dashboard uses. This keeps the third-party request
// small and avoids receiving data the extension never displays.
export const IPWHOIS_FIELDS = Object.freeze([
  "success",
  "message",
  "ip",
  "type",
  "country",
  "country_code",
  "region",
  "region_code",
  "city",
  "postal",
  "latitude",
  "longitude",
  "timezone",
  "connection"
]);

export function ipwhoisUrl(ip) {
  return `https://ipwho.is/${ip}?fields=${IPWHOIS_FIELDS.join(",")}`;
}

/**
 * Creates the primary no-key intelligence provider. A valid provider response
 * is normalized to the shared field set; malformed or mismatched responses
 * reject with a coded error so the engine can try its fallback.
 */
export function createIpwhoisProvider({ network } = {}) {
  if (!network || typeof network.getJson !== "function") {
    throw new TypeError("createIpwhoisProvider requires a network client");
  }

  return {
    ...IPWHOIS_PROVIDER,
    async lookup(ip, { timeoutMs = PROVIDER_TIMEOUT_MS } = {}) {
      if (!classifyIp(ip)) throw new AppError(ErrorCode.INVALID_IP);

      const payload = await network.getJson(ipwhoisUrl(ip), { timeout: timeoutMs });
      return normalizeIpwhois(payload, ip);
    }
  };
}

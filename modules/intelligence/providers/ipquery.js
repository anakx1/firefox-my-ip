"use strict";

import { classifyIp } from "../../ip/validation.js";
import { AppError, ErrorCode } from "../../utils/errors.js";
import { PROVIDER_TIMEOUT_MS } from "../constants.js";
import { normalizeIpquery } from "../normalize.js";

export const IPQUERY_PROVIDER = Object.freeze({
  id: "ipquery",
  name: "IPQuery",
  homepage: "https://ipquery.io"
});

export function ipqueryUrl(ip) {
  return `https://api.ipquery.io/${ip}`;
}

/**
 * Creates the fallback no-key intelligence provider. It is only consulted when
 * the primary provider fails, which keeps provider attribution unambiguous.
 */
export function createIpqueryProvider({ network } = {}) {
  if (!network || typeof network.getJson !== "function") {
    throw new TypeError("createIpqueryProvider requires a network client");
  }

  return {
    ...IPQUERY_PROVIDER,
    async lookup(ip, { timeoutMs = PROVIDER_TIMEOUT_MS } = {}) {
      if (!classifyIp(ip)) throw new AppError(ErrorCode.INVALID_IP);

      const payload = await network.getJson(ipqueryUrl(ip), { timeout: timeoutMs });
      return normalizeIpquery(payload, ip);
    }
  };
}

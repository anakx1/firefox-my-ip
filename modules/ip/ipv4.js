"use strict";

import { AppError, ErrorCode } from "../utils/errors.js";
import { extractIp, isValidIPv4 } from "./validation.js";

export const IPV4_ENDPOINT = "https://api.ipify.org?format=json";

/**
 * Resolves the public IPv4 address. Resolves to a validated IPv4 string or
 * rejects with an AppError; never returns a placeholder value.
 */
export async function lookupIPv4(network) {
  if (!network || typeof network.getJson !== "function") {
    throw new TypeError("lookupIPv4 requires a network client");
  }

  const payload = await network.getJson(IPV4_ENDPOINT);
  const ip = extractIp(payload);

  if (!isValidIPv4(ip)) {
    throw new AppError(ErrorCode.INVALID_IP, { details: { family: "ipv4" } });
  }

  return ip;
}

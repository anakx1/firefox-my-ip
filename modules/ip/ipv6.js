"use strict";

import { AppError, ErrorCode } from "../utils/errors.js";
import { extractIp, isValidIPv6 } from "./validation.js";

export const IPV6_ENDPOINT = "https://api6.ipify.org?format=json";

/**
 * Resolves the public IPv6 address through the IPv6-only hostname.
 *
 * A network without IPv6 cannot reach this endpoint. `lookupAddresses` keeps
 * that per-family failure out of the popup warning state, but keeps the error
 * visible to history so an unreachable family is treated as unknown.
 */
export async function lookupIPv6(network) {
  if (!network || typeof network.getJson !== "function") {
    throw new TypeError("lookupIPv6 requires a network client");
  }

  const payload = await network.getJson(IPV6_ENDPOINT);
  const ip = extractIp(payload);

  if (isValidIPv6(ip)) return { ipv6: ip };
  throw new AppError(ErrorCode.INVALID_IP, { details: { family: "ipv6" } });
}

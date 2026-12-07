"use strict";

import { AppError, ErrorCode } from "../utils/errors.js";
import { extractIp, isValidIPv4, isValidIPv6 } from "./validation.js";

export const IPV6_ENDPOINT = "https://api64.ipify.org?format=json";

/**
 * Resolves the public IPv6 address.
 *
 * api64.ipify.org answers with the IPv4 address when the connection has no
 * IPv6, so a valid IPv4 response is a normal "no IPv6" outcome, not an error.
 * Returns `{ ipv6, ipv4 }`, where at most one value is set.
 */
export async function lookupIPv6(network) {
  if (!network || typeof network.getJson !== "function") {
    throw new TypeError("lookupIPv6 requires a network client");
  }

  const payload = await network.getJson(IPV6_ENDPOINT);
  const ip = extractIp(payload);

  if (isValidIPv6(ip)) return { ipv6: ip, ipv4: null };
  if (isValidIPv4(ip)) return { ipv6: null, ipv4: ip };

  throw new AppError(ErrorCode.INVALID_IP, { details: { family: "ipv6" } });
}

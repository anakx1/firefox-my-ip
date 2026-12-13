"use strict";

import { toErrorInfo } from "../utils/errors.js";
import { lookupIPv4 } from "./ipv4.js";
import { lookupIPv6 } from "./ipv6.js";

/**
 * Looks up both address families independently. A failure in one family never
 * discards the other, and the returned object never contains invented values.
 *
 * The IPv6 endpoint is IPv6-only: a failure there is normal on an IPv4-only
 * network. When IPv4 succeeded, that failure stays available to history as an
 * unknown family but does not turn the result into a warning.
 */
export async function lookupAddresses({ network, now = Date.now } = {}) {
  if (!network) throw new TypeError("lookupAddresses requires a network client");

  const startedAt = now();
  const [v4, v6] = await Promise.allSettled([lookupIPv4(network), lookupIPv6(network)]);

  const errors = { ipv4: null, ipv6: null };
  let ipv4 = null;
  let ipv6 = null;

  if (v4.status === "fulfilled") {
    ipv4 = v4.value;
  } else {
    errors.ipv4 = toErrorInfo(v4.reason);
  }

  if (v6.status === "fulfilled") {
    ipv6 = v6.value.ipv6;
  } else {
    errors.ipv6 = toErrorInfo(v6.reason);
  }

  // An address is authoritative even if its provider had a problem.
  if (ipv4) errors.ipv4 = null;
  if (ipv6) errors.ipv6 = null;

  const hasValues = Boolean(ipv4 || ipv6);
  let status = "error";
  if (hasValues) {
    if (errors.ipv4) status = "partial";
    else status = "ok";
  }

  return {
    ipv4,
    ipv6,
    status,
    errors,
    startedAt,
    completedAt: Math.max(now(), startedAt)
  };
}

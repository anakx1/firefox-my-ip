"use strict";

import { TOOL_ERRORS, TOOL_MAX_BREAKDOWN_ROWS } from "./constants.js";
import { formatIPv4, parseIPv4, parseIPv4Mask, prefixToMask, wildcardFromMask } from "./ip-math.js";
import { calculateSubnet } from "./subnet.js";

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Parses an IPv4 CIDR block. Host bits are allowed; the network calculation
 * masks them. The prefix must be an integer from 0 to 32.
 */
export function parseCidr(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return failure(TOOL_ERRORS.INVALID_CIDR, "Enter a CIDR block such as 192.168.1.0/24.");
  }

  const text = value.trim();
  if (!text.includes("/")) {
    return failure(TOOL_ERRORS.INVALID_CIDR, "A CIDR block must include a slash and a prefix, for example 10.0.0.0/8.");
  }

  const parts = text.split("/");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
    return failure(TOOL_ERRORS.INVALID_CIDR, "The IPv4 address and prefix must be separated by one slash.");
  }

  const address = parts[0].trim();
  const prefixText = parts[1].trim();
  if (!/^[0-9]{1,2}$/.test(prefixText)) {
    return failure(TOOL_ERRORS.INVALID_PREFIX, "The prefix must be an integer from 0 to 32.");
  }

  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return failure(TOOL_ERRORS.INVALID_PREFIX, "The prefix must be an integer from 0 to 32.");
  }

  const ip = parseIPv4(address);
  if (ip === null) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 address before the slash.");
  }

  const mask = prefixToMask(prefix);
  if (mask === null) {
    return failure(TOOL_ERRORS.INVALID_PREFIX, "The prefix must be an integer from 0 to 32.");
  }

  const network = (ip & mask) >>> 0;
  return {
    ok: true,
    input: text,
    address,
    ip,
    prefix,
    mask,
    network,
    cidr: `${formatIPv4(network)}/${prefix}`
  };
}

/**
 * Calculates the same subnet facts as the subnet calculator, from one CIDR
 * input. Prefix conversion values are included explicitly for the UI.
 */
export function calculateCidr(value) {
  const parsed = parseCidr(value);
  if (!parsed.ok) return parsed;

  const subnet = calculateSubnet({ ip: parsed.address, mask: `/${parsed.prefix}` });
  if (!subnet.ok) return subnet;

  return {
    ...subnet,
    input: parsed.input,
    prefix: parsed.prefix,
    prefixMask: subnet.subnetMask,
    wildcardMask: subnet.wildcardMask,
    prefixConversion: {
      prefix: parsed.prefix,
      mask: subnet.subnetMask,
      wildcard: subnet.wildcardMask
    }
  };
}

/**
 * Enumerates a subnet split. A /0 split into /32s is theoretically enormous, so
 * only the first `limit` rows are returned and `truncated` tells the caller.
 */
export function breakdownSubnets({
  cidr,
  targetPrefix,
  limit = TOOL_MAX_BREAKDOWN_ROWS
} = {}) {
  const parsed = parseCidr(cidr);
  if (!parsed.ok) return parsed;

  const target = typeof targetPrefix === "string" && targetPrefix.trim() !== ""
    ? Number(targetPrefix)
    : targetPrefix;
  if (!Number.isInteger(target) || target < 0 || target > 32) {
    return failure(TOOL_ERRORS.INVALID_PREFIX, "The target prefix must be an integer from 0 to 32.");
  }
  if (target < parsed.prefix) {
    return failure(TOOL_ERRORS.INVALID_PREFIX, "The target prefix must be greater than or equal to the CIDR prefix.");
  }

  const effectiveLimit = Number.isInteger(limit) && limit > 0
    ? Math.min(limit, TOOL_MAX_BREAKDOWN_ROWS)
    : TOOL_MAX_BREAKDOWN_ROWS;
  const totalSubnets = 2 ** (target - parsed.prefix);
  const shown = Math.min(totalSubnets, effectiveLimit);
  const step = 2 ** (32 - target);
  const rows = [];

  for (let index = 0; index < shown; index += 1) {
    const start = (parsed.network + index * step) >>> 0;
    const row = calculateSubnet({ ip: formatIPv4(start), mask: `/${target}` });
    if (!row.ok) return row;
    rows.push({
      index: index + 1,
      network: row.networkAddress,
      broadcast: row.broadcastAddress,
      firstUsable: row.firstUsable,
      lastUsable: row.lastUsable,
      totalAddresses: row.totalAddresses,
      usableAddresses: row.usableAddresses,
      cidr: row.cidr
    });
  }

  return {
    ok: true,
    sourceCidr: parsed.cidr,
    targetPrefix: target,
    targetMask: formatIPv4(prefixToMask(target)),
    targetWildcard: formatIPv4(wildcardFromMask(prefixToMask(target))),
    totalSubnets,
    shown,
    truncated: totalSubnets > shown,
    rows
  };
}

/**
 * The complete IPv4 prefix conversion table, used for the reference panel.
 */
export function prefixConversions() {
  return Array.from({ length: 33 }, (_, prefix) => {
    const mask = prefixToMask(prefix);
    return {
      prefix,
      mask: formatIPv4(mask),
      wildcard: formatIPv4(wildcardFromMask(mask))
    };
  });
}

/**
 * Accepts a mask string as well as a prefix, for callers that need a compact
 * conversion check.
 */
export function normalizePrefix(value) {
  const parsed = parseIPv4Mask(value);
  return parsed ? parsed.prefix : null;
}

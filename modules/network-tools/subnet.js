"use strict";

import { isValidIPv4 } from "../ip/validation.js";
import { TOOL_ERRORS } from "./constants.js";
import {
  formatIPv4,
  parseIPv4,
  parseIPv4Mask,
  wildcardFromMask
} from "./ip-math.js";

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Parses an IP field that may contain an embedded CIDR suffix. If a separate
 * mask is supplied as well, both must describe the same prefix.
 */
export function parseSubnetInput({ ip, mask } = {}) {
  if (typeof ip !== "string" || ip.trim() === "") {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter an IPv4 address.");
  }

  let address = ip.trim();
  let embeddedMask = null;

  if (address.includes("/")) {
    const parts = address.split("/");
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
      return failure(TOOL_ERRORS.INVALID_IP, "The IPv4 address and prefix must be separated by one slash.");
    }
    address = parts[0].trim();
    embeddedMask = `/${parts[1].trim()}`;
  }

  if (!isValidIPv4(address)) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 address such as 192.168.1.10.");
  }

  const maskText = mask !== undefined && mask !== null && String(mask).trim() !== ""
    ? String(mask)
    : embeddedMask;
  if (maskText === null) {
    return failure(TOOL_ERRORS.INVALID_MASK, "Enter a subnet mask such as 255.255.255.0 or a prefix such as /24.");
  }

  const parsed = parseIPv4Mask(maskText);
  if (!parsed) {
    return failure(TOOL_ERRORS.INVALID_MASK, "The subnet mask is invalid. Use a contiguous mask or a prefix from 0 to 32.");
  }

  if (embeddedMask !== null && mask !== undefined && String(mask).trim() !== "") {
    const explicit = parseIPv4Mask(String(mask));
    const embedded = parseIPv4Mask(embeddedMask);
    if (!explicit || !embedded || explicit.prefix !== embedded.prefix) {
      return failure(TOOL_ERRORS.INVALID_MASK, "The CIDR suffix and the separate subnet mask describe different prefixes.");
    }
  }

  return { ok: true, address, parsedMask: parsed };
}

/**
 * Calculates every value required by the subnet calculator. /31 is treated as
 * a point-to-point link (RFC 3021); /32 is a single host route.
 */
export function calculateSubnet({ ip, mask } = {}) {
  const input = parseSubnetInput({ ip, mask });
  if (!input.ok) return input;

  const address = parseIPv4(input.address);
  const { prefix, mask: maskValue, dotted, wildcardDotted } = input.parsedMask;
  if (address === null) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 address.");
  }

  const totalAddresses = 2 ** (32 - prefix);
  const network = (address & maskValue) >>> 0;
  const broadcast = (network + totalAddresses - 1) >>> 0;
  const wildcard = wildcardFromMask(maskValue);

  let firstUsable;
  let lastUsable;
  let usableAddresses;
  const notes = [];

  if (prefix <= 30) {
    firstUsable = (network + 1) >>> 0;
    lastUsable = (broadcast - 1) >>> 0;
    usableAddresses = Math.max(0, totalAddresses - 2);
  } else if (prefix === 31) {
    firstUsable = network;
    lastUsable = broadcast;
    usableAddresses = 2;
    notes.push("A /31 is treated as a point-to-point link; both addresses are usable (RFC 3021).");
  } else {
    firstUsable = network;
    lastUsable = network;
    usableAddresses = 1;
    notes.push("A /32 is a single-host route.");
  }

  if (((address & wildcard) >>> 0) !== 0) {
    notes.push("Host bits were set in the input; the network calculation cleared them.");
  }

  return {
    ok: true,
    ip: input.address,
    prefix,
    cidr: `${formatIPv4(network)}/${prefix}`,
    networkAddress: formatIPv4(network),
    broadcastAddress: formatIPv4(broadcast),
    firstUsable: formatIPv4(firstUsable),
    lastUsable: formatIPv4(lastUsable),
    totalAddresses,
    usableAddresses,
    subnetMask: dotted,
    wildcardMask: wildcardDotted,
    notes
  };
}

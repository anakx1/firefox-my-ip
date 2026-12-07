"use strict";

import { AppError, ErrorCode } from "../utils/errors.js";

export const MAX_IP_LENGTH = 45; // longest valid IPv6 text form, including IPv4-mapped tail

const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)$/;
const IPV6_GROUP_PATTERN = /^[0-9a-fA-F]{1,4}$/;

/**
 * Strict dotted-quad IPv4 validation.
 * Rejects leading zeros, empty octets, IPv4:port strings and octets > 255.
 */
export function isValidIPv4(value) {
  return typeof value === "string" && value.length <= 15 && IPV4_PATTERN.test(value);
}

/**
 * Strict IPv6 validation, including `::` compression and an embedded IPv4 tail.
 * Rejects zone identifiers, whitespace, too many/few groups and multiple `::`.
 */
export function isValidIPv6(value) {
  if (typeof value !== "string" || value.length < 2 || value.length > MAX_IP_LENGTH) return false;
  if (!value.includes(":")) return false;
  if (value.includes("%") || /\s/.test(value)) return false;

  const parts = value.split("::");
  if (parts.length > 2) return false;

  const compressed = parts.length === 2;
  const left = parts[0] === "" ? [] : parts[0].split(":");
  const right = compressed && parts[1] !== "" ? parts[1].split(":") : [];
  const groups = compressed ? [...left, ...right] : left;

  // `1.2.3.4::` parses as groups ["1.2.3.4"] but is invalid: an embedded IPv4
  // address must be the final 32 bits, so nothing may be compressed after it.
  if (compressed && right.length === 0 && groups.some((group) => group.includes("."))) {
    return false;
  }

  let groupCount = 0;
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    if (group === "") return false;

    if (group.includes(".")) {
      if (index !== groups.length - 1 || !isValidIPv4(group)) return false;
      groupCount += 2;
      continue;
    }

    if (!IPV6_GROUP_PATTERN.test(group)) return false;
    groupCount += 1;
  }

  return compressed ? groupCount < 8 : groupCount === 8;
}

export function classifyIp(value) {
  if (isValidIPv4(value)) return "ipv4";
  if (isValidIPv6(value)) return "ipv6";
  return null;
}

/**
 * Extracts and sanitizes the `ip` field from an ipify-style payload.
 * Wrong shapes are reported as invalid responses rather than invalid addresses.
 */
export function extractIp(payload) {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError(ErrorCode.INVALID_RESPONSE, { details: { reason: "payload-not-object" } });
  }

  const raw = payload.ip;
  if (typeof raw !== "string") {
    throw new AppError(ErrorCode.INVALID_RESPONSE, { details: { reason: "ip-not-string" } });
  }

  const ip = raw.trim();
  if (ip.length === 0 || ip.length > MAX_IP_LENGTH || /[\u0000-\u0020\u007f]/.test(ip)) {
    throw new AppError(ErrorCode.INVALID_RESPONSE, { details: { reason: "ip-malformed-text" } });
  }

  return ip;
}

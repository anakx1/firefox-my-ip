"use strict";

import { isValidIPv4, isValidIPv6 } from "../ip/validation.js";

export const QUICK_LOOKUP_MENU_ID = "my-ip-lookup";
export const COPY_CURRENT_IP_COMMAND = "copy-current-ip";
export const QUICK_ACTION_MAX_VALUE = 512;

export const NETWORK_TOOL_IDS = Object.freeze([
  "lookup",
  "subnet",
  "cidr",
  "validator",
  "dns",
  "reverse",
  "rdap",
  "endpoint"
]);

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function cleanText(value, maxLength = QUICK_ACTION_MAX_VALUE) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function stripIpv6Brackets(hostname) {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function targetForHostname(hostname) {
  const value = stripIpv6Brackets(cleanText(hostname, 253));
  if (!value) return null;
  if (isValidIPv4(value) || isValidIPv6(value)) {
    return { tool: "lookup", value };
  }
  if (HOSTNAME_PATTERN.test(value)) {
    return { tool: "dns", value };
  }
  return null;
}

function targetFromUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return targetForHostname(url.hostname);
}

/**
 * Turns a context-menu click into a Network Tools prefill target. A link uses
 * its hostname; selected text may itself be an IP, URL or hostname. Unknown
 * selected text is still filled into the IP lookup form but is never submitted.
 */
export function extractLookupTarget(info) {
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;

  const selection = cleanText(info.selectionText);
  if (selection) {
    const fromUrl = targetFromUrl(selection);
    if (fromUrl) return fromUrl;
    if (isValidIPv4(selection) || isValidIPv6(selection)) {
      return { tool: "lookup", value: selection };
    }
    const hostname = stripIpv6Brackets(selection.replace(/\.$/, ""));
    if (HOSTNAME_PATTERN.test(hostname)) {
      return { tool: "dns", value: hostname };
    }
    return { tool: "lookup", value: selection };
  }

  const link = cleanText(info.linkUrl, 2048);
  if (link) return targetFromUrl(link);
  return null;
}

export function buildNetworkToolsUrl(target, getURL) {
  if (
    !target ||
    !NETWORK_TOOL_IDS.includes(target.tool) ||
    typeof target.value !== "string" ||
    target.value === ""
  ) {
    return null;
  }
  const page =
    typeof getURL === "function"
      ? getURL("network-tools/network-tools.html")
      : "network-tools/network-tools.html";
  const params = new URLSearchParams({
    tool: target.tool,
    value: target.value.slice(0, QUICK_ACTION_MAX_VALUE)
  });
  return `${page}?${params.toString()}#${target.tool}`;
}

/**
 * Reads the prefill query string without running a lookup. Keeping this in a
 * pure function makes it reusable by the page and testable without a browser.
 */
export function readQuickActionPrefill(search) {
  let params;
  try {
    const query = typeof search === "string" ? search.split("#", 1)[0] : "";
    params = new URLSearchParams(query);
  } catch {
    return null;
  }
  const tool = params.get("tool");
  const value = cleanText(params.get("value") ?? "");
  if (!NETWORK_TOOL_IDS.includes(tool) || value === "") return null;
  return { tool, value };
}

"use strict";

import {
  formatCoordinates,
  formatDelay,
  formatField,
  getIntelligence,
  intelligenceStatusLabel,
  statusLabel
} from "./format.js";

const LOCATION_FIELDS = Object.freeze([
  ["Country", "country"],
  ["Country code", "countryCode"],
  ["Region", "region"],
  ["Region code", "regionCode"],
  ["City", "city"],
  ["Postal code", "postalCode"]
]);

const PROVIDER_FIELDS = Object.freeze([
  ["ISP", "isp"],
  ["Organization", "organization"],
  ["ASN", "asn"],
  ["ASN organization", "asnOrganization"]
]);

function timestamp(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toISOString();
}

function providerLine(provider) {
  if (!provider || typeof provider.name !== "string") return "Not available";
  return provider.homepage ? `${provider.name} (${provider.homepage})` : provider.name;
}

function addField(lines, label, value) {
  lines.push(`${label}: ${formatField(value)}`);
}

/**
 * Builds the complete plain-text report used by the Copy report action. Every
 * field is present; unavailable values are written explicitly instead of being
 * omitted or guessed.
 */
export function buildReport(result, now = Date.now()) {
  const intelligence = getIntelligence(result);
  const data = intelligence.data;
  const lines = [];

  lines.push("My IP — Network Identity Report");
  lines.push(`Generated: ${timestamp(now)}`);
  lines.push("");

  lines.push("NETWORK IDENTITY");
  lines.push(`Status: ${result ? statusLabel(result) : "Not available"}`);
  addField(lines, "IPv4", result?.ipv4 ?? null);
  addField(lines, "IPv6", result?.ipv6 ?? null);
  lines.push(
    `Address updated: ${result?.completedAt === undefined ? "Not available" : timestamp(result.completedAt)}`
  );
  if (result?.stale) {
    lines.push(`Last successful address: ${timestamp(result.lastSuccessAt)}`);
  }
  lines.push("");

  lines.push("LOCATION");
  for (const [label, field] of LOCATION_FIELDS) addField(lines, label, data?.[field] ?? null);
  lines.push(`Coordinates: ${formatCoordinates(data)}`);
  addField(lines, "Timezone", data?.timezone ?? null);
  lines.push("");

  lines.push("NETWORK PROVIDER");
  for (const [label, field] of PROVIDER_FIELDS) addField(lines, label, data?.[field] ?? null);
  lines.push("");

  lines.push("INFORMATION");
  const familyLabel =
    intelligence.family === "ipv4" ? "IPv4" : intelligence.family === "ipv6" ? "IPv6" : null;
  lines.push(
    `Profile address: ${
      intelligence.ip
        ? `${intelligence.ip}${familyLabel ? ` (${familyLabel})` : ""}`
        : "Not available"
    }`
  );
  lines.push(`Intelligence: ${intelligenceStatusLabel(intelligence)}`);
  lines.push(`Data source: ${providerLine(intelligence.provider)}`);
  lines.push(`Retrieved: ${timestamp(intelligence.fetchedAt)}`);
  if (intelligence.retryAfterMs) {
    lines.push(`Retry available: ${formatDelay(intelligence.retryAfterMs)}`);
  }
  if (intelligence.errors.length > 0) {
    lines.push("Provider errors:");
    for (const error of intelligence.errors) {
      const source = error.provider ?? "internal";
      lines.push(`- ${source}: ${formatField(error.message)} [${formatField(error.code)}]`);
    }
  }
  lines.push("");

  lines.push("PRIVACY");
  lines.push(
    "Location data is approximate and is supplied by the listed third-party provider."
  );
  lines.push(
    "The extension contacted the IP address and intelligence providers directly; no browsing history is collected."
  );
  lines.push(
    "Results are cached locally in extension storage and are not sent anywhere by the extension."
  );

  return lines.join("\n");
}

"use strict";

export function displayValue(value) {
  if (value === null || value === undefined || value === "") return "Not available";
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "Not available";
  return String(value);
}

export function formatDate(value) {
  if (typeof value !== "string" || value.trim() === "") return "Not available";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toISOString();
}

export function formatTtl(value) {
  return Number.isFinite(value) ? `${value} s` : "Not available";
}

export function formatRecords(records) {
  if (!Array.isArray(records) || records.length === 0) return "No records returned.";
  return records
    .map((record) => `${record.type ?? "TYPE"} ${record.data ?? "Not available"} (TTL ${formatTtl(record.ttl)})`)
    .join("\n");
}

export function formatRdapSummary(data) {
  if (!data) return "No RDAP registration data available.";
  return [
    `Network: ${displayValue(data.name)}`,
    `Handle: ${displayValue(data.handle)}`,
    `Range: ${displayValue(data.range)}`,
    `IP version: ${displayValue(data.ipVersion)}`,
    `Type: ${displayValue(data.type)}`,
    `Country: ${displayValue(data.country)}`,
    `Organization: ${displayValue(data.organization)}`,
    `Registered: ${formatDate(data.registrationDate)}`,
    `Last changed: ${formatDate(data.lastChangedDate)}`,
    `Status: ${displayValue(data.status)}`,
    `Abuse email: ${displayValue(data.abuseEmail)}`,
    `ASN: ${displayValue(data.asns)}`
  ].join("\n");
}

export function formatLookupSummary(result) {
  if (!result?.ok) return result?.error?.message ?? "No lookup result available.";
  const data = result.intelligence?.data ?? {};
  const rdap = result.rdap?.ok ? result.rdap.data : null;
  return [
    `Address: ${displayValue(result.ip)}`,
    `Family: ${displayValue(result.family)}`,
    `Country: ${displayValue(data.country)}`,
    `Region: ${displayValue(data.region)}`,
    `City: ${displayValue(data.city)}`,
    `ISP: ${displayValue(data.isp)}`,
    `Organization: ${displayValue(data.organization)}`,
    `ASN: ${displayValue(data.asn)}`,
    `ASN organization: ${displayValue(data.asnOrganization)}`,
    `Network range: ${displayValue(rdap?.range)}`,
    "",
    "RDAP registration",
    formatRdapSummary(rdap)
  ].join("\n");
}

export function formatSubnetSummary(result) {
  if (!result?.ok) return result?.error?.message ?? "No subnet calculation available.";
  return [
    `Input: ${result.ip}/${result.prefix}`,
    `Network address: ${result.networkAddress}`,
    `Broadcast address: ${result.broadcastAddress}`,
    `First usable: ${result.firstUsable}`,
    `Last usable: ${result.lastUsable}`,
    `Total addresses: ${result.totalAddresses}`,
    `Usable addresses: ${result.usableAddresses}`,
    `Subnet mask: ${result.subnetMask}`,
    `Wildcard mask: ${result.wildcardMask}`,
    `CIDR: ${result.cidr}`,
    ...(result.notes ?? [])
  ].join("\n");
}

export function formatCidrSummary(result, breakdown = null) {
  if (!result?.ok) return result?.error?.message ?? "No CIDR calculation available.";
  const lines = [
    `Input: ${result.input}`,
    `Network: ${result.networkAddress}`,
    `Range: ${result.firstUsable} - ${result.lastUsable}`,
    `Broadcast: ${result.broadcastAddress}`,
    `Prefix: /${result.prefix}`,
    `Subnet mask: ${result.subnetMask}`,
    `Wildcard mask: ${result.wildcardMask}`,
    `Total addresses: ${result.totalAddresses}`,
    `Usable addresses: ${result.usableAddresses}`
  ];

  if (breakdown?.ok) {
    lines.push(
      "",
      `Subnet breakdown: /${breakdown.targetPrefix}, ${breakdown.totalSubnets} subnet(s)`,
      ...breakdown.rows.map(
        (row) => `${row.cidr} | ${row.firstUsable} - ${row.lastUsable} | usable ${row.usableAddresses}`
      )
    );
    if (breakdown.truncated) {
      lines.push(`Only the first ${breakdown.shown} subnets are shown.`);
    }
  }

  return lines.join("\n");
}

export function formatClassificationSummary(result) {
  if (!result?.valid) return result?.reason ?? "Invalid IP address.";
  return [
    `Address: ${result.address}`,
    `Family: ${result.family}`,
    `Canonical: ${result.canonical}`,
    `Classification: ${result.label}`,
    `Reason: ${result.reason}`,
    `Range: ${displayValue(result.range)}`,
    ...(result.embeddedAddress ? [`Embedded IPv4: ${result.embeddedAddress}`] : [])
  ].join("\n");
}

export function formatDnsSummary(result) {
  if (!result?.ok) return result?.error?.message ?? "No DNS result available.";
  return [
    `Query: ${displayValue(result.query?.name)} ${displayValue(result.query?.type)}`,
    `Provider: ${displayValue(result.provider?.name)}`,
    `Response: ${displayValue(result.rcode)}`,
    `Records: ${result.records.length}`,
    ...(result.records.length > 0
      ? result.records.map(
        (record) => `${record.type} ${record.data} (TTL ${formatTtl(record.ttl)})`
      )
      : ["No records returned."])
  ].join("\n");
}

export function formatReverseSummary(result) {
  if (!result?.ok) return result?.error?.message ?? "No reverse DNS result available.";
  return [
    `Address: ${displayValue(result.ip)}`,
    `PTR query: ${displayValue(result.reverseName)}`,
    `Provider: ${displayValue(result.provider?.name)}`,
    `Response: ${displayValue(result.rcode)}`,
    ...(result.records.length > 0
      ? result.records.map((record) => `${record.data} (TTL ${formatTtl(record.ttl)})`)
      : ["No PTR records returned."])
  ].join("\n");
}

export function formatEndpointSummary(result) {
  if (!result?.ok) return result?.error?.message ?? "No endpoint result available.";
  return [
    `Endpoint: ${result.url}`,
    `Method: ${result.method}`,
    `HTTP status: ${displayValue(result.httpStatus)} ${displayValue(result.statusText)}`,
    `Elapsed: ${result.elapsedMs} ms`,
    `Final URL: ${displayValue(result.finalUrl)}`,
    `Redirected: ${result.redirected ? "yes" : "no"}`,
    `Content type: ${displayValue(result.headers?.["content-type"])}`,
    `Note: ${result.note}`
  ].join("\n");
}

"use strict";

export const TOOL_TIMEOUT_MS = 10_000;
export const TOOL_MAX_RESPONSE_CHARS = 200_000;
export const TOOL_MAX_DNS_RECORDS = 200;
export const TOOL_MAX_BREAKDOWN_ROWS = 256;
export const TOOL_MAX_HEADER_CHARS = 4_096;
export const TOOL_MAX_HEADERS = 32;

export const TOOL_ERRORS = Object.freeze({
  INVALID_IP: "INVALID_IP",
  INVALID_MASK: "INVALID_MASK",
  INVALID_CIDR: "INVALID_CIDR",
  INVALID_PREFIX: "INVALID_PREFIX",
  INVALID_DOMAIN: "INVALID_DOMAIN",
  INVALID_TYPE: "INVALID_TYPE",
  INVALID_URL: "INVALID_URL",
  INVALID_METHOD: "INVALID_METHOD",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  NETWORK: "NETWORK",
  CORS_OR_NETWORK: "CORS_OR_NETWORK",
  TIMEOUT: "TIMEOUT",
  CANCELLED: "CANCELLED",
  HTTP_ERROR: "HTTP_ERROR",
  RATE_LIMIT: "RATE_LIMIT",
  INVALID_RESPONSE: "INVALID_RESPONSE",
  DNS_ERROR: "DNS_ERROR",
  DNS_NXDOMAIN: "DNS_NXDOMAIN",
  NO_RECORDS: "NO_RECORDS",
  LOOKUP_FAILED: "LOOKUP_FAILED",
  RDAP_NOT_FOUND: "RDAP_NOT_FOUND",
  UNSUPPORTED: "UNSUPPORTED",
  LIMIT: "LIMIT",
  UNKNOWN: "UNKNOWN"
});

export const DNS_TYPES = Object.freeze([
  "A",
  "AAAA",
  "MX",
  "TXT",
  "NS",
  "CNAME",
  "SOA",
  "PTR"
]);

export const DNS_TYPE_NUMBERS = Object.freeze({
  1: "A",
  2: "NS",
  5: "CNAME",
  6: "SOA",
  12: "PTR",
  15: "MX",
  16: "TXT",
  28: "AAAA"
});

export const DNS_RCODES = Object.freeze({
  0: "NOERROR",
  1: "FORMERR",
  2: "SERVFAIL",
  3: "NXDOMAIN",
  4: "NOTIMP",
  5: "REFUSED"
});

export const DNS_PROVIDER = Object.freeze({
  id: "cloudflare-doh",
  name: "Cloudflare DNS-over-HTTPS",
  homepage: "https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/"
});

export const DNS_DOH_URL = "https://cloudflare-dns.com/dns-query";

export const DNS_PROVIDERS = Object.freeze({
  cloudflare: Object.freeze({
    ...DNS_PROVIDER,
    key: "cloudflare",
    baseUrl: DNS_DOH_URL
  }),
  google: Object.freeze({
    id: "google-doh",
    key: "google",
    name: "Google Public DNS-over-HTTPS",
    homepage: "https://developers.google.com/speed/public-dns/docs/doh",
    baseUrl: "https://dns.google/resolve"
  })
});

export const DNS_PROVIDER_IDS = Object.freeze(Object.keys(DNS_PROVIDERS));
export const DEFAULT_DNS_PROVIDER_ID = "cloudflare";

export function getDnsProvider(value = DEFAULT_DNS_PROVIDER_ID) {
  if (value && typeof value === "object" && typeof value.baseUrl === "string") {
    return value;
  }
  return DNS_PROVIDERS[value] ?? DNS_PROVIDERS[DEFAULT_DNS_PROVIDER_ID];
}

export const RDAP_PROVIDER = Object.freeze({
  id: "rdap-org",
  name: "RDAP.org / regional internet registry",
  homepage: "https://rdap.org"
});

export const RDAP_URL = "https://rdap.org/ip";

export const ENDPOINT_METHODS = Object.freeze(["HEAD", "GET"]);

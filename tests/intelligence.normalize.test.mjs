import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createEmptyData,
  dataHasValues,
  normalizeAsn,
  normalizeCoordinate,
  normalizeCountryCode,
  normalizeData,
  normalizeIpquery,
  normalizeIpwhois,
  normalizePostalCode,
  normalizeProvider,
  normalizeRegionCode,
  normalizeText,
  normalizeTimezone
} from "../modules/intelligence/normalize.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) =>
  JSON.parse(readFileSync(join(root, "tests/fixtures", name), "utf8"));

const ipwhoisV4 = fixture("ipwhois-ipv4.json");
const ipwhoisV6 = fixture("ipwhois-ipv6.json");
const ipqueryV4 = fixture("ipquery-ipv4.json");
const ipqueryV6 = fixture("ipquery-ipv6.json");

test("normalizeIpwhois maps a real IPv4 response", () => {
  assert.deepEqual(normalizeIpwhois(ipwhoisV4, "1.1.1.1"), {
    country: "Australia",
    countryCode: "AU",
    region: "Queensland",
    regionCode: "QLD",
    city: "Brisbane",
    postalCode: "4001",
    latitude: -27.4679371,
    longitude: 153.0280882,
    timezone: "Australia/Brisbane",
    isp: "Cloudflare, Inc.",
    organization: "Apnic Research And Development",
    asn: "AS13335",
    asnOrganization: "Apnic Research And Development"
  });
});

test("normalizeIpwhois maps a real IPv6 response", () => {
  const data = normalizeIpwhois(ipwhoisV6, "2001:4860:4860::8888");
  assert.equal(data.country, "United States");
  assert.equal(data.countryCode, "US");
  assert.equal(data.city, "San Francisco");
  assert.equal(data.postalCode, "94119");
  assert.equal(data.timezone, "America/Los_Angeles");
  assert.equal(data.asn, "AS15169");
  assert.equal(data.isp, "Google LLC");
});

test("normalizeIpquery maps a real IPv4 response", () => {
  assert.deepEqual(normalizeIpquery(ipqueryV4, "1.1.1.1"), {
    country: "Australia",
    countryCode: "AU",
    region: "Queensland",
    regionCode: null,
    city: "Brisbane",
    postalCode: null,
    latitude: -27.474848400186662,
    longitude: 153.00996200912815,
    timezone: "Australia/Brisbane",
    isp: "Cloudflare, Inc.",
    organization: "Cloudflare, Inc.",
    asn: "AS13335",
    asnOrganization: "Cloudflare, Inc."
  });
});

test("normalizeIpquery maps a real IPv6 response", () => {
  const data = normalizeIpquery(ipqueryV6, "2001:4860:4860::8888");
  assert.equal(data.country, "United States");
  assert.equal(data.region, "California");
  assert.equal(data.city, "Mountain View");
  assert.equal(data.postalCode, null);
  assert.equal(data.asn, "AS15169");
});

test("missing provider fields become null instead of invented values", () => {
  assert.deepEqual(normalizeIpwhois({ ip: "203.0.113.7", success: true }, "203.0.113.7"), createEmptyData());
  assert.deepEqual(normalizeIpquery({ ip: "203.0.113.7" }, "203.0.113.7"), createEmptyData());
});

test("provider responses with a mismatched IP are rejected", () => {
  assert.throws(
    () => normalizeIpwhois(ipwhoisV4, "1.1.1.2"),
    (error) => error.code === "INVALID_RESPONSE"
  );
  assert.throws(
    () => normalizeIpquery(ipqueryV4, "1.1.1.2"),
    (error) => error.code === "INVALID_RESPONSE"
  );
});

test("provider-reported failures and wrong shapes are rejected", () => {
  assert.throws(
    () => normalizeIpwhois({ success: false, ip: "1.1.1.1", message: "bad" }, "1.1.1.1"),
    (error) => error.code === "INVALID_RESPONSE"
  );
  assert.throws(() => normalizeIpwhois(null, "1.1.1.1"), (error) => error.code === "INVALID_RESPONSE");
  assert.throws(() => normalizeIpquery([], "1.1.1.1"), (error) => error.code === "INVALID_RESPONSE");
});

test("text and code helpers sanitize and validate", () => {
  assert.equal(normalizeText("  Cloudflare\n Inc.  "), "Cloudflare Inc.");
  assert.equal(normalizeText("   "), null);
  assert.equal(normalizeText(5), null);
  assert.equal(normalizeText("abc", 2), "ab");

  assert.equal(normalizeCountryCode(" au "), "AU");
  assert.equal(normalizeCountryCode("AUS"), null);
  assert.equal(normalizeCountryCode("1A"), null);

  assert.equal(normalizeRegionCode(" qld "), "QLD");
  assert.equal(normalizeRegionCode("CA-1"), "CA-1");
  assert.equal(normalizeRegionCode("toolongcode"), null);

  assert.equal(normalizePostalCode(4001), "4001");
  assert.equal(normalizePostalCode("SW1A 1AA"), "SW1A 1AA");
  assert.equal(normalizePostalCode(""), null);
  assert.equal(normalizePostalCode(4.5), null);
  assert.equal(normalizePostalCode({}), null);
});

test("coordinate, timezone and ASN helpers reject unusable values", () => {
  assert.equal(normalizeCoordinate("37.7", -90, 90), 37.7);
  assert.equal(normalizeCoordinate(-122.4, -180, 180), -122.4);
  assert.equal(normalizeCoordinate(91, -90, 90), null);
  assert.equal(normalizeCoordinate("", -90, 90), null);
  assert.equal(normalizeCoordinate("north", -90, 90), null);

  assert.equal(normalizeTimezone("America/Los_Angeles"), "America/Los_Angeles");
  assert.equal(normalizeTimezone("UTC"), "UTC");
  assert.equal(normalizeTimezone("+10:00"), null);
  assert.equal(normalizeTimezone("not a zone"), null);

  assert.equal(normalizeAsn(13335), "AS13335");
  assert.equal(normalizeAsn("AS15169"), "AS15169");
  assert.equal(normalizeAsn("as 42"), "AS42");
  assert.equal(normalizeAsn(0), null);
  assert.equal(normalizeAsn(-1), null);
  assert.equal(normalizeAsn(1.5), null);
  assert.equal(normalizeAsn("nope"), null);
});

test("normalizeProvider keeps only safe attribution fields", () => {
  assert.deepEqual(
    normalizeProvider({ id: "ipwhois", name: "IPWhois", homepage: "https://ipwho.is", extra: 1 }),
    { id: "ipwhois", name: "IPWhois", homepage: "https://ipwho.is" }
  );
  assert.deepEqual(normalizeProvider({ id: "ipquery", name: "IPQuery" }), {
    id: "ipquery",
    name: "IPQuery",
    homepage: null
  });
  assert.equal(normalizeProvider({ id: "Bad ID", name: "Bad" }), null);
  assert.equal(normalizeProvider({ id: "x", name: "X", homepage: "http://x.test" }), null);
  assert.equal(normalizeProvider(null), null);
});

test("normalizeData accepts snake_case and reports whether anything is present", () => {
  const data = normalizeData({
    country: "Australia",
    country_code: "au",
    region_code: "qld",
    postal_code: "4001",
    asn: "AS13335",
    org: "Cloudflare"
  });

  assert.equal(data.countryCode, "AU");
  assert.equal(data.regionCode, "QLD");
  assert.equal(data.postalCode, "4001");
  assert.equal(data.asn, "AS13335");
  assert.equal(data.organization, "Cloudflare");

  assert.equal(dataHasValues(createEmptyData()), false);
  assert.equal(dataHasValues(data), true);
  assert.equal(dataHasValues(null), false);
});

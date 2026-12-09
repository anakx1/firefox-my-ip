import test from "node:test";
import assert from "node:assert/strict";

import {
  dnsQueryUrl,
  lookupDns,
  lookupReverseDns,
  normalizeDnsName,
  normalizeDnsResponse
} from "../modules/network-tools/dns.js";

function answer(name, type, ttl, data) {
  return { name, type, TTL: ttl, data };
}

test("DNS names are validated and normalized", () => {
  assert.equal(normalizeDnsName("Example.COM."), "example.com");
  assert.equal(normalizeDnsName("_dmarc.example.com"), "_dmarc.example.com");
  assert.equal(normalizeDnsName("a-b.example.com"), "a-b.example.com");
  assert.equal(normalizeDnsName("bad..example.com"), null);
  assert.equal(normalizeDnsName("-bad.example.com"), null);
  assert.equal(normalizeDnsName("bad-.example.com"), null);
  assert.equal(normalizeDnsName("bad name.example.com"), null);
  assert.equal(normalizeDnsName(""), null);
});

test("DNS query URLs use the DoH JSON endpoint and encode the query", () => {
  assert.equal(
    dnsQueryUrl({ name: "example.com", type: "a" }),
    "https://cloudflare-dns.com/dns-query?name=example.com&type=A"
  );
  assert.equal(dnsQueryUrl({ name: "example.com", type: "TXT" }).includes("type=TXT"), true);
  assert.equal(dnsQueryUrl({ name: "example.com", type: "A", baseUrl: "https://dns.example/q" }).includes("name=example.com"), true);
});

test("DNS response normalization retains real records and TTLs", () => {
  const result = normalizeDnsResponse({
    Status: 0,
    Answer: [
      answer("example.com.", 1, 300, "192.0.2.1"),
      answer("example.com.", 1, 60, "192.0.2.2")
    ]
  }, { name: "example.com", type: "A", elapsedMs: 12 });

  assert.equal(result.ok, true);
  assert.equal(result.rcode, "NOERROR");
  assert.equal(result.records.length, 2);
  assert.deepEqual(result.records[0], {
    name: "example.com.",
    type: "A",
    typeCode: 1,
    ttl: 300,
    data: "192.0.2.1"
  });
  assert.equal(result.noRecords, false);
  assert.equal(result.elapsedMs, 12);
  assert.equal(result.provider.name, "Cloudflare DNS-over-HTTPS");
});

test("DNS response normalization is explicit about empty, malformed and error responses", () => {
  const empty = normalizeDnsResponse({ Status: 0 }, { name: "empty.example", type: "A" });
  assert.equal(empty.ok, true);
  assert.equal(empty.noRecords, true);
  assert.deepEqual(empty.records, []);

  const nxdomain = normalizeDnsResponse({ Status: 3 }, { name: "missing.example", type: "A" });
  assert.equal(nxdomain.ok, false);
  assert.equal(nxdomain.error.code, "DNS_NXDOMAIN");
  assert.equal(nxdomain.rcode, "NXDOMAIN");

  const servfail = normalizeDnsResponse({ Status: 2 }, { name: "failure.example", type: "A" });
  assert.equal(servfail.ok, false);
  assert.equal(servfail.error.code, "DNS_ERROR");
  assert.equal(servfail.rcode, "SERVFAIL");

  assert.equal(normalizeDnsResponse(null).ok, false);
  assert.equal(normalizeDnsResponse({ Status: 0, Answer: "wrong" }).ok, false);
  assert.equal(normalizeDnsResponse({ Status: 99 }).ok, false);

  const malformedAnswers = normalizeDnsResponse({
    Status: 0,
    Answer: [
      { name: "example.com.", type: 1, TTL: -1, data: "192.0.2.1" },
      { name: "example.com.", type: 1, TTL: 20, data: "" },
      { name: "example.com.", type: 999, TTL: 20, data: "raw" }
    ]
  }, { name: "example.com", type: "A" });
  assert.equal(malformedAnswers.ok, true);
  assert.equal(malformedAnswers.records.length, 1);
  assert.equal(malformedAnswers.records[0].type, "TYPE999");
});

test("lookupDns sends the DoH request and returns records", async () => {
  let seen;
  const fetchJson = async (options) => {
    seen = options;
    return {
      ok: true,
      status: "ok",
      httpStatus: 200,
      elapsedMs: 8,
      data: {
        Status: 0,
        Answer: [answer("example.com.", 28, 120, "2001:db8::1")]
      }
    };
  };

  const result = await lookupDns({ name: "example.com", type: "AAAA", fetchJson });
  assert.equal(result.ok, true);
  assert.equal(result.records[0].type, "AAAA");
  assert.match(seen.url, /name=example\.com/);
  assert.match(seen.url, /type=AAAA/);
  assert.equal(seen.headers.accept, "application/dns-json");
});

test("lookupDns and reverse DNS surface service failures without records", async () => {
  const failure = await lookupDns({
    name: "example.com",
    type: "A",
    fetchJson: async () => ({
      ok: false,
      httpStatus: 429,
      error: { code: "RATE_LIMIT", message: "slow down" }
    })
  });
  assert.equal(failure.ok, false);
  assert.equal(failure.error.code, "RATE_LIMIT");
  assert.equal(failure.httpStatus, 429);

  const invalid = await lookupDns({ name: "bad name", type: "A" });
  assert.equal(invalid.error.code, "INVALID_DOMAIN");

  const invalidType = await lookupDns({ name: "example.com", type: "ANY" });
  assert.equal(invalidType.error.code, "INVALID_TYPE");

  let reverseQuery;
  const reverse = await lookupReverseDns({
    ip: "8.8.8.8",
    fetchJson: async (options) => {
      reverseQuery = options.url;
      return {
        ok: true,
        status: "ok",
        httpStatus: 200,
        elapsedMs: 4,
        data: {
          Status: 0,
          Answer: [answer("8.8.8.8.in-addr.arpa.", 12, 60, "dns.google.")]
        }
      };
    }
  });
  assert.equal(reverse.ok, true);
  assert.equal(reverse.ip, "8.8.8.8");
  assert.equal(reverse.reverseName, "8.8.8.8.in-addr.arpa");
  assert.match(reverseQuery, /name=8\.8\.8\.8\.in-addr\.arpa/);
  assert.equal(reverse.records[0].type, "PTR");

  const invalidReverse = await lookupReverseDns({ ip: "not-an-ip" });
  assert.equal(invalidReverse.error.code, "INVALID_IP");
});

test("lookupDns uses the selected DoH provider and reports its attribution", async () => {
  let seen;
  const result = await lookupDns({
    name: "example.com",
    type: "A",
    providerId: "google",
    fetchJson: async (options) => {
      seen = options;
      return {
        ok: true,
        httpStatus: 200,
        elapsedMs: 5,
        data: { Status: 0, Answer: [answer("example.com.", 1, 60, "192.0.2.5")] }
      };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.provider.id, "google-doh");
  assert.equal(result.provider.name, "Google Public DNS-over-HTTPS");
  assert.match(seen.url, /^https:\/\/dns\.google\/resolve\?/);
  assert.equal(seen.headers.accept, "application/dns-json");
});

test("an explicit DoH URL still works for tests and alternate endpoints", async () => {
  let seen;
  const result = await lookupDns({
    name: "example.com",
    type: "TXT",
    baseUrl: "https://dns.example.test/query",
    fetchJson: async (options) => {
      seen = options;
      return {
        ok: true,
        httpStatus: 200,
        elapsedMs: 1,
        data: { Status: 0, Answer: [answer("example.com.", 16, 30, "hello")] }
      };
    }
  });

  assert.equal(result.ok, true);
  assert.match(seen.url, /^https:\/\/dns\.example\.test\/query\?/);
});

test("unknown DNS provider names fall back to the documented default", async () => {
  let seen;
  const result = await lookupDns({
    name: "example.com",
    type: "A",
    providerId: "unknown",
    fetchJson: async (options) => {
      seen = options;
      return { ok: true, httpStatus: 200, data: { Status: 0, Answer: [] } };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.provider.id, "cloudflare-doh");
  assert.match(seen.url, /^https:\/\/cloudflare-dns\.com\/dns-query\?/);
});

import test from "node:test";
import assert from "node:assert/strict";

import { createEmptyData } from "../modules/intelligence/normalize.js";
import {
  formatCoordinates,
  formatDelay,
  formatField,
  getIntelligence,
  hasIntelligenceData,
  intelligenceNoticeFor,
  intelligenceStatusLabel,
  isRenderableIntelligence,
  isRenderableResult,
  noticeFor,
  providerLabel,
  relativeTime,
  statusLabel,
  statusState
} from "../popup/format.js";

const NOW = 1_700_000_000_000;

function result(overrides = {}) {
  return {
    ipv4: "203.0.113.7",
    ipv6: "2001:db8::1",
    status: "ok",
    errors: { ipv4: null, ipv6: null },
    completedAt: NOW,
    expiresAt: NOW + 60_000,
    stale: false,
    lastSuccessAt: NOW,
    ...overrides
  };
}

test("isRenderableResult accepts well-formed results", () => {
  assert.equal(isRenderableResult(result()), true);
  assert.equal(isRenderableResult(result({ ipv6: null, status: "partial" })), true);
});

test("isRenderableResult rejects malformed results", () => {
  const invalid = [
    null,
    [],
    "result",
    result({ status: "weird" }),
    result({ ipv4: 7 }),
    result({ completedAt: "now" }),
    result({ completedAt: Number.NaN }),
    result({ stale: "no" }),
    result({ errors: null }),
    { ...result(), errors: undefined }
  ];

  for (const value of invalid) assert.equal(isRenderableResult(value), false, JSON.stringify(value));
});

test("relativeTime formats ages and hides invalid timestamps", () => {
  assert.equal(relativeTime(NOW, NOW), "updated just now");
  assert.equal(relativeTime(NOW - 4_999, NOW), "updated just now");
  assert.equal(relativeTime(NOW - 5_000, NOW), "updated 5s ago");
  assert.equal(relativeTime(NOW - 59_000, NOW), "updated 59s ago");
  assert.equal(relativeTime(NOW - 60_000, NOW), "updated 1 min ago");
  assert.equal(relativeTime(NOW - 3_600_000, NOW), "updated 1 h ago");
  assert.equal(relativeTime(NOW - 172_800_000, NOW), "updated 2 d ago");
  assert.equal(relativeTime(NOW + 10_000, NOW), "updated just now");
  assert.equal(relativeTime(Number.NaN, NOW), "");
  assert.equal(relativeTime(undefined, NOW), "");
});

test("statusLabel describes every state", () => {
  assert.equal(statusLabel(null), "checking…");
  assert.equal(statusLabel(result()), "IPv4 + IPv6");
  assert.equal(statusLabel(result({ ipv6: null })), "IPv4");
  assert.equal(statusLabel(result({ ipv4: null })), "IPv6");
  assert.equal(statusLabel(result({ ipv6: null, status: "partial" })), "IPv4 only");
  assert.equal(statusLabel(result({ ipv4: null, status: "partial" })), "IPv6 only");
  assert.equal(statusLabel(result({ ipv4: null, ipv6: null, status: "error" })), "offline");
  assert.equal(statusLabel(result({ stale: true, status: "error" })), "last known");
});

test("statusState maps results to CSS states", () => {
  assert.equal(statusState(null), "loading");
  assert.equal(statusState(result()), "ok");
  assert.equal(statusState(result({ status: "partial" })), "warning");
  assert.equal(statusState(result({ status: "error" })), "error");
  assert.equal(statusState(result({ stale: true, status: "error" })), "stale");
});

test("noticeFor stays silent for healthy results", () => {
  assert.equal(noticeFor(null), null);
  assert.equal(noticeFor(result()), null);
});

test("noticeFor explains a partial failure", () => {
  const notice = noticeFor(
    result({
      ipv6: null,
      status: "partial",
      errors: { ipv4: null, ipv6: { code: "TIMEOUT", message: "The IP service took too long." } }
    })
  );

  assert.equal(notice.kind, "warning");
  assert.match(notice.text, /IPv6 lookup failed/);
  assert.match(notice.text, /took too long/);
});

test("noticeFor explains a total failure", () => {
  const notice = noticeFor(
    result({
      ipv4: null,
      ipv6: null,
      status: "error",
      errors: {
        ipv4: { code: "NETWORK", message: "Could not reach the IP service." },
        ipv6: { code: "NETWORK", message: "Could not reach the IP service." }
      }
    })
  );

  assert.equal(notice.kind, "error");
  assert.equal(notice.text, "Could not reach the IP service.");
});

test("noticeFor marks stale values as last known", () => {
  const notice = noticeFor(
    result({
      status: "error",
      stale: true,
      completedAt: NOW - 120_000,
      attemptedAt: NOW,
      errors: { ipv4: { code: "NETWORK", message: "Could not reach the IP service." }, ipv6: null }
    }),
    NOW
  );

  assert.equal(notice.kind, "stale");
  assert.match(notice.text, /Showing last known result/);
  assert.match(notice.text, /2 min ago/);
  assert.match(notice.text, /Could not reach the IP service/);
});

test("noticeFor has a fallback reason for stale results without details", () => {
  const notice = noticeFor(
    result({ status: "error", stale: true, errors: { ipv4: null, ipv6: null } }),
    NOW
  );

  assert.equal(notice.kind, "stale");
  assert.match(notice.text, /the refresh failed/);
});

function intelligence(overrides = {}) {
  return {
    status: "ok",
    ip: "203.0.113.7",
    family: "ipv4",
    cached: false,
    stale: false,
    fetchedAt: NOW,
    provider: { id: "ipwhois", name: "IPWhois", homepage: "https://ipwho.is" },
    data: { ...createEmptyData(), country: "Australia", city: "Brisbane", isp: "Cloudflare" },
    errors: [],
    retryAfterMs: null,
    ...overrides
  };
}

test("isRenderableIntelligence accepts valid results and rejects malformed ones", () => {
  assert.equal(isRenderableIntelligence(intelligence()), true);
  assert.equal(isRenderableIntelligence(intelligence({ provider: null })), true);
  assert.equal(isRenderableIntelligence(intelligence({ status: "unavailable", ip: null, family: null })), true);

  const invalid = [
    null,
    "intel",
    intelligence({ status: "weird" }),
    intelligence({ cached: "no" }),
    intelligence({ stale: 1 }),
    intelligence({ fetchedAt: "now" }),
    intelligence({ provider: { id: "", name: "X" } }),
    intelligence({ provider: { id: "x" } }),
    intelligence({ data: null }),
    intelligence({ errors: null }),
    intelligence({ retryAfterMs: -1 })
  ];

  for (const value of invalid) {
    assert.equal(isRenderableIntelligence(value), false, JSON.stringify(value));
  }
});

test("isRenderableResult accepts additive intelligence and rejects invalid intelligence", () => {
  assert.equal(isRenderableResult(result({ intelligence: intelligence() })), true);
  assert.equal(isRenderableResult(result({ intelligence: intelligence({ status: "bad" }) })), false);
});

test("getIntelligence returns a safe empty shape for missing data", () => {
  const empty = getIntelligence(null);
  assert.equal(empty.status, "unavailable");
  assert.equal(empty.cached, false);
  assert.equal(empty.data.country, null);
  assert.equal(getIntelligence({}).status, "unavailable");
  assert.equal(getIntelligence({ intelligence: intelligence() }).data.city, "Brisbane");
});

test("field, coordinate and delay formatters are explicit about missing values", () => {
  assert.equal(formatField(null), "Not available");
  assert.equal(formatField("  "), "Not available");
  assert.equal(formatField("Brisbane"), "Brisbane");
  assert.equal(formatField(0), "0");
  assert.equal(formatField(Number.NaN), "Not available");

  assert.equal(formatCoordinates({ latitude: -27.4679371, longitude: 153.0280882 }), "-27.46794, 153.02809");
  assert.equal(formatCoordinates({ latitude: null, longitude: 153 }), "Not available");

  assert.equal(formatDelay(0), "");
  assert.equal(formatDelay(1_500), "in 2s");
  assert.equal(formatDelay(60_000), "in 1 min");
  assert.equal(formatDelay(3_600_000), "in 1 h");
  assert.equal(formatDelay(90_000_000), "in 2 d");
});

test("intelligence labels describe source, cache and data presence", () => {
  assert.equal(providerLabel(intelligence()), "IPWhois");
  assert.equal(providerLabel(intelligence({ provider: null })), "Not available");

  assert.equal(intelligenceStatusLabel(null), "Not available");
  assert.equal(intelligenceStatusLabel(intelligence({ status: "unavailable" })), "Not available");
  assert.equal(intelligenceStatusLabel(intelligence({ status: "error" })), "unavailable");
  assert.equal(intelligenceStatusLabel(intelligence({ status: "error", stale: true })), "last known");
  assert.equal(intelligenceStatusLabel(intelligence({ cached: true })), "cached");
  assert.equal(intelligenceStatusLabel(intelligence()), "fresh");

  assert.equal(hasIntelligenceData(createEmptyData()), false);
  assert.equal(hasIntelligenceData(intelligence().data), true);
});

test("intelligenceNoticeFor stays silent for healthy intelligence", () => {
  assert.equal(intelligenceNoticeFor(result()), null);
  assert.equal(intelligenceNoticeFor(result({ intelligence: intelligence({ status: "unavailable" }) })), null);
  assert.equal(intelligenceNoticeFor(null), null);
});

test("intelligenceNoticeFor explains a fallback provider", () => {
  const notice = intelligenceNoticeFor(
    result({
      intelligence: intelligence({
        provider: { id: "ipquery", name: "IPQuery", homepage: "https://ipquery.io" },
        errors: [
          { provider: "ipwhois", code: "TIMEOUT", message: "The IP service took too long." }
        ]
      })
    })
  );

  assert.equal(notice.kind, "warning");
  assert.match(notice.text, /fallback/);
  assert.match(notice.text, /ipwhois/);
  assert.match(notice.text, /IPQuery/);
});

test("intelligenceNoticeFor explains total failure with retry timing", () => {
  const notice = intelligenceNoticeFor(
    result({
      intelligence: intelligence({
        status: "error",
        provider: null,
        data: createEmptyData(),
        errors: [
          { provider: "ipwhois", code: "RATE_LIMIT", message: "Rate limited." },
          { provider: "ipquery", code: "NETWORK", message: "Offline." }
        ],
        retryAfterMs: 5 * 60_000
      })
    })
  );

  assert.equal(notice.kind, "error");
  assert.match(notice.text, /Rate limited/);
  assert.match(notice.text, /2 providers failed/);
  assert.match(notice.text, /Try again in 5 min/);
});

test("intelligenceNoticeFor explains stale intelligence", () => {
  const notice = intelligenceNoticeFor(
    result({
      intelligence: intelligence({
        status: "error",
        cached: true,
        stale: true,
        fetchedAt: NOW - 3_600_000,
        errors: [{ provider: "ipwhois", code: "TIMEOUT", message: "Timed out." }]
      })
    }),
    NOW
  );

  assert.equal(notice.kind, "stale");
  assert.match(notice.text, /last successful lookup/);
  assert.match(notice.text, /1 h ago/);
  assert.match(notice.text, /Timed out/);
});

test("intelligenceNoticeFor warns when a provider returned no details", () => {
  const notice = intelligenceNoticeFor(
    result({ intelligence: intelligence({ data: createEmptyData() }) })
  );

  assert.equal(notice.kind, "warning");
  assert.match(notice.text, /no location or network details/);
});

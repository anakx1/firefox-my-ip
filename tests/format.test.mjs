import test from "node:test";
import assert from "node:assert/strict";

import {
  isRenderableResult,
  noticeFor,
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

import test from "node:test";
import assert from "node:assert/strict";

import { buildPrivacyReport, privacyReportFilename } from "../modules/privacy/report.js";

const startedAt = Date.parse("2026-12-07T12:00:00.000Z");
const completedAt = Date.parse("2026-12-07T12:00:12.000Z");

function makeResult() {
  return {
    status: "degraded",
    startedAt,
    completedAt,
    connectivity: {
      internet: { status: "online", successful: 4, responded: 4, total: 4 },
      ipv4: { state: "available" },
      ipv6: { state: "available" }
    },
    primary: {
      ipv4: "8.8.8.8",
      ipv6: "2001:4860:4860::8888",
      ip: "8.8.8.8",
      intelligence: {
        provider: "ipwho.is",
        data: {
          asn: "AS15169",
          asnOrganization: "Google LLC",
          isp: "Google LLC"
        }
      }
    },
    baseline: { ipv4: "1.1.1.1", ipv6: null, savedAt: Date.parse("2026-12-06T00:00:00Z") },
    webrtc: {
      testStatus: "complete",
      candidates: [
        { type: "srflx", address: "8.8.8.8", family: "ipv4", isPublic: true },
        { type: "host", address: "192.168.1.4", family: "ipv4", isPublic: false }
      ],
      publicCandidates: [{ type: "srflx", address: "8.8.8.8", family: "ipv4", isPublic: true }],
      privateCandidates: [{ type: "host", address: "192.168.1.4", family: "ipv4", isPublic: false }],
      mdnsCandidates: [],
      byType: { srflx: 1, host: 1 },
      error: null,
      errors: []
    },
    exposure: {
      webrtc: { status: "warning", summary: "A public WebRTC address is exposed." },
      ipv4: { status: "warning", summary: "The primary IPv4 address is exposed." },
      ipv6: { status: "passed", summary: "No public IPv6 candidate was observed." }
    },
    dns: {
      status: "passed",
      summary: "The service reported no DNS leak. This covers only the browser's resolver path.",
      conclusion: "No leak detected.",
      sourceIp: "198.51.100.7",
      resolvers: [
        { ip: "8.8.8.8", country: "US", countryName: "United States", org: "Google LLC" }
      ],
      probes: [],
      error: null
    },
    indicators: {
      status: "warning",
      summary: "Provider data indicates a likely VPN exit.",
      signals: ["VPN"],
      providers: ["IPQuery"],
      baseline: {
        status: "changed",
        changed: true,
        current: { ipv4: "8.8.8.8", ipv6: null },
        baseline: { ipv4: "1.1.1.1", ipv6: null, savedAt: 1 }
      }
    },
    reputation: {
      status: "warning",
      summary: "IPQuery: provider risk score 20",
      indicators: ["IPQuery: provider risk score 20"],
      providers: ["IPQuery"]
    },
    reputationLookup: {
      providers: {
        ipquery: {
          provider: "ipquery",
          status: "ok",
          error: null,
          data: {
            provider: "IPQuery",
            providerUrl: "https://ipquery.io",
            isVpn: true,
            isProxy: false,
            isTor: false,
            isDatacenter: false,
            riskScore: 20,
            vpnService: "Example VPN"
          }
        }
      }
    },
    errors: [
      {
        scope: "reputation:ipquery",
        code: "HTTP_ERROR",
        message: "The provider returned HTTP 500."
      }
    ]
  };
}

test("the privacy report includes all checks, provider attribution and limitations", () => {
  const report = buildPrivacyReport(makeResult(), {
    generatedAt: Date.parse("2026-12-07T12:01:00.000Z"),
    version: "1.4.0"
  });

  assert.match(report, /My IP — Privacy Dashboard Report/);
  assert.match(report, /Generated: 2026-12-07T12:01:00\.000Z/);
  assert.match(report, /Extension version: 1\.4\.0/);
  assert.match(report, /No security score is calculated/);
  assert.match(report, /NETWORK CHECK/);
  assert.match(report, /PRIMARY ADDRESS/);
  assert.match(report, /WEBRTC EXPOSURE/);
  assert.match(report, /DNS LEAK TEST \(LIMITED\)/);
  assert.match(report, /Observed resolvers:/);
  assert.match(report, /8\.8\.8\.8 — Google LLC \(United States\)/);
  assert.match(report, /IP EXPOSURE/);
  assert.match(report, /VPN \/ PROXY INDICATORS/);
  assert.match(report, /IP REPUTATION \(OPTIONAL\)/);
  assert.match(report, /Provider: IPQuery — ok/);
  assert.match(report, /Provider risk score: 20/);
  assert.match(report, /ERRORS/);
  assert.match(report, /reputation:ipquery: HTTP_ERROR/);
  assert.match(report, /not a complete system-wide DNS leak test/);
  assert.match(report, /No API key is included in this report/);
  assert.match(report, /stun\.cloudflare\.com:3478/);
  assert.match(report, /bash\.ws/);
});

test("the report never includes a supplied API key", () => {
  const result = makeResult();
  result.ipapiKey = "super-secret-key";
  const report = buildPrivacyReport(result, { version: "1.4.0" });
  assert.doesNotMatch(report, /super-secret-key/);
});

test("an empty report is explicit and filenames use the completed timestamp", () => {
  const empty = buildPrivacyReport(null, { version: "1.4.0" });
  assert.match(empty, /No privacy check has been run/);
  assert.equal(privacyReportFilename(makeResult()), "my-ip-privacy-20261207-120012Z.txt");
});

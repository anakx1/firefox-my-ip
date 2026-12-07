import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyAddress,
  classifyHost,
  isPrivateAddress,
  isPublicAddress
} from "../modules/privacy/ip-scope.js";
import {
  candidateAddressForDisplay,
  parseIceCandidate,
  summarizeCandidates
} from "../modules/privacy/candidates.js";
import {
  clearBaseline,
  normalizeBaseline,
  readBaseline,
  saveBaseline
} from "../modules/privacy/baseline.js";
import {
  analyzeIndicators,
  analyzeReputation,
  compareBaseline
} from "../modules/privacy/indicators.js";
import { analyzeExposure } from "../modules/privacy/exposure.js";
import {
  formatCandidateTypeCounts,
  privacyOverallLabel,
  privacyStatusLabel,
  privacyStatusState
} from "../modules/privacy/format.js";
import { PRIVACY_BASELINE_KEY, PRIVACY_STATUS } from "../modules/privacy/constants.js";
import { fakeStorageArea } from "./helpers/privacy-fakes.mjs";

function privacyReputation(data) {
  return {
    providers: {
      ipquery: {
        provider: "ipquery",
        status: "ok",
        data: { provider: "IPQuery", ...data },
        error: null
      }
    }
  };
}

test("address scope classification handles public, private and special IPv4 ranges", () => {
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(classifyAddress("192.168.1.4").scope, "private");
  assert.equal(classifyAddress("100.64.0.1").scope, "private");
  assert.equal(classifyAddress("127.0.0.1").scope, "local");
  assert.equal(classifyAddress("169.254.1.1").scope, "local");
  assert.equal(classifyAddress("203.0.113.5").scope, "reserved");
  assert.equal(isPrivateAddress("10.0.0.1"), true);
});

test("address scope classification handles public, private and mapped IPv6", () => {
  assert.equal(isPublicAddress("2001:4860:4860::8888"), true);
  assert.equal(classifyAddress("fd00::1").scope, "private");
  assert.equal(classifyAddress("fe80::1").scope, "local");
  assert.equal(classifyAddress("::1").scope, "local");
  assert.equal(classifyAddress("::ffff:192.168.1.4").family, "ipv6");
  assert.equal(classifyAddress("::ffff:192.168.1.4").scope, "private");
  assert.equal(classifyHost("abcd-1234.local").scope, "mdns");
});

test("ICE candidates parse from strings and browser objects, then deduplicate", () => {
  const srflx = parseIceCandidate(
    "candidate:842163049 1 udp 1677729535 8.8.8.8 55000 typ srflx raddr 192.168.1.10 rport 55000"
  );
  const host = parseIceCandidate({
    address: "192.168.1.10",
    port: 55000,
    type: "host",
    protocol: "udp"
  });
  const mdns = parseIceCandidate({ address: "abcd-1234.local", type: "host" });

  assert.equal(srflx.address, "8.8.8.8");
  assert.equal(srflx.type, "srflx");
  assert.equal(srflx.isPublic, true);
  assert.equal(srflx.relatedAddress, "192.168.1.10");
  assert.equal(host.scope, "private");
  assert.equal(mdns.scope, "mdns");

  const summary = summarizeCandidates([srflx, srflx, host, mdns]);
  assert.equal(summary.candidates.length, 3);
  assert.equal(summary.publicCandidates.length, 1);
  assert.equal(summary.privateCandidates.length, 1);
  assert.equal(summary.mdnsCandidates.length, 1);
  assert.deepEqual(summary.byType, { srflx: 1, host: 2 });
  assert.doesNotMatch(candidateAddressForDisplay(host), /192\.168\.1\.10/);
  assert.match(candidateAddressForDisplay(host), /private IPv4/);
});

test("a saved baseline is explicit, validated, and removable", async () => {
  const area = fakeStorageArea();
  const now = () => 1_700_000_000_000;

  const saved = await saveBaseline({ area, ipv4: "8.8.8.8", ipv6: null, now });
  assert.equal(saved.ipv4, "8.8.8.8");
  assert.equal(area.snapshot()[PRIVACY_BASELINE_KEY].schemaVersion, 1);
  assert.equal((await readBaseline({ area, now })).ipv4, "8.8.8.8");

  const invalid = await saveBaseline({ area, ipv4: "999.1.1.1", ipv6: "not-an-ip", now });
  assert.equal(invalid, null);

  assert.equal(normalizeBaseline({ schemaVersion: 1, ipv4: "8.8.8.8", savedAt: 99_999 }, 10), null);
  assert.equal(await clearBaseline({ area }), true);
  assert.equal(await readBaseline({ area, now }), null);
});

test("baseline comparison distinguishes missing, unchanged and changed addresses", () => {
  const primary = { ipv4: "8.8.8.8", ipv6: "2001:4860:4860::8888" };
  const base = {
    ipv4: "8.8.8.8",
    ipv6: "2001:4860:4860:0:0:0:0:8888",
    savedAt: 1
  };

  assert.equal(compareBaseline(primary, null).status, "not_saved");
  assert.equal(compareBaseline(primary, base).status, "unchanged");
  assert.equal(compareBaseline({ ipv4: "1.1.1.1", ipv6: null }, base).status, "changed");
  assert.equal(compareBaseline({ ipv4: null, ipv6: null }, base).status, "inconclusive");
});

test("VPN/proxy indicators use provider flags and saved-baseline changes cautiously", () => {
  const primary = { ip: "8.8.8.8", ipv4: "8.8.8.8", ipv6: null };
  const vpn = analyzeIndicators({
    primary,
    reputation: privacyReputation({ isVpn: true, vpnService: "Example VPN" })
  });
  assert.equal(vpn.status, PRIVACY_STATUS.WARNING);
  assert.match(vpn.summary, /likely VPN/);

  const datacenter = analyzeIndicators({
    primary,
    reputation: privacyReputation({ isDatacenter: true })
  });
  assert.equal(datacenter.status, PRIVACY_STATUS.WARNING);
  assert.match(datacenter.summary, /not proof/);

  const changed = analyzeIndicators({
    primary,
    baseline: { ipv4: "1.1.1.1", ipv6: null, savedAt: 1 },
    reputation: privacyReputation({})
  });
  assert.equal(changed.status, PRIVACY_STATUS.WARNING);
  assert.match(changed.summary, /differs from the saved baseline/);

  const clean = analyzeIndicators({
    primary,
    reputation: privacyReputation({})
  });
  assert.equal(clean.status, PRIVACY_STATUS.PASSED);
  assert.match(clean.summary, /Coverage is not guaranteed/);

  const noData = analyzeIndicators({ primary, reputation: null });
  assert.equal(noData.status, PRIVACY_STATUS.INCONCLUSIVE);
});

test("reputation uses provider scores without inventing an aggregate score", () => {
  const primary = { ip: "8.8.8.8", ipv4: "8.8.8.8", ipv6: null };

  const clean = analyzeReputation({
    primary,
    reputation: privacyReputation({ riskScore: 0, isAbuser: false })
  });
  assert.equal(clean.status, PRIVACY_STATUS.PASSED);

  const warning = analyzeReputation({
    primary,
    reputation: privacyReputation({ riskScore: 42, isAbuser: false })
  });
  assert.equal(warning.status, PRIVACY_STATUS.WARNING);
  assert.match(warning.summary, /risk score 42/);

  const missingKey = analyzeReputation({
    primary,
    reputation: {
      providers: {
        ipquery: {
          provider: "ipquery",
          status: "ok",
          data: { provider: "IPQuery", riskScore: 0 },
          error: null
        },
        ipapi: {
          provider: "ipapi",
          status: "not_tested",
          data: null,
          error: { code: "API_KEY_REQUIRED", message: "key required" }
        }
      }
    }
  });
  assert.equal(missingKey.status, PRIVACY_STATUS.INCONCLUSIVE);
  assert.match(missingKey.summary, /API key/);

  assert.equal(
    analyzeReputation({ primary, reputation: null, enabled: false }).status,
    PRIVACY_STATUS.NOT_TESTED
  );
});

test("exposure compares public candidates with the primary lookup by family", () => {
  const primary = { ipv4: "8.8.8.8", ipv6: "2001:4860:4860::8888" };
  const none = analyzeExposure({
    primary,
    webrtc: { testStatus: "complete", publicCandidates: [] }
  });
  assert.equal(none.webrtc.status, PRIVACY_STATUS.PASSED);
  assert.equal(none.ipv4.status, PRIVACY_STATUS.PASSED);
  assert.equal(none.ipv6.status, PRIVACY_STATUS.PASSED);

  const matching = analyzeExposure({
    primary,
    webrtc: {
      testStatus: "complete",
      publicCandidates: [{ address: "8.8.8.8", family: "ipv4", type: "srflx" }]
    }
  });
  assert.equal(matching.webrtc.status, PRIVACY_STATUS.WARNING);
  assert.equal(matching.ipv4.status, PRIVACY_STATUS.WARNING);
  assert.equal(matching.ipv6.status, PRIVACY_STATUS.PASSED);

  const mismatch = analyzeExposure({
    primary,
    webrtc: {
      testStatus: "complete",
      publicCandidates: [{ address: "1.1.1.1", family: "ipv4", type: "srflx" }]
    }
  });
  assert.equal(mismatch.webrtc.status, PRIVACY_STATUS.FAILED);
  assert.equal(mismatch.ipv4.status, PRIVACY_STATUS.FAILED);
});

test("unexpected IPv6 exposure and unsupported WebRTC are reported as incomplete", () => {
  const unexpectedV6 = analyzeExposure({
    primary: { ipv4: "8.8.8.8", ipv6: null },
    webrtc: {
      testStatus: "complete",
      publicCandidates: [{ address: "2001:4860:4860::8888", family: "ipv6", type: "srflx" }]
    }
  });
  assert.equal(unexpectedV6.webrtc.status, PRIVACY_STATUS.FAILED);
  assert.equal(unexpectedV6.ipv6.status, PRIVACY_STATUS.FAILED);

  const unsupported = analyzeExposure({
    primary: { ipv4: "8.8.8.8", ipv6: null },
    webrtc: { testStatus: "unsupported", publicCandidates: [] }
  });
  assert.equal(unsupported.webrtc.status, PRIVACY_STATUS.NOT_TESTED);
  assert.equal(unsupported.ipv4.status, PRIVACY_STATUS.INCONCLUSIVE);
  assert.equal(unsupported.ipv6.status, PRIVACY_STATUS.WARNING);
});

test("status labels expose the required five dashboard values without an aggregate score", () => {
  assert.equal(privacyStatusLabel("passed"), "Passed");
  assert.equal(privacyStatusLabel("warning"), "Warning");
  assert.equal(privacyStatusLabel("failed"), "Failed");
  assert.equal(privacyStatusLabel("not_tested"), "Not tested");
  assert.equal(privacyStatusLabel("inconclusive"), "Inconclusive");
  assert.equal(privacyStatusState("not_tested"), "not-tested");
  assert.equal(privacyOverallLabel("degraded"), "Warnings or incomplete");
  assert.match(formatCandidateTypeCounts({ srflx: 2, host: 1 }), /Server reflexive: 2/);
  assert.doesNotMatch(privacyOverallLabel("ok"), /score/i);
});

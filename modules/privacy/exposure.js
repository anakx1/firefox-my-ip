"use strict";

import { isSameIp } from "../ip/validation.js";
import { PRIVACY_STATUS } from "./constants.js";
import { WEBRTC_TEST_STATUS } from "./webrtc.js";

function publicByFamily(webrtc, family) {
  return (webrtc?.publicCandidates ?? []).filter((candidate) => candidate.family === family);
}

function primaryForFamily(primary, family) {
  return family === "ipv4" ? primary?.ipv4 ?? null : primary?.ipv6 ?? null;
}

function check(status, summary, extra = {}) {
  return { status, summary, ...extra };
}

function familyCheck({ family, primary, webrtc, enabled }) {
  if (!enabled) {
    return check(PRIVACY_STATUS.NOT_TESTED, "Not tested.");
  }

  const primaryAddress = primaryForFamily(primary, family);
  const candidates = publicByFamily(webrtc, family);
  const label = family === "ipv4" ? "IPv4" : "IPv6";

  if (!webrtc || webrtc.testStatus === WEBRTC_TEST_STATUS.SKIPPED) {
    return check(
      PRIVACY_STATUS.NOT_TESTED,
      `${label} exposure was not tested${webrtc?.reason ? ` (${webrtc.reason})` : ""}.`,
      { primary: primaryAddress, publicCandidates: [] }
    );
  }

  if (!webrtc || webrtc.testStatus === WEBRTC_TEST_STATUS.UNSUPPORTED) {
    if (!primaryAddress) {
      return check(
        PRIVACY_STATUS.WARNING,
        `${label} is unavailable from the primary lookup; exposure could not be tested.`,
        { primary: null, publicCandidates: [] }
      );
    }
    return check(
      PRIVACY_STATUS.INCONCLUSIVE,
      `${label} is available, but WebRTC candidate gathering is unavailable.`,
      { primary: primaryAddress, publicCandidates: [] }
    );
  }

  if (webrtc.testStatus === WEBRTC_TEST_STATUS.CANCELLED) {
    return check(PRIVACY_STATUS.CANCELLED, "The WebRTC test was cancelled.", {
      primary: primaryAddress,
      publicCandidates: []
    });
  }

  if (candidates.length === 0) {
    if (!primaryAddress) {
      return check(
        PRIVACY_STATUS.PASSED,
        `${label} is unavailable from the primary lookup and no public ${label} candidate was observed.`,
        { primary: null, publicCandidates: [] }
      );
    }
    if (webrtc.testStatus === WEBRTC_TEST_STATUS.TIMEOUT) {
      return check(
        PRIVACY_STATUS.INCONCLUSIVE,
        `No public ${label} candidate was gathered before the timeout.`,
        { primary: primaryAddress, publicCandidates: [] }
      );
    }
    if (webrtc.testStatus === WEBRTC_TEST_STATUS.ERROR) {
      return check(
        PRIVACY_STATUS.INCONCLUSIVE,
        `WebRTC gathering failed before a public ${label} result was available.`,
        { primary: primaryAddress, publicCandidates: [] }
      );
    }
    return check(
      PRIVACY_STATUS.PASSED,
      `${label} is available; no public ${label} WebRTC candidate was observed.`,
      { primary: primaryAddress, publicCandidates: [] }
    );
  }

  if (!primaryAddress) {
    return check(
      PRIVACY_STATUS.FAILED,
      `A public ${label} WebRTC candidate was observed, but the primary lookup had no ${label} address.`,
      { primary: null, publicCandidates: candidates }
    );
  }

  const mismatch = candidates.some((candidate) => !isSameIp(primaryAddress, candidate.address));
  if (mismatch) {
    return check(
      PRIVACY_STATUS.FAILED,
      `A public ${label} WebRTC candidate differs from the primary ${label} address.`,
      { primary: primaryAddress, publicCandidates: candidates, mismatch: true }
    );
  }

  return check(
    PRIVACY_STATUS.WARNING,
    `The primary ${label} address is exposed in WebRTC candidates; it matches the primary lookup.`,
    { primary: primaryAddress, publicCandidates: candidates, mismatch: false }
  );
}

function webrtcCheck({ primary, webrtc, enabled }) {
  if (!enabled) return check(PRIVACY_STATUS.NOT_TESTED, "Not tested.");
  if (!webrtc) return check(PRIVACY_STATUS.NOT_TESTED, "Not tested.");

  if (webrtc.testStatus === WEBRTC_TEST_STATUS.SKIPPED) {
    return check(
      PRIVACY_STATUS.NOT_TESTED,
      `Not tested${webrtc.reason ? ` (${webrtc.reason})` : ""}.`,
      { publicCandidates: [] }
    );
  }

  if (webrtc.testStatus === WEBRTC_TEST_STATUS.UNSUPPORTED) {
    return check(
      PRIVACY_STATUS.NOT_TESTED,
      "RTCPeerConnection is unavailable in this browser.",
      { publicCandidates: [] }
    );
  }

  if (webrtc.testStatus === WEBRTC_TEST_STATUS.CANCELLED) {
    return check(PRIVACY_STATUS.CANCELLED, "The WebRTC test was cancelled.", {
      publicCandidates: []
    });
  }

  const publicCandidates = webrtc.publicCandidates ?? [];
  if (publicCandidates.length === 0) {
    if (
      webrtc.testStatus === WEBRTC_TEST_STATUS.TIMEOUT ||
      webrtc.testStatus === WEBRTC_TEST_STATUS.ERROR
    ) {
      return check(
        PRIVACY_STATUS.INCONCLUSIVE,
        "No public ICE candidate was gathered before the test ended.",
        { publicCandidates: [] }
      );
    }
    return check(
      PRIVACY_STATUS.PASSED,
      "No public ICE candidate was gathered by the WebRTC test.",
      { publicCandidates: [] }
    );
  }

  const mismatch = publicCandidates.some((candidate) => {
    const primaryAddress = primaryForFamily(primary, candidate.family);
    return !primaryAddress || !isSameIp(primaryAddress, candidate.address);
  });

  if (mismatch) {
    return check(
      PRIVACY_STATUS.FAILED,
      "A public WebRTC address differs from the primary IP lookup.",
      { publicCandidates, mismatch: true }
    );
  }

  return check(
    PRIVACY_STATUS.WARNING,
    "A public WebRTC address is exposed and matches the primary IP lookup.",
    { publicCandidates, mismatch: false }
  );
}

/**
 * Combines candidate observations with the independent address lookup. Public
 * addresses are compared by family; a missing family on one side is treated as
 * a mismatch rather than silently ignored.
 */
export function analyzeExposure({ primary = null, webrtc = null, enabled = true } = {}) {
  return {
    webrtc: webrtcCheck({ primary, webrtc, enabled }),
    ipv4: familyCheck({ family: "ipv4", primary, webrtc, enabled }),
    ipv6: familyCheck({ family: "ipv6", primary, webrtc, enabled })
  };
}

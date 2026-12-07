"use strict";

import { STUN_URLS, WEBRTC_TIMEOUT_MS } from "./constants.js";
import { parseIceCandidate, summarizeCandidates } from "./candidates.js";

export const WEBRTC_TEST_STATUS = Object.freeze({
  COMPLETE: "complete",
  UNSUPPORTED: "unsupported",
  TIMEOUT: "timeout",
  CANCELLED: "cancelled",
  ERROR: "error",
  SKIPPED: "skipped"
});

function emptyResult(status, startedAt, completedAt, extra = {}) {
  return {
    testStatus: status,
    candidates: [],
    publicCandidates: [],
    privateCandidates: [],
    mdnsCandidates: [],
    invalidCandidates: [],
    byType: {},
    errors: [],
    error: null,
    startedAt,
    completedAt,
    ...extra
  };
}

/**
 * Gathers ICE candidates without requesting camera or microphone access.
 *
 * The peer connection is always closed, handlers are detached, and the
 * gathering timer/abort listener are removed in the finally block. A timeout
 * can still return useful partial candidates; callers decide how to interpret
 * that incomplete result.
 */
export async function runWebRtcTest({
  rtcFactory = globalThis.RTCPeerConnection,
  stunUrls = STUN_URLS,
  timeoutMs = WEBRTC_TIMEOUT_MS,
  signal,
  now = Date.now,
  onProgress
} = {}) {
  const startedAt = now();

  if (signal?.aborted) {
    return emptyResult(WEBRTC_TEST_STATUS.CANCELLED, startedAt, now());
  }

  if (typeof rtcFactory !== "function") {
    return emptyResult(WEBRTC_TEST_STATUS.UNSUPPORTED, startedAt, now(), {
      error: {
        code: "UNSUPPORTED",
        message: "RTCPeerConnection is not available in this browser."
      }
    });
  }

  let pc = null;
  let timer = null;
  let finishGathering = null;
  let resolved = false;
  let timedOut = false;
  const candidates = [];
  const errors = [];

  const cleaning = [];
  const outcome = new Promise((resolve) => {
    finishGathering = (reason) => {
      if (resolved) return;
      resolved = true;
      resolve(reason);
    };
  });

  const onAbort = () => finishGathering("cancelled");

  try {
    pc = new rtcFactory({
      iceServers: (Array.isArray(stunUrls) ? stunUrls : [])
        .filter((url) => typeof url === "string" && url !== "")
        .map((url) => ({ urls: url }))
    });

    if (
      !pc ||
      typeof pc.createDataChannel !== "function" ||
      typeof pc.createOffer !== "function" ||
      typeof pc.setLocalDescription !== "function"
    ) {
      return emptyResult(WEBRTC_TEST_STATUS.UNSUPPORTED, startedAt, now(), {
        error: {
          code: "UNSUPPORTED",
          message: "This RTCPeerConnection implementation cannot gather test candidates."
        }
      });
    }

    pc.onicecandidate = (event) => {
      if (!event?.candidate) {
        finishGathering("complete");
        return;
      }

      const parsed = parseIceCandidate(event.candidate);
      if (parsed) {
        candidates.push(parsed);
        try {
          onProgress?.({ candidates: candidates.length });
        } catch {
          // UI callbacks must not break the test.
        }
      }
    };

    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") finishGathering("complete");
    };

    pc.onicecandidateerror = (event) => {
      const message =
        typeof event?.errorText === "string" && event.errorText !== ""
          ? event.errorText.slice(0, 160)
          : "An ICE candidate could not be gathered.";
      errors.push({
        code: Number.isFinite(event?.errorCode) ? `ICE_${event.errorCode}` : "ICE_ERROR",
        message
      });
    };

    if (signal) {
      if (signal.aborted) {
        finishGathering("cancelled");
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
        cleaning.push(() => signal.removeEventListener("abort", onAbort));
      }
    }

    timer = setTimeout(() => {
      timedOut = true;
      finishGathering("timeout");
    }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : WEBRTC_TIMEOUT_MS);
    cleaning.push(() => clearTimeout(timer));

    pc.createDataChannel("my-ip-privacy");

    // Bound the whole sequence, not only ICE gathering. Some implementations
    // can leave createOffer/setLocalDescription pending; a timeout must still
    // close the connection and return partial evidence.
    const offerOutcome = await Promise.race([
      Promise.resolve()
        .then(() => pc.createOffer())
        .then((value) => ({ value })),
      outcome.then((reason) => ({ reason }))
    ]);

    if (!("reason" in offerOutcome)) {
      const settingOutcome = await Promise.race([
        Promise.resolve()
          .then(() => pc.setLocalDescription(offerOutcome.value))
          .then((value) => ({ value })),
        outcome.then((reason) => ({ reason }))
      ]);
      if ("reason" in settingOutcome) {
        // The timeout/cancel already won; fall through to the shared result.
      }
    }

    if (pc.iceGatheringState === "complete") finishGathering("complete");

    const reason = await outcome;
    const summary = summarizeCandidates(candidates);
    const testStatus =
      reason === "cancelled"
        ? WEBRTC_TEST_STATUS.CANCELLED
        : reason === "timeout"
          ? WEBRTC_TEST_STATUS.TIMEOUT
          : WEBRTC_TEST_STATUS.COMPLETE;

    return emptyResult(testStatus, startedAt, now(), {
      ...summary,
      errors,
      error:
        testStatus === WEBRTC_TEST_STATUS.TIMEOUT
          ? {
              code: "TIMEOUT",
              message: "ICE gathering did not finish in time; results may be incomplete."
            }
          : null
    });
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? error.message.slice(0, 200)
        : "WebRTC candidate gathering failed.";
    return emptyResult(
      signal?.aborted ? WEBRTC_TEST_STATUS.CANCELLED : WEBRTC_TEST_STATUS.ERROR,
      startedAt,
      now(),
      {
        errors,
        error: {
          code: signal?.aborted ? "CANCELLED" : "WEBRTC_ERROR",
          message: signal?.aborted ? "The WebRTC test was cancelled." : message
        }
      }
    );
  } finally {
    for (const cleanup of cleaning) {
      try {
        cleanup();
      } catch {
        // Cleanup is best effort.
      }
    }

    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.onicegatheringstatechange = null;
        pc.onicecandidateerror = null;
        if (typeof pc.close === "function") pc.close();
      } catch {
        // Closing a broken peer connection must not mask the result.
      }
    }

    if (!resolved) finishGathering(timedOut ? "timeout" : "complete");
  }
}

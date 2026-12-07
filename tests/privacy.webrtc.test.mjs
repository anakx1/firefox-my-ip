import test from "node:test";
import assert from "node:assert/strict";

import { runWebRtcTest, WEBRTC_TEST_STATUS } from "../modules/privacy/webrtc.js";
import { fakeRtcFactory } from "./helpers/privacy-fakes.mjs";

test("WebRTC gathers candidates, separates public/private, and always closes", async () => {
  const factory = fakeRtcFactory({
    candidates: [
      { address: "8.8.8.8", port: 50000, type: "srflx", protocol: "udp" },
      { address: "192.168.1.4", port: 50001, type: "host", protocol: "udp" },
      { address: "abcd-1234.local", type: "host", protocol: "udp" }
    ]
  });

  const result = await runWebRtcTest({
    rtcFactory: factory,
    timeoutMs: 100,
    now: () => 1_000
  });

  assert.equal(result.testStatus, WEBRTC_TEST_STATUS.COMPLETE);
  assert.equal(result.publicCandidates.length, 1);
  assert.equal(result.publicCandidates[0].address, "8.8.8.8");
  assert.equal(result.privateCandidates.length, 1);
  assert.equal(result.mdnsCandidates.length, 1);
  assert.equal(factory.calls.length, 1);
  assert.equal(factory.calls[0].closed, true);
  assert.equal(factory.calls[0].dataChannelCreated, true);
  assert.equal(factory.calls[0].config.iceServers.length, 2);
  assert.match(factory.calls[0].config.iceServers[0].urls, /^stun:/);
});

test("WebRTC reports no candidates as a completed observation", async () => {
  const factory = fakeRtcFactory({ candidates: [] });
  const result = await runWebRtcTest({ rtcFactory: factory, timeoutMs: 100 });

  assert.equal(result.testStatus, WEBRTC_TEST_STATUS.COMPLETE);
  assert.equal(result.candidates.length, 0);
  assert.equal(result.publicCandidates.length, 0);
  assert.equal(factory.calls[0].closed, true);
});

test("WebRTC returns a timeout with partial data instead of fabricating candidates", async () => {
  const factory = fakeRtcFactory({ neverComplete: true });
  const result = await runWebRtcTest({ rtcFactory: factory, timeoutMs: 5 });

  assert.equal(result.testStatus, WEBRTC_TEST_STATUS.TIMEOUT);
  assert.equal(result.error.code, "TIMEOUT");
  assert.equal(result.publicCandidates.length, 0);
  assert.equal(factory.calls[0].closed, true);
});

test("WebRTC timeout also bounds a hanging setLocalDescription call", async () => {
  const factory = fakeRtcFactory({ hangSetLocalDescription: true });
  const result = await runWebRtcTest({ rtcFactory: factory, timeoutMs: 5 });

  assert.equal(result.testStatus, WEBRTC_TEST_STATUS.TIMEOUT);
  assert.equal(factory.calls[0].closed, true);
});

test("WebRTC handles unsupported APIs, errors, and pre-cancellation", async () => {
  const unsupported = await runWebRtcTest({ rtcFactory: null });
  assert.equal(unsupported.testStatus, WEBRTC_TEST_STATUS.UNSUPPORTED);

  const factory = fakeRtcFactory({ fail: new Error("boom") });
  const failed = await runWebRtcTest({ rtcFactory: factory, timeoutMs: 100 });
  assert.equal(failed.testStatus, WEBRTC_TEST_STATUS.ERROR);
  assert.match(failed.error.message, /boom/);
  assert.equal(factory.calls[0].closed, true);

  const controller = new AbortController();
  controller.abort();
  const cancelled = await runWebRtcTest({ rtcFactory: factory, signal: controller.signal });
  assert.equal(cancelled.testStatus, WEBRTC_TEST_STATUS.CANCELLED);
});

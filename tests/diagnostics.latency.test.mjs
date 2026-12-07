import test from "node:test";
import assert from "node:assert/strict";

import { calculateLatencyStats, runLatency } from "../modules/diagnostics/latency.js";
import { createClock } from "./helpers/fakes.mjs";
import { errorResponse, okResponse } from "./helpers/diagnostics-fakes.mjs";

test("latency statistics use only successful samples and calculate every required value", () => {
  const stats = calculateLatencyStats([
    { status: "ok", latencyMs: 300 },
    { status: "ok", latencyMs: 100 },
    { status: "timeout", latencyMs: 50 },
    { status: "ok", latencyMs: 500 },
    { status: "ok", latencyMs: 200 }
  ]);

  assert.deepEqual(stats, {
    min: 100,
    max: 500,
    average: 275,
    median: 250,
    count: 4
  });
});

test("latency statistics return null when no sample succeeded", () => {
  assert.equal(calculateLatencyStats([{ status: "timeout", latencyMs: 12 }]), null);
  assert.equal(calculateLatencyStats([]), null);
});

test("five successful samples produce min, max, average, median and counts", async () => {
  const clock = createClock(0);
  const values = [100, 200, 300, 400, 500];
  let call = 0;

  const fetchImpl = async () => {
    clock.advance(values[call]);
    call += 1;
    return okResponse();
  };

  const result = await runLatency({
    fetchImpl,
    now: clock,
    samples: 5,
    intervalMs: 0,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "ok");
  assert.equal(result.requested, 5);
  assert.equal(result.successful, 5);
  assert.equal(result.failed, 0);
  assert.equal(result.cancelled, 0);
  assert.deepEqual(result.stats, {
    min: 100,
    max: 500,
    average: 300,
    median: 300,
    count: 5
  });
});

test("a failed sample degrades latency but keeps statistics from successful samples", async () => {
  const clock = createClock(0);
  let call = 0;

  const fetchImpl = async () => {
    call += 1;
    clock.advance(100);
    if (call === 2) return errorResponse(503);
    return okResponse();
  };

  const result = await runLatency({
    fetchImpl,
    now: clock,
    samples: 5,
    intervalMs: 0,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "degraded");
  assert.equal(result.successful, 4);
  assert.equal(result.failed, 1);
  assert.equal(result.stats.count, 4);
  assert.equal(result.samples[1].status, "http_error");
});

test("all samples failing leaves statistics unavailable and invents no latency", async () => {
  const clock = createClock(0);
  const fetchImpl = async () => {
    clock.advance(25);
    throw new TypeError("network is unreachable");
  };

  const result = await runLatency({
    fetchImpl,
    now: clock,
    samples: 5,
    intervalMs: 0,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "failed");
  assert.equal(result.successful, 0);
  assert.equal(result.failed, 5);
  assert.equal(result.stats, null);
});

test("a per-sample timeout is recorded without fabricating a latency value", async () => {
  const fetchImpl = (url, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true
      });
    });

  const result = await runLatency({
    fetchImpl,
    samples: 1,
    intervalMs: 0,
    timeoutMs: 10
  });

  assert.equal(result.status, "failed");
  assert.equal(result.samples[0].status, "timeout");
  assert.equal(result.successful, 0);
  assert.equal(result.stats, null);
});

test("cancelling the run stops sampling and marks the partial result cancelled", async () => {
  const clock = createClock(0);
  const controller = new AbortController();
  let call = 0;

  const fetchImpl = async () => {
    call += 1;
    if (call === 1) {
      clock.advance(100);
      return okResponse();
    }

    controller.abort();
    throw new Error("aborted");
  };

  const result = await runLatency({
    fetchImpl,
    signal: controller.signal,
    now: clock,
    samples: 5,
    intervalMs: 0,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "cancelled");
  assert.equal(result.successful, 1);
  assert.equal(result.cancelled, 1);
  assert.equal(result.samples.length, 2);
  assert.equal(result.stats.count, 1);
});

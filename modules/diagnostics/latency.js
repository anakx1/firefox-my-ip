"use strict";

import { LATENCY_INTERVAL_MS, LATENCY_SAMPLES, LATENCY_TIMEOUT_MS, LATENCY_URL } from "./endpoints.js";
import { round } from "./format.js";
import { PROBE_STATUS, probeEndpoint } from "./probe.js";

function defaultSleep(ms, signal) {
  if (!Number.isFinite(ms) || ms <= 0 || signal?.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    };
    const onAbort = () => finish();
    const timer = setTimeout(finish, ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

export function calculateLatencyStats(samples) {
  const values = samples
    .filter((sample) => sample.status === PROBE_STATUS.OK && Number.isFinite(sample.latencyMs))
    .map((sample) => sample.latencyMs)
    .sort((left, right) => left - right);

  if (values.length === 0) return null;

  const sum = values.reduce((total, value) => total + value, 0);
  const middle = Math.floor(values.length / 2);
  const median =
    values.length % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle];

  return {
    min: round(values[0], 1),
    max: round(values[values.length - 1], 1),
    average: round(sum / values.length, 1),
    median: round(median, 1),
    count: values.length
  };
}

export async function runLatency({
  samples = LATENCY_SAMPLES,
  timeoutMs = LATENCY_TIMEOUT_MS,
  url = LATENCY_URL,
  fetchImpl = globalThis.fetch,
  signal,
  now,
  intervalMs = LATENCY_INTERVAL_MS,
  sleep = defaultSleep
} = {}) {
  const requested = Math.max(1, Math.floor(Number(samples) || LATENCY_SAMPLES));
  const sampleResults = [];

  for (let index = 0; index < requested; index += 1) {
    if (signal?.aborted) break;
    if (index > 0) await sleep(intervalMs, signal);
    if (signal?.aborted) break;

    const probe = await probeEndpoint({
      url,
      fetchImpl,
      timeoutMs,
      signal,
      now,
      cacheBust: true
    });

    sampleResults.push({ index: index + 1, ...probe });
    if (probe.status === PROBE_STATUS.CANCELLED && signal?.aborted) break;
  }

  const successful = sampleResults.filter((sample) => sample.status === PROBE_STATUS.OK).length;
  const cancelled = sampleResults.filter((sample) => sample.status === PROBE_STATUS.CANCELLED).length;
  const failed = sampleResults.filter(
    (sample) =>
      sample.status !== PROBE_STATUS.OK && sample.status !== PROBE_STATUS.CANCELLED
  ).length;
  const stats = calculateLatencyStats(sampleResults);

  const status =
    signal?.aborted || cancelled > 0
      ? "cancelled"
      : successful === 0
        ? "failed"
        : failed > 0
          ? "degraded"
          : "ok";

  return {
    status,
    url,
    timeoutMs,
    requested,
    successful,
    failed,
    cancelled,
    samples: sampleResults,
    stats
  };
}

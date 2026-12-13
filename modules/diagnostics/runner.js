"use strict";

import {
  CONNECTIVITY_TIMEOUT_MS,
  DOWNLOAD_DURATION_MS,
  DOWNLOAD_MAX_BYTES,
  DOWNLOAD_STREAMS,
  LATENCY_INTERVAL_MS,
  LATENCY_SAMPLES,
  LATENCY_TIMEOUT_MS,
  SPEED_TIMEOUT_MS
} from "./endpoints.js";
import { runConnectivity } from "./connectivity.js";
import { runLatency } from "./latency.js";
import { runDownloadTest, runUploadTest } from "./speed.js";

function defaultNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function skipped(reason) {
  return { status: "skipped", reason };
}

function notifySection(onSection, section) {
  try {
    onSection?.(section);
  } catch {
    // UI callbacks must not break the test pipeline.
  }
}

function notifyProgress(onProgress, test, progress) {
  try {
    onProgress?.({ test, ...progress });
  } catch {
    // UI callbacks must not break the test pipeline.
  }
}

export function deriveOverallStatus({
  connectivity,
  latency,
  download,
  upload,
  includeDownload,
  includeUpload,
  cancelled
}) {
  if (cancelled) return "cancelled";
  if (!connectivity) return "error";
  if (connectivity.internet.status === "cancelled") return "cancelled";
  if (connectivity.internet.status === "offline") return "offline";

  let degraded = connectivity.internet.status !== "online";
  if (connectivity.ipv4.state !== "available") degraded = true;
  if (connectivity.ipv6.state !== "available") degraded = true;
  if (!latency || latency.status !== "ok") degraded = true;
  if (includeDownload && download?.status !== "ok") degraded = true;
  if (includeUpload && upload?.status !== "ok") degraded = true;

  return degraded ? "degraded" : "ok";
}

export function computeDataUsage(result) {
  const downloaded = Number.isFinite(result?.download?.bytes) ? result.download.bytes : 0;
  const uploaded = Number.isFinite(result?.upload?.bytes) ? result.upload.bytes : 0;
  return {
    downloaded,
    uploaded,
    total: downloaded + uploaded
  };
}

export function collectErrors(result) {
  const errors = [];

  for (const endpoint of result?.connectivity?.endpoints ?? []) {
    if (endpoint.error) {
      errors.push({
        scope: `connectivity:${endpoint.id}`,
        code: endpoint.error.code,
        message: endpoint.error.message
      });
    }
  }

  for (const sample of result?.latency?.samples ?? []) {
    if (sample.error) {
      errors.push({
        scope: `latency:${sample.index}`,
        code: sample.error.code,
        message: sample.error.message
      });
    }
  }

  if (result?.download?.error) {
    errors.push({
      scope: "download",
      code: result.download.error.code,
      message: result.download.error.message
    });
  }

  if (result?.upload?.error) {
    errors.push({
      scope: "upload",
      code: result.upload.error.code,
      message: result.upload.error.message
    });
  }

  if (result?.runError) errors.push(result.runError);

  return errors;
}

export async function runDiagnostics({
  fetchImpl = globalThis.fetch,
  xhrFactory,
  signal,
  now = defaultNow,
  epochNow = () => Date.now(),
  includeDownload = false,
  includeUpload = false,
  connectivityTimeoutMs = CONNECTIVITY_TIMEOUT_MS,
  latencySamples = LATENCY_SAMPLES,
  latencyTimeoutMs = LATENCY_TIMEOUT_MS,
  latencyIntervalMs = LATENCY_INTERVAL_MS,
  speedTimeoutMs = SPEED_TIMEOUT_MS,
  onProgress,
  onSection
} = {}) {
  const result = {
    status: "running",
    startedAt: epochNow(),
    completedAt: null,
    connectivity: null,
    latency: null,
    download: null,
    upload: null,
    dataUsage: { downloaded: 0, uploaded: 0, total: 0 },
    errors: [],
    runError: null
  };

  try {
    notifySection(onSection, "connectivity");
    result.connectivity = await runConnectivity({
      fetchImpl,
      signal,
      timeoutMs: connectivityTimeoutMs,
      now
    });

    const offline = result.connectivity.internet.status === "offline";

    if (!signal?.aborted && !offline) {
      notifySection(onSection, "latency");
      result.latency = await runLatency({
        samples: latencySamples,
        timeoutMs: latencyTimeoutMs,
        fetchImpl,
        signal,
        now,
        intervalMs: latencyIntervalMs
      });

      if (!signal?.aborted) {
        if (includeDownload) {
          notifySection(onSection, "download");
          result.download = await runDownloadTest({
            fetchImpl,
            signal,
            timeoutMs: speedTimeoutMs,
            durationMs: DOWNLOAD_DURATION_MS,
            maxBytes: DOWNLOAD_MAX_BYTES,
            streams: DOWNLOAD_STREAMS,
            now,
            onProgress: (progress) => notifyProgress(onProgress, "download", progress)
          });
        } else {
          result.download = skipped("optional");
        }

        if (!signal?.aborted) {
          if (includeUpload) {
            notifySection(onSection, "upload");
            result.upload = await runUploadTest({
              xhrFactory,
              signal,
              timeoutMs: speedTimeoutMs,
              now,
              onProgress: (progress) => notifyProgress(onProgress, "upload", progress)
            });
          } else {
            result.upload = skipped("optional");
          }
        }
      }
    }

    if (signal?.aborted) {
      if (!result.latency) result.latency = skipped("cancelled");
      if (!result.download) result.download = skipped("cancelled");
      if (!result.upload) result.upload = skipped("cancelled");
    } else if (offline) {
      result.latency = skipped("offline");
      result.download = skipped("offline");
      result.upload = skipped("offline");
    } else {
      if (!result.download) result.download = skipped("optional");
      if (!result.upload) result.upload = skipped("optional");
    }

    result.status = signal?.aborted
      ? "cancelled"
      : deriveOverallStatus({
          connectivity: result.connectivity,
          latency: result.latency,
          download: result.download,
          upload: result.upload,
          includeDownload,
          includeUpload,
          cancelled: false
        });
  } catch {
    result.status = signal?.aborted ? "cancelled" : "error";
    result.runError = {
      scope: "run",
      code: signal?.aborted ? "CANCELLED" : "INTERNAL",
      message: signal?.aborted
        ? "Diagnostics cancelled."
        : "Diagnostics stopped unexpectedly."
    };
  } finally {
    result.completedAt = epochNow();
    result.dataUsage = computeDataUsage(result);
    result.errors = collectErrors(result);
    notifySection(onSection, "complete");
  }

  return result;
}

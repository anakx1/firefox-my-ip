import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateMbps,
  createTestPayload,
  runDownloadTest,
  runUploadTest
} from "../modules/diagnostics/speed.js";
import { createClock } from "./helpers/fakes.mjs";
import {
  errorResponse,
  fakeXhrFactory,
  okResponse,
  streamResponse
} from "./helpers/diagnostics-fakes.mjs";

test("Mbps is calculated from actual bytes and elapsed time", () => {
  assert.equal(calculateMbps(1_000_000, 1_000), 8);
  assert.equal(calculateMbps(0, 1_000), null);
  assert.equal(calculateMbps(100, 0), null);
});

test("generated upload data is deterministic and contains no personal file content", () => {
  assert.deepEqual([...createTestPayload(4)], [17, 48, 79, 110]);
  assert.equal(createTestPayload(1_000_000).byteLength, 1_000_000);
});

test("download test counts streamed bytes, reports progress and calculates speed", async () => {
  const clock = createClock(0);
  const chunks = [new Uint8Array(100), new Uint8Array(200)];
  const progress = [];

  const fetchImpl = async () =>
    streamResponse({
      chunks,
      contentLength: 300,
      onRead: (index) => {
        if (index < chunks.length) clock.advance(100);
      }
    });

  const result = await runDownloadTest({
    streams: 1,
    fetchImpl,
    now: clock,
    timeoutMs: 1_000,
    onProgress: (update) => progress.push(update)
  });

  assert.equal(result.status, "ok");
  assert.equal(result.bytes, 300);
  assert.equal(result.expectedBytes, 300);
  assert.equal(result.elapsedMs, 200);
  assert.equal(result.contentLengthMismatch, false);
  assert.equal(result.mbps, 0.012);
  assert.equal(progress.at(-1).bytes, 300);
  assert.equal(progress.at(-1).total, 300);
});

test("download test uses four parallel streams and reports the shared limit", async () => {
  const clock = createClock(0);
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    clock.advance(10);
    return streamResponse({
      chunks: [new Uint8Array(25)],
      contentLength: 25
    });
  };

  const result = await runDownloadTest({
    fetchImpl,
    now: clock,
    timeoutMs: 1_000,
    durationMs: 100,
    maxBytes: 100
  });

  assert.equal(result.status, "ok");
  assert.equal(result.streams, 4);
  assert.equal(result.bytes, 100);
  assert.equal(result.expectedBytes, 100);
  assert.equal(result.limitBytes, 100);
  assert.equal(urls.length, 4);
  assert.equal(new Set(urls.map((url) => new URL(url).searchParams.get("_diag"))).size, 4);
  for (const url of urls) {
    assert.equal(new URL(url).searchParams.get("bytes"), "25");
  }
});

test("the shared hard cap stops parallel streams without exceeding it", async () => {
  const clock = createClock(0);
  const result = await runDownloadTest({
    fetchImpl: async () => {
      clock.advance(10);
      return streamResponse({ chunks: [new Uint8Array(60)], contentLength: 60 });
    },
    now: clock,
    timeoutMs: 1_000,
    durationMs: 100,
    maxBytes: 100
  });

  assert.equal(result.status, "limit");
  assert.equal(result.bytes, 100);
  assert.equal(result.partial, true);
  assert.equal(result.mbps, null);
  assert.equal(result.error.code, "LIMIT");
});

test("download test falls back to arrayBuffer when no stream is available", async () => {
  const clock = createClock(0);
  const fetchImpl = async () => {
    clock.advance(100);
    return okResponse({
      body: new Uint8Array(1_000),
      headers: { "content-length": "1000" }
    });
  };

  const result = await runDownloadTest({ streams: 1, fetchImpl, now: clock, timeoutMs: 1_000 });

  assert.equal(result.status, "ok");
  assert.equal(result.bytes, 1_000);
  assert.equal(result.expectedBytes, 1_000);
  assert.equal(result.mbps, 0.08);
});

test("download test flags a Content-Length mismatch but reports actual bytes", async () => {
  const clock = createClock(0);
  const fetchImpl = async () =>
    streamResponse({
      chunks: [new Uint8Array(50)],
      contentLength: 100,
      onRead: () => clock.advance(10)
    });

  const result = await runDownloadTest({ streams: 1, fetchImpl, now: clock, timeoutMs: 1_000 });

  assert.equal(result.status, "ok");
  assert.equal(result.bytes, 50);
  assert.equal(result.expectedBytes, 100);
  assert.equal(result.contentLengthMismatch, true);
});

test("download test refuses a declared body larger than the byte limit", async () => {
  const result = await runDownloadTest({
    streams: 1,
    fetchImpl: async () =>
      streamResponse({
        chunks: [new Uint8Array(10)],
        contentLength: 1_000
      }),
    maxBytes: 100,
    now: createClock(0),
    timeoutMs: 1_000
  });

  assert.equal(result.status, "limit");
  assert.equal(result.bytes, 0);
  assert.equal(result.limitBytes, 100);
  assert.equal(result.mbps, null);
  assert.equal(result.error.code, "LIMIT");
});

test("download test cancels a stream that exceeds the byte limit", async () => {
  let cancelled = false;
  const result = await runDownloadTest({
    streams: 1,
    fetchImpl: async () => {
      const response = streamResponse({
        chunks: [new Uint8Array(60), new Uint8Array(60)]
      });
      const original = response.body.getReader;
      response.body.getReader = () => {
        const reader = original();
        const cancel = reader.cancel;
        reader.cancel = async () => {
          cancelled = true;
          return cancel?.();
        };
        return reader;
      };
      return response;
    },
    maxBytes: 100,
    now: createClock(0),
    timeoutMs: 1_000
  });

  assert.equal(result.status, "limit");
  assert.equal(result.bytes, 120);
  assert.equal(result.partial, true);
  assert.equal(cancelled, true);
  assert.equal(result.mbps, null);
});

test("download HTTP errors are reported as endpoint failures, not fake speeds", async () => {
  const clock = createClock(0);
  const result = await runDownloadTest({
    streams: 1,
    fetchImpl: async () => errorResponse(503),
    now: clock,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "http_error");
  assert.equal(result.httpStatus, 503);
  assert.equal(result.bytes, 0);
  assert.equal(result.mbps, null);
});

test("an empty download is invalid and does not produce a fabricated result", async () => {
  const clock = createClock(0);
  const result = await runDownloadTest({
    streams: 1,
    fetchImpl: async () => okResponse({ body: new Uint8Array(0) }),
    now: clock,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "invalid_response");
  assert.equal(result.bytes, 0);
  assert.equal(result.mbps, null);
});

test("download cancellation preserves partial byte count without a final speed", async () => {
  const clock = createClock(0);
  const controller = new AbortController();
  let reads = 0;

  const fetchImpl = async (url, options) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader() {
        return {
          async read() {
            reads += 1;
            if (reads === 1) return { done: false, value: new Uint8Array(125) };
            return new Promise((resolve, reject) => {
              options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true
              });
            });
          }
        };
      }
    }
  });

  const promise = runDownloadTest({
    streams: 1,
    fetchImpl,
    signal: controller.signal,
    now: clock,
    timeoutMs: 1_000
  });
  setTimeout(() => controller.abort(), 5);
  const result = await promise;

  assert.equal(result.status, "cancelled");
  assert.equal(result.bytes, 125);
  assert.equal(result.partial, true);
  assert.equal(result.mbps, null);
});

test("download timeout is explicit and keeps any partial bytes", async () => {
  const clock = createClock(0);
  const fetchImpl = async (url, options) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader() {
        return {
          read() {
            return new Promise((resolve, reject) => {
              options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
                once: true
              });
            });
          }
        };
      }
    }
  });

  const result = await runDownloadTest({
    streams: 1,
    fetchImpl,
    now: clock,
    timeoutMs: 10
  });

  assert.equal(result.status, "timeout");
  assert.equal(result.bytes, 0);
  assert.equal(result.mbps, null);
});

test("upload test sends generated bytes and reports progress and speed", async () => {
  let tick = 0;
  const now = () => {
    tick += 10;
    return tick;
  };
  const progress = [];
  const xhrFactory = fakeXhrFactory({ progress: [500_000, 1_000_000] });

  const result = await runUploadTest({
    xhrFactory,
    sizeBytes: 1_000_000,
    now,
    timeoutMs: 1_000,
    onProgress: (update) => progress.push(update)
  });

  assert.equal(result.status, "ok");
  assert.equal(result.bytes, 1_000_000);
  assert.equal(result.payloadBytes, 1_000_000);
  assert.equal(result.httpStatus, 200);
  assert.equal(Number.isFinite(result.mbps), true);
  assert.equal(progress.at(-1).bytes, 1_000_000);
  assert.equal(xhrFactory.calls[0].payload.byteLength, 1_000_000);
  assert.equal(xhrFactory.calls[0].method, "POST");
  assert.equal(xhrFactory.calls[0].headers["Content-Type"], "application/octet-stream");
});

test("upload test reports HTTP errors without inventing a speed", async () => {
  const result = await runUploadTest({
    xhrFactory: fakeXhrFactory({ status: 503 }),
    sizeBytes: 10,
    now: () => 10,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "http_error");
  assert.equal(result.httpStatus, 503);
  assert.equal(result.mbps, null);
});

test("upload test reports network errors and timeouts", async () => {
  const network = await runUploadTest({
    xhrFactory: fakeXhrFactory({ fail: true }),
    sizeBytes: 10,
    now: () => 10,
    timeoutMs: 1_000
  });
  assert.equal(network.status, "network_error");
  assert.equal(network.mbps, null);

  const timeout = await runUploadTest({
    xhrFactory: fakeXhrFactory({ timeout: true }),
    sizeBytes: 10,
    now: () => 10,
    timeoutMs: 1_000
  });
  assert.equal(timeout.status, "timeout");
  assert.equal(timeout.mbps, null);
});

test("upload cancellation preserves bytes already reported by progress", async () => {
  const controller = new AbortController();
  const xhrFactory = fakeXhrFactory({ auto: false, progress: [250_000] });

  const promise = runUploadTest({
    xhrFactory,
    signal: controller.signal,
    sizeBytes: 1_000_000,
    now: () => 10,
    timeoutMs: 1_000
  });

  controller.abort();
  const result = await promise;

  assert.equal(result.status, "cancelled");
  assert.equal(result.bytes, 250_000);
  assert.equal(result.partial, true);
  assert.equal(result.mbps, null);
  assert.equal(xhrFactory.calls[0].aborted, true);
});

test("upload unavailable and already-cancelled states are explicit", async () => {
  const unavailable = await runUploadTest({
    xhrFactory: () => null,
    sizeBytes: 10,
    now: () => 10
  });
  assert.equal(unavailable.status, "unavailable");

  const controller = new AbortController();
  controller.abort();
  const cancelled = await runUploadTest({
    xhrFactory: fakeXhrFactory(),
    signal: controller.signal,
    sizeBytes: 10,
    now: () => 10
  });
  assert.equal(cancelled.status, "cancelled");
});

test("upload works when upload progress events are unavailable", async () => {
  const result = await runUploadTest({
    xhrFactory: fakeXhrFactory({ noUpload: true }),
    sizeBytes: 10,
    now: () => 10,
    timeoutMs: 1_000
  });

  assert.equal(result.status, "ok");
  assert.equal(result.bytes, 10);
});

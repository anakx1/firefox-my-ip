"use strict";

/**
 * Reads a response body while enforcing a hard character/byte budget.
 *
 * Real `Response` objects expose a stream, so oversized bodies are cancelled
 * before they are fully downloaded. Response-like test doubles that only expose
 * `text()` remain supported. The byte budget is deliberately generous for
 * UTF-8: at most four bytes per JavaScript character.
 */
async function cancelReader(reader) {
  try {
    await reader.cancel?.();
  } catch {
    // Cancellation is best-effort; the size failure is still reported.
  }
}

export async function readTextLimited(response, maxChars) {
  const limit = Math.max(1, Math.floor(Number(maxChars) || 0));
  if (!response || typeof response !== "object") {
    return { ok: false, reason: "invalid", text: null, length: null };
  }

  if (response.body && typeof response.body.getReader === "function") {
    if (typeof TextDecoder !== "function") {
      return { ok: false, reason: "invalid", text: null, length: null };
    }

    const maxBytes = limit * 4;
    let reader;
    let decoder;
    try {
      reader = response.body.getReader();
      decoder = new TextDecoder();
    } catch {
      return { ok: false, reason: "read_error", text: null, length: null };
    }

    let text = "";
    let bytes = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value?.byteLength ?? 0;
        if (bytes > maxBytes) {
          await cancelReader(reader);
          return { ok: false, reason: "oversized", text: null, length: null };
        }
        text += decoder.decode(value, { stream: true });
        if (text.length > limit) {
          await cancelReader(reader);
          return { ok: false, reason: "oversized", text: null, length: text.length };
        }
      }
      text += decoder.decode();
    } catch {
      return { ok: false, reason: "read_error", text: null, length: null };
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // A cancelled or already-released reader is harmless here.
      }
    }

    if (text.length === 0) return { ok: false, reason: "empty", text: null, length: 0 };
    if (text.length > limit) {
      return { ok: false, reason: "oversized", text: null, length: text.length };
    }
    return { ok: true, reason: null, text, length: text.length };
  }

  if (typeof response.text !== "function") {
    return { ok: false, reason: "invalid", text: null, length: null };
  }

  try {
    const text = await response.text();
    if (typeof text !== "string") {
      return { ok: false, reason: "invalid", text: null, length: null };
    }
    if (text.length === 0) return { ok: false, reason: "empty", text: null, length: 0 };
    if (text.length > limit) {
      return { ok: false, reason: "oversized", text: null, length: text.length };
    }
    return { ok: true, reason: null, text, length: text.length };
  } catch {
    return { ok: false, reason: "read_error", text: null, length: null };
  }
}

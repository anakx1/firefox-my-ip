import test from "node:test";
import assert from "node:assert/strict";

import { readTextLimited } from "../modules/utils/body.js";

function textResponse(text) {
  return { text: async () => text };
}

function streamResponse(chunks, { onCancel } = {}) {
  let index = 0;
  return {
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true, value: undefined };
            const value = chunks[index];
            index += 1;
            return { done: false, value };
          },
          cancel() {
            onCancel?.();
          },
          releaseLock() {}
        };
      }
    }
  };
}

test("readTextLimited returns text at or below the limit", async () => {
  const result = await readTextLimited(textResponse("hello"), 5);
  assert.equal(result.ok, true);
  assert.equal(result.text, "hello");
});

test("readTextLimited rejects empty, oversized and invalid responses", async () => {
  assert.equal((await readTextLimited(textResponse(""), 5)).reason, "empty");
  assert.equal((await readTextLimited(textResponse("toolong"), 5)).reason, "oversized");
  assert.equal((await readTextLimited({}, 5)).reason, "invalid");
  assert.equal((await readTextLimited(null, 5)).reason, "invalid");
});

test("readTextLimited cancels an oversized stream before reading it all", async () => {
  let cancelled = false;
  let reads = 0;
  const response = streamResponse(
    [new TextEncoder().encode("123456"), new TextEncoder().encode("more")],
    {
      onCancel() {
        cancelled = true;
      }
    }
  );
  const original = response.body.getReader;
  response.body.getReader = () => {
    const reader = original();
    const read = reader.read;
    reader.read = async () => {
      reads += 1;
      return read();
    };
    return reader;
  };

  const result = await readTextLimited(response, 5);
  assert.equal(result.reason, "oversized");
  assert.equal(cancelled, true);
  assert.equal(reads, 1);
});

test("readTextLimited decodes streamed UTF-8 across chunk boundaries", async () => {
  const bytes = new TextEncoder().encode("héllo");
  const result = await readTextLimited(
    streamResponse([bytes.slice(0, 2), bytes.slice(2, 3), bytes.slice(3)]),
    10
  );
  assert.equal(result.ok, true);
  assert.equal(result.text, "héllo");
});

test("readTextLimited treats a locked or unusable stream as a read error", async () => {
  const result = await readTextLimited(
    {
      body: {
        getReader() {
          throw new Error("locked");
        }
      }
    },
    10
  );
  assert.equal(result.reason, "read_error");
});

test("readTextLimited treats stream read failures as read errors", async () => {
  const result = await readTextLimited(
    {
      body: {
        getReader() {
          return {
            async read() {
              throw new Error("boom");
            },
            releaseLock() {}
          };
        }
      }
    },
    10
  );
  assert.equal(result.reason, "read_error");
});

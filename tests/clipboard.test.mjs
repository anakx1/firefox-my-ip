import test from "node:test";
import assert from "node:assert/strict";

import { copyText } from "../popup/clipboard.js";

function createDocument({ execResult = true, execThrows = false, appendThrows = false } = {}) {
  const removed = [];
  const helper = {
    value: "",
    style: {},
    attributes: {},
    parentNode: null,
    selected: false,
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    select() {
      this.selected = true;
    }
  };

  const body = {
    appendChild(element) {
      if (appendThrows) throw new Error("append failed");
      element.parentNode = body;
      return element;
    },
    removeChild(element) {
      removed.push(element);
      element.parentNode = null;
    }
  };

  const documentRef = {
    body,
    createElement() {
      return helper;
    },
    execCommand() {
      if (execThrows) throw new Error("exec failed");
      return execResult;
    }
  };

  return { documentRef, helper, removed };
}

test("copyText uses the async Clipboard API when available", async () => {
  let copied = null;
  const result = await copyText("203.0.113.7", {
    clipboard: {
      async writeText(value) {
        copied = value;
      }
    },
    documentRef: null
  });

  assert.deepEqual(result, { ok: true, method: "clipboard" });
  assert.equal(copied, "203.0.113.7");
});

test("copyText falls back to execCommand when the Clipboard API rejects", async () => {
  const { documentRef, helper, removed } = createDocument();

  const result = await copyText("2001:db8::1", {
    clipboard: {
      async writeText() {
        throw new Error("permission denied");
      }
    },
    documentRef
  });

  assert.deepEqual(result, { ok: true, method: "execCommand" });
  assert.equal(helper.value, "2001:db8::1");
  assert.equal(helper.attributes.readonly, "");
  assert.equal(helper.selected, true);
  assert.equal(removed.length, 1);
});

test("copyText reports a rejected fallback copy", async () => {
  const { documentRef, removed } = createDocument({ execResult: false });

  const result = await copyText("203.0.113.7", { clipboard: null, documentRef });

  assert.equal(result.ok, false);
  assert.equal(result.method, "execCommand");
  assert.equal(result.reason, "rejected");
  assert.equal(removed.length, 1);
});

test("copyText reports fallback exceptions and still cleans up", async () => {
  const { documentRef } = createDocument({ execThrows: true });

  const result = await copyText("203.0.113.7", { clipboard: null, documentRef });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "error");
});

test("copyText handles a missing document", async () => {
  const result = await copyText("203.0.113.7", { clipboard: null, documentRef: null });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "unavailable");
});

test("copyText rejects empty input", async () => {
  assert.equal((await copyText("")).reason, "empty");
  assert.equal((await copyText(null)).reason, "empty");
});

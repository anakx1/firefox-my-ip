"use strict";

import { copyText } from "./clipboard.js";
import {
  isRenderableResult,
  noticeFor,
  relativeTime,
  statusLabel,
  statusState
} from "./format.js";

const api = globalThis.browser ?? globalThis.chrome;

const REQUEST_TIMEOUT_MS = 12_000;
const CLOCK_TICK_MS = 10_000;
const COPY_FEEDBACK_MS = 1_500;

const els = {
  status: document.getElementById("status"),
  ipv4: document.getElementById("ipv4"),
  ipv6: document.getElementById("ipv6"),
  ipv6Row: document.getElementById("ipv6-row"),
  copyIpv4: document.getElementById("copy-ipv4"),
  copyIpv6: document.getElementById("copy-ipv6"),
  error: document.getElementById("error"),
  refresh: document.getElementById("refresh"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

const copyTimers = new WeakMap();

let currentResult = null;
let loading = false;
let clockTimer = null;

function setStatus(text, state) {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function setNotice(notice) {
  if (!notice) {
    els.error.hidden = true;
    els.error.textContent = "";
    delete els.error.dataset.kind;
    return;
  }

  els.error.textContent = notice.text;
  els.error.dataset.kind = notice.kind;
  els.error.hidden = false;
}

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function renderValue(element, button, value) {
  if (value) {
    element.textContent = value;
    element.classList.remove("is-empty");
    button.disabled = false;
  } else {
    element.textContent = "not available";
    element.classList.add("is-empty");
    button.disabled = true;
  }
}

function render(result) {
  currentResult = result;

  renderValue(els.ipv4, els.copyIpv4, result.ipv4);
  renderValue(els.ipv6, els.copyIpv6, result.ipv6);
  els.ipv6Row.hidden = !result.ipv6;

  const hasValues = Boolean(result.ipv4 || result.ipv6);
  els.updated.textContent = hasValues ? relativeTime(result.completedAt) : "";

  setStatus(statusLabel(result), statusState(result));
  setNotice(noticeFor(result));
}

function withTimeout(promise, timeoutMs, message) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

function unwrapResponse(response) {
  if (!response || typeof response !== "object") {
    throw new Error("The extension returned an unexpected response.");
  }

  if (response.ok === true) {
    if (!isRenderableResult(response.data)) {
      throw new Error("The extension returned an invalid result.");
    }
    return response.data;
  }

  if (response.ok === false) {
    const message =
      response.error && typeof response.error.message === "string"
        ? response.error.message
        : "The extension reported an unknown error.";
    throw new Error(message);
  }

  throw new Error("The extension returned an unexpected response.");
}

function showLoadFailure(error) {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Could not reach the extension background.";

  const hasValues = Boolean(currentResult?.ipv4 || currentResult?.ipv6);
  if (currentResult && hasValues) {
    // Keep the values visible, but say clearly that they are not fresh.
    setStatus("last known", "stale");
    setNotice({ kind: "stale", text: `${message} Showing the last known result.` });
    return;
  }

  renderValue(els.ipv4, els.copyIpv4, null);
  renderValue(els.ipv6, els.copyIpv6, null);
  els.ipv6Row.hidden = true;
  els.updated.textContent = "";
  setStatus("offline", "error");
  setNotice({ kind: "error", text: message });
}

async function load(force = false) {
  if (loading) return;

  loading = true;
  els.refresh.disabled = true;
  setStatus(force ? "refreshing…" : "checking…", "loading");

  try {
    const response = await withTimeout(
      api.runtime.sendMessage({ type: "ip:get", payload: { force } }),
      REQUEST_TIMEOUT_MS,
      "The extension background did not respond in time."
    );
    render(unwrapResponse(response));
  } catch (error) {
    showLoadFailure(error);
  } finally {
    loading = false;
    els.refresh.disabled = false;
  }
}

function flashButton(button, text, className) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  const original = button.dataset.label;

  const existing = copyTimers.get(button);
  if (existing) clearTimeout(existing);

  button.classList.remove("copied", "copy-error");
  button.textContent = text;
  button.classList.add(className);

  copyTimers.set(
    button,
    setTimeout(() => {
      button.textContent = original;
      button.classList.remove("copied", "copy-error");
      copyTimers.delete(button);
    }, COPY_FEEDBACK_MS)
  );
}

async function handleCopy(button, value, label) {
  if (!value) return;

  let result;
  try {
    result = await copyText(value);
  } catch {
    result = { ok: false };
  }

  if (result.ok) {
    flashButton(button, "Copied", "copied");
    announce(`${label} address copied to clipboard.`);
  } else {
    flashButton(button, "Copy failed", "copy-error");
    announce(`Could not copy the ${label} address. Select it and copy manually.`);
  }
}

els.refresh.addEventListener("click", () => {
  load(true);
});

els.copyIpv4.addEventListener("click", () => {
  handleCopy(els.copyIpv4, currentResult?.ipv4 ?? null, "IPv4");
});

els.copyIpv6.addEventListener("click", () => {
  handleCopy(els.copyIpv6, currentResult?.ipv6 ?? null, "IPv6");
});

function stopClock() {
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
}

function startClock() {
  stopClock();
  clockTimer = setInterval(() => {
    if (!currentResult) return;
    const hasValues = Boolean(currentResult.ipv4 || currentResult.ipv6);
    if (hasValues) els.updated.textContent = relativeTime(currentResult.completedAt);
  }, CLOCK_TICK_MS);
}

globalThis.addEventListener("pagehide", stopClock, { once: true });

startClock();
load(false);

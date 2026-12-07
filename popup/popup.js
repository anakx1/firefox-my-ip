"use strict";

const api = globalThis.browser ?? globalThis.chrome;

const els = {
  status: document.getElementById("status"),
  ipv4: document.getElementById("ipv4"),
  ipv6: document.getElementById("ipv6"),
  ipv6Row: document.getElementById("ipv6-row"),
  copyIpv4: document.getElementById("copy-ipv4"),
  copyIpv6: document.getElementById("copy-ipv6"),
  error: document.getElementById("error"),
  refresh: document.getElementById("refresh"),
  updated: document.getElementById("updated")
};

let rendering = false;

function setStatus(text, state) {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function renderValue(el, button, value) {
  if (value) {
    el.textContent = value;
    el.classList.remove("is-empty");
    button.disabled = false;
  } else {
    el.textContent = "not available";
    el.classList.add("is-empty");
    button.disabled = true;
  }
}

function relativeTime(timestamp) {
  if (!timestamp) return "";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 5) return "updated just now";
  if (seconds < 60) return `updated ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `updated ${minutes} min ago`;
  return `updated ${Math.round(minutes / 60)} h ago`;
}

function render(result) {
  rendering = false;
  els.refresh.disabled = false;
  renderValue(els.ipv4, els.copyIpv4, result?.ipv4);
  renderValue(els.ipv6, els.copyIpv6, result?.ipv6);
  els.ipv6Row.hidden = !result?.ipv6;
  els.updated.textContent = relativeTime(result?.fetchedAt);

  if (result?.error && !result.ipv4 && !result.ipv6) {
    els.error.textContent = result.error;
    els.error.hidden = false;
    setStatus("offline", "error");
  } else {
    els.error.hidden = true;
    setStatus(result?.ipv6 ? "IPv4 + IPv6" : "IPv4", "ok");
  }
}

async function load(force = false) {
  if (rendering) return;
  rendering = true;
  els.refresh.disabled = true;
  setStatus(force ? "refreshing…" : "checking…", "loading");
  els.error.hidden = true;

  try {
    const result = await api.runtime.sendMessage({ type: "get-ip", force });
    if (!result) throw new Error("No response from background script");
    render(result);
  } catch (error) {
    rendering = false;
    els.refresh.disabled = false;
    els.error.textContent = `Something went wrong: ${error.message}`;
    els.error.hidden = false;
    setStatus("error", "error");
  }
}

async function copy(text, button) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.select();
    document.execCommand("copy");
    helper.remove();
  }

  const original = button.textContent;
  button.textContent = "Copied";
  button.classList.add("copied");
  setTimeout(() => {
    button.textContent = original;
    button.classList.remove("copied");
  }, 1200);
}

els.refresh.addEventListener("click", () => load(true));

els.copyIpv4.addEventListener("click", () => {
  copy(els.ipv4.textContent, els.copyIpv4);
});

els.copyIpv6.addEventListener("click", () => {
  copy(els.ipv6.textContent, els.copyIpv6);
});

// Keep the "updated Xs ago" label honest while the popup stays open.
setInterval(() => {
  if (!els.updated.textContent) return;
  api.storage.local.get("lastResult").then(({ lastResult }) => {
    if (lastResult?.fetchedAt) els.updated.textContent = relativeTime(lastResult.fetchedAt);
  });
}, 10_000);

load();

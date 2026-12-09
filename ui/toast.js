"use strict";

import { createIcon } from "./icons.js";

const DEFAULT_DURATION_MS = 4_000;
const MAX_TOASTS = 4;

function ensureRegion() {
  let region = document.getElementById("toast-region");
  if (region) return region;
  region = document.createElement("div");
  region.id = "toast-region";
  region.className = "toast-region";
  region.setAttribute("aria-live", "polite");
  region.setAttribute("aria-relevant", "additions");
  document.body.append(region);
  return region;
}

export function showToast(message, { kind = "info", duration = DEFAULT_DURATION_MS } = {}) {
  if (!message || !document.body) return null;
  const region = ensureRegion();
  while (region.children.length >= MAX_TOASTS) region.firstElementChild?.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.dataset.kind = kind;
  toast.setAttribute("role", kind === "error" ? "alert" : "status");

  const icon = createIcon(kind === "error" ? "alert" : "check", { size: 16 });
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;

  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.append(createIcon("close", { size: 14 }));

  toast.append(icon, text, close);
  region.append(toast);

  let timer = null;
  const dismiss = () => {
    if (timer !== null) clearTimeout(timer);
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), 140);
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    if (duration > 0) timer = setTimeout(dismiss, duration);
  };
  close.addEventListener("click", dismiss);
  toast.addEventListener("mouseenter", () => {
    if (timer !== null) clearTimeout(timer);
  });
  toast.addEventListener("mouseleave", schedule);
  toast.addEventListener("focusin", () => {
    if (timer !== null) clearTimeout(timer);
  });
  toast.addEventListener("focusout", schedule);
  schedule();
  return toast;
}

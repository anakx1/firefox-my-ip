"use strict";

import { createIcon } from "./icons.js";

let activeDialog = null;

function ensureDialog() {
  if (activeDialog && activeDialog.isConnected) return activeDialog;
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog";
  dialog.setAttribute("aria-labelledby", "app-dialog-title");
  dialog.setAttribute("aria-describedby", "app-dialog-message");

  const form = document.createElement("form");
  form.method = "dialog";

  const head = document.createElement("div");
  head.className = "app-dialog-head";
  const iconWrap = document.createElement("span");
  iconWrap.className = "app-dialog-icon";
  const title = document.createElement("h2");
  title.id = "app-dialog-title";
  const message = document.createElement("p");
  message.id = "app-dialog-message";
  head.append(iconWrap, title);

  const actions = document.createElement("div");
  actions.className = "app-dialog-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button";
  cancel.textContent = "Cancel";
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "button primary";
  confirm.textContent = "Confirm";
  actions.append(cancel, confirm);

  form.append(head, message, actions);
  dialog.append(form);
  document.body.append(dialog);
  activeDialog = { dialog, iconWrap, title, message, cancel, confirm, resolve: null, returnFocus: null };

  cancel.addEventListener("click", () => settle(false));
  confirm.addEventListener("click", () => settle(true));
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    settle(false);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) settle(false);
  });

  return activeDialog;
}

function settle(value) {
  if (!activeDialog) return;
  const current = activeDialog;
  if (current.dialog.open) current.dialog.close(value ? "confirm" : "cancel");
  current.resolve?.(value);
  current.resolve = null;
  const returnFocus = current.returnFocus;
  current.returnFocus = null;
  if (returnFocus && typeof returnFocus.focus === "function") {
    setTimeout(() => returnFocus.focus(), 0);
  }
}

export function showConfirm({
  title = "Confirm action",
  message = "Are you sure?",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false
} = {}) {
  if (!document.body) return Promise.resolve(false);
  if (activeDialog?.dialog?.open) settle(false);

  const parts = ensureDialog();
  parts.title.textContent = title;
  parts.message.textContent = message;
  parts.cancel.textContent = cancelLabel;
  parts.confirm.textContent = confirmLabel;
  parts.confirm.className = danger ? "button danger" : "button primary";
  parts.iconWrap.replaceChildren(createIcon(danger ? "alert" : "check", { size: 20 }));
  parts.iconWrap.dataset.kind = danger ? "danger" : "info";
  parts.returnFocus = document.activeElement;

  if (typeof parts.dialog.showModal !== "function") {
    return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) === true);
  }

  const promise = new Promise((resolve) => {
    parts.resolve = resolve;
  });
  parts.dialog.showModal();
  setTimeout(() => parts.cancel.focus(), 0);
  return promise;
}

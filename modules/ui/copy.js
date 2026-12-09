"use strict";

import { copyText } from "../../popup/clipboard.js";
import { formatCopyValue } from "../settings/preferences.js";

export async function copyWithPreferences(value, {
  label = "",
  preferences = null
} = {}) {
  const text = formatCopyValue(value, preferences, label);
  if (!text) return { ok: false, reason: "empty" };
  try {
    return await copyText(text);
  } catch {
    return { ok: false, reason: "exception" };
  }
}

export function applyCopyButtonPreference(preferences, root = globalThis.document) {
  if (!root) return;
  const show = preferences?.copy?.showButtons !== false;
  for (const button of root.querySelectorAll("[data-copy-action]")) {
    button.hidden = !show;
  }
}

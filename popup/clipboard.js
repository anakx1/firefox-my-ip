"use strict";

/**
 * Copies text using the async Clipboard API and falls back to a hidden
 * textarea + execCommand. Success is only reported when the copy actually
 * succeeded; otherwise the caller gets a failure reason for user feedback.
 */
export async function copyText(
  text,
  { clipboard = globalThis.navigator?.clipboard, documentRef = globalThis.document } = {}
) {
  if (typeof text !== "string" || text.length === 0) {
    return { ok: false, method: "none", reason: "empty" };
  }

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return { ok: true, method: "clipboard" };
    } catch {
      // Permission denied or API unavailable; fall through to the legacy path.
    }
  }

  if (!documentRef || typeof documentRef.createElement !== "function" || !documentRef.body) {
    return { ok: false, method: "none", reason: "unavailable" };
  }

  let helper = null;
  try {
    helper = documentRef.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.top = "-1000px";
    helper.style.opacity = "0";
    documentRef.body.appendChild(helper);

    if (typeof helper.select === "function") helper.select();

    const executed =
      typeof documentRef.execCommand === "function" ? documentRef.execCommand("copy") : false;

    if (executed === true) return { ok: true, method: "execCommand" };
    return { ok: false, method: "execCommand", reason: "rejected" };
  } catch {
    return { ok: false, method: "execCommand", reason: "error" };
  } finally {
    if (helper && helper.parentNode) {
      helper.parentNode.removeChild(helper);
    }
  }
}

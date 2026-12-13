"use strict";

import { primaryAddress } from "../modules/settings/preferences.js";
import { readPreferences } from "../modules/settings/store.js";
import {
  COPY_CURRENT_IP_COMMAND,
  QUICK_LOOKUP_MENU_ID,
  buildNetworkToolsUrl,
  extractLookupTarget
} from "../modules/quick-actions/targets.js";

/**
 * Wires optional quick actions. Every API is feature-detected so Firefox
 * Android builds without contextMenus or commands remain usable.
 */
export function createQuickActions({
  api = globalThis.browser ?? globalThis.chrome,
  getResult,
  area = api?.storage?.local ?? null,
  clipboard = globalThis.navigator?.clipboard,
  onError = () => {}
} = {}) {
  function safeError(code, message) {
    return { code, message };
  }

  function createMenu() {
    if (!api?.contextMenus?.create) return;
    try {
      api.contextMenus.create(
        {
          id: QUICK_LOOKUP_MENU_ID,
          title: "Look up in My IP",
          contexts: ["link", "selection"]
        },
        () => {
          // A duplicate ID on restart is harmless; the existing menu is usable.
          void api.runtime?.lastError;
        }
      );
    } catch {
      // Context menus are optional and unsupported on some platforms.
    }
  }

  function ensureMenu() {
    if (!api?.contextMenus?.create) return;
    if (typeof api.contextMenus.removeAll !== "function") {
      createMenu();
      return;
    }

    let completed = false;
    const next = () => {
      if (completed) return;
      completed = true;
      createMenu();
    };
    try {
      const result = api.contextMenus.removeAll(next);
      if (result && typeof result.then === "function") result.then(next, next);
    } catch {
      next();
    }
  }

  async function openLookup(info) {
    const target = extractLookupTarget(info);
    if (!target || typeof api?.tabs?.create !== "function") return false;
    const url = buildNetworkToolsUrl(target, (path) => api.runtime?.getURL?.(path) ?? path);
    if (!url) return false;
    try {
      await api.tabs.create({ url });
      return true;
    } catch (error) {
      onError(safeError("QUICK_ACTION_ERROR", "The Network Tools page could not be opened."));
      return false;
    }
  }

  async function copyCurrentIp() {
    if (!clipboard || typeof clipboard.writeText !== "function") {
      return { copied: false, reason: "clipboard_unavailable" };
    }
    if (typeof getResult !== "function") {
      return { copied: false, reason: "unavailable" };
    }
    try {
      const output = await getResult({
        recordHistory: false,
        includeIntelligence: false
      });
      const preferences = await readPreferences({ area, onError: () => {} });
      const primary = primaryAddress(output?.result, preferences.preferredIp);
      if (!primary.address) return { copied: false, reason: "no_address" };
      await clipboard.writeText(primary.address);
      return { copied: true, address: primary.address };
    } catch {
      return { copied: false, reason: "copy_failed" };
    }
  }

  async function handleCommand(command) {
    if (command !== COPY_CURRENT_IP_COMMAND) return { handled: false };
    const result = await copyCurrentIp();
    if (!result.copied) {
      onError(
        safeError(
          "QUICK_ACTION_ERROR",
          result.reason === "clipboard_unavailable"
            ? "Clipboard access is unavailable; the shortcut did nothing."
            : "The current IP could not be copied."
        )
      );
    }
    return { handled: true, ...result };
  }

  function install() {
    if (api?.contextMenus?.create) {
      ensureMenu();
      api.runtime?.onInstalled?.addListener?.(ensureMenu);
      api.runtime?.onStartup?.addListener?.(ensureMenu);
      api.contextMenus?.onClicked?.addListener?.((info) => {
        if (info?.menuItemId !== QUICK_LOOKUP_MENU_ID) return;
        void openLookup(info);
      });
    }

    if (api?.commands?.onCommand?.addListener) {
      api.commands.onCommand.addListener((command) => {
        void handleCommand(command);
      });
    }
  }

  return {
    install,
    ensureMenu,
    openLookup,
    copyCurrentIp,
    handleCommand
  };
}

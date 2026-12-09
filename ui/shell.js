"use strict";

import { createIcon, NAV_ICONS } from "./icons.js";
import {
  applyStoredAppearance,
  readPreferencesState,
  subscribePreferences
} from "../modules/settings/store.js";
import { applyCopyButtonPreference } from "../modules/ui/copy.js";

const NAV_ITEMS = Object.freeze([
  { id: "overview", label: "Overview", href: "../dashboard/overview.html" },
  { id: "identity", label: "Network Identity", href: "../dashboard/identity.html" },
  { id: "diagnostics", label: "Diagnostics", href: "../diagnostics/diagnostics.html" },
  { id: "privacy", label: "Privacy", href: "../privacy/privacy.html" },
  { id: "history", label: "IP History", href: "../history/history.html" },
  { id: "tools", label: "Network Tools", href: "../network-tools/network-tools.html" },
  { id: "settings", label: "Settings", href: "../settings/settings.html" }
]);

function buildLink(item, active) {
  const link = document.createElement("a");
  link.className = "nav-link";
  link.href = item.href;
  link.dataset.nav = item.id;
  if (active) link.setAttribute("aria-current", "page");
  link.append(createIcon(NAV_ICONS[item.id] ?? "overview", { size: 17 }));
  const label = document.createElement("span");
  label.textContent = item.label;
  link.append(label);
  return link;
}

function installShell() {
  if (document.body.classList.contains("app-shell")) return;
  document.body.classList.add("app-shell");

  const page = document.body.dataset.page ?? "";
  const main = document.querySelector("main");
  if (main) {
    main.id = main.id || "main-content";
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
  }

  const skip = document.createElement("a");
  skip.className = "skip-link";
  skip.href = "#main-content";
  skip.textContent = "Skip to main content";

  const header = document.createElement("header");
  header.className = "app-header";

  const bar = document.createElement("div");
  bar.className = "app-bar";

  const brand = document.createElement("a");
  brand.className = "app-brand";
  brand.href = "../dashboard/overview.html";
  brand.setAttribute("aria-label", "My IP dashboard overview");
  const logo = document.createElement("img");
  logo.src = "../icons/ip-32.png";
  logo.width = 28;
  logo.height = 28;
  logo.alt = "";
  const brandText = document.createElement("span");
  brandText.textContent = "My IP";
  brand.append(logo, brandText);

  const nav = document.createElement("nav");
  nav.className = "app-nav";
  nav.setAttribute("aria-label", "Main navigation");
  for (const item of NAV_ITEMS) nav.append(buildLink(item, item.id === page));

  bar.append(brand, nav);
  header.append(bar);
  document.body.insertBefore(skip, document.body.firstChild);
  document.body.insertBefore(header, main ?? document.body.firstChild);
  if (main) header.after(main);
}

function applyPreferences(preferences) {
  applyStoredAppearance(preferences);
  applyCopyButtonPreference(preferences);
}

export async function initShell() {
  installShell();
  const { preferences } = await readPreferencesState();
  applyPreferences(preferences);
  globalThis.myIpShell = { preferences, ready: Promise.resolve(preferences) };
  subscribePreferences((next) => {
    applyPreferences(next);
    globalThis.myIpShell.preferences = next;
    globalThis.dispatchEvent(new CustomEvent("myip:preferences", { detail: next }));
  });
  return preferences;
}

export const shellReady = initShell();

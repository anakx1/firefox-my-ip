import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_NETWORK_LABELS,
  matchNetworkLabels,
  mergeNetworkLabels,
  networkLabelMatches,
  normalizeNetworkLabel,
  normalizeNetworkLabels
} from "../modules/labels/schema.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const settingsHtml = readFileSync(join(root, "settings/settings.html"), "utf8");
const settingsJs = readFileSync(join(root, "settings/settings.js"), "utf8");
const historyHtml = readFileSync(join(root, "history/history.html"), "utf8");
const historyJs = readFileSync(join(root, "history/history.js"), "utf8");
const popupHtml = readFileSync(join(root, "popup/popup.html"), "utf8");
const popupJs = readFileSync(join(root, "popup/popup.js"), "utf8");

const HOME = {
  id: "label-home",
  name: "Home",
  type: "asn",
  value: "AS64500"
};
const OFFICE = {
  id: "label-office",
  name: "Office",
  type: "prefix",
  value: "203.0.113.0/24"
};
const VPN = {
  id: "label-vpn",
  name: "VPN",
  type: "prefix",
  value: "2001:db8::/32"
};

test("labels normalize ASN and network-aligned IPv4/IPv6 prefixes", () => {
  assert.deepEqual(normalizeNetworkLabel({ ...HOME, value: "64500" }), HOME);
  assert.deepEqual(normalizeNetworkLabel({ ...OFFICE, value: "203.0.113.77/24" }), OFFICE);
  assert.deepEqual(normalizeNetworkLabel({ ...VPN, value: "2001:db8:1::1/32" }), VPN);
});

test("invalid labels and duplicates are dropped", () => {
  assert.equal(normalizeNetworkLabel({ ...HOME, id: "bad id", name: "Home" }), null);
  assert.equal(normalizeNetworkLabel({ ...HOME, name: "" }), null);
  assert.equal(normalizeNetworkLabel({ ...HOME, value: "AS0" }), null);
  assert.equal(normalizeNetworkLabel({ ...OFFICE, value: "203.0.113.1" }), null);
  assert.equal(normalizeNetworkLabel({ ...OFFICE, type: "hostname" }), null);

  assert.deepEqual(normalizeNetworkLabels([HOME, HOME, { ...HOME, id: "label-other" }]), [HOME]);
  assert.deepEqual(normalizeNetworkLabels([HOME, OFFICE, VPN]).map((label) => label.name), [
    "Home",
    "Office",
    "VPN"
  ]);
  assert.equal(normalizeNetworkLabels(null).length, 0);
});

test("label lists have a hard cap and merge without replacing existing IDs", () => {
  const labels = Array.from({ length: MAX_NETWORK_LABELS + 5 }, (_, index) => ({
    id: `label-${index}`,
    name: `Network ${index}`,
    type: "asn",
    value: `AS${1000 + index}`
  }));
  assert.equal(normalizeNetworkLabels(labels).length, MAX_NETWORK_LABELS);

  const merged = mergeNetworkLabels([HOME], [
    { ...HOME, name: "Changed" },
    OFFICE
  ]);
  assert.deepEqual(merged.map((label) => label.name), ["Home", "Office"]);
});

test("ASN and prefix matching follow the current values", () => {
  assert.equal(networkLabelMatches(HOME, { asn: "as64500" }), true);
  assert.equal(networkLabelMatches(HOME, { asn: "AS64501" }), false);
  assert.equal(networkLabelMatches(HOME, {}), false);

  assert.equal(networkLabelMatches(OFFICE, { ipv4: "203.0.113.200" }), true);
  assert.equal(networkLabelMatches(OFFICE, { ipv4: "203.0.114.1" }), false);
  assert.equal(networkLabelMatches(OFFICE, { ipv6: "203.0.113.200" }), false);
  assert.equal(networkLabelMatches(VPN, { ipv6: "2001:db8:ffff::1" }), true);
  assert.equal(networkLabelMatches(VPN, { ipv6: "2001:db9::1" }), false);

  assert.deepEqual(
    matchNetworkLabels([HOME, OFFICE, VPN], {
      ipv4: "203.0.113.7",
      ipv6: "2001:db8::1",
      asn: "AS64500"
    }).map((label) => label.name),
    ["Home", "Office", "VPN"]
  );
});

test("settings and popup expose label management and matching", () => {
  for (const id of [
    "network-labels-title",
    "label-name",
    "label-type",
    "label-value",
    "add-label",
    "label-status",
    "network-label-list"
  ]) {
    assert.match(settingsHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(settingsHtml, /Home, Office or VPN/);
  assert.match(settingsJs, /normalizeNetworkLabel/);
  assert.match(settingsJs, /networkLabels/);
  assert.match(popupHtml, /id="network-labels"/);
  assert.match(popupJs, /matchNetworkLabels/);
});

test("history shows labels and includes them in exports and imports", () => {
  for (const id of [
    "current-labels",
    "insights-title",
    "insights-summary",
    "weekly-changes",
    "weekly-note",
    "observed-ips",
    "history-timeline"
  ]) {
    assert.match(historyHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(historyHtml, /Labels/);
  assert.match(historyHtml, /gaps are not measured/i);
  assert.match(historyJs, /matchNetworkLabels/);
  assert.match(historyJs, /labels: networkLabels/);
  assert.match(historyJs, /mergeNetworkLabels/);
  assert.match(historyJs, /createElementNS/);
  assert.match(historyJs, /buildHistoryInsights/);
});

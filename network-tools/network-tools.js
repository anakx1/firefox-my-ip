"use strict";

import { isSameIp } from "../modules/ip/validation.js";
import { createNetwork } from "../modules/utils/network.js";
import { createDefaultProviders } from "../modules/intelligence/providers/index.js";
import { TOOL_MAX_RESPONSE_CHARS, getDnsProvider } from "../modules/network-tools/constants.js";
import { classifyAddress } from "../modules/network-tools/classify.js";
import { calculateSubnet } from "../modules/network-tools/subnet.js";
import { calculateCidr, breakdownSubnets } from "../modules/network-tools/cidr.js";
import { lookupIp } from "../modules/network-tools/lookup.js";
import { lookupDns, lookupReverseDns } from "../modules/network-tools/dns.js";
import { lookupRdap } from "../modules/network-tools/rdap.js";
import { parseEndpointInput, checkEndpoint } from "../modules/network-tools/endpoint.js";
import { readQuickActionPrefill } from "../modules/quick-actions/targets.js";
import {
  intelligenceProviderIds,
  dnsProviderId
} from "../modules/settings/preferences.js";
import { applyStoredAppearance, readPreferencesState, subscribePreferences } from "../modules/settings/store.js";
import { applyCopyButtonPreference, copyWithPreferences } from "../modules/ui/copy.js";
import { showToast } from "../ui/toast.js";
import {
  displayValue,
  formatDate,
  formatCidrSummary,
  formatClassificationSummary,
  formatDnsSummary,
  formatEndpointSummary,
  formatLookupSummary,
  formatRdapSummary,
  formatReverseSummary,
  formatSubnetSummary,
  formatTtl
} from "../modules/network-tools/format.js";

const api = globalThis.browser ?? globalThis.chrome;

const el = (id) => document.getElementById(id);

const els = {
  pageStatus: el("page-status"),
  search: el("tool-search"),
  clearSearch: el("clear-search"),
  toolNav: el("tool-nav"),
  noTools: el("no-tools"),
  live: el("live"),

  lookupCopy: el("lookup-copy"),
  currentCheck: el("current-check"),
  currentStatus: el("current-status"),
  currentError: el("current-error"),
  currentResult: el("current-result"),
  currentIpv4: el("current-ipv4"),
  currentIpv6: el("current-ipv6"),
  useCurrentIpv4: el("use-current-ipv4"),
  useCurrentIpv6: el("use-current-ipv6"),
  lookupForm: el("lookup-form"),
  lookupIp: el("lookup-ip"),
  lookupRun: el("lookup-run"),
  lookupStatus: el("lookup-status"),
  lookupError: el("lookup-error"),
  lookupResult: el("lookup-result"),
  lookupAddress: el("lookup-address"),
  lookupFamily: el("lookup-family"),
  lookupCountry: el("lookup-country"),
  lookupRegion: el("lookup-region"),
  lookupCity: el("lookup-city"),
  lookupIsp: el("lookup-isp"),
  lookupOrg: el("lookup-org"),
  lookupAsn: el("lookup-asn"),
  lookupAsnOrg: el("lookup-asn-org"),
  lookupNetworkRange: el("lookup-network-range"),
  lookupProvider: el("lookup-provider"),
  lookupRdapName: el("lookup-rdap-name"),
  lookupRdapHandle: el("lookup-rdap-handle"),
  lookupRdapRange: el("lookup-rdap-range"),
  lookupRdapOrg: el("lookup-rdap-org"),
  lookupRdapRegistered: el("lookup-rdap-registered"),
  lookupRdapChanged: el("lookup-rdap-changed"),
  lookupRdapStatus: el("lookup-rdap-status"),
  lookupNote: el("lookup-note"),

  subnetCopy: el("subnet-copy"),
  subnetForm: el("subnet-form"),
  subnetIp: el("subnet-ip"),
  subnetMask: el("subnet-mask"),
  subnetRun: el("subnet-run"),
  subnetStatus: el("subnet-status"),
  subnetError: el("subnet-error"),
  subnetResult: el("subnet-result"),
  subnetNetwork: el("subnet-network"),
  subnetBroadcast: el("subnet-broadcast"),
  subnetFirst: el("subnet-first"),
  subnetLast: el("subnet-last"),
  subnetTotal: el("subnet-total"),
  subnetUsable: el("subnet-usable"),
  subnetMaskValue: el("subnet-mask-value"),
  subnetWildcard: el("subnet-wildcard"),
  subnetCidr: el("subnet-cidr"),
  subnetNote: el("subnet-note"),

  cidrCopy: el("cidr-copy"),
  cidrForm: el("cidr-form"),
  cidrInput: el("cidr-input"),
  cidrBreakdownPrefix: el("cidr-breakdown-prefix"),
  cidrRun: el("cidr-run"),
  cidrStatus: el("cidr-status"),
  cidrError: el("cidr-error"),
  cidrResult: el("cidr-result"),
  cidrNetwork: el("cidr-network"),
  cidrRange: el("cidr-range"),
  cidrBroadcast: el("cidr-broadcast"),
  cidrPrefix: el("cidr-prefix"),
  cidrMask: el("cidr-mask"),
  cidrWildcard: el("cidr-wildcard"),
  cidrTotal: el("cidr-total"),
  cidrUsable: el("cidr-usable"),
  cidrBreakdown: el("cidr-breakdown"),
  cidrBreakdownSummary: el("cidr-breakdown-summary"),
  cidrBreakdownBody: el("cidr-breakdown-body"),
  cidrBreakdownNote: el("cidr-breakdown-note"),

  validatorCopy: el("validator-copy"),
  validatorForm: el("validator-form"),
  validatorIp: el("validator-ip"),
  validatorRun: el("validator-run"),
  validatorStatus: el("validator-status"),
  validatorError: el("validator-error"),
  validatorResult: el("validator-result"),
  validatorFamily: el("validator-family"),
  validatorCanonical: el("validator-canonical"),
  validatorClassification: el("validator-classification"),
  validatorReason: el("validator-reason"),
  validatorRange: el("validator-range"),

  dnsCopy: el("dns-copy"),
  dnsForm: el("dns-form"),
  dnsName: el("dns-name"),
  dnsType: el("dns-type"),
  dnsRun: el("dns-run"),
  dnsStatus: el("dns-status"),
  dnsError: el("dns-error"),
  dnsResult: el("dns-result"),
  dnsQuery: el("dns-query"),
  dnsProvider: el("dns-provider"),
  dnsRcode: el("dns-rcode"),
  dnsRecordCount: el("dns-record-count"),
  dnsRecords: el("dns-records"),
  dnsNoRecords: el("dns-no-records"),

  reverseCopy: el("reverse-copy"),
  reverseForm: el("reverse-form"),
  reverseIp: el("reverse-ip"),
  reverseRun: el("reverse-run"),
  reverseStatus: el("reverse-status"),
  reverseError: el("reverse-error"),
  reverseResult: el("reverse-result"),
  reverseIpValue: el("reverse-ip-value"),
  reverseQuery: el("reverse-query"),
  reverseProvider: el("reverse-provider"),
  reverseRcode: el("reverse-rcode"),
  reverseRecords: el("reverse-records"),
  reverseNoRecords: el("reverse-no-records"),

  rdapCopy: el("rdap-copy"),
  rdapForm: el("rdap-form"),
  rdapIp: el("rdap-ip"),
  rdapRun: el("rdap-run"),
  rdapStatus: el("rdap-status"),
  rdapError: el("rdap-error"),
  rdapResult: el("rdap-result"),
  rdapName: el("rdap-name"),
  rdapHandle: el("rdap-handle"),
  rdapRange: el("rdap-range"),
  rdapVersion: el("rdap-version"),
  rdapType: el("rdap-type"),
  rdapCountry: el("rdap-country"),
  rdapRegistered: el("rdap-registered"),
  rdapChanged: el("rdap-changed"),
  rdapStatusValue: el("rdap-status-value"),
  rdapOrg: el("rdap-org"),
  rdapAbuse: el("rdap-abuse"),
  rdapAsns: el("rdap-asns"),
  rdapCidrs: el("rdap-cidrs"),
  rdapSource: el("rdap-source"),

  endpointCopy: el("endpoint-copy"),
  endpointForm: el("endpoint-form"),
  endpointUrl: el("endpoint-url"),
  endpointMethod: el("endpoint-method"),
  endpointRun: el("endpoint-run"),
  endpointStatus: el("endpoint-status"),
  endpointError: el("endpoint-error"),
  endpointResult: el("endpoint-result"),
  endpointUrlValue: el("endpoint-url-value"),
  endpointHttp: el("endpoint-http"),
  endpointTime: el("endpoint-time"),
  endpointFinal: el("endpoint-final"),
  endpointRedirect: el("endpoint-redirect"),
  endpointContentType: el("endpoint-content-type"),
  endpointPermission: el("endpoint-permission"),
  endpointHeaders: el("endpoint-headers"),
  endpointNote: el("endpoint-note")
};

const network = createNetwork({ maxResponseChars: TOOL_MAX_RESPONSE_CHARS });
const providers = createDefaultProviders({ network });

let preferences = null;

function activeProviders() {
  const ids = new Set(intelligenceProviderIds(preferences?.intelligenceProvider));
  const selected = providers.filter((provider) => ids.has(provider.id));
  return selected.length > 0 ? selected : providers;
}

async function loadPreferences() {
  const state = await readPreferencesState();
  preferences = state.preferences;
  applyStoredAppearance(preferences);
  applyCopyButtonPreference(preferences);
  return preferences;
}

async function ensureDnsPermission() {
  const provider = getDnsProvider(dnsProviderId(preferences?.dnsProvider));
  if (provider.key !== "google" || !api?.permissions?.request) return provider;
  try {
    const granted = await api.permissions.request({
      origins: [new URL(provider.baseUrl).origin + "/*"]
    });
    if (!granted) {
      const error = new Error(
        "Permission for Google Public DNS was not granted. Choose Cloudflare in Settings or allow the permission."
      );
      error.code = "PERMISSION_DENIED";
      throw error;
    }
  } catch (error) {
    if (error?.code === "PERMISSION_DENIED") throw error;
    const wrapped = new Error("Google Public DNS permission could not be requested.");
    wrapped.code = "PERMISSION_DENIED";
    throw wrapped;
  }
  return provider;
}

let currentIps = { ipv4: null, ipv6: null };
let lastLookup = null;
let lastSubnet = null;
let lastCidr = null;
let lastBreakdown = null;
let lastValidation = null;
let lastDns = null;
let lastReverse = null;
let lastRdap = null;
let lastEndpoint = null;

function setText(element, value) {
  if (element) element.textContent = displayValue(value);
}

function setStatus(element, state, message) {
  if (!element) return;
  element.dataset.state = state;
  element.textContent = message;
  element.hidden = !message;
}

function setError(element, message) {
  if (!element) return;
  element.textContent = message ?? "";
  element.hidden = !message;
}

function setPageStatus(state, message) {
  setStatus(els.pageStatus, state, message);
}

function announce(message) {
  if (els.live) els.live.textContent = message;
}

function setButtonBusy(button, busy, busyText, idleText) {
  if (!button) return;
  button.disabled = busy;
  if (busy && busyText) button.textContent = busyText;
  if (!busy && idleText) button.textContent = idleText;
}

function setResultVisible(element, visible) {
  if (element) element.hidden = !visible;
}

const PREFILL_FIELDS = {
  lookup: "lookupIp",
  subnet: "subnetIp",
  cidr: "cidrInput",
  validator: "validatorIp",
  dns: "dnsName",
  reverse: "reverseIp",
  rdap: "rdapIp",
  endpoint: "endpointUrl"
};

const PREFILL_STATUS = {
  lookup: "lookupStatus",
  subnet: "subnetStatus",
  cidr: "cidrStatus",
  validator: "validatorStatus",
  dns: "dnsStatus",
  reverse: "reverseStatus",
  rdap: "rdapStatus",
  endpoint: "endpointStatus"
};

/**
 * Fills the requested tool from a context-menu action. This only sets form
 * values; it never submits a request, so no network call starts until the user
 * explicitly presses the tool's action button.
 */
function applyQuickActionPrefill(prefill) {
  const field = PREFILL_FIELDS[prefill?.tool];
  const input = field ? els[field] : null;
  if (!input) return false;

  input.value = prefill.value;
  if (prefill.tool === "subnet" && prefill.value.includes("/")) {
    const [address, prefix] = prefill.value.split("/", 2);
    input.value = address;
    els.subnetMask.value = `/${prefix}`;
  }

  const status = els[PREFILL_STATUS[prefill.tool]];
  setStatus(
    status,
    "idle",
    "Value filled in from the context menu. Nothing has been sent; review it, then run the tool."
  );
  setPageStatus("idle", "Value ready — nothing sent");
  announce("Value filled in. Nothing has been sent.");
  input.focus();
  return true;
}

function clearChildren(element) {
  if (element) element.replaceChildren();
}

function listItem(type, data, ttl) {
  const li = document.createElement("li");
  if (type) {
    const badge = document.createElement("span");
    badge.className = "record-type";
    badge.textContent = type;
    li.append(badge, document.createTextNode(" "));
  }
  li.append(document.createTextNode(data));
  if (ttl !== undefined && ttl !== null) {
    li.append(document.createTextNode(` — TTL ${formatTtl(ttl)}`));
  }
  return li;
}

function copyTimerKey(button) {
  return button;
}

const copyTimers = new WeakMap();

async function copyResult(button, value, label) {
  if (!value) {
    announce(`No ${label} is available to copy.`);
    return;
  }

  const result = await copyWithPreferences(value, { label, preferences });
  const previous = button.textContent;
  const timerKey = copyTimerKey(button);
  const existing = copyTimers.get(timerKey);
  if (existing) clearTimeout(existing);

  if (result.ok) {
    button.textContent = "Copied";
    announce(`${label} copied to clipboard.`);
    showToast(`${label} copied`, { kind: "success" });
  } else {
    button.textContent = "Copy failed";
    announce(`Could not copy the ${label}. Select the result and copy it manually.`);
    showToast(`Could not copy the ${label}`, { kind: "error" });
  }

  copyTimers.set(timerKey, setTimeout(() => {
    button.textContent = previous;
    copyTimers.delete(timerKey);
  }, 1_800));
}

function showError(errorElement, error, fallback) {
  const message = error?.message ?? fallback ?? "The operation failed.";
  setError(errorElement, message);
  setPageStatus("error", "Action failed");
  announce(message);
}

function showLoaded(errorElement) {
  setError(errorElement, "");
}

function sourceName(provider) {
  return provider?.name ?? "Not available";
}

function lookupNote(result) {
  const notes = [];
  if (result.intelligence?.status !== "ok") {
    const first = result.intelligence?.errors?.[0];
    notes.push(first ? `Location lookup failed: ${first.message}` : "Location lookup failed.");
  } else if ((result.intelligence?.errors?.length ?? 0) > 0) {
    notes.push("A fallback provider supplied the location data after an earlier provider failure.");
  }
  if (!result.rdap?.ok) {
    notes.push(`RDAP unavailable: ${result.rdap?.error?.message ?? "no registration data"}.`);
  }
  if (currentIps.ipv4 && isSameIp(result.ip, currentIps.ipv4)) {
    notes.push("This address matches your current IPv4 address.");
  } else if (currentIps.ipv6 && isSameIp(result.ip, currentIps.ipv6)) {
    notes.push("This address matches your current IPv6 address.");
  } else if (currentIps.ipv4 || currentIps.ipv6) {
    notes.push("This is an arbitrary lookup; it is not your current address.");
  }
  return notes.join(" ");
}

function renderLookup(result) {
  const data = result.intelligence?.data ?? {};
  const rdap = result.rdap?.ok ? result.rdap.data : null;

  setText(els.lookupAddress, result.ip);
  setText(els.lookupFamily, result.family);
  setText(els.lookupCountry, data.country);
  setText(els.lookupRegion, data.region);
  setText(els.lookupCity, data.city);
  setText(els.lookupIsp, data.isp);
  setText(els.lookupOrg, data.organization);
  setText(els.lookupAsn, data.asn);
  setText(els.lookupAsnOrg, data.asnOrganization);
  setText(els.lookupNetworkRange, rdap?.range);
  setText(els.lookupProvider, sourceName(result.intelligence?.provider));

  setText(els.lookupRdapName, rdap?.name);
  setText(els.lookupRdapHandle, rdap?.handle);
  setText(els.lookupRdapRange, rdap?.range);
  setText(els.lookupRdapOrg, rdap?.organization);
  setText(els.lookupRdapRegistered, formatDate(rdap?.registrationDate));
  setText(els.lookupRdapChanged, formatDate(rdap?.lastChangedDate));
  setText(els.lookupRdapStatus, rdap?.status);

  els.lookupNote.textContent = lookupNote(result);
  setResultVisible(els.lookupResult, true);
  els.lookupCopy.disabled = false;
  lastLookup = result;
}

async function runLookup(value) {
  const ip = String(value ?? "").trim();
  if (ip === "") {
    showError(els.lookupError, null, "Enter an IPv4 or IPv6 address.");
    return;
  }

  showLoaded(els.lookupError);
  setResultVisible(els.lookupResult, false);
  els.lookupCopy.disabled = true;
  lastLookup = null;
  setButtonBusy(els.lookupRun, true, "Looking up…", "Look up IP");
  setStatus(els.lookupStatus, "loading", "Looking up address and RDAP registration…");
  setPageStatus("loading", "Looking up…");

  try {
    const result = await lookupIp({ ip, providers: activeProviders() });
    if (!result.ok) {
      showError(els.lookupError, result.error);
      setStatus(els.lookupStatus, "error", "No usable result");
      return;
    }

    renderLookup(result);
    const partial = result.intelligence?.status !== "ok" || !result.rdap?.ok;
    setStatus(els.lookupStatus, partial ? "warning" : "ok", partial ? "Lookup completed with missing data" : "Lookup complete");
    setPageStatus(partial ? "warning" : "ok", partial ? "Partial result" : "Lookup complete");
  } catch (error) {
    showError(els.lookupError, error);
    setStatus(els.lookupStatus, "error", "Lookup failed");
  } finally {
    setButtonBusy(els.lookupRun, false, null, "Look up IP");
  }
}

async function checkCurrentIp() {
  showLoaded(els.currentError);
  setResultVisible(els.currentResult, false);
  els.useCurrentIpv4.disabled = true;
  els.useCurrentIpv6.disabled = true;
  setButtonBusy(els.currentCheck, true, "Checking…", "Check my current IP");
  setStatus(els.currentStatus, "loading", "Checking the extension's current IP result…");
  setPageStatus("loading", "Checking current IP…");

  try {
    if (!api?.runtime?.sendMessage) throw new Error("The extension runtime is unavailable.");
    const response = await api.runtime.sendMessage({
      type: "ip:get",
      payload: {
        recordHistory: false,
        includeIntelligence: false
      }
    });
    if (!response?.ok) {
      throw new Error(response?.error?.message ?? "The current-IP request failed.");
    }

    const result = response.data ?? {};
    currentIps = {
      ipv4: result.ipv4 ?? null,
      ipv6: result.ipv6 ?? null
    };

    setText(els.currentIpv4, currentIps.ipv4);
    setText(els.currentIpv6, currentIps.ipv6);
    els.useCurrentIpv4.disabled = !currentIps.ipv4;
    els.useCurrentIpv6.disabled = !currentIps.ipv6;
    setResultVisible(els.currentResult, true);

    if (!currentIps.ipv4 && !currentIps.ipv6) {
      setStatus(els.currentStatus, "error", "No public address was returned");
      setPageStatus("error", "No current address");
    } else if (result.status && result.status !== "ok") {
      setStatus(els.currentStatus, "warning", "Current IP returned with provider errors");
      setPageStatus("warning", "Partial current IP");
    } else {
      setStatus(els.currentStatus, "ok", "Current IP loaded");
      setPageStatus("ok", "Current IP loaded");
    }
  } catch (error) {
    showError(els.currentError, error);
    setStatus(els.currentStatus, "error", "Current IP failed");
  } finally {
    setButtonBusy(els.currentCheck, false, null, "Check my current IP");
  }
}

function renderSubnet(result) {
  setText(els.subnetNetwork, result.networkAddress);
  setText(els.subnetBroadcast, result.broadcastAddress);
  setText(els.subnetFirst, result.firstUsable);
  setText(els.subnetLast, result.lastUsable);
  setText(els.subnetTotal, result.totalAddresses.toLocaleString());
  setText(els.subnetUsable, result.usableAddresses.toLocaleString());
  setText(els.subnetMaskValue, result.subnetMask);
  setText(els.subnetWildcard, result.wildcardMask);
  setText(els.subnetCidr, result.cidr);
  els.subnetNote.textContent = (result.notes ?? []).join(" ");
  els.subnetNote.hidden = (result.notes ?? []).length === 0;
  setResultVisible(els.subnetResult, true);
  els.subnetCopy.disabled = false;
  lastSubnet = result;
}

async function submitSubnet(event) {
  event.preventDefault();
  showLoaded(els.subnetError);
  setResultVisible(els.subnetResult, false);
  els.subnetCopy.disabled = true;
  lastSubnet = null;
  setButtonBusy(els.subnetRun, true, "Calculating…", "Calculate subnet");
  setStatus(els.subnetStatus, "loading", "Validating the address and mask…");
  setPageStatus("loading", "Calculating subnet…");

  const result = calculateSubnet({ ip: els.subnetIp.value, mask: els.subnetMask.value });
  if (!result.ok) {
    showError(els.subnetError, result.error);
    setStatus(els.subnetStatus, "error", "Calculation failed");
  } else {
    renderSubnet(result);
    setStatus(els.subnetStatus, "ok", "Subnet calculated");
    setPageStatus("ok", "Subnet calculated");
  }
  setButtonBusy(els.subnetRun, false, null, "Calculate subnet");
}

function renderCidr(result, breakdown) {
  setText(els.cidrNetwork, result.networkAddress);
  setText(els.cidrRange, `${result.firstUsable} - ${result.lastUsable}`);
  setText(els.cidrBroadcast, result.broadcastAddress);
  setText(els.cidrPrefix, `/${result.prefix}`);
  setText(els.cidrMask, result.subnetMask);
  setText(els.cidrWildcard, result.wildcardMask);
  setText(els.cidrTotal, result.totalAddresses.toLocaleString());
  setText(els.cidrUsable, result.usableAddresses.toLocaleString());
  setResultVisible(els.cidrResult, true);
  els.cidrCopy.disabled = false;
  lastCidr = result;
  lastBreakdown = breakdown?.ok ? breakdown : null;

  clearChildren(els.cidrBreakdownBody);
  if (!breakdown?.ok) {
    els.cidrBreakdown.hidden = true;
    els.cidrBreakdownNote.hidden = true;
    return;
  }

  els.cidrBreakdown.hidden = false;
  els.cidrBreakdownSummary.textContent = `Subnet breakdown: /${breakdown.targetPrefix} · ${breakdown.totalSubnets.toLocaleString()} subnet${breakdown.totalSubnets === 1 ? "" : "s"} · showing ${breakdown.shown}`;
  for (const row of breakdown.rows) {
    const tr = document.createElement("tr");
    for (const value of [
      row.index,
      row.cidr,
      `${row.firstUsable} - ${row.lastUsable}`,
      row.usableAddresses.toLocaleString()
    ]) {
      const td = document.createElement("td");
      td.textContent = String(value);
      tr.append(td);
    }
    els.cidrBreakdownBody.append(tr);
  }
  els.cidrBreakdownNote.hidden = !breakdown.truncated;
  els.cidrBreakdownNote.textContent = breakdown.truncated
    ? `Only the first ${breakdown.shown} of ${breakdown.totalSubnets.toLocaleString()} subnets are shown.`
    : "";
}

async function submitCidr(event) {
  event.preventDefault();
  showLoaded(els.cidrError);
  setResultVisible(els.cidrResult, false);
  els.cidrBreakdown.hidden = true;
  els.cidrCopy.disabled = true;
  lastCidr = null;
  lastBreakdown = null;
  setButtonBusy(els.cidrRun, true, "Calculating…", "Calculate CIDR");
  setStatus(els.cidrStatus, "loading", "Validating the CIDR block…");
  setPageStatus("loading", "Calculating CIDR…");

  const result = calculateCidr(els.cidrInput.value);
  if (!result.ok) {
    showError(els.cidrError, result.error);
    setStatus(els.cidrStatus, "error", "Calculation failed");
    setButtonBusy(els.cidrRun, false, null, "Calculate CIDR");
    return;
  }

  let breakdown = null;
  const target = els.cidrBreakdownPrefix.value.trim();
  if (target !== "") {
    breakdown = breakdownSubnets({ cidr: result.input, targetPrefix: target });
    if (!breakdown.ok) {
      showError(els.cidrError, breakdown.error);
      setStatus(els.cidrStatus, "error", "Breakdown failed");
      setButtonBusy(els.cidrRun, false, null, "Calculate CIDR");
      return;
    }
  }

  renderCidr(result, breakdown);
  setStatus(els.cidrStatus, "ok", "CIDR calculated");
  setPageStatus("ok", "CIDR calculated");
  setButtonBusy(els.cidrRun, false, null, "Calculate CIDR");
}

async function submitValidator(event) {
  event.preventDefault();
  showLoaded(els.validatorError);
  setResultVisible(els.validatorResult, false);
  els.validatorCopy.disabled = true;
  lastValidation = null;
  setButtonBusy(els.validatorRun, true, "Validating…", "Validate address");
  setStatus(els.validatorStatus, "loading", "Checking syntax and classification…");
  setPageStatus("loading", "Validating address…");

  const result = classifyAddress(els.validatorIp.value);
  if (!result.valid) {
    showError(els.validatorError, null, result.reason);
    setStatus(els.validatorStatus, "error", "Invalid address");
  } else {
    setText(els.validatorFamily, result.family);
    setText(els.validatorCanonical, result.canonical);
    setText(els.validatorClassification, result.label);
    setText(els.validatorReason, result.reason);
    setText(els.validatorRange, result.range);
    setResultVisible(els.validatorResult, true);
    els.validatorCopy.disabled = false;
    lastValidation = result;
    setStatus(els.validatorStatus, "ok", `${result.label} address`);
    setPageStatus("ok", "Address classified");
  }
  setButtonBusy(els.validatorRun, false, null, "Validate address");
}

function renderDns(result) {
  clearChildren(els.dnsRecords);
  setText(els.dnsQuery, `${result.query?.name ?? ""} ${result.query?.type ?? ""}`.trim());
  setText(els.dnsProvider, result.provider?.name);
  setText(els.dnsRcode, result.rcode);
  setText(els.dnsRecordCount, result.records.length);
  for (const record of result.records) {
    els.dnsRecords.append(listItem(record.type, record.data, record.ttl));
  }
  els.dnsNoRecords.hidden = !result.noRecords;
  setResultVisible(els.dnsResult, true);
  els.dnsCopy.disabled = false;
  lastDns = result;
}

async function submitDns(event) {
  event.preventDefault();
  showLoaded(els.dnsError);
  setResultVisible(els.dnsResult, false);
  els.dnsCopy.disabled = true;
  lastDns = null;
  let provider;
  try {
    provider = await ensureDnsPermission();
  } catch (error) {
    showError(els.dnsError, error);
    setStatus(els.dnsStatus, "error", "DNS permission required");
    return;
  }
  setButtonBusy(els.dnsRun, true, "Querying…", "Look up DNS");
  setStatus(els.dnsStatus, "loading", `Querying ${provider.name}…`);
  setPageStatus("loading", "Querying DNS…");

  const result = await lookupDns({
    name: els.dnsName.value,
    type: els.dnsType.value,
    providerId: provider.key
  });

  if (!result.ok) {
    showError(els.dnsError, result.error);
    setStatus(els.dnsStatus, "error", "DNS lookup failed");
  } else {
    renderDns(result);
    setStatus(els.dnsStatus, result.noRecords ? "warning" : "ok", result.noRecords ? "No records returned" : "DNS lookup complete");
    setPageStatus(result.noRecords ? "warning" : "ok", result.noRecords ? "No DNS records" : "DNS lookup complete");
  }
  setButtonBusy(els.dnsRun, false, null, "Look up DNS");
}

function renderReverse(result) {
  clearChildren(els.reverseRecords);
  setText(els.reverseIpValue, result.ip);
  setText(els.reverseQuery, result.reverseName);
  setText(els.reverseProvider, result.provider?.name);
  setText(els.reverseRcode, result.rcode);
  for (const record of result.records) {
    els.reverseRecords.append(listItem(record.type, record.data, record.ttl));
  }
  els.reverseNoRecords.hidden = result.records.length > 0;
  setResultVisible(els.reverseResult, true);
  els.reverseCopy.disabled = false;
  lastReverse = result;
}

async function submitReverse(event) {
  event.preventDefault();
  showLoaded(els.reverseError);
  setResultVisible(els.reverseResult, false);
  els.reverseCopy.disabled = true;
  lastReverse = null;
  let provider;
  try {
    provider = await ensureDnsPermission();
  } catch (error) {
    showError(els.reverseError, error);
    setStatus(els.reverseStatus, "error", "DNS permission required");
    return;
  }
  setButtonBusy(els.reverseRun, true, "Querying…", "Look up PTR");
  setStatus(els.reverseStatus, "loading", `Looking up the PTR record via ${provider.name}…`);
  setPageStatus("loading", "Querying reverse DNS…");

  const result = await lookupReverseDns({
    ip: els.reverseIp.value,
    providerId: provider.key
  });
  if (!result.ok) {
    showError(els.reverseError, result.error);
    setStatus(els.reverseStatus, "error", "Reverse DNS failed");
  } else {
    renderReverse(result);
    setStatus(els.reverseStatus, result.records.length > 0 ? "ok" : "warning", result.records.length > 0 ? "PTR lookup complete" : "No PTR records");
    setPageStatus(result.records.length > 0 ? "ok" : "warning", result.records.length > 0 ? "Reverse DNS complete" : "No PTR records");
  }
  setButtonBusy(els.reverseRun, false, null, "Look up PTR");
}

function renderRdap(result) {
  const data = result.data;
  setText(els.rdapName, data.name);
  setText(els.rdapHandle, data.handle);
  setText(els.rdapRange, data.range);
  setText(els.rdapVersion, data.ipVersion);
  setText(els.rdapType, data.type);
  setText(els.rdapCountry, data.country);
  setText(els.rdapRegistered, formatDate(data.registrationDate));
  setText(els.rdapChanged, formatDate(data.lastChangedDate));
  setText(els.rdapStatusValue, data.status);
  setText(els.rdapOrg, data.organization);
  setText(els.rdapAbuse, data.abuseEmail);
  setText(els.rdapAsns, data.asns);
  setText(els.rdapCidrs, data.cidrs.map((item) => item.cidr));
  const source = [result.provider?.name, result.finalUrl].filter(Boolean).join(" — ");
  setText(els.rdapSource, source);
  setResultVisible(els.rdapResult, true);
  els.rdapCopy.disabled = false;
  lastRdap = result;
}

async function submitRdap(event) {
  event.preventDefault();
  showLoaded(els.rdapError);
  setResultVisible(els.rdapResult, false);
  els.rdapCopy.disabled = true;
  lastRdap = null;
  setButtonBusy(els.rdapRun, true, "Looking up…", "Look up RDAP");
  setStatus(els.rdapStatus, "loading", "Querying RDAP…");
  setPageStatus("loading", "Querying RDAP…");

  const result = await lookupRdap({ ip: els.rdapIp.value });
  if (!result.ok) {
    showError(els.rdapError, result.error);
    setStatus(els.rdapStatus, "error", "RDAP lookup failed");
  } else {
    renderRdap(result);
    setStatus(els.rdapStatus, "ok", "RDAP lookup complete");
    setPageStatus("ok", "RDAP lookup complete");
  }
  setButtonBusy(els.rdapRun, false, null, "Look up RDAP");
}

function yesNo(value) {
  return value ? "Yes" : "No";
}

function renderEndpoint(result) {
  setText(els.endpointUrlValue, result.url);
  setText(els.endpointHttp, `${result.httpStatus} ${result.statusText ?? ""}`.trim());
  setText(els.endpointTime, `${result.elapsedMs} ms`);
  setText(els.endpointFinal, result.finalUrl);
  setText(els.endpointRedirect, yesNo(result.redirected));
  setText(els.endpointContentType, result.headers?.["content-type"]);
  setText(els.endpointPermission, result.permissionPattern);
  const headerLines = Object.entries(result.headers ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}: ${value}`);
  els.endpointHeaders.textContent = headerLines.length > 0 ? headerLines.join("\n") : "No readable response headers.";
  els.endpointNote.textContent = result.suggestGet
    ? `${result.note} This endpoint rejected HEAD; try the GET method.`
    : result.note;
  setResultVisible(els.endpointResult, true);
  els.endpointCopy.disabled = false;
  lastEndpoint = result;
}

async function submitEndpoint(event) {
  event.preventDefault();
  showLoaded(els.endpointError);
  setResultVisible(els.endpointResult, false);
  els.endpointCopy.disabled = true;
  lastEndpoint = null;

  const parsed = parseEndpointInput(els.endpointUrl.value);
  if (!parsed.ok) {
    showError(els.endpointError, parsed.error);
    return;
  }

  setButtonBusy(els.endpointRun, true, "Checking…", "Check endpoint");
  setStatus(els.endpointStatus, "loading", "Requesting host permission…");
  setPageStatus("loading", "Checking endpoint…");

  try {
    if (!api?.permissions?.request) {
      throw new Error("The permissions API is unavailable.");
    }

    // This call must remain in the user-gesture path. Parsing above is sync.
    const granted = await api.permissions.request({ origins: [parsed.permissionPattern] });
    if (!granted) {
      const error = new Error(`Host permission for ${parsed.permissionPattern} was not granted.`);
      error.code = "PERMISSION_DENIED";
      throw error;
    }

    setStatus(els.endpointStatus, "loading", "Sending the HTTPS request…");
    const result = await checkEndpoint({
      url: parsed.url,
      method: els.endpointMethod.value
    });

    if (!result.ok) {
      showError(els.endpointError, result.error);
      setStatus(els.endpointStatus, "error", "Endpoint check failed");
      return;
    }

    renderEndpoint(result);
    const httpState = result.httpStatus >= 200 && result.httpStatus < 400 ? "ok" : "warning";
    setStatus(els.endpointStatus, httpState, `HTTP ${result.httpStatus} received`);
    setPageStatus(httpState, "Endpoint response received");
  } catch (error) {
    showError(els.endpointError, {
      message: error?.code === "PERMISSION_DENIED"
        ? error.message
        : "The endpoint check could not run. Check the URL, host permission and network."
    });
    setStatus(els.endpointStatus, "error", "Endpoint check failed");
  } finally {
    setButtonBusy(els.endpointRun, false, null, "Check endpoint");
  }
}

function setupSearch() {
  const tools = [...els.toolNav.querySelectorAll(".tool-tab")];
  const panels = [...document.querySelectorAll("[data-tool-panel]")];

  els.toolNav.setAttribute("role", "tablist");
  els.toolNav.setAttribute("aria-orientation", "horizontal");
  for (const button of tools) {
    const id = button.dataset.tool;
    button.id = `tool-tab-${id}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `tool-${id}`);
    button.setAttribute("aria-selected", "false");
    button.tabIndex = -1;
  }
  for (const panel of panels) {
    const id = panel.dataset.toolPanel;
    panel.id = `tool-${id}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `tool-tab-${id}`);
    const heading = panel.querySelector("h2");
    if (heading && !heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  }

  function selectTool(id, updateLocation = true, focus = false) {
    const button = tools.find((item) => item.dataset.tool === id && !item.hidden);
    if (!button) return;
    for (const item of tools) {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", active ? "true" : "false");
      item.tabIndex = active ? 0 : -1;
    }
    for (const panel of panels) panel.hidden = panel.dataset.toolPanel !== id;
    if (updateLocation && globalThis.location) {
      globalThis.history?.replaceState?.(null, "", `#${id}`);
    }
    if (focus) button.focus();
  }

  function applyFilter() {
    const query = els.search.value.trim().toLowerCase();
    let visible = 0;
    for (const button of tools) {
      const haystack = `${button.textContent} ${button.dataset.keywords ?? ""}`.toLowerCase();
      const show = query === "" || haystack.includes(query);
      button.hidden = !show;
      if (show) visible += 1;
    }

    els.noTools.hidden = visible > 0;
    if (visible === 0) {
      for (const panel of panels) panel.hidden = true;
      return;
    }

    const active = tools.find((button) => button.classList.contains("is-active") && !button.hidden);
    if (!active) {
      const first = tools.find((button) => !button.hidden);
      if (first) selectTool(first.dataset.tool, false);
    } else {
      const activePanel = panels.find((panel) => panel.dataset.toolPanel === active.dataset.tool);
      if (activePanel?.hidden) selectTool(active.dataset.tool, false);
    }
  }

  for (const button of tools) {
    button.addEventListener("click", () => {
      selectTool(button.dataset.tool);
      button.focus();
    });
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const visibleTools = tools.filter((item) => !item.hidden);
      const current = visibleTools.indexOf(button);
      if (current < 0 || visibleTools.length === 0) return;
      let next = current;
      if (event.key === "Home") next = 0;
      else if (event.key === "End") next = visibleTools.length - 1;
      else if (event.key === "ArrowRight") next = (current + 1) % visibleTools.length;
      else if (event.key === "ArrowLeft") next = (current - 1 + visibleTools.length) % visibleTools.length;
      selectTool(visibleTools[next].dataset.tool, true, true);
    });
  }

  els.search.addEventListener("input", applyFilter);
  els.clearSearch.addEventListener("click", () => {
    els.search.value = "";
    applyFilter();
    els.search.focus();
  });

  globalThis.addEventListener("hashchange", () => {
    const id = globalThis.location?.hash?.replace(/^#/, "");
    if (id) selectTool(id, false);
  });

  const initial = globalThis.location?.hash?.replace(/^#/, "");
  if (initial && tools.some((button) => button.dataset.tool === initial)) {
    selectTool(initial, false);
  } else {
    selectTool("lookup", false);
  }

  const prefill = readQuickActionPrefill(globalThis.location?.search);
  if (prefill) {
    selectTool(prefill.tool, false);
    applyQuickActionPrefill(prefill);
  }
}

function setupHandlers() {
  els.currentCheck.addEventListener("click", checkCurrentIp);
  els.useCurrentIpv4.addEventListener("click", () => {
    els.lookupIp.value = currentIps.ipv4 ?? "";
    runLookup(currentIps.ipv4);
  });
  els.useCurrentIpv6.addEventListener("click", () => {
    els.lookupIp.value = currentIps.ipv6 ?? "";
    runLookup(currentIps.ipv6);
  });

  els.lookupForm.addEventListener("submit", (event) => {
    event.preventDefault();
    runLookup(els.lookupIp.value);
  });
  els.subnetForm.addEventListener("submit", submitSubnet);
  els.cidrForm.addEventListener("submit", submitCidr);
  els.validatorForm.addEventListener("submit", submitValidator);
  els.dnsForm.addEventListener("submit", submitDns);
  els.reverseForm.addEventListener("submit", submitReverse);
  els.rdapForm.addEventListener("submit", submitRdap);
  els.endpointForm.addEventListener("submit", submitEndpoint);

  els.lookupCopy.addEventListener("click", () => {
    copyResult(els.lookupCopy, lastLookup ? formatLookupSummary(lastLookup) : "", "IP lookup result");
  });
  els.subnetCopy.addEventListener("click", () => {
    copyResult(els.subnetCopy, lastSubnet ? formatSubnetSummary(lastSubnet) : "", "subnet result");
  });
  els.cidrCopy.addEventListener("click", () => {
    copyResult(els.cidrCopy, lastCidr ? formatCidrSummary(lastCidr, lastBreakdown) : "", "CIDR result");
  });
  els.validatorCopy.addEventListener("click", () => {
    copyResult(els.validatorCopy, lastValidation ? formatClassificationSummary(lastValidation) : "", "IP classification");
  });
  els.dnsCopy.addEventListener("click", () => {
    copyResult(els.dnsCopy, lastDns ? formatDnsSummary(lastDns) : "", "DNS result");
  });
  els.reverseCopy.addEventListener("click", () => {
    copyResult(els.reverseCopy, lastReverse ? formatReverseSummary(lastReverse) : "", "reverse DNS result");
  });
  els.rdapCopy.addEventListener("click", () => {
    copyResult(els.rdapCopy, lastRdap ? formatRdapSummary(lastRdap.data) : "", "RDAP result");
  });
  els.endpointCopy.addEventListener("click", () => {
    copyResult(els.endpointCopy, lastEndpoint ? formatEndpointSummary(lastEndpoint) : "", "endpoint result");
  });
}

setupSearch();
setupHandlers();
void loadPreferences();
subscribePreferences((next) => {
  preferences = next;
  applyStoredAppearance(next);
  applyCopyButtonPreference(next);
});

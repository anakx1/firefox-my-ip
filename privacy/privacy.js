"use strict";

import { readBaseline, saveBaseline, clearBaseline } from "../modules/privacy/baseline.js";
import {
  formatCandidate,
  formatCandidateTypeCounts,
  formatProviderAttribution,
  formatResolver,
  formatRiskScore,
  privacyOverallLabel,
  privacyStatusLabel,
  privacyStatusState
} from "../modules/privacy/format.js";
import { buildPrivacyReport, privacyReportFilename } from "../modules/privacy/report.js";
import { compareBaseline } from "../modules/privacy/indicators.js";
import { runPrivacyCheck } from "../modules/privacy/runner.js";
import { savePrivacySummary } from "../modules/settings/activity.js";

const api = globalThis.browser ?? globalThis.chrome;

const BASE_TIMEOUT_MS = 25_000;
const DNS_ORIGINS = ["https://bash.ws/*", "https://*.bash.ws/*"];
const DEFAULT_OVERALL_DETAIL =
  "No security score is calculated. Each result summarizes only observed evidence.";

const els = {
  status: document.getElementById("status"),
  run: document.getElementById("run"),
  cancel: document.getElementById("cancel"),
  export: document.getElementById("export"),
  includeWebrtc: document.getElementById("include-webrtc"),
  includeDns: document.getElementById("include-dns"),
  includeIndicators: document.getElementById("include-indicators"),
  includeReputation: document.getElementById("include-reputation"),
  providerIpquery: document.getElementById("provider-ipquery"),
  providerIpapi: document.getElementById("provider-ipapi"),
  ipapiKey: document.getElementById("ipapi-key"),
  saveBaseline: document.getElementById("save-baseline"),
  clearBaseline: document.getElementById("clear-baseline"),
  baselineStatus: document.getElementById("baseline-status"),
  webrtcStatus: document.getElementById("webrtc-status"),
  webrtcSummary: document.getElementById("webrtc-summary"),
  webrtcDetail: document.getElementById("webrtc-detail"),
  webrtcTypes: document.getElementById("webrtc-types"),
  webrtcCandidates: document.getElementById("webrtc-candidates"),
  dnsStatus: document.getElementById("dns-status"),
  dnsSummary: document.getElementById("dns-summary"),
  dnsConclusion: document.getElementById("dns-conclusion"),
  dnsSource: document.getElementById("dns-source"),
  dnsDetail: document.getElementById("dns-detail"),
  dnsResolvers: document.getElementById("dns-resolvers"),
  ipv4Status: document.getElementById("ipv4-status"),
  ipv4Summary: document.getElementById("ipv4-summary"),
  ipv6Status: document.getElementById("ipv6-status"),
  ipv6Summary: document.getElementById("ipv6-summary"),
  primaryIpv4: document.getElementById("primary-ipv4"),
  primaryIpv6: document.getElementById("primary-ipv6"),
  webrtcPublic: document.getElementById("webrtc-public"),
  indicatorsStatus: document.getElementById("indicators-status"),
  indicatorsSummary: document.getElementById("indicators-summary"),
  indicatorsDetail: document.getElementById("indicators-detail"),
  baselineDetail: document.getElementById("baseline-detail"),
  indicatorsSignals: document.getElementById("indicators-signals"),
  reputationStatus: document.getElementById("reputation-status"),
  reputationSummary: document.getElementById("reputation-summary"),
  reputationDetail: document.getElementById("reputation-detail"),
  reputationProviders: document.getElementById("reputation-providers"),
  overallDetail: document.getElementById("overall-detail"),
  errors: document.getElementById("errors"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

let currentResult = null;
let currentBaseline = null;
let controller = null;
let running = false;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setStatus(text, state = "idle") {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function setField(element, text) {
  if (!element) return;
  element.textContent = text;
}

function setBadge(element, status, text) {
  if (!element) return;
  element.textContent = text ?? privacyStatusLabel(status);
  element.dataset.state = privacyStatusState(status);
}

function setSummary(prefix, check) {
  const badge = els[`${prefix}Status`];
  const summary = els[`${prefix}Summary`];
  if (!check) {
    setBadge(badge, "not_tested");
    setField(summary, "Not run");
    return;
  }

  setBadge(badge, check.status);
  setField(summary, check.summary ?? "No summary.");
}

function appendEmpty(list, text) {
  const item = document.createElement("li");
  item.className = "empty";
  item.textContent = text;
  list.append(item);
}

function renderList(element, items, renderItem, emptyText) {
  element.replaceChildren();
  if (!Array.isArray(items) || items.length === 0) {
    appendEmpty(element, emptyText);
    return;
  }

  for (const item of items) {
    const row = document.createElement("li");
    const content = renderItem(item);
    if (content instanceof Node) {
      row.append(content);
    } else {
      row.textContent = content;
    }
    element.append(row);
  }
}

function renderBaseline() {
  if (!els.baselineStatus) return;
  els.baselineStatus.textContent = currentBaseline
    ? `${[currentBaseline.ipv4, currentBaseline.ipv6].filter(Boolean).join(" / ")} — saved ${new Date(
        currentBaseline.savedAt
      ).toLocaleString()}`
    : "Not saved";
  els.baselineStatus.dataset.state = currentBaseline ? "saved" : "empty";
}

function renderWebrtc(result) {
  const check = result.exposure?.webrtc ?? null;
  setSummary("webrtc", check);

  const webrtc = result.webrtc;
  if (!webrtc) {
    setField(els.webrtcDetail, "Not run");
    setField(els.webrtcTypes, "Not run");
    renderList(els.webrtcCandidates, [], () => "", "Not run");
    return;
  }

  const details = [`Test status: ${webrtc.testStatus ?? "unknown"}`];
  details.push(`Candidates: ${webrtc.candidates?.length ?? 0}`);
  details.push(`Public: ${webrtc.publicCandidates?.length ?? 0}`);
  details.push(`Private: ${webrtc.privateCandidates?.length ?? 0}`);
  details.push(`mDNS: ${webrtc.mdnsCandidates?.length ?? 0}`);
  if (webrtc.error) details.push(`Error: ${webrtc.error.code} — ${webrtc.error.message}`);
  setField(els.webrtcDetail, details.join(" · "));
  setField(els.webrtcTypes, formatCandidateTypeCounts(webrtc.byType));

  renderList(
    els.webrtcCandidates,
    webrtc.candidates ?? [],
    (candidate) => formatCandidate(candidate),
    "No ICE candidates were gathered."
  );
}

function renderDns(result) {
  const check = result.dns ?? null;
  setSummary("dns", check);

  if (!check) {
    setField(els.dnsConclusion, "Not run");
    setField(els.dnsSource, "Not run");
    setField(els.dnsDetail, "Not run");
    renderList(els.dnsResolvers, [], () => "", "Not run");
    return;
  }

  setField(els.dnsConclusion, check.conclusion ?? "Not available");
  setField(els.dnsSource, check.sourceIp ?? "Not available");

  const probes = check.probes ?? [];
  const attempted = probes.length;
  const observed = check.resolvers?.length ?? 0;
  const detail = attempted
    ? `${attempted} unique subdomain request${attempted === 1 ? "" : "s"} attempted; ${observed} resolver address${observed === 1 ? "" : "es"} observed. HTTPS probe errors are expected because only DNS resolution is needed.`
    : "No DNS probe requests were made.";
  setField(
    els.dnsDetail,
    check.error ? `${detail} ${check.error.code} — ${check.error.message}` : detail
  );

  renderList(
    els.dnsResolvers,
    check.resolvers ?? [],
    (resolver) => `${resolver.ip} — ${formatResolver(resolver)}`,
    "No resolver addresses observed."
  );
}

function renderExposure(result) {
  setSummary("ipv4", result.exposure?.ipv4);
  setSummary("ipv6", result.exposure?.ipv6);

  setField(els.primaryIpv4, result.primary?.ipv4 ?? "Not available");
  setField(els.primaryIpv6, result.primary?.ipv6 ?? "Not available");

  renderList(
    els.webrtcPublic,
    result.webrtc?.publicCandidates ?? [],
    (candidate) => formatCandidate(candidate),
    "No public WebRTC addresses observed."
  );
}

function renderIndicators(result) {
  const check = result.indicators ?? null;
  setSummary("indicators", check);

  if (!check) {
    setField(els.indicatorsDetail, "Not run");
    setField(els.baselineDetail, "Not run");
    renderList(els.indicatorsSignals, [], () => "", "Not run");
    return;
  }

  setField(
    els.indicatorsDetail,
    check.providers?.length ? `Providers: ${check.providers.join(", ")}.` : "No provider data."
  );

  const baseline = check.baseline;
  if (baseline) {
    const current =
      [baseline.current?.ipv4, baseline.current?.ipv6].filter(Boolean).join(" / ") ||
      "Not available";
    const saved = baseline.baseline
      ? [baseline.baseline.ipv4, baseline.baseline.ipv6].filter(Boolean).join(" / ")
      : "Not saved";
    const label =
      baseline.status === "changed"
        ? "Changed from saved baseline"
        : baseline.status === "unchanged"
          ? "Matches saved baseline"
          : baseline.status === "not_saved"
            ? "No saved baseline"
            : "Baseline comparison inconclusive";
    setField(els.baselineDetail, `${label}. Current: ${current}. Saved: ${saved}.`);
  } else {
    setField(els.baselineDetail, currentBaseline ? "Saved baseline loaded." : "Not saved.");
  }

  renderList(
    els.indicatorsSignals,
    check.signals ?? [],
    (signal) => signal,
    "No provider signals."
  );
}

function providerText(entry) {
  if (!entry) return "Unknown provider result.";
  const name = entry.provider ?? "Unknown provider";
  if (entry.error && !entry.data) {
    return `${name}: ${entry.status} — ${entry.error.message}`;
  }
  if (!entry.data) return `${name}: ${entry.status}.`;

  const data = entry.data;
  const flags = [
    `VPN ${data.isVpn ? "yes" : "no"}`,
    `proxy ${data.isProxy ? "yes" : "no"}`,
    `Tor ${data.isTor ? "yes" : "no"}`,
    `hosting ${data.isDatacenter ? "yes" : "no"}`
  ];
  if ("isAbuser" in data) flags.push(`abuse ${data.isAbuser ? "yes" : "no"}`);
  if (Number.isFinite(data.abuserSourceCount)) {
    flags.push(`${data.abuserSourceCount} abuse source${data.abuserSourceCount === 1 ? "" : "s"}`);
  }
  if ("riskScore" in data) flags.push(`risk ${formatRiskScore(data.riskScore)}`);
  if (data.vpnService) flags.push(`service ${data.vpnService}`);

  return `${data.provider ?? name}: ${flags.join(", ")}. ${formatProviderAttribution(data)}.`;
}

function renderReputation(result) {
  const check = result.reputation ?? null;
  setSummary("reputation", check);

  const providers = result.reputationLookup?.providers;
  const entries = providers
    ? Object.values(providers).filter(
        (entry) =>
          entry &&
          (entry.status !== "not_tested" || entry.error?.code === "API_KEY_REQUIRED")
      )
    : [];

  if (!check) {
    setField(els.reputationDetail, "Not run");
    renderList(els.reputationProviders, [], () => "", "Not run");
    return;
  }

  setField(
    els.reputationDetail,
    entries.length
      ? `Providers queried: ${entries.map((entry) => `${entry.provider} (${entry.status})`).join(", ")}.`
      : "No provider lookup was performed."
  );

  renderList(
    els.reputationProviders,
    entries,
    (entry) => providerText(entry),
    "No provider results."
  );
}

function renderErrors(errors) {
  renderList(
    els.errors,
    errors ?? [],
    (error) => `${error.scope}: ${error.code} — ${error.message}`,
    "None."
  );
}

function renderConnectivity(result) {
  const connectivity = result.connectivity;
  if (!connectivity) {
    setField(els.overallDetail, DEFAULT_OVERALL_DETAIL);
    return;
  }

  const internet = connectivity.internet ?? {};
  const responded = internet.responded ?? internet.successful ?? 0;
  const total = internet.total ?? 0;
  setField(
    els.overallDetail,
    `Network: ${internet.status ?? "unknown"} (${responded}/${total} endpoints responded). ` +
      `IPv4 probe: ${connectivity.ipv4?.state ?? "unknown"}. ` +
      `IPv6 probe: ${connectivity.ipv6?.state ?? "unknown"}. ` +
      `Primary IP: ${result.primary?.ip ?? "not available"}. ${DEFAULT_OVERALL_DETAIL}`
  );
}

function render(result) {
  currentResult = result;
  currentBaseline = result.baseline ?? currentBaseline;
  setStatus(privacyOverallLabel(result.status), result.status);
  renderConnectivity(result);
  renderWebrtc(result);
  renderDns(result);
  renderExposure(result);
  renderIndicators(result);
  renderReputation(result);
  renderErrors(result.errors);
  renderBaseline();
  setField(els.updated, result.completedAt ? `Completed ${new Date(result.completedAt).toLocaleString()}` : "Not run");
  els.export.disabled = false;
  announce(`Privacy check complete: ${privacyOverallLabel(result.status)}.`);
  void savePrivacySummary({
    area: api?.storage?.local,
    result,
    onError: () => announce("The privacy summary could not be saved.")
  });
}

function resetView() {
  currentResult = null;
  setStatus("Idle", "idle");
  for (const prefix of ["webrtc", "dns", "ipv4", "ipv6", "indicators", "reputation"]) {
    setBadge(els[`${prefix}Status`], "not_tested");
    setField(els[`${prefix}Summary`], "Not run");
  }
  setField(els.webrtcDetail, "Not run");
  setField(els.webrtcTypes, "Not run");
  setField(els.dnsConclusion, "Not run");
  setField(els.dnsSource, "Not run");
  setField(els.dnsDetail, "Not run");
  setField(els.primaryIpv4, "Not run");
  setField(els.primaryIpv6, "Not run");
  setField(els.indicatorsDetail, "Not run");
  setField(els.baselineDetail, "Not run");
  setField(els.reputationDetail, "Not run");
  setField(els.overallDetail, DEFAULT_OVERALL_DETAIL);
  setField(els.updated, "Not run");
  renderList(els.webrtcCandidates, [], () => "", "Not run");
  renderList(els.dnsResolvers, [], () => "", "Not run");
  renderList(els.webrtcPublic, [], () => "", "Not run");
  renderList(els.indicatorsSignals, [], () => "", "Not run");
  renderList(els.reputationProviders, [], () => "", "Not run");
  renderErrors([]);
  renderBaseline();
  els.export.disabled = true;
  announce("Privacy check reset.");
}

function updateKeyState() {
  if (!els.ipapiKey) return;
  els.ipapiKey.disabled = running || !els.providerIpapi.checked;
}

function setControlsDisabled(disabled) {
  const controls = [
    els.run,
    els.includeWebrtc,
    els.includeDns,
    els.includeIndicators,
    els.includeReputation,
    els.providerIpquery,
    els.providerIpapi,
    els.saveBaseline,
    els.clearBaseline
  ];
  for (const control of controls) {
    if (control) control.disabled = disabled;
  }
  if (els.cancel) els.cancel.disabled = !disabled;
  if (els.export) els.export.disabled = disabled || !currentResult;
  updateKeyState();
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

async function requestBaseResult() {
  if (!api?.runtime?.sendMessage) {
    throw new Error("Extension messaging is unavailable.");
  }

  const response = await withTimeout(
    api.runtime.sendMessage({
      type: "ip:get",
      payload: {
        force: false,
        recordHistory: false,
        includeIntelligence: false
      }
    }),
    BASE_TIMEOUT_MS,
    "The extension background did not respond in time."
  );

  if (response?.ok === true) return response.data;
  if (response?.ok === false) {
    throw new Error(response.error?.message ?? "The primary IP lookup failed.");
  }
  throw new Error("The extension returned an unexpected response.");
}

async function requestDnsPermission() {
  if (!api?.permissions?.request) return true;

  try {
    // Call request() directly from the click handler. Awaiting contains() first
    // could consume the transient user gesture Firefox requires for the prompt.
    // request() resolves true immediately when the origin is already granted.
    return Boolean(await api.permissions.request({ origins: DNS_ORIGINS }));
  } catch {
    return false;
  }
}

function handleSection(section) {
  const labels = {
    connectivity: "network check",
    webrtc: "WebRTC candidates",
    dns: "DNS observation",
    reputation: "provider data"
  };

  if (section === "complete") return;
  if (labels[section]) {
    setStatus(`Running: ${labels[section]}`, "running");
    announce(`Running ${labels[section]}.`);
  }

  if (section === "webrtc") setField(els.webrtcDetail, "Gathering ICE candidates…");
  if (section === "dns") setField(els.dnsDetail, "Requesting DNS observation…");
  if (section === "reputation") setField(els.reputationDetail, "Requesting provider data…");
}

function handleProgress(progress) {
  if (!progress) return;
  if (progress.test === "webrtc" && Number.isFinite(progress.candidates)) {
    setField(els.webrtcDetail, `Gathering ICE candidates… ${progress.candidates} observed.`);
  }
}

async function start(dnsPermission) {
  if (running) return;

  running = true;
  controller = new AbortController();
  resetView();
  setStatus("Running", "running");
  setControlsDisabled(true);
  announce("Privacy check started.");

  try {
    const result = await runPrivacyCheck({
      signal: controller.signal,
      getBaseResult: requestBaseResult,
      storageArea: api?.storage?.local ?? null,
      options: {
        webRtc: els.includeWebrtc.checked,
        dns: els.includeDns.checked,
        dnsPermissionGranted: dnsPermission,
        indicators: els.includeIndicators.checked,
        reputation: els.includeReputation.checked,
        providers: {
          ipquery: els.providerIpquery.checked,
          ipapi: els.providerIpapi.checked
        },
        ipapiKey: els.ipapiKey.value
      },
      onSection: handleSection,
      onProgress: handleProgress
    });
    render(result);
  } catch {
    setStatus("Error", "error");
    renderErrors([
      {
        scope: "run",
        code: "INTERNAL",
        message: "The privacy page stopped unexpectedly."
      }
    ]);
    announce("Privacy check failed unexpectedly.");
  } finally {
    running = false;
    controller = null;
    if (els.ipapiKey) els.ipapiKey.value = "";
    setControlsDisabled(false);
    els.export.disabled = !currentResult;
  }
}

async function handleRun() {
  if (running) return;
  setStatus("Preparing", "running");
  const dnsPermission = els.includeDns.checked ? await requestDnsPermission() : false;
  await start(dnsPermission);
}

async function saveCurrentBaseline() {
  let ipv4 = currentResult?.primary?.ipv4 ?? null;
  let ipv6 = currentResult?.primary?.ipv6 ?? null;

  if (!currentResult) {
    try {
      const base = await requestBaseResult();
      ipv4 = base?.ipv4 ?? null;
      ipv6 = base?.ipv6 ?? null;
    } catch {
      announce("No current public IP is available to save.");
      return;
    }
  }

  const saved = await saveBaseline({
    area: api?.storage?.local ?? null,
    ipv4,
    ipv6,
    now: Date.now,
    onError: () => announce("The baseline could not be saved.")
  });

  if (!saved) {
    announce("No valid public IP is available to save.");
    return;
  }

  currentBaseline = saved;
  if (currentResult) {
    currentResult.baseline = saved;
    if (currentResult.indicators) {
      currentResult.indicators.baseline = compareBaseline(currentResult.primary, saved);
    }
  }
  renderBaseline();
  if (currentResult) renderIndicators(currentResult);
  announce("Public IP baseline saved.");
}

async function clearSavedBaseline() {
  const cleared = await clearBaseline({
    area: api?.storage?.local ?? null,
    onError: () => announce("The baseline could not be cleared.")
  });

  if (!cleared) {
    announce("The baseline could not be cleared.");
    return;
  }

  currentBaseline = null;
  if (currentResult) {
    currentResult.baseline = null;
    if (currentResult.indicators) {
      currentResult.indicators.baseline = compareBaseline(currentResult.primary, null);
    }
  }
  renderBaseline();
  if (currentResult) renderIndicators(currentResult);
  announce("Public IP baseline cleared.");
}

function exportReport() {
  if (!currentResult) return;

  const version = api?.runtime?.getManifest?.()?.version ?? "unknown";
  const report = buildPrivacyReport(currentResult, { version });
  const blob = new Blob([report], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = privacyReportFilename(currentResult);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
  announce("Privacy report exported.");
}

async function loadBaseline() {
  currentBaseline = await readBaseline({
    area: api?.storage?.local ?? null,
    now: Date.now,
    onError: () => announce("The saved baseline could not be read.")
  });
  renderBaseline();
}

els.run.addEventListener("click", () => {
  void handleRun();
});
els.cancel.addEventListener("click", () => {
  if (!running || !controller) return;
  controller.abort();
  els.cancel.disabled = true;
  setStatus("Cancelling", "running");
  announce("Cancelling privacy check.");
});
els.export.addEventListener("click", exportReport);
els.saveBaseline.addEventListener("click", () => {
  void saveCurrentBaseline();
});
els.clearBaseline.addEventListener("click", () => {
  void clearSavedBaseline();
});
els.providerIpapi.addEventListener("change", updateKeyState);
window.addEventListener("pagehide", () => {
  controller?.abort();
  if (els.ipapiKey) els.ipapiKey.value = "";
});

resetView();
setStatus("Idle", "idle");
void loadBaseline();

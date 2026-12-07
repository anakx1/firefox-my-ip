"use strict";

import { isSameIp } from "../ip/validation.js";
import { PRIVACY_STATUS } from "./constants.js";

function providerEntries(reputation) {
  if (!reputation || !reputation.providers) return [];
  return Object.values(reputation.providers).filter(Boolean);
}

export function compareBaseline(primary, baseline) {
  if (!baseline) {
    return {
      status: "not_saved",
      changed: null,
      current: { ipv4: primary?.ipv4 ?? null, ipv6: primary?.ipv6 ?? null },
      baseline: null
    };
  }

  const current = { ipv4: primary?.ipv4 ?? null, ipv6: primary?.ipv6 ?? null };
  if (!current.ipv4 && !current.ipv6) {
    return {
      status: "inconclusive",
      changed: null,
      current,
      baseline
    };
  }

  let changed = false;
  for (const family of ["ipv4", "ipv6"]) {
    const before = baseline[family] ?? null;
    const now = current[family] ?? null;
    if (!before && !now) continue;
    if (!before || !now || !isSameIp(before, now)) {
      changed = true;
      break;
    }
  }

  return {
    status: changed ? "changed" : "unchanged",
    changed,
    current,
    baseline
  };
}

function providerLabel(reputation) {
  const labels = providerEntries(reputation)
    .filter((entry) => entry.status === "ok")
    .map((entry) => entry.data?.provider ?? entry.provider);
  return [...new Set(labels)].join(", ");
}

function hasProviderData(reputation) {
  return providerEntries(reputation).some((entry) => entry.status === "ok" && entry.data);
}

function hasProviderError(reputation) {
  return providerEntries(reputation).some(
    (entry) => entry.status === "error" || entry.status === "cancelled"
  );
}

function signalSet(reputation) {
  const result = {
    vpn: false,
    proxy: false,
    tor: false,
    datacenter: false,
    vpnService: null,
    providers: []
  };

  for (const entry of providerEntries(reputation)) {
    if (entry.status !== "ok" || !entry.data) continue;
    const data = entry.data;
    result.providers.push(data.provider);
    result.vpn ||= Boolean(data.isVpn);
    result.proxy ||= Boolean(data.isProxy);
    result.tor ||= Boolean(data.isTor);
    result.datacenter ||= Boolean(data.isDatacenter);
    if (!result.vpnService && typeof data.vpnService === "string") {
      result.vpnService = data.vpnService;
    }
  }

  result.providers = [...new Set(result.providers)];
  return result;
}

/**
 * Cautious VPN/proxy classification. Provider flags are evidence, not proof;
 * hosting alone is reported separately and is never called a VPN.
 */
export function analyzeIndicators({
  primary = null,
  baseline = null,
  reputation = null,
  enabled = true
} = {}) {
  const baselineComparison = compareBaseline(primary, baseline);
  const base = {
    status: PRIVACY_STATUS.NOT_TESTED,
    summary: "Not tested.",
    signals: [],
    baseline: baselineComparison,
    providers: [],
    detail: null
  };

  if (!enabled) {
    return { ...base, summary: "Optional VPN/proxy check disabled." };
  }

  if (!primary?.ip) {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: "No primary public IP was available for provider checks."
    };
  }

  const signals = signalSet(reputation);
  const providers = signals.providers;
  const likelyVpnProxy = signals.vpn || signals.proxy || signals.tor;

  if (!hasProviderData(reputation)) {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: hasProviderError(reputation)
        ? "Provider lookup failed; VPN/proxy status is unknown."
        : "No VPN/proxy provider returned data.",
      providers
    };
  }

  if (likelyVpnProxy) {
    const types = [];
    if (signals.vpn) types.push("VPN");
    if (signals.proxy) types.push("proxy");
    if (signals.tor) types.push("Tor");
    return {
      ...base,
      status: PRIVACY_STATUS.WARNING,
      summary: `Provider data indicates a likely ${types.join("/")} exit${signals.vpnService ? ` (${signals.vpnService})` : ""}.`,
      signals: types,
      providers,
      detail: {
        vpn: signals.vpn,
        proxy: signals.proxy,
        tor: signals.tor,
        datacenter: signals.datacenter,
        vpnService: signals.vpnService
      }
    };
  }

  if (signals.datacenter) {
    return {
      ...base,
      status: PRIVACY_STATUS.WARNING,
      summary: "Provider data classifies this address as hosting/datacenter; that is not proof of VPN use.",
      signals: ["hosting/datacenter"],
      providers,
      detail: {
        vpn: false,
        proxy: false,
        tor: false,
        datacenter: true,
        vpnService: null
      }
    };
  }

  if (baselineComparison.status === "changed") {
    return {
      ...base,
      status: PRIVACY_STATUS.WARNING,
      summary: "The public IP differs from the saved baseline. This can be normal on mobile or dynamic networks.",
      signals: ["IP changed from saved baseline"],
      providers,
      detail: {
        vpn: false,
        proxy: false,
        tor: false,
        datacenter: false,
        vpnService: null
      }
    };
  }

  return {
    ...base,
    status: PRIVACY_STATUS.PASSED,
    summary: `No known VPN/proxy indicator${providers.length ? ` from ${providers.join(", ")}` : ""}. Coverage is not guaranteed.`,
    providers,
    detail: {
      vpn: false,
      proxy: false,
      tor: false,
      datacenter: false,
      vpnService: null
    }
  };
}

/**
 * Reputation is separate from connectivity and VPN classification. A provider
 * score is shown as provider data, never converted into an invented score.
 */
export function analyzeReputation({ primary = null, reputation = null, enabled = true } = {}) {
  const base = {
    status: PRIVACY_STATUS.NOT_TESTED,
    summary: "Not tested.",
    providers: [],
    indicators: [],
    detail: null
  };

  if (!enabled) {
    return { ...base, summary: "Optional IP reputation check disabled." };
  }

  if (!primary?.ip) {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: "No primary public IP was available for reputation checks."
    };
  }

  const entries = providerEntries(reputation);
  const missingKey = entries.some(
    (entry) => entry.status === "not_tested" && entry.error?.code === "API_KEY_REQUIRED"
  );
  const selected = entries.filter(
    (entry) => entry.status !== "not_tested" || entry.error?.code === "API_KEY_REQUIRED"
  );
  if (selected.length === 0) {
    return {
      ...base,
      summary: missingKey
        ? "An ipapi.is API key is required for the selected provider."
        : "No reputation provider was selected."
    };
  }

  const successful = selected.filter((entry) => entry.status === "ok" && entry.data);
  if (successful.length === 0) {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: missingKey
        ? "An ipapi.is API key is required; no reputation provider returned usable data."
        : "No reputation provider returned usable data.",
      providers: selected.map((entry) => entry.data?.provider ?? entry.provider)
    };
  }

  const indicators = [];
  const providers = [];
  for (const entry of successful) {
    const data = entry.data;
    providers.push(data.provider);
    if (data.isAbuser) indicators.push(`${data.provider}: address flagged as abusive`);
    if (Number.isFinite(data.abuserSourceCount) && data.abuserSourceCount > 0) {
      indicators.push(`${data.provider}: ${data.abuserSourceCount} abuse source reports`);
    }
    if (Number.isFinite(data.riskScore) && data.riskScore > 0) {
      indicators.push(`${data.provider}: provider risk score ${data.riskScore}`);
    }
  }

  const uniqueIndicators = [...new Set(indicators)];
  const errored = selected.filter(
    (entry) => entry.status === "error" || entry.status === "cancelled"
  );

  if (uniqueIndicators.length > 0) {
    return {
      ...base,
      status: PRIVACY_STATUS.WARNING,
      summary: uniqueIndicators.join("; "),
      indicators: uniqueIndicators,
      providers: [...new Set(providers)]
    };
  }

  if (errored.length > 0 || missingKey) {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: missingKey
        ? "ipapi.is was selected but no API key was provided; the clean result is incomplete."
        : "One or more configured providers failed; the clean result is incomplete.",
      providers: [...new Set(providers)],
      detail: { errors: errored.map((entry) => entry.error).filter(Boolean) }
    };
  }

  return {
    ...base,
    status: PRIVACY_STATUS.PASSED,
    summary: `No known reputation indicator from ${[...new Set(providers)].join(", ")}. Provider data can be incomplete or produce false positives.`,
    providers: [...new Set(providers)]
  };
}

export { providerLabel, hasProviderData, hasProviderError };

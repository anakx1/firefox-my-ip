"use strict";

import { runConnectivity } from "../diagnostics/connectivity.js";
import { CONNECTIVITY_TIMEOUT_MS, PRIVACY_OVERALL, PRIVACY_STATUS } from "./constants.js";
import { readBaseline } from "./baseline.js";
import { analyzeDnsLeak, runDnsLeakTest } from "./dns-leak.js";
import { analyzeExposure } from "./exposure.js";
import { analyzeIndicators, analyzeReputation, compareBaseline } from "./indicators.js";
import { runReputationChecks } from "./reputation.js";
import { runWebRtcTest, WEBRTC_TEST_STATUS } from "./webrtc.js";

function notifySection(onSection, section) {
  try {
    onSection?.(section);
  } catch {
    // UI callbacks must not break the privacy pipeline.
  }
}

function notifyProgress(onProgress, test, progress) {
  try {
    onProgress?.({ test, ...progress });
  } catch {
    // UI callbacks must not break the privacy pipeline.
  }
}

function buildPrimary(base) {
  const ipv4 = typeof base?.ipv4 === "string" ? base.ipv4 : null;
  const ipv6 = typeof base?.ipv6 === "string" ? base.ipv6 : null;
  return {
    ipv4,
    ipv6,
    ip: ipv4 ?? ipv6 ?? null,
    family: ipv4 ? "ipv4" : ipv6 ? "ipv6" : null,
    status: base?.status ?? null,
    errors: base?.errors ?? null,
    intelligence: base?.intelligence ?? null
  };
}

function skippedWebrtc(reason, now) {
  return {
    testStatus: WEBRTC_TEST_STATUS.SKIPPED,
    reason,
    candidates: [],
    publicCandidates: [],
    privateCandidates: [],
    mdnsCandidates: [],
    invalidCandidates: [],
    byType: {},
    errors: [],
    error: null,
    startedAt: now,
    completedAt: now
  };
}

function skippedDns(reason) {
  return {
    status: "skipped",
    reason,
    id: null,
    probes: [],
    resolvers: [],
    conclusion: null,
    sourceIp: null,
    error: null,
    errors: [],
    startedAt: null,
    completedAt: null
  };
}

function notTestedIndicators(primary, baseline, summary) {
  return {
    status: PRIVACY_STATUS.NOT_TESTED,
    summary,
    signals: [],
    baseline: compareBaseline(primary, baseline),
    providers: [],
    detail: null
  };
}

function notTestedReputation(summary) {
  return {
    status: PRIVACY_STATUS.NOT_TESTED,
    summary,
    providers: [],
    indicators: [],
    detail: null
  };
}

function collectErrors(result, primary) {
  const errors = [];

  for (const endpoint of result?.connectivity?.endpoints ?? []) {
    if (endpoint.error) {
      errors.push({
        scope: `connectivity:${endpoint.id}`,
        code: endpoint.error.code,
        message: endpoint.error.message
      });
    }
  }

  if (primary?.errors?.ipv4) {
    errors.push({ scope: "primary:ipv4", ...primary.errors.ipv4 });
  }
  if (primary?.errors?.ipv6) {
    errors.push({ scope: "primary:ipv6", ...primary.errors.ipv6 });
  }

  if (result?.webrtc?.error) {
    errors.push({
      scope: "webrtc",
      code: result.webrtc.error.code,
      message: result.webrtc.error.message
    });
  }
  for (const error of result?.webrtc?.errors ?? []) {
    errors.push({ scope: "webrtc", code: error.code, message: error.message });
  }

  if (result?.dns?.error) {
    errors.push({ scope: "dns", code: result.dns.error.code, message: result.dns.error.message });
  }
  for (const error of result?.dns?.errors ?? []) {
    errors.push({
      scope: error.scope ?? "dns",
      code: error.code ?? "DNS_PROBE_FAILED",
      message: error.message ?? "The DNS probe did not complete."
    });
  }

  for (const error of result?.reputationLookup?.errors ?? []) {
    errors.push(error);
  }

  if (result?.runError) errors.push(result.runError);
  return errors;
}

function deriveOverall({ result, offline, cancelled }) {
  if (cancelled || result.status === "cancelled") return PRIVACY_OVERALL.CANCELLED;
  if (result.runError) return PRIVACY_OVERALL.ERROR;
  if (offline) return PRIVACY_OVERALL.OFFLINE;

  const checks = [
    result.exposure?.webrtc,
    result.exposure?.ipv4,
    result.exposure?.ipv6,
    result.dns,
    result.indicators,
    result.reputation
  ].filter(Boolean);

  const active = checks.filter((check) => check.status !== PRIVACY_STATUS.NOT_TESTED);
  if (active.some((check) => check.status === PRIVACY_STATUS.FAILED)) {
    return PRIVACY_OVERALL.DEGRADED;
  }
  if (
    active.some(
      (check) =>
        check.status === PRIVACY_STATUS.WARNING ||
        check.status === PRIVACY_STATUS.INCONCLUSIVE ||
        check.status === PRIVACY_STATUS.CANCELLED
    )
  ) {
    return PRIVACY_OVERALL.DEGRADED;
  }
  if (active.length === 0) return PRIVACY_OVERALL.DEGRADED;
  return PRIVACY_OVERALL.OK;
}

/**
 * Runs the privacy toolkit. All external checks are optional and user-selected;
 * partial failures are preserved instead of replacing the whole result with an
 * error. No score is calculated.
 */
export async function runPrivacyCheck({
  fetchImpl = globalThis.fetch,
  rtcFactory = globalThis.RTCPeerConnection,
  getBaseResult,
  storageArea,
  signal,
  now = Date.now,
  options = {},
  onProgress,
  onSection
} = {}) {
  const startedAt = now();
  const webRtcEnabled = options.webRtc !== false;
  const dnsEnabled = options.dns !== false;
  const indicatorsEnabled = options.indicators !== false;
  const reputationEnabled = options.reputation === true;
  const providers = {
    ipquery: options.providers?.ipquery !== false,
    ipapi: options.providers?.ipapi === true
  };
  const dnsPermissionGranted = options.dnsPermissionGranted !== false;

  const result = {
    status: "running",
    startedAt,
    completedAt: null,
    connectivity: null,
    primary: null,
    baseline: null,
    webrtc: null,
    dns: null,
    exposure: null,
    reputationLookup: null,
    indicators: null,
    reputation: null,
    errors: [],
    runError: null
  };

  if (signal?.aborted) {
    result.status = PRIVACY_OVERALL.CANCELLED;
    result.webrtc = skippedWebrtc("cancelled", now());
    result.dns = analyzeDnsLeak({ dns: skippedDns("cancelled") });
    result.exposure = analyzeExposure({ primary: null, webrtc: result.webrtc, enabled: webRtcEnabled });
    result.indicators = notTestedIndicators(null, null, "Cancelled before provider checks.");
    result.reputation = notTestedReputation("Cancelled before reputation checks.");
    result.completedAt = now();
    return result;
  }

  try {
    notifySection(onSection, "connectivity");
    const [connectivitySettled, baseSettled] = await Promise.allSettled([
      runConnectivity({
        fetchImpl,
        signal,
        timeoutMs: CONNECTIVITY_TIMEOUT_MS
      }),
      typeof getBaseResult === "function" ? getBaseResult() : Promise.resolve(null)
    ]);

    if (connectivitySettled.status === "fulfilled") {
      result.connectivity = connectivitySettled.value;
    } else {
      result.runError = {
        scope: "run",
        code: "CONNECTIVITY",
        message: "The privacy network check could not complete."
      };
    }

    if (baseSettled.status === "fulfilled") {
      result.primary = buildPrimary(baseSettled.value);
    } else {
      result.primary = buildPrimary(null);
      result.runError = result.runError ?? {
        scope: "run",
        code: "PRIMARY_LOOKUP",
        message: "The primary IP lookup could not complete."
      };
    }

    result.baseline = storageArea
      ? await readBaseline({ area: storageArea, now })
      : null;

    if (signal?.aborted) {
      const error = new Error("Cancelled");
      error.name = "AbortError";
      throw error;
    }

    const offline = result.connectivity?.internet?.status === "offline";

    if (webRtcEnabled) {
      if (offline) {
        result.webrtc = skippedWebrtc("offline", now());
      } else {
        notifySection(onSection, "webrtc");
        result.webrtc = await runWebRtcTest({
          rtcFactory,
          signal,
          now,
          onProgress: (progress) => notifyProgress(onProgress, "webrtc", progress)
        });
      }
    } else {
      result.webrtc = skippedWebrtc("disabled", now());
    }

    result.exposure = analyzeExposure({
      primary: result.primary,
      webrtc: result.webrtc,
      enabled: webRtcEnabled
    });

    if (!dnsEnabled) {
      result.dns = analyzeDnsLeak({ enabled: false });
    } else if (offline) {
      result.dns = analyzeDnsLeak({ dns: skippedDns("offline"), enabled: true });
    } else if (!dnsPermissionGranted) {
      result.dns = analyzeDnsLeak({ enabled: true, permissionGranted: false });
    } else {
      notifySection(onSection, "dns");
      const dns = await runDnsLeakTest({
        fetchImpl,
        signal,
        now
      });
      result.dns = analyzeDnsLeak({ dns, enabled: true, permissionGranted: true });
    }

    const needsProviders =
      !offline &&
      Boolean(result.primary?.ip) &&
      (indicatorsEnabled || reputationEnabled) &&
      (providers.ipquery || providers.ipapi) &&
      !signal?.aborted;

    if (needsProviders) {
      notifySection(onSection, "reputation");
      result.reputationLookup = await runReputationChecks({
        ip: result.primary.ip,
        providers,
        ipapiKey: options.ipapiKey,
        fetchImpl,
        signal,
        now
      });
    }

    if (!indicatorsEnabled) {
      result.indicators = notTestedIndicators(
        result.primary,
        result.baseline,
        "Optional VPN/proxy check disabled."
      );
    } else if (offline) {
      result.indicators = notTestedIndicators(
        result.primary,
        result.baseline,
        "Not tested because the network is offline."
      );
    } else {
      result.indicators = analyzeIndicators({
        primary: result.primary,
        baseline: result.baseline,
        reputation: result.reputationLookup,
        enabled: true
      });
    }

    if (!reputationEnabled) {
      result.reputation = notTestedReputation("Optional IP reputation check disabled.");
    } else if (offline) {
      result.reputation = notTestedReputation("Not tested because the network is offline.");
    } else {
      result.reputation = analyzeReputation({
        primary: result.primary,
        reputation: result.reputationLookup,
        enabled: true
      });
    }

    result.status = deriveOverall({
      result,
      offline,
      cancelled:
        signal?.aborted ||
        result.webrtc?.testStatus === WEBRTC_TEST_STATUS.CANCELLED ||
        result.dns?.status === PRIVACY_STATUS.CANCELLED
    });
  } catch (error) {
    const cancelled =
      signal?.aborted || (error instanceof Error && error.name === "AbortError");
    result.status = cancelled ? PRIVACY_OVERALL.CANCELLED : PRIVACY_OVERALL.ERROR;
    if (!cancelled) {
      result.runError = {
        scope: "run",
        code: "INTERNAL",
        message: "Privacy checks stopped unexpectedly."
      };
    }
  } finally {
    result.completedAt = now();
    result.errors = collectErrors(result, result.primary);
    notifySection(onSection, "complete");
  }

  return result;
}

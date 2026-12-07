"use strict";

import { probeEndpoint } from "../diagnostics/probe.js";
import {
  DNS_ID_URL,
  DNS_PROBE_COUNT,
  DNS_PROBE_TIMEOUT_MS,
  DNS_PROBE_URL,
  DNS_RESULT_TIMEOUT_MS,
  DNS_RESULT_URL,
  DNS_SETTLE_MS,
  DNS_TIMEOUT_MS,
  PRIVACY_STATUS
} from "./constants.js";
import { fetchJson, fetchText } from "./http.js";

const DNS_ID_PATTERN = /^[A-Za-z0-9]{8,64}$/;

function wait(ms, signal) {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(!signal?.aborted);
  if (signal?.aborted) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

function normalizeResolver(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  if (typeof entry.ip !== "string" || entry.ip.trim() === "") return null;

  return {
    ip: entry.ip.trim().slice(0, 64),
    country: typeof entry.country === "string" ? entry.country.slice(0, 8) : null,
    countryName:
      typeof entry.country_name === "string" ? entry.country_name.slice(0, 80) : null,
    asn: typeof entry.asn === "string" ? entry.asn.slice(0, 120) : null,
    org: typeof entry.org === "string" ? entry.org.slice(0, 160) : null
  };
}

function parseResults(payload) {
  if (!Array.isArray(payload)) return null;

  const resolvers = [];
  let conclusion = null;
  let sourceIp = null;
  let serviceError = null;

  for (const entry of payload) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    if (entry.type === "dns") {
      const resolver = normalizeResolver(entry);
      if (resolver) resolvers.push(resolver);
    } else if (entry.type === "conclusion" && typeof entry.ip === "string") {
      conclusion = entry.ip.trim().slice(0, 300);
    } else if (entry.type === "ip" && typeof entry.ip === "string") {
      sourceIp = entry.ip.trim().slice(0, 64);
    } else if (entry.type === "error" && typeof entry.text === "string") {
      serviceError = entry.text.trim().slice(0, 300);
    }
  }

  return { resolvers, conclusion, sourceIp, serviceError };
}

function cancelledResult(startedAt, completedAt) {
  return {
    status: "cancelled",
    id: null,
    probes: [],
    resolvers: [],
    conclusion: null,
    sourceIp: null,
    error: { code: "CANCELLED", message: "The DNS test was cancelled." },
    errors: [],
    startedAt,
    completedAt
  };
}

/**
 * Performs a resolver-observation test through bash.ws.
 *
 * The browser is asked to resolve unique subdomains; the service reports the
 * resolver addresses it observed. This is not a complete system-wide DNS leak
 * test: DoH, caching, split DNS and other applications are outside its scope.
 */
export async function runDnsLeakTest({
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = DNS_TIMEOUT_MS,
  probeTimeoutMs = DNS_PROBE_TIMEOUT_MS,
  resultTimeoutMs = DNS_RESULT_TIMEOUT_MS,
  probeCount = DNS_PROBE_COUNT,
  settleMs = DNS_SETTLE_MS,
  now = Date.now
} = {}) {
  const startedAt = now();
  const probes = [];

  if (signal?.aborted) return cancelledResult(startedAt, now());
  if (typeof fetchImpl !== "function") {
    return {
      status: "error",
      id: null,
      probes,
      resolvers: [],
      conclusion: null,
      sourceIp: null,
      error: { code: "NETWORK_ERROR", message: "A fetch implementation is required." },
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  const idResult = await fetchText({
    url: DNS_ID_URL,
    fetchImpl,
    timeoutMs,
    signal,
    now
  });

  if (signal?.aborted) return cancelledResult(startedAt, now());

  if (!idResult.ok) {
    return {
      status: idResult.status === "cancelled" ? "cancelled" : "error",
      id: null,
      probes,
      resolvers: [],
      conclusion: null,
      sourceIp: null,
      error: idResult.error,
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  const id = idResult.text.trim();
  if (!DNS_ID_PATTERN.test(id)) {
    return {
      status: "error",
      id: null,
      probes,
      resolvers: [],
      conclusion: null,
      sourceIp: null,
      error: { code: "INVALID_RESPONSE", message: "The DNS test service returned an invalid test ID." },
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  const count = Math.min(10, Math.max(1, Number.isFinite(probeCount) ? Math.floor(probeCount) : DNS_PROBE_COUNT));
  const probeResults = await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const number = index + 1;
      const url = DNS_PROBE_URL(id, number);
      const result = await probeEndpoint({
        url,
        fetchImpl,
        timeoutMs: probeTimeoutMs,
        signal,
        now
      });
      return {
        index: number,
        url,
        status: result.status,
        error: result.error
      };
    })
  );
  probes.push(...probeResults);

  if (signal?.aborted) return { ...cancelledResult(startedAt, now()), id, probes };

  const settled = await wait(settleMs, signal);
  if (!settled || signal?.aborted) {
    return { ...cancelledResult(startedAt, now()), id, probes };
  }

  const results = await fetchJson({
    url: DNS_RESULT_URL(id),
    fetchImpl,
    timeoutMs: resultTimeoutMs,
    signal,
    now
  });

  if (signal?.aborted) return { ...cancelledResult(startedAt, now()), id, probes };

  if (!results.ok) {
    return {
      status: results.status === "cancelled" ? "cancelled" : "error",
      id,
      probes,
      resolvers: [],
      conclusion: null,
      sourceIp: null,
      error: results.error,
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  const parsed = parseResults(results.data);
  if (!parsed) {
    return {
      status: "error",
      id,
      probes,
      resolvers: [],
      conclusion: null,
      sourceIp: null,
      error: { code: "INVALID_RESPONSE", message: "The DNS test service returned an unexpected result." },
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  if (parsed.serviceError) {
    return {
      status: "error",
      id,
      probes,
      resolvers: parsed.resolvers,
      conclusion: parsed.conclusion,
      sourceIp: parsed.sourceIp,
      error: { code: "SERVICE_ERROR", message: parsed.serviceError },
      errors: [],
      startedAt,
      completedAt: now()
    };
  }

  return {
    status: "ok",
    id,
    probes,
    resolvers: parsed.resolvers,
    conclusion: parsed.conclusion,
    sourceIp: parsed.sourceIp,
    error: null,
    // Resolving each unique subdomain is the purpose of these requests. HTTPS
    // certificate failures are expected for this third-party test and are not
    // treated as DNS-test failures when the service still reports resolvers.
    errors: [],
    startedAt,
    completedAt: now()
  };
}

/**
 * Converts a resolver observation into a cautious dashboard status. A
 * third-party conclusion is evidence, not proof: DoH, caching, split DNS and
 * other applications remain outside the test.
 */
export function analyzeDnsLeak({ dns = null, enabled = true, permissionGranted = true } = {}) {
  const base = {
    status: PRIVACY_STATUS.NOT_TESTED,
    summary: "Not tested.",
    resolvers: [],
    conclusion: null,
    sourceIp: null,
    probes: [],
    error: null
  };

  if (!enabled) {
    return { ...base, summary: "Optional DNS test disabled." };
  }

  if (permissionGranted === false) {
    return {
      ...base,
      summary: "The optional bash.ws host permission was not granted; DNS was not tested."
    };
  }

  if (!dns) return base;
  if (dns.status === "skipped") {
    if (dns.reason === "cancelled") {
      return {
        ...base,
        status: PRIVACY_STATUS.CANCELLED,
        summary: "The DNS test was cancelled."
      };
    }
    return {
      ...base,
      summary:
        dns.reason === "offline"
          ? "Not tested because the network is offline."
          : "Not tested."
    };
  }
  if (dns.status === "cancelled") {
    return {
      ...base,
      status: PRIVACY_STATUS.CANCELLED,
      summary: "The DNS test was cancelled.",
      probes: dns.probes ?? [],
      error: dns.error ?? null
    };
  }

  if (dns.status === "error") {
    return {
      ...base,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: "The DNS resolver service did not return a usable result.",
      probes: dns.probes ?? [],
      error: dns.error ?? null
    };
  }

  const resolvers = dns.resolvers ?? [];
  const conclusion = dns.conclusion ?? null;
  const baseResult = {
    ...base,
    resolvers,
    conclusion,
    sourceIp: dns.sourceIp ?? null,
    probes: dns.probes ?? []
  };

  if (resolvers.length === 0) {
    return {
      ...baseResult,
      status: PRIVACY_STATUS.INCONCLUSIVE,
      summary: "The service reported no resolver addresses for this test."
    };
  }

  const conclusionText = typeof conclusion === "string" ? conclusion.trim() : "";
  if (/no\s+(?:dns\s+)?leak|not\s+leaking|no\s+leak/i.test(conclusionText)) {
    return {
      ...baseResult,
      status: PRIVACY_STATUS.PASSED,
      summary: "The service reported no DNS leak. This covers only the browser's resolver path."
    };
  }

  if (/leak/i.test(conclusionText)) {
    return {
      ...baseResult,
      status: PRIVACY_STATUS.WARNING,
      summary: "The service reported a possible DNS leak. This is not a definitive result."
    };
  }

  return {
    ...baseResult,
    status: PRIVACY_STATUS.INCONCLUSIVE,
    summary: "Resolver addresses were observed, but the service did not return an interpretable conclusion."
  };
}

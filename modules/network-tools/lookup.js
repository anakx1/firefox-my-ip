"use strict";

import { classifyIp } from "../ip/validation.js";
import { createEmptyData } from "../intelligence/normalize.js";
import { toErrorInfo } from "../utils/errors.js";
import { PROVIDER_TIMEOUT_MS } from "../intelligence/constants.js";
import { TOOL_ERRORS, TOOL_TIMEOUT_MS } from "./constants.js";
import { lookupRdap as defaultLookupRdap } from "./rdap.js";

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function lookupIntelligence({ ip, providers, timeoutMs }) {
  const errors = [];

  for (const provider of providers) {
    try {
      const data = await provider.lookup(ip, { timeoutMs });
      if (!isPlainObject(data)) throw new Error("Provider returned no data object.");
      return {
        status: "ok",
        provider: {
          id: provider.id,
          name: provider.name,
          homepage: provider.homepage ?? null
        },
        data,
        errors
      };
    } catch (error) {
      const info = toErrorInfo(error);
      errors.push({
        provider: provider.id ?? null,
        providerName: provider.name ?? null,
        code: info.code,
        message: info.message
      });
    }
  }

  return {
    status: "error",
    provider: null,
    data: createEmptyData(),
    errors
  };
}

/**
 * Performs a stateless arbitrary-IP lookup. It deliberately does not use the
 * Phase 2 intelligence cache: tools lookups must not change the popup's profile.
 */
export async function lookupIp({
  ip,
  providers = [],
  lookupRdap = defaultLookupRdap,
  providerTimeoutMs = PROVIDER_TIMEOUT_MS,
  rdapTimeoutMs = TOOL_TIMEOUT_MS,
  now = Date.now
} = {}) {
  if (typeof ip !== "string" || classifyIp(ip) === null) {
    return failure(TOOL_ERRORS.INVALID_IP, "Enter a valid IPv4 or IPv6 address.");
  }

  if (!Array.isArray(providers) || providers.length === 0) {
    return failure(TOOL_ERRORS.UNKNOWN, "No IP intelligence providers are available.");
  }

  const [intelligenceResult, rdapResult] = await Promise.allSettled([
    lookupIntelligence({ ip, providers, timeoutMs: providerTimeoutMs }),
    Promise.resolve().then(() => lookupRdap({ ip, timeoutMs: rdapTimeoutMs }))
  ]);

  const intelligence = intelligenceResult.status === "fulfilled"
    ? intelligenceResult.value
    : {
      status: "error",
      provider: null,
      data: createEmptyData(),
      errors: [{ provider: null, providerName: null, ...toErrorInfo(intelligenceResult.reason) }]
    };

  const rdap = rdapResult.status === "fulfilled"
    ? rdapResult.value
    : {
      ok: false,
      error: toErrorInfo(rdapResult.reason)
    };

  const ok = intelligence.status === "ok" || rdap.ok === true;
  return {
    ok,
    ip,
    family: classifyIp(ip),
    intelligence,
    rdap,
    queriedAt: now(),
    error: ok
      ? null
      : {
        code: TOOL_ERRORS.LOOKUP_FAILED,
        message: "No IP intelligence provider or RDAP service returned usable data."
      }
  };
}

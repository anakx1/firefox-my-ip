"use strict";

import { classifyIp } from "../ip/validation.js";
import { toErrorInfo } from "../utils/errors.js";
import { createEmptyData, normalizeData } from "./normalize.js";

function flat({
  status,
  ip = null,
  family = null,
  cached = false,
  stale = false,
  fetchedAt = null,
  provider = null,
  data = null,
  errors = [],
  retryAfterMs = null
}) {
  return {
    status,
    ip,
    family,
    cached,
    stale,
    fetchedAt,
    provider,
    data: data ?? createEmptyData(),
    errors,
    retryAfterMs
  };
}

/**
 * Public shape sent to the popup. When the latest attempt failed but a prior
 * success exists for the same address, that real data is returned as stale.
 */
export function toPublicIntelligence(entry, { cached = false, retryAfterMs = null } = {}) {
  const attempt = entry.result;

  if (attempt.status === "ok") {
    return flat({
      status: "ok",
      ip: attempt.ip,
      family: attempt.family,
      cached,
      fetchedAt: attempt.completedAt,
      provider: attempt.provider,
      data: attempt.data,
      errors: attempt.errors,
      retryAfterMs
    });
  }

  const last = entry.lastSuccess;
  if (last && last.ip === attempt.ip && last.family === attempt.family) {
    return flat({
      status: "error",
      ip: attempt.ip,
      family: attempt.family,
      cached: true,
      stale: true,
      fetchedAt: last.fetchedAt,
      provider: last.provider,
      data: last.data,
      errors: attempt.errors,
      retryAfterMs
    });
  }

  return flat({
    status: "error",
    ip: attempt.ip,
    family: attempt.family,
    cached,
    fetchedAt: null,
    provider: null,
    data: createEmptyData(),
    errors: attempt.errors,
    retryAfterMs
  });
}

export function createUnavailableIntelligence(ip = null, family = null) {
  const kind = classifyIp(ip);
  return flat({
    status: "unavailable",
    ip: kind ? ip : null,
    family: kind ?? family ?? null,
    fetchedAt: null,
    provider: null,
    data: createEmptyData(),
    errors: []
  });
}

export function createFailedIntelligence({ ip = null, family = null, error } = {}) {
  const kind = classifyIp(ip);
  const info = toErrorInfo(error);

  return flat({
    status: "error",
    ip: kind ? ip : null,
    family: kind ?? family ?? null,
    fetchedAt: null,
    provider: null,
    data: normalizeData(null),
    errors: [{ provider: null, code: info.code, message: info.message }]
  });
}

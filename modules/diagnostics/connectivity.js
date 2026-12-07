"use strict";

import { CONNECTIVITY_ENDPOINTS, CONNECTIVITY_TIMEOUT_MS } from "./endpoints.js";
import { PROBE_STATUS, probeEndpoint } from "./probe.js";

function familyState(probe, internetOffline, internetCancelled) {
  if (!probe) return "unavailable";
  if (probe.status === PROBE_STATUS.OK) return "available";
  if (probe.status === PROBE_STATUS.CANCELLED) return "cancelled";
  if (internetOffline) return "offline";
  if (internetCancelled) return "cancelled";
  return "unavailable";
}

/**
 * Combines independent endpoint probes. The internet is only called offline
 * when every probe failed. A failed endpoint alongside a successful one is an
 * endpoint-specific failure, not proof of a disconnected network.
 */
export function summarizeConnectivity(results) {
  const total = results.length;
  const successful = results.filter((result) => result.status === PROBE_STATUS.OK).length;
  // An HTTP error still proves that the network reached an endpoint. Only
  // transport failures (network error, timeout, cancellation) are evidence of
  // an internet outage.
  const responded = results.filter(
    (result) =>
      result.status === PROBE_STATUS.OK || result.status === PROBE_STATUS.HTTP_ERROR
  ).length;
  const cancelled = results.filter(
    (result) => result.status === PROBE_STATUS.CANCELLED
  ).length;
  const internetCancelled = responded === 0 && cancelled > 0;
  const internetOffline = responded === 0 && !internetCancelled;
  const status = internetCancelled
    ? "cancelled"
    : internetOffline
      ? "offline"
      : successful === total
        ? "online"
        : "degraded";

  const general = results.filter((result) => result.group === "internet");
  const generalSuccessful = general.filter((result) => result.status === PROBE_STATUS.OK).length;
  const generalResponded = general.filter(
    (result) =>
      result.status === PROBE_STATUS.OK || result.status === PROBE_STATUS.HTTP_ERROR
  ).length;
  const ipv4Probe = results.find((result) => result.family === "ipv4") ?? null;
  const ipv6Probe = results.find((result) => result.family === "ipv6") ?? null;

  return {
    internet: {
      status,
      reachable: responded > 0,
      successful,
      responded,
      total,
      generalSuccessful,
      generalResponded,
      generalTotal: general.length
    },
    ipv4: {
      state: familyState(ipv4Probe, internetOffline, internetCancelled),
      probe: ipv4Probe
    },
    ipv6: {
      state: familyState(ipv6Probe, internetOffline, internetCancelled),
      probe: ipv6Probe
    },
    endpoints: results
  };
}

export async function runConnectivity({
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = CONNECTIVITY_TIMEOUT_MS,
  now,
  endpoints = CONNECTIVITY_ENDPOINTS
} = {}) {
  const results = await Promise.all(
    endpoints.map(async (endpoint) => {
      const probe = await probeEndpoint({
        url: endpoint.url,
        fetchImpl,
        timeoutMs,
        signal,
        now
      });

      return {
        id: endpoint.id,
        group: endpoint.group,
        family: endpoint.family,
        label: endpoint.label,
        url: endpoint.url,
        ...probe
      };
    })
  );

  return summarizeConnectivity(results);
}

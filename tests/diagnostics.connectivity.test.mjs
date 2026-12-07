import test from "node:test";
import assert from "node:assert/strict";

import {
  runConnectivity,
  summarizeConnectivity
} from "../modules/diagnostics/connectivity.js";
import { CONNECTIVITY_ENDPOINTS } from "../modules/diagnostics/endpoints.js";
import { errorResponse, okResponse } from "./helpers/diagnostics-fakes.mjs";

function routedFetch({
  ipv4 = () => okResponse(),
  ipv6 = () => okResponse(),
  dual = () => okResponse(),
  cloudflare = () => okResponse()
} = {}) {
  return async (url, options) => {
    const host = new URL(url).hostname;
    if (host === "api.ipify.org") return ipv4(url, options);
    if (host === "api6.ipify.org") return ipv6(url, options);
    if (host === "api64.ipify.org") return dual(url, options);
    if (host === "speed.cloudflare.com") return cloudflare(url, options);
    throw new TypeError(`Unexpected host: ${host}`);
  };
}

test("all connectivity probes succeeding reports online and both families available", async () => {
  const result = await runConnectivity({ fetchImpl: routedFetch(), timeoutMs: 100 });

  assert.equal(result.internet.status, "online");
  assert.equal(result.internet.reachable, true);
  assert.equal(result.internet.successful, 4);
  assert.equal(result.internet.responded, 4);
  assert.equal(result.internet.total, 4);
  assert.equal(result.internet.generalSuccessful, 2);
  assert.equal(result.ipv4.state, "available");
  assert.equal(result.ipv6.state, "available");
  assert.equal(result.endpoints.length, 4);
});

test("an IPv4 endpoint failure is an endpoint-specific failure, not an internet outage", async () => {
  const result = await runConnectivity({
    fetchImpl: routedFetch({ ipv4: () => errorResponse(500) }),
    timeoutMs: 100
  });

  assert.equal(result.internet.status, "degraded");
  assert.equal(result.internet.reachable, true);
  assert.equal(result.internet.successful, 3);
  assert.equal(result.internet.responded, 4);
  assert.equal(result.ipv4.state, "unavailable");
  assert.equal(result.ipv4.probe.status, "http_error");
  assert.equal(result.ipv4.probe.httpStatus, 500);
  assert.equal(result.ipv6.state, "available");
});

test("an unreachable IPv6 endpoint is reported as unavailable while the internet stays up", async () => {
  const result = await runConnectivity({
    fetchImpl: routedFetch({
      ipv6: () => {
        throw new TypeError("network is unreachable");
      }
    }),
    timeoutMs: 100
  });

  assert.equal(result.internet.status, "degraded");
  assert.equal(result.ipv6.state, "unavailable");
  assert.equal(result.ipv6.probe.status, "network_error");
  assert.equal(result.ipv4.state, "available");
});

test("all probes failing is the only case classified as offline", async () => {
  const offline = () => {
    throw new TypeError("network is unreachable");
  };

  const result = await runConnectivity({
    fetchImpl: routedFetch({ ipv4: offline, ipv6: offline, dual: offline, cloudflare: offline }),
    timeoutMs: 100
  });

  assert.equal(result.internet.status, "offline");
  assert.equal(result.internet.reachable, false);
  assert.equal(result.internet.successful, 0);
  assert.equal(result.internet.responded, 0);
  assert.equal(result.ipv4.state, "offline");
  assert.equal(result.ipv6.state, "offline");
  assert.equal(result.endpoints.every((endpoint) => endpoint.status === "network_error"), true);
});

test("all endpoints returning HTTP errors is degraded, not an internet outage", async () => {
  const result = await runConnectivity({
    fetchImpl: routedFetch({
      ipv4: () => errorResponse(500),
      ipv6: () => errorResponse(503),
      dual: () => errorResponse(502),
      cloudflare: () => errorResponse(504)
    }),
    timeoutMs: 100
  });

  assert.equal(result.internet.status, "degraded");
  assert.equal(result.internet.reachable, true);
  assert.equal(result.internet.successful, 0);
  assert.equal(result.internet.responded, 4);
  assert.equal(result.ipv4.state, "unavailable");
  assert.equal(result.ipv6.state, "unavailable");
});

test("a slow endpoint is timed out without changing successful endpoints", async () => {
  const result = await runConnectivity({
    fetchImpl: routedFetch({
      ipv6: (url, options) =>
        new Promise((resolve, reject) => {
          options.signal.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true }
          );
        })
    }),
    timeoutMs: 10
  });

  assert.equal(result.internet.status, "degraded");
  assert.equal(result.ipv4.state, "available");
  assert.equal(result.ipv6.probe.status, "timeout");
  assert.equal(result.ipv6.state, "unavailable");
});

test("all cancelled probes are reported as cancelled, not offline", () => {
  const result = summarizeConnectivity([
    {
      id: "ipv4-ipify",
      group: "ipv4",
      family: "ipv4",
      status: "cancelled"
    },
    {
      id: "ipv6-ipify",
      group: "ipv6",
      family: "ipv6",
      status: "cancelled"
    }
  ]);

  assert.equal(result.internet.status, "cancelled");
  assert.equal(result.internet.reachable, false);
  assert.equal(result.internet.responded, 0);
  assert.equal(result.ipv4.state, "cancelled");
  assert.equal(result.ipv6.state, "cancelled");
});

test("summarizing no probes is offline and invents no availability", () => {
  const result = summarizeConnectivity([]);

  assert.equal(result.internet.status, "offline");
  assert.equal(result.internet.total, 0);
  assert.equal(result.ipv4.state, "unavailable");
  assert.equal(result.ipv6.state, "unavailable");
  assert.deepEqual(result.endpoints, []);
});

test("the endpoint definitions cover internet, IPv4 and IPv6 checks", () => {
  const groups = CONNECTIVITY_ENDPOINTS.map((endpoint) => endpoint.group);
  assert.deepEqual(groups.sort(), ["internet", "internet", "ipv4", "ipv6"]);
  assert.equal(CONNECTIVITY_ENDPOINTS.some((endpoint) => endpoint.url.includes("api6.ipify.org")), true);
});

"use strict";

import {
  familyStateLabel,
  formatBytes,
  formatDuration,
  formatEndpointSummary,
  formatMbps,
  formatMs,
  formatTimestamp,
  latencyStatusLabel,
  overallStatusLabel,
  speedStatusText
} from "./format.js";

function internetDescription(internet) {
  if (!internet) return "Not available";
  if (internet.status === "cancelled") {
    return "Cancelled — no endpoint result";
  }
  if (internet.status === "offline") {
    return `Offline — 0 of ${internet.total} endpoints responded`;
  }

  const label = internet.status === "online" ? "Online" : "Degraded";
  const healthy = `${internet.successful} of ${internet.total} endpoints healthy`;
  const responded = internet.responded ?? internet.successful;
  return internet.status === "online"
    ? `${label} — ${healthy}`
    : `${label} — ${healthy}; ${responded} responded`;
}

function familyDescription(family) {
  if (!family) return "Not available";
  const state = familyStateLabel(family.state);
  return family.probe ? `${state} — ${formatEndpointSummary(family.probe)}` : state;
}

function appendSpeedSection(lines, title, result, options = {}) {
  lines.push(title);

  if (!result) {
    lines.push("Not available.");
    lines.push("");
    return;
  }

  if (result.status === "skipped") {
    lines.push(`Status: ${speedStatusText(result)}.`);
    lines.push("");
    return;
  }

  lines.push(`Status: ${speedStatusText(result)}.`);

  if (Number.isFinite(result.bytes)) {
    lines.push(`Transferred: ${formatBytes(result.bytes)} in ${formatDuration(result.elapsedMs)}.`);
  }
  if (Number.isFinite(result.mbps)) {
    lines.push(`Speed: ${formatMbps(result.mbps)}.`);
  }
  if (options.showPayload && Number.isFinite(result.payloadBytes)) {
    lines.push(`Payload: ${formatBytes(result.payloadBytes)} of generated test data.`);
  }
  if (Number.isFinite(result.streams) && result.streams > 1) {
    lines.push(
      `Streams: ${result.streams}; target: up to ${formatDuration(result.durationMs)}; hard cap: ${formatBytes(result.limitBytes)}.`
    );
  }
  if (Number.isFinite(result.httpStatus)) {
    lines.push(`HTTP status: ${result.httpStatus}.`);
  }
  if (result.contentLengthMismatch) {
    lines.push("Note: the actual byte count did not match Content-Length.");
  }
  if (result.error) {
    lines.push(`Error: ${result.error.code} — ${result.error.message}`);
  }

  lines.push("");
}

export function buildDiagnosticsReport(
  result,
  { generatedAt = Date.now(), version = "unknown" } = {}
) {
  const lines = [
    "My IP — Network Diagnostics Report",
    `Generated: ${formatTimestamp(generatedAt)}`,
    `Extension version: ${version}`,
    ""
  ];

  if (!result) {
    lines.push("No diagnostics have been run.");
    return lines.join("\n");
  }

  lines.push(`Overall status: ${overallStatusLabel(result.status).toUpperCase()}`);
  lines.push(`Run started: ${formatTimestamp(result.startedAt)}`);
  lines.push(`Run completed: ${formatTimestamp(result.completedAt)}`);
  lines.push("");

  lines.push("CONNECTIVITY");
  if (result.connectivity) {
    lines.push(`Internet: ${internetDescription(result.connectivity.internet)}.`);
    lines.push(`IPv4: ${familyDescription(result.connectivity.ipv4)}.`);
    lines.push(`IPv6: ${familyDescription(result.connectivity.ipv6)}.`);
    lines.push("Endpoints:");
    for (const endpoint of result.connectivity.endpoints ?? []) {
      const error = endpoint.error ? ` — ${endpoint.error.message}` : "";
      lines.push(
        `- ${endpoint.label} (${endpoint.family}): ${formatEndpointSummary(endpoint)}${error}`
      );
      lines.push(`  ${endpoint.url}`);
    }
  } else {
    lines.push("Not available.");
  }
  lines.push("");

  lines.push("HTTP LATENCY");
  if (!result.latency) {
    lines.push("Not available.");
  } else if (result.latency.status === "skipped") {
    lines.push(`Status: ${latencyStatusLabel(result.latency.status)} (${result.latency.reason}).`);
  } else {
    lines.push(`Status: ${latencyStatusLabel(result.latency.status)}.`);
    lines.push(`Endpoint: ${result.latency.url}`);
    lines.push(`Samples: ${result.latency.requested}`);
    lines.push(`Successful: ${result.latency.successful}`);
    lines.push(`Failed: ${result.latency.failed}`);
    lines.push(`Cancelled: ${result.latency.cancelled}`);

    if (result.latency.stats) {
      lines.push(`Minimum: ${formatMs(result.latency.stats.min)}`);
      lines.push(`Maximum: ${formatMs(result.latency.stats.max)}`);
      lines.push(`Average: ${formatMs(result.latency.stats.average)}`);
      lines.push(`Median: ${formatMs(result.latency.stats.median)}`);
    } else {
      lines.push("Statistics: Not available (no successful samples).");
    }
    lines.push("Note: HTTP latency is not an ICMP ping.");
  }
  lines.push("");

  appendSpeedSection(lines, "DOWNLOAD SPEED (OPTIONAL)", result.download);
  appendSpeedSection(lines, "UPLOAD SPEED (OPTIONAL)", result.upload, { showPayload: true });

  lines.push("DATA USAGE (SPEED TESTS)");
  if (result.dataUsage) {
    lines.push(`Downloaded: ${formatBytes(result.dataUsage.downloaded)}`);
    lines.push(`Uploaded: ${formatBytes(result.dataUsage.uploaded)}`);
    lines.push(`Total: ${formatBytes(result.dataUsage.total)}`);
  } else {
    lines.push("Not available.");
  }
  lines.push("");

  lines.push("ERRORS");
  if (result.errors && result.errors.length > 0) {
    for (const error of result.errors) {
      lines.push(`- ${error.scope}: ${error.code} — ${error.message}`);
    }
  } else {
    lines.push("None.");
  }
  lines.push("");

  lines.push("NOTES");
  lines.push("- IPv4 and IPv6 checks use family-specific hostnames; the browser cannot force address family directly.");
  lines.push("- An endpoint failure alongside a successful probe is not treated as proof that the internet is down.");
  lines.push("- Offline means every probe failed; a firewall or proxy blocking all endpoints can look the same.");
  lines.push("- HTTP latency measures request round-trip time over HTTP. It is not an ICMP ping.");
  lines.push("- Speed results are approximate and include protocol and server overhead. They are not a guaranteed line rate.");
  lines.push("- Download and upload tests are optional. Upload uses generated test data only, never personal files.");
  lines.push("- Endpoints used: api.ipify.org, api6.ipify.org, api64.ipify.org and speed.cloudflare.com.");

  return lines.join("\n");
}

export function reportFilename(result) {
  const source = result?.completedAt ?? result?.startedAt ?? Date.now();
  const date = new Date(source);
  if (!Number.isFinite(date.getTime())) return "my-ip-diagnostics.txt";

  const stamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");

  return `my-ip-diagnostics-${stamp}.txt`;
}

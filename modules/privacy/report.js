"use strict";

import { formatTimestamp } from "../diagnostics/format.js";
import {
  formatBaseline,
  formatCandidate,
  formatCandidateTypeCounts,
  formatProviderAttribution,
  formatResolver,
  formatRiskScore,
  privacyOverallLabel,
  privacyStatusLabel
} from "./format.js";

function appendCheck(lines, title, check) {
  lines.push(title);
  if (!check) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  lines.push(`Status: ${privacyStatusLabel(check.status)}.`);
  if (check.summary) lines.push(check.summary);
  lines.push("");
}

function appendConnectivity(lines, connectivity) {
  lines.push("NETWORK CHECK");
  if (!connectivity) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  lines.push(`Internet: ${connectivity.internet?.status ?? "unknown"}.`);
  lines.push(`IPv4 probe: ${connectivity.ipv4?.state ?? "unknown"}.`);
  lines.push(`IPv6 probe: ${connectivity.ipv6?.state ?? "unknown"}.`);
  lines.push(`Endpoints: ${connectivity.internet?.successful ?? 0} successful, ${connectivity.internet?.responded ?? 0} responded of ${connectivity.internet?.total ?? 0}.`);
  lines.push("");
}

function appendPrimary(lines, primary) {
  lines.push("PRIMARY ADDRESS");
  if (!primary) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  lines.push(`IPv4: ${primary.ipv4 ?? "Not available"}`);
  lines.push(`IPv6: ${primary.ipv6 ?? "Not available"}`);
  lines.push(`Primary used: ${primary.ip ?? "Not available"}`);
  const data = primary.intelligence?.data;
  if (data) {
    lines.push(`Provider: ${primary.intelligence.provider ?? "Unknown"}`);
    lines.push(`ASN: ${data.asn ?? "Not available"}`);
    lines.push(`ASN organization: ${data.asnOrganization ?? "Not available"}`);
    lines.push(`ISP: ${data.isp ?? "Not available"}`);
  }
  lines.push("");
}

function appendWebrtc(lines, result) {
  lines.push("WEBRTC EXPOSURE");
  if (!result?.webrtc) {
    lines.push("Not available.");
    lines.push("");
    return;
  }

  lines.push(`Test status: ${result.webrtc.testStatus ?? "unknown"}.`);
  if (result.exposure?.webrtc) {
    lines.push(`Result: ${privacyStatusLabel(result.exposure.webrtc.status)} — ${result.exposure.webrtc.summary}`);
  }
  lines.push(`Candidate types: ${formatCandidateTypeCounts(result.webrtc.byType)}.`);
  lines.push(`Public candidates: ${result.webrtc.publicCandidates?.length ?? 0}.`);
  lines.push(`Private candidates: ${result.webrtc.privateCandidates?.length ?? 0}.`);
  lines.push(`mDNS host candidates: ${result.webrtc.mdnsCandidates?.length ?? 0}.`);

  if (result.webrtc.candidates?.length) {
    lines.push("Candidates:");
    for (const candidate of result.webrtc.candidates) {
      lines.push(`- ${formatCandidate(candidate)}`);
    }
  }
  if (result.webrtc.error) {
    lines.push(`Error: ${result.webrtc.error.code} — ${result.webrtc.error.message}`);
  }
  lines.push("");
}

function appendDns(lines, dns) {
  lines.push("DNS LEAK TEST (LIMITED)");
  if (!dns) {
    lines.push("Not available.");
    lines.push("");
    return;
  }

  lines.push(`Status: ${privacyStatusLabel(dns.status)}.`);
  lines.push(dns.summary ?? "");
  if (dns.conclusion) lines.push(`Service conclusion: ${dns.conclusion}`);
  if (dns.sourceIp) lines.push(`Source IP reported by service: ${dns.sourceIp}`);
  if (dns.resolvers?.length) {
    lines.push("Observed resolvers:");
    for (const resolver of dns.resolvers) {
      lines.push(`- ${resolver.ip} — ${formatResolver(resolver)}`);
    }
  } else {
    lines.push("Observed resolvers: None.");
  }
  if (dns.error) {
    lines.push(`Error: ${dns.error.code} — ${dns.error.message}`);
  }
  lines.push("");
}

function appendExposure(lines, exposure) {
  lines.push("IP EXPOSURE");
  if (!exposure) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  appendCheck(lines, "IPv4", exposure.ipv4);
  appendCheck(lines, "IPv6", exposure.ipv6);
}

function appendIndicators(lines, indicators) {
  lines.push("VPN / PROXY INDICATORS");
  if (!indicators) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  lines.push(`Status: ${privacyStatusLabel(indicators.status)}.`);
  lines.push(indicators.summary ?? "");
  if (indicators.providers?.length) {
    lines.push(`Provider data: ${indicators.providers.join(", ")}.`);
  }
  if (indicators.signals?.length) {
    lines.push(`Signals: ${indicators.signals.join("; ")}.`);
  }
  const baseline = indicators.baseline;
  if (baseline) {
    lines.push(
      `Saved baseline: ${
        baseline.status === "not_saved"
          ? "Not saved"
          : `${baseline.baseline?.ipv4 ?? "—"} / ${baseline.baseline?.ipv6 ?? "—"}`
      }.`
    );
    if (baseline.status === "changed") lines.push("Baseline comparison: Public IP changed.");
    if (baseline.status === "unchanged") lines.push("Baseline comparison: Public IP matches.");
  }
  lines.push("");
}

function appendReputation(lines, result) {
  lines.push("IP REPUTATION (OPTIONAL)");
  const check = result.reputation;
  if (!check) {
    lines.push("Not available.");
    lines.push("");
    return;
  }
  lines.push(`Status: ${privacyStatusLabel(check.status)}.`);
  lines.push(check.summary ?? "");
  if (check.indicators?.length) {
    lines.push(`Indicators: ${check.indicators.join("; ")}.`);
  }

  const providers = result.reputationLookup?.providers;
  if (providers && typeof providers === "object") {
    for (const entry of Object.values(providers)) {
      if (!entry || (entry.status === "not_tested" && entry.error?.code !== "API_KEY_REQUIRED")) {
        continue;
      }
      lines.push(`Provider: ${entry.data?.provider ?? entry.provider} — ${entry.status}.`);
      if (entry.error) {
        lines.push(`  Error: ${entry.error.code} — ${entry.error.message}`);
      }
      if (entry.data) {
        const data = entry.data;
        lines.push(`  Attribution: ${formatProviderAttribution(data)}`);
        lines.push(`  VPN: ${data.isVpn ? "yes" : "no"}; proxy: ${data.isProxy ? "yes" : "no"}; Tor: ${data.isTor ? "yes" : "no"}; hosting: ${data.isDatacenter ? "yes" : "no"}.`);
        if ("isAbuser" in data) lines.push(`  Abuse flag: ${data.isAbuser ? "yes" : "no"}.`);
        if (Number.isFinite(data.abuserSourceCount)) {
          lines.push(`  Abuse source count: ${data.abuserSourceCount}.`);
        }
        if ("riskScore" in data) {
          lines.push(`  Provider risk score: ${formatRiskScore(data.riskScore)}.`);
        }
        if (data.vpnService) lines.push(`  VPN service: ${data.vpnService}.`);
      }
    }
  }
  lines.push("");
}

export function buildPrivacyReport(result, { generatedAt = Date.now(), version = "unknown" } = {}) {
  const lines = [
    "My IP — Privacy Dashboard Report",
    `Generated: ${formatTimestamp(generatedAt)}`,
    `Extension version: ${version}`,
    ""
  ];

  if (!result) {
    lines.push("No privacy check has been run.");
    return lines.join("\n");
  }

  lines.push(`Overall: ${privacyOverallLabel(result.status)}.`);
  lines.push(`Run started: ${formatTimestamp(result.startedAt)}`);
  lines.push(`Run completed: ${formatTimestamp(result.completedAt)}`);
  lines.push("");
  lines.push("No security score is calculated. Statuses summarize observed evidence only.");
  lines.push("");

  appendConnectivity(lines, result.connectivity);
  appendPrimary(lines, result.primary);

  lines.push("SAVED BASELINE");
  lines.push(formatBaseline(result.baseline));
  lines.push("");

  appendWebrtc(lines, result);
  appendDns(lines, result.dns);
  appendExposure(lines, result.exposure);
  appendIndicators(lines, result.indicators);
  appendReputation(lines, result);

  lines.push("ERRORS");
  if (result.errors?.length) {
    for (const error of result.errors) {
      lines.push(`- ${error.scope}: ${error.code} — ${error.message}`);
    }
  } else {
    lines.push("None.");
  }
  lines.push("");

  lines.push("LIMITATIONS");
  lines.push("- WebRTC candidates depend on the browser, STUN reachability, mDNS protection and network policy.");
  lines.push("- The DNS test observes resolvers reached by this browser through bash.ws. It is not a complete system-wide DNS leak test.");
  lines.push("- Browser DoH, cached answers, split DNS, VPN configuration and other applications are outside the DNS test.");
  lines.push("- IPQuery and ipapi.is coverage is incomplete; residential proxies, self-hosted VPNs and new exit nodes may be missed.");
  lines.push("- Hosting/datacenter data is not proof that a VPN is active. A changed IP can be normal on mobile or dynamic networks.");
  lines.push("- Reputation data can produce false positives, especially for shared, carrier-grade NAT or VPN exit addresses.");
  lines.push("- No API key is included in this report.");
  lines.push("");

  lines.push("THIRD-PARTY SERVICES");
  lines.push("- STUN: stun.cloudflare.com:3478 and stun.l.google.com:19302");
  lines.push("- DNS resolver observation: bash.ws");
  lines.push("- Risk and ownership data: api.ipquery.io; optional keyed data: api.ipapi.is");
  lines.push("- Primary address lookup: api.ipify.org for IPv4 and api6.ipify.org for IPv6");

  return lines.join("\n");
}

export function privacyReportFilename(result) {
  const source = result?.completedAt ?? result?.startedAt ?? Date.now();
  const date = new Date(source);
  if (!Number.isFinite(date.getTime())) return "my-ip-privacy.txt";

  const stamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");

  return `my-ip-privacy-${stamp}.txt`;
}

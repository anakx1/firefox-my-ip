"use strict";

import { CHANGE_STATUS } from "./constants.js";

const STATUS_LABELS = Object.freeze({
  [CHANGE_STATUS.INITIAL]: "Initial observation",
  [CHANGE_STATUS.UNCHANGED]: "Unchanged",
  [CHANGE_STATUS.IPV4_CHANGED]: "IPv4 changed",
  [CHANGE_STATUS.IPV6_CHANGED]: "IPv6 changed",
  [CHANGE_STATUS.IPV6_UNAVAILABLE]: "IPv6 unavailable",
  [CHANGE_STATUS.IPV4_UNAVAILABLE]: "IPv4 unavailable",
  [CHANGE_STATUS.IPV6_AVAILABLE]: "IPv6 became available",
  [CHANGE_STATUS.IP_BOTH_CHANGED]: "IPv4 + IPv6 changed",
  [CHANGE_STATUS.ISP_CHANGED]: "ISP changed",
  [CHANGE_STATUS.ASN_CHANGED]: "ASN changed",
  [CHANGE_STATUS.MULTIPLE_CHANGES]: "Multiple changes"
});

export function changeStatusLabel(status) {
  return STATUS_LABELS[status] ?? "Changed";
}

export function changeStatusState(status) {
  if (status === CHANGE_STATUS.INITIAL) return "initial";
  if (status === CHANGE_STATUS.IPV4_UNAVAILABLE || status === CHANGE_STATUS.IPV6_UNAVAILABLE) {
    return "warning";
  }
  if (status === CHANGE_STATUS.IPV6_AVAILABLE) return "available";
  if (status === CHANGE_STATUS.UNCHANGED) return "unchanged";
  return "changed";
}

export function changeSummaryText(record) {
  const summary = Array.isArray(record?.changeSummary) ? record.changeSummary : [];
  return summary.length > 0 ? summary.join("; ") : changeStatusLabel(record?.changeStatus);
}

export function filterHistoryRecords(records, { query = "", filter = "all" } = {}) {
  const search = typeof query === "string" ? query.trim().toLowerCase() : "";
  const selected = typeof filter === "string" ? filter : "all";

  return (Array.isArray(records) ? records : []).filter((record) => {
    if (selected === "initial" && record.changeStatus !== CHANGE_STATUS.INITIAL) return false;
    if (
      selected === "ipv4" &&
      record.changes?.ipv4 === "unchanged"
    ) {
      return false;
    }
    if (
      selected === "ipv6" &&
      record.changes?.ipv6 === "unchanged"
    ) {
      return false;
    }
    if (
      selected === "ip" &&
      record.changes?.ipv4 === "unchanged" &&
      record.changes?.ipv6 === "unchanged"
    ) {
      return false;
    }
    if (selected === "isp" && record.changes?.isp === "unchanged") return false;
    if (selected === "asn" && record.changes?.asn === "unchanged") return false;
    if (selected === "multiple" && record.changeStatus !== CHANGE_STATUS.MULTIPLE_CHANGES) {
      return false;
    }

    if (search === "") return true;
    const haystack = [
      record.ipv4,
      record.ipv6,
      record.isp,
      record.asn,
      record.changeStatus,
      changeStatusLabel(record.changeStatus),
      ...(record.changeSummary ?? [])
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(search);
  });
}

export function formatHistoryTime(value, locale) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Not available";
  try {
    return new Date(timestamp).toLocaleString(locale);
  } catch {
    return new Date(timestamp).toISOString();
  }
}

"use strict";

import { HISTORY_SCHEMA_VERSION } from "./constants.js";

const CSV_COLUMNS = [
  ["recorded_at", (record) => new Date(record.recordedAt).toISOString()],
  ["ipv4", (record) => record.ipv4],
  ["ipv6", (record) => record.ipv6],
  ["isp", (record) => record.isp],
  ["asn", (record) => record.asn],
  ["change_status", (record) => record.changeStatus],
  ["change_summary", (record) => (record.changeSummary ?? []).join("; ")],
  ["record_id", (record) => record.id]
];

function text(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
}

function safeCsvCell(value) {
  let output = text(value);
  // Prevent spreadsheet formula execution when an ISP/ASN starts with these.
  if (/^[=+\-@]/.test(output)) output = `'${output}`;
  if (/[",\r\n]/.test(output)) output = `"${output.replace(/"/g, '""')}"`;
  return output;
}

export function toCsv(records) {
  const rows = [CSV_COLUMNS.map(([column]) => column).join(",")];
  for (const record of Array.isArray(records) ? records : []) {
    rows.push(CSV_COLUMNS.map(([, read]) => safeCsvCell(read(record))).join(","));
  }
  return `${rows.join("\r\n")}\r\n`;
}

export function toJson(
  records,
  { selection = "complete", exportedAt = Date.now(), labels = [] } = {}
) {
  const recordList = Array.isArray(records) ? records : [];
  const labelList = Array.isArray(labels) ? labels : [];
  return `${JSON.stringify(
    {
      schemaVersion: HISTORY_SCHEMA_VERSION,
      exportedAt: new Date(exportedAt).toISOString(),
      selection: selection === "selected" ? "selected" : "complete",
      count: recordList.length,
      labels: labelList,
      labelCount: labelList.length,
      records: recordList
    },
    null,
    2
  )}\n`;
}

export function historyExportFilename(format, now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const extension = format === "json" ? "json" : "csv";
  return `my-ip-history-${stamp}.${extension}`;
}

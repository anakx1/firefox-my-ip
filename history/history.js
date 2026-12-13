"use strict";

import {
  changeStatusLabel,
  changeStatusState,
  changeSummaryText,
  filterHistoryRecords,
  formatHistoryTime,
  formatHistoryWeek,
  formatObservedDuration
} from "../modules/history/format.js";
import { historyExportFilename, toCsv, toJson } from "../modules/history/export.js";
import { buildHistoryInsights } from "../modules/history/insights.js";
import { MAX_IMPORT_CHARS, parseHistoryImport } from "../modules/history/import.js";
import {
  matchNetworkLabels,
  mergeNetworkLabels
} from "../modules/labels/schema.js";
import { readPreferencesState, writePreferences } from "../modules/settings/store.js";
import { showConfirm } from "../ui/dialog.js";
import { showToast } from "../ui/toast.js";

const api = globalThis.browser ?? globalThis.chrome;
const REQUEST_TIMEOUT_MS = 30_000;
const SEARCH_RENDER_DEBOUNCE_MS = 120;

const els = {
  status: document.getElementById("status"),
  storageNotice: document.getElementById("storage-notice"),
  currentIpv4: document.getElementById("current-ipv4"),
  currentIpv6: document.getElementById("current-ipv6"),
  currentIsp: document.getElementById("current-isp"),
  currentAsn: document.getElementById("current-asn"),
  currentLabels: document.getElementById("current-labels"),
  currentTime: document.getElementById("current-time"),
  previousIps: document.getElementById("previous-ips"),
  checkNow: document.getElementById("check-now"),
  insightsSummary: document.getElementById("insights-summary"),
  weeklyChanges: document.getElementById("weekly-changes"),
  weeklyNote: document.getElementById("weekly-note"),
  observedIps: document.getElementById("observed-ips"),
  historyTimeline: document.getElementById("history-timeline"),
  historyCount: document.getElementById("history-count"),
  search: document.getElementById("history-search"),
  filter: document.getElementById("history-filter"),
  selectAll: document.getElementById("select-all"),
  deleteSelected: document.getElementById("delete-selected"),
  clearHistory: document.getElementById("clear-history"),
  exportSelectedCsv: document.getElementById("export-selected-csv"),
  exportSelectedJson: document.getElementById("export-selected-json"),
  exportAllCsv: document.getElementById("export-all-csv"),
  exportAllJson: document.getElementById("export-all-json"),
  importHistory: document.getElementById("import-history"),
  importFile: document.getElementById("import-file"),
  historyBody: document.getElementById("history-body"),
  historyEmpty: document.getElementById("history-empty"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

let allRecords = [];
let networkLabels = [];
let selected = new Set();
let busy = false;
let searchRenderTimer = null;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setStatus(text, state = "idle") {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function showStorageNotice(error) {
  if (!error) {
    els.storageNotice.hidden = true;
    els.storageNotice.textContent = "";
    return;
  }
  els.storageNotice.textContent =
    error.code === "STORAGE_ERROR"
      ? `${error.message} History may be incomplete or could not be updated.`
      : error.message ?? "History storage is unavailable.";
  els.storageNotice.hidden = false;
}

function withTimeout(promise, timeoutMs, message) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

async function send(type, payload) {
  if (!api?.runtime?.sendMessage) throw new Error("Extension messaging is unavailable.");
  const response = await withTimeout(
    api.runtime.sendMessage(payload === undefined ? { type } : { type, payload }),
    REQUEST_TIMEOUT_MS,
    "The extension background did not respond in time."
  );
  if (!response || typeof response !== "object") {
    throw new Error("The extension returned an unexpected response.");
  }
  if (response.ok !== true) {
    throw new Error(response.error?.message ?? "The extension request failed.");
  }
  return { data: response.data ?? {}, meta: response.meta ?? {} };
}

function valueOrUnavailable(value) {
  return typeof value === "string" && value.trim() !== "" ? value : "Not available";
}

function recordLabels(record) {
  return matchNetworkLabels(networkLabels, record);
}

function labelsText(record) {
  const labels = recordLabels(record);
  return labels.length > 0 ? labels.map((label) => label.name).join(", ") : "Not labeled";
}

function appendLabelBadges(element, record) {
  const labels = recordLabels(record);
  if (labels.length === 0) {
    element.textContent = "—";
    return;
  }
  for (const label of labels) {
    const badge = document.createElement("span");
    badge.className = "network-label";
    badge.textContent = label.name;
    element.append(badge);
  }
}

function renderCurrent() {
  const current = allRecords[0] ?? null;
  els.currentIpv4.textContent = valueOrUnavailable(current?.ipv4);
  els.currentIpv6.textContent = valueOrUnavailable(current?.ipv6);
  els.currentIsp.textContent = valueOrUnavailable(current?.isp);
  els.currentAsn.textContent = valueOrUnavailable(current?.asn);
  els.currentLabels.textContent = current ? labelsText(current) : "Not labeled";
  els.currentTime.textContent = current ? formatHistoryTime(current.recordedAt) : "Not available";

  els.previousIps.replaceChildren();
  const seen = new Set();
  const previous = [];
  for (const record of allRecords.slice(1)) {
    for (const ip of [record.ipv4, record.ipv6]) {
      if (!ip || seen.has(ip)) continue;
      seen.add(ip);
      previous.push({ ip, at: record.recordedAt });
      if (previous.length >= 10) break;
    }
    if (previous.length >= 10) break;
  }

  if (previous.length === 0) {
    const item = document.createElement("li");
    item.className = "empty";
    item.textContent = "No previous addresses.";
    els.previousIps.append(item);
    return;
  }

  for (const entry of previous) {
    const item = document.createElement("li");
    item.textContent = `${entry.ip} — ${formatHistoryTime(entry.at)}`;
    els.previousIps.append(item);
  }
}

function filteredRecords() {
  return filterHistoryRecords(allRecords, {
    query: els.search.value,
    filter: els.filter.value,
    labels: networkLabels
  });
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
}

function renderWeeklyChart(weekly) {
  els.weeklyChanges.replaceChildren();
  const width = 560;
  const height = 180;
  const padding = { top: 12, right: 8, bottom: 30, left: 28 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const max = Math.max(1, ...weekly.map((week) => week.changes));
  const slot = plotWidth / weekly.length;
  const barWidth = Math.max(6, Math.min(44, slot * 0.58));

  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `Changes per week for the last ${weekly.length} weeks`
  });
  const grid = svgElement("g", { class: "weekly-grid" });
  for (let index = 0; index <= Math.min(4, max); index += 1) {
    const value = (max / Math.min(4, max)) * index;
    const y = padding.top + plotHeight - (value / max) * plotHeight;
    grid.append(svgElement("line", {
      x1: padding.left,
      x2: width - padding.right,
      y1: y,
      y2: y
    }));
  }
  svg.append(grid);

  weekly.forEach((week, index) => {
    const heightRatio = week.changes / max;
    const barHeight = week.changes > 0 ? Math.max(3, heightRatio * plotHeight) : 0;
    const x = padding.left + index * slot + (slot - barWidth) / 2;
    const y = padding.top + plotHeight - barHeight;
    const bar = svgElement("rect", {
      x,
      y,
      width: barWidth,
      height: barHeight,
      rx: 3,
      class: week.changes > 0 ? "week-bar has-changes" : "week-bar"
    });
    const title = svgElement("title");
    title.textContent = `${formatHistoryWeek(week.weekStart)}: ${week.changes} change${
      week.changes === 1 ? "" : "s"
    }, ${week.observations} observation${week.observations === 1 ? "" : "s"}`;
    bar.append(title);
    svg.append(bar);

    if (index === 0 || index === weekly.length - 1 || weekly.length <= 6) {
      const label = svgElement("text", {
        x: x + barWidth / 2,
        y: height - 8,
        "text-anchor": "middle",
        class: "week-label"
      });
      label.textContent = formatHistoryWeek(week.weekStart);
      svg.append(label);
    }
  });

  els.weeklyChanges.append(svg);
}

function renderInsights() {
  const insights = buildHistoryInsights(allRecords, { now: Date.now(), weeks: 8 });
  els.insightsSummary.textContent = `${insights.observations} observation${
    insights.observations === 1 ? "" : "s"
  } · ${insights.changes} change${insights.changes === 1 ? "" : "s"}`;
  els.insightsSummary.dataset.state = insights.observations > 0 ? "ok" : "idle";

  renderWeeklyChart(insights.weekly);
  els.weeklyNote.textContent =
    "Last eight weeks. Only recorded checks are counted; time between checks is not measured.";

  els.observedIps.replaceChildren();
  if (insights.addresses.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No addresses observed.";
    els.observedIps.append(empty);
  } else {
    for (const entry of insights.addresses) {
      const item = document.createElement("li");
      const address = document.createElement("strong");
      address.textContent = entry.address;
      const detail = document.createElement("span");
      detail.className = "muted";
      detail.textContent =
        ` · ${formatObservedDuration(entry.observedMs)} · ${entry.observations} observation${
          entry.observations === 1 ? "" : "s"
        } · ${entry.families.map((family) => family.toUpperCase()).join("/")} · first ${formatHistoryTime(
          entry.firstSeen
        )} · last ${formatHistoryTime(entry.lastSeen)}`;
      item.append(address, detail);
      els.observedIps.append(item);
    }
  }

  els.historyTimeline.replaceChildren();
  if (insights.timeline.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No observations yet.";
    els.historyTimeline.append(empty);
    return;
  }

  for (const record of insights.timeline.slice().reverse()) {
    const item = document.createElement("li");
    item.className = "timeline-item";
    item.dataset.state = changeStatusState(record.changeStatus);

    const marker = document.createElement("span");
    marker.className = "timeline-marker";
    marker.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "timeline-body";
    const heading = document.createElement("div");
    heading.className = "timeline-heading";
    const time = document.createElement("strong");
    time.textContent = formatHistoryTime(record.recordedAt);
    const badge = document.createElement("span");
    badge.className = "record-badge";
    badge.dataset.state = changeStatusState(record.changeStatus);
    badge.textContent = changeStatusLabel(record.changeStatus);
    heading.append(time, badge);
    const summary = document.createElement("p");
    summary.textContent = changeSummaryText(record);
    const detail = document.createElement("p");
    detail.className = "muted timeline-detail";
    const labels = recordLabels(record).map((label) => label.name);
    detail.textContent = [
      record.ipv4 ? `IPv4 ${record.ipv4}` : null,
      record.ipv6 ? `IPv6 ${record.ipv6}` : null,
      labels.length > 0 ? `Labels: ${labels.join(", ")}` : null
    ]
      .filter(Boolean)
      .join(" · ");
    body.append(heading, summary);
    if (detail.textContent !== "") body.append(detail);
    item.append(marker, body);
    els.historyTimeline.append(item);
  }
}

function makeCell(text) {
  const cell = document.createElement("td");
  cell.textContent = text;
  return cell;
}

function renderTable() {
  const records = filteredRecords();
  els.historyBody.replaceChildren();
  els.historyEmpty.hidden = records.length > 0;
  els.historyCount.textContent = `${records.length} of ${allRecords.length} record${
    allRecords.length === 1 ? "" : "s"
  }`;

  for (const record of records) {
    const row = document.createElement("tr");

    const selectCell = document.createElement("td");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selected.has(record.id);
    checkbox.setAttribute("aria-label", `Select record from ${formatHistoryTime(record.recordedAt)}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selected.add(record.id);
      else selected.delete(record.id);
      renderSelection(records);
      announce(checkbox.checked ? "Record selected." : "Record unselected.");
    });
    selectCell.append(checkbox);
    row.append(selectCell);

    row.append(makeCell(formatHistoryTime(record.recordedAt)));
    row.append(makeCell(valueOrUnavailable(record.ipv4)));
    row.append(makeCell(valueOrUnavailable(record.ipv6)));
    row.append(makeCell(valueOrUnavailable(record.isp)));
    row.append(makeCell(valueOrUnavailable(record.asn)));

    const labelsCell = document.createElement("td");
    labelsCell.className = "labels-cell";
    appendLabelBadges(labelsCell, record);
    row.append(labelsCell);

    const changeCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "record-badge";
    badge.dataset.state = changeStatusState(record.changeStatus);
    badge.textContent = changeStatusLabel(record.changeStatus);
    changeCell.append(badge);
    row.append(changeCell);
    row.append(makeCell(changeSummaryText(record)));
    els.historyBody.append(row);
  }

  renderSelection(records);
}

function renderSelection(records = filteredRecords()) {
  const visibleIds = records.map((record) => record.id);
  const selectedVisible = visibleIds.filter((id) => selected.has(id)).length;
  els.selectAll.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
  els.selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;

  const hasSelected = selected.size > 0;
  els.deleteSelected.disabled = !hasSelected;
  els.exportSelectedCsv.disabled = !hasSelected;
  els.exportSelectedJson.disabled = !hasSelected;
  els.exportAllCsv.disabled = allRecords.length === 0;
  els.exportAllJson.disabled = allRecords.length === 0;
}

function render() {
  renderCurrent();
  renderInsights();
  renderTable();
  els.updated.textContent = `${allRecords.length} local record${allRecords.length === 1 ? "" : "s"} loaded.`;
  setStatus(allRecords.length > 0 ? "Loaded" : "No history", allRecords.length > 0 ? "ok" : "idle");
}

async function loadLabels() {
  const state = await readPreferencesState({ area: api?.storage?.local });
  networkLabels = state.preferences.networkLabels;
  if (state.error) showStorageNotice(state.error);
}

async function init() {
  await loadLabels();
  await load();
}

async function load() {
  try {
    const { data } = await send("history:list");
    allRecords = Array.isArray(data.records) ? data.records : [];
    const ids = new Set(allRecords.map((record) => record.id));
    selected = new Set([...selected].filter((id) => ids.has(id)));
    showStorageNotice(data.error);
    render();
    announce(
      allRecords.length > 0
        ? `IP history loaded with ${allRecords.length} records.`
        : "IP history is empty."
    );
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "History could not be loaded."
    });
    announce("IP history could not be loaded.");
  }
}

async function checkNow() {
  if (busy) return;
  busy = true;
  els.checkNow.disabled = true;
  setStatus("Checking…", "loading");
  announce("Checking the current public IP.");

  try {
    const { meta } = await send("ip:get", { force: true });
    await load();
    if (meta?.history?.error) {
      showStorageNotice(meta.history.error);
      setStatus("Checked with history warning", "warning");
    } else {
      setStatus("Check complete", "ok");
      announce("IP check complete.");
    }
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "The check failed."
    });
    announce("The IP check failed.");
  } finally {
    busy = false;
    els.checkNow.disabled = false;
  }
}

async function deleteSelected() {
  if (busy || selected.size === 0) return;
  const count = selected.size;
  const confirmed = await showConfirm({
    title: "Delete selected records?",
    message: `Delete ${count} selected history record${count === 1 ? "" : "s"}?`,
    confirmLabel: "Delete records",
    danger: true
  });
  if (!confirmed) return;

  busy = true;
  try {
    await send("history:delete", { ids: [...selected] });
    selected.clear();
    await load();
    setStatus("Deleted", "ok");
    showToast(`${count} history record${count === 1 ? "" : "s"} deleted`, { kind: "success" });
    announce(`${count} history record${count === 1 ? "" : "s"} deleted.`);
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "Selected records could not be deleted."
    });
    showToast("Selected records could not be deleted", { kind: "error" });
  } finally {
    busy = false;
  }
}

async function clearHistory() {
  if (busy) return;
  const confirmed = await showConfirm({
    title: "Clear all IP history?",
    message: "Clear all local IP history? This cannot be undone.",
    confirmLabel: "Clear history",
    danger: true
  });
  if (!confirmed) return;

  busy = true;
  try {
    await send("history:clear");
    selected.clear();
    await load();
    setStatus("Cleared", "ok");
    showToast("IP history cleared", { kind: "success" });
    announce("IP history cleared.");
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "History could not be cleared."
    });
    showToast("IP history could not be cleared", { kind: "error" });
  } finally {
    busy = false;
  }
}

function download(text, filename, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function exportRecords(format, selection) {
  const records =
    selection === "selected"
      ? allRecords.filter((record) => selected.has(record.id))
      : [...allRecords];
  if (records.length === 0) {
    announce("There are no records to export.");
    return;
  }

  const now = Date.now();
  const text =
    format === "json"
      ? toJson(records, { selection, exportedAt: now, labels: networkLabels })
      : toCsv(records);
  download(
    text,
    historyExportFilename(format, now),
    format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8"
  );
  announce(`Exported ${records.length} history record${records.length === 1 ? "" : "s"}.`);
}

async function importHistory(event) {
  const input = event.currentTarget;
  const file = input.files?.[0] ?? null;
  input.value = "";
  if (!file || busy) return;

  if (Number(file.size) > MAX_IMPORT_CHARS) {
    setStatus("Import error", "error");
    showToast("The selected history file is too large", { kind: "error" });
    announce("The selected history file is too large.");
    return;
  }

  let parsed;
  try {
    parsed = parseHistoryImport(await file.text());
  } catch {
    setStatus("Import error", "error");
    showToast("The selected history file could not be read", { kind: "error" });
    announce("The selected history file could not be read.");
    return;
  }

  if (!parsed.ok) {
    setStatus("Import error", "error");
    showToast(parsed.error.message, { kind: "error" });
    announce(parsed.error.message);
    return;
  }

  const skippedNote =
    parsed.skipped > 0
      ? ` ${parsed.skipped} invalid or duplicate record${parsed.skipped === 1 ? "" : "s"} will be skipped.`
      : "";
  const labelsNote =
    parsed.labels.length > 0
      ? ` ${parsed.labels.length} network label${parsed.labels.length === 1 ? "" : "s"} will be merged.`
      : "";
  const confirmed = await showConfirm({
    title: "Import history records?",
    message: `Import ${parsed.records.length} valid history record${
      parsed.records.length === 1 ? "" : "s"
    }?${skippedNote}${labelsNote} Existing records and labels are kept.`,
    confirmLabel: "Import records"
  });
  if (!confirmed) return;

  busy = true;
  els.importHistory.disabled = true;
  setStatus("Importing…", "loading");
  announce("Importing history records.");

  try {
    let labelsImported = 0;
    let labelsError = null;
    if (parsed.labels.length > 0) {
      const merged = mergeNetworkLabels(networkLabels, parsed.labels);
      const result = await writePreferences({
        area: api?.storage?.local,
        patch: { networkLabels: merged },
        onError: () => {}
      });
      if (result.error) {
        labelsError = result.error;
      } else {
        networkLabels = result.preferences.networkLabels;
        labelsImported = parsed.labels.length;
      }
    }

    const { data } = await send("history:import", { records: parsed.records });
    await load();
    setStatus("Imported", "ok");
    const imported = Number.isFinite(data.imported) ? data.imported : 0;
    const skipped = Number.isFinite(data.skipped) ? data.skipped : 0;
    const labelsText =
      labelsImported > 0 ? ` and ${labelsImported} network label${labelsImported === 1 ? "" : "s"}` : "";
    const message = `${imported} history record${imported === 1 ? "" : "s"}${labelsText} imported${
      skipped > 0 ? `; ${skipped} skipped` : ""
    }`;
    showToast(message, { kind: labelsError ? "warning" : "success" });
    if (labelsError) {
      showStorageNotice(labelsError);
      announce(`${message}. Network labels could not be saved.`);
    } else {
      announce(`${message}.`);
    }
  } catch (error) {
    setStatus("Import error", "error");
    showToast(error instanceof Error ? error.message : "History could not be imported", {
      kind: "error"
    });
    announce("History could not be imported.");
  } finally {
    busy = false;
    els.importHistory.disabled = false;
  }
}

function updateSelectionFromVisible() {
  const visible = filteredRecords();
  if (els.selectAll.checked) {
    for (const record of visible) selected.add(record.id);
  } else {
    for (const record of visible) selected.delete(record.id);
  }
  renderTable();
}

function scheduleTableRender() {
  if (searchRenderTimer !== null) clearTimeout(searchRenderTimer);
  searchRenderTimer = setTimeout(() => {
    searchRenderTimer = null;
    renderTable();
  }, SEARCH_RENDER_DEBOUNCE_MS);
}

els.search.addEventListener("input", scheduleTableRender);
els.filter.addEventListener("change", () => renderTable());
els.selectAll.addEventListener("change", updateSelectionFromVisible);
els.deleteSelected.addEventListener("click", () => void deleteSelected());
els.clearHistory.addEventListener("click", () => void clearHistory());
els.checkNow.addEventListener("click", () => void checkNow());
els.exportSelectedCsv.addEventListener("click", () => exportRecords("csv", "selected"));
els.exportSelectedJson.addEventListener("click", () => exportRecords("json", "selected"));
els.exportAllCsv.addEventListener("click", () => exportRecords("csv", "complete"));
els.exportAllJson.addEventListener("click", () => exportRecords("json", "complete"));
els.importHistory.addEventListener("click", () => {
  if (!busy) els.importFile.click();
});
els.importFile.addEventListener("change", (event) => void importHistory(event));
globalThis.addEventListener?.("pagehide", () => {
  if (searchRenderTimer !== null) {
    clearTimeout(searchRenderTimer);
    searchRenderTimer = null;
  }
});

void init();

"use strict";

import {
  changeStatusLabel,
  changeStatusState,
  changeSummaryText,
  filterHistoryRecords,
  formatHistoryTime
} from "../modules/history/format.js";
import { historyExportFilename, toCsv, toJson } from "../modules/history/export.js";

const api = globalThis.browser ?? globalThis.chrome;
const REQUEST_TIMEOUT_MS = 30_000;

const els = {
  status: document.getElementById("status"),
  storageNotice: document.getElementById("storage-notice"),
  currentIpv4: document.getElementById("current-ipv4"),
  currentIpv6: document.getElementById("current-ipv6"),
  currentIsp: document.getElementById("current-isp"),
  currentAsn: document.getElementById("current-asn"),
  currentTime: document.getElementById("current-time"),
  previousIps: document.getElementById("previous-ips"),
  checkNow: document.getElementById("check-now"),
  monitoring: document.getElementById("monitoring"),
  notificationsEnabled: document.getElementById("notifications-enabled"),
  notifyIpChanged: document.getElementById("notify-ip-changed"),
  notifyIpv4Unavailable: document.getElementById("notify-ipv4-unavailable"),
  notifyIpv6Available: document.getElementById("notify-ipv6-available"),
  notifyIspChanged: document.getElementById("notify-isp-changed"),
  maxRecords: document.getElementById("max-records"),
  maxAgeDays: document.getElementById("max-age-days"),
  saveSettings: document.getElementById("save-settings"),
  settingsStatus: document.getElementById("settings-status"),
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
  historyBody: document.getElementById("history-body"),
  historyEmpty: document.getElementById("history-empty"),
  updated: document.getElementById("updated"),
  live: document.getElementById("live")
};

let allRecords = [];
let settings = null;
let monitoringSupported = true;
let selected = new Set();
let busy = false;
let notificationPermissionWarning = false;

function announce(text) {
  if (els.live) els.live.textContent = text;
}

function setStatus(text, state = "idle") {
  els.status.textContent = text;
  els.status.dataset.state = state;
}

function setSettingsStatus(text) {
  els.settingsStatus.textContent = text;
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

function renderCurrent() {
  const current = allRecords[0] ?? null;
  els.currentIpv4.textContent = valueOrUnavailable(current?.ipv4);
  els.currentIpv6.textContent = valueOrUnavailable(current?.ipv6);
  els.currentIsp.textContent = valueOrUnavailable(current?.isp);
  els.currentAsn.textContent = valueOrUnavailable(current?.asn);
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
    filter: els.filter.value
  });
}

function renderSettings() {
  const current = settings ?? {};
  const notifications = current.notifications ?? {};
  const retention = current.retention ?? {};

  els.monitoring.value = current.monitoring ?? "manual";
  els.monitoring.disabled = !monitoringSupported;
  els.notificationsEnabled.checked = notifications.enabled === true;
  els.notifyIpChanged.checked = notifications.ipChanged !== false;
  els.notifyIpv4Unavailable.checked = notifications.ipv4Unavailable !== false;
  els.notifyIpv6Available.checked = notifications.ipv6BecameAvailable !== false;
  els.notifyIspChanged.checked = notifications.ispChanged !== false;
  els.maxRecords.value = String(retention.maxRecords ?? 500);
  els.maxAgeDays.value = String(retention.maxAgeDays ?? 90);

  if (!monitoringSupported) {
    setSettingsStatus("The alarms API is unavailable; automatic monitoring cannot be scheduled.");
  } else if (current.monitoring && current.monitoring !== "manual") {
    setSettingsStatus(`Automatic monitoring is enabled every ${current.monitoring} minutes.`);
  } else {
    setSettingsStatus("Manual only. No automatic checks are scheduled.");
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
  renderSettings();
  renderTable();
  els.updated.textContent = `${allRecords.length} local record${allRecords.length === 1 ? "" : "s"} loaded.`;
  setStatus(allRecords.length > 0 ? "Loaded" : "No history", allRecords.length > 0 ? "ok" : "idle");
}

async function load() {
  try {
    const { data } = await send("history:list");
    allRecords = Array.isArray(data.records) ? data.records : [];
    settings = data.settings ?? null;
    monitoringSupported = data.monitoringSupported !== false;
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

async function ensureNotificationPermission() {
  if (!els.notificationsEnabled.checked) return true;
  if (!api?.permissions?.request) return true;
  try {
    return Boolean(await api.permissions.request({ permissions: ["notifications"] }));
  } catch {
    return false;
  }
}

function formSettings() {
  return {
    monitoring: els.monitoring.value,
    notifications: {
      enabled: els.notificationsEnabled.checked,
      ipChanged: els.notifyIpChanged.checked,
      ipv4Unavailable: els.notifyIpv4Unavailable.checked,
      ipv6BecameAvailable: els.notifyIpv6Available.checked,
      ispChanged: els.notifyIspChanged.checked
    },
    retention: {
      maxRecords: Number(els.maxRecords.value),
      maxAgeDays: Number(els.maxAgeDays.value)
    }
  };
}

async function saveSettings() {
  if (busy) return;
  busy = true;
  els.saveSettings.disabled = true;
  setStatus("Saving…", "loading");

  try {
    if (!(await ensureNotificationPermission())) {
      els.notificationsEnabled.checked = false;
      notificationPermissionWarning = true;
      setSettingsStatus("Notification permission was not granted; notifications remain disabled.");
    }

    const { data } = await send("history:settings:set", { settings: formSettings() });
    settings = data.settings ?? settings;
    monitoringSupported = data.monitoring?.supported ?? monitoringSupported;
    renderSettings();
    if (data.monitoring?.error) {
      setSettingsStatus(data.monitoring.error.message);
      setStatus("Settings saved with a warning", "warning");
    } else {
      setStatus("Settings saved", "ok");
      announce("History settings saved.");
    }
    await load();
    if (notificationPermissionWarning) {
      setSettingsStatus("Notification permission was not granted; notifications remain disabled.");
      setStatus("Settings saved without notifications", "warning");
      notificationPermissionWarning = false;
    }
  } catch (error) {
    notificationPermissionWarning = false;
    setStatus("Error", "error");
    setSettingsStatus(error instanceof Error ? error.message : "Settings could not be saved.");
    announce("History settings could not be saved.");
  } finally {
    busy = false;
    els.saveSettings.disabled = false;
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
  if (!globalThis.confirm(`Delete ${count} selected history record${count === 1 ? "" : "s"}?`)) {
    return;
  }

  busy = true;
  try {
    await send("history:delete", { ids: [...selected] });
    selected.clear();
    await load();
    setStatus("Deleted", "ok");
    announce(`${count} history record${count === 1 ? "" : "s"} deleted.`);
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "Selected records could not be deleted."
    });
  } finally {
    busy = false;
  }
}

async function clearHistory() {
  if (busy || !globalThis.confirm("Clear all local IP history? This cannot be undone.")) return;

  busy = true;
  try {
    await send("history:clear");
    selected.clear();
    await load();
    setStatus("Cleared", "ok");
    announce("IP history cleared.");
  } catch (error) {
    setStatus("Error", "error");
    showStorageNotice({
      code: "STORAGE_ERROR",
      message: error instanceof Error ? error.message : "History could not be cleared."
    });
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
      ? toJson(records, { selection, exportedAt: now })
      : toCsv(records);
  download(
    text,
    historyExportFilename(format, now),
    format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8"
  );
  announce(`Exported ${records.length} history record${records.length === 1 ? "" : "s"}.`);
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

els.search.addEventListener("input", () => renderTable());
els.filter.addEventListener("change", () => renderTable());
els.selectAll.addEventListener("change", updateSelectionFromVisible);
els.deleteSelected.addEventListener("click", () => void deleteSelected());
els.clearHistory.addEventListener("click", () => void clearHistory());
els.saveSettings.addEventListener("click", () => void saveSettings());
els.checkNow.addEventListener("click", () => void checkNow());
els.exportSelectedCsv.addEventListener("click", () => exportRecords("csv", "selected"));
els.exportSelectedJson.addEventListener("click", () => exportRecords("json", "selected"));
els.exportAllCsv.addEventListener("click", () => exportRecords("csv", "complete"));
els.exportAllJson.addEventListener("click", () => exportRecords("json", "complete"));

void load();

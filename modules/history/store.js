"use strict";

import {
  DEFAULT_RETENTION,
  HISTORY_KEY,
  HISTORY_SETTINGS_KEY,
  RETENTION_LIMITS,
  createEmptyHistory
} from "./constants.js";
import {
  normalizeHistory,
  normalizeHistoryRecord,
  normalizeHistorySettings,
  normalizeNotificationState,
  normalizePendingRemovals
} from "./schema.js";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storageError(message = "Could not access extension storage.") {
  return { code: "STORAGE_ERROR", message };
}

function clampRetention(retention) {
  const input = isPlainObject(retention) ? retention : {};
  const maxRecords = Number(input.maxRecords);
  const maxAgeDays = Number(input.maxAgeDays);
  return {
    maxRecords:
      Number.isFinite(maxRecords) && maxRecords > 0
        ? Math.min(
            RETENTION_LIMITS.maxRecords,
            Math.max(RETENTION_LIMITS.minRecords, Math.trunc(maxRecords))
          )
        : DEFAULT_RETENTION.maxRecords,
    maxAgeDays:
      Number.isFinite(maxAgeDays) && maxAgeDays > 0
        ? Math.min(
            RETENTION_LIMITS.maxAgeDays,
            Math.max(RETENTION_LIMITS.minAgeDays, Math.trunc(maxAgeDays))
          )
        : DEFAULT_RETENTION.maxAgeDays
  };
}

export function pruneHistory(history, retention, now = Date.now()) {
  const limits = clampRetention(retention);
  const cutoff = now - limits.maxAgeDays * 24 * 60 * 60 * 1000;
  const records = (Array.isArray(history?.records) ? history.records : [])
    .filter((record) => record.recordedAt >= cutoff)
    .sort((left, right) => {
      if (right.recordedAt !== left.recordedAt) return right.recordedAt - left.recordedAt;
      return right.id.localeCompare(left.id);
    })
    .slice(0, limits.maxRecords);

  return {
    schemaVersion: history?.schemaVersion ?? 1,
    records,
    notificationState: history?.notificationState ?? {
      lastSignature: null,
      lastNotifiedAt: null,
      queued: null
    },
    pendingRemovals: normalizePendingRemovals(history?.pendingRemovals),
    updatedAt: now
  };
}

/**
 * Safe, local-only history storage. Writes are serialized inside this store so
 * an alarm and a popup check cannot overwrite each other's read-modify-write
 * cycle. Storage failures are reported but never thrown.
 */
export function createHistoryStore({ area, now = Date.now, onError = () => {} } = {}) {
  if (!area || typeof area.get !== "function" || typeof area.set !== "function") {
    throw new TypeError("createHistoryStore requires a storage area with get/set");
  }

  let queue = Promise.resolve();

  function serialized(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  async function readRaw(key) {
    const data = await area.get([key]);
    return data?.[key];
  }

  async function readHistoryUnsafe() {
    const raw = await readRaw(HISTORY_KEY);
    if (raw === undefined || raw === null) {
      return { history: createEmptyHistory(now), error: null };
    }

    const history = normalizeHistory(raw, now());
    if (!history) {
      onError(new Error("Stored IP history is invalid."));
      return {
        history: createEmptyHistory(now),
        error: storageError("Stored IP history is invalid.")
      };
    }
    return { history, error: null };
  }

  async function writeHistoryUnsafe(history) {
    const normalized = normalizeHistory(history, now());
    if (!normalized) return { history: null, error: storageError("IP history is invalid.") };
    try {
      await area.set({ [HISTORY_KEY]: normalized });
      return { history: normalized, error: null };
    } catch (error) {
      onError(error);
      return { history: null, error: storageError() };
    }
  }

  return {
    async readHistory() {
      try {
        return await readHistoryUnsafe();
      } catch (error) {
        onError(error);
        return { history: createEmptyHistory(now), error: storageError() };
      }
    },

    async readSettings() {
      try {
        const raw = await readRaw(HISTORY_SETTINGS_KEY);
        return {
          settings: normalizeHistorySettings(raw, now()),
          error: null
        };
      } catch (error) {
        onError(error);
        return {
          settings: normalizeHistorySettings(null, now()),
          error: storageError()
        };
      }
    },

    async writeSettings(settings) {
      return serialized(async () => {
        const normalized = normalizeHistorySettings(settings, now());
        try {
          await area.set({ [HISTORY_SETTINGS_KEY]: normalized });
          return { settings: normalized, error: null };
        } catch (error) {
          onError(error);
          return { settings: null, error: storageError() };
        }
      });
    },

    async appendRecord(
      record,
      { retention = DEFAULT_RETENTION, pendingRemovals } = {}
    ) {
      return serialized(async () => {
        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return { saved: false, history: null, record: null, error: storageError() };
        }

        const normalizedRecord = normalizeHistoryRecord(record, now());
        if (!normalizedRecord) {
          return {
            saved: false,
            history: read.history,
            record: null,
            error: { code: "INVALID_RECORD", message: "IP history record is invalid." }
          };
        }

        if (read.history.records.some((item) => item.id === normalizedRecord.id)) {
          return {
            saved: false,
            history: read.history,
            record: normalizedRecord,
            error: null,
            reason: "duplicate_id"
          };
        }

        const next = pruneHistory(
          {
            ...read.history,
            records: [normalizedRecord, ...read.history.records],
            pendingRemovals:
              pendingRemovals === undefined
                ? read.history.pendingRemovals
                : normalizePendingRemovals(pendingRemovals)
          },
          retention,
          now()
        );
        const write = await writeHistoryUnsafe(next);
        return {
          saved: Boolean(write.history),
          history: write.history ?? read.history,
          record: normalizedRecord,
          error: write.error
        };
      });
    },

    async deleteRecords(ids) {
      return serialized(async () => {
        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return { deleted: 0, history: null, error: storageError() };
        }

        const removeIds = new Set(
          (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id !== "")
        );
        if (removeIds.size === 0) {
          return { deleted: 0, history: read.history, error: null };
        }

        const records = read.history.records.filter((record) => !removeIds.has(record.id));
        const deleted = read.history.records.length - records.length;
        if (deleted === 0) {
          return { deleted: 0, history: read.history, error: null };
        }

        const write = await writeHistoryUnsafe({
          ...read.history,
          records,
          updatedAt: now()
        });
        return {
          deleted: write.history ? deleted : 0,
          history: write.history ?? read.history,
          error: write.error
        };
      });
    },

    async importRecords(records, { retention = DEFAULT_RETENTION } = {}) {
      return serialized(async () => {
        const input = Array.isArray(records) ? records : null;
        if (!input) {
          return {
            imported: 0,
            skipped: 0,
            total: 0,
            history: null,
            error: { code: "INVALID_RECORD", message: "Imported history records are invalid." }
          };
        }
        if (input.length > RETENTION_LIMITS.maxRecords) {
          return {
            imported: 0,
            skipped: 0,
            total: input.length,
            history: null,
            error: {
              code: "TOO_MANY_RECORDS",
              message: `A history import may contain at most ${RETENTION_LIMITS.maxRecords} records.`
            }
          };
        }

        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return {
            imported: 0,
            skipped: input.length,
            total: input.length,
            history: null,
            error: storageError()
          };
        }

        const existingIds = new Set(read.history.records.map((record) => record.id));
        const importedRecords = [];
        let skipped = 0;

        for (const raw of input) {
          const record = normalizeHistoryRecord(raw, now());
          if (!record || existingIds.has(record.id)) {
            skipped += 1;
            continue;
          }
          existingIds.add(record.id);
          importedRecords.push(record);
        }

        if (importedRecords.length === 0) {
          return {
            imported: 0,
            skipped,
            total: input.length,
            history: read.history,
            error: null
          };
        }

        const next = pruneHistory(
          {
            ...read.history,
            records: [...importedRecords, ...read.history.records],
            updatedAt: now()
          },
          retention,
          now()
        );
        const write = await writeHistoryUnsafe(next);
        if (!write.history) {
          return {
            imported: 0,
            skipped: input.length,
            total: input.length,
            history: read.history,
            error: write.error
          };
        }

        const retainedIds = new Set(write.history.records.map((record) => record.id));
        const imported = importedRecords.filter((record) => retainedIds.has(record.id)).length;
        return {
          imported,
          skipped: input.length - imported,
          total: input.length,
          history: write.history,
          error: null
        };
      });
    },

    async clearHistory() {
      return serialized(async () => {
        try {
          if (typeof area.remove === "function") {
            await area.remove(HISTORY_KEY);
          } else {
            await area.set({ [HISTORY_KEY]: null });
          }
          return { cleared: true, error: null };
        } catch (error) {
          onError(error);
          return { cleared: false, error: storageError() };
        }
      });
    },

    async prune(retention) {
      return serialized(async () => {
        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return { history: null, error: storageError() };
        }

        const next = pruneHistory(read.history, retention, now());
        if (next.records.length === read.history.records.length) {
          return { history: read.history, error: null };
        }
        const write = await writeHistoryUnsafe(next);
        return { history: write.history ?? read.history, error: write.error };
      });
    },

    async writePendingRemovals(pendingRemovals) {
      return serialized(async () => {
        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return { saved: false, history: null, error: storageError() };
        }

        const next = {
          ...read.history,
          pendingRemovals: normalizePendingRemovals(pendingRemovals),
          updatedAt: now()
        };
        const write = await writeHistoryUnsafe(next);
        return {
          saved: Boolean(write.history),
          history: write.history ?? read.history,
          error: write.error
        };
      });
    },

    async writeNotificationState(state) {
      return serialized(async () => {
        let read;
        try {
          read = await readHistoryUnsafe();
        } catch (error) {
          onError(error);
          return { saved: false, error: storageError() };
        }

        const next = {
          ...read.history,
          notificationState: normalizeNotificationState(state, now()),
          updatedAt: now()
        };
        const write = await writeHistoryUnsafe(next);
        return { saved: Boolean(write.history), error: write.error };
      });
    }
  };
}

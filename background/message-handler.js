"use strict";

import { AppError, ErrorCode, toErrorInfo } from "../modules/utils/errors.js";
import { RETENTION_LIMITS } from "../modules/history/constants.js";

export const SUPPORTED_TYPE = "ip:get";
export const HISTORY_TYPES = Object.freeze([
  "history:list",
  "history:clear",
  "history:delete",
  "history:import",
  "history:settings:get",
  "history:settings:set"
]);
export const WEBHOOK_TYPES = Object.freeze(["webhook:test"]);
export const PROTOCOL_VERSION = 4;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

function success(data) {
  return {
    ok: true,
    data,
    meta: { protocolVersion: PROTOCOL_VERSION }
  };
}

function validateHistoryPayload(type, payload) {
  if (payload !== undefined && !isPlainObject(payload)) return false;
  if (
    type !== "history:delete" &&
    type !== "history:import" &&
    type !== "history:settings:set"
  ) {
    return true;
  }
  if (!isPlainObject(payload)) return false;

  if (type === "history:delete") {
    if (!Array.isArray(payload.ids) || payload.ids.length > RETENTION_LIMITS.maxRecords) return false;
    return payload.ids.every(
      (id) => typeof id === "string" && id.length > 0 && id.length <= 100
    );
  }

  if (type === "history:import") {
    if (!Array.isArray(payload.records) || payload.records.length > RETENTION_LIMITS.maxRecords) {
      return false;
    }
    return payload.records.every(isPlainObject);
  }

  return isPlainObject(payload.settings);
}

async function handleHistory(type, payload, history) {
  if (type === "history:list") {
    return success(await history.list());
  }
  if (type === "history:settings:get") {
    return success(await history.getSettings());
  }
  if (type === "history:settings:set") {
    const data = await history.setSettings(payload.settings);
    if (data.error) {
      throw new AppError(ErrorCode.STORAGE_ERROR, { message: data.error.message });
    }
    return success(data);
  }
  if (type === "history:delete") {
    const data = await history.deleteRecords(payload.ids);
    if (data.error) {
      throw new AppError(ErrorCode.STORAGE_ERROR, { message: data.error.message });
    }
    return success(data);
  }
  if (type === "history:import") {
    const data = await history.importRecords(payload.records);
    if (data.error) {
      const code =
        data.error.code === "TOO_MANY_RECORDS" || data.error.code === "INVALID_RECORD"
          ? ErrorCode.INVALID_MESSAGE
          : ErrorCode.STORAGE_ERROR;
      throw new AppError(code, { message: data.error.message });
    }
    return success(data);
  }
  if (type === "history:clear") {
    const data = await history.clearHistory();
    if (data.error) {
      throw new AppError(ErrorCode.STORAGE_ERROR, { message: data.error.message });
    }
    return success(data);
  }
  return failure(ErrorCode.UNKNOWN_MESSAGE, "Unsupported message type.");
}

/**
 * Builds the `runtime.onMessage` listener.
 *
 * Returning `false` synchronously means "not handled" and produces no response;
 * that is used for messages from an unexpected sender. Malformed but trusted
 * messages get a structured error envelope instead of silence.
 */
export function createMessageHandler({
  getResult,
  history,
  webhook,
  runtimeId,
  logger = () => {}
} = {}) {
  if (typeof getResult !== "function") {
    throw new TypeError("createMessageHandler requires a getResult function");
  }

  return function handleMessage(message, sender) {
    if (typeof runtimeId === "string" && (!sender || sender.id !== runtimeId)) {
      return false;
    }

    if (!isPlainObject(message) || typeof message.type !== "string") {
      return Promise.resolve(failure(ErrorCode.UNKNOWN_MESSAGE, "Unrecognized message."));
    }

    const isHistoryType = HISTORY_TYPES.includes(message.type);
    const isWebhookType = WEBHOOK_TYPES.includes(message.type);
    if (message.type !== SUPPORTED_TYPE && !isHistoryType && !isWebhookType) {
      return Promise.resolve(failure(ErrorCode.UNKNOWN_MESSAGE, "Unsupported message type."));
    }
    if (isHistoryType && !history) {
      return Promise.resolve(failure(ErrorCode.UNKNOWN_MESSAGE, "Unsupported message type."));
    }
    if (isWebhookType && !webhook) {
      return Promise.resolve(failure(ErrorCode.UNKNOWN_MESSAGE, "Unsupported message type."));
    }

    const payload = message.payload;
    if (payload !== undefined && !isPlainObject(payload)) {
      return Promise.resolve(failure(ErrorCode.INVALID_MESSAGE, "The message payload must be an object."));
    }

    if (isWebhookType) {
      return (async () => {
        try {
          return success(await webhook.test());
        } catch (error) {
          logger(error);
          return { ok: false, error: { code: "WEBHOOK_ERROR", message: "The webhook test failed." } };
        }
      })();
    }

    if (isHistoryType) {
      if (!validateHistoryPayload(message.type, payload)) {
        return Promise.resolve(failure(ErrorCode.INVALID_MESSAGE, "The message payload was invalid."));
      }

      return (async () => {
        try {
          return await handleHistory(message.type, payload, history);
        } catch (error) {
          logger(error);
          return { ok: false, error: toErrorInfo(error) };
        }
      })();
    }

    if (payload && "force" in payload && typeof payload.force !== "boolean") {
      return Promise.resolve(failure(ErrorCode.INVALID_MESSAGE, "The force flag must be a boolean."));
    }
    if (
      payload &&
      "recordHistory" in payload &&
      typeof payload.recordHistory !== "boolean"
    ) {
      return Promise.resolve(
        failure(ErrorCode.INVALID_MESSAGE, "The recordHistory flag must be a boolean.")
      );
    }
    if (
      payload &&
      "includeIntelligence" in payload &&
      typeof payload.includeIntelligence !== "boolean"
    ) {
      return Promise.resolve(
        failure(ErrorCode.INVALID_MESSAGE, "The includeIntelligence flag must be a boolean.")
      );
    }

    const options = { force: payload?.force === true };
    if (payload && "recordHistory" in payload) options.recordHistory = payload.recordHistory;
    if (payload && "includeIntelligence" in payload) {
      options.includeIntelligence = payload.includeIntelligence;
    }

    return (async () => {
      try {
        const output = await getResult(options);
        if (!isPlainObject(output) || !isPlainObject(output.result)) {
          throw new AppError(ErrorCode.INTERNAL);
        }

        return {
          ok: true,
          data: output.result,
          meta: {
            ...(isPlainObject(output.meta) ? output.meta : {}),
            protocolVersion: PROTOCOL_VERSION
          }
        };
      } catch (error) {
        logger(error);
        return { ok: false, error: toErrorInfo(error) };
      }
    })();
  };
}

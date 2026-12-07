"use strict";

import { AppError, ErrorCode, toErrorInfo } from "../modules/utils/errors.js";

export const SUPPORTED_TYPE = "ip:get";
export const PROTOCOL_VERSION = 2;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Builds the `runtime.onMessage` listener.
 *
 * Returning `false` synchronously means "not handled" and produces no response;
 * that is used for messages from an unexpected sender. Malformed but trusted
 * messages get a structured error envelope instead of silence.
 */
export function createMessageHandler({ getResult, runtimeId, logger = () => {} } = {}) {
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

    if (message.type !== SUPPORTED_TYPE) {
      return Promise.resolve(failure(ErrorCode.UNKNOWN_MESSAGE, "Unsupported message type."));
    }

    const payload = message.payload;
    if (payload !== undefined && !isPlainObject(payload)) {
      return Promise.resolve(failure(ErrorCode.INVALID_MESSAGE, "The message payload must be an object."));
    }

    if (payload && "force" in payload && typeof payload.force !== "boolean") {
      return Promise.resolve(failure(ErrorCode.INVALID_MESSAGE, "The force flag must be a boolean."));
    }

    const force = payload?.force === true;

    return (async () => {
      try {
        const output = await getResult({ force });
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

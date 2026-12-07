"use strict";

/**
 * Stable error codes shared between the background page and the popup.
 * Codes are safe to send across the messaging boundary; details/causes are not.
 */
export const ErrorCode = Object.freeze({
  TIMEOUT: "TIMEOUT",
  NETWORK: "NETWORK",
  HTTP_ERROR: "HTTP_ERROR",
  RATE_LIMIT: "RATE_LIMIT",
  INVALID_RESPONSE: "INVALID_RESPONSE",
  INVALID_IP: "INVALID_IP",
  STORAGE_ERROR: "STORAGE_ERROR",
  UNKNOWN_MESSAGE: "UNKNOWN_MESSAGE",
  INVALID_MESSAGE: "INVALID_MESSAGE",
  INTERNAL: "INTERNAL"
});

export const ERROR_MESSAGES = Object.freeze({
  [ErrorCode.TIMEOUT]: "The IP service took too long to respond.",
  [ErrorCode.NETWORK]: "Could not reach the IP service. Check your connection.",
  [ErrorCode.HTTP_ERROR]: "The IP service returned an HTTP error.",
  [ErrorCode.RATE_LIMIT]: "The IP service is rate limiting requests. Try again later.",
  [ErrorCode.INVALID_RESPONSE]: "The IP service sent an unexpected response.",
  [ErrorCode.INVALID_IP]: "The IP service returned an invalid address.",
  [ErrorCode.STORAGE_ERROR]: "Could not access extension storage.",
  [ErrorCode.UNKNOWN_MESSAGE]: "Unsupported or unrecognized message.",
  [ErrorCode.INVALID_MESSAGE]: "The message payload was invalid.",
  [ErrorCode.INTERNAL]: "Something went wrong inside the extension."
});

export class AppError extends Error {
  constructor(code, { message, cause, details } = {}) {
    super(
      message ?? ERROR_MESSAGES[code] ?? ERROR_MESSAGES[ErrorCode.INTERNAL],
      cause === undefined ? undefined : { cause }
    );
    this.name = "AppError";
    this.code = code;
    this.details = details ?? null;
  }
}

/**
 * Converts any thrown value into a plain, serializable error object.
 * Never leaks stacks or internal causes across the message boundary.
 */
export function toErrorInfo(error) {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }
  if (error && error.name === "AbortError") {
    return { code: ErrorCode.TIMEOUT, message: ERROR_MESSAGES[ErrorCode.TIMEOUT] };
  }
  return { code: ErrorCode.INTERNAL, message: ERROR_MESSAGES[ErrorCode.INTERNAL] };
}

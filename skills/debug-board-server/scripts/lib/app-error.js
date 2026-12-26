"use strict";

// Summary: AppError (Entity) is an error with a code of 4.8 and the HTTP status that goes with it, and the word that names a
// caught error in a log line.
// Why: `details` holds extra reply fields, for example { index, field } or { ids } (4.8).

// Spec: IMPS-546, FR-869
// Why: The form of a name in a line of `debug.log` (debug-log-line.schema.json): only codes and names pass, never board text, a
// Token, a link, a path, or an error message. The Use Cases name a caught error with faultCodeOf, and DebugLog checks each name field.
const LOG_NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

class AppError extends Error {
  // @purity pure
  constructor(code, status, message, details = null) {
    super(message || code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// Summary: faultCodeOf shall return the code of a caught error, or its class name, as a word that the log takes.
// Spec: FR-869
// Why: An error message can hold Board text or a path, so it never goes into the log.
// @purity pure
function faultCodeOf(error) {
  const words = [error && error.code, error && error.name];
  return words.find((word) => typeof word === "string" && LOG_NAME_PATTERN.test(word)) || "Error";
}

module.exports = { AppError, LOG_NAME_PATTERN, faultCodeOf };

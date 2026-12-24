"use strict";

// Summary: AppError is an error with a code of 4.8 and the HTTP status that goes with it.
// Why: `details` holds extra reply fields, for example { index, field } or { ids } (4.8).
class AppError extends Error {
  // @purity pure
  constructor(code, status, message, details = null) {
    super(message || code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

module.exports = { AppError };

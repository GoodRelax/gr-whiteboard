"use strict";

// Summary: RequestRules (Entity) holds the rules for the values that more than one request of the Control API takes.
// Spec: FR-919, IMPS-31

const { AppError } = require("./app-error");

// Spec: FR-919
const LINE_HEIGHT_MIN = 1;
const LINE_HEIGHT_MAX = 3;

// Spec: FR-919
// @purity pure
function isLineHeight(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= LINE_HEIGHT_MIN && value <= LINE_HEIGHT_MAX;
}

// Summary: lineHeightOf shall return `value`, undefined when the request has none, and throw InvalidLineHeight for any other value.
// Spec: FR-919
// @purity pure
function lineHeightOf(value) {
  if (value === undefined) return undefined;
  if (!isLineHeight(value)) {
    throw new AppError("InvalidLineHeight", 400, `lineHeight must be a number from ${LINE_HEIGHT_MIN} to ${LINE_HEIGHT_MAX}`);
  }
  return value;
}

// @purity pure
function isPoint(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
}

// Summary: pointOf shall return `at` as { x, y }, null when the request has no `at`, and throw InvalidAt for any other value.
// Spec: IMPS-31
// Why: The schema of a point takes no null, so null is a bad value as any other.
// @purity pure
function pointOf(at) {
  if (at === undefined) return null;
  if (!isPoint(at)) throw new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  return { x: at.x, y: at.y };
}

module.exports = { LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, isLineHeight, isPoint, lineHeightOf, pointOf };

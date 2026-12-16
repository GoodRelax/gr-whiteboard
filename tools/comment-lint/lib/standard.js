"use strict";

// Summary: The review standard this lint follows, and the table of its items and checklist rows.
const TOOL_NAME = "comment-lint";
const TOOL_VERSION = "2.0.0";

const STANDARD = Object.freeze({
  repository: "GoodRelax/gr-sw-maker",
  tag: "v0.36",
  commit: "d4ae5fd",
  file: "process-rules/review-standards-en.md",
  version: "20261213T150146Z",
});

// Why: Ruling R-259 names each rule by an item key and the English name of its checklist row, as GRSMD does.
// Several items can share one row; line is the row in the English file of the standard.
const ITEMS = Object.freeze({
  "kind": Object.freeze({ rule: "R3 Comments (Kinds)", level: "MUST", line: 1165 }),
  "english": Object.freeze({ rule: "R3 Comments (Kinds)", level: "MUST", line: 1165 }),
  "spec-id": Object.freeze({ rule: "R3 Comments (Spec)", level: "MUST", line: 1167 }),
  "temporary": Object.freeze({ rule: "R3 Comments (Temporary)", level: "MUST", line: 1168 }),
  "open-item": Object.freeze({ rule: "R3 Comments (Unimplemented and Provisional)", level: "MUST", line: 1169 }),
  "closed-open-item": Object.freeze({ rule: "R3 Comments (Unimplemented and Provisional)", level: "MUST", line: 1169 }),
  "summary": Object.freeze({ rule: "R3 Comments (Summary)", level: "SHOULD", line: 1170 }),
  "purity": Object.freeze({ rule: "R7 `@purity` Tag", level: "MUST", line: 1197 }),
});

const ITEM_KEYS = Object.freeze(Object.keys(ITEMS));

// @purity pure
function headerLine() {
  return `${TOOL_NAME} ${TOOL_VERSION} standard ${STANDARD.repository}@${STANDARD.tag} (${STANDARD.commit}) ${STANDARD.file} version ${STANDARD.version}`;
}

module.exports = { TOOL_NAME, TOOL_VERSION, STANDARD, ITEMS, ITEM_KEYS, headerLine };

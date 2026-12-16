"use strict";

// Summary: Formats the gap counts as ASCII text lines, with the IDs of each gap on request, or as JSON with the same content.

const TOOL_NAME = "trace-count";
const TOOL_VERSION = "1.0.0";

const STANDARD = Object.freeze({
  repository: "GoodRelax/gr-sw-maker",
  tag: "v0.36",
  commit: "d4ae5fd",
  file: "process-rules/review-standards-en.md",
  version: "20261213T150146Z",
  rule: "R1 Traceability",
  template: "ANMS v0.36",
});

const GAP_LINES = Object.freeze([
  Object.freeze({ key: "noParent", label: "gap 1 chain items with no parent" }),
  Object.freeze({ key: "noChild", label: "gap 2 items above the requirements with no child" }),
  Object.freeze({ key: "leafGaps", label: "gap 3 leaf requirements with no implementation or with neither a test nor a verification row" }),
  Object.freeze({ key: "otherParentGaps", label: "gap 4 other parents (IMPS) with no implementation or no test" }),
]);

// @purity pure
function headerLine() {
  return `${TOOL_NAME} ${TOOL_VERSION} standard ${STANDARD.repository}@${STANDARD.tag} (${STANDARD.commit}) ${STANDARD.file} version ${STANDARD.version} rule ${STANDARD.rule} template ${STANDARD.template}`;
}

// @purity pure
function gapTotal(result) {
  return GAP_LINES.reduce((sum, gap) => sum + result[gap.key].length, 0);
}

// @purity pure
function entryText(entry) {
  const flags = [];
  if (entry.hasImplementation === false) flags.push("no implementation");
  if (entry.hasCheck === false) flags.push("no test or verification row");
  if (entry.hasTest === false) flags.push("no test");
  return `  ${entry.id} (${entry.file}:${entry.line})${flags.length > 0 ? ` ${flags.join(", ")}` : ""}`;
}

// @purity pure
function formatText(result, showList) {
  const levels = Object.keys(result.byLevel).sort().map((level) => `${level} ${result.byLevel[level]}`).join(", ");
  const lines = [headerLine(), `chain items ${result.chainItems} (${levels}); spec files ${result.specFiles}, code files ${result.codeFiles}`];
  for (const gap of GAP_LINES) {
    let line = `${gap.label}: ${result[gap.key].length}`;
    if (gap.key === "leafGaps") {
      const noImplementation = result.leafGaps.filter((entry) => !entry.hasImplementation).length;
      const noCheck = result.leafGaps.filter((entry) => !entry.hasCheck).length;
      line += ` (no implementation ${noImplementation}, no test or verification row ${noCheck})`;
    }
    lines.push(line);
    if (showList) lines.push(...result[gap.key].map(entryText));
  }
  lines.push(`parent IDs that name no item: ${result.unknownParents.length}`);
  if (showList) lines.push(...result.unknownParents.map((id) => `  ${id}`));
  lines.push(`total gaps ${gapTotal(result)}`);
  return `${lines.join("\n")}\n`;
}

// @purity pure
function formatJson(result) {
  const document = { tool: TOOL_NAME, version: TOOL_VERSION, standard: { ...STANDARD }, totalGaps: gapTotal(result), ...result };
  // Why: The output stays ASCII even if a heading or a file name has other characters.
  return `${JSON.stringify(document, null, 2).replace(/[\u0080-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

module.exports = { TOOL_NAME, TOOL_VERSION, STANDARD, formatText, formatJson, gapTotal, headerLine };

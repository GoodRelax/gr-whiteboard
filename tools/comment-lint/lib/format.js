"use strict";

// Summary: Formats a lint report as text lines or as JSON with the same content, all in ASCII.

const { TOOL_NAME, TOOL_VERSION, STANDARD, ITEMS, ITEM_KEYS, headerLine } = require("./standard");

// @purity pure
function totalsOf(violations) {
  const byItem = {};
  for (const item of ITEM_KEYS) byItem[item] = 0;
  for (const violation of violations) byItem[violation.item] += 1;
  return { violations: violations.length, files: new Set(violations.map((violation) => violation.file)).size, byItem };
}

// @purity pure
function formatText(report) {
  const lines = [headerLine()];
  for (const error of report.errors) lines.push(`${error.display}:${error.line}:${error.column}: error ${error.message}`);
  for (const violation of report.shown) {
    lines.push(`${violation.display}:${violation.line}:${violation.column}: ${violation.item} [${ITEMS[violation.item].rule}] ${violation.message}`);
  }
  const totals = totalsOf(report.violations);
  const byItem = ITEM_KEYS.map((item) => `${item} ${totals.byItem[item]}`).join(", ");
  let summary = `${totals.violations} violations in ${totals.files} of ${report.fileCount} files (${byItem})`;
  if (report.baseline !== null) {
    summary += `; ${report.shown.length} violations over the baseline in ${report.baseline.over.length} file/item pairs`;
    if (report.baseline.under.length > 0) summary += `; ${report.baseline.under.length} file/item pairs are below the baseline (run with --update-baseline to lower it)`;
  }
  if (report.errors.length > 0) summary += `; ${report.errors.length} errors`;
  lines.push(summary);
  return `${lines.join("\n")}\n`;
}

// @purity pure
function jsonViolation(violation) {
  const { rule, level } = ITEMS[violation.item];
  return { file: violation.display, line: violation.line, column: violation.column, item: violation.item, rule, level, message: violation.message };
}

// @purity pure
function formatJson(report) {
  const document = {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    standard: { ...STANDARD },
    fileCount: report.fileCount,
    errors: report.errors.map((error) => ({ file: error.display, line: error.line, column: error.column, message: error.message })),
    violations: report.shown.map(jsonViolation),
    totals: totalsOf(report.violations),
  };
  if (report.baseline !== null) document.baseline = { file: report.baseline.display, over: report.baseline.over, under: report.baseline.under };
  // Why: The output stays ASCII even if a file name has other characters.
  return `${JSON.stringify(document, null, 2).replace(/[\u0080-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

module.exports = { formatText, formatJson, totalsOf };

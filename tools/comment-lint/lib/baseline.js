"use strict";

// Summary: The ratchet: counts violations per file and item, and finds the counts that rose above the baseline.

const { TOOL_NAME, TOOL_VERSION, STANDARD } = require("./standard");

// @purity pure
function countViolations(violations) {
  const files = {};
  for (const violation of violations) {
    const perFile = files[violation.file] || (files[violation.file] = {});
    perFile[violation.item] = (perFile[violation.item] || 0) + 1;
  }
  return files;
}

// @purity pure
function baselineDocument(violations) {
  const counts = countViolations(violations);
  const files = {};
  for (const file of Object.keys(counts).sort()) {
    files[file] = {};
    for (const item of Object.keys(counts[file]).sort()) files[file][item] = counts[file][item];
  }
  return { tool: `${TOOL_NAME} ${TOOL_VERSION}`, standard: { ...STANDARD }, files };
}

// @purity pure
function compareToBaseline(violations, baseline) {
  const counts = countViolations(violations);
  const allowedFiles = baseline && baseline.files ? baseline.files : {};
  const over = [];
  const under = [];
  for (const file of Object.keys(counts)) {
    for (const item of Object.keys(counts[file])) {
      const allowed = (allowedFiles[file] && allowedFiles[file][item]) || 0;
      if (counts[file][item] > allowed) over.push({ file, item, count: counts[file][item], allowed });
    }
  }
  for (const file of Object.keys(allowedFiles)) {
    for (const item of Object.keys(allowedFiles[file])) {
      const count = (counts[file] && counts[file][item]) || 0;
      if (count < allowedFiles[file][item]) under.push({ file, item, count, allowed: allowedFiles[file][item] });
    }
  }
  return { over, under };
}

// @purity pure
function violationsOver(violations, over) {
  const keys = new Set(over.map((entry) => `${entry.file}\n${entry.item}`));
  return violations.filter((violation) => keys.has(`${violation.file}\n${violation.item}`));
}

module.exports = { countViolations, baselineDocument, compareToBaseline, violationsOver };

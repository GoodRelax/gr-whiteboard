"use strict";

// Summary: Item kind (R3 Comments (Kinds)): every comment line belongs to a unit that starts with a kind.

const ITEM = "kind";

// @purity pure
function judgeKind(splitRuns) {
  const violations = [];
  for (const { strays } of splitRuns) {
    let previousLine = -2;
    for (const stray of strays) {
      // Why: One report per block of adjacent stray lines keeps a long untyped comment to one finding.
      if (stray.line !== previousLine + 1) {
        violations.push({
          item: ITEM,
          line: stray.line,
          column: stray.column,
          message: "comment does not start with a kind (Why:, Spec:, Summary:, Temporary:, Unimplemented:, Provisional:, Section:, Consistency:, @purity, or a kind from the config)",
        });
      }
      previousLine = stray.line;
    }
  }
  return violations;
}

module.exports = { ITEM, judgeKind };

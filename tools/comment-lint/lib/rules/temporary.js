"use strict";

// Summary: Item temporary (R3 Comments (Temporary)): a Temporary unit has a reason and then Until: with a condition.

const ITEM = "temporary";

// @purity pure
function judgeTemporary(units) {
  const violations = [];
  for (const unit of units) {
    if (unit.kind !== "Temporary") continue;
    const body = unit.text.replace(/^Temporary:\s*/, "");
    const at = body.indexOf("Until:");
    let message = null;
    if (at < 0) message = "Temporary has no Until: <condition>";
    else if (body.slice(0, at).trim() === "") message = "Temporary has no reason before Until:";
    else if (body.slice(at + "Until:".length).replace(/[.\s]/g, "") === "") message = "Temporary has an empty Until: condition";
    if (message !== null) violations.push({ item: ITEM, line: unit.line, column: unit.column, message });
  }
  return violations;
}

module.exports = { ITEM, judgeTemporary };

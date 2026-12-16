"use strict";

// Summary: Items open-item and closed-open-item (R3 Comments (Unimplemented and Provisional)) judge each open-item mark against the open item list.
// A mark holds exactly one open item ID and nothing else but a final period; a stopped item takes Unimplemented, any other item takes Provisional.
// Temporary: The summary has two sentences. Until: The design of comment-lint is in a specification.

const { OPEN_ITEM_ID } = require("../spec-source");

const ITEM = "open-item";
const CLOSED_ITEM = "closed-open-item";
const MARK_KINDS = Object.freeze(["Unimplemented", "Provisional"]);
const ONLY_ID = /^OPI-\d+\.?$/;

// @purity pure
function markMessage(kind, body, source) {
  const ids = [...body.matchAll(OPEN_ITEM_ID)].map((match) => match[0]);
  if (ids.length !== 1) return { item: ITEM, message: `${kind} holds ${ids.length} open item IDs; write exactly one (OPI-<n>)` };
  if (!ONLY_ID.test(body)) return { item: ITEM, message: `${kind} holds more than the open item ID; keep the undecided point and the handling in the open item list` };
  const [id] = ids;
  const listed = source.openItems.get(id);
  if (listed === undefined) {
    if (source.openItemMentions.has(id)) return { item: CLOSED_ITEM, message: `${id} is gone from the open item list; rewrite the mark to Spec: <ID of the answer>` };
    return { item: ITEM, message: `${id} is not in the open item list` };
  }
  if (listed.isStopped && kind === "Provisional") return { item: ITEM, message: `${id} is a stopped open item; write Unimplemented, not Provisional` };
  if (!listed.isStopped && kind === "Unimplemented") return { item: ITEM, message: `${id} is decided provisionally; write Provisional, not Unimplemented` };
  return null;
}

// @purity pure
function judgeOpenItems(units, source) {
  const violations = [];
  for (const unit of units) {
    if (!MARK_KINDS.includes(unit.kind)) continue;
    const body = unit.text.slice(unit.kind.length + 1).trim();
    const found = markMessage(unit.kind, body, source);
    if (found !== null) violations.push({ item: found.item, line: unit.line, column: unit.column, message: found.message });
  }
  return violations;
}

module.exports = { ITEM, CLOSED_ITEM, judgeOpenItems };

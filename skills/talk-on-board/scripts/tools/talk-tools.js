"use strict";

// Summary: TalkTools (Adapter) holds the tools that answer on a Board and show what Claude does.
// Spec: NFR-016

const { BUDGET, extras, listIds, overlapsText } = require("../lib/brief");
const { FIELDS, NOT_EQUAL_RULE, inputOf } = require("../lib/json-schema");
const { replaceNotEqual } = require("../lib/mermaid-pick");

const MIN_ID_ROOM = 20;

// Spec: FR-120, FR-254, FR-309, FR-396, FR-397, FR-542, IMPS-177, NFR-015
// Why: Only the session knows which Send it showed, so it sends the id of the answered Message. With `at` the
// place is fixed, and the id would mean nothing.
// @purity non-pure
async function writeAnswer(args, context) {
  const id = context.session.resolveBoard(args);
  await context.gate.ensure();
  const done = replaceNotEqual(args.text);
  const answeredId = context.session.answeredIdOf(id);
  const body = { text: done.text };
  if (args.at) body.at = args.at;
  else if (answeredId) body.answeredId = answeredId;
  const { status, json } = await context.calls.send(id, "POST", "/say", body);
  const end = extras({ replaced: done.replaced });
  if (status === 202) return { text: `queued say pages=${json.pageCount || 0}${end}` };
  const ids = Array.isArray(json.ids) ? json.ids : [];
  const moved = json.moved && json.requested ? ` moved=true requested=${json.requested.x},${json.requested.y}` : "";
  const rest = ` at=${json.x},${json.y}${moved}`;
  const room = BUDGET.answer - "ok say ids=".length - rest.length - end.length;
  const overlaps = overlapsText(json.overlaps, room - MIN_ID_ROOM);
  return { text: `ok say ids=${listIds(ids, room - overlaps.length)}${rest}${overlaps}${end}`, count: ids.length };
}

// Spec: FR-418
// @purity non-pure
async function showActivity(args, context) {
  await context.calls.call(args, "POST", "/signal", { state: args.state });
  return { text: `ok signal=${args.state}` };
}

const TOOLS = Object.freeze([
  {
    name: "write_answer",
    description: `Write an answer in short lines of about 40 characters. at={x,y} picks the place; moved=true if it moved. ${NOT_EQUAL_RULE}`,
    inputSchema: inputOf({ text: { type: "string", minLength: 1, maxLength: 2000 }, at: FIELDS.at, board: FIELDS.board }, ["text"]),
    run: writeAnswer,
  },
  {
    // Spec: FR-417
    name: "show_activity",
    description: "Show reading, working, waiting, or none on every page. write_answer sets waiting.",
    inputSchema: inputOf({ state: { enum: ["reading", "working", "waiting", "none"] }, board: FIELDS.board }, ["state"]),
    run: showActivity,
  },
]);

module.exports = { TOOLS };

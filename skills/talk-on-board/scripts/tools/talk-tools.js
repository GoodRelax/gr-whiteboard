"use strict";

// Summary: TalkTools (Adapter) holds the tools that answer on a Board and show what Claude does.
// Spec: NFR-016

const { BUDGET, extras, listIds, overlapsText, quoted } = require("../lib/brief");
const { ToolError } = require("../lib/tool-error");
const { FIELDS, inputOf } = require("../lib/json-schema");
const { replaceNotEqual } = require("../lib/mermaid-pick");

const MIN_ID_ROOM = 20;

// Spec: FR-120, FR-254, FR-309, FR-396, FR-397, FR-542, FR-1117, FR-1118, IMPS-177, IMPS-680, NFR-015
// Why: The Agent may name the answered text with `answeredId`; else only the session knows which Send it showed, so it sends the id
// of the newest Message of that Send. With `at` the place is fixed, and the id would mean nothing.
// @purity non-pure
async function writeAnswer(args, context) {
  const id = context.session.resolveBoard(args);
  await context.gate.ensure();
  const done = replaceNotEqual(args.text);
  const answeredId = args.answeredId === undefined ? context.session.answeredIdOf(id) : args.answeredId;
  const body = { text: done.text };
  if (args.at) body.at = args.at;
  else if (answeredId) body.answeredId = answeredId;
  const { status, json } = await context.calls.send(id, "POST", "/answer", body);
  const end = extras({ convertedSignCount: done.replaced });
  if (status === 202) return { text: `queued answer openPageCount=${json.openPageCount || 0}${end}` };
  const ids = Array.isArray(json.ids) ? json.ids : [];
  const moved = json.isShiftedToFreeSpace && json.requestedPoint ? ` isShiftedToFreeSpace=true requestedPoint=${json.requestedPoint.x},${json.requestedPoint.y}` : "";
  const rest = ` at=${json.x},${json.y}${moved}`;
  const room = BUDGET.answer - "ok answer ids=".length - rest.length - end.length;
  const overlaps = overlapsText(json.overlappedIds, room - MIN_ID_ROOM);
  return { text: `ok answer ids=${listIds(ids, room - overlaps.length)}${rest}${overlaps}${end}`, count: ids.length };
}

// Spec: FR-418, ADR-54
// Why: The Board Server derives the Signal from the activities of all sessions (4.4.11), so the tool posts the activity of this session.
// @purity non-pure
async function showActivity(args, context) {
  const { json } = context.sendActivity
    ? await context.sendActivity()
    : await context.calls.call(args, "POST", "/activity", { session: context.session.sessionKey, activity: args.activity });
  return { text: `ok activity=${args.activity} signal=${json.signal}` };
}

// @purity pure
function scrollBody(args) {
  const given = ["focusId", "figure", "region"].filter((field) => args[field] !== undefined);
  if (given.length !== 1) throw new ToolError("InvalidArguments", `field=${given.length === 0 ? "focusId" : given[1]} ${quoted("give exactly one of focusId, figure, and region")}`);
  return { [given[0]]: args[given[0]] };
}

// Spec: FR-1143, FR-1144, IMPS-700
// @purity non-pure
async function scrollView(args, context, body) {
  const { json } = await context.calls.call(args, "POST", "/scroll", body);
  return { text: `ok scroll openPageCount=${Number.isInteger(json.openPageCount) ? json.openPageCount : 0}` };
}

const TOOLS = Object.freeze([
  {
    name: "write_answer",
    description: "Write an answer in short lines of about 40 characters. answeredId=ID: below that text; at={x,y} picks the place.",
    inputSchema: inputOf({
      text: { type: "string", minLength: 1, maxLength: 2000 }, at: FIELDS.at, answeredId: { type: "string", minLength: 1, maxLength: 64 }, board: FIELDS.board,
    }, ["text"]),
    run: writeAnswer,
  },
  {
    // Spec: FR-417
    name: "show_activity",
    description: "Report what you are doing for this Board now. Use this to answer AliveCheckRequested. Read tools, work tools, and eligible accepted Answers report automatically.",
    inputSchema: inputOf({ activity: { enum: ["reading", "working", "waiting"] }, board: FIELDS.board }, ["activity"]),
    run: showActivity,
  },
  {
    // Spec: FR-1143
    name: "scroll_view",
    description: "Scroll every page of the board to an item (focusId), a figure, or a region; give exactly one.",
    inputSchema: inputOf({ focusId: { type: "string", minLength: 1, maxLength: 64 }, figure: { type: "string", pattern: "^fig-[0-9]+$" }, region: FIELDS.region, board: FIELDS.board }),
    prepare: scrollBody,
    run: scrollView,
  },
]);

module.exports = { TOOLS };

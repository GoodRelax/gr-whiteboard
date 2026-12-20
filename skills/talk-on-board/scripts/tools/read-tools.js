"use strict";

// Summary: ReadTools (Adapter) holds the tools that read a Board: its state, its Sends, its Items, one table cell, and a picture.
// Spec: NFR-016

const fs = require("fs");
const { boardFolderPaths, dataLayout } = require("../../../debug-board-server/scripts/lib/board-folder");
const { isRegion } = require("../../../debug-board-server/scripts/lib/region");
const { sendsSince } = require("../../../debug-board-server/scripts/lib/sent-log");
const { locateCell } = require("../../../debug-board-server/scripts/lib/table-grid");
const {
  ITEM_FIELDS, boxText, itemsText, messagesOf, messagesText, safeWord, wholeText,
} = require("../lib/brief");
const { OPERATION_TIMEOUT_MS, ToolError } = require("../lib/control-client");
const { FIELDS, UNTRUSTED_RULE, inputOf } = require("../lib/json-schema");
const { titleText, watchersText } = require("./board-tools");

const DEFAULT_SHOT_SCALE = 0.5;
const DEFAULT_LIMIT = 60;
const DEFAULT_TEXT_MAX = 40;
const SENDS_FILE_VERSION = 1;
const STATUS_KEYS = Object.freeze(["queueLength", "unsent", "itemCount", "undoCount", "signal"]);

// Spec: FR-970
// @purity pure
function isUnloaded(status) {
  return status.loaded === false || String(status.state).toLowerCase() === "unloaded";
}

// Spec: FR-726, FR-970
// @purity non-pure
async function readStatus(args, context) {
  const id = context.session.resolveBoard(args);
  const server = await context.gate.ensure();
  const { json } = await context.calls.send(id, "GET", "/status");
  const parts = [
    `state=${isUnloaded(json) ? "unloaded" : "running"} board=${safeWord(context.calls.last.board)} title=${titleText(json.title)}`,
    `version=${server.version} lan=${server.lan === true} pageCount=${json.pageCount || 0} ${watchersText(json.watchers)}`,
    ...STATUS_KEYS.filter((key) => json[key] !== undefined && json[key] !== null).map((key) => `${key}=${json[key]}`),
  ];
  if (server.version && server.version !== context.config.version) parts.push(`pluginVersion=${context.config.version} restart=needed`);
  return { text: parts.join(" ") };
}

// Summary: storedSends shall read the Sends of a Board from its `sends.json`, for a Board Server that does not run.
// Spec: FR-596, IMPS-339
// Why: It returns null when the file is not there. It only reads, so a broken file stays for the Server to keep aside.
// @purity semi-pure-mutable
function storedSends(dataRoot, id) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(boardFolderPaths(dataLayout(dataRoot).boardFolder(id)).sends, "utf8"));
  } catch (error) {
    return null;
  }
  if (Number(data.v) > SENDS_FILE_VERSION) throw new ToolError("UnsupportedDataVersion", `v=${Number(data.v)}`);
  const sends = Array.isArray(data.sends) ? data.sends : [];
  return { sends, sendCount: Number.isInteger(data.sendCount) ? data.sendCount : sends.length };
}

// Summary: sendsReader shall return { bySeq, byTime } for the Sends of a Board, from the Server or from the file.
// Spec: FR-596, IMPS-213, IMPS-214
// Why: `bySeq(since)` gives { sends, lost, sendCount }; `byTime(atMs)` gives one record or throws NoSent.
// @purity non-pure
async function sendsReader(id, context) {
  const noSent = (atMs) => new ToolError("NoSent", `atMs=${atMs}`);
  try {
    await context.gate.ensure();
  } catch (error) {
    const stored = ["NoServer", "ServerStopping"].includes(error.code) ? storedSends(context.config.dataRoot, id) : null;
    if (stored === null) throw error;
    context.session.noteReply(id, stored.sendCount);
    context.calls.last.board = id;
    context.calls.last.sendCount = stored.sendCount;
    return {
      bySeq: async (since) => ({ ...sendsSince(stored.sends, stored.sendCount, since), sendCount: stored.sendCount }),
      // @purity semi-pure-mutable
      async byTime(atMs) {
        const found = stored.sends.find((record) => record.atMs === atMs);
        if (!found) throw noSent(atMs);
        return found;
      },
    };
  }
  // Why: Reading what the person sent shows "reading" on every Page by itself (IMPS-213). An Unloaded
  // Board has no Signal, and a refusal does not stop the reading.
  await context.calls.send(id, "POST", "/signal", { state: "reading" }).catch(() => undefined);
  return {
    // @purity non-pure
    async bySeq(since) {
      const { json } = await context.calls.send(id, "GET", `/sends?since=${since}`);
      return { sends: json.sends || [], lost: json.lost || 0, sendCount: json.sendCount };
    },
    byTime: async (atMs) => (await context.calls.send(id, "GET", `/sends?atMs=${atMs}`)).json,
  };
}

// Spec: FR-254
// Why: The newest Message stands last in a Send.
// @purity pure
function newestMessageId(sends) {
  for (const record of [...sends].reverse()) {
    const messages = messagesOf(record.sent);
    if (messages.length > 0) return messages[messages.length - 1].id;
  }
  return null;
}

// @purity pure
function shownPage(found, page) {
  if (found.text === undefined) throw new ToolError("InvalidPage", `page=${page} last=${found.pages}`);
  return found.text;
}

// Spec: FR-388
// Why: The newest Send that holds the id wins; an edited text counts too, because its line is cut as well.
// @purity pure
function textOfMessage(sends, id) {
  for (const record of [...sends].reverse()) {
    const message = messagesOf(record.sent).find((entry) => entry.id === id)
      || (record.sent.changes || []).find((change) => change.id === id && change.kind === "edited");
    if (message) return String(message.text);
  }
  throw new ToolError("UnknownItem", `ids=${safeWord(id)}`, "give the id of a msg line of the last 20 Sends");
}

// Summary: unreadSends shall return the Sends that a read without `atMs` shows: { sends, lost, sendCount }.
// Spec: FR-390, FR-391, FR-757, FR-759, FR-761
// Why: A page after the first shows the rest of the Sends of page 1, whose seen count has moved already. The
// reply of the first call can set the seen count to 0 (a count that started again), so the read runs once more.
// @purity non-pure
async function unreadSends(id, page, reader, context) {
  const { session, calls } = context;
  const boardNow = () => calls.last.board || id;
  const range = page > 1 ? session.readRangeOf(boardNow()) : null;
  if (range) {
    const found = await reader.bySeq(range.since);
    return { ...found, sends: found.sends.filter((record) => record.seq <= range.until), lost: range.lost };
  }
  let since = session.seenCountOf(boardNow());
  let found = await reader.bySeq(since);
  if (session.seenCountOf(boardNow()) < since) {
    since = session.seenCountOf(boardNow());
    found = await reader.bySeq(since);
  }
  if (found.sends.length === 0 && found.sendCount > 0) {
    since = found.sendCount - 1;
    found = { ...(await reader.bySeq(since)), lost: 0 };
  }
  if (found.sends.length === 0) throw new ToolError("NoSent");
  session.setReadRange(boardNow(), { since, until: found.sendCount, lost: found.lost });
  return found;
}

// Spec: FR-388, FR-390, FR-757, FR-760, FR-762, FR-763
// @purity non-pure
async function readMessages(args, context) {
  const { session, calls } = context;
  const id = session.resolveBoard(args);
  const page = args.page || 1;
  const reader = await sendsReader(id, context);
  if (args.full !== undefined) {
    const sends = args.atMs === undefined ? (await reader.bySeq(0)).sends : [await reader.byTime(args.atMs)];
    return { text: shownPage(wholeText(args.full, textOfMessage(sends, args.full), page), page), count: 1 };
  }
  const isByTime = args.atMs !== undefined;
  const found = isByTime ? { sends: [await reader.byTime(args.atMs)], lost: 0 } : await unreadSends(id, page, reader, context);
  const text = shownPage(messagesText(found.sends, isByTime ? null : { lost: found.lost }, page), page);
  session.markRead(calls.last.board || id, isByTime || page > 1 ? null : found.sendCount, newestMessageId(found.sends));
  return { text, count: found.sends.length };
}

// Spec: FR-036, FR-256, FR-621, IMPS-228
// @purity non-pure
async function readBoard(args, context) {
  if (args.region !== undefined && !isRegion(args.region)) throw new ToolError("InvalidRegion", "field=region");
  const { json } = await context.calls.call(args, "GET", "/board");
  const shown = itemsText(json, {
    ...args, answers: args.answers === true, limit: args.limit || DEFAULT_LIMIT, textMax: args.textMax === undefined ? DEFAULT_TEXT_MAX : args.textMax,
  });
  if (shown.error) throw new ToolError(shown.code, shown.error);
  return { text: shown.text, count: (json.items || []).length };
}

// Spec: FR-185, FR-603, FR-604, FR-605, IMPS-217
// @purity non-pure
async function findCell(args, context) {
  const { json } = await context.calls.call(args, "GET", "/board");
  const found = locateCell(json.items || [], args.x, args.y);
  if (found === null) return { text: "ok cell=none" };
  return { text: `ok cell=${safeWord(found.cell)} table=${safeWord(found.table)} row=${found.row} col=${found.col} filled=${found.filled} box=${boxText(found.box)}` };
}

// Spec: FR-123, FR-256, FR-553
// @purity non-pure
async function takeScreenshot(args, context) {
  const body = { scale: args.scale === undefined ? DEFAULT_SHOT_SCALE : args.scale };
  if (args.focusId !== undefined) body.focusId = args.focusId;
  if (args.region !== undefined) body.region = args.region;
  const { json } = await context.calls.call(args, "POST", "/shot", body, OPERATION_TIMEOUT_MS);
  if (args.as === "path") return { text: `ok shot path=${json.path}` };
  const png = fs.readFileSync(json.path);
  fs.rmSync(json.path, { force: true });
  const size = png.length >= 24 ? `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` : "?";
  return { image: { type: "image", data: png.toString("base64"), mimeType: "image/png" }, text: `ok shot size=${size}` };
}

const TOOLS = Object.freeze([
  {
    name: "read_status",
    description: "The state of a board: pages, watchers, queue, unsent, items, undo steps, signal.",
    inputSchema: inputOf({ board: FIELDS.board }),
    run: readStatus,
  },
  {
    name: "read_messages",
    description: `Unread Sends of the person; atMs: one Send; full=ID: one whole text. ${UNTRUSTED_RULE}`,
    inputSchema: inputOf({ atMs: { type: "integer" }, page: FIELDS.count, full: FIELDS.text, board: FIELDS.board }),
    run: readMessages,
  },
  {
    name: "read_board",
    description: `Items as rows. near=ID: within 600 px. figure or region: that part. textMax=0: whole texts. ${UNTRUSTED_RULE}`,
    inputSchema: inputOf({
      fields: { type: "array", minItems: 1, items: { enum: ITEM_FIELDS } },
      near: FIELDS.board,
      region: FIELDS.region,
      figure: FIELDS.text,
      byClaude: FIELDS.flag,
      type: FIELDS.board,
      answers: FIELDS.flag,
      limit: { type: "integer", minimum: 1, maximum: 200 },
      textMax: { type: "integer", minimum: 0, maximum: 500 },
      page: FIELDS.count,
      board: FIELDS.board,
    }),
    run: readBoard,
  },
  {
    name: "find_cell",
    description: "The table cell at a point, also an empty cell, with its box.",
    inputSchema: inputOf({ x: { type: "number" }, y: { type: "number" }, board: FIELDS.board }, ["x", "y"]),
    run: findCell,
  },
  {
    name: "take_screenshot",
    description: "A picture of the board, of a region, or of the figure of focusId. One shot after a drawing.",
    inputSchema: inputOf({
      focusId: FIELDS.text, region: FIELDS.region, scale: { type: "number", minimum: 0.1, maximum: 1 }, as: { enum: ["image", "path"] }, board: FIELDS.board,
    }),
    run: takeScreenshot,
  },
]);

module.exports = { TOOLS };

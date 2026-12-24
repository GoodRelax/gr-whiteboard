"use strict";

// Summary: ReadTools (Adapter) holds the tools that read a Board: its state, its Sends, its Items, one table cell, and a picture.
// Spec: NFR-016

const fs = require("fs");
const { boardFolderPaths, dataLayout } = require("../../../debug-board-server/scripts/lib/board-folder");
const { removeFile } = require("../../../debug-board-server/scripts/lib/file-tree");
const { isRegion } = require("../../../debug-board-server/scripts/lib/region");
const { publicRecord, sendsSince, storedLogOf, unreadStartPointOf } = require("../../../debug-board-server/scripts/lib/sent-log");
const { locateCell } = require("../../../debug-board-server/scripts/lib/table-grid");
const {
  ITEM_FIELDS, boxText, itemsText, messagesOf, messagesText, personTextOf, quoted, safeWord, wholeText,
} = require("../lib/brief");
const { OPERATION_TIMEOUT_MS, ToolError } = require("../lib/control-client");
const { FIELDS, inputOf } = require("../lib/json-schema");
const { titleText, watchersText } = require("./board-tools");

const DEFAULT_SHOT_SCALE = 0.5;
const DEFAULT_MAX_ITEM_COUNT = 60;
const DEFAULT_TEXT_MAX_CHARS = 40;
// Why: A picture above this is too large for one message to the Agent.
const MAX_PICTURE_CHARS = 5 * 1024 * 1024;
const SENDS_FILE_VERSION = 1;
const STATUS_KEYS = Object.freeze(["queueLength", "unsentChangeCount", "itemCount", "undoCount", "signal"]);

// Spec: FR-970
// @purity pure
function isUnloaded(status) {
  return status.isLoaded === false || String(status.state).toLowerCase() === "unloaded";
}

// Spec: FR-726, FR-970
// @purity non-pure
async function readStatus(args, context) {
  const id = context.session.resolveBoard(args);
  const server = await context.gate.ensure();
  const { json } = await context.calls.send(id, "GET", "/status");
  const parts = [
    `boardState=${isUnloaded(json) ? "unloaded" : "running"} board=${safeWord(context.calls.last.board)} title=${titleText(json.title)}`,
    `version=${server.version} isLanMode=${server.isLanMode === true} openPageCount=${json.openPageCount || 0} ${watchersText(json.watchers)}`,
    ...STATUS_KEYS.filter((key) => json[key] !== undefined && json[key] !== null).map((key) => `${key}=${json[key]}`),
  ];
  if (server.version && server.version !== context.config.version) parts.push(`pluginVersion=${context.config.version} isSessionRestartNeeded=true`);
  return { text: parts.join(" ") };
}

// Summary: storedSends shall read the Sends of a Board from its `sends.json`, for a Board Server that does not run.
// Spec: FR-596, IMPS-339
// Why: It returns null when the file is not there or is no JSON: it only reads, so a broken file stays for the Server to keep aside,
// and the caller reports that no Server runs. A file that cannot be read for another reason is FileUnreadable.
// @purity semi-pure-mutable
function storedSends(dataRoot, id) {
  const filePath = boardFolderPaths(dataLayout(dataRoot).boardFolder(id)).sends;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw new ToolError("FileUnreadable", `code=${safeWord(error.code || "unknown")} path=${quoted(filePath)}`);
  }
  const version = Number(data.formatVersion !== undefined ? data.formatVersion : data.v);
  if (version > SENDS_FILE_VERSION) throw new ToolError("UnsupportedDataVersion", `formatVersion=${version}`);
  const log = storedLogOf(data);
  return { sends: log.records.map(publicRecord), sendCount: log.sendCount, unreadStartPoint: unreadStartPointOf(log) };
}

// Summary: sendsReader shall return { bySeq, byTime, tellShown } for the Sends of a Board, from the Server or from the file.
// Spec: FR-596, IMPS-213, IMPS-214, FR-1102, FR-1103, IMPS-657
// Why: `bySeq(since)` gives { sends, expiredSendCount, sendCount }; `byTime(sentAtMs)` gives one record or throws UnknownSend.
// Why: `tellShown(shown)` lets the Server note which Sends this read showed, so no new session hears of them again. With no Server
// nobody writes the file, so a new session may hear of such a Send once more, and none is lost.
// @purity non-pure
async function sendsReader(id, context) {
  const noSent = (atMs) => new ToolError("UnknownSend", `sentAtMs=${atMs}`);
  try {
    await context.gate.ensure();
  } catch (error) {
    const stored = ["NoServer", "ServerStopping"].includes(error.code) ? storedSends(context.config.dataRoot, id) : null;
    if (stored === null) throw error;
    context.session.noteReply(id, stored.sendCount, undefined, stored.unreadStartPoint);
    context.calls.last.board = id;
    context.calls.last.sendCount = stored.sendCount;
    return {
      tellShown: async () => undefined,
      bySeq: async (since) => ({ ...sendsSince(stored.sends, stored.sendCount, since), sendCount: stored.sendCount }),
      // @purity semi-pure-mutable
      async byTime(atMs) {
        const found = stored.sends.find((record) => record.atMs === atMs);
        if (!found) throw noSent(atMs);
        return found;
      },
    };
  }
  return {
    // Why: The Agent gets the Sends in any case, so a failed note is no reason for an error; stderr tells why, unless the Server ended.
    tellShown: (shown) => context.calls.send(context.calls.last.board || id, "POST", "/sends/shown", shown).catch((error) => {
      // @purity non-pure
      if (!(error instanceof ToolError) || !["NoServer", "ServerStopping"].includes(error.code)) context.log(`the shown Sends were not noted: ${error && (error.code || error.message)}`);
    }),
    // @purity non-pure
    async bySeq(since) {
      const { json } = await context.calls.send(id, "GET", `/sends?since=${since}`);
      return { sends: json.sends || [], expiredSendCount: json.expiredSendCount || 0, sendCount: json.sendCount };
    },
    byTime: async (atMs) => (await context.calls.send(id, "GET", `/sends?sentAtMs=${atMs}`)).json,
  };
}

// Spec: FR-254
// Why: The newest Message stands last in a Send.
// @purity pure
function newestMessageId(sends) {
  for (const record of [...sends].reverse()) {
    const messages = messagesOf(record.sentContent);
    if (messages.length > 0) return messages[messages.length - 1].id;
  }
  return null;
}

// @purity pure
function partTextOf(found, partNumber) {
  if (!found.isPartFound) throw new ToolError("InvalidPartNumber", `partNumber=${partNumber} last=${found.partCount}`);
  return found.text;
}

// Spec: FR-388
// Why: The newest Send that holds the id wins; an edited text counts too, because its line is cut as well.
// @purity pure
function textOfMessage(sends, id) {
  for (const record of [...sends].reverse()) {
    const message = messagesOf(record.sentContent).find((entry) => entry.id === id)
      || (record.sentContent.boardChanges || []).find((change) => change.id === id && change.changeKind === "edited");
    if (message) return String(personTextOf(message));
  }
  throw new ToolError("UnknownItem", `ids=${safeWord(id)}`, "give the id of a msg line of the last 20 Sends");
}

// Summary: withoutRead shall leave out the Sends whose `seq` is in `readSeqs`, and count them in no number.
// Spec: FR-757, FR-759
// Why: When only expired Sends are unread, the newest ones stay, so the reply can still tell how many are lost.
// @purity pure
function withoutRead(found, readSeqs) {
  const sends = found.sends.filter((record) => !readSeqs.includes(record.seq));
  if (sends.length === 0) return found;
  const expiredReadCount = readSeqs.length - (found.sends.length - sends.length);
  return { ...found, sends, expiredSendCount: Math.max(0, found.expiredSendCount - expiredReadCount) };
}

// Summary: unreadSends shall return the Sends that a read without `sentAtMs` shows: { sends, expiredSendCount, sendCount }.
// Spec: FR-390, FR-391, FR-757, FR-759, FR-761
// Why: A part after the first shows the rest of the Sends of part 1, whose seen count has moved already. The
// reply of the first call can set the seen count to 0 (a count that started again), so the read runs once more.
// @purity non-pure
async function unreadSends(id, partNumber, reader, context) {
  const { session, calls } = context;
  const boardNow = () => calls.last.board || id;
  const range = partNumber > 1 ? session.readRangeOf(boardNow()) : null;
  if (range) {
    const found = await reader.bySeq(range.since);
    const sends = found.sends.filter((record) => record.seq <= range.until && range.seqs.includes(record.seq));
    return { ...found, sends, expiredSendCount: range.expiredSendCount };
  }
  let since = session.seenCountOf(boardNow());
  let found = await reader.bySeq(since);
  if (session.seenCountOf(boardNow()) < since) {
    since = session.seenCountOf(boardNow());
    found = await reader.bySeq(since);
  }
  found = withoutRead(found, session.readAheadOf(boardNow()));
  if (found.sends.length === 0 && found.sendCount > 0) {
    since = found.sendCount - 1;
    found = { ...(await reader.bySeq(since)), expiredSendCount: 0 };
  }
  if (found.sends.length === 0) throw new ToolError("UnknownSend");
  session.setReadRange(boardNow(), { since, until: found.sendCount, seqs: found.sends.map((record) => record.seq), expiredSendCount: found.expiredSendCount });
  return found;
}

// Summary: shownByPart shall return what the part `partNumber` of a read makes shown for every session: { seqs, expiredSendCount }.
// Spec: FR-1102, FR-759, IMPS-657, IMPS-671
// Why: A Send counts only when the parts given so far hold all its lines. Part 1 of a read of the unread Sends tells the lost ones.
// @purity non-pure
function shownByPart(found, sendPartNumbers, { board, partNumber, isByTime }, session) {
  const key = JSON.stringify([isByTime, found.expiredSendCount, found.sends.map((record) => record.seq)]);
  session.noteShownPart(board, key, partNumber);
  const shownPartNumbers = session.shownPartNumbersOf(board, key);
  const seqs = found.sends.filter((_, index) => sendPartNumbers[index].every((each) => shownPartNumbers.has(each))).map((record) => record.seq);
  return { seqs, ...(partNumber === 1 && found.expiredSendCount > 0 ? { expiredSendCount: found.expiredSendCount } : {}) };
}

// Spec: FR-388, FR-390, FR-757, FR-760, FR-762, FR-763, FR-730, FR-1101, IMPS-657
// Why: Part 1 of a read with `sentAtMs` counts its one Send as read in this session, as part 1 of a read of the unread Sends
// does for its Sends. So the call of the watch line ends `unreadSendCount` by itself, and no second read of the Send follows.
// @purity non-pure
async function readMessages(args, context) {
  const { session, calls } = context;
  const id = session.resolveBoard(args);
  const partNumber = args.partNumber || 1;
  const reader = await sendsReader(id, context);
  if (args.fullTextId !== undefined) {
    const sends = args.sentAtMs === undefined ? (await reader.bySeq(0)).sends : [await reader.byTime(args.sentAtMs)];
    return { text: partTextOf(wholeText(args.fullTextId, textOfMessage(sends, args.fullTextId), partNumber), partNumber), count: 1 };
  }
  const isByTime = args.sentAtMs !== undefined;
  const found = isByTime ? { sends: [await reader.byTime(args.sentAtMs)], expiredSendCount: 0 } : await unreadSends(id, partNumber, reader, context);
  const cut = messagesText(found.sends, isByTime ? null : { expiredSendCount: found.expiredSendCount }, partNumber);
  const text = partTextOf(cut, partNumber);
  const boardNow = calls.last.board || id;
  session.markRead(boardNow, isByTime || partNumber > 1 ? null : found.sendCount, newestMessageId(found.sends));
  if (isByTime && partNumber === 1) session.markSendRead(boardNow, found.sends[0].seq);
  const shown = shownByPart(found, cut.sendPartNumbers, { board: boardNow, partNumber, isByTime }, session);
  if (shown.seqs.length > 0 || shown.expiredSendCount) await reader.tellShown(shown);
  return { text, count: found.sends.length };
}

// Spec: FR-036, FR-256, FR-621, IMPS-228
// @purity non-pure
async function readBoard(args, context) {
  if (args.region !== undefined && !isRegion(args.region)) throw new ToolError("InvalidRegion", "field=region");
  if (args.includesWholeTexts === true && args.textMaxChars !== undefined) throw new ToolError("InvalidArguments", "field=textMaxChars");
  const { json } = await context.calls.call(args, "GET", "/board");
  const textMaxChars = args.includesWholeTexts === true ? undefined : (args.textMaxChars === undefined ? DEFAULT_TEXT_MAX_CHARS : args.textMaxChars);
  const shown = itemsText(json, {
    ...args, includesAnswers: args.includesAnswers === true, maxItemCount: args.maxItemCount || DEFAULT_MAX_ITEM_COUNT, textMaxChars,
  });
  if (shown.error) throw new ToolError(shown.code, shown.error);
  return { text: shown.text, count: (json.items || []).length };
}

// Spec: FR-185, FR-603, FR-604, FR-605, FR-1140, IMPS-217
// @purity non-pure
async function findCell(args, context) {
  const { json } = await context.calls.call(args, "GET", "/board");
  const found = locateCell(json.items || [], args.x, args.y);
  if (found === null) return { text: "ok isInTable=false" };
  const place = found.isMergedCell ? `row=${found.row} isMergedCell=true` : `row=${found.row} column=${found.col}`;
  return { text: `ok cell=${safeWord(found.cell)} table=${safeWord(found.table)} ${place} hasTextItem=${found.hasTextItem} box=${boxText(found.box)}` };
}

// Spec: FR-123, FR-256, FR-553
// @purity non-pure
async function takeScreenshot(args, context) {
  const body = { scale: args.scale === undefined ? DEFAULT_SHOT_SCALE : args.scale };
  if (args.focusId !== undefined) body.focusId = args.focusId;
  if (args.region !== undefined) body.region = args.region;
  const { json } = await context.calls.call(args, "POST", "/screenshot", body, OPERATION_TIMEOUT_MS);
  if (args.replyForm === "path") return { text: `ok shot path=${json.path}` };
  const png = fs.readFileSync(json.path);
  removeFile(json.path);
  const data = png.toString("base64");
  if (data.length > MAX_PICTURE_CHARS) {
    throw new ToolError("JobFailed", quoted("the picture is too large for a reply"), "call again with a smaller scale, with a region, or with replyForm=path");
  }
  const size = png.length >= 24 ? `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` : "?";
  return { image: { type: "image", data, mimeType: "image/png" }, text: `ok shot sizePx=${size}` };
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
    description: "What a person sent: new texts and other changes. sentAtMs: one Send; fullTextId: one whole text.",
    inputSchema: inputOf({ sentAtMs: { type: "integer" }, partNumber: FIELDS.count, fullTextId: FIELDS.text, board: FIELDS.board }),
    run: readMessages,
  },
  {
    name: "read_board",
    description: "Items as rows. near=ID: within 600 px. figure or region: that part.",
    inputSchema: inputOf({
      fields: { type: "array", minItems: 1, items: { enum: ITEM_FIELDS } },
      near: FIELDS.board,
      region: FIELDS.region,
      figure: FIELDS.text,
      isByClaude: FIELDS.flag,
      type: FIELDS.board,
      includesAnswers: FIELDS.flag,
      maxItemCount: { type: "integer", minimum: 1, maximum: 200 },
      textMaxChars: { type: "integer", minimum: 1, maximum: 500 },
      includesWholeTexts: FIELDS.flag,
      partNumber: FIELDS.count,
      board: FIELDS.board,
    }),
    run: readBoard,
  },
  {
    name: "find_cell_at",
    description: "The table cell at a point, also an empty cell, with its box.",
    inputSchema: inputOf({ x: { type: "number" }, y: { type: "number" }, board: FIELDS.board }, ["x", "y"]),
    run: findCell,
  },
  {
    name: "take_screenshot",
    description: "A picture of the board, of a region, or of the figure of focusId. One shot after a drawing.",
    inputSchema: inputOf({
      focusId: FIELDS.text, region: FIELDS.region, scale: { type: "number", minimum: 0.1, maximum: 1, default: DEFAULT_SHOT_SCALE }, replyForm: { enum: ["image", "path"] }, board: FIELDS.board,
    }),
    run: takeScreenshot,
  },
]);

module.exports = { TOOLS };

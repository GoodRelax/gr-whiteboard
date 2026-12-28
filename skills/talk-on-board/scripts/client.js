#!/usr/bin/env node
"use strict";

// Summary: BoardClient (Framework) is the command line of the Control API: for debugging, for tests, and for the watch that the Monitor tool runs.
// Spec: FR-109, FR-152, IMPS-194, IMPS-297, FR-715
// Why: It works the same in bash, PowerShell, and cmd (no curl, tail, grep, or heredoc). The Agent uses the MCP
// tools instead (mcp.js); it only starts `watch`, with the `watch:` line of open_board.
// Why: Commands, each on the Board of --board ID (default: default):
//   say [--file PATH] [--at X,Y]             text from PATH, or from stdin
//   shot [ITEM_ID] [--scale S]               S in (0, 1]: a smaller PNG (default 1)
//   board [--fields id,type,...]             only these fields of each Item
//   post-activity reading|working|waiting --session KEY   posts the activity of one session (the Signal follows it)
//   draw, mermaid, edit [--file PATH] [--at X,Y]   from PATH, or from stdin; they wait up to --timeout-ms (default 65000)
//   delete ID [ID ...] [--deletion-permitted]      --deletes-all-items in place of IDs: every Item
//   undo [--overrides-conflict]              takes back the last Operation of Claude
//   sent [--sent-at-ms N] [--prints-brief-fields]          one Send (default the last one); --prints-brief-fields: the chosen fields
//   watch --watcher-name NAME --session KEY  prints the Events of the Board, one per line, until its stream ends
//   wait [--timeout-ms N] [--log PATH]       waits for ServerStarted or ServerFailed in the log
//   stop                                     stops the Board Server with all its Boards
// Why: --control-port N is the control port (default 47831). HTTP commands print the JSON reply and exit with 0 for HTTP
// 2xx and with 1 otherwise.

const fs = require("fs");
const path = require("path");

const { OPERATION_TIMEOUT_MS, openLineStream, request, requestJson } = require("./lib/control-client");
const { renameFormerFlags } = require("../../debug-board-server/scripts/lib/former-names");
const { OUTPUT_FORMAT_VERSION } = require("../../debug-board-server/scripts/lib/output-format-version");
const { eventLevelOf } = require("../../debug-board-server/scripts/lib/event-sink");
const { createEventDispatcher } = require("../../debug-board-server/scripts/lib/event-dispatcher");
const { createTimer } = require("../../debug-board-server/scripts/lib/timer-state-machine");
const { WATCH_CLIENT_STATE_MACHINE, missedSendsOf, replayedSendOf, watchClientStateCellOf } = require("./lib/watch-client-state-machine");
const { briefSent, pickFields } = require("./lib/brief");

const DEFAULT_PORT = 47831;
const DEFAULT_BOARD = "default";
const DEFAULT_LOG = path.join(__dirname, "..", "..", "debug-board-server", ".data", "server.log");
const DEFAULT_WAIT_MS = 90000;
const POLL_MS = 300;
// Why: An older log may still be there when `wait` starts; events older than this do not count.
const WAIT_LOOKBACK_MS = 5000;
// Spec: 5.1 watchRetryWindowMs, IMPS-306
const WATCH_RETRY_WINDOW_MS = 10000;
// Spec: 5.1 watchRetryDelayMs, IMPS-306
const WATCH_RETRY_DELAY_MS = 1000;
// Why: Some editors on Windows put this mark at the start of UTF-8 files.
const BYTE_ORDER_MARK = new RegExp("^" + String.fromCharCode(0xfeff));
// Spec: FR-715
// Why: The Monitor list of 5.6 of the spec; the stream can carry other Events too.
const WATCH_EVENTS = Object.freeze([
  "ServerStarted", "MessagesSent", "MessageReceived", "MessageEdited", "DrawingAdded", "PageJoined", "PageLeft",
  "AnswerFailed", "SaveFailed", "BoardFileSetAside", "CaPortFailed", "FileRefused", "ServerStopped", "ServerFailed",
  "WatchStarted", "BoardIdChanged", "BoardUnloaded", "WatchLost", "WatchReplaced", "AliveCheckRequested",
]);
// Spec: FR-299, IMPS-74
// Why: With auto send, one kept Send goes to the stream as one Event for each Message, with the same `atMs`.
const SEND_EVENTS = Object.freeze(new Set(["MessagesSent", "MessageReceived", "MessageEdited"]));
// Spec: FR-219, FR-940
const LAST_LINES = Object.freeze(new Set(["ServerStopped", "BoardUnloaded", "WatchReplaced"]));

// @purity pure
function parseArgs(argv) {
  const args = {
    command: argv[0], port: DEFAULT_PORT, board: DEFAULT_BOARD, watcherName: "cli", session: "cli", log: DEFAULT_LOG, at: null, sentAtMs: null, file: null,
    timeoutMs: null, rest: [], isDeletionPermitted: false, overridesConflict: false, deletesAllItems: false, printsBriefFields: false, fields: null, scale: null,
  };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--control-port") args.port = Number(argv[(i += 1)]);
    else if (arg === "--board") args.board = String(argv[(i += 1)]);
    else if (arg === "--watcher-name") args.watcherName = String(argv[(i += 1)]);
    else if (arg === "--session") args.session = String(argv[(i += 1)]);
    else if (arg === "--deletion-permitted") args.isDeletionPermitted = true;
    else if (arg === "--overrides-conflict") args.overridesConflict = true;
    else if (arg === "--deletes-all-items") args.deletesAllItems = true;
    else if (arg === "--prints-brief-fields") args.printsBriefFields = true;
    else if (arg === "--fields") args.fields = String(argv[(i += 1)]).split(",").map((f) => f.trim()).filter(Boolean);
    else if (arg === "--scale") args.scale = Number(argv[(i += 1)]);
    else if (arg === "--log") args.log = argv[(i += 1)];
    else if (arg === "--file") args.file = argv[(i += 1)];
    else if (arg === "--timeout-ms") args.timeoutMs = Number(argv[(i += 1)]);
    else if (arg === "--sent-at-ms") args.sentAtMs = Number(argv[(i += 1)]);
    else if (arg === "--at") {
      const [x, y] = String(argv[(i += 1)]).split(",").map(Number);
      args.at = { x, y };
    } else args.rest.push(arg);
  }
  if (args.timeoutMs === null) args.timeoutMs = ["draw", "mermaid", "edit"].includes(args.command) ? OPERATION_TIMEOUT_MS : DEFAULT_WAIT_MS;
  return args;
}

// Summary: boardPath shall return the path of a route of the Board of `--board`.
// Why: The ID is encoded, so a wrong ID reaches the Server as a wrong ID and never as another path.
// @purity pure
function boardPath(args, route) {
  return `/v1/boards/${encodeURIComponent(args.board)}${route}`;
}

// Summary: listBody shall return the body of draw or edit from JSON: a list, or an object with the list under `key`; null for any other input.
// @purity pure
function listBody(raw, key) {
  let value;
  try {
    value = JSON.parse(raw.replace(BYTE_ORDER_MARK, ""));
  } catch (error) {
    return null;
  }
  if (Array.isArray(value)) return { [key]: value };
  if (value && typeof value === "object" && Array.isArray(value[key])) return { [key]: value[key] };
  return null;
}

// Summary: shortSent shall return the watch line of a Send, with the names of all its Mentions and the tool that reads it.
// Spec: FR-078, FR-145, FR-737, IMPS-602
// Why: A Monitor cuts long lines, so the line holds no text of the Send.
// @purity pure
function shortSent(event, board) {
  const messages = Array.isArray(event.messages) ? event.messages : [];
  const names = [...new Set(messages.flatMap((message) => (Array.isArray(message.to) ? message.to : [])))];
  return JSON.stringify({
    formatVersion: OUTPUT_FORMAT_VERSION,
    event: "MessagesSent",
    board: event.board || board,
    atMs: event.atMs,
    level: eventLevelOf("MessagesSent"),
    messageCount: messages.length,
    changeCount: Array.isArray(event.boardChanges) ? event.boardChanges.length : 0,
    nextCall: `read_messages sentAtMs=${event.atMs} board=${event.board || board}`,
    ...(names.length > 0 ? { to: names } : {}),
  });
}

// @purity pure
function parseEventLine(line) {
  try {
    const event = JSON.parse(line);
    return event && typeof event.event === "string" ? event : null;
  } catch (error) {
    return null;
  }
}

// Spec: FR-934
// @purity non-pure
function readStdin() {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

// @purity non-pure
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// @purity pure
function firstLine(buffer) {
  const end = buffer.indexOf(10);
  return end < 0 ? "" : buffer.subarray(0, end).toString("utf8");
}

// Summary: readNew shall read the bytes added to `filePath` since `offset`.
// Why: The Server empties the log when it starts, so the log was rewritten if it got shorter or its first line
// changed; then it reads from 0.
// @purity semi-pure-mutable
function readNew(filePath, offset, knownFirstLine) {
  let whole;
  try {
    whole = fs.readFileSync(filePath);
  } catch (error) {
    return { offset: 0, text: "", firstLine: "", isRewritten: offset > 0 };
  }
  const head = firstLine(whole);
  const isRewritten = whole.length < offset || (knownFirstLine !== "" && head !== "" && head !== knownFirstLine);
  const start = isRewritten ? 0 : offset;
  return { offset: whole.length, text: whole.subarray(start).toString("utf8"), firstLine: head, isRewritten };
}

// Summary: waitForReady shall print the ServerStarted or ServerFailed of the log that came since the start of the wait.
// Spec: FR-061, FR-890, FR-891
// @purity non-pure
async function waitForReady(args) {
  // Why: `sinceMs` compares with the wall clock times of the log; the deadline is a duration, so it uses the monotonic clock.
  const sinceMs = Date.now() - WAIT_LOOKBACK_MS;
  const deadlineMs = performance.now() + args.timeoutMs;
  let offset = 0;
  let knownFirstLine = "";
  let partial = "";
  for (;;) {
    const chunk = readNew(args.log, offset, knownFirstLine);
    if (chunk.isRewritten) partial = "";
    offset = chunk.offset;
    knownFirstLine = chunk.firstLine;
    const lines = (partial + chunk.text).split("\n");
    partial = lines.pop();
    for (const line of lines) {
      const event = parseEventLine(line);
      if (!event || event.atMs < sinceMs || !["ServerStarted", "ServerFailed"].includes(event.event)) continue;
      process.stdout.write(`${line.trim()}\n`);
      process.exit(0);
    }
    if (performance.now() >= deadlineMs) break;
    await delay(POLL_MS);
  }
  process.stdout.write(JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, event: "StartTimeout", problemText: `no ServerStarted in ${args.log}` }) + "\n");
  process.exit(1);
}

// Summary: refusalLine shall return the line that a watch prints when the Server refuses the stream.
// @purity pure
function refusalLine(refusal) {
  try {
    const { errorCode, problemText } = JSON.parse(refusal.text);
    return JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, errorCode: String(errorCode), problemText: String(problemText) });
  } catch (error) {
    return JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, errorCode: `Http${refusal.status}` });
  }
}

// Spec: FR-715, FR-716, FR-219, FR-723, FR-940, IMPS-305, IMPS-306, IMPS-307, IMPS-308
// @purity non-pure
function createWatchClient({ board, openStream, readSends, print, exit, warn, clock }) {
  const dispatcher = createEventDispatcher({ reportError: (error) => warn(error.message) });
  let currentWatchClientState = WATCH_CLIENT_STATE_MACHINE.initial;
  let boardId = board;
  let isStarted = false;
  // Why: The gap starts at the last Send or WatchStarted time reported by the Board Server.
  let coveredMs = 0;
  let recovery = null;
  let closeStream = () => undefined;
  const watchRetryTimer = createTimer({
    clock, dispatcher, durationMs: WATCH_RETRY_WINDOW_MS,
    onExpired: () => dispatcher.raiseEvent((stageOutput) => receiveEvent("WatchRetryTimerExpired", undefined, stageOutput)),
  });
  const retryDelayTimer = createTimer({
    clock, dispatcher, durationMs: WATCH_RETRY_DELAY_MS,
    onExpired: () => dispatcher.raiseEvent((stageOutput) => receiveEvent("RetryDelayExpired", undefined, stageOutput)),
  });

  // @purity non-pure
  function endWatch(line, code, stageOutput) {
    dispatcher.raiseEvent(() => watchRetryTimer.clear());
    dispatcher.raiseEvent(() => retryDelayTimer.clear());
    stageOutput(
      // @purity non-pure
      () => {
        closeStream();
        print(line);
        exit(code);
      },
    );
  }

  const effects = Object.freeze({
    // Why: The stream carries the WatchStarted line with the name assigned by the Board Server.
    "print WatchStarted": () => undefined,
    "clear the WatchRetryTimer": () => dispatcher.raiseEvent(() => watchRetryTimer.clear()),
    // @purity non-pure
    "start the WatchRetryTimer and the RetryDelayTimer"() {
      dispatcher.raiseEvent(() => watchRetryTimer.start());
      dispatcher.raiseEvent(() => retryDelayTimer.start());
    },
    "start the RetryDelayTimer": () => dispatcher.raiseEvent(() => retryDelayTimer.start()),
    "open the stream again": (_detail, stageOutput) => stageOutput(connect),
    "print the last line, exit 0": (line, stageOutput) => endWatch(line, 0, stageOutput),
    "print the error line, exit 1": (refusal, stageOutput) => endWatch(refusalLine(refusal), 1, stageOutput),
    // @purity non-pure
    "print WatchLost, exit 1"(_detail, stageOutput) {
      const lost = { formatVersion: OUTPUT_FORMAT_VERSION, event: "WatchLost", board: boardId, atMs: clock.now(), level: eventLevelOf("WatchLost") };
      endWatch(JSON.stringify(lost), 1, stageOutput);
    },
  });

  // @purity non-pure
  function receiveEvent(eventName, detail, stageOutput) {
    const cell = watchClientStateCellOf(currentWatchClientState, eventName);
    if (cell === "error") {
      const warning = `${eventName} in the state ${currentWatchClientState}`;
      stageOutput(() => warn(warning));
    }
    if (typeof cell !== "object") return;
    currentWatchClientState = cell.target;
    effects[cell.effect](detail, stageOutput);
  }

  // @purity non-pure
  function dispatch(eventName, detail) {
    dispatcher.dispatchExternalEvent((stageOutput) => receiveEvent(eventName, detail, stageOutput));
  }

  // @purity non-pure
  function printEvent(event, line) {
    print(event.event === "MessagesSent" ? shortSent(event, boardId) : line);
  }

  // @purity non-pure
  function printRecoveredSend(event, line, recoveryAtOpen, comesFromStream) {
    const { streamSendKeys, keptSendKeys, isFirstCopy } = replayedSendOf(event, recoveryAtOpen, comesFromStream);
    recoveryAtOpen.streamSendKeys = streamSendKeys;
    recoveryAtOpen.keptSendKeys = keptSendKeys;
    if (isFirstCopy) printEvent(event, line);
  }

  // Spec: FR-715, FR-1030, IMPS-579
  // @purity non-pure
  async function printMissedSends(recoveryAtOpen) {
    const { fromMs, untilMs } = recoveryAtOpen;
    let records = [];
    try {
      records = await readSends(boardId);
    } catch (error) {
      warn(`the Sends of the broken time could not be read: ${error.message}`);
    }
    if (currentWatchClientState === "Ended") return;
    for (const { atMs, sentContent } of missedSendsOf(records, fromMs, untilMs)) {
      const event = { formatVersion: OUTPUT_FORMAT_VERSION, ...sentContent, atMs };
      printRecoveredSend(event, JSON.stringify(event), recoveryAtOpen, false);
    }
    recoveryAtOpen.streamSendKeys = [];
  }

  // Spec: IMPS-580
  // @purity non-pure
  function takeLine(line) {
    const event = parseEventLine(line);
    if (!event || !WATCH_EVENTS.includes(event.event)) return;
    if (LAST_LINES.has(event.event)) return void dispatch("LastLineReceived", line);
    if (event.event === "WatchStarted") {
      const fromMs = coveredMs;
      coveredMs = Math.max(coveredMs, Number(event.atMs) || 0);
      if (isStarted) {
        recovery = { fromMs, untilMs: coveredMs, streamSendKeys: [], keptSendKeys: [] };
        return void printMissedSends(recovery);
      }
      isStarted = true;
    }
    if (SEND_EVENTS.has(event.event)) coveredMs = Math.max(coveredMs, Number(event.atMs) || 0);
    if (event.event === "MessagesSent" && recovery && event.atMs > recovery.fromMs && event.atMs <= recovery.untilMs) {
      return printRecoveredSend(event, line, recovery, true);
    }
    if (event.event === "BoardIdChanged" && typeof event.board === "string") boardId = event.board;
    printEvent(event, line);
  }

  // @purity non-pure
  function connect() {
    try {
      closeStream = openStream(boardId, {
        onOpen: () => dispatch("StreamOpened"),
        onLine: takeLine,
        onRefused: (refusal) => dispatch(refusal.status >= 400 && refusal.status < 500 ? "ConnectRefused" : "StreamBroken", refusal),
        onEnd: () => dispatch("StreamBroken"),
      });
    } catch {
      dispatch("StreamBroken");
    }
  }

  return Object.freeze({
    start: () => dispatcher.dispatchExternalEvent((stageOutput) => stageOutput(connect)),
    dispatch,
    state: () => currentWatchClientState,
  });
}

// Spec: IMPS-297
// @purity non-pure
function watchBoard(args) {
  const query = new URLSearchParams({ watcherName: args.watcherName, session: args.session }).toString();
  createWatchClient({
    board: args.board,
    openStream: (board, handlers) => openLineStream(args.port, `${boardPath({ board }, "/watch")}?${query}`, handlers),
    // @purity non-pure
    async readSends(board) {
      const { json } = await requestJson(args.port, "GET", boardPath({ board }, "/sends?since=0"));
      return json && Array.isArray(json.sends) ? json.sends : [];
    },
    print: (line) => process.stdout.write(`${line}\n`),
    // Why: A pipe can be slow on Windows, so the exit waits until the last line is out.
    exit: (code) => process.stdout.write("", () => process.exit(code)),
    warn: (text) => process.stderr.write(`${text}\n`),
    clock: { now: Date.now, monoNowMs: () => performance.now(), setTimeout, clearTimeout },
  }).start();
}

// Summary: printSent shall print one whole Send: the one with `--sent-at-ms`, or the last one.
// Spec: FR-892, IMPS-461, FR-121
// @purity non-pure
async function printSent(args) {
  const read = async (query) => (await requestJson(args.port, "GET", boardPath(args, `/sends?${query}`))).json || {};
  const reply = await read(args.sentAtMs === null ? "since=0" : `sentAtMs=${args.sentAtMs}`);
  const record = args.sentAtMs === null ? (reply.sends || []).pop() : reply;
  if (!record || !record.sentContent) {
    process.stdout.write(`${JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, errorCode: reply.errorCode || "UnknownSend", problemText: reply.problemText || "no Send" })}\n`);
    process.exit(1);
  }
  const event = { formatVersion: OUTPUT_FORMAT_VERSION, ...record.sentContent, atMs: record.atMs };
  process.stdout.write(`${JSON.stringify(args.printsBriefFields ? briefSent(event) : event)}\n`);
  process.exit(0);
}

// Spec: FR-934
// @purity non-pure
async function readInput(args) {
  const raw = args.file ? fs.readFileSync(args.file, "utf8") : await readStdin();
  return raw.replace(BYTE_ORDER_MARK, "");
}

// Spec: IMPS-160, IMPS-161
// @purity non-pure
function failInvalidJson(what) {
  process.stdout.write(JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, errorCode: "InvalidJson", problemText: `the input is not ${what}` }) + "\n");
  process.exit(1);
}

// Spec: FR-109, FR-122, FR-535, FR-935, IMPS-158, IMPS-159
// @purity non-pure
async function sendHttp(args) {
  let reply;
  switch (args.command) {
    case "draw": {
      const body = listBody(await readInput(args), "elements");
      if (!body) failInvalidJson("a JSON list of Skeletons or {\"elements\": [...]}");
      if (args.at) body.at = args.at;
      reply = await request(args.port, "POST", boardPath(args, "/draw"), body, args.timeoutMs);
      break;
    }
    case "edit": {
      const body = listBody(await readInput(args), "changes");
      if (!body) failInvalidJson("a JSON list of Changes or {\"changes\": [...]}");
      reply = await request(args.port, "POST", boardPath(args, "/edit"), body, args.timeoutMs);
      break;
    }
    case "mermaid": {
      const source = (await readInput(args)).replace(/\r?\n$/, "");
      const body = args.at ? { source, at: args.at } : { source };
      reply = await request(args.port, "POST", boardPath(args, "/mermaid"), body, args.timeoutMs);
      break;
    }
    case "delete": {
      const body = args.deletesAllItems ? { deletesAllItems: true } : { ids: args.rest };
      if (args.isDeletionPermitted) body.isDeletionPermitted = true;
      reply = await request(args.port, "POST", boardPath(args, "/delete-items"), body);
      break;
    }
    case "undo":
      reply = await request(args.port, "POST", boardPath(args, "/undo"), args.overridesConflict ? { overridesConflict: true } : {});
      break;
    case "say": {
      const raw = args.file ? fs.readFileSync(args.file, "utf8") : await readStdin();
      // Why: Editors and heredocs add one line break at the end.
      const text = raw.replace(BYTE_ORDER_MARK, "").replace(/\r?\n$/, "");
      const body = args.at ? { text, at: args.at } : { text };
      reply = await request(args.port, "POST", boardPath(args, "/answer"), body);
      break;
    }
    case "shot": {
      const body = args.rest[0] ? { focusId: args.rest[0] } : {};
      if (args.scale !== null) body.scale = args.scale;
      reply = await request(args.port, "POST", boardPath(args, "/screenshot"), body);
      break;
    }
    case "board":
      reply = await request(args.port, "GET", boardPath(args, "/board"));
      if (args.fields && reply.status === 200) reply.text = JSON.stringify(pickFields(JSON.parse(reply.text), args.fields));
      break;
    // Spec: FR-418 (5.10.5: the former subcommand signal is gone with no former name)
    case "post-activity":
      reply = await request(args.port, "POST", boardPath(args, "/activity"), { session: args.session, activity: args.rest[0] || "" });
      break;
    case "stop":
      reply = await request(args.port, "POST", "/v1/stop");
      break;
    default:
      process.stderr.write("usage: client.js say|shot|board|post-activity|stop|wait|watch|sent|draw|mermaid|edit|delete|undo"
        + " [--board ID] [--watcher-name NAME] [--session KEY] [--control-port N] [--log PATH] [--file PATH] [--at X,Y] [--sent-at-ms N] [--timeout-ms N] [--deletion-permitted] [--deletes-all-items] [--overrides-conflict]"
        + " [--prints-brief-fields] [--fields F,...] [--scale S] [ID ...]\n");
      process.exit(2);
  }
  process.stdout.write(reply.text + "\n");
  process.exit(reply.status >= 200 && reply.status < 300 ? 0 : 1);
}

// @purity non-pure
async function main() {
  const { argv, renamedLines } = renameFormerFlags("client.js", process.argv.slice(2));
  // Spec: IMPS-565
  for (const line of renamedLines) process.stderr.write(`${line}\n`);
  const args = parseArgs(argv);
  if (args.command === "wait") return waitForReady(args);
  if (args.command === "watch") return watchBoard(args);
  if (args.command === "sent") return printSent(args);
  return sendHttp(args);
}

if (require.main === module) {
  main().catch((error) => {
    // @purity non-pure
    process.stdout.write(JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, errorCode: "ReplyTimeout", problemText: String(error && error.message) }) + "\n");
    process.exit(1);
  });
}

module.exports = { createWatchClient, shortSent, parseArgs, boardPath, WATCH_EVENTS };

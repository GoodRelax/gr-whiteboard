#!/usr/bin/env node
"use strict";

// Summary: BoardClient (Driver) is the command line of the Control API: for debugging, for tests, and for the watch that the Monitor tool runs.
// Spec: FR-109, FR-152, IMPS-194, IMPS-297, FR-715
// Why: It works the same in bash, PowerShell, and cmd (no curl, tail, grep, or heredoc). The Agent uses the MCP
// tools instead (mcp.js); it only starts `watch`, with the `watch:` line of open_board.
// Why: Commands, each on the Board of --board ID (default: default):
//   say [--file PATH] [--at X,Y]             text from PATH, or from stdin
//   shot [ITEM_ID] [--scale S]               S in (0, 1]: a smaller PNG (default 1)
//   board [--fields id,type,...]             only these fields of each Item
//   signal reading|working|waiting|none      shows what Claude does on every Page
//   draw, mermaid, edit [--file PATH] [--at X,Y]   from PATH, or from stdin; they wait up to --timeout-ms (default 65000)
//   delete ID [ID ...] [--confirm]           --all in place of IDs: every Item
//   undo [--force]                           takes back the last Operation of Claude
//   sent [--at-ms N] [--brief]               one Send (default the last one); --brief: the chosen fields
//   watch --as NAME --session KEY            prints the Events of the Board, one per line, until its stream ends
//   wait [--timeout-ms N] [--log PATH]       waits for ServerReady or ServerFailed in the log
//   stop                                     stops the Board Server with all its Boards
// Why: --port N is the control port (default 47831). HTTP commands print the JSON reply and exit with 0 for HTTP
// 2xx and with 1 otherwise.

const fs = require("fs");
const path = require("path");

const { OPERATION_TIMEOUT_MS, openLineStream, request, requestJson } = require("./lib/control-client");
const { briefSent, pickFields } = require("./lib/brief");

const DEFAULT_PORT = 47831;
const DEFAULT_BOARD = "default";
const DEFAULT_LOG = path.join(__dirname, "..", "..", "debug-board-server", ".data", "server.log");
const DEFAULT_WAIT_MS = 90000;
const POLL_MS = 300;
// Why: An older log may still be there when `wait` starts; events older than this do not count.
const WAIT_LOOKBACK_MS = 5000;
// Spec: IMPS-306
const RETRY_FOR_MS = 10000;
const RETRY_GAP_MS = 1000;
// Why: Some editors on Windows put this mark at the start of UTF-8 files.
const BYTE_ORDER_MARK = new RegExp("^" + String.fromCharCode(0xfeff));
// Spec: FR-715
// Why: The Monitor list of 5.6 of the spec; the stream can carry other Events too.
const WATCH_EVENTS = Object.freeze(new Set([
  "ServerReady", "MessagesSent", "MessageReceived", "MessageEdited", "DrawingAdded", "PageJoined", "PageLeft",
  "AnswerFailed", "SaveFailed", "BoardWarning", "FileRejected", "ServerStopped", "ServerFailed",
  "WatchStarted", "BoardRenamed", "BoardUnloaded", "WatchLost", "WatchReplaced",
]));
// Spec: FR-219, FR-940
const LAST_LINES = Object.freeze(new Set(["ServerStopped", "BoardUnloaded", "WatchReplaced"]));

// Spec: FR-219, IMPS-305, IMPS-306, IMPS-307, IMPS-308
// Why: WatchClientStateMachine as data (7.6 of the architecture): event -> state -> [next state, action].
// `ignore` and `error` stay in the state; `error` means that the event cannot come there.
const WATCH_MACHINE = Object.freeze({
  StreamOpened: Object.freeze({ Connecting: ["Streaming", "none"], Streaming: ["Streaming", "error"], Retrying: ["Streaming", "stopTimer"] }),
  LastLineReceived: Object.freeze({ Connecting: ["Connecting", "error"], Streaming: ["Ended", "exitOk"], Retrying: ["Retrying", "error"] }),
  StreamBroken: Object.freeze({ Connecting: ["Retrying", "startTimer"], Streaming: ["Retrying", "startTimer"], Retrying: ["Retrying", "tryAgain"] }),
  ConnectRefused: Object.freeze({ Connecting: ["Ended", "printRefusal"], Streaming: ["Streaming", "error"], Retrying: ["Ended", "printLost"] }),
  RetryTimerExpired: Object.freeze({ Connecting: ["Connecting", "ignore"], Streaming: ["Streaming", "ignore"], Retrying: ["Ended", "printLost"] }),
});

// @purity pure
function parseArgs(argv) {
  const args = {
    command: argv[0], port: DEFAULT_PORT, board: DEFAULT_BOARD, as: "cli", session: "cli", log: DEFAULT_LOG, at: null, atMs: null, file: null,
    timeoutMs: null, rest: [], confirm: false, force: false, all: false, brief: false, fields: null, scale: null,
  };
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") args.port = Number(argv[(i += 1)]);
    else if (arg === "--board") args.board = String(argv[(i += 1)]);
    else if (arg === "--as") args.as = String(argv[(i += 1)]);
    else if (arg === "--session") args.session = String(argv[(i += 1)]);
    else if (arg === "--confirm") args.confirm = true;
    else if (arg === "--force") args.force = true;
    else if (arg === "--all") args.all = true;
    else if (arg === "--brief") args.brief = true;
    else if (arg === "--fields") args.fields = String(argv[(i += 1)]).split(",").map((f) => f.trim()).filter(Boolean);
    else if (arg === "--scale") args.scale = Number(argv[(i += 1)]);
    else if (arg === "--log") args.log = argv[(i += 1)];
    else if (arg === "--file") args.file = argv[(i += 1)];
    else if (arg === "--timeout-ms") args.timeoutMs = Number(argv[(i += 1)]);
    else if (arg === "--at-ms") args.atMs = Number(argv[(i += 1)]);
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

// Summary: shortSent shall return the watch line of a Send, with the names of all its Addresses and the tool that reads it.
// Spec: FR-078, FR-145, FR-737
// Why: A Monitor cuts long lines, so the line holds no text of the Send.
// @purity pure
function shortSent(event, board) {
  const messages = Array.isArray(event.messages) ? event.messages : [];
  const names = [...new Set(messages.flatMap((message) => (Array.isArray(message.to) ? message.to : [])))];
  return JSON.stringify({
    v: 1,
    event: "MessagesSent",
    atMs: event.atMs,
    messageCount: messages.length,
    changeCount: Array.isArray(event.changes) ? event.changes.length : 0,
    ...(names.length > 0 ? { to: names } : {}),
    read: `read_messages atMs=${event.atMs} board=${event.board || board}`,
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
    return { offset: 0, text: "", firstLine: "", rewritten: offset > 0 };
  }
  const head = firstLine(whole);
  const rewritten = whole.length < offset || (knownFirstLine !== "" && head !== "" && head !== knownFirstLine);
  const start = rewritten ? 0 : offset;
  return { offset: whole.length, text: whole.subarray(start).toString("utf8"), firstLine: head, rewritten };
}

// Summary: waitForReady shall print the ServerReady or ServerFailed of the log that came since the start of the wait.
// Spec: FR-061, FR-890, FR-891
// @purity non-pure
async function waitForReady(args) {
  const sinceMs = Date.now() - WAIT_LOOKBACK_MS;
  const deadlineMs = Date.now() + args.timeoutMs;
  let offset = 0;
  let knownFirstLine = "";
  let partial = "";
  for (;;) {
    const chunk = readNew(args.log, offset, knownFirstLine);
    if (chunk.rewritten) partial = "";
    offset = chunk.offset;
    knownFirstLine = chunk.firstLine;
    const lines = (partial + chunk.text).split("\n");
    partial = lines.pop();
    for (const line of lines) {
      const event = parseEventLine(line);
      if (!event || event.atMs < sinceMs || !["ServerReady", "ServerFailed"].includes(event.event)) continue;
      process.stdout.write(`${line.trim()}\n`);
      process.exit(0);
    }
    if (Date.now() >= deadlineMs) break;
    await delay(POLL_MS);
  }
  process.stdout.write(JSON.stringify({ v: 1, event: "WaitTimeout", message: `no ServerReady in ${args.log}` }) + "\n");
  process.exit(1);
}

// Summary: refusalLine shall return the line that a watch prints when the Server refuses the stream.
// @purity pure
function refusalLine(refusal) {
  try {
    const { error, message } = JSON.parse(refusal.text);
    return JSON.stringify({ v: 1, error: String(error), message: String(message) });
  } catch (error) {
    return JSON.stringify({ v: 1, error: `Http${refusal.status}` });
  }
}

// Summary: createWatchClient shall run one watch by WATCH_MACHINE and return { start, dispatch, state }.
// Spec: FR-715, FR-716, FR-219, FR-940, IMPS-305, IMPS-306, IMPS-307, IMPS-308
// Why: `openStream(handlers)` returns a close function; `print`, `exit`, and `clock` are ports, so a test needs no
// Server and no time. The Server writes the line WatchStarted, because only it knows the name that it gave; after a
// retry the same watch goes on, so a second WatchStarted stays out.
// @purity pure
function createWatchClient({ board, openStream, print, exit, warn, clock }) {
  let state = "Connecting";
  let boardId = board;
  let hasStarted = false;
  let retryTimer = null;
  let closeStream = () => undefined;

  // @purity non-pure
  function stopTimer() {
    if (retryTimer !== null) clock.clearTimeout(retryTimer);
    retryTimer = null;
  }

  // @purity non-pure
  function end(line, code) {
    stopTimer();
    closeStream();
    if (line !== null) print(line);
    exit(code);
  }

  // @purity non-pure
  function tryAgain() {
    clock.setTimeout(() => {
      // @purity non-pure
      if (state === "Retrying") connect();
    }, RETRY_GAP_MS);
  }

  const actions = {
    none: () => undefined,
    ignore: () => undefined,
    error: (event) => warn(`${event} in the state ${state}`),
    stopTimer,
    tryAgain,
    // @purity non-pure
    startTimer() {
      stopTimer();
      retryTimer = clock.setTimeout(() => dispatch("RetryTimerExpired"), RETRY_FOR_MS);
      tryAgain();
    },
    exitOk: (event, line) => end(line, 0),
    printRefusal: (event, refusal) => end(refusalLine(refusal), 1),
    printLost: () => end(JSON.stringify({ v: 1, event: "WatchLost", board: boardId }), 1),
  };

  // @purity non-pure
  function dispatch(event, detail) {
    if (state === "Ended") return;
    const [next, action] = WATCH_MACHINE[event][state];
    if (action === "error") return void actions.error(event);
    state = next;
    actions[action](event, detail);
  }

  // @purity non-pure
  function takeLine(line) {
    const event = parseEventLine(line);
    if (!event || !WATCH_EVENTS.has(event.event)) return;
    if (LAST_LINES.has(event.event)) return void dispatch("LastLineReceived", line);
    if (event.event === "WatchStarted") {
      if (hasStarted) return;
      hasStarted = true;
    }
    if (event.event === "BoardRenamed" && typeof event.board === "string") boardId = event.board;
    print(event.event === "MessagesSent" ? shortSent(event, boardId) : line);
  }

  // Why: A 5xx, also 503 ServerStopping, is a broken stream, so the client tries again for a while.
  // @purity non-pure
  function connect() {
    closeStream = openStream(boardId, {
      onOpen: () => dispatch("StreamOpened"),
      onLine: takeLine,
      onRefused: (refusal) => dispatch(refusal.status >= 400 && refusal.status < 500 ? "ConnectRefused" : "StreamBroken", refusal),
      onEnd: () => dispatch("StreamBroken"),
    });
  }

  return Object.freeze({ start: connect, dispatch, state: () => state });
}

// Spec: IMPS-297
// @purity non-pure
function watchBoard(args) {
  const query = new URLSearchParams({ as: args.as, session: args.session }).toString();
  createWatchClient({
    board: args.board,
    openStream: (board, handlers) => openLineStream(args.port, `${boardPath({ board }, "/watch")}?${query}`, handlers),
    print: (line) => process.stdout.write(`${line}\n`),
    // Why: A pipe can be slow on Windows, so the exit waits until the last line is out.
    exit: (code) => process.stdout.write("", () => process.exit(code)),
    warn: (text) => process.stderr.write(`${text}\n`),
    clock: { setTimeout, clearTimeout },
  }).start();
}

// Summary: printSent shall print one whole Send: the one with `--at-ms`, or the last one.
// Spec: FR-892, IMPS-461, FR-121
// @purity non-pure
async function printSent(args) {
  const read = async (query) => (await requestJson(args.port, "GET", boardPath(args, `/sends?${query}`))).json || {};
  const reply = await read(args.atMs === null ? "since=0" : `atMs=${args.atMs}`);
  const record = args.atMs === null ? (reply.sends || []).pop() : reply;
  if (!record || !record.sent) {
    process.stdout.write(`${JSON.stringify({ v: 1, error: reply.error || "NoSent", message: reply.message || "no Send" })}\n`);
    process.exit(1);
  }
  const event = { v: 1, ...record.sent, atMs: record.atMs };
  process.stdout.write(`${JSON.stringify(args.brief ? briefSent(event) : event)}\n`);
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
  process.stdout.write(JSON.stringify({ v: 1, error: "InvalidJson", message: `the input is not ${what}` }) + "\n");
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
      const body = args.all ? { all: true } : { ids: args.rest };
      if (args.confirm) body.confirm = true;
      reply = await request(args.port, "POST", boardPath(args, "/delete"), body);
      break;
    }
    case "undo":
      reply = await request(args.port, "POST", boardPath(args, "/undo"), args.force ? { force: true } : {});
      break;
    case "say": {
      const raw = args.file ? fs.readFileSync(args.file, "utf8") : await readStdin();
      // Why: Editors and heredocs add one line break at the end.
      const text = raw.replace(BYTE_ORDER_MARK, "").replace(/\r?\n$/, "");
      const body = args.at ? { text, at: args.at } : { text };
      reply = await request(args.port, "POST", boardPath(args, "/say"), body);
      break;
    }
    case "shot": {
      const body = args.rest[0] ? { focusId: args.rest[0] } : {};
      if (args.scale !== null) body.scale = args.scale;
      reply = await request(args.port, "POST", boardPath(args, "/shot"), body);
      break;
    }
    case "board":
      reply = await request(args.port, "GET", boardPath(args, "/board"));
      if (args.fields && reply.status === 200) reply.text = JSON.stringify(pickFields(JSON.parse(reply.text), args.fields));
      break;
    case "signal":
      reply = await request(args.port, "POST", boardPath(args, "/signal"), { state: args.rest[0] || "" });
      break;
    case "stop":
      reply = await request(args.port, "POST", "/v1/stop");
      break;
    default:
      process.stderr.write("usage: client.js say|shot|board|signal|stop|wait|watch|sent|draw|mermaid|edit|delete|undo"
        + " [--board ID] [--as NAME] [--session KEY] [--port N] [--log PATH] [--file PATH] [--at X,Y] [--at-ms N] [--timeout-ms N] [--confirm] [--all] [--force]"
        + " [--brief] [--fields F,...] [--scale S] [ID ...]\n");
      process.exit(2);
  }
  process.stdout.write(reply.text + "\n");
  process.exit(reply.status >= 200 && reply.status < 300 ? 0 : 1);
}

// @purity non-pure
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "wait") return waitForReady(args);
  if (args.command === "watch") return watchBoard(args);
  if (args.command === "sent") return printSent(args);
  return sendHttp(args);
}

if (require.main === module) {
  main().catch((error) => {
    // @purity non-pure
    process.stdout.write(JSON.stringify({ v: 1, error: "ClientError", message: String(error && error.message) }) + "\n");
    process.exit(1);
  });
}

module.exports = { WATCH_MACHINE, createWatchClient, shortSent, parseArgs, boardPath };

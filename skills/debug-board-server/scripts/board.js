#!/usr/bin/env node
"use strict";

// Summary: board.js starts and stops the Board Server, the same way in bash, PowerShell, and cmd, and prints one JSON line.
// Spec: IMPS-1, FR-002, IMPS-3, IMPS-256, FR-242, FR-266, FR-267, IMPS-270, FR-767, IMPS-341
// Why: The commands are `start [--lan] [--board ID | --no-board]`, `status`, and `stop`.
// Why: Other flags of `start` go on to server.js (`--port`, `--data`, ...). `--control-port N` (default 47831) also finds a running Server.
// Why: A link shows `***` in place of the Token, because a link opens the Board; only `--show-link` prints it whole.
// Why: The exit code is 0 if ok, 1 if not, 2 for a wrong call, and 7 when the migration failed.

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const { dataLayout } = require("./lib/board-folder");
const { isBoardId } = require("./lib/board-id");
const { readFlags, parseConfig } = require("./lib/config");
const { maskedLink } = require("./lib/lan");
const { DEFAULT_BOARD_ID, DEFAULT_BOARD_TITLE, migrateIfNeeded } = require("./lib/migration");

const SKILL_DIR = path.resolve(__dirname, "..");
const SERVER = path.join(__dirname, "server.js");
const DEFAULT_CONTROL_PORT = 47831;
const START_TIMEOUT_MS = 15000;
const STOP_TIMEOUT_MS = 10000;
const POLL_MS = 200;
const REQUEST_TIMEOUT_MS = 3000;
// Why: The load of a large Board blocks the Server for up to 2 s (NFR-020), and other Boards may load first.
const OPEN_TIMEOUT_MS = 15000;
const MIGRATION_EXIT_CODE = 7;
// Why: The open of a Board names its session; board.js holds no Watcher, so one fixed key does.
const SESSION_KEY = "board-js";

// @purity non-pure
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// @purity pure
function failure(error, message, fields = {}) {
  return { v: 1, ok: false, error, message, ...fields };
}

// Summary: request shall resolve to { status, body }, or to null when nothing answers on the port.
// @purity non-pure
function request(port, method, urlPath, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve) => {
    // @purity non-pure
    const data = body === undefined ? "" : JSON.stringify(body);
    const headers = { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data) };
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers, agent: false, timeout: timeoutMs }, (res) => {
      // @purity non-pure
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", () => resolve(null));
      res.on("end", () => {
        // @purity non-pure
        try {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (error) {
          resolve({ status: res.statusCode, body: null });
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(null));
    req.end(data);
  });
}

// @purity non-pure
async function readStatus(port) {
  const reply = await request(port, "GET", "/v1/status");
  if (reply === null) return { running: false };
  if (!reply.body || reply.status !== 200) return { running: false, otherProgram: true };
  return { running: true, status: reply.body };
}

// Summary: waitUntilStopped shall be true as soon as no Server answers on the port, and false after `limitMs`.
// @purity non-pure
async function waitUntilStopped(port, limitMs) {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    await delay(POLL_MS);
    if (!(await readStatus(port)).running) return true;
  }
  return false;
}

// Summary: failureInLog shall return the newest ServerFailed line written after `sinceMs`, or null.
// @purity semi-pure-mutable
function failureInLog(logPath, sinceMs) {
  let text = "";
  try {
    text = fs.readFileSync(logPath, "utf8");
  } catch (error) {
    return null;
  }
  for (const line of text.split("\n").reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.event === "ServerFailed" && event.atMs >= sinceMs) return event;
    } catch (error) {
      // Why: A line that is no JSON tells nothing about the start.
    }
  }
  return null;
}

// Summary: withLinks shall return the record with its `url` and `lanUrls` masked, or whole with `isLinkShown`.
// Spec: FR-266, FR-267
// Why: An older Server puts links into its status too, so every record goes through here before it is printed.
// @purity pure
function withLinks(record, isLinkShown) {
  if (isLinkShown) return { ...record };
  const masked = { ...record };
  if (typeof record.url === "string") masked.url = maskedLink(record.url);
  if (Array.isArray(record.lanUrls)) masked.lanUrls = record.lanUrls.map(maskedLink);
  return masked;
}

// Summary: boardChoice shall return { boardId }, with null for `--no-board`, or { error } for a wrong choice.
// Spec: FR-201, FR-242, FR-767
// @purity pure
function boardChoice(flags) {
  if (flags.has("--no-board")) {
    if (flags.has("--board")) return { error: failure("InvalidConfig", "give --board or --no-board, not both") };
    return { boardId: null };
  }
  const boardId = flags.has("--board") ? flags.get("--board") : DEFAULT_BOARD_ID;
  if (!isBoardId(boardId)) return { error: failure("InvalidBoardId", "--board must be 1 to 32 characters from a-z, 0-9, and -") };
  return { boardId };
}

// Summary: openBoard shall load the Board, after it creates the Board when no Board has the ID.
// Spec: FR-765, FR-766
// Why: Another start may create the Board between the two requests, so a clash leads back to the open.
// @purity non-pure
async function openBoard(port, boardId) {
  const openPath = `/v1/boards/${boardId}/open`;
  let reply = await request(port, "POST", openPath, { session: SESSION_KEY }, OPEN_TIMEOUT_MS);
  if (reply && reply.body && reply.body.error === "NoSuchBoard") {
    const title = boardId === DEFAULT_BOARD_ID ? DEFAULT_BOARD_TITLE : boardId;
    const made = await request(port, "POST", "/v1/boards", { id: boardId, title }, OPEN_TIMEOUT_MS);
    if (made && made.body && made.status >= 400 && made.body.error !== "BoardExists") return { error: made.body };
    reply = await request(port, "POST", openPath, { session: SESSION_KEY }, OPEN_TIMEOUT_MS);
  }
  if (reply === null || !reply.body) return { error: { error: "NoReply", message: "the Server did not answer the open of the Board" } };
  if (reply.status >= 400) return { error: reply.body };
  return { board: reply.body };
}

// Spec: FR-002, FR-374, FR-859
// @purity non-pure
async function startedResult(port, status, isAlreadyRunning, options) {
  const base = { v: 1, ok: true, alreadyRunning: isAlreadyRunning, lan: status.lan, logPath: status.logPath, dataDir: status.dataDir };
  if (options.boardId === null) return base;
  const opened = await openBoard(port, options.boardId);
  if (opened.error) return failure(opened.error.error, opened.error.message, { alreadyRunning: isAlreadyRunning, lan: status.lan });
  const { board } = opened;
  return withLinks({ ...base, board: board.id, title: board.title, url: board.url, lanUrls: board.lanUrls, pageCount: board.pageCount }, options.isLinkShown);
}

// Spec: IMPS-1, IMPS-256, IMPS-2
// @purity non-pure
async function spawnServer(argv, controlPort, isLan) {
  const parsed = parseConfig(argv, "", SKILL_DIR);
  if (!parsed.ok) return failure(parsed.reason, parsed.message);
  const { dataRoot, logPath } = parsed.config;
  // Why: The migration runs here too, before the Server, so a long copy does not meet the time limit of the start (ADR-023).
  migrateIfNeeded(dataRoot);
  const { cert, key } = dataLayout(dataRoot).lan;
  if (isLan && !(fs.existsSync(cert) && fs.existsSync(key))) return failure("CertMissing", "run setup.js --lan first");
  const sinceMs = Date.now() - 1000;
  // Why: No shell, because the path of node may contain spaces. Detached, so the Server keeps running after this exits.
  const child = spawn(process.execPath, [SERVER, ...argv], {
    cwd: SKILL_DIR, detached: true, stdio: "ignore", windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await delay(POLL_MS);
    const failed = failureInLog(logPath, sinceMs);
    if (failed) return failure(failed.reason, failed.message, { logPath });
    const later = await readStatus(controlPort);
    if (later.running) return { ok: true, status: later.status };
  }
  return failure("StartTimeout", "the Server did not start", { logPath });
}

// Spec: IMPS-1, FR-002, IMPS-3, FR-375, FR-376
// @purity non-pure
async function start(argv, flags, controlPort) {
  const isLan = flags.get("--lan") === "true";
  const choice = boardChoice(flags);
  if (choice.error) return choice.error;
  const options = { boardId: choice.boardId, isLinkShown: flags.has("--show-link") };
  let now = await readStatus(controlPort);
  if (now.running && now.status.state === "Stopping") {
    if (!(await waitUntilStopped(controlPort, STOP_TIMEOUT_MS))) return failure("StopTimeout", "the Server did not stop");
    now = { running: false };
  }
  if (now.otherProgram) return failure("PortInUse", `another program uses port ${controlPort}`);
  if (now.running) {
    if (now.status.controlApiVersion === undefined) return failure("ServerOutdated", "an older Server is running; stop it first");
    if (now.status.lan !== isLan) {
      return failure("RunningInOtherMode", `the Server is running with lan=${now.status.lan}; stop it first`);
    }
    return startedResult(controlPort, now.status, true, options);
  }
  const started = await spawnServer(argv, controlPort, isLan);
  return started.ok ? startedResult(controlPort, started.status, false, options) : started;
}

// Summary: status shall show the Server and each Loaded Board with its link.
// Spec: IMPS-440, IMPS-341
// @purity non-pure
async function status(flags, controlPort) {
  const now = await readStatus(controlPort);
  if (!now.running) return failure("NotRunning", "no Server answers on the control port");
  const isLinkShown = flags.has("--show-link");
  const list = await request(controlPort, "GET", "/v1/boards");
  const stored = list && list.status === 200 && list.body && Array.isArray(list.body.boards) ? list.body.boards : [];
  const boards = [];
  for (const { id, title, pageCount, watchers } of stored.filter((board) => board.loaded && isBoardId(board.id))) {
    const reply = await request(controlPort, "GET", `/v1/boards/${id}/link`);
    const link = reply && reply.status === 200 && reply.body ? { url: reply.body.url, lanUrls: reply.body.lanUrls } : {};
    boards.push(withLinks({ id, title, pageCount, watchers, ...link }, isLinkShown));
  }
  return { ...withLinks(now.status, isLinkShown), v: 1, ok: true, boards };
}

// Spec: FR-006
// @purity non-pure
async function stop(controlPort) {
  const reply = await request(controlPort, "POST", "/v1/stop");
  if (reply === null) return { v: 1, ok: true, wasRunning: false };
  if (await waitUntilStopped(controlPort, STOP_TIMEOUT_MS)) return { v: 1, ok: true, wasRunning: true };
  return failure("StopTimeout", "the Server did not stop");
}

// @purity non-pure
async function main() {
  const [command, ...argv] = process.argv.slice(2);
  const flags = readFlags(argv);
  const controlPort = Number(flags.get("--control-port") || DEFAULT_CONTROL_PORT);
  let result;
  if (command === "start") result = await start(argv, flags, controlPort);
  else if (command === "status") result = await status(flags, controlPort);
  else if (command === "stop") result = await stop(controlPort);
  else {
    process.stderr.write("usage: board.js start [--lan] [--board ID | --no-board] [--show-link] | status [--show-link] | stop   [--control-port N]\n");
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.ok) process.exit(0);
  process.exit(result.error === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
}

main().catch((error) => {
  // @purity non-pure
  const code = error && error.code === "MigrationFailed" ? "MigrationFailed" : "Internal";
  process.stdout.write(JSON.stringify(failure(code, String(error && error.message))) + "\n");
  process.exit(code === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
});

#!/usr/bin/env node
"use strict";

// Summary: board.js (Framework) starts and stops the Board Server, the same way in bash, PowerShell, and cmd, and prints one JSON line.
// Spec: IMPS-1, FR-002, IMPS-256, FR-242, FR-266, FR-267, IMPS-270, FR-767, IMPS-341, FR-1235
// Why: The commands are `start [--board ID | --skips-board]`, `start-lan-mode [--board ID | --skips-board]`, `status`, and `stop`.
// Why: Other flags of `start` go on to server.js (`--port`, `--data-root`, ...). `--control-port N` (default 47831) also finds a running Server.
// Why: A link shows `***` in place of the Token, because a link opens the Board; only `--shows-link` prints it whole.
// Why: The exit code is 0 if ok, 1 if not, 2 for a wrong call, and 7 when the migration failed.

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const { isBoardId } = require("./lib/board-id");
const { DEFAULT_PORTS, parseConfig, parsedSetting, readFlags } = require("./lib/config");
const { renameFormerCommand, renameFormerFlags } = require("./lib/former-names");
const { maskedLink } = require("./lib/lan");
const { migrateWithNoFormerServer } = require("./lib/former-server");
const { DEFAULT_BOARD_ID, DEFAULT_BOARD_TITLE, heldLogText, keepForeignLog } = require("./lib/migration");
const { takeServerLock } = require("./lib/server-lock");
const { VENDOR_MANIFEST_NAME, readVendorManifest } = require("./lib/page-library-fetcher");

const SKILL_DIR = path.resolve(__dirname, "..");
const SERVER = path.join(__dirname, "server.js");
// Spec: IMPS-754, IMPS-764
const VENDOR_MANIFEST_PATH = path.join(SKILL_DIR, VENDOR_MANIFEST_NAME);
const START_TIMEOUT_MS = 15000;
const STOP_TIMEOUT_MS = 10000;
const POLL_MS = 200;
const REQUEST_TIMEOUT_MS = 3000;
// Why: The load of a large Board blocks the Server for up to 2 s (NFR-020), and other Boards may load first.
const OPEN_TIMEOUT_MS = 15000;
const MIGRATION_EXIT_CODE = 7;
// Spec: IMPS-617
// Why: The exit codes of server.js (5.7 of the spec), for a Server that ended with no line in its log.
const SERVER_EXIT_ERRORS = Object.freeze({ 2: "InvalidConfig", 4: "PortInUse", 5: "DataRootInUse", 7: "MigrationFailed" });
// Why: The open of a Board names its session; board.js holds no Watcher, so one fixed key does.
const SESSION_KEY = "board-js";
// Spec: IMPS-602
// Why: The version of the result line; 0.7.x wrote 1, with other names.
const RESULT_VERSION = 2;

// Why: Deadlines are durations, so they read the monotonic clock (R3 time).
// @purity semi-pure-mutable
function monoNowMs() {
  return performance.now();
}

// @purity non-pure
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// @purity pure
function failure(errorCode, problemText, fields = {}) {
  return { formatVersion: RESULT_VERSION, isOk: false, errorCode, problemText, ...fields };
}

// Summary: request shall resolve to { status, body }, or to null when nothing listens on the port (ECONNREFUSED).
// If the request fails in another way, then request shall reject with an error that names the code and the path.
// Temporary: The summary has two sentences. Until: The spec names the faults of board.js.
// @purity non-pure
function request(port, method, urlPath, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const data = body === undefined ? "" : JSON.stringify(body);
    const headers = { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data) };
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers, agent: false, timeout: timeoutMs }, (res) => {
      // @purity non-pure
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", (error) => reject(requestFault(error, method, urlPath)));
      res.on("end", () => {
        // @purity non-pure
        try {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (error) {
          // Why: A body that is no JSON comes from another program on the port; readStatus tells it apart by the null body.
          if (!(error instanceof SyntaxError)) throw error;
          resolve({ status: res.statusCode, body: null });
        }
      });
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error(`no reply within ${timeoutMs} ms`), { code: "NoReply" })));
    req.on("error", (error) => (error.code === "ECONNREFUSED" ? resolve(null) : reject(requestFault(error, method, urlPath))));
    req.end(data);
  });
}

// @purity pure
function requestFault(error, method, urlPath) {
  return Object.assign(new Error(`${method} ${urlPath} failed: ${error.code || "Error"} ${error.message}`), { code: "NoReply" });
}

// @purity non-pure
async function readStatus(port) {
  const reply = await request(port, "GET", "/v1/status");
  if (reply === null) return { isRunning: false };
  if (!reply.body || reply.status !== 200) return { isRunning: false, isOtherProgram: true };
  return { isRunning: true, status: reply.body };
}

// Summary: waitUntilStopped shall be true as soon as no Server answers on the port, and false after `limitMs`.
// Spec: FR-006
// Why: A Server that ends while it reads the status request resets the connection; that is a step of the stop, so the wait goes on.
// @purity non-pure
async function waitUntilStopped(port, limitMs) {
  const deadlineMs = monoNowMs() + limitMs;
  while (monoNowMs() < deadlineMs) {
    await delay(POLL_MS);
    try {
      if (!(await readStatus(port)).isRunning) return true;
    } catch (error) {
      if (error.code !== "NoReply") throw error;
    }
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
    // Why: No log yet means no failure yet; any other error is a fault that the caller reports.
    if (error.code === "ENOENT") return null;
    throw error;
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

// Summary: boardChoice shall return { boardId }, with null for `--skips-board`, or { error } for a wrong choice.
// Spec: FR-201, FR-242, FR-767
// @purity pure
function boardChoice(flags) {
  if (flags.has("--skips-board")) {
    if (flags.has("--board")) return { error: failure("InvalidConfig", "give --board or --skips-board, not both") };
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
  if (reply && reply.body && reply.body.errorCode === "UnknownBoard") {
    const title = boardId === DEFAULT_BOARD_ID ? DEFAULT_BOARD_TITLE : boardId;
    const made = await request(port, "POST", "/v1/boards", { id: boardId, title }, OPEN_TIMEOUT_MS);
    if (made && made.body && made.status >= 400 && made.body.errorCode !== "BoardExists") return { error: made.body };
    reply = await request(port, "POST", openPath, { session: SESSION_KEY }, OPEN_TIMEOUT_MS);
  }
  if (reply === null || !reply.body) return { error: { errorCode: "NoReply", problemText: "the Server did not answer the open of the Board" } };
  if (reply.status >= 400) return { error: reply.body };
  return { board: reply.body };
}

// Spec: FR-002, FR-374, FR-859, IMPS-586, IMPS-631, IMPS-736
// @purity non-pure
async function startedResult(port, status, isAlreadyRunning, options) {
  const base = { formatVersion: RESULT_VERSION, isOk: true, isAlreadyRunning, isLanMode: status.isLanMode, logPath: status.logPath, dataRoot: status.dataRoot };
  if (options.boardId === null) return base;
  const opened = await openBoard(port, options.boardId);
  if (opened.error) return failure(opened.error.errorCode, opened.error.problemText, { isAlreadyRunning, isLanMode: status.isLanMode });
  const { board } = opened;
  const told = { ...(board.keptFolder ? { keptFolder: board.keptFolder } : {}), ...(board.notices ? { notices: board.notices } : {}) };
  return withLinks({ ...base, board: board.id, title: board.title, url: board.url, lanUrls: board.lanUrls, openPageCount: board.openPageCount, ...told }, options.isLinkShown);
}

// Summary: prepareDataRoot shall take the lock of the Server once, then migrate the Data Root, and return a failure or null.
// Spec: IMPS-256, IMPS-573, FR-1021, FR-1033, IMPS-570, IMPS-582, IMPS-616, IMPS-672, IMPS-673
// Why: The lock shows here already that another Server runs or that the folder takes no write; server.js has no other way to tell it.
// Why: A Server that just closed its ports may hold the lock for a moment; the lock waits for its end.
// Why: It goes back before the migration, so a second start waits for the end of a long migration and is not refused as a second Server.
// Why: The migration runs here too, before the Server, so a long copy does not meet the time limit of the start (ADR-023).
// Why: A `server.log` of the user gets its other name here too, because the output of the Server reaches nobody (FR-1090, IMPS-672).
// @purity non-pure
async function prepareDataRoot(dataRoot, controlPort, logPath) {
  try {
    takeServerLock(dataRoot).release();
    await migrateWithNoFormerServer(dataRoot, controlPort);
  } catch (error) {
    return failure(error.code || "Internal", String(error.message));
  }
  try {
    keepForeignLog(dataRoot, logPath);
    return null;
  } catch (error) {
    return failure("Internal", heldLogText(path.basename(logPath), error));
  }
}

// Spec: IMPS-1, IMPS-256, IMPS-2, FR-001, IMPS-617, IMPS-764
// Why: A missing or broken list of the libraries of the Page is a broken install of the plugin; it shows here with its cause,
// before the data folder changes, and not as an exit of the Server with no line in its log.
// @purity non-pure
async function spawnServer(argv, controlPort) {
  const parsed = parseConfig(argv, "", SKILL_DIR);
  if (!parsed.isValid) return failure(parsed.reason, parsed.message);
  try {
    readVendorManifest(VENDOR_MANIFEST_PATH);
  } catch (error) {
    return failure(error.code, error.message);
  }
  const { dataRoot, logPath } = parsed.config;
  const unready = await prepareDataRoot(dataRoot, controlPort, logPath);
  if (unready !== null) return { ...unready, logPath };
  const sinceMs = Date.now() - 1000;
  // Why: No shell, because the path of node may contain spaces. Detached, so the Server keeps running after this exits.
  const child = spawn(process.execPath, [SERVER, ...argv], {
    cwd: SKILL_DIR, detached: true, stdio: "ignore", windowsHide: true,
  });
  let exitCode = null;
  child.on("exit", (code) => {
    // @purity non-pure
    exitCode = code;
  });
  child.unref();
  const deadlineMs = monoNowMs() + START_TIMEOUT_MS;
  while (monoNowMs() < deadlineMs) {
    const endedWith = exitCode;
    await delay(POLL_MS);
    const failed = failureInLog(logPath, sinceMs);
    if (failed) return failure(failed.reason, failed.problemText, { logPath });
    const later = await readStatus(controlPort);
    if (later.isRunning) return { isOk: true, status: later.status };
    if (endedWith !== null) {
      if (SERVER_EXIT_ERRORS[endedWith] === "DataRootInUse") {
        return failure("DataRootInUse", "another Board Server took this data folder at the same time; stop it first, or try again", { logPath });
      }
      const text = `the Server ended at its start with exit code ${endedWith} and left no line in its log; check the rights and the free room of the data folder`;
      return failure(SERVER_EXIT_ERRORS[endedWith] || "Internal", text, { logPath });
    }
  }
  return failure("StartTimeout", "the Server did not start", { logPath });
}

// Summary: joinedOrRefused shall return `{isOk: true, status, isAlreadyRunning: true}` for a Server that runs already, or refuse one of an
// older version.
// Spec: FR-002, FR-375
// Why: The Board Server has no mode, so any running Server of this version is the wanted one (ADR-57).
// @purity pure
function joinedOrRefused(status) {
  if (status.controlApiVersion === undefined) return failure("ServerOutdated", "an older Server is running; stop it first");
  return { isOk: true, status, isAlreadyRunning: true };
}

// Summary: runningServer shall return `{isOk: true, status, isAlreadyRunning}` of a Server that runs on the control port, after it starts
// one when none runs, or a failure.
// Spec: IMPS-1, FR-002, FR-375, FR-1021, IMPS-664
// Why: The data folder can be in use because another start on the same ports was faster. Its Server is the wanted one, so the status decides.
// @purity non-pure
async function runningServer(argv, controlPort) {
  let now = await readStatus(controlPort);
  if (now.isRunning && now.status.state === "Stopping") {
    if (!(await waitUntilStopped(controlPort, STOP_TIMEOUT_MS))) return failure("StopTimeout", "the Server did not stop");
    now = { isRunning: false };
  }
  if (now.isOtherProgram) return failure("PortInUse", `another program uses port ${controlPort}`);
  if (now.isRunning) return joinedOrRefused(now.status);
  const started = await spawnServer(argv, controlPort);
  if (started.isOk) return { ...started, isAlreadyRunning: false };
  const later = started.errorCode === "DataRootInUse" ? await readStatus(controlPort) : { isRunning: false };
  return later.isRunning && later.status.state !== "Stopping" ? joinedOrRefused(later.status) : started;
}

// Spec: IMPS-1, FR-002, FR-375, FR-1021
// @purity non-pure
async function start(argv, flags, controlPort) {
  const choice = boardChoice(flags);
  if (choice.error) return choice.error;
  const running = await runningServer(argv, controlPort);
  if (!running.isOk) return running;
  return startedResult(controlPort, running.status, running.isAlreadyRunning, { boardId: choice.boardId, isLinkShown: flags.has("--shows-link") });
}

// Summary: startLanMode shall ask the Board Server for LAN mode, after a start of the Board Server when none runs, and print the result of
// `start` with `isLanMode` and the LAN Board URLs, or the error of the refusal.
// Spec: FR-1235, FR-1236, IMPS-736, FR-1227
// Why: A refusal leaves the Board Server running with LAN mode off (FR-1227), so the failure says that a Server runs.
// @purity non-pure
async function startLanMode(argv, flags, controlPort) {
  const choice = boardChoice(flags);
  if (choice.error) return choice.error;
  const running = await runningServer(argv, controlPort);
  if (!running.isOk) return running;
  const reply = await request(controlPort, "POST", "/v1/start-lan-mode", {}, OPEN_TIMEOUT_MS);
  if (reply === null || !reply.body) return failure("NoReply", "the Server did not answer the request for LAN mode", { isAlreadyRunning: running.isAlreadyRunning });
  if (reply.status >= 400) {
    return failure(reply.body.errorCode, reply.body.problemText, { isAlreadyRunning: running.isAlreadyRunning, isLanMode: running.status.isLanMode === true });
  }
  const later = await readStatus(controlPort);
  const status = later.isRunning ? later.status : { ...running.status, isLanMode: true };
  return startedResult(controlPort, status, running.isAlreadyRunning, { boardId: choice.boardId, isLinkShown: flags.has("--shows-link") });
}

// Summary: status shall show the Server and each Loaded Board with its link.
// Spec: IMPS-440, IMPS-341
// @purity non-pure
async function status(flags, controlPort) {
  const now = await readStatus(controlPort);
  if (!now.isRunning) return failure("NotRunning", "no Server answers on the control port");
  const isLinkShown = flags.has("--shows-link");
  const list = await request(controlPort, "GET", "/v1/boards");
  const stored = list && list.status === 200 && list.body && Array.isArray(list.body.boards) ? list.body.boards : [];
  const boards = [];
  for (const { id, title, openPageCount, watchers } of stored.filter((board) => board.isLoaded && isBoardId(board.id))) {
    const reply = await request(controlPort, "GET", `/v1/boards/${id}/url`);
    const link = reply && reply.status === 200 && reply.body ? { url: reply.body.url, lanUrls: reply.body.lanUrls } : {};
    boards.push(withLinks({ id, title, openPageCount, watchers, ...link }, isLinkShown));
  }
  return { ...withLinks(now.status, isLinkShown), formatVersion: RESULT_VERSION, isOk: true, boards };
}

// Spec: FR-006
// @purity non-pure
async function stop(controlPort) {
  const reply = await request(controlPort, "POST", "/v1/stop");
  if (reply === null) return { formatVersion: RESULT_VERSION, isOk: true, isRunningBeforeStop: false };
  if (await waitUntilStopped(controlPort, STOP_TIMEOUT_MS)) return { formatVersion: RESULT_VERSION, isOk: true, isRunningBeforeStop: true };
  return failure("StopTimeout", "the Server did not stop");
}

// @purity non-pure
async function main() {
  const [givenCommand, ...given] = process.argv.slice(2);
  const former = renameFormerCommand("board.js", givenCommand, given);
  const { command } = former;
  const { argv, renamedLines } = renameFormerFlags("board.js", former.argv);
  // Spec: IMPS-565
  for (const line of [...former.renamedLines, ...renamedLines]) process.stderr.write(`${line}\n`);
  const flags = readFlags(argv);
  // Spec: IMPS-14
  const port = parsedSetting("controlPort", flags.get("--control-port"));
  const controlPort = port.isValid ? port.value : DEFAULT_PORTS.controlPort;
  let result;
  if (!port.isValid && ["start", "start-lan-mode", "status", "stop"].includes(command)) result = failure("InvalidConfig", port.message);
  else if (command === "start") result = await start(argv, flags, controlPort);
  else if (command === "start-lan-mode") result = await startLanMode(argv, flags, controlPort);
  else if (command === "status") result = await status(flags, controlPort);
  else if (command === "stop") result = await stop(controlPort);
  else {
    process.stderr.write("usage: board.js start | start-lan-mode [--board ID | --skips-board] [--shows-link] | status [--shows-link] | stop   [--control-port N]\n");
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.isOk) process.exit(0);
  process.exit(result.errorCode === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
}

main().catch((error) => {
  // @purity non-pure
  const code = error && error.code === "MigrationFailed" ? "MigrationFailed" : "Internal";
  process.stdout.write(JSON.stringify(failure(code, String(error && error.message))) + "\n");
  process.exit(code === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
});

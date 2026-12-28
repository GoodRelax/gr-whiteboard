"use strict";

// Summary: Tests of client.js as a child process: watch streams, the commands that post, `sent`, and `wait` on a log file.
// Why: The real Control API and its injected clock issue the Alive Check. The other command tests use a fake Control API.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { aliveApi, until, ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS } = require("./alive-check-api.test");

const CLIENT = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts", "client.js");
// Why: Each test waits for its child processes at most this long, so a hung child fails the test instead of the run.
const TEST_LIMIT = Object.freeze({ timeout: 30000 });

// Summary: tempFolderOf shall make a new temp folder that the test removes at its end.
function tempFolderOf(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-client-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// Why: The fake Control API keeps every request and answers with `answer(request)`, { status, body }.
async function startFakeControlApi(t, answer) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const request = { asked: `${req.method} ${req.url}`, body: text === "" ? undefined : JSON.parse(text) };
      requests.push(request);
      const { status, body } = answer(request);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { requests, port: String(server.address().port) };
}

// Summary: runClient shall run client.js with `args` and `input` on standard input, and resolve to its exit code and printed JSON.
async function runClient(args, input = "") {
  const child = spawn(process.execPath, [CLIENT, ...args]);
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stdin.end(input);
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, out, json: JSON.parse(out) };
}

// Spec: IMPS-297, IMPS-305, FR-940
test("given a real stream, when its last line comes, then client.js watch prints the lines and exits with 0", TEST_LIMIT, async (t) => {
  let asked = null;
  const server = http.createServer((req, res) => {
    asked = req.url;
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.write("{\"formatVersion\":2,\"event\":\"WatchStarted\",\"board\":\"a\",\"watcherName\":\"me\"}\n{\"formatVersion\":2,\"event\":\"Boa");
    setImmediate(() => res.end("rdUnloaded\",\"board\":\"a\",\"reason\":\"request\"}\n"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const child = spawn(process.execPath, [CLIENT, "watch", "--board", "a", "--watcher-name", "me", "--session", "k1", "--control-port", String(server.address().port)]);
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 0);
  assert.equal(asked, "/v1/boards/a/watch?watcherName=me&session=k1");
  assert.deepEqual(out.trim().split("\n").map((line) => JSON.parse(line).event), ["WatchStarted", "BoardUnloaded"]);
});

// Spec: SCN-624, SCN-627, FR-1208, FR-1213, IMPS-724
test("given two watching sessions, when the server checks one session, then its client prints the original line and keeps watching", TEST_LIMIT, async (t) => {
  const context = await aliveApi(t);
  const other = await context.watch("wb-b", "B");
  const child = spawn(process.execPath, [
    CLIENT, "watch", "--board", "plan", "--watcher-name", "wb-a", "--session", "A", "--control-port", String(context.port),
  ]);
  t.after(() => child.kill());
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output += chunk; });
  let exitCode;
  child.on("close", (code) => { exitCode = code; });
  await until(() => output.split("\n").slice(0, -1).some((line) => JSON.parse(line).event === "WatchStarted"), "the client watch start");
  assert.equal((await context.post("A", "working")).status, 200);
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  const checkLine = context.logLines.find((line) => JSON.parse(line).event === "AliveCheckRequested");
  assert.ok(checkLine);
  await until(() => output.includes(checkLine), "the original check line on client stdout");
  context.clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal((await context.status()).json.signal, "unresponsive");
  assert.equal((await context.post("A", "waiting")).json.signal, "waiting");
  assert.equal((await context.closeBoard()).status, 200);
  await until(() => exitCode !== undefined && other.isEnded, "the end of both watches");
  assert.equal(exitCode, 0);
  assert.deepEqual(output.trimEnd().split("\n").map((line) => JSON.parse(line).event), [
    "WatchStarted", "AliveCheckRequested", "BoardUnloaded",
  ]);
  assert.deepEqual(other.events, ["WatchStarted", "BoardUnloaded"]);
});

// Summary: startBoardFake shall start a fake Control API for the Board "sales": `board` gives two Items, `undo` refuses, the rest replies opId 1.
async function startBoardFake(t) {
  const items = [{ id: "a", type: "text", text: "x" }, { id: "b", type: "line" }];
  return startFakeControlApi(t, ({ asked }) => {
    if (asked.endsWith("/board")) return { status: 200, body: { items, openPageCount: 2 } };
    return asked.endsWith("/undo") ? { status: 409, body: { errorCode: "UndoConflict" } } : { status: 200, body: { opId: 1 } };
  });
}

// Spec: FR-109, FR-122, FR-535, FR-934, FR-935, IMPS-158, IMPS-159
test("given each command that posts, when it runs, then it posts the text of --file or of standard input, prints the reply, and exits with 0", TEST_LIMIT, async (t) => {
  const fake = await startBoardFake(t);
  const file = path.join(tempFolderOf(t), "draw.json");
  fs.writeFileSync(file, "\uFEFF[{\"type\":\"text\"}]");
  const cases = [
    [["draw", "--file", file, "--at", "1,2"], "", "POST /v1/boards/sales/draw", { elements: [{ type: "text" }], at: { x: 1, y: 2 } }],
    [["edit"], "[{\"id\":\"a\"}]", "POST /v1/boards/sales/edit", { changes: [{ id: "a" }] }],
    [["mermaid"], "graph LR\n  A --> B\n", "POST /v1/boards/sales/mermaid", { source: "graph LR\n  A --> B" }],
    [["delete", "a", "b", "--deletion-permitted"], "", "POST /v1/boards/sales/delete-items", { ids: ["a", "b"], isDeletionPermitted: true }],
    [["shot", "a", "--scale", "0.5"], "", "POST /v1/boards/sales/screenshot", { focusId: "a", scale: 0.5 }],
  ];
  for (const [args, input, asked, body] of cases) {
    const { code, json } = await runClient([...args, "--board", "sales", "--control-port", fake.port], input);
    assert.deepEqual([code, json], [0, { opId: 1 }], args[0]);
    assert.deepEqual(fake.requests.pop(), { asked, body });
  }
});

// Spec: FR-934, FR-935
test("given a refusal of the Control API, when a command gets it, then the command prints the refusal and exits with 1", TEST_LIMIT, async (t) => {
  const fake = await startBoardFake(t);
  const undo = await runClient(["undo", "--overrides-conflict", "--board", "sales", "--control-port", fake.port]);
  assert.deepEqual([undo.code, undo.json], [1, { errorCode: "UndoConflict" }], "a refusal is printed too");
  assert.deepEqual(fake.requests.pop(), { asked: "POST /v1/boards/sales/undo", body: { overridesConflict: true } });
});

// Spec: FR-535, FR-109
test("given --fields, when board runs, then it prints only the named fields of each Item", TEST_LIMIT, async (t) => {
  const fake = await startBoardFake(t);
  const board = await runClient(["board", "--fields", "id,text", "--board", "sales", "--control-port", fake.port]);
  assert.deepEqual(board.json, { items: [{ id: "a", text: "x" }, { id: "b" }], openPageCount: 2 });
});

// Spec: IMPS-160, IMPS-161
test("given an input that is not JSON, when draw or edit runs, then it prints InvalidJson and exits with 1 without a request", TEST_LIMIT, async (t) => {
  const fake = await startFakeControlApi(t, () => ({ status: 200, body: {} }));
  for (const command of ["draw", "edit"]) {
    const { code, json } = await runClient([command, "--control-port", fake.port], "no json");
    assert.deepEqual([code, json.errorCode], [1, "InvalidJson"], command);
  }
  assert.deepEqual(fake.requests, []);
});

function sendRecordOf(atMs) {
  return { seq: atMs, atMs, sentContent: { event: "MessagesSent", messages: [{ id: "m", text: "t".repeat(900), x: 1 }], boardChanges: [{ id: "c", changeKind: "deleted", x: 3 }] } };
}

// Summary: startSendsFake shall start a fake Control API that keeps the Sends at 5 and 6 of the Board "sales".
async function startSendsFake(t) {
  return startFakeControlApi(t, ({ asked }) => {
    if (asked.endsWith("?since=0")) return { status: 200, body: { sends: [sendRecordOf(5), sendRecordOf(6)], expiredSendCount: 0 } };
    return asked.endsWith("?sentAtMs=5") ? { status: 200, body: sendRecordOf(5) } : { status: 404, body: { errorCode: "UnknownSend", problemText: "m" } };
  });
}

// Spec: FR-892, IMPS-461
test("given --sent-at-ms of a kept Send, when sent runs, then it prints the whole Send", TEST_LIMIT, async (t) => {
  const fake = await startSendsFake(t);
  const { json } = await runClient(["sent", "--board", "sales", "--control-port", fake.port, "--sent-at-ms", "5"]);
  assert.deepEqual(json, { formatVersion: 2, ...sendRecordOf(5).sentContent, atMs: 5 });
});

// Spec: FR-892, IMPS-461
test("given no --sent-at-ms, when sent runs, then it prints the last Send and exits with 0", TEST_LIMIT, async (t) => {
  const fake = await startSendsFake(t);
  const last = await runClient(["sent", "--board", "sales", "--control-port", fake.port]);
  assert.deepEqual([last.code, last.json.atMs], [0, 6]);
});

// Spec: FR-892, IMPS-461
test("given --sent-at-ms of no kept Send, when sent runs, then it prints UnknownSend and exits with 1", TEST_LIMIT, async (t) => {
  const fake = await startSendsFake(t);
  const none = await runClient(["sent", "--board", "sales", "--control-port", fake.port, "--sent-at-ms", "7"]);
  assert.deepEqual([none.code, none.json.errorCode], [1, "UnknownSend"]);
});

function logLineOf(event, agoMs) {
  return `${JSON.stringify({ formatVersion: 2, event, atMs: Date.now() - agoMs })}\n`;
}

// Spec: FR-061, FR-891
test("given a log with only an old ServerStarted, when wait runs out of time, then it prints StartTimeout and exits with 1", TEST_LIMIT, async (t) => {
  const log = path.join(tempFolderOf(t), "server.log");
  fs.writeFileSync(log, logLineOf("ServerStarted", 60000) + logLineOf("PageJoined", 0));
  const timeout = await runClient(["wait", "--log", log, "--timeout-ms", "1"]);
  assert.deepEqual([timeout.code, timeout.json.event], [1, "StartTimeout"]);
});

// Spec: FR-061, FR-890
test("given a log with a fresh ServerFailed before a fresh ServerStarted, when wait runs, then it prints the first of them and exits with 0", TEST_LIMIT, async (t) => {
  const log = path.join(tempFolderOf(t), "server.log");
  fs.writeFileSync(log, logLineOf("ServerStarted", 60000) + logLineOf("PageJoined", 0) + logLineOf("ServerFailed", 1000) + logLineOf("ServerStarted", 0));
  const found = await runClient(["wait", "--log", log, "--timeout-ms", "5000"]);
  assert.deepEqual([found.code, found.json.event], [0, "ServerFailed"]);
});

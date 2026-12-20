"use strict";

// Summary: Tests of client.js: every cell of WatchClientStateMachine, the printed lines, one real stream, and the other commands as child processes.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { WATCH_MACHINE, boardPath, createWatchClient, parseArgs } = require("../../skills/talk-on-board/scripts/client");

const CLIENT = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts", "client.js");
const LAST = JSON.stringify({ v: 1, event: "BoardUnloaded", board: "a", reason: "idle", idleMinutes: 60 });
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-client-"));
const LOST = "{\"v\":1,\"event\":\"WatchLost\",\"board\":\"a\"}";

test.after(() => fs.rmSync(FOLDER, { recursive: true, force: true }));

// Why: A clock that runs only when a test says so, and a stream that the test drives.
// @purity non-pure
function makeWatch() {
  const printed = [];
  const exits = [];
  const warnings = [];
  const streams = [];
  let now = 0;
  let timers = [];
  const clock = {
    // @purity non-pure
    setTimeout(run, ms) {
      const timer = { run, at: now + ms };
      timers.push(timer);
      return timer;
    },
    // @purity non-pure
    clearTimeout(timer) {
      timers = timers.filter((entry) => entry !== timer);
    },
  };
  const client = createWatchClient({
    board: "a",
    openStream: (board, handlers) => {
      streams.push({ board, ...handlers });
      return () => undefined;
    },
    print: (line) => printed.push(line), exit: (code) => exits.push(code), warn: (text) => warnings.push(text), clock,
  });
  return {
    client, printed, exits, warnings, streams,
    stream: () => streams[streams.length - 1],
    // @purity non-pure
    pass(ms) {
      const until = now + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((timer) => timer !== next);
        now = next.at;
        next.run();
      }
      now = until;
    },
  };
}

const TO_STATE = Object.freeze({
  Connecting: () => undefined,
  Streaming: (watch) => watch.stream().onOpen(),
  Retrying: (watch) => watch.stream().onEnd(),
});

// Spec: FR-219, IMPS-305, IMPS-306, IMPS-307, IMPS-308
test("every cell of WatchClientStateMachine: the next state, the printed line, the exit code, and the errors", () => {
  const refusal = { status: 409, text: "{\"error\":\"BoardStopped\",\"message\":\"m\"}" };
  const refused = "{\"v\":1,\"error\":\"BoardStopped\",\"message\":\"m\"}";
  const cells = [
    ["StreamOpened", "Connecting", "Streaming", [], [], 0], ["StreamOpened", "Streaming", "Streaming", [], [], 1], ["StreamOpened", "Retrying", "Streaming", [], [], 0],
    ["LastLineReceived", "Connecting", "Connecting", [], [], 1], ["LastLineReceived", "Streaming", "Ended", [LAST], [0], 0], ["LastLineReceived", "Retrying", "Retrying", [], [], 1],
    ["StreamBroken", "Connecting", "Retrying", [], [], 0], ["StreamBroken", "Streaming", "Retrying", [], [], 0], ["StreamBroken", "Retrying", "Retrying", [], [], 0],
    ["ConnectRefused", "Connecting", "Ended", [refused], [1], 0], ["ConnectRefused", "Streaming", "Streaming", [], [], 1], ["ConnectRefused", "Retrying", "Ended", [LOST], [1], 0],
    ["RetryTimerExpired", "Connecting", "Connecting", [], [], 0], ["RetryTimerExpired", "Streaming", "Streaming", [], [], 0], ["RetryTimerExpired", "Retrying", "Ended", [LOST], [1], 0],
  ];
  assert.equal(cells.length, Object.values(WATCH_MACHINE).reduce((sum, row) => sum + Object.keys(row).length, 0), "the table of the test has every cell");
  for (const [event, from, next, printed, exits, warnings] of cells) {
    const watch = makeWatch();
    watch.client.start();
    TO_STATE[from](watch);
    assert.equal(watch.client.state(), from);
    watch.client.dispatch(event, event === "ConnectRefused" ? refusal : LAST);
    assert.deepEqual([watch.client.state(), watch.printed, watch.exits, watch.warnings.length], [next, printed, exits, warnings], `${event} in ${from}`);
  }
});

// Spec: IMPS-306, IMPS-307, IMPS-308
test("a broken stream is tried again each second for 10 s; an open stream ends the count", () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onEnd();
  watch.pass(1000);
  assert.equal(watch.streams.length, 2);
  watch.stream().onRefused({ status: 503, text: "{}" });
  watch.pass(1000);
  assert.equal(watch.streams.length, 3, "a 503 is a broken stream, not a refusal");
  watch.stream().onOpen();
  watch.pass(20000);
  assert.deepEqual([watch.client.state(), watch.exits], ["Streaming", []], "the retry timer stopped");
  watch.stream().onEnd();
  for (let second = 0; second < 9; second += 1) {
    watch.pass(1000);
    watch.stream().onEnd();
  }
  assert.deepEqual(watch.exits, []);
  watch.pass(1000);
  assert.deepEqual([watch.printed, watch.exits], [[LOST], [1]]);
  const tries = watch.streams.length;
  watch.pass(60000);
  assert.equal(watch.streams.length, tries, "nothing runs after the end");
});

// Spec: FR-145, FR-715, FR-716, FR-737
test("the watch prints WatchStarted as it comes and once, a short line for a Send, and no Event outside the Monitor list", () => {
  const watch = makeWatch();
  watch.client.start();
  const { onOpen, onLine } = watch.stream();
  onOpen();
  const started = "{\"v\":1,\"event\":\"WatchStarted\",\"board\":\"a\",\"as\":\"x-2\",\"atMs\":1}";
  onLine(started);
  onLine(JSON.stringify({ v: 1, event: "OperationApplied", board: "a", opId: 1 }));
  onLine("no json");
  onLine(JSON.stringify({ v: 1, event: "MessagesSent", board: "a", atMs: 5, messages: [{ id: "m", text: "secret", to: ["x", "y"] }, { id: "n", text: "t", to: ["y"] }], changes: [{}] }));
  onLine(JSON.stringify({ v: 1, event: "BoardRenamed", board: "b", oldBoard: "a", atMs: 6 }));
  onLine(JSON.stringify({ v: 1, event: "MessagesSent", atMs: 7, messages: [], changes: [] }));
  watch.stream().onEnd();
  watch.pass(1000);
  assert.equal(watch.stream().board, "b", "a retry after a rename asks for the new ID");
  watch.stream().onOpen();
  watch.stream().onLine(started);
  assert.deepEqual(watch.printed, [
    started,
    "{\"v\":1,\"event\":\"MessagesSent\",\"atMs\":5,\"messageCount\":2,\"changeCount\":1,\"to\":[\"x\",\"y\"],\"read\":\"read_messages atMs=5 board=a\"}",
    "{\"v\":1,\"event\":\"BoardRenamed\",\"board\":\"b\",\"oldBoard\":\"a\",\"atMs\":6}",
    "{\"v\":1,\"event\":\"MessagesSent\",\"atMs\":7,\"messageCount\":0,\"changeCount\":0,\"read\":\"read_messages atMs=7 board=b\"}",
  ]);
});

// Spec: IMPS-297
test("the flags give the Board, the name, and the session; the ID never leaves its place in the path", () => {
  const args = parseArgs(["watch", "--board", "sales", "--as", "x", "--session", "k", "--port", "5"]);
  assert.deepEqual([args.command, args.board, args.as, args.session, args.port], ["watch", "sales", "x", "k", 5]);
  assert.equal(parseArgs(["say"]).board, "default");
  assert.equal(boardPath({ board: "../x?y" }, "/say"), "/v1/boards/..%2Fx%3Fy/say");
});

// Spec: IMPS-297, IMPS-305, FR-940
test("client.js watch holds one real stream and exits with 0 after the last line", async () => {
  let asked = null;
  const server = http.createServer((req, res) => {
    asked = req.url;
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.write("{\"v\":1,\"event\":\"WatchStarted\",\"board\":\"a\",\"as\":\"me\"}\n{\"v\":1,\"event\":\"Boa");
    setImmediate(() => res.end("rdUnloaded\",\"board\":\"a\",\"reason\":\"request\"}\n"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const child = spawn(process.execPath, [CLIENT, "watch", "--board", "a", "--as", "me", "--session", "k1", "--port", String(server.address().port)]);
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 0);
    assert.equal(asked, "/v1/boards/a/watch?as=me&session=k1");
    assert.deepEqual(out.trim().split("\n").map((line) => JSON.parse(line).event), ["WatchStarted", "BoardUnloaded"]);
  } finally {
    server.close();
  }
});

// Why: The fake Control API keeps every request and answers with `answer(request)`, { status, body }.
// @purity non-pure
async function startFake(t, answer) {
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

// @purity non-pure
async function runClient(args, input = "") {
  const child = spawn(process.execPath, [CLIENT, ...args]);
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stdin.end(input);
  const code = await new Promise((resolve) => child.on("close", resolve));
  return { code, out, json: JSON.parse(out) };
}

// Spec: FR-109, FR-122, FR-535, FR-934, FR-935, IMPS-158, IMPS-159
test("each command posts the text of --file or of standard input, prints the reply, and exits with 0 for HTTP 2xx only", async (t) => {
  const items = [{ id: "a", type: "text", text: "x" }, { id: "b", type: "line" }];
  const fake = await startFake(t, ({ asked }) => {
    if (asked.endsWith("/board")) return { status: 200, body: { items, pageCount: 2 } };
    return asked.endsWith("/undo") ? { status: 409, body: { error: "UndoConflict" } } : { status: 200, body: { opId: 1 } };
  });
  const run = (args, input) => runClient([...args, "--board", "sales", "--port", fake.port], input);
  const file = path.join(FOLDER, "draw.json");
  fs.writeFileSync(file, "\uFEFF[{\"type\":\"text\"}]");
  const cases = [
    [["draw", "--file", file, "--at", "1,2"], "", "POST /v1/boards/sales/draw", { elements: [{ type: "text" }], at: { x: 1, y: 2 } }],
    [["edit"], "[{\"id\":\"a\"}]", "POST /v1/boards/sales/edit", { changes: [{ id: "a" }] }],
    [["mermaid"], "graph LR\n  A --> B\n", "POST /v1/boards/sales/mermaid", { source: "graph LR\n  A --> B" }],
    [["delete", "a", "b", "--confirm"], "", "POST /v1/boards/sales/delete", { ids: ["a", "b"], confirm: true }],
    [["shot", "a", "--scale", "0.5"], "", "POST /v1/boards/sales/shot", { focusId: "a", scale: 0.5 }],
  ];
  for (const [args, input, asked, body] of cases) {
    const { code, json } = await run(args, input);
    assert.deepEqual([code, json], [0, { opId: 1 }], args[0]);
    assert.deepEqual(fake.requests.pop(), { asked, body });
  }
  const undo = await run(["undo", "--force"]);
  assert.deepEqual([undo.code, undo.json], [1, { error: "UndoConflict" }], "a refusal is printed too");
  assert.deepEqual(fake.requests.pop(), { asked: "POST /v1/boards/sales/undo", body: { force: true } });
  assert.deepEqual((await run(["board", "--fields", "id,text"])).json, { items: [{ id: "a", text: "x" }, { id: "b" }], pageCount: 2 });
});

// Spec: IMPS-160, IMPS-161
test("an input that is not JSON prints InvalidJson and exits with 1 without a request", async (t) => {
  const fake = await startFake(t, () => ({ status: 200, body: {} }));
  for (const command of ["draw", "edit"]) {
    const { code, json } = await runClient([command, "--port", fake.port], "no json");
    assert.deepEqual([code, json.error], [1, "InvalidJson"], command);
  }
  assert.deepEqual(fake.requests, []);
});

// Spec: FR-892, IMPS-461
test("sent prints the whole Send of --at-ms, the last one without it, and NoSent with exit code 1 when there is none", async (t) => {
  const record = (atMs) => ({ seq: atMs, atMs, sent: { event: "MessagesSent", messages: [{ id: "m", text: "t".repeat(900), x: 1 }], changes: [{ id: "c", kind: "deleted", x: 3 }] } });
  const fake = await startFake(t, ({ asked }) => {
    if (asked.endsWith("?since=0")) return { status: 200, body: { sends: [record(5), record(6)], lost: 0 } };
    return asked.endsWith("?atMs=5") ? { status: 200, body: record(5) } : { status: 404, body: { error: "NoSent", message: "m" } };
  });
  const sent = (...args) => runClient(["sent", "--board", "sales", "--port", fake.port, ...args]);
  assert.deepEqual((await sent("--at-ms", "5")).json, { v: 1, ...record(5).sent, atMs: 5 });
  const last = await sent();
  assert.deepEqual([last.code, last.json.atMs], [0, 6]);
  const none = await sent("--at-ms", "7");
  assert.deepEqual([none.code, none.json.error], [1, "NoSent"]);
});

// Spec: FR-061, FR-890, FR-891
test("wait prints the first fresh ServerReady or ServerFailed of the log, else WaitTimeout with exit code 1", async () => {
  const log = path.join(FOLDER, "server.log");
  const line = (event, agoMs) => `${JSON.stringify({ v: 1, event, atMs: Date.now() - agoMs })}\n`;
  fs.writeFileSync(log, line("ServerReady", 60000) + line("PageJoined", 0));
  const timeout = await runClient(["wait", "--log", log, "--timeout-ms", "1"]);
  assert.deepEqual([timeout.code, timeout.json.event], [1, "WaitTimeout"]);
  fs.appendFileSync(log, line("ServerFailed", 1000) + line("ServerReady", 0));
  const found = await runClient(["wait", "--log", log, "--timeout-ms", "5000"]);
  assert.deepEqual([found.code, found.json.event], [0, "ServerFailed"]);
});

// Spec: FR-078
test("the watch line of a Send has the field board", { todo: "shortSent names the Board only inside read; FR-078 and 5.6 ask for the field board" }, () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onLine(JSON.stringify({ v: 1, event: "MessagesSent", board: "a", atMs: 5, messages: [], changes: [] }));
  assert.equal(JSON.parse(watch.printed[0]).board, "a");
});

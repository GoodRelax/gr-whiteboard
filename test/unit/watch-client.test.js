"use strict";

// Summary: Tests of the watch of client.js: every cell of WatchClientStateMachine, the printed lines, and one real stream.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { WATCH_MACHINE, boardPath, createWatchClient, parseArgs } = require("../../skills/talk-on-board/scripts/client");

const CLIENT = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts", "client.js");
const LAST = JSON.stringify({ v: 1, event: "BoardUnloaded", board: "a", reason: "idle", idleMinutes: 60 });
const LOST = "{\"v\":1,\"event\":\"WatchLost\",\"board\":\"a\"}";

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

// Spec: FR-219, FR-721, FR-722, FR-723, FR-724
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

// Spec: FR-722, FR-723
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

// Spec: FR-715, FR-716, FR-145, FR-737, FR-078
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

// Spec: FR-217
test("the flags give the Board, the name, and the session; the ID never leaves its place in the path", () => {
  const args = parseArgs(["watch", "--board", "sales", "--as", "x", "--session", "k", "--port", "5"]);
  assert.deepEqual([args.command, args.board, args.as, args.session, args.port], ["watch", "sales", "x", "k", 5]);
  assert.equal(parseArgs(["say"]).board, "default");
  assert.equal(boardPath({ board: "../x?y" }, "/say"), "/v1/boards/..%2Fx%3Fy/say");
});

// Spec: FR-217, FR-721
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

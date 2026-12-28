"use strict";

// Summary: Tests of the alive check (4.4.13) through the Control API over HTTP: the watch stream of the checked session gets
// `AliveCheckRequested`, `server.log` gets the line, and the status of the Board turns `unresponsive`.
// Why: `aliveCheckAfterMs` and `aliveReplyTimeoutMs` are fixed values with no flag (5.1), so a child server.js would need four
// minutes; this file runs the real Board Host and the real Control API in the test process, on a clock that the test moves.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS } = require(path.join(LIB, "board-signal"));
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { createBoardApi } = require(path.join(LIB, "board-api"));
const { createPageLibraryFetcher } = require(path.join(LIB, "page-library-fetcher"));
const { createHostBoards } = require(path.join(LIB, "host-boards"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createControlApi } = require(path.join(LIB, "control-api"));
const { createEventSink } = require(path.join(LIB, "event-sink"));

const START_MS = Date.UTC(2026, 11, 24);
const HOST = "127.0.0.1";
// Why: The close of the Control API waits this long for open connections (control-api.js) on the clock of the test.
const API_CLOSE_LIMIT_MS = 2000;
const EVENT_LIMIT_MS = 5000;

// Summary: fakeClock shall return a clock whose `advance(ms)` runs each timer that is due, in the order of its time.
// @purity non-pure
function fakeClock(startMs) {
  let nowMs = startMs;
  let nextId = 1;
  const timers = new Map();
  // @purity non-pure
  const add = (callback, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { callback, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
    now: () => nowMs,
    monoNowMs: () => nowMs,
    setTimeout: (callback, ms) => add(callback, ms, null),
    setInterval: (callback, ms) => add(callback, ms, ms),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
    // @purity non-pure
    advance(ms) {
      const untilMs = nowMs + ms;
      for (;;) {
        const [due] = [...timers].filter(([, timer]) => timer.atMs <= untilMs).sort((a, b) => a[1].atMs - b[1].atMs || a[0] - b[0]);
        if (!due) break;
        const [id, timer] = due;
        nowMs = timer.atMs;
        if (timer.everyMs === null) timers.delete(id);
        else timer.atMs += timer.everyMs;
        timer.callback();
      }
      nowMs = untilMs;
    },
  };
}

// Summary: until shall resolve with the first truthy value of `check`, polled on each turn of the event loop, or throw.
// @purity non-pure
async function until(check, what) {
  const deadlineMs = Date.now() + EVENT_LIMIT_MS;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadlineMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// Summary: call shall send one request to the Control API and resolve to `{status, json}`.
// @purity non-pure
function call(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const request = http.request({
      host: HOST, port, method, path: urlPath, agent: false, headers: { "content-length": Buffer.byteLength(data) },
    }, (response) => {
      const parts = [];
      response.on("data", (part) => parts.push(part));
      response.on("end", () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(parts).toString("utf8")) }));
    });
    request.on("error", reject);
    request.end(data);
  });
}

// Summary: openWatch shall open a watch stream of `session` and return the Event names it gets so far, and its end.
// @purity non-pure
function openWatch(port, boardId, watcherName, session) {
  const stream = { events: [], isEnded: false };
  const query = new URLSearchParams({ watcherName, session });
  const request = http.get({ host: HOST, port, path: `/v1/boards/${boardId}/watch?${query}`, agent: false }, (response) => {
    let rest = "";
    response.setEncoding("utf8");
    response.on("data", (part) => {
      // @purity non-pure
      rest += part;
      const lines = rest.split("\n");
      rest = lines.pop();
      for (const line of lines.filter(Boolean)) stream.events.push(JSON.parse(line).event);
    });
    response.on("close", () => { stream.isEnded = true; });
  });
  request.on("error", () => { stream.isEnded = true; });
  stream.close = () => request.destroy();
  return stream;
}

// Summary: aliveApi shall start the real Board Host with the Loaded Board "plan" and listen on free ports.
// Why: The Host and APIs share the test clock, so both the watch client and the browser can observe a real reply deadline.
// @purity non-pure
async function aliveApi(t, { pageLibrariesFolder } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbi-alive-"));
  const { config } = parseConfig(["--data-root", folder, "--screenshot-dir", path.join(folder, "shots")], os.tmpdir(), folder);
  const clock = fakeClock(START_MS);
  const logLines = [];
  const events = createEventSink({ write: (line) => logLines.push(line), nowMs: clock.now, secrets: [] });
  const catalog = createBoardCatalog(folder, clock.now);
  const host = createHostBoards({
    catalog, config, events, clock, ports: BOARD_SERVER_PORTS, onEmpty: () => {},
    networkOf: () => ({ addresses: [], interfaces: [], caPort: null, routeAddress: null }),
  });
  host.start();
  host.create({ id: "plan", title: "Plan" });
  await host.open("plan", {});
  const api = createControlApi({
    host, config, clock, redact: (text) => text, debugLog: { write: () => true }, onStop: () => {}, pageLibraryFetcher: { whenReady: async () => {} },
  });
  const watches = [];
  let pageApi;
  t.after(async () => {
    for (const watch of watches) watch.close();
    api.endStreams();
    host.stopAll("request");
    const closing = Promise.all([api.close(), pageApi?.close()]);
    clock.advance(API_CLOSE_LIMIT_MS);
    await closing;
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const port = await api.listen(0);
  let pageServer;
  if (pageLibrariesFolder) {
    const skillDir = path.join(LIB, "..", "..");
    const pageLibraryFetcher = createPageLibraryFetcher({
      manifestPath: path.join(skillDir, "vendor-manifest.json"),
      vendorRoot: path.dirname(pageLibrariesFolder),
      clock,
    });
    assert.equal(pageLibraryFetcher.state(), "Ready");
    pageApi = createBoardApi({
      host, config, clock, pageDir: path.join(skillDir, "page"), pageLibraryFetcher,
      redact: (text) => text, debugLog: { write: () => true },
    });
    pageServer = { port: await pageApi.listen(0), tokenOf: (boardId) => catalog.get(boardId).token };
  }
  return {
    host, port, clock, logLines, pageServer,
    get log() { return logLines.map((line) => JSON.parse(line)); },
    // @purity non-pure
    async watch(watcherName, session) {
      const watch = openWatch(port, "plan", watcherName, session);
      watches.push(watch);
      await until(() => watch.events.includes("WatchStarted"), `WatchStarted of ${watcherName}`);
      return watch;
    },
    post: (session, activity) => call(port, "POST", "/v1/boards/plan/activity", { session, activity }),
    status: () => call(port, "GET", "/v1/boards/plan/status"),
    closeBoard: () => call(port, "POST", "/v1/boards/plan/close"),
  };
}

module.exports = { aliveApi, until, ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS };
if (require.main !== module) return;

// Summary: recordPageSignals shall collect the Signal updates sent to one Page.
// @purity non-pure
function recordPageSignals(host) {
  const signals = [];
  host.sessionFor("plan").addPage("page-0001", (type, { signal }) => {
    if (type === "signalChanged") signals.push(signal);
  }, true, () => {});
  return signals;
}

// Spec: SCN-624, FR-1208, IMPS-724
test("SCN-624: The alive check after a time with no call (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  const watchA = await context.watch("wb-a", "A");
  const watchB = await context.watch("wb-b", "B");
  assert.equal((await context.post("A", "working")).status, 200);
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  await until(() => watchA.events.includes("AliveCheckRequested"), "AliveCheckRequested on the watch of A");
  // Why: The close of the Board ends both streams with BoardUnloaded, so the stream of B has every line that came before it.
  assert.equal((await context.closeBoard()).status, 200);
  await until(() => watchA.isEnded && watchB.isEnded, "the end of both watch streams");
  assert.deepEqual(watchA.events.filter((name) => name === "AliveCheckRequested"), ["AliveCheckRequested"], "one line on the watch of A");
  assert.deepEqual(watchB.events.filter((name) => name === "AliveCheckRequested"), [], "no line on the watch of B");
  assert.deepEqual(context.log.filter((event) => event.event === "AliveCheckRequested").map((event) => event.board), ["plan"], "one line in server.log");
});

// Spec: SCN-626, FR-1210, FR-1212
test("SCN-626: No answer to the alive check (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-a", "A");
  assert.equal((await context.post("A", "working")).status, 200);
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  context.clock.advance(ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.equal((await context.status()).json.signal, "working", "1 ms before aliveReplyTimeoutMs the session still works");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "unresponsive");
});

// Spec: SCN-627, FR-1213
test("SCN-627: A late answer ends the error mark (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-a", "A");
  await context.post("A", "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal((await context.status()).json.signal, "unresponsive");
  assert.equal((await context.post("A", "waiting")).status, 200);
  assert.equal((await context.status()).json.signal, "waiting");
});

// Spec: SCN-628, FR-1209
test("SCN-628: A watch which opens during the alive check (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-b", "B");
  await context.post("A", "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  const late = await context.watch("wb-a", "A");
  await until(() => late.events.includes("AliveCheckRequested"), "AliveCheckRequested on the new watch of A");
  assert.equal(late.events[0], "WatchStarted");
  assert.equal(late.events.indexOf("AliveCheckRequested") > 0, true, "the check comes after WatchStarted");
  context.clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal((await context.status()).json.signal, "unresponsive", "the new stream counts at the original deadline");
});

// Spec: SCN-629, FR-1277, FR-1278
test("SCN-629: Other sessions alone are watching at the reply deadline", async (t) => {
  const context = await aliveApi(t);
  const watch = await context.watch("wb-b", "B");
  const signals = recordPageSignals(context.host);
  assert.equal((await context.post("A", "working")).json.signal, "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.equal((await context.post("B", "reading")).json.signal, "working");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "reading");
  assert.deepEqual(signals, ["working", "reading"]);
  context.clock.advance(ALIVE_CHECK_AFTER_MS - 1);
  await until(() => watch.events.includes("AliveCheckRequested"), "the check at B's own deadline");
});

// Spec: SCN-676, FR-1209, FR-1210, FR-1213, FR-1278
test("SCN-676: No open streams remain at the reply deadline", async (t) => {
  const context = await aliveApi(t);
  const watch = await context.watch("wb-a", "A");
  const signals = recordPageSignals(context.host);
  assert.equal((await context.post("A", "working")).json.signal, "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  await until(() => watch.events.includes("AliveCheckRequested"), "the check on the watch of A");
  watch.close();
  await until(async () => (await context.status()).json.watchers.count === 0, "the server closing A's watch");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "unresponsive");
  await context.watch("wb-b", "B");
  assert.equal((await context.status()).json.signal, "unresponsive", "B opens after the decision");
  const reopened = await context.watch("wb-a", "A");
  await until(() => reopened.events.includes("AliveCheckRequested"), "the check on A's new stream");
  assert.equal((await context.post("A", "waiting")).json.signal, "waiting");
  assert.deepEqual(signals, ["working", "unresponsive", "waiting"]);
});

// Spec: FR-1125, FR-236, IMPS-657, IMPS-690
test("a returning Watcher gets the Sends that remain unread for its session", async (t) => {
  const context = await aliveApi(t);
  const board = context.host.sessionFor("plan");
  const pageId = "page-0001";
  board.addPage(pageId, () => {}, true, () => {});

  const sendMessage = (seq) => {
    board.receiveElements(pageId, [{
      id: `message-${seq}`, type: "text", text: `message ${seq}`, version: 1, versionNonce: 1,
      x: 0, y: seq * 100, width: 100, height: 25, fontSize: 20, fontFamily: 5, updated: START_MS,
    }], null);
    assert.equal(board.send(pageId).sentCount, 1);
  };
  const closeWatch = async (watch) => {
    watch.close();
    await until(async () => (await context.status()).json.watchers.count === 1, "the server closing A's watch");
  };
  const readSends = async (session, seqs) => {
    const read = await call(context.port, "GET", "/v1/boards/plan/sends?since=0");
    assert.equal(read.status, 200);
    assert.deepEqual(read.json.sends.map((send) => send.seq), seqs);
    const shown = await call(context.port, "POST", "/v1/boards/plan/sends/shown", { session, seqs });
    assert.equal(shown.status, 200);
  };

  const first = await context.watch("wb-a", "A");
  await context.watch("wb-b", "B");
  await closeWatch(first);
  sendMessage(1);
  await readSends("B", [1]);

  const returned = await context.watch("wb-a", "A");
  await until(() => returned.events.includes("MessagesSent"), "the Send on A's watch");
  await closeWatch(returned);
  sendMessage(2);
  await readSends("A", [1, 2]);

  const afterRead = await context.watch("wb-a", "A");
  assert.equal((await context.closeBoard()).status, 200);
  await until(() => afterRead.isEnded, "the end of A's watch");
  assert.deepEqual(afterRead.events.filter((event) => event === "MessagesSent"), []);
});

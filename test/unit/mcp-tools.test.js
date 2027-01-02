"use strict";

// Summary: Tests of the tools through the one wrapper, over HTTP against a fake Control API with a fake clock.
// Why: The tests of mcp.js as a child process are in test/integration/mcp-process.test.js (T-30).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { setImmediate: drainMicrotasks } = require("node:timers/promises");
const SCRIPTS = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts");
const { LISTED_TOOLS, TOOLS, createToolCaller, lanSetup, serverStarter } = require(path.join(SCRIPTS, "mcp"));
const { createControl } = require(path.join(SCRIPTS, "lib", "control-client"));
const { createServerGate } = require(path.join(SCRIPTS, "lib", "ensure-server"));
const { createSessionState } = require(path.join(SCRIPTS, "lib", "session-state"));
const { ToolError } = require(path.join(SCRIPTS, "lib", "tool-error"));
const { HELP_COLOR, buildFrameworkFrame, frameworkEntryOf } = require(path.join(SCRIPTS, "lib", "frame-builder"));
const { FRAMEWORKS_FILE } = require(path.join(SCRIPTS, "tools", "framework-tools"));
const BOARD_SERVER_LIB = path.join(SCRIPTS, "..", "..", "debug-board-server", "scripts", "lib");
const { ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS } = require(path.join(BOARD_SERVER_LIB, "board-signal"));
const { createBoardCatalog } = require(path.join(BOARD_SERVER_LIB, "board-folder"));
const { BOARD_SERVER_PORTS } = require(path.join(BOARD_SERVER_LIB, "board-server-ports"));
const { parseConfig } = require(path.join(BOARD_SERVER_LIB, "config"));
const { createEventSink } = require(path.join(BOARD_SERVER_LIB, "event-sink"));
const { createHostBoards } = require(path.join(BOARD_SERVER_LIB, "host-boards"));

const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-tools-"));
const TOKEN = "TESTtoken0123456789";
const NOT_EQUAL = String.fromCharCode(0x2260);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const DRAWN = Object.freeze({ opId: 7, jobId: "j1", figure: "fig-7", ids: ["a", "b"], elementCount: 2, x: 1, y: 2, width: 3, height: 4, isImage: false });
const SVG_ROOT = "<svg xmlns=\"http://www.w3.org/2000/svg\">";
// Why: A wait of a test ends at this limit of real time only when the code under test is broken; no assertion depends on it.
const WAIT_LIMIT_MS = 10000;

test.after(() => fs.rmSync(FOLDER, { recursive: true, force: true }));

// Summary: withinLimit shall settle as `promise` does, or reject when WAIT_LIMIT_MS of real time pass first.
// @purity non-pure
function withinLimit(promise, label) {
  let limitTimer;
  const limit = new Promise((resolve, reject) => {
    limitTimer = setTimeout(() => reject(new Error(`no ${label} within ${WAIT_LIMIT_MS} ms`)), WAIT_LIMIT_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(limitTimer));
}

function isActivityRequest(request) {
  return request.path.endsWith("/activity");
}

function fakeToolClock(initialTimeMs) {
  let nowMs = initialTimeMs;
  const timers = [];
  const clock = {
    now: () => nowMs, monoNowMs: () => nowMs, delay: async (ms) => { nowMs += ms; },
    setTimeout: (run, ms) => { const timer = { run, atMs: nowMs + ms, isCleared: false }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { timer.isCleared = true; },
  };
  const advance = (ms) => {
    nowMs += ms;
    for (const timer of timers.filter((each) => !each.isCleared && each.atMs <= nowMs).sort((first, second) => first.atMs - second.atMs)) {
      if (timer.isCleared) continue;
      timer.isCleared = true;
      timer.run();
    }
  };
  const pendingTimeouts = () => timers.filter((timer) => !timer.isCleared).map((timer) => timer.atMs);
  return { clock, advance, pendingTimeouts };
}

// Summary: startFake shall start a fake Control API with `routes` and a tool caller with a fake clock, and return both with what the fake saw.
// Why: `routes` maps "METHOD /path" (without the query) to a body, or to a function of the request that gives
// { status, body } or a body. Every reply of a Board gets `board` and `sendCount`, as the wrapper of the API adds them.
// @purity non-pure
async function startFake(t, routes, options = {}) {
  const requests = [];
  const debugs = [];
  // Why: A post with no wait for its reply (NFR-39) reaches the fake later; a test waits for the request, not for time.
  const waiters = [];
  const requestArrived = (predicate) => withinLimit(new Promise((resolve) => {
    if (requests.some(predicate)) resolve();
    else waiters.push({ predicate, resolve });
  }), "matching request");
  const debugWaiters = [];
  const debugArrived = (count) => withinLimit(new Promise((resolve) => {
    if (debugs.length >= count) resolve();
    else debugWaiters.push({ count, resolve });
  }), `${count} debug log posts`);
  const state = { sendCount: 0, status: { controlApiVersion: 2, state: "Serving", isLanMode: false, loadedCount: 1, version: options.version || "9.9.9" } };
  const server = http.createServer((incoming, response) => {
    const chunks = [];
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const [urlPath, query] = incoming.url.split("?");
      const request = { method: incoming.method, path: urlPath, query: query || "", body: text === "" ? undefined : JSON.parse(text) };
      const key = `${incoming.method} ${urlPath}`;
      if (key === "POST /v1/debug-log") {
        debugs.push(request.body);
        for (const waiter of debugWaiters.filter((each) => debugs.length >= each.count)) debugWaiters.splice(debugWaiters.indexOf(waiter), 1) && waiter.resolve();
      } else if (key !== "GET /v1/status") {
        requests.push(request);
        for (const waiter of waiters.filter((each) => each.predicate(request))) waiters.splice(waiters.indexOf(waiter), 1) && waiter.resolve();
      }
      // Why: The AgentActivityStateMachine posts to every Board that a tool names (IMPS-678); a Board without its own route takes the post.
      const activityRoute = /^POST \/v1\/boards\/[^/]+\/activity$/.test(key) ? { [key]: {} } : {};
      const all = { "GET /v1/status": () => state.status, "POST /v1/debug-log": {}, ...activityRoute, ...routes };
      const found = typeof all[key] === "function" ? all[key](request, state) : all[key];
      const { status, body } = found && found.status !== undefined && found.body !== undefined ? found : { status: found ? 200 : 404, body: found || { errorCode: "UnknownRoute" } };
      const id = /^\/v1\/boards\/([^/]+)/.exec(urlPath);
      const extra = id ? { board: id[1], sendCount: state.sendCount } : {};
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify({ formatVersion: 2, ...extra, ...body }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const control = createControl(server.address().port);
  const session = createSessionState("a1b2c3d4");
  const opened = [];
  const logged = [];
  const { clock, advance } = fakeToolClock(options.nowMs || new Date(2026, 0, 2, 3, 4, 5).getTime());
  const config = { controlPort: 47831, dataRoot: FOLDER, opensBrowser: true, version: "9.9.9", clientPath: "/plugin/client.js", ...options.config };
  const setups = [];
  // @purity non-pure
  const setupLan = async () => {
    setups.push("setup.js --prepares-lan-mode");
  };
  const gate = createServerGate({ control, startServer: async () => ({ isOk: false, exitCode: 1, stderrLastLine: "", json: {} }), setupLan, clock });
  const callTool = createToolCaller({ config, control, session, gate, clock, openBrowser: (url) => opened.push(url), log: (line) => logged.push(line) });
  const call = async (name, args = {}) => {
    const result = await callTool(name, args);
    return { text: result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"), isError: result.isError === true, content: result.content };
  };
  const toolRequests = () => requests.filter((request) => !isActivityRequest(request));
  return {
    call, requests, toolRequests, debugs, state, session, opened, logged, advance, requestArrived, debugArrived, setups,
    port: server.address().port, last: () => toolRequests().at(-1),
  };
}

// Summary: openReply shall return the reply of an open of the Board "sales" with one Page and one Watcher, changed by `extra`.
// @purity pure
function openReply(extra = {}) {
  return {
    id: "sales", title: "Sales\nplan", openPageCount: 1, watchers: { count: 1, names: ["x"] }, watcherName: null, isLoadedBeforeOpen: true, lineHeight: 1.6,
    url: `http://127.0.0.1:1/b/sales/#t=${TOKEN}`, lanUrls: [], ...extra,
  };
}

// Summary: startOpenFake shall start a fake whose open of "sales" replies with the Watcher name that `watcher.name` holds for the session.
// @purity non-pure
async function startOpenFake(t) {
  const watcher = { name: null };
  const fake = await startFake(t, { "POST /v1/boards/sales/open": () => openReply({ watcherName: watcher.name }) });
  return { fake, watcher };
}

// Spec: FR-706, FR-148, FR-556, FR-726, FR-882, FR-920, IMPS-298, NFR-015
test("given a session with no Watcher, when open_board runs, then the reply has the open line and the watch line, and no link", async (t) => {
  const { fake } = await startOpenFake(t);
  const first = await fake.call("open_board", { board: "sales", lineHeight: 1.6 });
  assert.equal(first.text, [
    "ok open board=sales title=\"Sales\\nplan\" openPageCount=1 watcherCount=1 watcherNames=x isLanMode=false lineHeight=1.6 version=9.9.9 browser=skipped",
    "watch: node \"/plugin/client.js\" watch --board sales --watcher-name claude-a1b2 --session a1b2c3d4",
    "next: Monitor ends within 30 min: rerun the watch line",
  ].join("\n"));
  assert.deepEqual(fake.last().body, { session: "a1b2c3d4", lineHeight: 1.6 });
});

// Spec: SC-200, UC-1.OK, FR-707, FR-708
test("SC-200: A re-armed Monitor", async (t) => {
  const { fake, watcher } = await startOpenFake(t);
  watcher.name = "claude-a1b2-2";
  const second = await fake.call("open_board", { board: "sales", watcherName: "wb-x" });
  assert.match(second.text, / watcherName=claude-a1b2-2$/);
  assert.equal(/watch:|Monitor/.test(second.text), false, "a Monitor that runs needs no line");
});

// Spec: FR-709
test("given an earlier open_board with watcherName wb-x, when open_board runs with no watcherName, then the watch line uses wb-x", async (t) => {
  const { fake, watcher } = await startOpenFake(t);
  watcher.name = "claude-a1b2-2";
  await fake.call("open_board", { board: "sales", watcherName: "wb-x" });
  watcher.name = null;
  assert.match((await fake.call("open_board", { board: "sales" })).text, / --watcher-name wb-x --session /);
});

// Spec: FR-044, FR-553, R-315
test("given LAN mode, when open_board runs, then the reply has no certTrustCommand line and no LAN next line", async (t) => {
  const { fake } = await startOpenFake(t);
  fake.state.status = { ...fake.state.status, isLanMode: true };
  const { text } = await fake.call("open_board", { board: "sales" });
  assert.match(text, / isLanMode=true /);
  assert.deepEqual([text.includes("certTrustCommand"), text.includes("Join button")], [false, false], text);
});

// Spec: FR-706, FR-1022
test("given a watcherName in Japanese letters, when open_board runs, then the name stands as it is in the watch line", async (t) => {
  const { fake } = await startOpenFake(t);
  assert.ok((await fake.call("open_board", { board: "sales", watcherName: "\u592a\u90ce" })).text.includes(" --watcher-name \u592a\u90ce --session "));
});

// Spec: FR-1022, IMPS-718
test("given a watcherName in a decomposed form, when open_board runs, then the watch line has the one stored form NFC", async (t) => {
  const { fake } = await startOpenFake(t);
  assert.ok((await fake.call("open_board", { board: "sales", watcherName: "\u304b\u3099" })).text.includes(" --watcher-name \u304c --session "));
});

// Spec: FR-1022, FR-141, IMPS-189
test("given a watcherName with a quote, an equals sign, a space, a shell sign, or 33 letters, when open_board runs, then InvalidArguments refuses it", async (t) => {
  const { fake } = await startOpenFake(t);
  const quotes = ["'", "\u2018", "\u2019", "\u201a", "\u201b", "\u201c", "\u201d", "\u201e", "\u02bc", "\uff02"].map((quote) => `a${quote}b`);
  for (const bad of [...quotes, "a=b", "a b", "x>y", "a\"b", "$(x)", "`x`", "a".repeat(33)]) assert.match((await fake.call("open_board", { board: "sales", watcherName: bad })).text, /^InvalidArguments field=watcherName /, bad);
});

// Summary: startPagePollFake shall start a fake whose status of "sales" shows `pages.count` Pages from the fourth poll on, and count the polls.
// @purity non-pure
async function startPagePollFake(t) {
  const polls = { count: 0 };
  const pages = { count: 0 };
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply({ openPageCount: 0, isLoadedBeforeOpen: false }),
    "POST /v1/boards": { id: "sales", title: "T" },
    "GET /v1/boards/sales/status": () => {
      polls.count += 1;
      return { openPageCount: polls.count > 3 ? pages.count : 0 };
    },
  });
  return { fake, polls, pages };
}

// Spec: SC-165, UC-1.OK, FR-234, FR-697
test("SC-165: The Agent restarts the Board - open_board opens no second tab when a Page comes back within the wait", async (t) => {
  const { fake, pages } = await startPagePollFake(t);
  pages.count = 1;
  assert.match((await fake.call("open_board", { board: "sales" })).text, / openPageCount=1 .* browser=skipped/);
  assert.deepEqual(fake.opened, []);
});

// Spec: FR-234, FR-697
test("given no Page that comes back within the wait, when open_board runs, then the browser opens the link", async (t) => {
  const { fake } = await startPagePollFake(t);
  assert.match((await fake.call("open_board", { board: "sales" })).text, / openPageCount=0 .* browser=opened/);
  assert.deepEqual(fake.opened, [`http://127.0.0.1:1/b/sales/#t=${TOKEN}`]);
});

// Spec: FR-749
test("given a new Board, when create_board runs, then the browser opens at once with no wait for a Page", async (t) => {
  const { fake, polls } = await startPagePollFake(t);
  assert.match((await fake.call("create_board", { id: "sales", title: "T" })).text, / isCreated=true .* browser=opened/);
  assert.equal(polls.count, 0, "a new Board has no Page to wait for");
});

// Summary: startOpenErrorFake shall start a fake whose open of "sales" replies as `mode.name` says: ok, gone, or archived; create_board says BoardExists.
// @purity non-pure
async function startOpenErrorFake(t) {
  const mode = { name: "ok" };
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": () => ({
      ok: openReply(), gone: { status: 404, body: { errorCode: "UnknownBoard", problemText: `no board at #t=${TOKEN} ${TOKEN}` } },
      archived: { status: 409, body: { errorCode: "BoardIsArchived" } },
    })[mode.name],
    "POST /v1/boards": { status: 409, body: { errorCode: "BoardExists", id: "sales", title: "Old", isArchived: true } },
  });
  return { fake, mode };
}

// Spec: SC-199, UC-1.RJ2, IMPS-295
test("SC-199: An archived Board", async (t) => {
  const { fake, mode } = await startOpenErrorFake(t);
  mode.name = "archived";
  assert.equal((await fake.call("open_board", { board: "sales" })).text, "BoardIsArchived\nnext: call unarchive_board, then open_board");
});

// Spec: IMPS-294, IMPS-188, IMPS-190, FR-148
test("given an earlier open, when open_board gets UnknownBoard with the Board Token in problemText, then the reply hides the Token and names the next tool", async (t) => {
  const { fake, mode } = await startOpenErrorFake(t);
  await fake.call("open_board", { board: "sales" });
  mode.name = "gone";
  assert.equal((await fake.call("open_board", { board: "sales" })).text, "UnknownBoard problemText=\"no board at #t=[token] [token]\"\nnext: call create_board, or list_boards to find the id");
});

// Spec: IMPS-294, IMPS-188
test("given a bound Board that is gone, when open_board replies UnknownBoard, then the binding ends and read_status says NoCurrentBoard", async (t) => {
  const { fake, mode } = await startOpenErrorFake(t);
  await fake.call("open_board", { board: "sales" });
  mode.name = "gone";
  await fake.call("open_board", { board: "sales" });
  assert.match((await fake.call("read_status")).text, /^NoCurrentBoard .*\nnext: call open_board$/);
});

// Spec: FR-680, IMPS-188
test("given an archived Board with the same id, when create_board runs, then BoardExists tells the old Board and the next step", async (t) => {
  const { fake } = await startOpenErrorFake(t);
  assert.match((await fake.call("create_board", { id: "sales", title: "T" })).text, /^BoardExists id=sales title="Old" isArchived=true\nnext: same topic: /);
});

// Spec: FR-201
test("given a Board id with a path sign, when open_board runs, then InvalidBoardId refuses it", async (t) => {
  const { fake } = await startOpenErrorFake(t);
  assert.match((await fake.call("open_board", { board: "../x" })).text, /^InvalidBoardId field=board /);
});

// Summary: sendRecord shall return the kept Send `seq` with one Message m<seq> at 1000 + seq.
// @purity pure
function sendRecord(seq) {
  return { seq, atMs: 1000 + seq, sentContent: { messages: [{ id: `m${seq}`, text: `t${seq}` }], boardChanges: [] } };
}

// Summary: startSendsFake shall start a fake that keeps `state.sendCount` Sends of sendRecord, the last 20 of them, and open the Board "sales".
// @purity non-pure
async function startSendsFake(t) {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply(),
    "POST /v1/boards/sales/activity": { signal: "working" },
    "POST /v1/boards/sales/answer": { ids: ["ans"], x: 5, y: 6 },
    "GET /v1/boards/sales/sends": ({ query }, { sendCount }) => {
      const since = /since=(\d+)/.exec(query);
      if (!since) return sendRecord(Number(/sentAtMs=(\d+)/.exec(query)[1]) - 1000);
      const all = Array.from({ length: sendCount }, (_, i) => sendRecord(i + 1)).slice(-20);
      const sends = all.filter((entry) => entry.seq > Number(since[1]));
      return { sends, expiredSendCount: Math.max(0, (all.length > 0 ? all[0].seq - 1 : 0) - Number(since[1])) };
    },
  });
  await fake.call("open_board", { board: "sales" });
  return fake;
}

// Summary: readEverySend shall let the fake keep `sendCount` Sends and read all unread Sends once.
// @purity non-pure
async function readEverySend(fake, sendCount) {
  fake.state.sendCount = sendCount;
  return fake.call("read_messages");
}

// Spec: FR-757
test("given nothing sent yet, when read_messages runs, then the reply is UnknownSend with the next step", async (t) => {
  const fake = await startSendsFake(t);
  assert.equal((await fake.call("read_messages")).text, "UnknownSend\nnext: nothing was sent yet; wait for the next Send");
});

// Spec: SC-194, UC-11.OK, FR-221, FR-727, FR-728
test("SC-194: A re-open keeps unread", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  assert.match((await fake.call("open_board", { board: "sales" })).text, /\nunreadSendCount=2$/);
});

// Spec: FR-221, IMPS-213
test("given 2 unread Sends, when show_activity replies, then the reply ends with unreadSendCount=2", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  assert.equal((await fake.call("show_activity", { activity: "working" })).text, "ok activity=working signal=working\nunreadSendCount=2");
});

// Spec: FR-762, FR-763, FR-1101
test("given 2 unread Sends, when read_messages reads Send 1 by sentAtMs, then the reply shows Send 1 and unreadSendCount=1", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  assert.equal((await fake.call("read_messages", { sentAtMs: 1001 })).text, "sent atMs=1001 messageCount=1 changeCount=0 isUntrusted=true\nmsg m1 \"t1\"\nunreadSendCount=1");
});

// Spec: SCN-543, UC-11.OK, FR-763
test("SCN-543: A second read of the same Send", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  await fake.call("read_messages", { sentAtMs: 1001 });
  assert.match((await fake.call("read_messages", { sentAtMs: 1001 })).text, /\nunreadSendCount=1$/);
});

// Spec: FR-254, FR-1117, IMPS-680
test("given read Sends, when write_answer runs without at, then answeredId is the newest Message that a read showed", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  await fake.call("read_messages", { sentAtMs: 1001 });
  await fake.call("write_answer", { text: "a" });
  assert.equal(fake.last().body.answeredId, "m1");
  await readEverySend(fake, 3);
  await fake.call("write_answer", { text: "a" });
  assert.equal(fake.last().body.answeredId, "m3");
});

// Spec: FR-120, IMPS-680
test("given read Sends, when write_answer runs with at, then the body has at and no answeredId", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 3);
  await fake.call("write_answer", { text: "a", at: { x: 1, y: 2 } });
  assert.deepEqual(fake.last().body, { text: "a", at: { x: 1, y: 2 } });
});

// Spec: FR-757, FR-758, FR-760, FR-1101
test("given Send 1 read by sentAtMs and Sends 2 and 3 unread, when read_messages runs, then it shows only Sends 2 and 3 with includedSendCount=2", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  await fake.call("read_messages", { sentAtMs: 1001 });
  const read = await readEverySend(fake, 3);
  assert.deepEqual(read.text.split("\n").filter((line) => line.startsWith("msg")), ["msg m2 \"t2\"", "msg m3 \"t3\""], "m1 was read already");
  assert.match(read.text, /^includedSendCount=2 isUntrusted=true\n/);
  assert.equal(read.text.includes("unreadSendCount="), false);
});

// Spec: IMPS-214, IMPS-657
test("given Sends 2 and 3 unread, when read_messages runs, then it posts reading, reads the Sends, and tells the Server the shown seqs", async (t) => {
  const fake = await startSendsFake(t);
  fake.state.sendCount = 2;
  await fake.call("read_messages", { sentAtMs: 1001 });
  await readEverySend(fake, 3);
  await fake.requestArrived((request) => isActivityRequest(request) && request.body.activity === "reading"
    && fake.requests.filter((entry) => isActivityRequest(entry) && entry.body.activity === "reading").length === 2);
  assert.deepEqual(fake.requests.filter(isActivityRequest).map(({ body }) => body.activity), ["working", "waiting", "reading", "reading"]);
  assert.deepEqual(fake.toolRequests().slice(-2).map(({ path: requestPath }) => requestPath), ["/v1/boards/sales/sends", "/v1/boards/sales/sends/shown"]);
  assert.deepEqual(fake.last().body, { seqs: [2, 3], session: fake.session.sessionKey });
});

// Spec: FR-761
test("given nothing unread, when read_messages runs, then it shows the last Send", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 3);
  assert.match((await fake.call("read_messages")).text, /^sent atMs=1003 .*includedSendCount=1 isUntrusted=true\nmsg m3 "t3"$/);
});

// Spec: SCN-542, UC-11.OK, FR-221, FR-757, FR-758, FR-763, FR-1101
test("SCN-542: A read of one Send in the middle", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 3);
  fake.state.sendCount = 6;
  assert.match((await fake.call("read_messages", { sentAtMs: 1005 })).text, /\nmsg m5 "t5"\nunreadSendCount=2$/, "the older Send stays unread");
  const rest = await fake.call("read_messages");
  assert.deepEqual(rest.text.split("\n").filter((line) => line.startsWith("msg")), ["msg m4 \"t4\"", "msg m6 \"t6\""]);
  assert.match(rest.text, /^includedSendCount=2 isUntrusted=true\n/);
  assert.equal(rest.text.includes("unreadSendCount="), false);
});

// Spec: SCN-541, UC-11.OK, FR-221, FR-763
test("SCN-541: The call of a Monitor line counts the Send as read", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 6);
  fake.state.sendCount = 7;
  assert.match((await fake.call("read_messages", { sentAtMs: 1007 })).text, /^sent atMs=1007 .*\nmsg m7 "t7"$/, "the call of the watch line ends the count by itself");
});

// Spec: FR-759, IMPS-657
test("given 7 read Sends and 32 kept Sends of which the Server holds 20, when read_messages runs, then it shows 20 and tells expiredSendCount=5", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 7);
  const many = await readEverySend(fake, 32);
  assert.match(many.text, /^includedSendCount=20 expiredSendCount=5 isUntrusted=true\n/);
  assert.deepEqual(fake.last().body, { seqs: Array.from({ length: 20 }, (_, i) => i + 13), expiredSendCount: 5, session: fake.session.sessionKey });
});

// Spec: FR-959
test("given a sendCount below the seen count, when read_messages runs, then the count starts again and the first Send shows", async (t) => {
  const fake = await startSendsFake(t);
  await readEverySend(fake, 2);
  assert.match((await readEverySend(fake, 1)).text, /^sent atMs=1001 /, "a count that started again");
});

// Summary: startPartlyReadFake shall start a fake of 9 Sends of which every session has seen 6 and shown 8, and open the Board "sales".
// @purity non-pure
async function startPartlyReadFake(t) {
  const record = (seq) => ({ seq, atMs: seq, sentContent: { messages: [{ id: `m${seq}`, text: `t${seq}` }], boardChanges: [] } });
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply({ unreadStartPoint: { seenCount: 6, shownSeqs: [8] } }),
    "POST /v1/boards/sales/activity": {}, "POST /v1/boards/sales/sends/shown": {},
    "GET /v1/boards/sales/sends": ({ query }) => {
      const since = /since=(\d+)/.exec(query);
      if (!since) return record(Number(/sentAtMs=(\d+)/.exec(query)[1]));
      return { sends: Array.from({ length: 9 }, (_, i) => record(i + 1)).filter((entry) => entry.seq > Number(since[1])), expiredSendCount: 0 };
    },
  });
  fake.state.sendCount = 9;
  const opened = await fake.call("open_board", { board: "sales" });
  const shownNotes = () => fake.requests.filter((request) => request.path.endsWith("/shown")).map((request) => request.body);
  return { fake, opened, shownNotes };
}

// Spec: SCN-545, UC-11.OK, FR-727, FR-1103, IMPS-656, IMPS-657
test("SCN-545: Sends which other sessions have read in part", async (t) => {
  const { fake, opened } = await startPartlyReadFake(t);
  assert.match(opened.text, /\nunreadSendCount=2$/);
  const { text } = await fake.call("read_messages");
  assert.deepEqual(text.split("\n").filter((line) => line.startsWith("msg")), ["msg m7 \"t7\"", "msg m9 \"t9\""]);
  assert.equal(text.includes("unreadSendCount"), false);
});

// Spec: FR-1102, FR-388
test("given an unread Send, when read_messages shows the whole text of one Message, then no Send counts as shown", async (t) => {
  const { fake, shownNotes } = await startPartlyReadFake(t);
  await fake.call("read_messages", { fullTextId: "m7" });
  assert.deepEqual(shownNotes(), [], "a whole text of one Message is no read of the Send");
});

// Spec: FR-1102, FR-1103, IMPS-657
test("given the unread Sends 7 and 9, when read_messages shows them and then Send 8, then the Server hears the seqs 7 and 9, then 8", async (t) => {
  const { fake, shownNotes } = await startPartlyReadFake(t);
  await fake.call("read_messages");
  await fake.call("read_messages", { sentAtMs: 8 });
  assert.deepEqual(shownNotes(), [
    { seqs: [7, 9], session: fake.session.sessionKey },
    { seqs: [8], session: fake.session.sessionKey },
  ]);
});

// Spec: FR-391, FR-759, FR-1102, IMPS-657, IMPS-671
test("given Sends of 10 long Messages read in parts, when each part is read, then a Send counts as shown only when the parts so far hold the whole of it", async (t) => {
  const idsOf = (seq) => Array.from({ length: 10 }, (_, i) => `m${seq}-${i}`);
  const record = (seq) => ({ seq, atMs: seq, sentContent: { messages: idsOf(seq).map((id) => ({ id, text: "x".repeat(450) })), boardChanges: [] } });
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply({ unreadStartPoint: { seenCount: 0, shownSeqs: [] } }),
    "POST /v1/boards/sales/activity": {}, "POST /v1/boards/sales/sends/shown": {},
    "GET /v1/boards/sales/sends": ({ query }) => {
      const since = /since=(\d+)/.exec(query);
      return since ? { sends: [3, 4, 5].map(record), expiredSendCount: 2 } : record(Number(/sentAtMs=(\d+)/.exec(query)[1]));
    },
  });
  fake.state.sendCount = 5;
  await fake.call("open_board", { board: "sales" });
  // Summary: readPart shall read one part and return the note of the read to the Server, and what `given` makes of it.
  const readPart = async (args, given) => {
    const from = fake.requests.length;
    const { text } = await fake.call("read_messages", args);
    for (const line of text.split("\n")) if (line.startsWith("msg ")) given.add(line.split(" ")[1]);
    const [note] = fake.requests.slice(from).filter((request) => request.path.endsWith("/shown"));
    const whole = [3, 4, 5].filter((seq) => idsOf(seq).every((id) => given.has(id)));
    return { text, seqs: note ? note.body.seqs : [], expiredSendCount: note ? note.body.expiredSendCount : undefined, whole };
  };
  const given = new Set();
  const first = await readPart({}, given);
  assert.deepEqual([first.seqs, first.whole, first.expiredSendCount], [[], [], 2], "part 1 ends inside the first Send, and tells the lost ones");
  assert.equal(first.text.includes("unreadSendCount"), false, "the session that reads keeps its count as before");
  const skipped = await readPart({ partNumber: 3 }, given);
  assert.deepEqual(skipped.seqs, skipped.whole, "a part that was left out keeps its Sends unread");
  const counts = [];
  for (let partNumber = 2, text = " partNumber="; text.includes(" partNumber=") && partNumber < 20; partNumber += 1) {
    const part = await readPart({ partNumber }, given);
    assert.deepEqual(part.seqs, part.whole, `part ${partNumber}`);
    assert.equal(part.expiredSendCount, undefined);
    counts.push(part.seqs.length);
    text = part.text;
  }
  assert.ok(counts[0] < 3, counts.join());
  assert.equal(counts.pop(), 3, "the last part ends the last Send");
  const one = new Set();
  assert.deepEqual((await readPart({ sentAtMs: 4 }, one)).seqs, [], "also for a read of one Send by its time");
  assert.deepEqual((await readPart({ sentAtMs: 4, partNumber: 2 }, one)).seqs, [4]);
});

// Summary: longSend shall return the kept Send `seq` with 10 Messages of 450 characters.
// @purity pure
function longSend(seq) {
  return { seq, atMs: seq, sentContent: { messages: Array.from({ length: 10 }, (_, i) => ({ id: `m${seq}-${i}`, text: "x".repeat(450) })), boardChanges: [] } };
}

// Spec: FR-763, FR-760, FR-1101, SCN-541
test("given the read of the watch line, when part 1 of its Send is read, then the Send counts as read in this session, so no second read of it follows", async (t) => {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply({ unreadStartPoint: { seenCount: 0, shownSeqs: [] } }),
    "POST /v1/boards/sales/activity": { signal: "reading" }, "POST /v1/boards/sales/sends/shown": {},
    "GET /v1/boards/sales/sends": ({ query }) => longSend(Number(/sentAtMs=(\d+)/.exec(query)[1])),
  });
  fake.state.sendCount = 1;
  assert.match((await fake.call("open_board", { board: "sales" })).text, /\nunreadSendCount=1$/);
  assert.match((await fake.call("read_messages", { sentAtMs: 1, partNumber: 2 })).text, /\nunreadSendCount=1$/, "a later part alone shows only a piece of the Send");
  const first = await fake.call("read_messages", { sentAtMs: 1 });
  assert.match(first.text, / partNumber=2/);
  assert.equal(first.text.includes("unreadSendCount="), false, "part 1 of the read of the watch line ends the count");
});

// Spec: FR-418, IMPS-678
test("given a Signal reading that another session set, when show_activity working runs, then the reply tells the Signal of the Board", async (t) => {
  const fake = await startFake(t, { "POST /v1/boards/sales/activity": { signal: "reading" } });
  fake.session.bind("sales");
  assert.equal((await fake.call("show_activity", { activity: "working" })).text, "ok activity=working signal=reading");
});

// Summary: startPagedFake shall start a fake that keeps `state.sendCount` long Sends, open the Board "sales", and let it keep one Send.
// @purity non-pure
async function startPagedFake(t) {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply(),
    "POST /v1/boards/sales/activity": { status: 409, body: { errorCode: "BoardNotLoaded" } },
    "GET /v1/boards/sales/sends": ({ query }, { sendCount }) => ({
      sends: Array.from({ length: sendCount }, (_, i) => longSend(i + 1)).filter((entry) => entry.seq > Number(/since=(\d+)/.exec(query)[1])), expiredSendCount: 0,
    }),
  });
  await fake.call("open_board", { board: "sales" });
  fake.state.sendCount = 1;
  return fake;
}

// Spec: FR-388, FR-390, FR-391, FR-760, NFR-31
test("given part 1 of a long Send read, when a new Send comes and part 2 is read, then part 2 shows the rest of the same Send and the new Send stays unread", async (t) => {
  const fake = await startPagedFake(t);
  const first = await fake.call("read_messages");
  assert.match(first.text, /\nremainingCount=\d+ partNumber=2$/);
  fake.state.sendCount = 2;
  const second = await fake.call("read_messages", { partNumber: 2 });
  assert.match(second.text, /\nunreadSendCount=1$/);
  const seen = [];
  for (const page of [first, second]) seen.push(...page.text.split("\n").filter((line) => line.startsWith("msg")).map((line) => line.split(" ")[1]));
  assert.deepEqual(seen, longSend(1).sentContent.messages.map((message) => message.id));
  assert.match((await fake.call("read_messages")).text, /^sent atMs=2 /);
});

// Spec: FR-390, IMPS-228
test("given a read of two parts, when read_messages asks for part 9, then InvalidPartNumber tells the last part", async (t) => {
  const fake = await startPagedFake(t);
  await fake.call("read_messages");
  assert.match((await fake.call("read_messages", { partNumber: 9 })).text, /^InvalidPartNumber partNumber=9 last=2\n/);
});

// Spec: FR-388
test("given a read Send, when read_messages asks for fullTextId of one Message, then the reply holds the whole text", async (t) => {
  const fake = await startPagedFake(t);
  await fake.call("read_messages");
  assert.match((await fake.call("read_messages", { fullTextId: "m1-3" })).text, /^msg m1-3 chars=450 isUntrusted=true\n"x{450}"$/);
});

// Spec: FR-388
test("given a fullTextId that no Message has, when read_messages runs, then the reply is UnknownItem", async (t) => {
  const fake = await startPagedFake(t);
  await fake.call("read_messages");
  assert.match((await fake.call("read_messages", { fullTextId: "nope" })).text, /^UnknownItem ids=nope\n/);
});

// Summary: startMovedAnswerFake shall start a fake whose answer moved lower over two overlapped Items, with 9 ids of 64 letters, for the bound Board "sales".
// @purity non-pure
async function startMovedAnswerFake(t) {
  const reply = { current: { ids: Array.from({ length: 9 }, (_, i) => String(i).padStart(64, "x")), x: -70, y: 412, isShiftedToFreeSpace: true, requestedPoint: { x: -70, y: 12 }, overlappedIds: ["p".repeat(64), "q".repeat(64)] } };
  const fake = await startFake(t, { "POST /v1/boards/sales/answer": () => reply.current });
  fake.session.bind("sales");
  return { fake, reply };
}

// Spec: FR-542, IMPS-177
test("given an answer text with the not-equal sign, when write_answer runs, then the sign goes out as != and the reply counts it", async (t) => {
  const { fake } = await startMovedAnswerFake(t);
  const { text } = await fake.call("write_answer", { text: `1 ${NOT_EQUAL} 2` });
  assert.equal(fake.last().body.text, "1 != 2");
  assert.match(text, / convertedSignCount=1$/);
});

// Spec: FR-120, FR-309, FR-396, NFR-015
test("given an answer that moved lower over two Items, when write_answer replies, then the reply tells the place, the asked point, and the overlaps in 175 characters", async (t) => {
  const { fake } = await startMovedAnswerFake(t);
  const { text } = await fake.call("write_answer", { text: `1 ${NOT_EQUAL} 2` });
  assert.match(text, /^ok answer ids=\S+ at=-70,412 isShiftedToFreeSpace=true requestedPoint=-70,12 overlapCount=2( ids=\S+)? convertedSignCount=1$/);
  assert.ok(text.length <= 175, `${text.length}`);
});

// Spec: FR-397
test("given no Page that finishes the answer, when write_answer replies 202, then the reply is queued answer with openPageCount", async (t) => {
  const { fake, reply } = await startMovedAnswerFake(t);
  reply.current = { status: 202, body: { isQueued: true, jobId: "j", openPageCount: 0 } };
  assert.equal((await fake.call("write_answer", { text: "a" })).text, "queued answer openPageCount=0");
});

// Summary: writeSpecFile shall write a Markdown file with a Mermaid block, a table, a JSON block, and a broken JSON block, each with SECRET or a not-equal sign, and return its path.
// @purity non-pure
function writeSpecFile() {
  const spec = path.join(FOLDER, "spec.md");
  fs.writeFileSync(spec, `# A\n\`\`\`mermaid\ngraph LR\n  A --> B : a ${NOT_EQUAL} b\n  style A fill:#f00\n\`\`\`\n| a | b |\n|---|---|\n| 1 | 2 |\n\`\`\`json\n[{"type":"text","text":"SECRET ${NOT_EQUAL}"}]\n\`\`\`\n\`\`\`json\n{SECRET\n\`\`\`\n`);
  return spec;
}

// Summary: startDrawFake shall start a fake with a Board that holds the table t1, and draw routes that reply DRAWN or `drawReply.current`.
// @purity non-pure
async function startDrawFake(t) {
  const drawReply = { current: DRAWN };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/board": { items: [{ id: "t1-h0", type: "line" }] },
    "POST /v1/boards/sales/mermaid": DRAWN,
    "POST /v1/boards/sales/draw": () => drawReply.current,
  });
  fake.session.bind("sales");
  return { fake, drawReply, spec: writeSpecFile() };
}

// Spec: FR-548, FR-549, FR-542, IMPS-185, FR-625
test("given a file and a heading, when draw_mermaid runs, then only the chosen block goes out, without its styles and with != for the sign", async (t) => {
  const { fake, spec } = await startDrawFake(t);
  assert.equal((await fake.call("draw_mermaid", { file: spec, heading: "a", drawStyle: "clean" })).text, "ok opId=7 opKind=mermaid figure=fig-7 elementCount=2 box=1,2,3,4 ids=a,b strippedStyleCount=1 convertedSignCount=1");
  assert.deepEqual(fake.last().body, { source: "graph LR\n  A --> B : a != b", drawStyle: "clean" });
});

// Spec: IMPS-178, IMPS-179, IMPS-180, FR-548
test("given a file with a table and a Board with the table t1, when draw_table runs, then the table goes out as lines with isTable and the prefix t2", async (t) => {
  const { fake, spec } = await startDrawFake(t);
  assert.equal((await fake.call("draw_table", { file: spec, blockNumber: 1, at: { x: 0, y: 0 } })).text, "ok opId=7 opKind=table figure=fig-7 elementCount=2 box=1,2,3,4 idPrefix=t2");
  const { body } = fake.last();
  assert.deepEqual([body.isTable, body.at, body.elements[0].id], [true, { x: 0, y: 0 }, "t2-head"]);
});

// Spec: FR-262, FR-542, FR-548
test("given a file and blockNumber 1, when draw_skeletons runs, then the elements of the JSON block go out with != for the sign", async (t) => {
  const { fake, spec } = await startDrawFake(t);
  assert.equal((await fake.call("draw_skeletons", { file: spec, blockNumber: 1 })).text, "ok opId=7 opKind=draw figure=fig-7 elementCount=2 box=1,2,3,4 ids=a,b convertedSignCount=1");
  assert.deepEqual(fake.last().body, { elements: [{ type: "text", text: "SECRET !=" }] });
});

// Spec: FR-631, FR-632
test("given a Skeleton from a file that the Board refuses, when draw_skeletons replies, then the error names the path and the field and quotes no value", async (t) => {
  const { fake, drawReply, spec } = await startDrawFake(t);
  drawReply.current = { status: 400, body: { errorCode: "InvalidElements", index: 0, field: "text", problemText: "text SECRET is wrong" } };
  const refused = await fake.call("draw_skeletons", { file: spec, blockNumber: 1 });
  assert.equal(refused.text, `InvalidElements index=0 field=text path=${JSON.stringify(spec)}\nnext: fix that field of that item in the file`);
});

// Spec: FR-632, IMPS-181
test("given a JSON block that is no JSON, when draw_skeletons runs, then InvalidSource refuses it and quotes nothing of the file", async (t) => {
  const { fake, spec } = await startDrawFake(t);
  const broken = await fake.call("draw_skeletons", { file: spec, blockNumber: 2 });
  assert.match(broken.text, /^InvalidSource field=elements "this is no JSON" path=/);
  assert.equal(broken.text.includes("SECRET"), false);
});

// Spec: FR-141, IMPS-182, IMPS-187
test("given draw calls with no source, two sources, or a missing block, when they run, then each is refused before a drawing request", async (t) => {
  const { fake, spec } = await startDrawFake(t);
  const before = fake.toolRequests().length;
  for (const [name, args] of [
    ["draw_mermaid", {}], ["draw_mermaid", { source: "a", file: spec }], ["draw_mermaid", { file: spec }], ["draw_mermaid", { file: spec, blockNumber: 9 }],
    ["draw_table", { rows: [["a"]], file: spec, blockNumber: 1 }], ["draw_table", { file: spec }], ["draw_table", { file: spec, blockNumber: 9 }], ["draw_skeletons", {}],
  ]) assert.equal((await fake.call(name, args)).isError, true, JSON.stringify(args));
  assert.equal(fake.toolRequests().length, before);
});

// Summary: startEditFake shall start a fake whose edit, delete, and undo of "sales" reply with fixed counts, for the bound Board "sales".
// @purity non-pure
async function startEditFake(t) {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/edit": { opId: 8, ids: ["a", "b"], tableResizeSkipReason: "missingLine,tooLarge" },
    "POST /v1/boards/sales/delete-items": { opId: 9, ids: ["a", "a-label"], deletedCount: 1 },
    "POST /v1/boards/sales/undo": { opId: 9, opKind: "delete", restoredCount: 1 },
  });
  fake.session.bind("sales");
  return fake;
}

// Spec: SC-218, UC-14.OK, FR-311, FR-261
test("SC-218: A transparent fill in the short form - the figure form sends backgroundColor transparent as a change", async (t) => {
  const fake = await startEditFake(t);
  await fake.call("edit_items", { figure: "fig-3", backgroundColor: "transparent" });
  assert.deepEqual(fake.last().body, { figure: "fig-3", change: { backgroundColor: "transparent" } });
});

// Spec: FR-943, FR-484
test("given a table whose growth was skipped, when edit_items replies, then the reply tells editedCount and tableResizeSkipReason", async (t) => {
  const fake = await startEditFake(t);
  assert.equal((await fake.call("edit_items", { figure: "fig-3", backgroundColor: "transparent" })).text, "ok opId=8 opKind=edit editedCount=2 tableResizeSkipReason=missingLine,tooLarge");
});

// Spec: FR-301, FR-636, FR-498
test("given 2 asked ids of which one is a label, when delete_items replies, then the reply tells askedCount=2 and labelCount=1", async (t) => {
  const fake = await startEditFake(t);
  assert.equal((await fake.call("delete_items", { ids: ["a", "a-label"] })).text, "ok opId=9 opKind=delete deletedCount=1 askedCount=2 labelCount=1");
});

// Spec: FR-261, FR-498, FR-636
test("given a figure and a permission, when delete_items runs, then the body holds both and the reply has no askedCount", async (t) => {
  const fake = await startEditFake(t);
  assert.equal((await fake.call("delete_items", { figure: "fig-3", isDeletionPermitted: true })).text, "ok opId=9 opKind=delete deletedCount=1 labelCount=1");
  assert.deepEqual(fake.last().body, { figure: "fig-3", isDeletionPermitted: true });
});

// Spec: FR-261, FR-141
test("given ids and deletesAllItems together, when delete_items runs, then InvalidIds refuses it", async (t) => {
  const fake = await startEditFake(t);
  assert.match((await fake.call("delete_items", { ids: ["a"], deletesAllItems: true })).text, /^InvalidIds /);
});

// Spec: FR-509, FR-951
test("given overridesConflict, when undo_operation runs, then the body holds it and the reply tells the Operation that came back", async (t) => {
  const fake = await startEditFake(t);
  assert.equal((await fake.call("undo_operation", { overridesConflict: true })).text, "ok undo opId=9 opKind=delete restoredCount=1");
  assert.deepEqual(fake.last().body, { overridesConflict: true });
});

// Summary: startActivityFake shall start a fake with read, answer, and edit routes for the bound Board "sales", and return the posted activities.
// @purity non-pure
async function startActivityFake(t) {
  const fake = await startFake(t, { "GET /v1/boards/sales/board": { items: [] }, "POST /v1/boards/sales/answer": { ids: ["a1"], x: 1, y: 2 }, "POST /v1/boards/sales/edit": { opId: 1, ids: ["a"] } });
  fake.session.bind("sales");
  const activities = () => fake.requests.filter((request) => request.path === "/v1/boards/sales/activity").map((request) => request.body);
  const isActivity = (activity) => (request) => request.path === "/v1/boards/sales/activity" && request.body.activity === activity;
  return { fake, activities, isActivity };
}

// Spec: SCN-570, UC-19.OK, FR-180, FR-1113, IMPS-678, IMPS-679, NFR-39
test("SCN-570: The eye, then the spinner after a read", async (t) => {
  const { fake, activities, isActivity } = await startActivityFake(t);
  await fake.call("read_board");
  await fake.requestArrived(isActivity("reading"));
  assert.deepEqual(activities(), [{ session: "a1b2c3d4", activity: "reading" }]);
  fake.advance(2999);
  assert.equal(activities().length, 1, "no working within readingSignalHoldMs");
  fake.advance(1);
  await fake.requestArrived(isActivity("working"));
  assert.deepEqual(activities().map((body) => body.activity), ["reading", "working"]);
});

// Spec: FR-1114, IMPS-678
test("given the activity working after a read, when write_answer runs, then the activity waiting is posted", async (t) => {
  const { fake, activities, isActivity } = await startActivityFake(t);
  await fake.call("read_board");
  await fake.requestArrived(isActivity("reading"));
  fake.advance(3000);
  await fake.requestArrived(isActivity("working"));
  await fake.call("write_answer", { text: "a" });
  await fake.requestArrived(isActivity("waiting"));
  assert.deepEqual(activities().map((body) => body.activity), ["reading", "working", "waiting"]);
});

// Spec: SCN-625, FR-1114, FR-1207, IMPS-678
test("given the activity working after an edit, when the Agent calls edit_items again, then the activity working is posted again as the sign of life", async (t) => {
  const { fake, activities, isActivity } = await startActivityFake(t);
  await fake.call("read_board");
  await fake.call("edit_items", { ids: "a", deltaXPx: 1 });
  await fake.requestArrived((request) => isActivity("working")(request) && activities().length === 2);
  await fake.call("edit_items", { ids: "a", deltaXPx: 1 });
  await fake.requestArrived((request) => isActivity("working")(request) && activities().length === 3);
  assert.deepEqual(activities().map((body) => body.activity), ["reading", "working", "working"]);
});

// Spec: SCN-573, FR-1211, IMPS-723
test("given show_activity with working, when the Agent then calls edit_items, then the MCP Server posts working again", async (t) => {
  const { fake, activities, isActivity } = await startActivityFake(t);
  await fake.call("show_activity", { activity: "working" });
  await fake.requestArrived((request) => isActivity("working")(request) && activities().length === 1);
  await fake.call("edit_items", { ids: "a", deltaXPx: 1 });
  await fake.requestArrived((request) => isActivity("working")(request) && activities().length === 2);
  assert.deepEqual(activities().map((body) => body.activity), ["working", "working"], "the machine went to Working with show_activity");
});

const ACTIVITY_TEST_OPTIONS = { timeout: 2000 };

function deferredPromise() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

// Why: The injected Control client uses the same clock as the caller so a test can hold and settle individual requests.
function activityCaller(routes = {}, { toolClock = fakeToolClock(0), boardRequest, opensBrowser = true, openBrowser = () => {}, log } = {}) {
  const { clock, advance, pendingTimeouts } = toolClock;
  const requests = [];
  const logged = [];
  const session = createSessionState("a1b2c3d4");
  const server = { version: "9.9.9", controlApiVersion: 2 };
  const gate = { ensure: async () => server, readStatus: async () => server, withServer: async (_, run) => run(server) };
  const control = {
    async call(method, requestPath, body, timeoutMs) {
      const request = { method, path: requestPath, body, timeoutMs };
      requests.push(request);
      const route = routes[`${method} ${requestPath}`];
      if (route) return route(request, clock);
      if (boardRequest && requestPath !== "/v1/debug-log") return boardRequest(request);
      return { status: 200, json: isActivityRequest(request) ? { signal: body.activity, sendCount: 4 } : {} };
    },
  };
  const config = { opensBrowser, version: server.version, clientPath: "/plugin/client.js", controlPort: 47831, dataRoot: FOLDER };
  const callTool = createToolCaller({ config, session, control, gate, clock, log: log ?? ((line) => logged.push(line)), openBrowser });
  const call = (name, args = {}) => callTool(name, args);
  const activities = () => requests.filter(isActivityRequest).map(({ body }) => body.activity);
  return { call, requests, session, activities, advance, pendingTimeouts, logged };
}

async function watchedActivityCaller(t, routes = {}) {
  const folder = fs.mkdtempSync(path.join(FOLDER, "watched-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data-root", folder, "--idle-unload", "off"], os.tmpdir(), folder);
  const toolClock = fakeToolClock(0);
  // Why: Periodic maintenance is outside these scenarios. The caller and Board share all one-shot timers.
  const clock = { ...toolClock.clock, setInterval: () => Symbol(), clearInterval: () => {} };
  const catalog = createBoardCatalog(folder, clock.now);
  const events = createEventSink({ write: () => {}, nowMs: clock.now, secrets: [] });
  const host = createHostBoards({
    catalog, config, events, clock, ports: BOARD_SERVER_PORTS, onEmpty: () => {}, debugLog: { write: () => {} },
  });
  host.start();
  host.create({ id: "sales", title: "Sales" });
  await host.open("sales");

  const boardRoutes = {
    "POST /activity": (id, body) => host.sessionFor(id).postActivity(body.session, body.activity),
    "GET /status": (id, _, found) => (found.isLoaded ? host.sessionFor(id) : host.readUnloadedBoard(id)).status(),
    "GET /board": (id) => host.sessionFor(id).items(),
    "POST /open": (id, body) => host.open(id, { sessionKey: body.session }),
    "POST /rename": (id, body) => host.rename(id, { id: body.newBoardId, title: body.title }),
    "POST /archive": (id) => host.archive(id),
    "POST /unarchive": (id) => host.restore(id),
    "DELETE ": (id, body) => host.remove(id, body),
    "POST /close": (id) => host.close(id),
  };
  async function boardRequest({ method, path: requestPath, body }) {
    if (requestPath === "/v1/boards") {
      return method === "POST"
        ? { status: 201, json: host.create(body) }
        : { status: 200, json: { boards: host.list() } };
    }
    const [, askedBoardId, route = ""] = /^\/v1\/boards\/([^/]+)(\/.*)?$/.exec(requestPath);
    const before = host.resolve(askedBoardId);
    if (!before) throw new ToolError("UnknownBoard");
    const run = boardRoutes[`${method} ${route}`];
    assert.ok(run, `${method} ${requestPath}`);
    try {
      const json = await run(before.id, body, before);
      const { id, oldBoardId } = host.resolve(askedBoardId) ?? before;
      return { status: 200, json: { ...json, board: id, oldBoardId } };
    } catch (error) {
      if (typeof error.code !== "string") throw error;
      throw new ToolError(error.code, error.message);
    }
  }

  const fake = activityCaller(routes, { toolClock, boardRequest, opensBrowser: false });
  fake.session.bind("sales");
  function watch(boardId = "sales") {
    const board = host.sessionFor(boardId);
    const signals = [];
    const checks = [];
    board.addPage("page-0001", (type, data) => {
      if (type === "signalChanged") signals.push(data.signal);
    }, true, () => {});
    board.openWatch("claude-test", fake.session.sessionKey, (line) => {
      const event = JSON.parse(line);
      if (event.event === "AliveCheckRequested") checks.push(event);
    }, () => {});
    // Why: The initial Signal belongs to watch setup.
    signals.length = 0;
    return { signal: () => board.status().signal, signals, checks };
  }
  return { ...fake, host, watch };
}

async function answerAliveCheck(fake, watch, board) {
  const checkCount = watch.checks.length;
  fake.advance(ALIVE_CHECK_AFTER_MS - 1);
  assert.equal(watch.checks.length, checkCount);
  fake.advance(1);
  assert.equal(watch.checks.length, checkCount + 1);
  assert.equal(watch.checks.at(-1).board, board);
  assert.equal((await fake.call("show_activity", { board, activity: "waiting" })).content[0].text, "ok activity=waiting signal=waiting");
  assert.equal(watch.signal(), "waiting");
  assert.deepEqual(fake.pendingTimeouts(), []);
  fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(watch.checks.length, checkCount + 1);
  assert.equal(watch.signal(), "waiting");
}

// Spec: FR-180, FR-418, FR-1276
test("given Node.js 20 Promise methods, reads and explicit activity both reach a watched Board", async (t) => {
  const settlementFactoryDescriptor = Object.getOwnPropertyDescriptor(Promise, "withResolvers");
  if (settlementFactoryDescriptor) {
    t.after(() => Object.defineProperty(Promise, "withResolvers", settlementFactoryDescriptor));
    Object.defineProperty(Promise, "withResolvers", { ...settlementFactoryDescriptor, value: undefined });
  }
  const fake = await watchedActivityCaller(t);
  assert.equal((await fake.call("open_board", { board: "sales" })).isError, undefined);
  const watch = fake.watch();
  assert.equal((await fake.call("read_board")).isError, undefined);
  assert.equal(watch.signal(), "reading");
  assert.equal((await fake.call("show_activity", { activity: "waiting" })).content[0].text, "ok activity=waiting signal=waiting");
  assert.deepEqual(fake.activities(), ["working", "waiting", "reading", "waiting"]);
  assert.equal(watch.signal(), "waiting");
});

// Spec: SCN-669, FR-180, FR-1113, FR-1211, FR-1271
test("SCN-669: A Screenshot before the Person interrupts the turn", async (t) => {
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/sales/screenshot": () => ({ status: 200, json: { path: "picture.png" } }),
  });
  const watch = fake.watch();
  assert.match((await fake.call("take_screenshot", { replyForm: "path" })).content[0].text, /^ok shot path=/);
  fake.advance(2999);
  assert.equal(watch.signal(), "reading");
  fake.advance(1);
  assert.deepEqual(watch.signals, ["reading", "working"]);
  await answerAliveCheck(fake, watch, "sales");
  assert.match((await fake.call("read_status")).content[0].text, /\bsignal=waiting\b/);
  fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(watch.checks.length, 1);
  assert.deepEqual(fake.pendingTimeouts(), []);
  assert.deepEqual(fake.activities(), ["reading", "working", "waiting"]);
});

// Spec: SCN-670, FR-1114, FR-1207, FR-1211
for (const [tool, route, args] of [
  ["draw_mermaid", "mermaid", { source: "graph LR; A-->B" }],
  ["draw_skeletons", "draw", { elements: [{ type: "rectangle", id: "a", x: 0, y: 0, width: 20, height: 20 }] }],
  ["draw_table", "draw", { rows: [["a"]], idPrefix: "table" }],
  ["draw_framework", "draw", { framework: "swot", idPrefix: "frame" }],
  ["edit_items", "edit", { ids: "a", deltaXPx: 1 }],
  ["delete_items", "delete-items", { ids: ["a"] }],
  ["arrange_figures", "arrange", { aspectRatio: "16:9", figures: ["fig-1"] }],
  ["undo_operation", "undo", {}],
  ["import_png", "import-image", { file: path.join(FOLDER, "activity-import.png") }],
  ["import_svg", "import-image", { file: path.join(FOLDER, "activity-import.svg") }],
  ["load_excalidraw", "excalidraw", { file: path.join(FOLDER, "activity-load.excalidraw") }],
]) {
  test(`SCN-670: ${tool} from chat starts work`, async (t) => {
    const files = { import_png: PNG, import_svg: `${SVG_ROOT}</svg>`, load_excalidraw: JSON.stringify(EXCALIDRAW_SCENE) };
    if (args.file) fs.writeFileSync(args.file, files[tool]);
    const operation = `/v1/boards/sales/${route}`;
    const fake = await watchedActivityCaller(t, {
      [`POST ${operation}`]: () => ({ status: 200, json: { ...DRAWN, deletedCount: 2, restoredCount: 2, opKind: "edit" } }),
    });
    const watch = fake.watch();
    assert.equal(watch.signal(), "waiting");
    const result = await fake.call(tool, args);
    assert.match(result.content[0].text, /^ok /);
    assert.deepEqual(fake.requests.slice(0, 2).map((request) => request.path), ["/v1/boards/sales/activity", operation]);
    assert.deepEqual(watch.signals, ["working"]);
    await answerAliveCheck(fake, watch, "sales");
    assert.deepEqual(watch.signals, ["working", "waiting"]);
  });
}

// Spec: SCN-689, FR-1282, IMPS-775
test("SCN-689: A chat reply after a drawing posts waiting at turn end", async (t) => {
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/sales/draw": () => ({ status: 200, json: DRAWN }),
  });
  const watch = fake.watch();
  assert.equal((await fake.call("draw_table", { rows: [["a"]], idPrefix: "table" })).isError, undefined);
  assert.equal(watch.signal(), "working");
  assert.deepEqual(await fake.call("end_turn"), { content: [] });
  assert.equal(watch.signal(), "waiting");
  fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual(watch.checks, []);
  assert.deepEqual(fake.activities(), ["working", "waiting"]);
});

// Spec: FR-1282
test("a turn end clears the pending read hold", async () => {
  const fake = activityCaller({
    "GET /v1/boards/sales/board": () => ({ status: 200, json: { items: [] } }),
  });
  assert.equal((await fake.call("read_board", { board: "sales" })).isError, undefined);
  assert.deepEqual(fake.pendingTimeouts(), [3000]);
  await fake.call("end_turn");
  assert.deepEqual(fake.pendingTimeouts(), []);
  fake.advance(3000);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading", "waiting"]);
});

// Spec: FR-1282, FR-1273, FR-1275
test("a late read reply and accepted Answer leave the turn-end post current", ACTIVITY_TEST_OPTIONS, async (t) => {
  const readReply = deferredPromise();
  const answerReply = deferredPromise();
  const board = { status: 200, json: { board: "sales", items: [] } };
  const answer = { status: 202, json: { board: "sales", openPageCount: 0 } };
  t.after(() => {
    readReply.resolve(board);
    answerReply.resolve(answer);
  });
  const fake = activityCaller({
    "GET /v1/boards/sales/board": () => readReply.promise,
    "POST /v1/boards/sales/answer": () => answerReply.promise,
  });
  const reads = fake.call("read_board", { board: "sales" });
  const answers = fake.call("write_answer", { board: "sales", text: "a" });
  await fake.call("end_turn");
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading", "waiting"]);
  readReply.resolve(board);
  assert.equal((await reads).isError, undefined);
  assert.deepEqual(fake.pendingTimeouts(), []);
  answerReply.resolve(answer);
  assert.match((await answers).content[0].text, /^queued answer /);
  fake.advance(3000);
  await drainMicrotasks();
  assert.deepEqual(fake.pendingTimeouts(), []);
  assert.deepEqual(fake.activities(), ["reading", "waiting"]);
});

// Spec: SCN-690, FR-1282, IMPS-775
test("SCN-690: A turn end with no Board instance makes no request", async () => {
  const fake = activityCaller();
  assert.deepEqual(await fake.call("end_turn", { board: "sales" }), { content: [] });
  assert.deepEqual(fake.requests, []);
});

// Spec: SCN-690, FR-1282
test("SCN-690: A turn end during a drawing posts nothing, including when the drawing settles", ACTIVITY_TEST_OPTIONS, async (t) => {
  const drawing = deferredPromise();
  const drawingReply = { status: 200, json: DRAWN };
  t.after(() => drawing.resolve(drawingReply));
  const fake = activityCaller({ "POST /v1/boards/sales/draw": () => drawing.promise });
  const drawn = fake.call("draw_table", { board: "sales", rows: [["a"]], idPrefix: "table" });
  await drainMicrotasks();
  assert.ok(fake.requests.some(({ path }) => path === "/v1/boards/sales/draw"));
  assert.deepEqual(fake.activities(), ["working"]);
  assert.deepEqual(await fake.call("end_turn"), { content: [] });
  assert.deepEqual(fake.activities(), ["working"]);
  drawing.resolve(drawingReply);
  assert.equal((await drawn).isError, undefined);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working"]);
});

// Spec: FR-1282
test("a turn end during a drawing on one Board posts waiting on another Board", ACTIVITY_TEST_OPTIONS, async (t) => {
  const drawing = deferredPromise();
  const drawingReply = { status: 200, json: DRAWN };
  t.after(() => drawing.resolve(drawingReply));
  const fake = activityCaller({
    "POST /v1/boards/sales/draw": () => drawing.promise,
    "GET /v1/boards/hiring/board": () => ({ status: 200, json: { items: [] } }),
  });
  const drawn = fake.call("draw_table", { board: "sales", rows: [["a"]], idPrefix: "table" });
  assert.equal((await fake.call("read_board", { board: "hiring" })).isError, undefined);
  await fake.call("end_turn");
  assert.deepEqual(fake.pendingTimeouts(), []);
  const waitingPaths = fake.requests.filter((request) => isActivityRequest(request) && request.body.activity === "waiting")
    .map((request) => request.path);
  assert.deepEqual(waitingPaths, ["/v1/boards/hiring/activity"]);
  drawing.resolve(drawingReply);
  assert.equal((await drawn).isError, undefined);
});

// Spec: FR-1282, IMPS-775
test("a turn end posts waiting for both active Boards before either reply is needed", ACTIVITY_TEST_OPTIONS, async (t) => {
  const waitingReply = deferredPromise();
  const confirmedRename = { status: 200, json: { board: "renamed", oldBoardId: "sales" } };
  t.after(() => waitingReply.resolve(confirmedRename));
  const fake = activityCaller({
    "POST /v1/boards/sales/draw": () => ({ status: 200, json: DRAWN }),
    "POST /v1/boards/sales/activity": ({ body }) => body.activity === "waiting" ? waitingReply.promise : { status: 200, json: {} },
    "GET /v1/boards/hiring/board": () => ({ status: 200, json: { items: [] } }),
    "POST /v1/boards/hiring/activity": async ({ body }) => {
      if (body.activity === "waiting") throw new ToolError("NetworkFailed");
      return { status: 200, json: {} };
    },
  });
  fake.session.bind("sales");
  assert.equal((await fake.call("draw_table", { rows: [["a"]], idPrefix: "table" })).isError, undefined);
  assert.equal((await fake.call("read_board", { board: "hiring" })).isError, undefined);
  assert.deepEqual(await fake.call("end_turn"), { content: [] });
  const waitingBoards = () => fake.requests.filter((request) => isActivityRequest(request) && request.body.activity === "waiting");
  assert.deepEqual(waitingBoards().map(({ path }) => path).sort(), [
    "/v1/boards/hiring/activity", "/v1/boards/sales/activity",
  ]);
  waitingReply.resolve(confirmedRename);
  await drainMicrotasks();
  assert.deepEqual(fake.logged, ["the activity waiting of hiring was not posted: NetworkFailed"]);
  assert.equal(fake.session.currentBoardId(), "renamed");
  await fake.call("end_turn");
  assert.equal(waitingBoards().length, 2);
});

// Spec: IMPS-775
test("the configured Stop hooks call the same internal MCP tool with empty input", async () => {
  const root = path.join(__dirname, "..", "..");
  const { hooks } = JSON.parse(fs.readFileSync(path.join(root, "hooks", "hooks.json"), "utf8"));
  const { name: pluginName } = require("../../.claude-plugin/plugin.json");
  const { mcpServers } = require("../../.mcp.json");
  const serverName = "board-control";
  assert.ok(Object.hasOwn(mcpServers, serverName));
  assert.deepEqual(Object.keys(hooks).sort(), ["Stop", "StopFailure"]);
  const fake = activityCaller();
  for (const event of ["Stop", "StopFailure"]) {
    const [hookGroup] = hooks[event];
    const [hook] = hookGroup.hooks;
    assert.deepEqual(hooks[event], [{ hooks: [{
      type: "mcp_tool", server: `plugin:${pluginName}:${serverName}`, tool: "end_turn", input: {}, timeout: 5,
    }] }]);
    assert.equal(LISTED_TOOLS.some(({ name }) => name === hook.tool), false);
    assert.equal(TOOLS.some(({ name }) => name === hook.tool), false);
    assert.deepEqual(await fake.call(hook.tool, hook.input), { content: [] });
  }
  assert.deepEqual(fake.requests, []);
});

// Spec: SCN-672, FR-1113, FR-1273
test("SCN-672: A later find_cell_at reply owns the read hold even if read_board replies last", ACTIVITY_TEST_OPTIONS, async (t) => {
  const firstRead = deferredPromise();
  let readCount = 0;
  const readReply = { status: 200, json: { items: [] } };
  t.after(() => firstRead.resolve(readReply));
  const fake = activityCaller({ "GET /v1/boards/sales/board": () => (++readCount === 1 ? firstRead.promise : readReply) });
  fake.session.bind("sales");
  const board = fake.call("read_board");
  await drainMicrotasks();
  assert.equal(readCount, 1);
  assert.match((await fake.call("find_cell_at", { x: 0, y: 0 })).content[0].text, /^ok isInTable=false/);
  fake.advance(2000);
  firstRead.resolve(readReply);
  assert.match((await board).content[0].text, /^itemCount=0 /);
  fake.advance(999);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading", "reading"]);
  fake.advance(1);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading", "reading", "working"]);
});

test("given a failed read, when the full hold passes after its error reply, then it posts working once", async () => {
  const fake = activityCaller({ "GET /v1/boards/sales/board": () => { throw new ToolError("BoardNotLoaded"); } });
  fake.session.bind("sales");
  const result = await fake.call("read_board");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^BoardNotLoaded\n/);
  fake.advance(2999);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading"]);
  fake.advance(1);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading", "working"]);
});

// Spec: SCN-673, FR-039, FR-1274, FR-1275
for (const outcome of ["accepted", "queued", "refused", "timed out", "superseded by work", "superseded by a read"]) {
  test(`SCN-673: The outcome of an Answer (${outcome})`, ACTIVITY_TEST_OPTIONS, async (t) => {
    const answer = deferredPromise();
    const answerPath = "/v1/boards/sales/answer";
    const answerReply = { status: outcome === "queued" ? 202 : 200, json: { ids: ["a"], x: 1, y: 2 } };
    t.after(() => answer.resolve(answerReply));
    const fake = activityCaller({ [`POST ${answerPath}`]: () => answer.promise });
    fake.session.bind("sales");
    await fake.call("show_activity", { activity: "working" });
    const result = fake.call("write_answer", { text: "a" });
    await drainMicrotasks();
    assert.ok(fake.requests.some((request) => request.method === "POST" && request.path === answerPath));
    assert.deepEqual(fake.activities(), ["working"]);
    if (outcome === "superseded by work") await fake.call("edit_items", { ids: "a", deltaXPx: 1 });
    if (outcome === "superseded by a read") await fake.call("read_board");
    const errorCode = { refused: "NoPage", "timed out": "JobTimeout" }[outcome];
    if (errorCode) answer.reject(new ToolError(errorCode));
    else answer.resolve(answerReply);
    const done = await result;
    assert.equal(done.isError === true, Boolean(errorCode));
    if (outcome === "queued") assert.match(done.content[0].text, /^queued answer /);
    const laterPosts = {
      accepted: ["waiting"], queued: ["waiting"], refused: [], "timed out": [],
      "superseded by work": ["working"], "superseded by a read": ["reading"],
    };
    await drainMicrotasks();
    assert.deepEqual(fake.activities().slice(1), laterPosts[outcome]);
  });
}

// Spec: SCN-674, FR-1274, FR-1211
test("SCN-674: An Answer succeeds during a drawing", ACTIVITY_TEST_OPTIONS, async (t) => {
  const drawings = [deferredPromise(), deferredPromise()];
  const drawingReply = { status: 200, json: DRAWN };
  t.after(() => {
    for (const drawing of drawings) drawing.resolve(drawingReply);
  });
  let drawCount = 0;
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/sales/draw": () => drawings[drawCount++].promise,
    "POST /v1/boards/sales/answer": () => ({ status: 200, json: { ids: ["a"], x: 1, y: 2 } }),
  });
  const watch = fake.watch();
  const first = fake.call("draw_table", { rows: [["a"]], idPrefix: "first" });
  const second = fake.call("draw_table", { rows: [["b"]], idPrefix: "second" });
  assert.match((await fake.call("write_answer", { text: "a" })).content[0].text, /^ok answer /);
  drawings[1].resolve(drawingReply);
  await second;
  assert.match((await fake.call("write_answer", { text: "b" })).content[0].text, /^ok answer /);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working", "working"]);
  assert.equal(watch.signal(), "working");
  drawings[0].resolve(drawingReply);
  await first;
  assert.deepEqual(watch.signals, ["working"]);
  await answerAliveCheck(fake, watch, "sales");
  assert.deepEqual(fake.activities(), ["working", "working", "waiting"]);
});

test("given overlapping work calls settled in reverse order, when a new Answer is accepted, then it posts waiting", async () => {
  const firstWork = deferredPromise();
  const secondWork = deferredPromise();
  let editCount = 0;
  const fake = activityCaller({ "POST /v1/boards/sales/edit": () => (editCount++ === 0 ? firstWork.promise : secondWork.promise) });
  fake.session.bind("sales");
  const first = fake.call("edit_items", { ids: "a", deltaXPx: 1 });
  const second = fake.call("edit_items", { ids: "b", deltaXPx: 1 });
  secondWork.resolve({ status: 200, json: {} });
  await second;
  firstWork.reject(new ToolError("NoPage"));
  await first;
  await fake.call("write_answer", { text: "a" });
  assert.deepEqual(fake.activities(), ["working", "working", "waiting"]);
});

// Spec: SCN-675, FR-1269
for (const [tool, method, route, format] of [
  ["save_excalidraw", "GET", "excalidraw", "excalidraw"],
  ["export_png", "POST", "export", "png"],
  ["export_svg", "POST", "export", "svg"],
  ["scroll_view", "POST", "scroll"],
]) {
  test(`SCN-675: ${tool} posts working on the requested Board`, async (t) => {
    const operation = `/v1/boards/other/${route}`;
    const svg = `${SVG_ROOT}</svg>`;
    const fake = await watchedActivityCaller(t, {
      [`${method} ${operation}`]: () => ({ status: 200, json: { scene: EXCALIDRAW_SCENE, png: PNG.toString("base64"), svg, openPageCount: 1 } }),
    });
    fake.host.create({ id: "other", title: "Other" });
    await fake.host.open("other");
    const current = fake.watch();
    const watch = fake.watch("other");
    const folder = fs.mkdtempSync(path.join(FOLDER, "activity-export-"));
    const result = await fake.call(tool, { board: "other", ...(format ? { folder } : { focusId: "a" }) });
    const reply = result.content[0].text;
    assert.equal(result.isError, undefined, reply);
    assert.deepEqual(fake.requests.slice(0, 2).map(({ path: requestPath }) => requestPath), ["/v1/boards/other/activity", operation]);
    if (format) {
      const files = fs.readdirSync(folder);
      assert.equal(files.length, 1);
      assert.equal(path.extname(files[0]), `.${format}`);
      const file = path.join(fs.realpathSync(folder), files[0]);
      const contents = { excalidraw: Buffer.from(JSON.stringify(EXCALIDRAW_SCENE)), png: PNG, svg: Buffer.from(svg) };
      assert.ok(reply.includes(`path=${JSON.stringify(file)}`), reply);
      assert.deepEqual(fs.readFileSync(file), contents[format]);
      if (route === "export") assert.equal(fake.requests[1].body.format, format);
    } else {
      assert.equal(reply, "ok scroll openPageCount=1");
    }
    assert.equal(current.signal(), "waiting");
    assert.equal(watch.signal(), "working");
    await answerAliveCheck(fake, watch, "other");
    assert.deepEqual(current.checks, []);
  });
}

// Spec: SCN-675, FR-1270
for (const [tool, args, board, paths, lifecycle] of [
  ["open_board", { board: "alias" }, "other", ["/v1/boards/alias/open", "/v1/boards/other/activity", "/v1/boards/other/activity"]],
  ["create_board", { id: "other", title: "Other" }, "other", ["/v1/boards", "/v1/boards/other/open", "/v1/boards/other/activity", "/v1/boards/other/activity"]],
  ["list_boards", {}, "sales", ["/v1/boards/sales/activity", "/v1/boards"]],
  ["rename_board", { board: "other", newBoardId: "renamed" }, "renamed", ["/v1/boards/other/activity", "/v1/boards/other/rename"]],
  ["archive_board", { board: "other" }, "other", ["/v1/boards/other/activity", "/v1/boards/other/archive"], "Archived"],
  ["unarchive_board", { board: "other" }, "other", ["/v1/boards/other/activity", "/v1/boards/other/unarchive"], "Unloaded"],
  ["delete_board", { board: "other", isDeletionPermitted: true }, "other", ["/v1/boards/other/activity", "/v1/boards/other"], null],
  ["close_board", { board: "other" }, "other", ["/v1/boards/other/activity", "/v1/boards/other/close"], "Unloaded"],
]) {
  test(`SCN-675: ${tool} posts working on the resolved Board`, async (t) => {
    const fake = await watchedActivityCaller(t);
    let watch;
    if (tool === "open_board") {
      fake.host.create({ id: "alias", title: "Other" });
      await fake.host.rename("alias", { id: "other" });
    } else if (tool === "list_boards") {
      watch = fake.watch();
    } else if (tool !== "create_board") {
      fake.host.create({ id: "other", title: "Other" });
      if (tool === "unarchive_board") await fake.host.archive("other");
      else {
        await fake.host.open("other");
        watch = fake.watch("other");
      }
    }

    const result = await fake.call(tool, args);
    assert.equal(result.isError, undefined, result.content[0].text);
    await drainMicrotasks();
    assert.deepEqual(fake.requests.filter((request) => request.path !== "/v1/debug-log").map((request) => request.path), paths);
    const isOpenTool = tool === "open_board" || tool === "create_board";
    assert.deepEqual(fake.activities(), isOpenTool ? ["working", "waiting"] : ["working"]);
    if (isOpenTool) {
      assert.equal(fake.watch(board).signal(), "waiting");
      assert.deepEqual(fake.pendingTimeouts(), []);
    } else if (lifecycle === undefined) {
      watch ??= fake.watch(board);
      assert.equal(watch.signal(), "working");
      await answerAliveCheck(fake, watch, board);
    } else {
      assert.equal(fake.host.lifecycleStateOf(board), lifecycle);
      if (watch) assert.equal(watch.signals[0], "working");
      assert.deepEqual(fake.pendingTimeouts(), []);
      fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
      if (watch) assert.deepEqual(watch.checks, []);
    }
  });
}

// Spec: SCN-687, FR-1270, FR-1281
for (const [tool, args] of [
  ["open_board", { board: "sales" }],
  ["create_board", { id: "sales", title: "Sales" }],
]) {
  for (const outcome of ["succeeds", "fails"]) {
    test(`SCN-687: ${tool} posts waiting when it ${outcome}`, async () => {
      let activitiesAtBrowserOpen;
      const fake = activityCaller({
        "POST /v1/boards/sales/open": () => ({ status: 200, json: openReply({ openPageCount: 0 }) }),
      }, {
        openBrowser() {
          activitiesAtBrowserOpen = fake.activities();
          if (outcome === "fails") throw new ToolError("Internal");
        },
      });

      const result = await fake.call(tool, args);
      await drainMicrotasks();
      assert.equal(result.isError === true, outcome === "fails");
      assert.deepEqual(activitiesAtBrowserOpen, ["working"]);
      assert.deepEqual(fake.activities(), ["working", "waiting"]);
    });
  }
}

// Spec: FR-1281
test("given show_activity supersedes the working post of open_board, when the open settles, then it sends no waiting post", async () => {
  const pageStatus = deferredPromise();
  const fake = activityCaller({
    "POST /v1/boards/sales/open": () => ({ status: 200, json: openReply({ openPageCount: 0, isLoadedBeforeOpen: false }) }),
    "GET /v1/boards/sales/status": () => pageStatus.promise,
  });
  const opened = fake.call("open_board", { board: "sales" });
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working"]);

  const activity = await fake.call("show_activity", { board: "sales", activity: "reading" });
  assert.match(activity.content[0].text, /^ok activity=reading signal=reading/);
  pageStatus.resolve({ status: 200, json: { openPageCount: 1 } });
  assert.match((await opened).content[0].text, /^ok open /);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working", "reading"]);
});

// Spec: FR-1281
test("given an edit is still running when open_board settles with the current working post, then the open sends no waiting post", async () => {
  const editReply = deferredPromise();
  const pageStatus = deferredPromise();
  const fake = activityCaller({
    "POST /v1/boards/sales/edit": () => editReply.promise,
    "POST /v1/boards/sales/open": () => ({ status: 200, json: openReply({ openPageCount: 0, isLoadedBeforeOpen: false }) }),
    "GET /v1/boards/sales/status": () => pageStatus.promise,
  });

  const edited = fake.call("edit_items", { board: "sales", ids: "a", deltaXPx: 1 });
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working"]);

  const opened = fake.call("open_board", { board: "sales" });
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working", "working"]);
  pageStatus.resolve({ status: 200, json: { openPageCount: 1 } });
  assert.match((await opened).content[0].text, /^ok open /);
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["working", "working"]);

  editReply.resolve({ status: 200, json: DRAWN });
  assert.match((await edited).content[0].text, /^ok opId=/);
});

// Spec: SCN-675, FR-1271
test("SCN-675: read_status leaves the activity and its deadlines alone", async (t) => {
  const fake = await watchedActivityCaller(t);
  const watch = fake.watch();
  for (const signal of ["waiting", "reading", "working"]) {
    await fake.call("show_activity", { activity: signal });
    const posts = fake.activities();
    const deadlines = fake.pendingTimeouts();
    assert.match((await fake.call("read_status")).content[0].text, new RegExp(`\\bsignal=${signal}\\b`));
    assert.deepEqual(fake.activities(), posts);
    assert.deepEqual(fake.pendingTimeouts(), deadlines);
  }
  await answerAliveCheck(fake, watch, "sales");
});

// Spec: SCN-680, FR-1207, FR-1211, FR-1271
test("SCN-680: The Agent waits for a reply from the Person", async (t) => {
  const fake = await watchedActivityCaller(t);
  const watch = fake.watch();
  await fake.call("show_activity", { activity: "working" });
  fake.advance(ALIVE_CHECK_AFTER_MS);
  assert.equal(watch.checks.length, 1);
  assert.equal((await fake.call("show_activity", { board: watch.checks[0].board, activity: "working" })).content[0].text,
    "ok activity=working signal=working");
  await answerAliveCheck(fake, watch, "sales");
  assert.match((await fake.call("read_status")).content[0].text, /\bsignal=waiting\b/);
  fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(watch.checks.length, 2);
  assert.deepEqual(fake.pendingTimeouts(), []);
  assert.deepEqual(watch.signals, ["working", "waiting"]);
});

test("given an unknown tool or invalid schema arguments, when the call is refused, then it sends no activity", async () => {
  const fake = activityCaller();
  fake.session.bind("sales");
  for (const [name, args] of [["unknown_tool", {}], ["find_cell_at", { x: 0 }], ["show_activity", { activity: "sleeping" }]]) {
    assert.equal((await fake.call(name, args)).isError, true);
  }
  assert.deepEqual(fake.requests, []);
});

// Spec: SCN-574, SCN-678, FR-1276, NFR-39
for (const outcome of ["settles", "times out"]) {
  test(`SCN-678: The read does not wait and the shared sender advances when the read post ${outcome}`, ACTIVITY_TEST_OPTIONS, async (t) => {
    const reading = deferredPromise();
    const readingReply = { status: 200, json: { board: "sales", sendCount: 4 } };
    t.after(() => reading.resolve(readingReply));
    const fake = activityCaller({
      "POST /v1/boards/sales/activity": ({ body, timeoutMs }, clock) => {
        if (body.activity === "reading") {
          assert.equal(timeoutMs, 2000);
          if (outcome === "times out") clock.setTimeout(() => reading.reject(new ToolError("JobTimeout")), timeoutMs);
          return reading.promise;
        }
        return { status: 200, json: { board: "sales", signal: "waiting", sendCount: 4 } };
      },
      "GET /v1/boards/sales/board": () => ({ status: 200, json: { board: "sales", items: [], sendCount: 4 } }),
    });
    fake.session.bind("sales");
    fake.session.noteReply("sales", 2);
    assert.match((await fake.call("read_board")).content[0].text, /\nunreadSendCount=2$/);
    const waiting = fake.call("show_activity", { activity: "waiting" });
    assert.deepEqual(fake.activities(), ["reading"]);
    fake.advance(1999);
    await drainMicrotasks();
    assert.deepEqual(fake.activities(), ["reading"]);
    if (outcome === "settles") reading.resolve(readingReply);
    else fake.advance(1);
    assert.equal((await waiting).content[0].text, "ok activity=waiting signal=waiting\nunreadSendCount=2");
    fake.advance(3000);
    await drainMicrotasks();
    assert.deepEqual(fake.activities(), ["reading", "waiting"]);
    assert.equal(fake.logged.length, outcome === "times out" ? 1 : 0);
  });
}

// Spec: FR-1113, FR-1271
for (const renameSource of ["explicit rename", "learned redirect"]) {
  test(`given an ${renameSource === "explicit rename" ? "explicit rename" : "observed redirect"}, status on the old Board ID preserves the read hold`, async (t) => {
    const fake = await watchedActivityCaller(t);
    if (renameSource === "explicit rename") {
      assert.match((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).content[0].text, /^ok rename /);
    } else {
      await fake.host.rename("sales", { id: "renamed" });
      assert.match((await fake.call("read_status", { board: "sales" })).content[0].text, /\bboard=renamed\b/);
    }
    const watch = fake.watch("renamed");
    assert.equal((await fake.call("read_board", { board: "renamed" })).isError, undefined);
    fake.advance(2999);
    assert.match((await fake.call("read_status", { board: "sales" })).content[0].text, /\bsignal=reading\b/);
    fake.advance(1);
    assert.deepEqual(watch.signals, ["reading", "working"]);
  });
}

// Spec: FR-207, FR-1276, IMPS-723
test("a late show_activity reply returns its Signal and preserves the Board rename", ACTIVITY_TEST_OPTIONS, async (t) => {
  const postStarted = deferredPromise();
  const latePost = deferredPromise();
  const formerBoardReply = { status: 200, json: { board: "sales", signal: "reading" } };
  t.after(() => latePost.resolve(formerBoardReply));
  const fake = activityCaller({
    "POST /v1/boards/sales/activity": ({ body }) => {
      if (body.activity !== "waiting") return { status: 200, json: { signal: body.activity } };
      postStarted.resolve();
      return latePost.promise;
    },
    "POST /v1/boards/sales/rename": () => ({ status: 200, json: { id: "renamed", board: "renamed", oldBoardId: "sales" } }),
  });

  const waiting = fake.call("show_activity", { board: "sales", activity: "waiting" });
  await postStarted.promise;
  assert.match((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).content[0].text, /^ok rename board=renamed\b/);
  latePost.resolve(formerBoardReply);
  assert.equal((await waiting).content[0].text, "ok activity=waiting signal=reading");

  const reading = await fake.call("show_activity", { board: "sales", activity: "reading" });
  assert.equal(reading.content[0].text, "ok activity=reading signal=reading");
  assert.equal(fake.requests.filter(isActivityRequest).at(-1).path, "/v1/boards/renamed/activity");
});

test("given a known redirect, creating a Board with its former ID makes the ID independent", async () => {
  const fake = activityCaller({
    "POST /v1/boards/sales/rename": () => ({ status: 200, json: { id: "renamed", board: "renamed", oldBoardId: "sales" } }),
    "POST /v1/boards/sales/open": () => ({ status: 200, json: openReply({ board: "sales" }) }),
    "GET /v1/boards/renamed/board": () => ({ status: 200, json: { board: "renamed", items: [] } }),
  });
  await fake.call("rename_board", { board: "sales", newBoardId: "renamed" });
  await fake.call("read_board", { board: "renamed" });
  assert.match((await fake.call("create_board", { id: "sales", title: "Independent" })).content[0].text, /\bisCreated=true\b/);
  await fake.call("edit_items", { board: "sales", ids: "a", deltaXPx: 1 });
  fake.advance(3000);
  assert.deepEqual(fake.requests.filter(isActivityRequest).slice(1).map(({ path: requestPath, body }) => [requestPath, body.activity]), [
    ["/v1/boards/renamed/activity", "reading"],
    ["/v1/boards/sales/activity", "working"],
    ["/v1/boards/sales/activity", "waiting"],
    ["/v1/boards/sales/activity", "working"],
    ["/v1/boards/renamed/activity", "working"],
  ]);
});

// Spec: FR-207, FR-1269, FR-1274
test("given two renames through the original ID, work through the intermediate ID keeps the drawing active", ACTIVITY_TEST_OPTIONS, async (t) => {
  const drawing = deferredPromise();
  const drawingReply = { status: 200, json: DRAWN };
  t.after(() => drawing.resolve(drawingReply));
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/current/draw": () => drawing.promise,
    "POST /v1/boards/renamed/scroll": () => ({ status: 200, json: { board: "current", oldBoardId: "renamed", openPageCount: 1 } }),
    "POST /v1/boards/current/answer": () => ({ status: 202, json: { board: "current" } }),
  });
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).isError, undefined);
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "current" })).isError, undefined);
  const watch = fake.watch("current");
  const drawn = fake.call("draw_table", { board: "current", rows: [["a"]], idPrefix: "table" });
  assert.match((await fake.call("scroll_view", { board: "renamed", focusId: "a" })).content[0].text, /^ok scroll /);
  assert.match((await fake.call("write_answer", { board: "current", text: "a" })).content[0].text, /^queued answer /);
  await drainMicrotasks();
  assert.equal(watch.signal(), "working");
  assert.equal(fake.requests.filter(isActivityRequest).at(-1).path, "/v1/boards/current/activity");
  drawing.resolve(drawingReply);
  assert.equal((await drawn).isError, undefined);
});

// Spec: FR-207, FR-1113, FR-1271
test("given a rename back through the original ID, status through the intermediate ID preserves the read hold", async (t) => {
  const fake = await watchedActivityCaller(t);
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).isError, undefined);
  await drainMicrotasks();
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "sales" })).isError, undefined);
  const watch = fake.watch();
  assert.equal((await fake.call("read_board", { board: "sales" })).isError, undefined);
  fake.advance(2999);
  assert.match((await fake.call("read_status", { board: "renamed" })).content[0].text, /\bboard=sales\b.*\bsignal=reading\b/);
  fake.advance(1);
  await drainMicrotasks();
  assert.deepEqual(watch.signals, ["reading", "working"]);
  assert.equal(fake.session.currentBoardId(), "sales");
});

// Spec: FR-207, FR-418, FR-713
test("given a deleted Board and a replacement at its last ID, activity through the former ID leaves the replacement working", ACTIVITY_TEST_OPTIONS, async (t) => {
  const drawing = deferredPromise();
  const drawingReply = { status: 200, json: DRAWN };
  t.after(() => drawing.resolve(drawingReply));
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/renamed/draw": () => drawing.promise,
  });
  fake.host.create({ id: "other", title: "Other" });
  await fake.host.open("other");
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).isError, undefined);
  assert.equal((await fake.call("delete_board", { board: "renamed", isDeletionPermitted: true })).isError, undefined);
  assert.equal(fake.host.resolve("sales"), null);
  assert.equal((await fake.call("create_board", { id: "renamed", title: "Replacement" })).isError, undefined);
  const watch = fake.watch("renamed");
  const drawn = fake.call("draw_table", { board: "renamed", rows: [["a"]], idPrefix: "table" });
  assert.match((await fake.call("show_activity", { board: "sales", activity: "waiting" })).content[0].text, /^UnknownBoard\n/);
  assert.equal(watch.signal(), "working");
  drawing.resolve(drawingReply);
  assert.equal((await drawn).isError, undefined);
});

// Spec: FR-039, FR-1113, FR-1274
for (const outcome of ["current post", "newer work post", "promoted read"]) {
  test(`given an Answer through a former Board ID, its reply discovers the rename (${outcome})`, ACTIVITY_TEST_OPTIONS, async (t) => {
    const answer = deferredPromise();
    const answerReply = { status: 202, json: { board: "renamed", oldBoardId: "sales" } };
    t.after(() => answer.resolve(answerReply));
    const fake = await watchedActivityCaller(t, {
      "POST /v1/boards/sales/answer": () => answer.promise,
      "POST /v1/boards/renamed/scroll": () => ({ status: 200, json: { board: "renamed", openPageCount: 1 } }),
    });
    await fake.host.rename("sales", { id: "renamed" });
    const watch = fake.watch("renamed");
    const scroll = () => fake.call("scroll_view", { board: "renamed", focusId: "a" });
    if (outcome === "promoted read") {
      assert.equal((await fake.call("read_board", { board: "renamed" })).isError, undefined);
    } else {
      assert.equal((await scroll()).isError, undefined);
    }
    const answered = fake.call("write_answer", { board: "sales", text: "a" });
    if (outcome === "newer work post") assert.equal((await scroll()).isError, undefined);
    if (outcome === "promoted read") fake.advance(3000);
    await drainMicrotasks();
    assert.equal(watch.signal(), "working");

    answer.resolve(answerReply);
    assert.match((await answered).content[0].text, /^queued answer /);
    await drainMicrotasks();
    assert.equal(watch.signal(), outcome === "newer work post" ? "working" : "waiting");
  });
}

// Spec: FR-039, FR-1274
test("given a drawing on the renamed Board, a queued Answer through its former ID leaves the Signal working", async (t) => {
  const drawing = deferredPromise();
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/renamed/draw": () => drawing.promise,
    "POST /v1/boards/sales/answer": () => ({ status: 202, json: { board: "renamed", oldBoardId: "sales" } }),
  });
  assert.match((await fake.call("rename_board", { board: "sales", newBoardId: "renamed" })).content[0].text, /^ok rename /);
  const watch = fake.watch("renamed");
  const drawn = fake.call("draw_table", { board: "renamed", rows: [["a"]], idPrefix: "table" });
  assert.match((await fake.call("write_answer", { board: "sales", text: "a" })).content[0].text, /^queued answer /);
  assert.deepEqual(fake.activities(), ["working", "working"]);
  assert.equal(watch.signal(), "working");
  drawing.resolve({ status: 200, json: DRAWN });
  await drawn;
  await answerAliveCheck(fake, watch, "renamed");
});

// Spec: FR-1270, FR-1281
test("given a close during an open, the successful open posts working then waiting on the reloaded Board", async (t) => {
  const opening = deferredPromise();
  const openArrived = deferredPromise();
  const fake = await watchedActivityCaller(t, {
    "POST /v1/boards/sales/open": async () => {
      openArrived.resolve();
      await opening.promise;
      return { status: 200, json: { ...(await fake.host.open("sales")), board: "sales" } };
    },
  });
  fake.host.create({ id: "other", title: "Other" });
  await fake.host.open("other");
  const original = fake.host.sessionFor("sales");
  const opened = fake.call("open_board", { board: "sales" });
  await openArrived.promise;
  assert.match((await fake.call("close_board", { board: "sales" })).content[0].text, /^ok close /);
  opening.resolve();
  assert.match((await opened).content[0].text, /^ok open /);
  assert.notEqual(fake.host.sessionFor("sales"), original);
  await drainMicrotasks();
  assert.deepEqual(fake.activities().slice(-2), ["working", "waiting"]);
  assert.equal(fake.watch().signal(), "waiting");
});

// Spec: FR-1276
test("given a pending activity when a Board closes, its next sender waits and queued posts are discarded", ACTIVITY_TEST_OPTIONS, async (t) => {
  const outstanding = deferredPromise();
  const waitingReply = { status: 200, json: { board: "sales", signal: "waiting" } };
  t.after(() => outstanding.resolve(waitingReply));
  const fake = activityCaller({
    "POST /v1/boards/sales/answer": () => ({ status: 202, json: { board: "sales" } }),
    "POST /v1/boards/sales/open": () => ({ status: 200, json: openReply({ board: "sales" }) }),
    "POST /v1/boards/sales/activity": ({ body }) => body.activity === "waiting"
      ? outstanding.promise
      : { status: 200, json: { board: "sales", signal: body.activity } },
  });
  fake.session.bind("sales");
  assert.match((await fake.call("write_answer", { text: "a" })).content[0].text, /^queued answer /);
  const discarded = fake.call("show_activity", { activity: "reading" });
  assert.match((await fake.call("close_board")).content[0].text, /^ok close /);
  assert.match((await discarded).content[0].text, /^BoardNotLoaded/);
  assert.match((await fake.call("open_board", { board: "sales" })).content[0].text, /^ok open /);
  assert.deepEqual(fake.activities(), ["waiting"]);

  const working = fake.call("show_activity", { activity: "working" });
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["waiting"]);
  outstanding.resolve(waitingReply);
  assert.equal((await working).content[0].text, "ok activity=working signal=working");
  assert.deepEqual(fake.activities(), ["waiting", "working", "waiting", "working"]);
});

// Spec: FR-1276
test("given a failed automatic post and a throwing logger, the sender delivers the queued explicit post", ACTIVITY_TEST_OPTIONS, async (t) => {
  const reading = deferredPromise();
  t.after(() => reading.resolve({ status: 200, json: { board: "sales", signal: "reading" } }));
  let logCount = 0;
  const fake = activityCaller({
    "POST /v1/boards/sales/activity": ({ body }) => body.activity === "reading"
      ? reading.promise
      : { status: 200, json: { board: "sales", signal: body.activity } },
  }, { log: () => {
    logCount += 1;
    throw new Error("diagnostic sink failed");
  } });
  fake.session.bind("sales");
  assert.match((await fake.call("read_board")).content[0].text, /^itemCount=0 /);
  const waiting = fake.call("show_activity", { activity: "waiting" });
  await drainMicrotasks();
  assert.deepEqual(fake.activities(), ["reading"]);
  reading.reject(new ToolError("JobTimeout"));
  assert.equal((await waiting).content[0].text, "ok activity=waiting signal=waiting");
  assert.deepEqual(fake.activities(), ["reading", "waiting"]);
  assert.equal(logCount, 1);
});

// Spec: FR-292, IMPS-355
test("given a completed read, a rejected debug log settles even when its diagnostic sink throws", async (t) => {
  const debugLog = deferredPromise();
  t.after(() => debugLog.resolve({ status: 200, json: {} }));
  const diagnostics = [];
  const fake = activityCaller({
    "POST /v1/debug-log": () => debugLog.promise,
  }, { log: (line) => {
    diagnostics.push(line);
    throw new Error("diagnostic sink failed");
  } });
  fake.session.bind("sales");
  assert.match((await fake.call("read_board")).content[0].text, /^itemCount=0 /);
  debugLog.reject(new ToolError("Internal"));
  await drainMicrotasks();
  assert.deepEqual(diagnostics, ["the debug log of read_board was not written: Internal"]);
  fake.advance(3000);
  assert.deepEqual(fake.activities(), ["reading", "working"]);
});

// Spec: FR-1271, FR-1275
for (const [tool, args, route, errorCode] of [
  ["read_status", {}, "GET /v1/boards/former/status", "UnknownBoard"],
  ["write_answer", { text: "a" }, "POST /v1/boards/former/answer", "NoPage"],
]) {
  test(`given a failed ${tool} on a separate ID, a later redirect preserves the active Board machine`, async () => {
    let redirects = false;
    const fake = activityCaller({
      [route]: () => {
        if (!redirects) throw new ToolError(errorCode);
        return { status: 200, json: { board: "sales", oldBoardId: "former" } };
      },
      "GET /v1/boards/former/status": () => {
        if (!redirects) throw new ToolError("UnknownBoard");
        return { status: 200, json: { board: "sales", oldBoardId: "former" } };
      },
    });
    assert.match((await fake.call(tool, { ...args, board: "former" })).content[0].text, new RegExp(`^${errorCode}`));
    assert.deepEqual(fake.activities(), []);
    await fake.call("read_board", { board: "sales" });
    redirects = true;
    assert.match((await fake.call("read_status", { board: "former" })).content[0].text, /\bboard=sales\b/);
    fake.advance(3000);
    assert.deepEqual(fake.activities(), ["reading", "working"]);
  });
}

test("given a first read of an unknown Board, its error reply leaves no read hold", async () => {
  const fake = activityCaller({
    "GET /v1/boards/unknown/board": () => { throw new ToolError("UnknownBoard"); },
    "POST /v1/boards/unknown/activity": () => { throw new ToolError("UnknownBoard"); },
  });
  assert.match((await fake.call("read_board", { board: "unknown" })).content[0].text, /^UnknownBoard/);
  assert.deepEqual(fake.pendingTimeouts(), []);
  fake.advance(3000);
  assert.deepEqual(fake.activities(), ["reading"]);
});

// Summary: startAnswerFake shall start a fake whose answer of "sales" replies at 1,2, for the bound Board "sales" with the newest read Message "newest".
// @purity non-pure
async function startAnswerFake(t) {
  const fake = await startFake(t, { "POST /v1/boards/sales/answer": { ids: ["a1"], x: 1, y: 2 } });
  fake.session.bind("sales");
  fake.session.markRead("sales", null, "newest");
  return fake;
}

// Spec: FR-1117, IMPS-680
test("given no answeredId, when write_answer runs, then the body holds the newest Message read as answeredId", async (t) => {
  const fake = await startAnswerFake(t);
  await fake.call("write_answer", { text: "a" });
  assert.deepEqual(fake.last().body, { text: "a", answeredId: "newest" });
});

// Spec: SCN-577, UC-11.OK, FR-1117, FR-1118, IMPS-680
test("SCN-577: An answeredId which no text has - write_answer passes the answeredId of the Agent in place of the newest Message", async (t) => {
  const fake = await startAnswerFake(t);
  await fake.call("write_answer", { text: "a", answeredId: "older" });
  assert.deepEqual(fake.last().body, { text: "a", answeredId: "older" });
});

// Spec: FR-1117, FR-120, IMPS-680
test("given answeredId and at, when write_answer runs, then the body holds at and no answeredId", async (t) => {
  const fake = await startAnswerFake(t);
  await fake.call("write_answer", { text: "a", answeredId: "older", at: { x: 5, y: 6 } });
  assert.deepEqual(fake.last().body, { text: "a", at: { x: 5, y: 6 } });
});

// Spec: FR-141, IMPS-189
test("given an answeredId of 65 letters, when write_answer runs, then InvalidArguments refuses it", async (t) => {
  const fake = await startAnswerFake(t);
  assert.match((await fake.call("write_answer", { text: "a", answeredId: "x".repeat(65) })).text, /^InvalidArguments field=answeredId /);
});

// Spec: SCN-589, UC-17.OK, FR-1131, FR-1132, IMPS-692
test("SCN-589: The reply of an undo names the Items", async (t) => {
  const ids = Array.from({ length: 14 }, (_, i) => `item-${i}`);
  const fake = await startFake(t, { "POST /v1/boards/sales/undo": { opId: 4, opKind: "delete", restoredCount: 14, ids, labelCount: 3 } });
  fake.session.bind("sales");
  const { text } = await fake.call("undo_operation");
  assert.equal(text, `ok undo opId=4 opKind=delete restoredCount=14 ids=${ids.slice(0, 10).join(",")} unlistedItemCount=4 labelCount=3`);
  assert.ok(text.length <= 200, `${text.length}`);
});

// Spec: FR-1131, NFR-015
test("given 10 ids of 64 letters that came back, when undo_operation replies, then the reply stays in 200 characters and ends with unlistedItemCount", async (t) => {
  const long = Array.from({ length: 10 }, (_, i) => `${i}`.padStart(64, "z"));
  const fake = await startFake(t, { "POST /v1/boards/sales/undo": { opId: 4, opKind: "edit", restoredCount: 10, ids: long } });
  const cut = (await fake.call("undo_operation", { board: "sales" })).text;
  assert.ok(cut.length <= 200 && /unlistedItemCount=\d+$/.test(cut), cut);
});

// Spec: FR-1131, R-311
test("given a Board Server reply with 10 ids and unlistedItemCount 4, when undo_operation replies, then unlistedItemCount counts the 4 Items", async (t) => {
  const ids = Array.from({ length: 10 }, (_, i) => `item-${i}`);
  const fake = await startFake(t, { "POST /v1/boards/sales/undo": { opId: 4, opKind: "delete", restoredCount: 14, ids, unlistedItemCount: 4, labelCount: 0 } });
  const { text } = await fake.call("undo_operation", { board: "sales" });
  assert.equal(text, `ok undo opId=4 opKind=delete restoredCount=14 ids=${ids.join(",")} unlistedItemCount=4`);
});

// Summary: startArrangeFake shall start a fake whose arrange of "sales" moved 3 Items into a box of 1600 x 900, for the bound Board "sales".
// @purity non-pure
async function startArrangeFake(t) {
  const fake = await startFake(t, { "POST /v1/boards/sales/arrange": { opId: 5, ids: ["a", "b", "c"], x: 0, y: 10, width: 1600, height: 900 } });
  fake.session.bind("sales");
  return fake;
}

// Spec: SCN-586, UC-14.OK, FR-1127, FR-1128, IMPS-698, R-306
test("SCN-586: A Board for a wide slide - arrange_figures posts aspectRatio, figures, and gapPx, and replies as an edit with the box", async (t) => {
  const fake = await startArrangeFake(t);
  assert.equal((await fake.call("arrange_figures", { aspectRatio: "16:9", figures: ["fig-1", "fig-2"], gapPx: 40 })).text, "ok opId=5 opKind=edit editedCount=3 box=0,10,1600,900");
  assert.deepEqual(fake.last().body, { aspectRatio: "16:9", figures: ["fig-1", "fig-2"], gapPx: 40 });
});

// Spec: FR-1127, IMPS-698
test("given only aspectRatio, when arrange_figures runs, then the body holds only aspectRatio", async (t) => {
  const fake = await startArrangeFake(t);
  await fake.call("arrange_figures", { aspectRatio: "4:3" });
  assert.deepEqual(fake.last().body, { aspectRatio: "4:3" });
});

// Spec: FR-1127, FR-141
test("given a wrong aspectRatio, none, or a figure that is no figure id, when arrange_figures runs, then it is refused before an arrange request", async (t) => {
  const fake = await startArrangeFake(t);
  const before = fake.toolRequests().length;
  for (const args of [{ aspectRatio: "16x9" }, { aspectRatio: "0:9" }, {}, { aspectRatio: "1:1", figures: ["a"] }]) assert.equal((await fake.call("arrange_figures", args)).isError, true, JSON.stringify(args));
  assert.equal(fake.toolRequests().length, before);
});

// Spec: FR-1130
test("given 2001 ids in the short form, when edit_items runs, then InvalidArguments asks for 1 to 2000 ids", async (t) => {
  const fake = await startArrangeFake(t);
  const many = Array.from({ length: 2001 }, (_, i) => `i${i}`).join(",");
  assert.match((await fake.call("edit_items", { ids: many, deltaXPx: 1 })).text, /^InvalidArguments field=ids "give 1 to 2000 ids"/);
});

// Summary: startScrollFake shall start a fake whose scroll of "sales" reaches 2 Pages, for the bound Board "sales".
// @purity non-pure
async function startScrollFake(t) {
  const fake = await startFake(t, { "POST /v1/boards/sales/scroll": { openPageCount: 2 } });
  fake.session.bind("sales");
  return fake;
}

// Spec: SCN-599, UC-11.OK, UC-13.OK, FR-1143, IMPS-700
test("SCN-599: The Agent shows a figure to the Person", async (t) => {
  const fake = await startScrollFake(t);
  assert.equal((await fake.call("scroll_view", { figure: "fig-3" })).text, "ok scroll openPageCount=2");
  assert.deepEqual(fake.last().body, { figure: "fig-3" });
});

// Spec: FR-1143, IMPS-700
test("given a region, when scroll_view runs, then the body holds only the region", async (t) => {
  const fake = await startScrollFake(t);
  await fake.call("scroll_view", { region: { x: 1, y: 2, width: 3, height: 4 } });
  assert.deepEqual(fake.last().body, { region: { x: 1, y: 2, width: 3, height: 4 } });
});

// Spec: FR-1144
test("given none or two of focusId, figure, and region, or a wrong figure id, when scroll_view runs, then InvalidArguments refuses it before a scroll request", async (t) => {
  const fake = await startScrollFake(t);
  const before = fake.toolRequests().length;
  assert.match((await fake.call("scroll_view", {})).text, /^InvalidArguments field=focusId "give exactly one of focusId, figure, and region"/);
  assert.match((await fake.call("scroll_view", { focusId: "a", figure: "fig-1" })).text, /^InvalidArguments field=figure /);
  assert.match((await fake.call("scroll_view", { figure: "f1" })).text, /^InvalidArguments field=figure /);
  assert.equal(fake.toolRequests().length, before);
});

// Summary: startShiftedMermaidFake shall start a fake whose Mermaid drawing of "sales" moved to free space from 10,20, for the bound Board "sales".
// @purity non-pure
async function startShiftedMermaidFake(t) {
  const fake = await startFake(t, { "POST /v1/boards/sales/mermaid": { ...DRAWN, isShiftedToFreeSpace: true, requestedPoint: { x: 10, y: 20 } } });
  fake.session.bind("sales");
  return fake;
}

// Spec: SCN-698, UC-13.OK, FR-1289, IMPS-780
test("SCN-698: A Mermaid Job timeout tells the Agent how to recover before retrying", async (t) => {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/mermaid": { status: 504, body: { errorCode: "JobTimeout", problemText: "the page did not finish job 1" } },
  });
  fake.session.bind("sales");
  const result = await fake.call("draw_mermaid", { source: "graph LR; A-->B" });
  assert.equal(result.isError, true);
  assert.match(result.text, /^JobTimeout[^\n]*\nnext: .*bring the board tab to the front.*read_status.*check the board/);
  assert.match(result.text, /Try once more only if the queue is empty and the result is missing.*reload the board page/);
  assert.equal(fake.toolRequests().length, 1);
});

// Spec: SCN-597, UC-13.OK, FR-1141, FR-1142, IMPS-697
test("SCN-597: The font of a Mermaid drawing - draw_mermaid passes font only when given", async (t) => {
  const fake = await startShiftedMermaidFake(t);
  await fake.call("draw_mermaid", { source: "graph LR\n A --> B", font: "normal", at: { x: 10, y: 20 } });
  assert.deepEqual(fake.last().body, { source: "graph LR\n A --> B", font: "normal", at: { x: 10, y: 20 } });
  await fake.call("draw_mermaid", { source: "graph LR\n A --> B" });
  assert.deepEqual(fake.last().body, { source: "graph LR\n A --> B" });
});

// Spec: FR-1141, FR-141
test("given the font serif, when draw_mermaid runs, then InvalidArguments refuses it", async (t) => {
  const fake = await startShiftedMermaidFake(t);
  assert.match((await fake.call("draw_mermaid", { source: "graph LR", font: "serif" })).text, /^InvalidArguments field=font /);
});

// Spec: SCN-593, UC-13.OK, FR-1135, FR-1136
test("SCN-593: The reply for a Mermaid drawing shifted to free space gives the requested point and overlapCount=0", async (t) => {
  const fake = await startShiftedMermaidFake(t);
  const { text } = await fake.call("draw_mermaid", { source: "graph LR\n A --> B", font: "normal", at: { x: 10, y: 20 } });
  assert.equal(text, "ok opId=7 opKind=mermaid figure=fig-7 elementCount=2 box=1,2,3,4 isShiftedToFreeSpace=true requestedPoint=10,20 ids=a,b overlapCount=0");
});

const RENAMED_DATA_DIR = "renamed: GRWB_DATA_DIR is now GRWB_DATA_ROOT";

// Summary: startFormerNameFake shall start a fake with an open, a read, and a delete that needs a permission, with the renamed lines `renamedLines` of the settings.
// @purity non-pure
async function startFormerNameFake(t, renamedLines = []) {
  return startFake(t, {
    "POST /v1/boards/sales/open": openReply({ watcherName: "x" }),
    "POST /v1/boards/sales/activity": {},
    "GET /v1/boards/sales/board": { items: [{ id: "a", type: "text", text: "x", isByClaude: true }] },
    "POST /v1/boards/sales/delete-items": { status: 409, body: { errorCode: "PermissionNeeded", itemsToDeleteCount: 30 } },
  }, { config: { renamedLines } });
}

// Spec: SCN-442, UC-11.OK, FR-1016, FR-1017, IMPS-563, IMPS-564
test("SCN-442: A former name of a tool input", async (t) => {
  const fake = await startFormerNameFake(t);
  // Why: `isLanMode` takes only true (ADR-57); with LAN mode on, the call starts nothing for LAN mode.
  fake.state.status = { ...fake.state.status, isLanMode: true };
  const opened = (await fake.call("open_board", { board: "sales", lan: true })).text;
  assert.ok(opened.endsWith("\nrenamed: lan is now isLanMode"), opened);
  fake.state.sendCount = 1;
  const rows = (await fake.call("read_board", { fields: ["id", "byClaude"], page: 1 })).text;
  assert.match(rows, /\nid\tisByClaude\na\ttrue\nrenamed: page is now partNumber\nrenamed: byClaude is now isByClaude\nunreadSendCount=1$/);
});

// Spec: SCN-444, UC-1.OK, FR-1016, FR-1017, IMPS-564, IMPS-565
test("SCN-444: A former flag or environment variable - the reply of open_board tells GRWB_DATA_DIR as the last renamed line", async (t) => {
  const fake = await startFormerNameFake(t, [RENAMED_DATA_DIR]);
  fake.state.status = { ...fake.state.status, isLanMode: true };
  const opened = (await fake.call("open_board", { board: "sales", lan: true })).text;
  assert.ok(opened.endsWith(`\nrenamed: lan is now isLanMode\n${RENAMED_DATA_DIR}`), opened);
});

// Spec: SCN-443, UC-16.RJ1, GL-9, FR-1018, IMPS-563
test("SCN-443: A former name and the new name in one call", async (t) => {
  const fake = await startFormerNameFake(t);
  await fake.call("open_board", { board: "sales" });
  fake.state.sendCount = 1;
  const refused = await fake.call("delete_items", { deletesAllItems: true, confirm: true, isDeletionPermitted: false });
  assert.match(refused.text, /^PermissionNeeded itemsToDeleteCount=30\nnext: .*\nrenamed: confirm is now isDeletionPermitted\nunreadSendCount=1$/);
  assert.deepEqual(fake.last().body, { deletesAllItems: true }, "the new name wins, so no permission goes out");
});

// Spec: FR-1016, FR-141
test("given the former input lan, when create_board runs, then InvalidArguments refuses it, because 0.7.x had no create_board", async (t) => {
  const fake = await startFormerNameFake(t);
  assert.match((await fake.call("create_board", { id: "sales", title: "T", lan: true })).text, /^InvalidArguments field=lan /);
});

// Summary: lineItem shall return a line Item `id` from x,y by dx,dy with no text.
// @purity pure
function lineItem(id, x, y, dx, dy) {
  return { id, type: "line", x, y, width: dx, height: dy, points: [[0, 0], [dx, dy]], text: null };
}

// Summary: startStatusFake shall start a fake of a Server of version 9.9.8 with the status `status.current` and a Board of one table cell t1-r1c1.
// @purity non-pure
async function startStatusFake(t) {
  const status = { current: { title: "T", openPageCount: 1, watchers: { count: 0, names: [] }, queueLength: 0, unsentChangeCount: 2, itemCount: 4, undoCount: 1, signal: "unwatched", isLoaded: true } };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/status": () => status.current,
    "GET /v1/boards/sales/board": { items: [lineItem("t1-h0", 0, 0, 100, 0), lineItem("t1-h1", 0, 50, 100, 0), lineItem("t1-v0", 0, 0, 0, 50), lineItem("t1-v1", 100, 0, 0, 50)] },
  }, { version: "9.9.8" });
  fake.session.bind("sales");
  return { fake, status };
}

// Spec: FR-726, FR-970
test("given a running Board of another plugin version, when read_status runs, then the line tells the Board and that the session needs a restart", async (t) => {
  const { fake } = await startStatusFake(t);
  assert.equal((await fake.call("read_status")).text, "boardState=running board=sales title=\"T\" version=9.9.8 isLanMode=false openPageCount=1 watcherCount=0 queueLength=0 unsentChangeCount=2 itemCount=4 undoCount=1 signal=unwatched pluginVersion=9.9.9 isSessionRestartNeeded=true");
});

// Spec: FR-970
test("given an Unloaded Board, when read_status runs, then the line says boardState=unloaded", async (t) => {
  const { fake, status } = await startStatusFake(t);
  status.current = { ...status.current, isLoaded: false };
  assert.match((await fake.call("read_status")).text, /^boardState=unloaded /);
});

// Spec: FR-185, FR-604, IMPS-217
test("given a point inside the table t1, when find_cell_at runs, then the reply names the cell, its row and column, and its box", async (t) => {
  const { fake } = await startStatusFake(t);
  assert.equal((await fake.call("find_cell_at", { x: 10, y: 10 })).text, "ok cell=t1-r1c1 table=t1 row=1 column=1 hasTextItem=false box=0,0,100,50");
});

// Spec: FR-605
test("given a point on the right edge of the table, when find_cell_at runs, then the reply is isInTable=false", async (t) => {
  const { fake } = await startStatusFake(t);
  assert.equal((await fake.call("find_cell_at", { x: 100, y: 10 })).text, "ok isInTable=false");
});

// Spec: FR-621, FR-256
test("given a region of width 0, read_board returns InvalidRegion and leaves the Board waiting", async (t) => {
  const fake = await watchedActivityCaller(t);
  const watch = fake.watch();
  const result = await fake.call("read_board", { region: { x: 0, y: 0, width: 0, height: 5 } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^InvalidRegion /);
  fake.advance(3000);
  assert.deepEqual(fake.activities(), []);
  assert.deepEqual(fake.pendingTimeouts(), []);
  assert.equal(watch.signal(), "waiting");
});

// Spec: IMPS-228
test("given partNumber 2 of a Board of one part, when read_board runs, then InvalidPartNumber tells the last part", async (t) => {
  const { fake } = await startStatusFake(t);
  assert.match((await fake.call("read_board", { partNumber: 2 })).text, /^InvalidPartNumber partNumber=2 last=1\nnext: /);
});

// Summary: startMergedTableFake shall start a fake with a table t1 of two rows whose first row is one merged cell, for the bound Board "sales".
// @purity non-pure
async function startMergedTableFake(t) {
  const fake = await startFake(t, {
    "GET /v1/boards/sales/board": { items: [
      lineItem("t1-h0", 0, 0, 200, 0), lineItem("t1-h1", 0, 50, 200, 0), lineItem("t1-h2", 0, 100, 200, 0),
      lineItem("t1-v0", 0, 0, 0, 100), lineItem("t1-v1", 100, 50, 0, 50), lineItem("t1-v2", 200, 0, 0, 100),
    ] },
  });
  fake.session.bind("sales");
  return fake;
}

// Spec: SCN-596, UC-13.OK, UC-14.OK, FR-1140, FR-1139
test("SCN-596: A title in a merged first row - find_cell_at replies isMergedCell=true and no column", async (t) => {
  const fake = await startMergedTableFake(t);
  assert.equal((await fake.call("find_cell_at", { x: 150, y: 10 })).text, "ok cell=t1-r1c1 table=t1 row=1 isMergedCell=true hasTextItem=false box=0,0,200,50");
});

// Spec: FR-604, FR-1139
test("given a table with a merged first row, when find_cell_at points into row 2, then the reply names the cell with its column", async (t) => {
  const fake = await startMergedTableFake(t);
  assert.equal((await fake.call("find_cell_at", { x: 150, y: 60 })).text, "ok cell=t1-r2c2 table=t1 row=2 column=2 hasTextItem=false box=100,50,100,50");
});

// Spec: SC-122, UC-12.OK, FR-123, FR-221, FR-256, FR-405
test("SC-122: A shot in the reply", async (t) => {
  const shot = path.join(FOLDER, "shot.png");
  const fake = await startFake(t, { "POST /v1/boards/sales/screenshot": { path: shot } });
  fake.session.bind("sales");
  fake.session.noteReply("sales", 0);
  fake.state.sendCount = 1;
  fs.writeFileSync(shot, PNG);
  const { content } = await fake.call("take_screenshot", { region: { x: 0, y: 0, width: 5, height: 5 } });
  assert.deepEqual(fake.last().body, { scale: 0.5, region: { x: 0, y: 0, width: 5, height: 5 } });
  assert.deepEqual([content[0].type, content[0].data, content[1].text], ["image", PNG.toString("base64"), "ok shot sizePx=1x1\nunreadSendCount=1"]);
  assert.equal(fs.existsSync(shot), false);
});

// Spec: FR-405
test("given replyForm path, when take_screenshot runs, then the reply tells the path of the shot", async (t) => {
  const fake = await startFake(t, { "POST /v1/boards/sales/screenshot": { path: path.join(FOLDER, "shot-path.png") } });
  fake.session.bind("sales");
  assert.match((await fake.call("take_screenshot", { replyForm: "path" })).text, /^ok shot path=/);
});

// Summary: startLifecycleFake shall start a fake of one Board "sales" with routes for rename, archive, unarchive, delete, and close.
// @purity non-pure
async function startLifecycleFake(t) {
  const boards = [{ id: "sales", title: "A\tB", isLoaded: true, openPageCount: 1, watchers: { count: 2, names: ["x", "y"] }, lastUsedMs: new Date(2026, 0, 2, 3, 4).getTime(), isArchived: false }];
  return startFake(t, {
    "GET /v1/boards": { boards },
    "POST /v1/boards/sales/rename": ({ body }) => ({ id: body.newBoardId || "sales", title: body.title || "T", ...(body.newBoardId ? { board: body.newBoardId } : {}) }),
    "POST /v1/boards/sales2/archive": {}, "POST /v1/boards/sales2/unarchive": {}, "DELETE /v1/boards/sales2": {},
    "POST /v1/boards/sales2/close": { isLoadedBeforeClose: true, isServerStopping: true },
  });
}

// Spec: FR-215, FR-143
test("given one Board with a tab in its title, when list_boards runs, then the reply has one row with a space for the tab", async (t) => {
  const fake = await startLifecycleFake(t);
  assert.equal((await fake.call("list_boards")).text, "boards=1\nid\ttitle\tisLoaded\topenPageCount\twatcherCount\tlastUsed\nsales\tA B\ttrue\t1\t2:x,y\t2026-01-02 03:04");
});

// Spec: FR-215
test("given includesArchived, when list_boards runs, then the query asks for the archived Boards and the rows have isArchived", async (t) => {
  const fake = await startLifecycleFake(t);
  assert.match((await fake.call("list_boards", { includesArchived: true })).text, /\tisArchived\n.*\tfalse$/);
  assert.equal(fake.last().query, "includesArchived=1");
});

// Spec: FR-216, FR-141
test("given neither newBoardId nor title, when rename_board runs, then InvalidArguments refuses it", async (t) => {
  const fake = await startLifecycleFake(t);
  fake.session.bind("sales");
  assert.match((await fake.call("rename_board", { board: "sales" })).text, /^InvalidArguments /);
});

// Spec: FR-216
test("given a new title, when rename_board runs, then the reply tells the title", async (t) => {
  const fake = await startLifecycleFake(t);
  fake.session.bind("sales");
  assert.equal((await fake.call("rename_board", { board: "sales", title: "N" })).text, "ok rename board=sales title=\"N\"");
});

// Spec: FR-216, FR-729
test("given a new Board id, when rename_board runs, then the reply tells oldBoardId and the session follows to the new id", async (t) => {
  const fake = await startLifecycleFake(t);
  fake.session.bind("sales");
  assert.equal((await fake.call("rename_board", { board: "sales", newBoardId: "sales2" })).text, "ok rename board=sales2 title=\"T\" oldBoardId=sales");
  assert.equal(fake.session.resolveBoard({}), "sales2");
});

// Spec: FR-143, FR-216
test("given the bound Board, when close_board runs, then the reply tells the close and the binding ends", async (t) => {
  const fake = await startLifecycleFake(t);
  fake.session.bind("sales2");
  assert.equal((await fake.call("close_board")).text, "ok close board=sales2 isLoadedBeforeClose=true isServerStopping=true");
  assert.match((await fake.call("close_board")).text, /^NoCurrentBoard /);
});

// Spec: FR-216
test("given the bound Board, when archive_board runs, then the binding ends", async (t) => {
  const fake = await startLifecycleFake(t);
  fake.session.bind("sales2");
  assert.equal((await fake.call("archive_board", { board: "sales2" })).text, "ok archive board=sales2");
  assert.match((await fake.call("read_status")).text, /^NoCurrentBoard /);
});

// Spec: FR-216
test("given an archived Board, when unarchive_board runs, then the reply tells the unarchive", async (t) => {
  const fake = await startLifecycleFake(t);
  assert.equal((await fake.call("unarchive_board", { board: "sales2" })).text, "ok unarchive board=sales2");
});

// Spec: FR-713, FR-216
test("given isDeletionPermitted true or false, when delete_board runs, then the body holds the value of the call", async (t) => {
  const fake = await startLifecycleFake(t);
  assert.equal((await fake.call("delete_board", { board: "sales2", isDeletionPermitted: true })).text, "ok delete board=sales2");
  assert.deepEqual(fake.last().body, { isDeletionPermitted: true });
  await fake.call("delete_board", { board: "sales2", isDeletionPermitted: false });
  assert.deepEqual(fake.last().body, { isDeletionPermitted: false });
});

// Summary: startOutdatedFake shall start a fake Server of version 0.7.16 with no Control API version, which notes a stop, for the bound Board "sales".
// @purity non-pure
async function startOutdatedFake(t) {
  const stop = { hasStopped: false };
  const fake = await startFake(t, { "POST /v1/stop": () => { stop.hasStopped = true; return {}; } });
  fake.state.status = { lan: false, version: "0.7.16" };
  fake.session.bind("sales");
  return { fake, stop };
}

// Spec: IMPS-344, FR-967
test("given a Server of another version, when a tool other than close_board runs, then ServerOutdated asks for close_board after a permission", async (t) => {
  const { fake } = await startOutdatedFake(t);
  assert.match((await fake.call("read_board")).text, /^ServerOutdated controlApiVersion=none needed=2\nnext: ask the user; after a permission in the chat, call close_board, then open_board$/);
});

// Spec: FR-967
test("given a Server of another version, when close_board runs, then it stops the Server as a whole", async (t) => {
  const { fake, stop } = await startOutdatedFake(t);
  assert.match((await fake.call("close_board")).text, /^ServerStopping /, "the fake never exits, so the wait of 5 s ends");
  assert.equal(stop.hasStopped, true);
});

const EXCALIDRAW_SCENE = { type: "excalidraw", version: 2, elements: [], files: {} };

// Summary: startFileFake shall start a fake with the file routes of "sales" and an output folder, for the bound Board "sales".
// @purity non-pure
async function startFileFake(t) {
  const exported = { current: { png: PNG.toString("base64"), width: 1, height: 1 } };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/excalidraw": { scene: EXCALIDRAW_SCENE },
    "POST /v1/boards/sales/excalidraw": { opId: null, figure: null, elementCount: 0, droppedCount: 2, x: 0, y: 0, width: 0, height: 0 },
    "POST /v1/boards/sales/export": () => exported.current,
    "POST /v1/boards/sales/import-image": { opId: 4, figure: "fig-4", ids: ["i"], x: 1, y: 2, width: 3, height: 4 },
  });
  fake.session.bind("sales");
  const out = fs.mkdtempSync(path.join(FOLDER, "out-"));
  const saved = path.join(fs.realpathSync(out), "whiteboard-20260102-030405.excalidraw");
  return { fake, exported, out, saved };
}

// Spec: SCN-244, UC-21.OK, FR-273, FR-812
test("SCN-244: Save a Board to a file", async (t) => {
  const { fake, out, saved } = await startFileFake(t);
  assert.equal((await fake.call("save_excalidraw", { folder: out })).text, `ok save path=${JSON.stringify(saved)}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(saved, "utf8")), EXCALIDRAW_SCENE);
});

// Spec: FR-813, IMPS-379
test("given a file of the same name in the folder, when save_excalidraw runs, then FileExists refuses it with the next step", async (t) => {
  const { fake, out } = await startFileFake(t);
  await fake.call("save_excalidraw", { folder: out });
  assert.match((await fake.call("save_excalidraw", { folder: out })).text, /^FileExists path=.*\nnext: call again in a moment, or use another folder$/);
});

// Spec: FR-821, FR-625
test("given a saved file and at, when load_excalidraw runs, then the scene goes out with at and the reply tells droppedCount", async (t) => {
  const { fake, out, saved } = await startFileFake(t);
  await fake.call("save_excalidraw", { folder: out });
  assert.equal((await fake.call("load_excalidraw", { file: saved, at: { x: 1, y: 1 } })).text, "ok opId=none opKind=load elementCount=0 box=0,0,0,0 droppedCount=2");
  assert.deepEqual(fake.last().body, { scene: EXCALIDRAW_SCENE, at: { x: 1, y: 1 } });
});

// Spec: SCN-666, FR-274, FR-272
test("given an unload copy (.json) with Excalidraw content, when load_excalidraw runs, then the scene goes out as the scene of a .excalidraw file", async (t) => {
  const { fake, out } = await startFileFake(t);
  const copy = path.join(out, "sales-20261226-1400.json");
  fs.writeFileSync(copy, JSON.stringify(EXCALIDRAW_SCENE));
  assert.match((await fake.call("load_excalidraw", { file: copy })).text, /^ok opId=none opKind=load /);
  assert.deepEqual(fake.last().body, { scene: EXCALIDRAW_SCENE });
});

// Spec: FR-275, FR-823
test("given a figure, excludedIds, and scale 2, when export_png runs, then the body holds them and the reply tells the path and the size", async (t) => {
  const { fake, out, saved } = await startFileFake(t);
  assert.equal((await fake.call("export_png", { folder: out, figure: "fig-1", excludedIds: ["b"], scale: 2 })).text, `ok export path=${JSON.stringify(saved.replace("excalidraw", "png"))} sizePx=1x1`);
  assert.deepEqual(fake.last().body, { format: "png", figure: "fig-1", excludedIds: ["b"], scale: 2 });
});

// Spec: IMPS-389, IMPS-390, FR-832
test("given a real PNG file, when import_png runs, then the PNG goes out as a data URL and the reply tells the figure", async (t) => {
  const { fake, out, saved } = await startFileFake(t);
  await fake.call("export_png", { folder: out });
  assert.equal((await fake.call("import_png", { file: saved.replace("excalidraw", "png") })).text, "ok opId=4 opKind=import figure=fig-4 box=1,2,3,4");
  assert.deepEqual(fake.last().body, { mimeType: "image/png", dataUrl: `data:image/png;base64,${PNG.toString("base64")}` });
});

// Spec: FR-827
test("given export bytes that are no PNG, when export_png runs, then JobFailed is the reply and no file is written", async (t) => {
  const { fake, exported, out, saved } = await startFileFake(t);
  exported.current = { png: Buffer.from("no picture").toString("base64"), width: 1, height: 1 };
  assert.match((await fake.call("export_png", { folder: out })).text, /^JobFailed /);
  assert.equal(fs.existsSync(saved.replace("excalidraw", "png")), false, "bytes that are no PNG make no file");
});

// Summary: writeFakePng shall write a file fake.png of 50 letters with no PNG signature, and return its path.
// @purity non-pure
function writeFakePng() {
  const fakePng = path.join(FOLDER, "fake.png");
  fs.writeFileSync(fakePng, "x".repeat(50));
  return fakePng;
}

// Summary: assertRefusedWithoutRequest shall check that each call is refused before sending a request for its operation.
// @purity non-pure
async function assertRefusedWithoutRequest(fake, calls) {
  const before = fake.toolRequests().length;
  for (const [name, args] of calls) assert.equal((await fake.call(name, args)).isError, true, `${name} ${JSON.stringify(args)}`);
  assert.equal(fake.toolRequests().length, before);
}

// Spec: SCN-245, UC-21.RJ1, FR-272
test("SCN-245: Save into a folder which is no absolute path", async (t) => {
  const { fake } = await startFileFake(t);
  await assertRefusedWithoutRequest(fake, [["save_excalidraw", { folder: "boards" }]]);
});

// Spec: SCN-246, UC-22.RJ1, FR-272
test("SCN-246: A file which load_excalidraw refuses", async (t) => {
  const { fake } = await startFileFake(t);
  await assertRefusedWithoutRequest(fake, [["load_excalidraw", { file: "board.excalidraw" }], ["load_excalidraw", { file: writeFakePng() }]]);
});

// Spec: SCN-246, UC-22.RJ1, FR-274
test("given a .json file that is no JSON, when load_excalidraw runs, then InvalidSource refuses it before a load request", async (t) => {
  const { fake } = await startFileFake(t);
  const notes = path.join(FOLDER, "notes.json");
  fs.writeFileSync(notes, "notes");
  const before = fake.toolRequests().length;
  assert.match((await fake.call("load_excalidraw", { file: notes })).text, /^InvalidSource field=file .*"the file is no JSON"/);
  assert.equal(fake.toolRequests().length, before);
});

// Spec: SCN-247, UC-24.RJ1, FR-272, IMPS-389
test("SCN-247: A picture file which breaks the file rule", async (t) => {
  const { fake } = await startFileFake(t);
  const fakePng = writeFakePng();
  await assertRefusedWithoutRequest(fake, [["import_png", { file: "scan.png" }], ["import_png", { file: fakePng }], ["import_svg", { file: fakePng }]]);
});

// Spec: FR-272
test("given a folder that does not exist, when export_svg runs, then it is refused before an export request", async (t) => {
  const { fake } = await startFileFake(t);
  await assertRefusedWithoutRequest(fake, [["export_svg", { folder: path.join(FOLDER, "nope") }]]);
});

// Summary: importSvgOriginal shall place logo.svg with import_svg on a fake whose export answers with `exportReply.svg` and `exportReply.links`.
// @purity non-pure
async function importSvgOriginal(t) {
  const original = path.join(fs.mkdtempSync(path.join(FOLDER, "logo-")), "logo.svg");
  fs.writeFileSync(original, `${SVG_ROOT}<script>x()</script></svg>`);
  const exportReply = { links: [], svg: `${SVG_ROOT}<symbol id="image-one"><image href="data:image/png;base64,AA=="></image></symbol></svg>` };
  const fake = await startFake(t, {
    "POST /v1/boards/sales/import-image": { opId: 4, figure: "fig-4", ids: ["i"], x: 1, y: 2, width: 3, height: 4 },
    "POST /v1/boards/sales/export": () => ({ svg: exportReply.svg, originalSvgFiles: exportReply.links }),
  });
  fake.session.bind("sales");
  await fake.call("import_svg", { file: original });
  const { originalSvgFile: link, mimeType } = fake.last().body;
  const bytes = fs.readFileSync(original);
  // Summary: exportTo shall run export_svg into a new folder and return the reply and the written file, or null.
  const exportTo = async () => {
    const out = fs.mkdtempSync(path.join(FOLDER, "svg-"));
    const { text } = await fake.call("export_svg", { folder: out });
    const names = fs.readdirSync(out);
    return { text, file: names.length === 0 ? null : fs.readFileSync(path.join(out, names[0]), "utf8") };
  };
  return { original, exportReply, link, mimeType, bytes, exportTo };
}

// Spec: IMPS-392, IMPS-393, IMPS-394
test("given an SVG file, when import_svg runs, then the body holds the type and a link with the real path, the SHA-256, and the size", async (t) => {
  const { original, link, mimeType, bytes } = await importSvgOriginal(t);
  assert.equal(mimeType, "image/svg+xml");
  assert.deepEqual(link, { path: fs.realpathSync(original), sha256: crypto.createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length });
});

// Spec: SC-175, UC-23.OK, FR-849, IMPS-408, IMPS-409, IMPS-410
test("SC-175: export_svg writes the original", async (t) => {
  const { exportReply, link, bytes, exportTo } = await importSvgOriginal(t);
  exportReply.links = [{ fileId: "one", ...link }];
  const same = await exportTo();
  assert.match(same.text, / svgOriginalCount=1 pngKeptCount=0$/);
  assert.equal(same.file, exportReply.svg.replace("data:image/png;base64,AA==", `data:image/svg+xml;base64,${bytes.toString("base64")}`));
});

// Spec: FR-285, FR-852
test("given a link whose fileId is not in the export, when export_svg runs, then the PNG stays and a line tells the picture not in the export", async (t) => {
  const { exportReply, link, exportTo } = await importSvgOriginal(t);
  exportReply.links = [{ fileId: "gone", ...link }];
  assert.match((await exportTo()).text, / svgOriginalCount=0 pngKeptCount=1\nkept as PNG: "logo.svg" not in the export$/);
});

// Spec: SC-176, UC-23.OK, FR-285, FR-851, FR-852
test("SC-176: A changed original stays out", async (t) => {
  const { original, exportReply, link, exportTo } = await importSvgOriginal(t);
  exportReply.links = [{ fileId: "one", ...link }];
  fs.appendFileSync(original, " ");
  const changed = await exportTo();
  assert.match(changed.text, / svgOriginalCount=0 pngKeptCount=1\nkept as PNG: "logo.svg" changed$/);
  assert.equal(changed.file, exportReply.svg);
});

// Spec: FR-285, FR-852
test("given a linked file that is gone, when export_svg runs, then a line tells the picture missing", async (t) => {
  const { original, exportReply, link, exportTo } = await importSvgOriginal(t);
  exportReply.links = [{ fileId: "one", ...link }];
  fs.rmSync(original);
  assert.match((await exportTo()).text, /\nkept as PNG: "logo.svg" missing$/);
});

// Spec: SC-196, UC-23.OK, IMPS-407, IMPS-430, IMPS-433, IMPS-434
test("SC-196: A hostile Leader Page - an SVG with an onload attribute", async (t) => {
  const { exportReply, exportTo } = await importSvgOriginal(t);
  exportReply.svg = `${SVG_ROOT}<g onload="x()"></g></svg>`;
  const unsafe = await exportTo();
  assert.match(unsafe.text, /^UnsafeExport reason="attribute onload"\nnext: the page answered with an unsafe SVG/);
  assert.equal(unsafe.file, null, "nothing is written");
});

// Summary: callToolWithoutServer shall write sends.json of the Board "sales" with two Sends, and return a function that calls a tool with no Server on port 1.
// @purity non-pure
function callToolWithoutServer() {
  const folder = path.join(FOLDER, "boards", "sales");
  fs.mkdirSync(folder, { recursive: true });
  const sends = [1, 2].map((seq) => ({ seq, atMs: seq, sentContent: { messages: [{ id: `m${seq}`, text: "hi" }], boardChanges: [] } }));
  fs.writeFileSync(path.join(folder, "sends.json"), JSON.stringify({ formatVersion: 1, sendCount: 2, sends }));
  const control = createControl(1);
  const session = createSessionState("a1b2c3d4");
  const clock = { now: () => 0, monoNowMs: () => 0, delay: async () => undefined, setTimeout: () => ({}), clearTimeout: () => undefined };
  const gate = createServerGate({ control, startServer: async () => ({ isOk: false, exitCode: 1, stderrLastLine: "", json: {} }), clock });
  const callTool = createToolCaller({ config: { dataRoot: FOLDER }, control, session, gate, clock, openBrowser: () => undefined, log: () => undefined });
  return async (name, args) => (await callTool(name, args)).content[0].text;
}

// Spec: FR-596, IMPS-339
test("given no Server, when read_messages runs, then it reads the Sends of sends.json, the last one or the one at atMs", async (t) => {
  const textOf = callToolWithoutServer();
  assert.match(await textOf("read_messages", { board: "sales" }), /^sent atMs=2 .*\nmsg m2 "hi"$/);
  assert.match(await textOf("read_messages", { board: "sales", atMs: 1 }), /^sent atMs=1 /);
  t.diagnostic("port 1 has no listener");
});

// Spec: IMPS-174, FR-596
test("given no Server and a Board with no sends.json, when read_messages runs, then the reply is NoServer", async () => {
  const textOf = callToolWithoutServer();
  assert.equal(await textOf("read_messages", { board: "other" }), "NoServer the board is not running\nnext: call open_board to restart the board");
});

// Spec: IMPS-174
test("given no Server, when read_board runs, then the reply is NoServer", async () => {
  const textOf = callToolWithoutServer();
  assert.equal(await textOf("read_board", { board: "sales" }), "NoServer the board is not running\nnext: call open_board to restart the board");
});

const START_CONFIG = { dataRoot: "/data", boardPort: 1, controlPort: 2, idleUnload: "off", idleUnloadMs: "300000" };

// Spec: FR-131, FR-767, ADR-57
test("given no Board Server, when the MCP Server starts the Board Server, then board.js starts with --skips-board in the Data Root and no flag of LAN mode", async () => {
  const programRuns = [];
  const start = serverStarter(START_CONFIG, async (script, args) => {
    programRuns.push([script, ...args]);
    return { isOk: true, exitCode: 0, stderrLastLine: "", json: {} };
  });
  await start();
  assert.deepEqual(programRuns, [
    ["board.js", "start", "--skips-board", "--data-root", "/data", "--port", "1", "--control-port", "2", "--idle-unload", "off", "--idle-unload-ms", "300000"],
  ]);
});

// Spec: FR-1231, FR-047
test("given a request for LAN mode, when the MCP Server sets LAN mode up, then setup.js --prepares-lan-mode runs with the Data Root, the folder of node-forge, and the control port", async () => {
  const programRuns = [];
  await lanSetup(START_CONFIG, async (script, args) => {
    programRuns.push([script, ...args]);
    return { isOk: true, exitCode: 0, stderrLastLine: "", json: {} };
  })();
  assert.deepEqual(programRuns, [["setup.js", "--prepares-lan-mode", "--data-root", "/data", "--forge-dir", "/data", "--control-port", "2"]]);
});

// Summary: startWithFailingSetup shall run the LAN setup with a setup.js that fails with `json`.
// @purity non-pure
function startWithFailingSetup(json) {
  return lanSetup(START_CONFIG, async () => ({ isOk: false, exitCode: 1, stderrLastLine: "", json }))();
}

// Spec: FR-131
test("given a setup.js that fails at the step npm, when the MCP Server starts the Board Server in LAN mode, then the start stops with LanSetupFailed", async () => {
  await assert.rejects(startWithFailingSetup({ step: "npm", tail: ["x"] }), (error) => error.code === "LanSetupFailed" && error.detail === "step=npm \"x\"");
});

// Spec: FR-131, IMPS-201
test("given a setup.js that fails with MigrationFailed, when the MCP Server starts the Board Server in LAN mode, then the start stops with that code", async () => {
  await assert.rejects(startWithFailingSetup({ errorCode: "MigrationFailed", step: "migration" }), (error) => error.code === "MigrationFailed");
});

// Spec: SC-123, UC-10.RJ1, FR-148, FR-556, IMPS-189, IMPS-190
test("SC-123: The Board Token never appears", async (t) => {
  const hostileReply = { status: 500, body: { errorCode: "Internal", problemText: `x ${TOKEN} http://h/#t=${TOKEN}`, field: TOKEN, ids: [TOKEN], title: TOKEN } };
  const routes = new Proxy({ "POST /v1/boards/sales/open": openReply() }, { get: (target, key) => target[key] || hostileReply, ownKeys: (target) => Reflect.ownKeys(target) });
  const fake = await startFake(t, routes);
  await fake.call("open_board", { board: "sales" });
  fake.session.bind("sales");
  for (const tool of TOOLS) {
    const args = { board: "sales", isDeletionPermitted: true, text: "a", activity: "waiting", x: 1, y: 1, source: "graph LR", rows: [["a"]], ids: ["a"], deltaXPx: 1, elements: [{}], folder: FOLDER };
    const known = Object.fromEntries(Object.entries(args).filter(([key]) => tool.inputSchema.properties[key] !== undefined));
    const { text } = await fake.call(tool.name, known);
    assert.equal(text.includes(TOKEN), false, `${tool.name}: ${text}`);
  }
  assert.equal(fake.logged.join().includes(TOKEN), false);
});

// Spec: IMPS-188
test("given a tool name that no tool has, when it is called, then UnknownTool points to tools/list", async (t) => {
  const fake = await startFake(t, {});
  assert.match((await fake.call("nope")).text, /^UnknownTool "nope"\nnext: use a tool from tools\/list$/);
});

// Spec: FR-141, IMPS-189
test("given write_answer with no text, when it is called, then InvalidArguments names text as required", async (t) => {
  const fake = await startFake(t, {});
  assert.equal((await fake.call("write_answer", {})).text, "InvalidArguments field=text \"text is required\"\nnext: fix that argument and call again");
});

const INSTALLED_CLIENT = "C:/Users/person/.claude/plugins/cache/goodrelax/gr-whiteboard/0.8.0/skills/talk-on-board/scripts/client.js";
const INSTALLED_WATCH = `watch: node "${INSTALLED_CLIENT}" watch --board sales --watcher-name claude-a1b2 --session a1b2c3d4\nnext: Monitor ends within 30 min: rerun the watch line`;

// Summary: startInstalledOpenFake shall start a fake with the installed client path, 99999 unread Sends, and the open reply `reply.current`.
// @purity non-pure
async function startInstalledOpenFake(t) {
  const reply = { current: openReply({ title: "T".repeat(40), watchers: { count: 0, names: [] } }) };
  const fake = await startFake(t, { "POST /v1/boards/sales/open": () => reply.current, "POST /v1/boards": {} }, { config: { clientPath: INSTALLED_CLIENT } });
  fake.session.noteReply("sales", 0);
  fake.state.sendCount = 99999;
  return { fake, reply };
}

// Spec: FR-706, FR-882, NFR-015
test("given an installed path and a title of 40, when open_board or create_board runs, then the reply stays in 450 characters with the whole watch line", async (t) => {
  const { fake } = await startInstalledOpenFake(t);
  for (const [tool, args] of [["open_board", { board: "sales" }], ["create_board", { id: "sales", title: "T" }]]) {
    const { text } = await fake.call(tool, args);
    t.diagnostic(`${tool}: ${text.length} characters`);
    assert.ok(text.length <= 450, `${text.length}`);
    assert.ok(text.includes(INSTALLED_WATCH), text);
    assert.match(text, tool === "open_board" ? / title="T{40}" / : / title="T{20,40}(\.\.\.\(\+\d+\))?" /);
  }
});

// Spec: FR-706, NFR-015
test("given a title of 80 and two Watchers, when open_board runs, then the title gives way and the watch line stays whole in 450 characters", async (t) => {
  const { fake, reply } = await startInstalledOpenFake(t);
  reply.current = openReply({ title: "T".repeat(80), watchers: { count: 2, names: ["wb-consult", "wb-sales-plan"] } });
  const cut = (await fake.call("open_board", { board: "sales" })).text;
  assert.ok(cut.length <= 450 && cut.includes(INSTALLED_WATCH), cut);
  assert.match(cut, / title="T{10,39}\.\.\.\(\+\d+\)" /);
});

// Spec: FR-706, NFR-015, FR-1064
test("given a kept folder and a title of 80, when open_board runs, then keptFolder and the whole watch line stay in 450 characters", async (t) => {
  const { fake, reply } = await startInstalledOpenFake(t);
  reply.current = openReply({ title: "T".repeat(80), watchers: { count: 0, names: [] }, keptFolder: "board.migrated" });
  const kept = (await fake.call("open_board", { board: "sales" })).text;
  assert.ok(kept.length <= 450 && kept.includes(INSTALLED_WATCH) && / keptFolder=board\.migrated\n/.test(kept), kept);
});

// Spec: NFR-015, 5.1, R-315
test("given LAN mode and a title of 80, when open_board runs, then the reply stays in 450 characters with the whole watch line", async (t) => {
  const { fake, reply } = await startInstalledOpenFake(t);
  reply.current = openReply({ title: "T".repeat(80), watchers: { count: 0, names: [] }, keptFolder: "board.migrated" });
  fake.state.status = { ...fake.state.status, isLanMode: true };
  const lan = (await fake.call("open_board", { board: "sales" })).text;
  t.diagnostic(`open_board in LAN mode: ${lan.length} characters`);
  assert.ok(lan.includes(INSTALLED_WATCH) && lan.length <= 450, lan);
});

// Spec: FR-143, FR-1071, FR-1073, IMPS-632
test("given three notices of the Server, when open_board runs, then each notice is quoted text on a line of its own", async (t) => {
  const fake = await startFake(t, { "POST /v1/boards/sales/open": openReply({ notices: ["board.json could not be read (\"x\nnext: y\")", "b".repeat(300), "c"] }) });
  const lines = (await fake.call("open_board", { board: "sales" })).text.split("\n").filter((line) => line.startsWith("notice: "));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "notice: tell the user: \"board.json could not be read (\\\"x\\nnext: y\\\")\"");
  assert.ok(lines[1].length < 240);
  assert.equal(lines[2], "notice: tell the user: \"c\"");
});

// Spec: IMPS-632
test("given an open reply without notices, when open_board runs, then the reply has no notice line", async (t) => {
  const fake = await startFake(t, { "POST /v1/boards/sales/open": openReply() });
  assert.equal((await fake.call("open_board", { board: "sales" })).text.includes("notice"), false);
});

const ODD_WATCHERS = { count: 2, names: ["wb-main", "a=b"] };

// Summary: startOddWatcherFake shall start a fake whose Board "sales" has the Watchers wb-main and a=b, and whose open names `watcher.name` for the session.
// @purity non-pure
async function startOddWatcherFake(t) {
  const watcher = { name: null };
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": () => openReply({ watchers: ODD_WATCHERS, watcherName: watcher.name }),
    "GET /v1/boards/sales/status": { title: "T", watchers: ODD_WATCHERS },
    "GET /v1/boards": { boards: [{ id: "sales", title: "T", isLoaded: true, watchers: ODD_WATCHERS }] },
  });
  return { fake, watcher };
}

// Spec: FR-958, FR-143, FR-726
test("given a Watcher name that is no plain word, when open_board replies, then the name stands as a JSON string in watcherNames and watcherName", async (t) => {
  const { fake, watcher } = await startOddWatcherFake(t);
  assert.match((await fake.call("open_board", { board: "sales" })).text, / watcherCount=2 watcherNames=wb-main,"a=b" isLanMode=/);
  watcher.name = "a=b";
  assert.match((await fake.call("open_board", { board: "sales" })).text, / watcherName="a=b"$/);
});

// Spec: FR-958, FR-726
test("given a Watcher name that is no plain word, when read_status replies, then the name stands as a JSON string", async (t) => {
  const { fake } = await startOddWatcherFake(t);
  await fake.call("open_board", { board: "sales" });
  assert.match((await fake.call("read_status")).text, / watcherCount=2 watcherNames=wb-main,"a=b"/);
});

// Spec: FR-958, FR-215
test("given a Watcher name that is no plain word, when list_boards replies, then the name stands as it is in its column", async (t) => {
  const { fake } = await startOddWatcherFake(t);
  assert.match((await fake.call("list_boards")).text, /\t2:wb-main,a=b\t/);
});

// Spec: FR-919, IMPS-189
test("given a lineHeight outside 1.0 to 3.0, when open_board runs, then InvalidArguments refuses it before any request", async (t) => {
  const fake = await startFake(t, {});
  for (const lineHeight of [0.9, 3.1]) {
    const { text, isError } = await fake.call("open_board", { board: "sales", lineHeight });
    assert.deepEqual([isError, text.startsWith("InvalidArguments field=lineHeight ")], [true, true], text);
  }
  assert.deepEqual(fake.requests, []);
});

// Spec: FR-417, IMPS-189
test("given an unknown activity, when show_activity runs, then InvalidArguments names the three activities before any request", async (t) => {
  const fake = await startFake(t, {});
  fake.session.bind("sales");
  assert.match((await fake.call("show_activity", { activity: "sleeping" })).text, /^InvalidArguments field=activity "activity must be one of reading, working, waiting"\n/);
  assert.deepEqual(fake.requests, []);
});

// Summary: runTwoReadsWithFailingLog shall run read_board once with 2 Items and once with BoardNotLoaded on a fake whose debug log fails, and return both replies.
// @purity non-pure
async function runTwoReadsWithFailingLog(t) {
  const boardReply = { current: { items: [{ id: "a", type: "text", text: "x" }, { id: "b", type: "text", text: "y" }] } };
  const fake = await startFake(t, { "GET /v1/boards/sales/board": () => boardReply.current, "POST /v1/debug-log": { status: 500, body: { errorCode: "Internal" } } });
  fake.session.bind("sales");
  const first = await fake.call("read_board");
  boardReply.current = { status: 409, body: { errorCode: "BoardNotLoaded" } };
  const second = await fake.call("read_board");
  return { fake, first, second };
}

// Spec: FR-292
test("given a debug log that fails, when tools run, then their replies stay as usual", async (t) => {
  const { first, second } = await runTwoReadsWithFailingLog(t);
  assert.match(first.text, /^itemCount=2 /);
  assert.equal(second.text, "BoardNotLoaded\nnext: call open_board");
});

// Spec: IMPS-355, FR-289
test("given two tool calls, when each ends, then the debug log gets its name, code, duration, count, and Board", async (t) => {
  const { fake } = await runTwoReadsWithFailingLog(t);
  await fake.debugArrived(2);
  assert.deepEqual(fake.debugs.sort((a, b) => b.errorCode.localeCompare(a.errorCode)), [
    { tool: "read_board", errorCode: "ok", durationMs: 0, toolItemCount: 2, board: "sales" }, { tool: "read_board", errorCode: "BoardNotLoaded", durationMs: 0, board: "sales" },
  ]);
});

// Spec: FR-289, IMPS-546
// Why: Finding No 15 of R-302: a tool that counts nothing leaves toolItemCount out, and 0 stays a real count.
test("given a tool that counts nothing and a read of 0 Items, when both report to the debug log, then toolItemCount is left out and 0 stays a count", async (t) => {
  const fake = await startFake(t, { "GET /v1/boards/sales/status": { title: "Sales", openPageCount: 1 }, "GET /v1/boards/sales/board": { items: [] } });
  fake.session.bind("sales");
  assert.match((await fake.call("read_status")).text, /^boardState=running /);
  assert.match((await fake.call("read_board")).text, /^itemCount=0 /);
  await fake.debugArrived(2);
  const byTool = Object.fromEntries(fake.debugs.map((body) => [body.tool, body]));
  assert.equal("toolItemCount" in byTool.read_status, false, JSON.stringify(byTool.read_status));
  assert.equal(byTool.read_board.toolItemCount, 0);
});

// Spec: FR-454, FR-498
// Why: Finding No 16 of R-302: a reply without the key opId reads as none, as a reply with opId null does.
test("given a reply without opId, when delete_items or arrange_figures replies, then the reply says opId=none", async (t) => {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/delete-items": { deletedCount: 0, ids: [] },
    "POST /v1/boards/sales/arrange": { ids: [], x: 0, y: 0, width: 0, height: 0 },
  });
  fake.session.bind("sales");
  assert.equal((await fake.call("delete_items", { ids: ["a"] })).text, "ok opId=none opKind=delete deletedCount=0 askedCount=1");
  assert.equal((await fake.call("arrange_figures", { aspectRatio: "16:9" })).text, "ok opId=none opKind=edit editedCount=0 box=0,0,0,0");
});

// Spec: FR-130, FR-1204, IMPS-175
// Why: Finding No 29 of R-302: a port outside 1024 to 65535 is InvalidConfig, and the call sends nothing.
test("given a port setting outside its range, when a tool is called, then InvalidConfig refuses the call and nothing is sent", async (t) => {
  const fake = await startFake(t, {}, { config: { controlPort: undefined, invalidSetting: { field: "GRWB_CONTROL_PORT", message: "GRWB_CONTROL_PORT must be an integer from 1024 to 65535" } } });
  const { text, isError } = await fake.call("list_boards");
  assert.equal(isError, true);
  assert.equal(text.split("\n")[0], "InvalidConfig field=GRWB_CONTROL_PORT \"GRWB_CONTROL_PORT must be an integer from 1024 to 65535\"");
  assert.deepEqual(fake.requests, []);
});

// Summary: startSourceFake shall start a fake with no routes and write many.md with 12 Mermaid blocks under the headings H1 to H12.
// @purity non-pure
async function startSourceFake(t) {
  const fake = await startFake(t, {});
  fake.session.bind("sales");
  const file = path.join(FOLDER, "many.md");
  fs.writeFileSync(file, Array.from({ length: 12 }, (_, i) => `# H${i + 1}\n\`\`\`mermaid\ngraph LR\n\`\`\`\n`).join(""));
  const textOf = async (name, args) => (await fake.call(name, args)).text;
  return { fake, file, textOf };
}

// Spec: IMPS-184, FR-137
test("given a file that is no absolute path, when a draw tool runs, then InvalidArguments asks for the absolute path before a drawing request", async (t) => {
  const { fake, textOf } = await startSourceFake(t);
  for (const name of ["draw_mermaid", "draw_table", "draw_skeletons"]) {
    assert.match(await textOf(name, { file: "many.md", blockNumber: 1 }), /^InvalidArguments field=file .*\nnext: pass the absolute path of the file$/, name);
  }
  assert.deepEqual(fake.toolRequests(), []);
});

// Spec: IMPS-181, IMPS-182
test("given draw_table with neither or both of rows and file, when it runs, then InvalidSource asks for exactly one before a drawing request", async (t) => {
  const { fake, file, textOf } = await startSourceFake(t);
  assert.match(await textOf("draw_table", {}), /^InvalidSource give exactly one of rows and file\n/);
  assert.match(await textOf("draw_table", { rows: [["a"]], file, blockNumber: 1 }), /^InvalidSource give exactly one of rows and file\n/);
  assert.deepEqual(fake.toolRequests(), []);
});

// Spec: IMPS-181, IMPS-182
test("given a file with no table, when draw_table runs, then InvalidSource tells tables=0 before a drawing request", async (t) => {
  const { fake, file, textOf } = await startSourceFake(t);
  assert.match(await textOf("draw_table", { file, blockNumber: 1 }), /^InvalidSource field=blockNumber "the file has no table 1; tables=0" path=/);
  assert.deepEqual(fake.toolRequests(), []);
});

// Spec: FR-139, IMPS-186, IMPS-187
test("given blockNumber 13 of a file of 12 Mermaid blocks, when draw_mermaid runs, then InvalidSource lists 10 headings and +2 before a drawing request", async (t) => {
  const { fake, file, textOf } = await startSourceFake(t);
  const listed = Array.from({ length: 10 }, (_, i) => `${i + 1}:"H${i + 1}"`).join(" ");
  const missing = await textOf("draw_mermaid", { file, blockNumber: 13 });
  assert.ok(missing.startsWith(`InvalidSource field=blockNumber the file has no mermaid block 13; blocks=12 ${listed} +2 path=`), missing);
  assert.deepEqual(fake.toolRequests(), []);
});

const ONE_MB = 1024 * 1024;

// Spec: FR-272
test("given a Board file of 3 MB and one of 32 MB and 1 byte, when load_excalidraw runs, then the first goes out and the second is refused", async (t) => {
  const fake = await startFake(t, { "POST /v1/boards/sales/excalidraw": { opId: 1, elementCount: 1, x: 0, y: 0, width: 1, height: 1 } });
  fake.session.bind("sales");
  const board = path.join(FOLDER, "big.excalidraw");
  fs.writeFileSync(board, "{}".padEnd(3 * ONE_MB, " "));
  assert.match((await fake.call("load_excalidraw", { file: board })).text, /^ok opId=1 opKind=load /);
  fs.truncateSync(board, 32 * ONE_MB + 1);
  assert.match((await fake.call("load_excalidraw", { file: board })).text, /^InvalidSource field=file "file must be a file of at most 32 MB"/);
  assert.equal(fake.toolRequests().length, 1);
});

// Spec: FR-272
test("given picture files of 2 MB and 1 byte, when import_png or import_svg runs, then InvalidSource refuses them before an import request", async (t) => {
  const fake = await startFake(t, {});
  fake.session.bind("sales");
  for (const [name, file] of [["import_png", "big.png"], ["import_svg", "big.svg"]]) {
    fs.writeFileSync(path.join(FOLDER, file), PNG);
    fs.truncateSync(path.join(FOLDER, file), 2 * ONE_MB + 1);
    assert.match((await fake.call(name, { file: path.join(FOLDER, file) })).text, /^InvalidSource field=file "file must be a file of at most 2 MB"/, name);
  }
  assert.equal(fake.toolRequests().length, 0);
});

// Spec: FR-285, IMPS-409
test("given a linked file whose type, size, or bytes differ, when export_svg runs, then the file counts as changed", async (t) => {
  const original = path.join(FOLDER, "linked.svg");
  fs.writeFileSync(original, "<svg>1</svg>");
  fs.writeFileSync(path.join(FOLDER, "linked.txt"), "<svg>1</svg>");
  const sha256 = crypto.createHash("sha256").update("<svg>1</svg>").digest("hex");
  const good = { fileId: "one", path: original, sha256, sizeBytes: 12 };
  let links = [good];
  const svg = `${SVG_ROOT}<symbol id="image-one"><image href="data:image/png;base64,AA=="></image></symbol></svg>`;
  const fake = await startFake(t, { "POST /v1/boards/sales/export": () => ({ svg, originalSvgFiles: links }) });
  fake.session.bind("sales");
  const lastLine = async () => (await fake.call("export_svg", { folder: fs.mkdtempSync(path.join(FOLDER, "link-")) })).text.split("\n").pop();
  assert.match(await lastLine(), / svgOriginalCount=1 pngKeptCount=0$/);
  links = [{ ...good, path: path.join(FOLDER, "linked.txt") }];
  assert.equal(await lastLine(), "kept as PNG: \"linked.txt\" changed");
  links = [{ ...good, sizeBytes: 13 }];
  assert.equal(await lastLine(), "kept as PNG: \"linked.svg\" changed");
  links = [good];
  fs.writeFileSync(original, "<svg>2</svg>");
  assert.equal(await lastLine(), "kept as PNG: \"linked.svg\" changed");
});

// Spec: FR-824, NFR-016
test("given each reply tool, when it replies, then the reply is one plain text part and no JSON, so an export sends no picture to the chat", async (t) => {
  const placed = { ...DRAWN, ids: ["a"] };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/board": { items: [{ id: "a", type: "text", text: "{}" }] },
    "GET /v1/boards/sales/status": { title: "T" },
    "POST /v1/boards/sales/answer": { ids: ["a"], x: 1, y: 2 },
    "POST /v1/boards/sales/activity": {},
    "POST /v1/boards/sales/draw": placed,
    "POST /v1/boards/sales/mermaid": placed,
    "POST /v1/boards/sales/edit": placed,
    "POST /v1/boards/sales/delete-items": placed,
    "POST /v1/boards/sales/undo": { opId: 7, opKind: "draw", restoredCount: 1 },
    "POST /v1/boards/sales/export": ({ body }) => (body.format === "png" ? { png: PNG.toString("base64") } : { svg: `${SVG_ROOT}</svg>` }),
    "GET /v1/boards": { boards: [{ id: "sales", title: "T" }] },
  });
  fake.session.bind("sales");
  const folder = fs.mkdtempSync(path.join(FOLDER, "plain-"));
  const calls = [
    ["read_board", {}], ["read_status", {}], ["list_boards", {}], ["write_answer", { text: "a" }], ["show_activity", { activity: "waiting" }], ["draw_table", { rows: [["a"]] }],
    ["draw_mermaid", { source: "graph LR" }], ["edit_items", { ids: "a", deltaXPx: 1 }], ["delete_items", { ids: ["a"] }], ["undo_operation", {}], ["export_png", { folder }], ["export_svg", { folder }],
  ];
  for (const [name, args] of calls) {
    const { content, isError } = await fake.call(name, args);
    assert.deepEqual([isError, content.map((part) => part.type)], [false, ["text"]], name);
    assert.throws(() => JSON.parse(content[0].text), SyntaxError, name);
  }
});

// Spec: SCN-450, UC-1.OK, FR-706, FR-1026, IMPS-576
test("SCN-450: A plugin folder with a sign of a shell", async (t) => {
  for (const folder of ["/plug$in", "/plug\u201din", "/plug`in"]) {
    const fake = await startFake(t, { "POST /v1/boards/sales/open": openReply() }, { config: { clientPath: `${folder}/client.js` } });
    const { text, isError } = await fake.call("open_board", { board: "sales" });
    assert.deepEqual([isError, text.includes("watch:")], [true, false], folder);
    await fake.requestArrived((request) => isActivityRequest(request) && request.body.activity === "waiting");
    assert.deepEqual(fake.requests.filter(isActivityRequest).map(({ path, body }) => [path, body.activity]), [
      ["/v1/boards/sales/activity", "working"],
      ["/v1/boards/sales/activity", "waiting"],
    ], folder);
  }
});

// Summary: startLanFake shall start a fake whose Board Server has LAN mode off, starts it on `POST /v1/start-lan-mode` (or refuses with
// Summary: `refusal`), and opens "sales".
// @purity non-pure
async function startLanFake(t, { refusal = null, nowMs } = {}) {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": (request, state) => openReply(state.status.isLanMode ? { lanUrls: [`https://10.0.0.2:47833/b/sales/#t=${TOKEN}`] } : {}),
    // @purity non-pure
    "POST /v1/start-lan-mode": (request, state) => {
      if (refusal) return { status: 409, body: { errorCode: refusal, problemText: "refused" } };
      state.status = { ...state.status, isLanMode: true, lanPort: 47833 };
      return { isLanMode: true, lanPort: 47833, lanAddressCount: 1 };
    },
  }, nowMs === undefined ? {} : { nowMs });
  return fake;
}

// Spec: SCN-238, FR-1230, FR-1231, IMPS-734
test("SCN-238 (MCP): given a Board Server with LAN mode off, when open_board runs with isLanMode true, then setup.js runs, LAN mode starts, and then the Board opens", async (t) => {
  const fake = await startLanFake(t);
  const { text, isError } = await fake.call("open_board", { board: "sales", isLanMode: true });
  assert.equal(isError, false, text);
  assert.match(text, / isLanMode=true /);
  assert.deepEqual(fake.setups, ["setup.js --prepares-lan-mode"]);
  assert.deepEqual(fake.requests.filter((request) => request.method === "POST" && !request.path.endsWith("/activity")).map((request) => request.path), ["/v1/start-lan-mode", "/v1/boards/sales/open"]);
});

// Spec: SCN-646, FR-1226, IMPS-734
test("SCN-646 (MCP): given LAN mode on, when open_board runs with isLanMode true, then setup.js does not run and no request for LAN mode goes out", async (t) => {
  const fake = await startLanFake(t);
  fake.state.status = { ...fake.state.status, isLanMode: true };
  assert.match((await fake.call("open_board", { board: "sales", isLanMode: true })).text, / isLanMode=true /);
  assert.deepEqual([fake.setups, fake.requests.some((request) => request.path === "/v1/start-lan-mode")], [[], false]);
});

// Spec: SCN-647, FR-1232, FR-1233
for (const code of ["PortInUse", "CertMissing"]) {
  test(`SCN-647 (MCP): given a Board Server that refuses LAN mode with ${code}, when open_board runs with isLanMode true, then the reply is ${code} and no Board opens`, async (t) => {
    const fake = await startLanFake(t, { refusal: code });
    const { text, isError } = await fake.call("open_board", { board: "sales", isLanMode: true });
    assert.equal(isError, true);
    assert.match(text, new RegExp(`^${code} .*\nnext: tell the user; open_board without isLanMode opens the board on this computer$`, "s"));
    assert.equal(fake.requests.some((request) => request.path === "/v1/boards/sales/open"), false);
  });
}

// Spec: SCN-641, FR-1216, FR-1217, IMPS-727
test("SCN-641 (MCP): given the clock at 2036-01-01, when open_board runs with isLanMode true, then the Board opens on this computer with the notice that LAN mode ended", async (t) => {
  const fake = await startLanFake(t, { nowMs: Date.parse("2036-01-01T00:00:00Z") });
  const { text, isError } = await fake.call("open_board", { board: "sales", isLanMode: true });
  assert.equal(isError, false, text);
  assert.match(text, / isLanMode=false /);
  assert.ok(text.endsWith('\nnotice: tell the user: "LAN mode ended after 2035-12-31: the certificate of LAN mode would use a key which NIST IR 8547 disallows from 2036. The board opened on this computer only."'), text);
  assert.deepEqual([fake.setups, fake.requests.some((request) => request.path === "/v1/start-lan-mode")], [[], false]);
});

// Spec: SCN-644, FR-1216
test("SCN-644 (MCP): given the clock at 2040-01-01, when open_board runs without isLanMode, then the reply is ok with isLanMode=false and no notice of LAN mode", async (t) => {
  const fake = await startLanFake(t, { nowMs: Date.parse("2040-01-01T00:00:00Z") });
  const { text, isError } = await fake.call("open_board", { board: "sales" });
  assert.deepEqual([isError, / isLanMode=false /.test(text), text.includes("LAN mode ended")], [false, true, false], text);
});

// Spec: SCN-229, FR-141, FR-1230, ADR-57
test("SCN-229: given isLanMode false, when open_board or create_board runs, then the call is refused with InvalidArguments and nothing runs", async (t) => {
  const fake = await startLanFake(t);
  for (const [tool, args] of [["open_board", { board: "sales", isLanMode: false }], ["create_board", { id: "sales", title: "T", isLanMode: false }]]) {
    const { text, isError } = await fake.call(tool, args);
    assert.deepEqual([isError, text.startsWith("InvalidArguments field=isLanMode")], [true, true], text);
  }
  assert.deepEqual(fake.setups, []);
});

// Summary: startFrameworkFake shall start a fake whose draw of "sales" replies DRAWN, for the bound Board "sales".
// @purity non-pure
async function startFrameworkFake(t) {
  const fake = await startFake(t, { "POST /v1/boards/sales/draw": DRAWN });
  fake.session.bind("sales");
  return fake;
}

// Spec: SCN-612, UC-25.OK, FR-1200, FR-336
test("SCN-612: Gray examples in the Slots of a frame", async (t) => {
  const fake = await startFrameworkFake(t);
  const reply = await fake.call("draw_framework", { framework: "swot", idPrefix: "s", examples: [{ slotNumber: 1, text: "Strong brand" }] });
  assert.equal(reply.isError, false, reply.text);
  const { elements } = fake.last().body;
  const examples = elements.filter((element) => /^s-ex\d+$/.test(element.id));
  assert.deepEqual(examples.map((element) => [element.id, element.text, element.strokeColor]), [["s-ex1", "Strong brand", HELP_COLOR]]);
  const entry = frameworkEntryOf(JSON.parse(fs.readFileSync(FRAMEWORKS_FILE, "utf8")), "swot");
  const firstSlot = buildFrameworkFrame(entry, { prefix: "s" }).slots[0];
  assert.deepEqual([examples[0].x, examples[0].y], [firstSlot.x, firstSlot.y]);
});

// Spec: FR-1200, FR-141
test("given an example for the Slot 99 of swot, when draw_framework runs, then InvalidArguments refuses it", async (t) => {
  const fake = await startFrameworkFake(t);
  const refused = await fake.call("draw_framework", { framework: "swot", idPrefix: "s", examples: [{ slotNumber: 99, text: "x" }] });
  assert.match(refused.text, /^InvalidArguments /);
});

// Spec: SCN-613, UC-25.OK, FR-1201
test("SCN-613: The default prefix of a frame", async (t) => {
  const fake = await startFake(t, {
    "GET /v1/boards/sales/board": { items: [{ id: "frame1-title", type: "text" }, { id: "frame10-title", type: "text" }, { id: "t2-h0", type: "line" }] },
    "POST /v1/boards/sales/draw": DRAWN,
  });
  fake.session.bind("sales");
  const reply = await fake.call("draw_framework", { framework: "swot" });
  assert.match(reply.text, / idPrefix=frame2( |$)/);
  const ids = fake.last().body.elements.map((element) => element.id);
  assert.ok(ids.length > 0 && ids.every((id) => id.startsWith("frame2-")), ids.join(","));
});

// Summary: codeOf shall return the error code of the first line of a tool result.
// @purity pure
function codeOf(text) {
  return text.split(" ")[0].split("\n")[0];
}

// Spec: SCN-622, G-1, FR-141, IMPS-716, IMPS-717
test("SCN-622: Top-level rules of an input schema - no input schema of tools/list has a top-level oneOf, anyOf, allOf, or not", () => {
  const list = TOOLS.map((tool) => tool.inputSchema);
  for (const schema of list) for (const key of ["oneOf", "anyOf", "allOf", "not"]) assert.equal(key in schema, false, key);
});

// Spec: SCN-622, G-1, FR-141, IMPS-717
test("SCN-622: Invalid tool arguments leave the Board waiting and send no activity", async (t) => {
  const fake = await watchedActivityCaller(t);
  const watch = fake.watch();
  const cases = [
    ["rename_board", {}, "InvalidArguments"],
    ["rename_board", { board: "sales" }, "InvalidArguments"],
    ["read_board", { textMaxChars: 5, includesWholeTexts: true }, "InvalidArguments"],
    ["read_board", { textMaxChars: 5, includesWholeTexts: false }, "InvalidArguments"],
    ["draw_mermaid", {}, "InvalidArguments"],
    ["draw_table", {}, "InvalidSource"],
    ["draw_skeletons", {}, "InvalidArguments"],
    ["draw_framework", { framework: "swot", examples: [{ slotNumber: 99, text: "x" }] }, "InvalidArguments"],
    ["edit_items", { ids: ["a"], figure: "fig-1", text: "x" }, "InvalidArguments"],
    ["edit_items", { ids: "a", figure: "fig-1", text: "x" }, "InvalidArguments"],
    ["delete_items", { ids: ["a"], figure: "fig-1" }, "InvalidIds"],
    ["scroll_view", {}, "InvalidArguments"],
    ["scroll_view", { focusId: "a", figure: "fig-1" }, "InvalidArguments"],
    ["export_png", { folder: "relative" }, "InvalidArguments"],
    ["import_svg", { file: "relative.svg" }, "InvalidArguments"],
  ];
  for (const [name, args, code] of cases) {
    const result = await fake.call(name, args);
    const { text } = result.content[0];
    assert.deepEqual([result.isError, codeOf(text)], [true, code], `${name} ${JSON.stringify(args)}: ${text}`);
    assert.deepEqual(fake.requests.filter((request) => request.path !== "/v1/debug-log"), []);
    assert.deepEqual(fake.pendingTimeouts(), []);
  }
  fake.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(watch.signal(), "waiting");
  assert.deepEqual(watch.checks, []);
});

"use strict";

// Summary: Tests of the 27 tools through the one wrapper, over HTTP against a fake Control API.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const SCRIPTS = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts");
const { TOOLS, createToolCaller, serverStarter } = require(path.join(SCRIPTS, "mcp"));
const { createControl } = require(path.join(SCRIPTS, "lib", "control-client"));
const { createServerGate } = require(path.join(SCRIPTS, "lib", "ensure-server"));
const { createSessionState } = require(path.join(SCRIPTS, "lib", "session-state"));

const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-tools-"));
const TOKEN = "TESTtoken0123456789";
const NOT_EQUAL = String.fromCharCode(0x2260);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const DRAWN = Object.freeze({ opId: 7, jobId: "j1", figure: "fig-7", ids: ["a", "b"], count: 2, x: 1, y: 2, width: 3, height: 4, image: false });
const SVG_ROOT = "<svg xmlns=\"http://www.w3.org/2000/svg\">";

test.after(() => fs.rmSync(FOLDER, { recursive: true, force: true }));

// Why: `routes` maps "METHOD /path" (without the query) to a body, or to a function of the request that gives
// { status, body } or a body. Every reply of a Board gets `board` and `sendCount`, as the wrapper of the API adds them.
// @purity non-pure
async function startFake(t, routes, options = {}) {
  const requests = [];
  const state = { sendCount: 0, status: { controlApiVersion: 2, state: "Serving", lan: false, loaded: 1, version: options.version || "9.9.9" } };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const [urlPath, query] = req.url.split("?");
      const request = { method: req.method, path: urlPath, query: query || "", body: text === "" ? undefined : JSON.parse(text) };
      const key = `${req.method} ${urlPath}`;
      if (key !== "POST /v1/debug" && key !== "GET /v1/status") requests.push(request);
      const all = { "GET /v1/status": () => state.status, "POST /v1/debug": {}, ...routes };
      const found = typeof all[key] === "function" ? all[key](request, state) : all[key];
      const { status, body } = found && found.status !== undefined && found.body !== undefined ? found : { status: found ? 200 : 404, body: found || { error: "NotFound" } };
      const id = /^\/v1\/boards\/([^/]+)/.exec(urlPath);
      const extra = id ? { board: id[1], sendCount: state.sendCount } : {};
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ v: 1, ...extra, ...body }));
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
  let now = new Date(2026, 0, 2, 3, 4, 5).getTime();
  const clock = { now: () => now, delay: async (ms) => { now += ms; } };
  const config = { controlPort: 47831, dataRoot: FOLDER, openBrowser: true, version: "9.9.9", clientPath: "/plugin/client.js", trustCommand: () => "trust-it" };
  const gate = createServerGate({ control, startServer: async () => ({ ok: false, json: {} }), clock });
  const callTool = createToolCaller({ config, control, session, gate, clock, openBrowser: (url) => opened.push(url), log: (line) => logged.push(line) });
  const call = async (name, args = {}) => {
    const result = await callTool(name, args);
    return { text: result.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), isError: result.isError === true, content: result.content };
  };
  return { call, requests, state, session, opened, logged, last: () => requests[requests.length - 1] };
}

// @purity pure
function openReply(extra = {}) {
  return {
    id: "sales", title: "Sales\nplan", pageCount: 1, watchers: { count: 1, names: ["x"] }, watcherOfSession: null, wasLoaded: true, lineHeight: 1.6,
    url: `http://127.0.0.1:1/b/sales/#t=${TOKEN}`, lanUrls: [], ...extra,
  };
}

// Spec: FR-706, FR-707, FR-708, FR-709, FR-148, FR-556, FR-425, NFR-015, SC-200
test("open_board: the watch line, or watching= with no watch line; the link stays out of the reply", async (t) => {
  let watcherOfSession = null;
  const fake = await startFake(t, { "POST /v1/boards/sales/open": () => openReply({ watcherOfSession }) });
  const first = await fake.call("open_board", { board: "sales", lineHeight: 1.6 });
  assert.equal(first.text, [
    "ok open board=sales title=\"Sales\\nplan\" pages=1 watchers=1 names=x lan=false lineHeight=1.6 version=9.9.9 browser=skipped",
    "watch: node \"/plugin/client.js\" watch --board sales --as claude-a1b2 --session a1b2c3d4",
  ].join("\n"));
  assert.ok(first.text.length <= 300);
  assert.deepEqual(fake.last().body, { session: "a1b2c3d4", lineHeight: 1.6 });
  watcherOfSession = "claude-a1b2-2";
  const second = await fake.call("open_board", { board: "sales", as: "wb-x" });
  assert.match(second.text, / watching=claude-a1b2-2$/);
  assert.equal(second.text.includes("watch:"), false);
  watcherOfSession = null;
  assert.match((await fake.call("open_board", { board: "sales" })).text, / --as wb-x --session /, "an omitted as is the as of the last call");
  fake.state.status = { ...fake.state.status, lan: true };
  assert.match((await fake.call("open_board", { board: "sales" })).text, /\ntrust: the user may run this once in a terminal; never run it yourself: trust-it$/);
  for (const bad of ["a b", "x>y", "a\"b", "$(x)", "`x`", "a".repeat(33)]) assert.match((await fake.call("open_board", { board: "sales", as: bad })).text, /^InvalidArguments field=as /, bad);
});

// Spec: FR-697, FR-234, FR-749, FR-150, SC-165
test("the browser opens only when no Page comes back within 6 s, and at once for a new Board", async (t) => {
  let polls = 0;
  const pages = { count: 0 };
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply({ pageCount: 0, wasLoaded: false }),
    "POST /v1/boards": { id: "sales", title: "T" },
    "GET /v1/boards/sales/status": () => {
      polls += 1;
      return { pageCount: polls > 3 ? pages.count : 0 };
    },
  });
  pages.count = 1;
  assert.match((await fake.call("open_board", { board: "sales" })).text, / pages=1 .* browser=skipped/);
  assert.deepEqual(fake.opened, []);
  pages.count = 0;
  assert.match((await fake.call("open_board", { board: "sales" })).text, / pages=0 .* browser=opened/);
  assert.deepEqual(fake.opened, [`http://127.0.0.1:1/b/sales/#t=${TOKEN}`]);
  polls = 0;
  assert.match((await fake.call("create_board", { id: "sales", title: "T" })).text, / created=true .* browser=opened/);
  assert.equal(polls, 0, "a new Board has no Page to wait for");
});

// Spec: FR-704, FR-705, FR-680, FR-149, SC-199
test("open and create errors name the next tool; NoSuchBoard ends the binding; a Token in an error is hidden", async (t) => {
  let mode = "ok";
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": () => ({
      ok: openReply(), gone: { status: 404, body: { error: "NoSuchBoard", message: `no board at #t=${TOKEN} ${TOKEN}` } },
      archived: { status: 409, body: { error: "BoardArchived" } },
    })[mode],
    "POST /v1/boards": { status: 409, body: { error: "BoardExists", id: "sales", title: "Old", archived: true } },
  });
  await fake.call("open_board", { board: "sales" });
  mode = "archived";
  assert.equal((await fake.call("open_board", { board: "sales" })).text, "BoardArchived\nnext: call restore_board, then open_board");
  mode = "gone";
  const gone = await fake.call("open_board", { board: "sales" });
  assert.equal(gone.text, "NoSuchBoard message=\"no board at #t=[token] [token]\"\nnext: call create_board, or list_boards to find the id");
  assert.match((await fake.call("read_status")).text, /^NoBoard .*\nnext: call open_board$/);
  assert.match((await fake.call("create_board", { id: "sales", title: "T" })).text, /^BoardExists id=sales title="Old" archived=true\nnext: same topic: /);
  assert.match((await fake.call("open_board", { board: "../x" })).text, /^InvalidBoardId field=board /);
});

// Spec: FR-221, FR-727, FR-730, FR-757, FR-758, FR-759, FR-760, FR-761, FR-762, FR-763, FR-180, FR-254, SC-193, SC-194
test("unread=N ends every reply of the Board until read_messages shows the Sends; the answer goes to the newest Message", async (t) => {
  const record = (seq) => ({ seq, atMs: 1000 + seq, sent: { messages: [{ id: `m${seq}`, text: `t${seq}` }], changes: [] } });
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply(),
    "POST /v1/boards/sales/signal": {},
    "POST /v1/boards/sales/say": { ids: ["ans"], x: 5, y: 6 },
    "GET /v1/boards/sales/sends": ({ query }, { sendCount }) => {
      const since = /since=(\d+)/.exec(query);
      if (!since) return record(Number(/atMs=(\d+)/.exec(query)[1]) - 1000);
      const all = Array.from({ length: sendCount }, (_, i) => record(i + 1)).slice(-20);
      const sends = all.filter((entry) => entry.seq > Number(since[1]));
      return { sends, lost: Math.max(0, (all.length > 0 ? all[0].seq - 1 : 0) - Number(since[1])) };
    },
  });
  await fake.call("open_board", { board: "sales" });
  assert.equal((await fake.call("read_messages")).text, "NoSent\nnext: nothing was sent yet; wait for the next Send");
  fake.state.sendCount = 2;
  assert.match((await fake.call("open_board", { board: "sales" })).text, /\nunread=2$/, "a later open keeps the count");
  assert.equal((await fake.call("show_activity", { state: "working" })).text, "ok signal=working\nunread=2");
  assert.equal((await fake.call("read_messages", { atMs: 1001 })).text, "sent atMs=1001 messages=1 changes=0 untrusted=true\nmsg m1 \"t1\"\nunread=2");
  await fake.call("write_answer", { text: "a" });
  assert.equal(fake.last().body.answeredId, "m1");
  fake.state.sendCount = 3;
  const read = await fake.call("read_messages");
  assert.deepEqual(read.text.split("\n").filter((line) => line.startsWith("msg")), ["msg m1 \"t1\"", "msg m2 \"t2\"", "msg m3 \"t3\""]);
  assert.match(read.text, /^sends=3 untrusted=true\n/);
  assert.equal(read.text.includes("unread="), false);
  assert.deepEqual(fake.requests.slice(-2).map((r) => r.path), ["/v1/boards/sales/signal", "/v1/boards/sales/sends"], "reading shows first");
  await fake.call("write_answer", { text: "a" });
  assert.equal(fake.last().body.answeredId, "m3");
  await fake.call("write_answer", { text: "a", at: { x: 1, y: 2 } });
  assert.deepEqual(fake.last().body, { text: "a", at: { x: 1, y: 2 } });
  assert.match((await fake.call("read_messages")).text, /^sent atMs=1003 .*sends=1 untrusted=true\nmsg m3 "t3"$/, "with nothing unread, the last Send");
  fake.state.sendCount = 28;
  const many = await fake.call("read_messages");
  assert.match(many.text, /^sends=20 lost=5 untrusted=true\n/);
  fake.state.sendCount = 1;
  assert.match((await fake.call("read_messages")).text, /^sent atMs=1001 /, "a count that started again");
});

// Spec: FR-310, FR-760, NFR-31
test("page 2 of read_messages shows the rest of the same Sends, and a Send that came meanwhile stays unread", async (t) => {
  const record = (seq) => ({ seq, atMs: seq, sent: { messages: Array.from({ length: 10 }, (_, i) => ({ id: `m${seq}-${i}`, text: "x".repeat(450) })), changes: [] } });
  const fake = await startFake(t, {
    "POST /v1/boards/sales/open": openReply(),
    "POST /v1/boards/sales/signal": { status: 409, body: { error: "BoardStopped" } },
    "GET /v1/boards/sales/sends": ({ query }, { sendCount }) => ({
      sends: Array.from({ length: sendCount }, (_, i) => record(i + 1)).filter((entry) => entry.seq > Number(/since=(\d+)/.exec(query)[1])), lost: 0,
    }),
  });
  await fake.call("open_board", { board: "sales" });
  fake.state.sendCount = 1;
  const seen = [];
  const first = await fake.call("read_messages");
  assert.match(first.text, /\nmore=\d+ page=2$/);
  fake.state.sendCount = 2;
  const second = await fake.call("read_messages", { page: 2 });
  assert.match(second.text, /\nunread=1$/);
  for (const page of [first, second]) seen.push(...page.text.split("\n").filter((line) => line.startsWith("msg")).map((line) => line.split(" ")[1]));
  assert.deepEqual(seen, record(1).sent.messages.map((m) => m.id));
  assert.match((await fake.call("read_messages", { page: 9 })).text, /^InvalidPage page=9 last=2\n/);
  assert.match((await fake.call("read_messages")).text, /^sent atMs=2 /);
  assert.match((await fake.call("read_messages", { full: "m1-3" })).text, /^msg m1-3 chars=450 untrusted=true\n"x{450}"$/);
  assert.match((await fake.call("read_messages", { full: "nope" })).text, /^UnknownItem ids=nope\n/);
});

// Spec: FR-133, FR-542, FR-309, NFR-015
test("write_answer: the not-equal sign, a moved place, overlaps, and a queued answer, at most 200 characters", async (t) => {
  let reply = { ids: Array.from({ length: 9 }, (_, i) => String(i).padStart(64, "x")), x: -70, y: 412, moved: true, requested: { x: -70, y: 12 }, overlaps: ["p".repeat(64), "q".repeat(64)] };
  const fake = await startFake(t, { "POST /v1/boards/sales/say": () => reply });
  fake.session.bind("sales");
  const { text } = await fake.call("write_answer", { text: `1 ${NOT_EQUAL} 2` });
  assert.equal(fake.last().body.text, "1 != 2");
  assert.match(text, /^ok say ids=\S+ at=-70,412 moved=true requested=-70,12 overlaps=2 ids=\S+ replaced=1$/);
  assert.ok(text.length <= 184, `${text.length}`);
  reply = { status: 202, body: { queued: true, jobId: "j", pageCount: 0 } };
  assert.equal((await fake.call("write_answer", { text: "a" })).text, "queued say pages=0");
});

// Spec: FR-134, FR-543, FR-544, FR-137, FR-139, FR-138, FR-264, FR-262, FR-631, FR-632
test("the draw tools send the chosen block, the table as lines with isTable, and never quote the content of a file", async (t) => {
  let drawReply = DRAWN;
  const fake = await startFake(t, {
    "GET /v1/boards/sales/board": { items: [{ id: "t1-h0", type: "line" }] },
    "POST /v1/boards/sales/mermaid": DRAWN,
    "POST /v1/boards/sales/draw": () => drawReply,
  });
  fake.session.bind("sales");
  const spec = path.join(FOLDER, "spec.md");
  fs.writeFileSync(spec, `# A\n\`\`\`mermaid\ngraph LR\n  A --> B : a ${NOT_EQUAL} b\n  style A fill:#f00\n\`\`\`\n| a | b |\n|---|---|\n| 1 | 2 |\n\`\`\`json\n[{"type":"text","text":"SECRET ${NOT_EQUAL}"}]\n\`\`\`\n\`\`\`json\n{SECRET\n\`\`\`\n`);
  assert.equal((await fake.call("draw_mermaid", { file: spec, heading: "a", style: "clean" })).text, "ok op=7 kind=mermaid figure=fig-7 n=2 box=1,2,3,4 ids=a,b stripped=1 replaced=1");
  assert.deepEqual(fake.last().body, { source: "graph LR\n  A --> B : a != b", style: "clean" });
  assert.equal((await fake.call("draw_table", { file: spec, block: 1, at: { x: 0, y: 0 } })).text, "ok op=7 kind=table figure=fig-7 n=2 box=1,2,3,4 prefix=t2");
  const { body } = fake.last();
  assert.deepEqual([body.isTable, body.at, body.elements[0].id], [true, { x: 0, y: 0 }, "t2-head"]);
  assert.equal((await fake.call("draw_skeletons", { file: spec, block: 1 })).text, "ok op=7 kind=draw figure=fig-7 n=2 box=1,2,3,4 ids=a,b replaced=1");
  assert.deepEqual(fake.last().body, { elements: [{ type: "text", text: "SECRET !=" }] });
  drawReply = { status: 400, body: { error: "InvalidElements", index: 0, field: "text", message: "text SECRET is wrong" } };
  const refused = await fake.call("draw_skeletons", { file: spec, block: 1 });
  assert.equal(refused.text, `InvalidElements index=0 field=text path=${JSON.stringify(spec)}\nnext: fix that field of that item in the file`);
  const broken = await fake.call("draw_skeletons", { file: spec, block: 2 });
  assert.match(broken.text, /^InvalidSource field=elements "this is no JSON" path=/);
  assert.equal(broken.text.includes("SECRET"), false);
  const before = fake.requests.length;
  for (const [name, args] of [
    ["draw_mermaid", {}], ["draw_mermaid", { source: "a", file: spec }], ["draw_mermaid", { file: spec }], ["draw_mermaid", { file: spec, block: 9 }],
    ["draw_table", { rows: [["a"]], file: spec, block: 1 }], ["draw_table", { file: spec }], ["draw_table", { file: spec, block: 9 }], ["draw_skeletons", {}],
  ]) assert.equal((await fake.call(name, args)).isError, true, JSON.stringify(args));
  assert.equal(fake.requests.length, before, "a refused input posts nothing");
});

// Spec: FR-261, FR-311, FR-614, FR-301, FR-636, SC-218
test("edit, delete, and undo: the figure form, the skipped growth, and why the counts differ", async (t) => {
  const fake = await startFake(t, {
    "POST /v1/boards/sales/edit": { opId: 8, ids: ["a", "b"], tableResizeSkipped: "missingLine,tooLarge" },
    "POST /v1/boards/sales/delete": { opId: 9, ids: ["a", "a-label"], count: 1 },
    "POST /v1/boards/sales/undo": { opId: 9, kind: "delete", restored: 1 },
  });
  fake.session.bind("sales");
  assert.equal((await fake.call("edit_items", { figure: "fig-3", bg: "transparent" })).text, "ok op=8 kind=edit ids=2 tableResizeSkipped=missingLine,tooLarge");
  assert.deepEqual(fake.last().body, { figure: "fig-3", change: { backgroundColor: "transparent" } });
  assert.equal((await fake.call("delete_items", { ids: ["a", "a-label"] })).text, "ok op=9 kind=delete count=1 asked=2 withLabels=1");
  assert.equal((await fake.call("delete_items", { figure: "fig-3", confirm: true })).text, "ok op=9 kind=delete count=1 withLabels=1");
  assert.deepEqual(fake.last().body, { figure: "fig-3", confirm: true });
  assert.match((await fake.call("delete_items", { ids: ["a"], all: true })).text, /^InvalidIds /);
  assert.equal((await fake.call("undo_operation", { force: true })).text, "ok undo op=9 kind=delete restored=1");
  assert.deepEqual(fake.last().body, { force: true });
});

// Spec: FR-185, FR-604, FR-605, FR-775, FR-726, FR-256, FR-621
test("read_status, read_board, and find_cell", async (t) => {
  const line = (id, x, y, dx, dy) => ({ id, type: "line", x, y, width: dx, height: dy, points: [[0, 0], [dx, dy]], text: null });
  let status = { title: "T", pageCount: 1, watchers: { count: 0, names: [] }, queueLength: 0, unsent: 2, itemCount: 4, undoCount: 1, signal: "none", loaded: true };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/status": () => status,
    "GET /v1/boards/sales/board": { items: [line("t1-h0", 0, 0, 100, 0), line("t1-h1", 0, 50, 100, 0), line("t1-v0", 0, 0, 0, 50), line("t1-v1", 100, 0, 0, 50)] },
  }, { version: "9.9.8" });
  fake.session.bind("sales");
  assert.equal((await fake.call("read_status")).text, "state=running board=sales title=\"T\" version=9.9.8 lan=false pageCount=1 watchers=0 queueLength=0 unsent=2 itemCount=4 undoCount=1 signal=none pluginVersion=9.9.9 restart=needed");
  status = { ...status, loaded: false };
  assert.match((await fake.call("read_status")).text, /^state=unloaded /);
  assert.equal((await fake.call("find_cell", { x: 10, y: 10 })).text, "ok cell=t1-r1c1 table=t1 row=1 col=1 filled=false box=0,0,100,50");
  assert.equal((await fake.call("find_cell", { x: 100, y: 10 })).text, "ok cell=none");
  assert.match((await fake.call("read_board", { region: { x: 0, y: 0, width: 0, height: 5 } })).text, /^InvalidRegion /);
  assert.match((await fake.call("read_board", { page: 2 })).text, /^InvalidPage page=2 last=1\nnext: /);
});

// Spec: FR-123, FR-619, SC-122
test("take_screenshot sends the region and the scale 0.5, returns the picture, and keeps unread= after it", async (t) => {
  const shot = path.join(FOLDER, "shot.png");
  const fake = await startFake(t, { "POST /v1/boards/sales/shot": { path: shot } });
  fake.session.bind("sales");
  fake.session.noteReply("sales", 0);
  fake.state.sendCount = 1;
  fs.writeFileSync(shot, PNG);
  const { content } = await fake.call("take_screenshot", { region: { x: 0, y: 0, width: 5, height: 5 } });
  assert.deepEqual(fake.last().body, { scale: 0.5, region: { x: 0, y: 0, width: 5, height: 5 } });
  assert.deepEqual([content[0].type, content[0].data, content[1].text], ["image", PNG.toString("base64"), "ok shot size=1x1\nunread=1"]);
  assert.equal(fs.existsSync(shot), false);
  assert.match((await fake.call("take_screenshot", { as: "path" })).text, /^ok shot path=/);
});

// Spec: FR-215, FR-216, FR-206, FR-729, FR-713, SC-181
test("the lifecycle tools: rows, a rename that the session follows, and the binding after archive, delete, and close", async (t) => {
  const boards = [{ id: "sales", title: "A\tB", loaded: true, pageCount: 1, watchers: { count: 2, names: ["x", "y"] }, lastUsedMs: new Date(2026, 0, 2, 3, 4).getTime(), archived: false }];
  const fake = await startFake(t, {
    "GET /v1/boards": { boards },
    "POST /v1/boards/sales/rename": ({ body }) => ({ id: body.id || "sales", title: body.title || "T", ...(body.id ? { board: body.id } : {}) }),
    "POST /v1/boards/sales2/archive": {}, "POST /v1/boards/sales2/restore": {}, "DELETE /v1/boards/sales2": {},
    "POST /v1/boards/sales2/close": { wasLoaded: true, serverStopping: true },
  });
  assert.equal((await fake.call("list_boards")).text, "boards=1\nid\ttitle\tloaded\tpages\twatchers\tlastUsed\nsales\tA B\ttrue\t1\t2:x,y\t2026-01-02 03:04");
  assert.match((await fake.call("list_boards", { archived: true })).text, /\tarchived\n.*\tfalse$/);
  assert.equal(fake.last().query, "archived=1");
  fake.session.bind("sales");
  assert.match((await fake.call("rename_board", { board: "sales" })).text, /^InvalidArguments /);
  assert.equal((await fake.call("rename_board", { board: "sales", title: "N" })).text, "ok rename board=sales title=\"N\"");
  assert.equal((await fake.call("rename_board", { board: "sales", id: "sales2" })).text, "ok rename board=sales2 title=\"T\" movedFrom=sales");
  assert.equal(fake.session.resolveBoard({}), "sales2");
  assert.equal((await fake.call("close_board")).text, "ok close board=sales2 wasLoaded=true serverStopped=true");
  assert.match((await fake.call("close_board")).text, /^NoBoard /);
  fake.session.bind("sales2");
  assert.equal((await fake.call("archive_board", { board: "sales2" })).text, "ok archive board=sales2");
  assert.match((await fake.call("read_status")).text, /^NoBoard /);
  assert.equal((await fake.call("restore_board", { board: "sales2" })).text, "ok restore board=sales2");
  assert.equal((await fake.call("delete_board", { board: "sales2", confirm: true })).text, "ok delete board=sales2");
  assert.deepEqual(fake.last().body, { confirm: true });
  await fake.call("delete_board", { board: "sales2", confirm: false });
  assert.deepEqual(fake.last().body, { confirm: false });
});

// Spec: FR-216b, FR-243, FR-770
test("close_board stops a Server of another version as a whole; every other tool says ServerOutdated", async (t) => {
  let hasStopped = false;
  const fake = await startFake(t, { "POST /v1/stop": () => { hasStopped = true; return {}; } });
  fake.state.status = { lan: false, version: "0.7.16" };
  fake.session.bind("sales");
  assert.match((await fake.call("read_board")).text, /^ServerOutdated controlApiVersion=none needed=2\nnext: ask the user; after a yes in the chat, call close_board, then open_board$/);
  assert.match((await fake.call("close_board")).text, /^ServerStopping /, "the fake never exits, so the wait of 5 s ends");
  assert.equal(hasStopped, true);
});

// Spec: FR-273, FR-812, FR-813, FR-274, FR-821, FR-276, FR-831, FR-834, FR-275, FR-824, SCN-244, SCN-245, SCN-246, SCN-247
test("the file tools write one new file, refuse a bad path before any request, and send the content only", async (t) => {
  const file = { type: "excalidraw", version: 2, elements: [], files: {} };
  let exported = { png: PNG.toString("base64"), width: 1, height: 1 };
  const placed = { opId: 4, figure: "fig-4", ids: ["i"], x: 1, y: 2, width: 3, height: 4 };
  const fake = await startFake(t, {
    "GET /v1/boards/sales/excalidraw": { file },
    "POST /v1/boards/sales/load": { opId: null, figure: null, count: 0, dropped: 2, x: 0, y: 0, width: 0, height: 0 },
    "POST /v1/boards/sales/export": () => exported,
    "POST /v1/boards/sales/import": placed,
  });
  fake.session.bind("sales");
  const out = fs.mkdtempSync(path.join(FOLDER, "out-"));
  const saved = path.join(fs.realpathSync(out), "whiteboard-20260102-030405.excalidraw");
  assert.equal((await fake.call("save_excalidraw", { folder: out })).text, `ok save path=${JSON.stringify(saved)}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(saved, "utf8")), file);
  assert.match((await fake.call("save_excalidraw", { folder: out })).text, /^FileExists path=.*\nnext: call again in a moment, or use another folder$/);
  assert.equal((await fake.call("load_excalidraw", { file: saved, at: { x: 1, y: 1 } })).text, "ok op=none kind=load n=0 box=0,0,0,0 dropped=2");
  assert.deepEqual(fake.last().body, { file, at: { x: 1, y: 1 } });
  assert.equal((await fake.call("export_png", { folder: out, figure: "fig-1", exclude: ["b"], scale: 2 })).text, `ok export path=${JSON.stringify(saved.replace("excalidraw", "png"))} size=1x1`);
  assert.deepEqual(fake.last().body, { format: "png", figure: "fig-1", exclude: ["b"], scale: 2 });
  const png = saved.replace("excalidraw", "png");
  assert.equal((await fake.call("import_png", { file: png })).text, "ok op=4 kind=import figure=fig-4 box=1,2,3,4");
  assert.deepEqual(fake.last().body, { mimeType: "image/png", dataUrl: `data:image/png;base64,${PNG.toString("base64")}` });
  fs.rmSync(png);
  exported = { png: Buffer.from("no picture").toString("base64"), width: 1, height: 1 };
  assert.match((await fake.call("export_png", { folder: out })).text, /^JobFailed /);
  assert.equal(fs.existsSync(png), false, "bytes that are no PNG make no file");
  const fakePng = path.join(FOLDER, "fake.png");
  fs.writeFileSync(fakePng, "x".repeat(50));
  const before = fake.requests.length;
  for (const [name, args] of [
    ["save_excalidraw", { folder: "boards" }], ["load_excalidraw", { file: "board.excalidraw" }], ["load_excalidraw", { file: fakePng }], ["import_png", { file: "scan.png" }],
    ["import_png", { file: fakePng }], ["import_svg", { file: fakePng }], ["export_svg", { folder: path.join(FOLDER, "nope") }],
  ]) assert.equal((await fake.call(name, args)).isError, true, `${name} ${JSON.stringify(args)}`);
  assert.equal(fake.requests.length, before);
});

// Spec: FR-278, FR-833, FR-834, FR-283, FR-285, FR-848, FR-851, FR-852, FR-874, FR-875, SC-175, SC-176, SC-196
test("export_svg puts the same original back, keeps the PNG of a changed or missing file, and writes no unsafe SVG", async (t) => {
  const original = path.join(FOLDER, "logo.svg");
  fs.writeFileSync(original, `${SVG_ROOT}<script>x()</script></svg>`);
  let links = [];
  let svg = `${SVG_ROOT}<symbol id="image-one"><image href="data:image/png;base64,AA=="></image></symbol></svg>`;
  const fake = await startFake(t, {
    "POST /v1/boards/sales/import": { opId: 4, figure: "fig-4", ids: ["i"], x: 1, y: 2, width: 3, height: 4 },
    "POST /v1/boards/sales/export": () => ({ svg, links }),
  });
  fake.session.bind("sales");
  await fake.call("import_svg", { file: original });
  const { link, mimeType } = fake.last().body;
  const bytes = fs.readFileSync(original);
  assert.equal(mimeType, "image/svg+xml");
  assert.deepEqual(link, { path: fs.realpathSync(original), sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length });
  links = [{ fileId: "one", ...link }];
  const exportTo = async () => {
    const out = fs.mkdtempSync(path.join(FOLDER, "svg-"));
    const { text } = await fake.call("export_svg", { folder: out });
    const names = fs.readdirSync(out);
    return { text, file: names.length === 0 ? null : fs.readFileSync(path.join(out, names[0]), "utf8") };
  };
  const same = await exportTo();
  assert.match(same.text, / svg_original=1 png_kept=0$/);
  assert.equal(same.file, svg.replace("data:image/png;base64,AA==", `data:image/svg+xml;base64,${bytes.toString("base64")}`));
  links = [{ fileId: "gone", ...link }];
  assert.match((await exportTo()).text, / svg_original=0 png_kept=1\nkept as PNG: "logo.svg" not in the export$/);
  links = [{ fileId: "one", ...link }];
  fs.appendFileSync(original, " ");
  const changed = await exportTo();
  assert.match(changed.text, / svg_original=0 png_kept=1\nkept as PNG: "logo.svg" changed$/);
  assert.equal(changed.file, svg);
  fs.rmSync(original);
  assert.match((await exportTo()).text, /\nkept as PNG: "logo.svg" missing$/);
  svg = `${SVG_ROOT}<g onload="x()"></g></svg>`;
  const unsafe = await exportTo();
  assert.match(unsafe.text, /^UnsafeExport reason="attribute onload"\nnext: the page answered with an unsafe SVG/);
  assert.equal(unsafe.file, null, "nothing is written");
});

// Spec: FR-596, FR-764, FR-540
test("read_messages reads sends.json when no Server runs; another tool says NoServer", async (t) => {
  const folder = path.join(FOLDER, "boards", "sales");
  fs.mkdirSync(folder, { recursive: true });
  const sends = [1, 2].map((seq) => ({ seq, atMs: seq, sent: { messages: [{ id: `m${seq}`, text: "hi" }], changes: [] } }));
  fs.writeFileSync(path.join(folder, "sends.json"), JSON.stringify({ v: 1, sendCount: 2, sends }));
  const control = createControl(1);
  const session = createSessionState("a1b2c3d4");
  const clock = { now: () => 0, delay: async () => undefined };
  const gate = createServerGate({ control, startServer: async () => ({ ok: false, json: {} }), clock });
  const callTool = createToolCaller({ config: { dataRoot: FOLDER }, control, session, gate, clock, openBrowser: () => undefined, log: () => undefined });
  const textOf = async (name, args) => (await callTool(name, args)).content[0].text;
  assert.match(await textOf("read_messages", { board: "sales" }), /^sent atMs=2 .*\nmsg m2 "hi"$/);
  assert.match(await textOf("read_messages", { board: "sales", atMs: 1 }), /^sent atMs=1 /);
  assert.equal(await textOf("read_messages", { board: "other" }), "NoServer the board is not running\nnext: call open_board to restart the board");
  assert.equal(await textOf("read_board", { board: "sales" }), "NoServer the board is not running\nnext: call open_board to restart the board");
  t.diagnostic("port 1 has no listener");
});

// Spec: FR-767, FR-701, FR-131, FR-157
test("the Server starts with --no-board in the Data Root; LAN mode runs the setup first and stops at its failure", async () => {
  const runs = [];
  const config = { dataRoot: "/data", boardPort: 1, controlPort: 2, idleStopMin: "5", idleStopMs: "" };
  const start = serverStarter(config, async (script, args) => {
    runs.push([script, ...args]);
    return { ok: true, json: {} };
  });
  await start(true);
  assert.deepEqual(runs, [
    ["setup.js", "--lan", "--data", "/data", "--forge-dir", "/data"],
    ["board.js", "start", "--no-board", "--data", "/data", "--port", "1", "--control-port", "2", "--lan", "--idle-stop-min", "5"],
  ]);
  const failing = (json) => serverStarter(config, async () => ({ ok: false, json }))(true);
  await assert.rejects(failing({ step: "npm", tail: ["x"] }), (error) => error.code === "LanSetupFailed" && error.detail === "step=npm \"x\"");
  await assert.rejects(failing({ error: "MigrationFailed", step: "migration" }), (error) => error.code === "MigrationFailed");
});

// Spec: FR-141, FR-148, FR-149, SC-123
test("after an open, no tool reply and no log line holds the Token, whatever the Server sends", async (t) => {
  const evil = { status: 500, body: { error: "Internal", message: `x ${TOKEN} http://h/#t=${TOKEN}`, field: TOKEN, ids: [TOKEN], title: TOKEN } };
  const routes = new Proxy({ "POST /v1/boards/sales/open": openReply() }, { get: (target, key) => target[key] || evil, ownKeys: (target) => Reflect.ownKeys(target) });
  const fake = await startFake(t, routes);
  await fake.call("open_board", { board: "sales" });
  fake.session.bind("sales");
  for (const tool of TOOLS) {
    const args = { board: "sales", confirm: true, text: "a", state: "none", x: 1, y: 1, source: "graph LR", rows: [["a"]], ids: ["a"], set: "a", dx: 1, elements: [{}], folder: FOLDER };
    const known = Object.fromEntries(Object.entries(args).filter(([key]) => tool.inputSchema.properties[key] !== undefined));
    const { text } = await fake.call(tool.name, known);
    assert.equal(text.includes(TOKEN), false, `${tool.name}: ${text}`);
  }
  assert.equal(fake.logged.join().includes(TOKEN), false);
  assert.match((await fake.call("nope")).text, /^UnknownTool "nope"\nnext: use a tool from tools\/list$/);
  assert.equal((await fake.call("write_answer", {})).text, "InvalidArguments field=text \"text is required\"\nnext: fix that argument and call again");
});

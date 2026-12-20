"use strict";

// Summary: Tests of one Loaded Board through its Host, with a fake clock, fake Pages, and a Data Root of its own.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { createBoardHost } = require(path.join(LIB, "board-host"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createEventSink } = require(path.join(LIB, "event-sink"));

const START_MS = Date.UTC(2026, 11, 1);
// Why: The head of a PNG of 7 x 5 px is enough for the check of the signature and the size.
const PNG = Buffer.from("89504e470d0a1a0a0000000d494844520000000700000005080600000000000000", "hex").toString("base64");
const PNG_URL = `data:image/png;base64,${PNG}`;
const PNG_ID = crypto.createHash("sha1").update(PNG_URL).digest("hex");

// @purity non-pure
function fakeClock() {
  let nowMs = START_MS;
  let nextId = 1;
  const timers = new Map();
  // @purity non-pure
  const add = (fn, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { fn, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
    timers,
    now: () => nowMs,
    setTimeout: (fn, ms) => add(fn, ms, null),
    setInterval: (fn, ms) => add(fn, ms, ms),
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
        timer.fn();
      }
      nowMs = untilMs;
    },
  };
}

// @purity non-pure
function setup(t, { flags = [], seed = null } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-session-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data", folder, "--shot-dir", path.join(folder, "shots"), ...flags], os.tmpdir(), folder);
  const clock = fakeClock();
  const log = [];
  const events = createEventSink({ write: (line) => log.push(JSON.parse(line)), nowMs: clock.now, secrets: [] });
  const catalog = createBoardCatalog(folder, clock.now);
  let nonce = 1;
  let elementNumber = 0;
  const host = createBoardHost({
    catalog, config, events, clock, networkOf: () => ({ addresses: [], interfaces: [], caPort: null, routeAddress: null }),
    onEmpty: () => {},
    nonce: () => { nonce += 1; return nonce; },
    newId: () => { elementNumber += 1; return `new-${elementNumber}`; },
  });
  host.start();
  host.create({ id: "plan", title: "Plan" });
  const paths = catalog.pathsOf("plan");
  if (seed) fs.writeFileSync(paths.board, JSON.stringify({ v: 1, elements: seed }));
  host.open("plan", {});
  return {
    host, clock, log, paths, folder, catalog, session: host.sessionFor("plan"),
    eventsOf: (name) => log.filter((event) => event.event === name),
  };
}

// @purity non-pure
function join(session, pageId = "page-0001") {
  const got = [];
  const page = session.addPage(pageId, (type, data) => got.push({ type, data }), true, () => got.push({ type: "end" }));
  return { got, pageId, remove: page.remove, last: (type) => got.filter((m) => m.type === type).map((m) => m.data).pop() };
}

// @purity pure
function el(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 50, height: 50, updated: START_MS, ...extra };
}

// @purity pure
function text(id, words, extra = {}) {
  return el(id, { type: "text", text: words, width: 100, height: 25, fontSize: 20, fontFamily: 5, ...extra });
}

// Summary: tableSeed is a table of lines, 2 columns of 100 px and 2 rows of 60 px, with a text in r1c1 and r1c2.
// @purity pure
function tableSeed() {
  const claude = { customData: { grwbKind: "claudeItem" } };
  const line = (id, x, y, dx, dy) => el(id, { type: "line", x, y, width: dx, height: dy, points: [[0, 0], [dx, dy]], ...claude });
  return [
    line("t1-h0", 0, 0, 200, 0), line("t1-h1", 0, 60, 200, 0), line("t1-h2", 0, 120, 200, 0),
    line("t1-v0", 0, 0, 0, 120), line("t1-v1", 100, 0, 0, 120), line("t1-v2", 200, 0, 0, 120),
    text("t1-r1c1", "a", { x: 20, y: 20, width: 20, ...claude }),
    text("t1-r1c2", "b", { x: 120, y: 20, width: 20, ...claude }),
  ];
}

// Spec: IMPS-21, FR-202, IMPS-310, FR-425
test("hello tells the Board, the title, the line height, and the Watchers (FR-022, FR-202, FR-320, IMPS-310)", (t) => {
  const { session, host } = setup(t);
  session.openWatch("wb-a", "s1", () => {}, () => {});
  const page = join(session);
  const hello = page.last("hello");
  assert.deepEqual([hello.boardId, hello.title, hello.lineHeight, hello.watchers, hello.leader, hello.idleStopAtMs, hello.join],
    ["plan", "Plan", 1.6, { count: 1, names: ["wb-a"] }, true, null, []]);
  host.open("plan", { lineHeight: 2 });
  assert.deepEqual(page.last("lineHeight"), { value: 2 });
  assert.equal(join(session, "page-0002").last("hello").lineHeight, 2);
});

// Spec: IMPS-65, IMPS-76
test("Send folds a moved figure into one line, and the number on the button says the same (FR-302, Q-2)", (t) => {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const { session, clock, eventsOf } = setup(t, { seed: [el("a", figure), el("b", { x: 100, ...figure })] });
  const page = join(session);
  session.receiveElements(page.pageId, [el("a", { x: 300, version: 2 }), el("b", { x: 400, version: 2 })], null);
  clock.advance(250);
  assert.deepEqual(page.last("inbox"), { unsent: 1, autoSend: false });
  assert.equal(session.status().unsent, 1);
  assert.deepEqual(session.send(page.pageId), { sent: 1 });
  const [sent] = eventsOf("MessagesSent");
  assert.deepEqual([sent.changes[0].kind, sent.changes[0].count, sent.changes[0].figure], ["movedTogether", 2, "fig-1"]);
  assert.deepEqual(session.send(page.pageId), { sent: 0 }, "nothing is new, so nothing goes out (FR-433)");
  assert.equal(session.sendCount(), 1);
});

// Spec: FR-737, IMPS-318, IMPS-338
test("the watch line and the kept Send hold one atMs; a name with no Watcher makes a notice (FR-223, IMPS-318, IMPS-338)", (t) => {
  const { session } = setup(t);
  const page = join(session);
  const lines = [];
  session.openWatch("wb-a", "s1", (line) => lines.push(JSON.parse(line)), () => {});
  session.receiveElements(page.pageId, [text("q", "hello >WB-A >nobody")], null);
  session.send(page.pageId);
  const line = lines.find((each) => each.event === "MessagesSent");
  const kept = session.sends({ atMs: line.atMs });
  assert.deepEqual([kept.seq, kept.sent.messages[0].to, kept.sent.messages[0].text], [1, ["WB-A", "nobody"], "hello >WB-A >nobody"]);
  assert.equal(line.board, "plan");
  assert.deepEqual(page.last("unmatched"), { names: ["nobody"] });
  assert.deepEqual(session.sends({ since: 0 }).lost, 0);
  assert.throws(() => session.sends({ atMs: 1 }), { code: "NoSent", status: 404 });
});

// Spec: IMPS-323, IMPS-336, FR-965
test("a Send while a Monitor is away for a moment is kept and counted, and the Pages hear of no change (FR-230, FR-236, FR-240)", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  const { close } = session.openWatch("wb-a", "s1", () => {}, () => {});
  const toldBefore = page.got.filter((m) => m.type === "watchers").length;
  close();
  clock.advance(5000);
  session.receiveElements(page.pageId, [text("q", "are you there")], null);
  session.send(page.pageId);
  session.openWatch("wb-a", "s1", () => {}, () => {});
  clock.advance(20000);
  assert.deepEqual([session.sendCount(), session.sends({ since: 0 }).sends.length], [1, 1]);
  const told = page.got.filter((m) => m.type === "watchers").slice(toldBefore).map((m) => m.data.count);
  assert.deepEqual(told, [1], "never 0");
});

// Spec: FR-742
test("after the grace with no Watcher the Signal is none (FR-742)", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  const { close } = session.openWatch("wb-a", "s1", () => {}, () => {});
  session.setSignal("working");
  close();
  clock.advance(10000);
  assert.deepEqual([page.last("watchers"), page.last("signal")], [{ count: 0, names: [] }, { state: "none" }]);
  assert.throws(() => session.openWatch("a b", null, () => {}, () => {}), { code: "InvalidWatcherName", status: 400 });
});

// Spec: FR-013, FR-074, IMPS-73, IMPS-74
test("with auto send, the Messages of one tick are one Send with the same atMs (FR-074, FR-299, IMPS-74)", (t) => {
  const { session, clock, eventsOf } = setup(t);
  const page = join(session);
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [text("a", "one"), text("b", "two >x", { y: 50 })], "b");
  clock.advance(1500);
  assert.equal(eventsOf("MessageReceived").length, 0);
  clock.advance(500);
  assert.deepEqual(eventsOf("MessageReceived").map((event) => event.id), ["a"], "b is being typed (FR-013)");
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
  const received = eventsOf("MessageReceived");
  assert.deepEqual(received.map((event) => [event.id, event.to]), [["a", undefined], ["b", ["x"]]]);
  const { sends } = session.sends({ since: 0 });
  assert.deepEqual(sends.map((send) => [send.seq, send.atMs, send.sent.messages.map((message) => message.id)]),
    [[1, received[0].atMs, ["a"]], [2, received[1].atMs, ["b"]]]);
  assert.deepEqual(page.last("unmatched"), { names: ["x"] });
});

// Spec: IMPS-229, IMPS-230, IMPS-238, FR-625
test("the result of a draw gets the figure id, and the reply names the Items that it covers (FR-260, FR-309, FR-625)", async (t) => {
  const { session, log } = setup(t, { seed: [text("mine", "note")] });
  const page = join(session);
  const other = join(session, "page-0002");
  const drawing = session.draw({ elements: [{ id: "box", type: "rectangle", x: 0, y: 0 }], at: { x: 10, y: 10 }, isTable: true });
  const job = page.last("job");
  assert.deepEqual([job.figure, job.lineHeight], ["fig-1", 1.25]);
  session.finishJob(page.pageId, { jobId: job.jobId, ok: true, elements: [el("box", { x: 10, y: 10 })] });
  const reply = await drawing;
  assert.deepEqual([reply.opId, reply.figure, reply.ids, reply.overlaps], [1, "fig-1", ["box"], ["mine"]]);
  assert.equal(other.last("elements").elements[0].customData.grwbFigure, "fig-1");
  assert.equal(session.status().unsent, 0, "Claude's own work is not news (FR-092)");
  const plain = session.draw({ elements: [{ id: "free", type: "text", text: "x", x: 900, y: 900 }] });
  const second = page.last("job");
  assert.equal(second.lineHeight, 1.6);
  session.finishJob(page.pageId, { jobId: second.jobId, ok: true, elements: [text("free", "x", { x: 900, y: 900 })] });
  assert.equal("overlaps" in await plain, false);
  assert.equal(log.filter((event) => event.event === "OperationApplied").length, 2);
});

// Spec: FR-254, FR-426
test("an Answer goes just below the text that it answers (FR-254, FR-426)", async (t) => {
  const { session } = setup(t, { seed: [text("old", "first", { y: 0 }), text("new", "later", { x: 900, updated: START_MS + 5 })] });
  const page = join(session);
  const { jobId, done } = session.say({ text: "hi", answeredId: "old" });
  const job = page.last("job");
  assert.deepEqual([job.jobId, job.x, job.y, job.lineHeight], [jobId, 40, 33, 1.6]);
  session.finishJob(page.pageId, { jobId, ok: true, elements: [text("ans", "hi", { x: 40, y: 33, customData: { grwbKind: "answer" } })] });
  assert.deepEqual(await done, { jobId, ids: ["ans"], x: 40, y: 33 });
});

// Spec: IMPS-222, IMPS-223, IMPS-224
test("an edit of a cell text grows its table in the same Operation, and one undo takes both back (FR-186, IMPS-223, FR-612)", async (t) => {
  const { session } = setup(t, { seed: tableSeed() });
  const page = join(session);
  const edit = session.edit({ changes: [{ id: "t1-r1c1", text: "a long text" }] });
  const job = page.last("job");
  session.finishJob(page.pageId, { jobId: job.jobId, ok: true, elements: [text("t1-r1c1", "a long text", { x: 20, y: 20, width: 160, version: 2 })] });
  const reply = await edit;
  assert.deepEqual([reply.opId, reply.ids, "tableResizeSkipped" in reply], [1, ["t1-r1c1"], false]);
  const xOf = (id) => session.items().items.find((item) => item.id === id).x;
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2"), xOf("t1-v2")], [200, 220, 300]);
  const grown = page.last("elements").elements.map((element) => element.id);
  assert.ok(grown.includes("t1-v1") && !grown.includes("t1-r1c1"), "the Leader gets the growth, not its own result");
  assert.deepEqual(session.undo({}).kind, "edit");
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2")], [100, 120]);
});

// Spec: FR-943
test("a table with a missing line gets no growth, and the reply says so (FR-614)", async (t) => {
  const { session } = setup(t, { seed: [...tableSeed(), text("t1-r2c1", "c", { x: 20, y: 80 })].filter((element) => element.id !== "t1-h1") });
  const page = join(session);
  const edit = session.edit({ changes: [{ id: "t1-r1c1", text: "wide" }] });
  session.finishJob(page.pageId, { jobId: page.last("job").jobId, ok: true, elements: [text("t1-r1c1", "wide", { x: 20, y: 20, width: 400, version: 2 })] });
  assert.equal((await edit).tableResizeSkipped, "missingLine");
});

// Spec: FR-188, FR-616, FR-617
test("a Person's cell text grows the table after the typing ends, and Send lists only the text (FR-188, FR-616, FR-617)", (t) => {
  const { session, clock } = setup(t, { seed: tableSeed() });
  const page = join(session);
  const xOf = (id) => session.items().items.find((item) => item.id === id).x;
  session.receiveElements(page.pageId, [text("t1-r1c1", "a long text", { x: 20, y: 20, width: 160, version: 2 })], "t1-r1c1");
  clock.advance(1000);
  assert.equal(xOf("t1-v1"), 100, "someone types in the table");
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2")], [200, 220]);
  session.send(page.pageId);
  const [{ sent }] = session.sends({ since: 0 }).sends;
  assert.deepEqual([sent.messages.length, sent.changes.map((change) => [change.kind, change.id])], [0, [["edited", "t1-r1c1"]]]);
  assert.equal(session.status().undoCount, 0, "it is no Operation");
});

// Spec: FR-312
test("a label that only follows its container is not news, and an unsent change of it stays news (FR-312)", (t) => {
  const label = { containerId: "box", x: 10, y: 10 };
  const { session, clock } = setup(t, { seed: [el("box"), text("lbl", "hi", label)] });
  const page = join(session);
  session.receiveElements(page.pageId, [text("lbl", "hi", { ...label, x: 30, version: 2 })], null);
  clock.advance(250);
  assert.equal(session.status().unsent, 0);
  session.receiveElements(page.pageId, [text("lbl", "changed", { ...label, x: 30, version: 3 })], null);
  session.receiveElements(page.pageId, [text("lbl", "changed", { ...label, x: 50, version: 4 })], null);
  assert.equal(session.status().unsent, 1);
});

// Spec: IMPS-38, IMPS-40, IMPS-41, IMPS-42, IMPS-43, IMPS-44, IMPS-227
test("a Screenshot resolves its area on the Server and saves the PNG (IMPS-38, FR-257, FR-404, FR-406, FR-407, FR-622)", async (t) => {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const { session, clock, folder } = setup(t, { seed: [el("a", figure), el("b", { x: 100, ...figure }), el("free", { x: 1000 })] });
  await assert.rejects(async () => session.shot({ focusId: "a" }), { code: "NoPage", status: 503 });
  const page = join(session);
  await assert.rejects(async () => session.shot({ focusId: "gone" }), { code: "JobFailed" });
  await assert.rejects(async () => session.shot({ region: { x: 0, y: 0, width: 0, height: 5 } }), { code: "InvalidRegion", status: 400 });
  const shot = session.shot({ focusId: "a", scale: 0.5 });
  const job = page.last("job");
  assert.deepEqual([job.region, job.scale], [{ x: -40, y: -40, width: 230, height: 130 }, 0.5]);
  session.finishJob(page.pageId, { jobId: job.jobId, ok: true, png: PNG });
  assert.deepEqual(await shot, { path: path.join(folder, "shots", `shot-plan-${clock.now()}.png`) });
  const whole = session.shot({ focusId: "free" });
  assert.deepEqual(page.last("job").region, { x: 225, y: -475, width: 1600, height: 1000 });
  session.finishJob(page.pageId, { jobId: page.last("job").jobId, ok: true, png: "AAAA" });
  await assert.rejects(whole, { code: "JobFailed" });
});

// Spec: FR-275, FR-825, IMPS-386
test("an export takes a figure with its margin, leaves out Items, and reads the size from the PNG (FR-275, FR-825, IMPS-386)", async (t) => {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const seed = [el("a", figure), el("b", { x: 100, ...figure }), text("lbl", "x", { containerId: "b", ...figure }), el("free")];
  const { session } = setup(t, { seed });
  const page = join(session);
  const exported = session.exportArea({ format: "png", figure: "fig-1", exclude: ["b"] });
  const job = page.last("job");
  assert.deepEqual([job.elementIds, job.region], [["a"], { x: -40, y: -40, width: 230, height: 130 }], "a label goes with its container");
  session.finishJob(page.pageId, { jobId: job.jobId, ok: true, png: PNG });
  assert.deepEqual(await exported, { png: PNG, width: 7, height: 5 });
  const all = session.exportArea({ format: "png" });
  assert.deepEqual([page.last("job").region, page.last("job").elementIds.length], [null, 4]);
  session.finishJob(page.pageId, { jobId: page.last("job").jobId, ok: true, png: "AAAA" });
  await assert.rejects(all, { code: "JobFailed", status: 502 });
  await assert.rejects(async () => session.exportArea({ format: "pdf" }), { code: "InvalidFormat" });
  await assert.rejects(async () => session.exportArea({ format: "png", scale: 5 }), { code: "InvalidScale" });
  await assert.rejects(async () => session.exportArea({ format: "png", figure: "fig-9" }), { code: "UnknownFigure", status: 409 });
});

// Spec: IMPS-404, IMPS-405, IMPS-548, FR-281, IMPS-426
test("an import keeps its link on the Server, and only an SVG export gives it (IMPS-404, FR-281, IMPS-405, IMPS-548, IMPS-426)", async (t) => {
  const { session, paths, log } = setup(t);
  const page = join(session);
  const other = join(session, "page-0002");
  const link = { path: "/pictures/secret.svg", sha256: "a".repeat(64), size: 12 };
  const place = (fileId) => {
    const placed = session.importImage({ mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,AA", at: { x: 5, y: 6 }, link });
    const { jobId } = page.last("job");
    try {
      session.finishJob(page.pageId, {
        jobId, ok: true, elements: [el(`img-${fileId.slice(0, 4)}`, { type: "image", fileId })],
        files: [{ id: fileId, mimeType: "image/png", dataURL: PNG_URL }],
      });
    } catch (error) {
      assert.equal(error.status, 409);
    }
    return placed;
  };
  await assert.rejects(place("f".repeat(40)), { code: "JobFailed" });
  assert.equal(session.items().items.length, 0);
  const reply = await place(PNG_ID);
  assert.deepEqual([reply.figure, reply.ids.length, reply.x], ["fig-2", 1, 0]);
  assert.equal(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).links[PNG_ID].path, link.path);
  const exported = session.exportArea({ format: "svg" });
  session.finishJob(page.pageId, { jobId: page.last("job").jobId, ok: true, svg: "<svg/>" });
  assert.deepEqual(await exported, { svg: "<svg/>", links: [{ fileId: PNG_ID, ...link }] });
  for (const place1 of [page.got, other.got, log, session.items(), session.excalidrawFile()]) {
    assert.equal(JSON.stringify(place1).includes("secret.svg"), false);
  }
  await assert.rejects(async () => session.importImage({ mimeType: "text/html", dataUrl: "data:text/html;base64,AA" }), { code: "InvalidSource" });
});

// Spec: IMPS-381, FR-979, FR-816, FR-980, IMPS-384
test("a load is one Operation with no Page, above all Items, and one undo takes it back (FR-274, FR-816, FR-821)", (t) => {
  const { session, eventsOf } = setup(t, { seed: [el("a", { index: "a5" })] });
  const page = join(session);
  const file = {
    type: "excalidraw", version: 2,
    elements: [el("p", { type: "image", fileId: PNG_ID }), el("q", { x: 60 }), el("f", { type: "frame" })],
    files: { [PNG_ID]: { id: PNG_ID, mimeType: "image/png", dataURL: PNG_URL } },
  };
  const before = page.got.length;
  const reply = session.load({ file, at: { x: 500, y: 600 } });
  assert.deepEqual(reply, { opId: 1, figure: "fig-1", count: 2, dropped: 1, x: 500, y: 600, width: 110, height: 50 });
  assert.deepEqual(page.got.slice(before).map((m) => m.type), ["files", "elements"], "the files come first");
  assert.equal(session.status().unsent, 0);
  assert.deepEqual(eventsOf("OperationApplied").map((event) => [event.kind, event.count]), [["load", 2]]);
  assert.equal(session.undo({}).kind, "load");
  assert.equal(session.items().items.length, 1);
  const empty = session.load({ file: { type: "excalidraw", version: 2, elements: [el("f", { type: "frame" })] } });
  assert.deepEqual([empty.opId, empty.figure, empty.count, empty.dropped, session.status().undoCount], [null, null, 0, 1, 0]);
  assert.throws(() => session.load({ file: { type: "other" } }), { code: "InvalidSource" });
  assert.throws(() => session.load({ file, at: { x: "1" } }), { code: "InvalidAt" });
});

// Spec: FR-106, FR-518
test("a load that cannot write its Snapshot changes nothing (FR-106)", (t) => {
  const { session, paths, eventsOf } = setup(t);
  fs.writeFileSync(paths.snapshots, "a file in the way");
  assert.throws(() => session.load({ file: { type: "excalidraw", version: 2, elements: [el("q")] } }), { code: "SnapshotFailed" });
  assert.equal(session.items().items.length, 0);
  assert.equal(eventsOf("OperationFailed")[0].kind, "load");
});

test("a Send that cannot be written still goes out and counts (FR-240, IMPS-74)", (t) => {
  const { session, paths, eventsOf } = setup(t);
  const page = join(session);
  fs.mkdirSync(`${paths.sends}.tmp`);
  session.receiveElements(page.pageId, [text("q", "hello")], null);
  assert.deepEqual(session.send(page.pageId), { sent: 1 });
  assert.deepEqual([eventsOf("MessagesSent").length, eventsOf("SaveFailed").length, session.sendCount()], [1, 1, 1]);
});

// Spec: FR-261, FR-932, FR-933, IMPS-148
test("a delete of a figure and its undo need no Page (FR-100, FR-261)", (t) => {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const { session, eventsOf } = setup(t, { seed: [el("a", figure), el("b", figure), el("c")] });
  assert.deepEqual(session.deleteItems({ figure: "fig-1" }), { opId: 1, ids: ["a", "b"], count: 2 });
  assert.equal(session.items().items.length, 1);
  assert.deepEqual(session.undo({}), { opId: 1, kind: "delete", restored: 2 });
  assert.equal(eventsOf("OperationUndone").length, 1);
  assert.throws(() => session.undo({}), { code: "NothingToUndo" });
});

// Spec: IMPS-65
test("a tick with no change scans nothing, and a change wakes it (12 of the architecture)", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  clock.advance(1000);
  const countBefore = page.got.filter((m) => m.type === "inbox").length;
  clock.advance(1000);
  session.receiveElements(page.pageId, [text("q", "typed")], "q");
  clock.advance(250);
  assert.equal(page.got.filter((m) => m.type === "inbox").length, countBefore, "a text that is being typed does not count (IMPS-65)");
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
  assert.deepEqual(page.last("inbox"), { unsent: 1, autoSend: false }, "the end of the typing alone wakes it");
});

// Spec: IMPS-202, IMPS-203, IMPS-204
test("the idle warning reaches the Pages, and a touch ends it (FR-160, IMPS-203, FR-569)", (t) => {
  const { session, clock, eventsOf } = setup(t, { flags: ["--idle-stop-ms", "10000"] });
  const page = join(session);
  clock.advance(5000);
  const stopAtMs = START_MS + 10000;
  assert.deepEqual([page.last("idle"), eventsOf("IdleWarning")[0].stopAtMs], [{ stopAtMs }, stopAtMs]);
  assert.equal(join(session, "page-0002").last("hello").idleStopAtMs, stopAtMs);
  session.touch();
  assert.deepEqual(page.last("idle"), { stopAtMs: null });
});

// Spec: IMPS-348
test("a closed session refuses its callers with BoardStopped (IMPS-291)", (t) => {
  const { host, session } = setup(t);
  const page = join(session);
  host.close("plan", "request");
  assert.equal(session.isClosed, true);
  for (const call of [() => session.send(page.pageId), () => session.draw({}), () => session.say({ text: "x" }),
    () => session.addPage("page-0009", () => {}, true, () => {}), () => session.openWatch("a", null, () => {}, () => {})]) {
    assert.throws(call, { code: "BoardStopped", status: 409 });
  }
  session.touch();
});

// Spec: FR-437, FR-438, FR-924
test("auto is off after the load; when a Person turns it on, the unsent changes go out at once and every Page hears of it", (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  const other = join(session, "page-0002");
  assert.equal(page.last("hello").inbox.autoSend, false);
  session.receiveElements(page.pageId, [el("box")], null);
  session.setAutoSend(true);
  assert.deepEqual(eventsOf("MessagesSent").map((event) => event.changes.map((change) => change.id)), [["box"]]);
  assert.deepEqual([page.last("inbox").autoSend, other.last("inbox").autoSend], [true, true]);
});

// Spec: FR-925
test("when auto goes off, the Board is the new Baseline, so a Send has nothing to send", (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [el("box")], null);
  session.setAutoSend(false);
  assert.equal(session.status().unsent, 0);
  assert.deepEqual(session.send(page.pageId), { sent: 0 });
  assert.equal(eventsOf("MessagesSent").length, 0);
});

// Spec: IMPS-68, IMPS-69, IMPS-70
test("a Send gives one MessagesSent with every change, and a second Send with no change gives nothing", (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  session.receiveElements(page.pageId, [el("box"), text("note", "hello")], null);
  session.send(page.pageId);
  const [sent] = eventsOf("MessagesSent");
  assert.deepEqual([sent.messages.map((message) => message.id), sent.changes.map((change) => change.id)], [["note"], ["box"]]);
  session.send(page.pageId);
  assert.equal(eventsOf("MessagesSent").length, 1);
});

// Spec: IMPS-414
test("a changed Board goes to board.json every saveMs, through a temporary file", (t) => {
  const { session, clock, paths } = setup(t, { flags: ["--save-ms", "5000"] });
  const page = join(session);
  const moves = [];
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    moves.push([from, to]);
    rename(from, to);
  });
  const savesOf = () => moves.filter(([, to]) => to === paths.board);
  session.receiveElements(page.pageId, [el("box")], null);
  clock.advance(4999);
  assert.deepEqual(savesOf(), []);
  clock.advance(1);
  assert.deepEqual(savesOf(), [[`${paths.board}.tmp`, paths.board]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.board, "utf8")).elements.map((element) => element.id), ["box"]);
  clock.advance(5000);
  assert.equal(savesOf().length, 1, "a Board with no new change is not saved again");
});

// Spec: IMPS-415
test("a stop saves the unsaved changes to board.json through a temporary file, before saveMs", (t) => {
  const { host, session, paths } = setup(t);
  const page = join(session);
  session.receiveElements(page.pageId, [el("box")], null);
  const moves = [];
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    moves.push([from, to]);
    rename(from, to);
  });
  host.stopAll("request");
  assert.deepEqual(moves.filter(([, to]) => to === paths.board), [[`${paths.board}.tmp`, paths.board]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.board, "utf8")).elements.map((element) => element.id), ["box"]);
});

// Spec: IMPS-419
test("a load drops the deleted Elements whose last change is older than 7 days", (t) => {
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const { session } = setup(t, {
    seed: [
      el("live", { updated: START_MS - 2 * weekMs }),
      el("week", { isDeleted: true, updated: START_MS - weekMs }),
      el("older", { isDeleted: true, updated: START_MS - weekMs - 1 }),
    ],
  });
  assert.deepEqual(join(session).last("hello").elements.map((element) => element.id), ["live", "week"]);
});

// Spec: IMPS-17
test("the Board is checked every tickMs", (t) => {
  const { session, clock } = setup(t, { flags: ["--tick-ms", "400"] });
  const page = join(session);
  clock.advance(400);
  const countBefore = page.got.filter((message) => message.type === "inbox").length;
  const inboxCount = () => page.got.filter((message) => message.type === "inbox").length - countBefore;
  session.receiveElements(page.pageId, [el("box")], null);
  clock.advance(399);
  assert.equal(inboxCount(), 0);
  clock.advance(1);
  assert.deepEqual([inboxCount(), page.last("inbox").unsent], [1, 1]);
});

// Spec: IMPS-118, IMPS-401
test("the picture of a mermaid Job and of an import Job is checked: another type or no file refuses the Job", async (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  const finish = (files) => {
    const job = page.last("job");
    try {
      session.finishJob(page.pageId, { jobId: job.jobId, ok: true, elements: [el("img", { type: "image", fileId: PNG_ID })], files });
    } catch (error) {
      assert.equal(error.status, 409);
    }
  };
  const starts = [
    () => session.mermaid({ source: "pie\n\"a\": 1" }),
    () => session.importImage({ mimeType: "image/png", dataUrl: PNG_URL }),
  ];
  for (const start of starts) {
    for (const files of [[{ id: PNG_ID, mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA" }], []]) {
      const rejected = assert.rejects(start(), { code: "JobFailed", status: 502 });
      finish(files);
      await rejected;
    }
  }
  assert.equal(eventsOf("FileRejected").length, 4);
  assert.deepEqual(session.items().items, []);
});

// Spec: IMPS-58
test("the Board reply has every Item that is not deleted, and the number of Pages", (t) => {
  const { session } = setup(t, { seed: [el("a"), text("b", "hi"), el("gone", { isDeleted: true })] });
  join(session);
  join(session, "page-0002");
  const reply = session.items();
  assert.deepEqual([reply.items.map((item) => item.id), reply.pageCount], [["a", "b"], 2]);
});

// Spec: FR-440
test("an Answer is in the Baseline at once, so a Send does not list it", async (t) => {
  const { session } = setup(t);
  const page = join(session);
  const { done } = session.say({ text: "hi" });
  const { jobId } = page.last("job");
  session.finishJob(page.pageId, { jobId, ok: true, elements: [text("ans", "hi", { customData: { grwbKind: "answer" } })] });
  await done;
  assert.equal(session.items().items.length, 1);
  assert.deepEqual(session.send(page.pageId), { sent: 0 });
});

// Spec: IMPS-89, IMPS-126
test("a draw and an edit that break a rule add no Job", async (t) => {
  const { session } = setup(t, { seed: [el("a")] });
  const page = join(session);
  await assert.rejects(session.draw({ elements: [{ type: "unknown", x: 0, y: 0 }] }), { code: "InvalidElements", status: 400 });
  await assert.rejects(session.edit({ changes: [{ id: "a", nothing: 1 }] }), { code: "InvalidChanges", status: 400 });
  await assert.rejects(session.edit({ changes: [{ id: "gone", x: 1 }] }), { code: "UnknownItem", status: 409 });
  session.receiveElements(page.pageId, [], "a");
  await assert.rejects(session.edit({ changes: [{ id: "a", x: 1 }] }), { code: "ItemBusy", status: 409 });
  assert.equal(page.last("job"), undefined);
});

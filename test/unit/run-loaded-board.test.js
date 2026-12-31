"use strict";

// Summary: Unit tests of RunLoadedBoard: one Loaded Board through its Host, with a fake clock, fake Pages, and a Data Root of its own.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS } = require(path.join(LIB, "board-signal"));
const { WATCHER_GRACE_MS } = require(path.join(LIB, "track-watchers"));
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { createHostBoards } = require(path.join(LIB, "host-boards"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createDebugLog } = require(path.join(LIB, "debug-log"));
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
  const add = (callback, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { callback, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
    timers,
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

// @purity non-pure
function setup(t, { flags = [], seed = null, hasRealDebugLog = false, writeEvent = () => {} } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-session-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data-root", folder, "--screenshot-dir", path.join(folder, "shots"), ...flags], os.tmpdir(), folder);
  const clock = fakeClock();
  const log = [];
  const faults = [];
  const events = createEventSink({
    write(line) {
      const event = JSON.parse(line);
      writeEvent(event);
      log.push(event);
    },
    nowMs: clock.now, secrets: [],
  });
  const catalog = createBoardCatalog(folder, clock.now);
  let nonce = 1;
  let elementNumber = 0;
  const host = createHostBoards({
    catalog, config, events, clock, ports: BOARD_SERVER_PORTS,
    onEmpty: () => {},
    debugLog: hasRealDebugLog ? createDebugLog(folder, clock.now) : { write: (fields) => faults.push(fields) },
    nonce: () => { nonce += 1; return nonce; },
    newId: () => { elementNumber += 1; return `new-${elementNumber}`; },
  });
  host.start();
  host.create({ id: "plan", title: "Plan" });
  const paths = catalog.pathsOf("plan");
  if (seed) fs.writeFileSync(paths.board, JSON.stringify({ formatVersion: 1, elements: seed }));
  host.open("plan", {});
  return {
    host, clock, log, faults, paths, folder, catalog, session: host.sessionFor("plan"),
    eventsOf: (name) => log.filter((event) => event.event === name),
  };
}

// @purity non-pure
function join(session, pageId = "page-0001") {
  const got = [];
  const page = session.addPage(pageId, (type, data) => got.push({ type, data }), true, () => got.push({ type: "end" }));
  return { got, pageId, remove: page.remove, last: (type) => got.filter((message) => message.type === type).map((message) => message.data).pop() };
}

// @purity pure
function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 50, height: 50, updated: START_MS, ...extra };
}

// @purity pure
function text(id, words, extra = {}) {
  return elementOf(id, { type: "text", text: words, width: 100, height: 25, fontSize: 20, fontFamily: 5, ...extra });
}

// Summary: tableSeed is a table of lines, 2 columns of 100 px and 2 rows of 60 px, with a text in r1c1 and r1c2.
// @purity pure
function tableSeed() {
  const claude = { customData: { grwbKind: "claudeItem" } };
  const line = (id, x, y, dx, dy) => elementOf(id, { type: "line", x, y, width: dx, height: dy, points: [[0, 0], [dx, dy]], ...claude });
  return [
    line("t1-h0", 0, 0, 200, 0), line("t1-h1", 0, 60, 200, 0), line("t1-h2", 0, 120, 200, 0),
    line("t1-v0", 0, 0, 0, 120), line("t1-v1", 100, 0, 0, 120), line("t1-v2", 200, 0, 0, 120),
    text("t1-r1c1", "a", { x: 20, y: 20, width: 20, ...claude }),
    text("t1-r1c2", "b", { x: 120, y: 20, width: 20, ...claude }),
  ];
}

// Spec: IMPS-21, FR-022, FR-202, IMPS-310, FR-425
test("streamOpened tells the Board, the title, the line height, and the Watchers", (t) => {
  const { session } = setup(t);
  session.openWatch("wb-a", "s1", () => {}, () => {});
  const page = join(session);
  const opened = page.last("streamOpened");
  assert.deepEqual([opened.boardId, opened.title, opened.lineHeight, opened.watchers, opened.isLeader, "unloadAtMs" in opened, opened.lanLinks],
    ["plan", "Plan", 1.6, { count: 1, names: ["wb-a"] }, true, false, []], "with no warning, streamOpened has no unloadAtMs (IMPS-203)");
});

// Spec: FR-425, FR-320
test("given a new line height at an open, every open Page and every new Page gets it", (t) => {
  const { session, host } = setup(t);
  const page = join(session);
  host.open("plan", { lineHeight: 2 });
  assert.deepEqual(page.last("lineHeightChanged"), { lineHeight: 2 });
  assert.equal(join(session, "page-0002").last("streamOpened").lineHeight, 2);
});

// Why: A Board with the figure fig-1 of two Items that a Page moved, one tick after the move.
// @purity non-pure
function movedFigureSession(t) {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const { session, clock, eventsOf } = setup(t, { seed: [elementOf("a", figure), elementOf("b", { x: 100, ...figure })] });
  const page = join(session);
  session.receiveElements(page.pageId, [elementOf("a", { x: 300, version: 2 }), elementOf("b", { x: 400, version: 2 })], null);
  clock.advance(250);
  return { session, eventsOf, page };
}

// Spec: IMPS-65, IMPS-76, FR-302
test("the number on the Send button counts a moved figure as one line", (t) => {
  const { session, page } = movedFigureSession(t);
  assert.deepEqual(page.last("sendStatusChanged"), { unsentChangeCount: 1, isAutoSendOn: false });
  assert.equal(session.status().unsentChangeCount, 1);
});

// Spec: IMPS-76, FR-302
test("a Send folds a moved figure into one movedTogether line", (t) => {
  const { session, eventsOf, page } = movedFigureSession(t);
  assert.deepEqual(session.send(page.pageId), { sentCount: 1, isSaved: true });
  const [sent] = eventsOf("MessagesSent");
  assert.deepEqual([sent.boardChanges[0].changeKind, sent.boardChanges[0].movedItemCount, sent.boardChanges[0].figure], ["movedTogether", 2, "fig-1"]);
});

// Spec: FR-433, IMPS-70
test("a second Send with no change sends nothing", (t) => {
  const { session, page } = movedFigureSession(t);
  session.send(page.pageId);
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: true }, "nothing is new, so nothing goes out (FR-433)");
  assert.equal(session.sendState().sendCount, 1);
});

// Why: A Board with the Watcher wb-a and a sent text that names wb-a and a name with no Watcher.
// @purity non-pure
function sentMentionSession(t) {
  const { session } = setup(t);
  const page = join(session);
  const lines = [];
  session.openWatch("wb-a", "s1", (line) => lines.push(JSON.parse(line)), () => {});
  session.receiveElements(page.pageId, [text("q", "hello >WB-A >nobody")], null);
  session.send(page.pageId);
  return { session, page, line: lines.find((each) => each.event === "MessagesSent") };
}

// Spec: FR-737, IMPS-318, IMPS-338
test("the watch line and the kept Send hold one atMs", (t) => {
  const { session, line } = sentMentionSession(t);
  const kept = session.sends({ sentAtMs: line.atMs });
  assert.deepEqual([kept.seq, kept.sentContent.messages[0].to, kept.sentContent.messages[0].text], [1, ["WB-A", "nobody"], "hello >WB-A >nobody"]);
  assert.equal(line.board, "plan");
  assert.deepEqual(session.sends({ since: 0 }).expiredSendCount, 0);
});

// Spec: FR-223, FR-737
test("a Mention of a name with no Watcher makes a mentionUnmatched notice", (t) => {
  const { page } = sentMentionSession(t);
  assert.deepEqual(page.last("mentionUnmatched"), { names: ["nobody"] });
});

// Spec: IMPS-338
test("given an atMs of no Send, sends refuses with UnknownSend", (t) => {
  const { session } = sentMentionSession(t);
  assert.throws(() => session.sends({ sentAtMs: 1 }), { code: "UnknownSend", status: 404 });
});

// Why: A Board whose Watcher left for 5 s, during which a Person sent, and came back 20 s before the checks.
// @purity non-pure
function sendDuringWatcherGap(t) {
  const { session, clock } = setup(t);
  const page = join(session);
  const { close } = session.openWatch("wb-a", "s1", () => {}, () => {});
  const toldBefore = page.got.filter((message) => message.type === "watchersChanged").length;
  close();
  clock.advance(5000);
  session.receiveElements(page.pageId, [text("q", "are you there")], null);
  session.send(page.pageId);
  session.openWatch("wb-a", "s1", () => {}, () => {});
  clock.advance(20000);
  return { session, page, toldBefore };
}

// Spec: IMPS-323, IMPS-336, FR-965, FR-240
test("a Send while a Monitor is away for a moment is kept and counted", (t) => {
  const { session } = sendDuringWatcherGap(t);
  assert.deepEqual([session.sendState().sendCount, session.sends({ since: 0 }).sends.length], [1, 1]);
});

// Spec: IMPS-323, FR-230
test("while a Monitor is away for a moment, the Pages hear of no change of the Watchers", (t) => {
  const { page, toldBefore } = sendDuringWatcherGap(t);
  const told = page.got.filter((message) => message.type === "watchersChanged").slice(toldBefore).map((message) => message.data.count);
  assert.deepEqual(told, [], "the Watcher never left for the Pages");
});

// Why: A Board with three Sends: one before the watch of s1 ended, one after, and one after that which s1 has read.
// @purity non-pure
function sendsAroundWatchGap(t) {
  const { session, clock } = setup(t);
  const page = join(session);
  const first = session.openWatch("wb-a", "s1", () => {}, () => {});
  session.receiveElements(page.pageId, [text("q0", "before the gap")], null);
  session.send(page.pageId);
  first.close();
  clock.advance(5000);
  session.receiveElements(page.pageId, [text("q1", "in the gap", { y: 100 })], null);
  session.send(page.pageId);
  clock.advance(1000);
  session.receiveElements(page.pageId, [text("q2", "read in the gap", { y: 200 })], null);
  session.send(page.pageId);
  session.markSendsShown({ seqs: [3] });
  return session;
}

// Spec: FR-1125, FR-236, IMPS-690
test("a new watch stream of a session starts with the unread Sends that came after its last stream ended", (t) => {
  const session = sendsAroundWatchGap(t);
  const lines = [];
  session.openWatch("wb-a", "s1", (line) => lines.push(JSON.parse(line)), () => {});
  assert.deepEqual(lines.filter((line) => line.event === "MessagesSent").map((line) => line.messages[0].text), ["in the gap"]);
});

// Spec: FR-1103, FR-1104, FR-1125, FR-1209, SCN-628
test("given an alive check while A is away, when B reads a Send, then A gets the Send before the check", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  const first = session.openWatch("wb-a", "A", () => {}, () => {});
  session.openWatch("wb-b", "B", () => {}, () => {});
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  first.close();
  clock.advance(1);
  session.receiveElements(page.pageId, [text("q", "hello")], null);
  session.send(page.pageId);
  session.postActivity("B", "reading");
  session.markSendsShown({ sessionKey: "B", seqs: [1] });
  assert.deepEqual(session.sendState(), { sendCount: 1 }, "a later session starts after the complete read");
  const lines = [];
  session.openWatch("wb-a", "A", (line) => lines.push(JSON.parse(line)), () => {});
  assert.deepEqual(lines.map((line) => line.event), ["MessagesSent", "AliveCheckRequested"]);
  assert.equal(lines[0].messages[0].text, "hello");
});

// Spec: FR-1125, FR-236, IMPS-690, SCN-583
test("given Sends on both sides of a close in one millisecond, when the Monitor returns, then it gets only the later Send", (t) => {
  const { session } = setup(t);
  const page = join(session);
  const first = session.openWatch("wb-a", "s1", () => {}, () => {});
  session.receiveElements(page.pageId, [text("q0", "before")], null);
  session.send(page.pageId);
  first.close();
  session.receiveElements(page.pageId, [text("q1", "after", { y: 100 })], null);
  session.send(page.pageId);
  assert.deepEqual(session.sends({ since: 0 }).sends.map((record) => record.atMs), [START_MS, START_MS]);
  const lines = [];
  const receive = (line) => lines.push(JSON.parse(line));
  const second = session.openWatch("wb-a", "s1", receive, () => {});
  second.close();
  session.openWatch("wb-a", "s1", receive, () => {});
  assert.deepEqual(lines.map((line) => line.messages[0].text), ["after"]);
});

// Spec: FR-1125, IMPS-690
test("a new watch stream of a session with no stream before starts with no Send", (t) => {
  const session = sendsAroundWatchGap(t);
  const other = [];
  session.openWatch("wb-b", "s2", (line) => other.push(JSON.parse(line)), () => {});
  assert.deepEqual(other.filter((line) => line.event === "MessagesSent"), [], "a session with no stream before gets none");
});

// Why: A Board where a Person pasted a figure of a box, its label, and a note, one tick after the paste.
// @purity non-pure
function pastedFigureSession(t) {
  const { session, clock } = setup(t);
  const page = join(session);
  const figure = [elementOf("p-box", { x: 0, y: 0 }), text("p-lbl", "Box", { containerId: "p-box" }), text("p-note", "a note", { x: 0, y: 80 })];
  session.receiveElements(page.pageId, figure, null, true);
  clock.advance(250);
  return { session, clock, page };
}

// @purity non-pure
function editPastedNoteAndSend({ session, page }) {
  session.receiveElements(page.pageId, [text("p-note", "my words", { x: 0, y: 80, version: 2 })], null);
  session.send(page.pageId);
}

// Spec: FR-1122, IMPS-688
test("a pasted figure counts as one unsent change", (t) => {
  const { session } = pastedFigureSession(t);
  assert.equal(session.status().unsentChangeCount, 1);
});

// Spec: FR-1122, FR-1123, IMPS-688
test("the next Send lists a pasted figure as one pastedTogether, and only a text that a Person edited as a Message", (t) => {
  const fixture = pastedFigureSession(t);
  editPastedNoteAndSend(fixture);
  const [{ sentContent }] = fixture.session.sends({ since: 0 }).sends;
  assert.deepEqual(sentContent.messages.map((message) => message.text), ["my words"]);
  assert.deepEqual(sentContent.boardChanges, [{ changeKind: "pastedTogether", itemCount: 1, textCount: 1, firstIds: ["p-box"] }]);
});

// Spec: FR-1123, IMPS-688
test("with auto send, a pasted text is no Message", (t) => {
  const fixture = pastedFigureSession(t);
  editPastedNoteAndSend(fixture);
  const { session, clock, page } = fixture;
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [text("p2", "pasted in auto", { y: 300 })], null, true);
  clock.advance(5000);
  assert.deepEqual(session.sends({ since: 1 }).sends, [], "auto sending reports no pasted text");
});

// Spec: FR-742, IMPS-59
test("a Page of a Board with no Watcher shows the Signal unwatched", (t) => {
  const { session } = setup(t);
  assert.equal(join(session).last("streamOpened").signal, "unwatched");
});

// Why: A Board with a Page and the one Watcher wb-a of the session s1.
// @purity non-pure
function watchedSession(t) {
  const { session, clock } = setup(t);
  const page = join(session);
  const { close } = session.openWatch("wb-a", "s1", () => {}, () => {});
  return { session, clock, page, close };
}

// Spec: FR-227, IMPS-59
test("the first Watcher sets the Signal waiting", (t) => {
  const { page } = watchedSession(t);
  assert.deepEqual(page.last("signalChanged"), { signal: "waiting" }, "the first Watcher sets waiting (FR-227)");
});

// Spec: FR-418, IMPS-59
test("an activity working of the session of a Watcher sets the Signal working", (t) => {
  const { session } = watchedSession(t);
  assert.deepEqual(session.postActivity("s1", "working"), { signal: "working" });
});

// Spec: FR-742, FR-1027, IMPS-59
test("after the grace with no Watcher the Signal is unwatched", (t) => {
  const { session, clock, page, close } = watchedSession(t);
  session.postActivity("s1", "working");
  close();
  clock.advance(10000);
  assert.deepEqual([page.last("watchersChanged"), page.last("signalChanged")], [{ count: 0, names: [] }, { signal: "unwatched" }]);
});

// Spec: FR-1023
test("given a Watcher name with a space, openWatch refuses with InvalidWatcherName", (t) => {
  const { session } = setup(t);
  assert.throws(() => session.openWatch("a b", null, () => {}, () => {}), { code: "InvalidWatcherName", status: 400 });
});

// Why: A Board with auto send on, where a Page sent a settled text "a" and a text "b" that a Person types.
// @purity non-pure
function autoSendWithTypedText(t) {
  const { session, clock, eventsOf } = setup(t);
  const page = join(session);
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [text("a", "one"), text("b", "two >x", { y: 50 })], "b");
  return { session, clock, eventsOf, page };
}

// @purity non-pure
function settleAndEndTyping({ session, clock, page }) {
  clock.advance(2000);
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
}

// Spec: FR-013, FR-074, IMPS-73
test("with auto send, a settled text goes out after the settle time, and a text that is being typed waits", (t) => {
  const { clock, eventsOf } = autoSendWithTypedText(t);
  clock.advance(1500);
  assert.equal(eventsOf("MessageReceived").length, 0);
  clock.advance(500);
  assert.deepEqual(eventsOf("MessageReceived").map((event) => event.id), ["a"], "b is being typed (FR-013)");
});

// Spec: FR-074, FR-299, IMPS-74
test("with auto send, each Message is a Send with the atMs of its MessageReceived", (t) => {
  const fixture = autoSendWithTypedText(t);
  settleAndEndTyping(fixture);
  const received = fixture.eventsOf("MessageReceived");
  assert.deepEqual(received.map((event) => [event.id, event.to]), [["a", undefined], ["b", ["x"]]]);
  const { sends } = fixture.session.sends({ since: 0 });
  assert.deepEqual(sends.map((send) => [send.seq, send.atMs, send.sentContent.messages.map((message) => message.id)]),
    [[1, received[0].atMs, ["a"]], [2, received[1].atMs, ["b"]]]);
});

// Spec: FR-223
test("with auto send, a Mention of a name with no Watcher makes a mentionUnmatched notice", (t) => {
  const fixture = autoSendWithTypedText(t);
  settleAndEndTyping(fixture);
  assert.deepEqual(fixture.page.last("mentionUnmatched"), { names: ["x"] });
});

// Why: A Board with the Person's text "mine", two Pages, and a draw of a table box over the text, whose Job the Leader holds.
// @purity non-pure
function tableDrawOverText(t) {
  const { session, log } = setup(t, { seed: [text("mine", "note")] });
  const page = join(session);
  const other = join(session, "page-0002");
  const drawing = session.draw({ elements: [{ id: "box", type: "rectangle", x: 0, y: 0 }], at: { x: 10, y: 10 }, isTable: true });
  const job = page.last("jobAssigned");
  return { session, log, page, other, drawing, job };
}

// @purity non-pure
function finishTableDraw({ session, page, job, drawing }) {
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [elementOf("box", { x: 10, y: 10 })] });
  return drawing;
}

// @purity non-pure
function drawFreeText({ session, page }) {
  const plain = session.draw({ elements: [{ id: "free", type: "text", text: "x", x: 900, y: 900 }] });
  const second = page.last("jobAssigned");
  return { plain, second, finish: () => session.finishJob(page.pageId, { jobId: second.jobId, isOk: true, elements: [text("free", "x", { x: 900, y: 900 })] }) };
}

// Spec: IMPS-229, IMPS-230, FR-260
test("the draw Job of a table gets the figure id and the line height 1.25", (t) => {
  const { job } = tableDrawOverText(t);
  assert.deepEqual([job.figure, job.lineHeight], ["fig-1", 1.25]);
});

// Spec: IMPS-238, FR-309, FR-625
test("the reply of a draw names the opId, the figure, the Items, and the Items that the drawing covers", async (t) => {
  const fixture = tableDrawOverText(t);
  const reply = await finishTableDraw(fixture);
  assert.deepEqual([reply.opId, reply.figure, reply.ids, reply.overlappedIds], [1, "fig-1", ["box"], ["mine"]]);
});

// Spec: IMPS-230, FR-260
test("the other Pages get the drawn Elements with the figure id", async (t) => {
  const fixture = tableDrawOverText(t);
  await finishTableDraw(fixture);
  assert.equal(fixture.other.last("elementsChanged").elements[0].customData.grwbFigure, "fig-1");
});

// Spec: FR-092
test("the own work of the Agent is not news", async (t) => {
  const fixture = tableDrawOverText(t);
  await finishTableDraw(fixture);
  assert.equal(fixture.session.status().unsentChangeCount, 0, "Claude's own work is not news (FR-092)");
});

// Spec: FR-426
test("a free text of a draw gets the line height of the Board", async (t) => {
  const fixture = tableDrawOverText(t);
  await finishTableDraw(fixture);
  assert.equal(drawFreeText(fixture).second.lineHeight, 1.6);
});

// Spec: FR-309, IMPS-238
test("the reply of a draw that covers no Item has no overlappedIds", async (t) => {
  const fixture = tableDrawOverText(t);
  await finishTableDraw(fixture);
  const { plain, finish } = drawFreeText(fixture);
  finish();
  assert.equal("overlappedIds" in await plain, false);
});

// Spec: IMPS-229
test("each draw that ends sends OperationApplied", async (t) => {
  const fixture = tableDrawOverText(t);
  await finishTableDraw(fixture);
  const { plain, finish } = drawFreeText(fixture);
  finish();
  await plain;
  assert.equal(fixture.log.filter((event) => event.event === "OperationApplied").length, 2);
});

// Spec: FR-254, FR-426
test("an Answer goes just below the text that it answers, one step to the left", async (t) => {
  const { session } = setup(t, { seed: [text("old", "first", { y: 0 }), text("new", "later", { x: 900, updated: START_MS + 5 })] });
  const page = join(session);
  const { jobId, done } = session.writeAnswer({ text: "hi", answeredId: "old" });
  const job = page.last("jobAssigned");
  assert.deepEqual([job.jobId, job.x, job.y, job.lineHeight], [jobId, -40, 33, 1.6]);
  session.finishJob(page.pageId, { jobId, isOk: true, elements: [text("ans", "hi", { x: -40, y: 33, customData: { grwbKind: "answer" } })] });
  assert.deepEqual(await done, { jobId, ids: ["ans"], x: -40, y: 33 });
});

// Why: A Board with a table whose cell text the Agent made longer, after the edit ended.
// @purity non-pure
async function grownTableByEdit(t) {
  const { session } = setup(t, { seed: tableSeed() });
  const page = join(session);
  const edit = session.edit({ changes: [{ id: "t1-r1c1", text: "a long text" }] });
  const job = page.last("jobAssigned");
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [text("t1-r1c1", "a long text", { x: 20, y: 20, width: 160, version: 2 })] });
  const reply = await edit;
  const xOf = (id) => session.items().items.find((item) => item.id === id).x;
  return { session, page, reply, xOf };
}

// Spec: IMPS-222, IMPS-223, FR-186
test("an edit of a cell text grows its table in the same Operation", async (t) => {
  const { page, reply, xOf } = await grownTableByEdit(t);
  assert.deepEqual([reply.opId, reply.ids, "tableResizeSkipReason" in reply], [1, ["t1-r1c1"], false]);
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2"), xOf("t1-v2")], [200, 220, 300]);
  const grown = page.last("elementsChanged").elements.map((element) => element.id);
  assert.ok(grown.includes("t1-v1") && !grown.includes("t1-r1c1"), "the Leader gets the growth, not its own result");
});

// Spec: SCN-696, FR-1287, FR-1288, IMPS-779
test("only a route that wins the version merge counts and removes its reciprocal binding", async (t) => {
  const box = elementOf("box", { boundElements: [{ id: "arrow", type: "arrow" }] });
  const arrow = elementOf("arrow", {
    type: "arrow", x: box.x + box.width, y: box.y + box.height / 2, width: 100, height: 0,
    elbowed: true, points: [[0, 0], [100, 0]], startBinding: { elementId: "box", gap: 6 },
  });
  const { session } = setup(t, { seed: [box, arrow] });
  const page = join(session);
  const points = [[0, 0], [50, 0], [50, 30], [100, 30]];
  const change = { id: arrow.id, x: arrow.x + 40, points };
  const editWithReply = async (element) => {
    const edit = session.edit({ changes: [change] });
    session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, elements: [element] });
    return edit;
  };
  const applied = {
    ...arrow, x: change.x, height: 30, points, version: 2, startBinding: null,
    elbowed: false, fixedSegments: null, startIsSpecial: null, endIsSpecial: null,
  };
  assert.deepEqual((await editWithReply({ ...applied, version: arrow.version })).ids, []);
  assert.equal(page.last("elementsChanged"), undefined);
  assert.deepEqual((await editWithReply(applied)).ids, ["arrow"]);
  assert.deepEqual(page.last("elementsChanged").elements.map(({ id, boundElements }) => [id, boundElements]), [["box", []]]);
  assert.equal(session.undo({}).restoredCount, 2);
});

// Spec: IMPS-224, FR-612
test("one undo takes back the edit of a cell text and the growth of its table", async (t) => {
  const { session, xOf } = await grownTableByEdit(t);
  assert.deepEqual(session.undo({}).opKind, "edit");
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2")], [100, 120]);
});

// Why: A Board with the figure fig-1 of two Items and two Pages.
// @purity non-pure
function scrollSession(t) {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const { session } = setup(t, { seed: [elementOf("a", figure), elementOf("b", { x: 100, ...figure })] });
  return { session, pages: [join(session, "page-0001"), join(session, "page-0002")] };
}

// Spec: FR-1143, IMPS-700
test("scrollView with a figure sends every Page scrollRequested with the area of the figure", (t) => {
  const { session, pages } = scrollSession(t);
  assert.deepEqual(session.scrollView({ figure: "fig-1" }), { openPageCount: 2 });
  for (const page of pages) assert.deepEqual(page.last("scrollRequested"), { region: { x: -40, y: -40, width: 230, height: 130 } });
});

// Spec: FR-1143, IMPS-700
test("scrollView with a region sends the region as it is", (t) => {
  const { session, pages } = scrollSession(t);
  session.scrollView({ region: { x: 5, y: 6, width: 7, height: 8 } });
  assert.deepEqual(pages[0].last("scrollRequested"), { region: { x: 5, y: 6, width: 7, height: 8 } });
});

// Spec: FR-1144, IMPS-700
test("given no target or two targets, scrollView refuses with InvalidRegion", (t) => {
  const { session } = scrollSession(t);
  assert.throws(() => session.scrollView({}), { code: "InvalidRegion", status: 400 });
  assert.throws(() => session.scrollView({ focusId: "a", figure: "fig-1" }), { code: "InvalidRegion", status: 400 });
});

// Spec: FR-1144, IMPS-700
test("given an Item or a figure that the Board does not have, scrollView refuses with UnknownItem or UnknownFigure", (t) => {
  const { session } = scrollSession(t);
  assert.throws(() => session.scrollView({ focusId: "gone" }), { code: "UnknownItem", status: 409 });
  assert.throws(() => session.scrollView({ figure: "fig-9" }), { code: "UnknownFigure", status: 409 });
});

// Why: A Board with 210 figures of one Item each, one above the other, and a Page.
// @purity non-pure
function manyFiguresSession(t) {
  const seed = [];
  for (let index = 0; index < 210; index += 1) seed.push(elementOf(`e${index}`, { y: index * 100, customData: { grwbKind: "claudeItem", grwbFigure: `fig-${index}` } }));
  const { session } = setup(t, { seed });
  return { session, seed, page: join(session) };
}

// @purity non-pure
async function arrangedFigures(t) {
  const { session, seed, page } = manyFiguresSession(t);
  const arranged = session.arrange({ aspectRatio: "16:9" });
  const job = page.last("jobAssigned");
  const moved = job.changes.map((change) => {
    const before = seed.find((element) => element.id === change.id);
    return { ...before, x: before.x + change.deltaXPx, y: before.y + change.deltaYPx, version: 2 };
  });
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: moved });
  return { session, job, reply: await arranged };
}

// Spec: FR-1127, IMPS-698, R-306
test("arrange moves the figures as one edit Job of more than 200 moves", (t) => {
  const { session, page } = manyFiguresSession(t);
  session.arrange({ aspectRatio: "16:9" });
  const job = page.last("jobAssigned");
  assert.equal(job.jobKind, "edit");
  assert.ok(job.changes.length > 200 && job.changes.every((change) => Object.keys(change).join() === "id,deltaXPx,deltaYPx"));
});

// Spec: FR-1128, IMPS-698, R-306
test("the reply of arrange names the opId, the moved Items, and the box of the ratio", async (t) => {
  const { job, reply } = await arrangedFigures(t);
  assert.deepEqual([reply.opId, reply.ids.length, reply.x, reply.y], [1, job.changes.length, 0, 0]);
  assert.ok(reply.width > reply.height, "a wide box");
});

// Spec: FR-1127, IMPS-698, R-306
test("one undo takes an arrange back", async (t) => {
  const { session } = await arrangedFigures(t);
  assert.equal(session.undo({}).opKind, "edit");
});

// Spec: FR-1127, IMPS-698, R-306
test("given an aspectRatio that is not W:H, arrange refuses with InvalidChanges", async (t) => {
  const { session } = manyFiguresSession(t);
  await assert.rejects(async () => session.arrange({ aspectRatio: "wide" }), { code: "InvalidChanges" });
});

// Spec: FR-943, FR-614
test("a table with a missing line gets no growth, and the reply says so", async (t) => {
  const { session } = setup(t, { seed: [...tableSeed(), text("t1-r2c1", "c", { x: 20, y: 80 })].filter((element) => element.id !== "t1-h1") });
  const page = join(session);
  const edit = session.edit({ changes: [{ id: "t1-r1c1", text: "wide" }] });
  session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, elements: [text("t1-r1c1", "wide", { x: 20, y: 20, width: 400, version: 2 })] });
  assert.equal((await edit).tableResizeSkipReason, "missingLine");
});

// Why: A Board with a table whose cell text a Person made longer while typing.
// @purity non-pure
function typedCellSession(t) {
  const { session, clock } = setup(t, { seed: tableSeed() });
  const page = join(session);
  const xOf = (id) => session.items().items.find((item) => item.id === id).x;
  session.receiveElements(page.pageId, [text("t1-r1c1", "a long text", { x: 20, y: 20, width: 160, version: 2 })], "t1-r1c1");
  return { session, clock, page, xOf };
}

// @purity non-pure
function endCellTyping({ session, clock, page }) {
  clock.advance(1000);
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
}

// Spec: FR-188, FR-616
test("a Person's cell text grows the table only after the typing ends", (t) => {
  const { session, clock, page, xOf } = typedCellSession(t);
  clock.advance(1000);
  assert.equal(xOf("t1-v1"), 100, "someone types in the table");
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
  assert.deepEqual([xOf("t1-v1"), xOf("t1-r1c2")], [200, 220]);
});

// Spec: FR-188, FR-617
test("a Send after the growth of a table lists only the edited cell text", (t) => {
  const fixture = typedCellSession(t);
  endCellTyping(fixture);
  fixture.session.send(fixture.page.pageId);
  const [{ sentContent: sent }] = fixture.session.sends({ since: 0 }).sends;
  assert.deepEqual([sent.messages.length, sent.boardChanges.map((change) => [change.changeKind, change.id])], [0, [["edited", "t1-r1c1"]]]);
});

// Spec: FR-616
test("the growth of a table by a Person's cell text is no Operation", (t) => {
  const fixture = typedCellSession(t);
  endCellTyping(fixture);
  assert.equal(fixture.session.status().undoCount, 0, "it is no Operation");
});

// Why: A Board with a box and its label "lbl", whose label a Page moved only to follow the box, one tick later.
// @purity non-pure
function labelFollowedBox(t) {
  const label = { containerId: "box", x: 10, y: 10 };
  const { session, clock } = setup(t, { seed: [elementOf("box"), text("lbl", "hi", label)] });
  const page = join(session);
  session.receiveElements(page.pageId, [text("lbl", "hi", { ...label, x: 30, version: 2 })], null);
  clock.advance(250);
  return { session, page, label };
}

// Spec: FR-312
test("a label that only follows its container is not news", (t) => {
  const { session } = labelFollowedBox(t);
  assert.equal(session.status().unsentChangeCount, 0);
});

// Spec: FR-312
test("an unsent change of a label stays news when the label then only follows its container", (t) => {
  const { session, page, label } = labelFollowedBox(t);
  session.receiveElements(page.pageId, [text("lbl", "changed", { ...label, x: 30, version: 3 })], null);
  session.receiveElements(page.pageId, [text("lbl", "changed", { ...label, x: 50, version: 4 })], null);
  assert.equal(session.status().unsentChangeCount, 1);
});

// Why: A Board with an Answer whose size the Leader Page set, one tick later.
// @purity non-pure
function answerSizedByLeader(t) {
  const answer = { customData: { grwbKind: "answer" }, x: 10, y: 10, width: 20, height: 10 };
  const { session, clock } = setup(t, { seed: [text("ans", "hello there", answer)] });
  const page = join(session);
  session.receiveElements(page.pageId, [text("ans", "hello there", { ...answer, width: 120, height: 25, version: 2 })], null);
  clock.advance(250);
  return { session, clock, page, answer };
}

// Spec: FR-1124, IMPS-689
test("the size that the Leader Page gives an Answer is not news", (t) => {
  const { session } = answerSizedByLeader(t);
  assert.equal(session.status().unsentChangeCount, 0);
});

// Spec: FR-1124, IMPS-689
test("a move of an Answer by a Person is news", (t) => {
  const { session, clock, page, answer } = answerSizedByLeader(t);
  session.receiveElements(page.pageId, [text("ans", "hello there", { ...answer, x: 300, width: 120, height: 25, version: 3 })], null);
  clock.advance(250);
  assert.equal(session.status().unsentChangeCount, 1, "a move by a Person is news");
});

// Why: A Board with the last Answer at (900, 40) and a framework frame of 400 x 300 at (0, 0) that a draw with isFramework made.
// @purity non-pure
async function frameworkDrawnSession(t) {
  const { session } = setup(t, { seed: [text("last", "an answer", { x: 900, y: 40, customData: { grwbKind: "answer" } })] });
  const page = join(session);
  const drawn = session.draw({ elements: [{ type: "rectangle", x: 0, y: 0, width: 400, height: 300 }], isFramework: true });
  const job = page.last("jobAssigned");
  const frame = elementOf("frame-1", { x: 0, y: 0, width: 400, height: 300, version: 1 });
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [frame], ids: ["frame-1"] });
  await drawn;
  return { session, page };
}

// Spec: IMPS-711
test("a draw with isFramework stamps its Elements with the kind framework", async (t) => {
  const { session } = await frameworkDrawnSession(t);
  const items = session.excalidrawFile().elements;
  assert.equal(items.find((element) => element.id === "frame-1").customData.grwbKind, "framework");
});

// Spec: IMPS-681, FR-1116
test("an Answer to a text inside a framework frame goes below the last Answer, at its x", async (t) => {
  const { session, page } = await frameworkDrawnSession(t);
  session.receiveElements(page.pageId, [text("q", "inside", { x: 50, y: 50, version: 1, updated: START_MS + 5 })], null);
  session.writeAnswer({ text: "ok", answeredId: "q" });
  const answerJob = page.last("jobAssigned");
  assert.deepEqual([answerJob.x, answerJob.y], [900, 76]);
});

// Why: A Board with the figure fig-1 of two Items and a free Item at x 1000.
// @purity non-pure
function screenshotSession(t) {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  return setup(t, { seed: [elementOf("a", figure), elementOf("b", { x: 100, ...figure }), elementOf("free", { x: 1000 })] });
}

// Spec: IMPS-42, FR-406
test("given no open Page, takeScreenshot refuses with NoPage", async (t) => {
  const { session } = screenshotSession(t);
  await assert.rejects(async () => session.takeScreenshot({ focusId: "a" }), { code: "NoPage", status: 503 });
});

// Spec: IMPS-44, FR-407
test("given a focusId that no Item has, takeScreenshot refuses with JobFailed", async (t) => {
  const { session } = screenshotSession(t);
  join(session);
  await assert.rejects(async () => session.takeScreenshot({ focusId: "gone" }), { code: "JobFailed" });
});

// Spec: IMPS-227
test("given an area of width 0, takeScreenshot refuses with InvalidRegion", async (t) => {
  const { session } = screenshotSession(t);
  join(session);
  await assert.rejects(async () => session.takeScreenshot({ region: { x: 0, y: 0, width: 0, height: 5 } }), { code: "InvalidRegion", status: 400 });
});

// Spec: IMPS-38, IMPS-40, IMPS-41, IMPS-43, FR-257, FR-404
test("a Screenshot of an Item of a figure takes the area of the figure with its margin and the scale, and saves the PNG", async (t) => {
  const { session, clock, folder } = screenshotSession(t);
  const page = join(session);
  const shot = session.takeScreenshot({ focusId: "a", scale: 0.5 });
  const job = page.last("jobAssigned");
  assert.deepEqual([job.region, job.scale], [{ x: -40, y: -40, width: 230, height: 130 }, 0.5]);
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, png: PNG });
  assert.deepEqual(await shot, { path: path.join(folder, "shots", `shot-plan-${clock.now()}.png`) });
});

// Spec: IMPS-43, FR-622
test("a Screenshot of an Item of no figure takes an area of the view size around the Item", (t) => {
  const { session } = screenshotSession(t);
  const page = join(session);
  session.takeScreenshot({ focusId: "free" });
  assert.deepEqual(page.last("jobAssigned").region, { x: 225, y: -475, width: 1600, height: 1000 });
});

// Spec: IMPS-40
test("a Screenshot result that is no PNG fails with JobFailed", async (t) => {
  const { session } = screenshotSession(t);
  const page = join(session);
  const whole = session.takeScreenshot({ focusId: "free" });
  session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, png: "AAAA" });
  await assert.rejects(whole, { code: "JobFailed" });
});

// Summary: pngOf is the head of a PNG that says it is `width` x `height` px, with `fillerBytes` more bytes.
// @purity pure
function pngOf(width, height, fillerBytes = 0) {
  const bytes = Buffer.concat([Buffer.from(PNG, "base64"), Buffer.alloc(fillerBytes, 0x41)]);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}

// Spec: IMPS-40, FR-257
test("a Screenshot whose size no browser can draw is refused and writes no file", async (t) => {
  const { session, folder } = setup(t, { seed: [elementOf("a")] });
  const page = join(session);
  const shootWith = (png) => {
    const shot = session.takeScreenshot({ focusId: "a" });
    session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, png });
    return shot;
  };
  for (const png of [pngOf(0x41414141, 0x41414141, 1000), pngOf(16385, 10), pngOf(10, 16385), pngOf(0, 10), pngOf(10, 0), pngOf(7, 5).slice(0, 24)]) {
    await assert.rejects(shootWith(png), { code: "JobFailed", status: 502 });
  }
  assert.equal(fs.existsSync(path.join(folder, "shots")), false);
  assert.ok((await shootWith(pngOf(16384, 10))).path);
});

// Why: A Board with the figure fig-1 (a, and b with its label) and a free Item.
// @purity non-pure
function exportSession(t) {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  const seed = [elementOf("a", figure), elementOf("b", { x: 100, ...figure }), text("lbl", "x", { containerId: "b", ...figure }), elementOf("free")];
  const { session } = setup(t, { seed });
  return { session, page: join(session) };
}

// Spec: FR-275, IMPS-386
test("an export of a figure takes the area of the figure with its margin, leaves out the listed Items, and reads the size from the PNG", async (t) => {
  const { session, page } = exportSession(t);
  const exported = session.exportArea({ format: "png", figure: "fig-1", excludedIds: ["b"] });
  const job = page.last("jobAssigned");
  assert.deepEqual([job.elementIds, job.region], [["a"], { x: -40, y: -40, width: 230, height: 130 }], "a label goes with its container");
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, png: PNG });
  assert.deepEqual(await exported, { png: PNG, width: 7, height: 5 });
});

// Spec: FR-825
test("an export with no area takes every Item", (t) => {
  const { session, page } = exportSession(t);
  session.exportArea({ format: "png" });
  assert.deepEqual(["region" in page.last("jobAssigned"), page.last("jobAssigned").elementIds.length], [false, 4]);
});

// Spec: IMPS-386
test("an export result that is no PNG fails with JobFailed", async (t) => {
  const { session, page } = exportSession(t);
  const all = session.exportArea({ format: "png" });
  session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, png: "AAAA" });
  await assert.rejects(all, { code: "JobFailed", status: 502 });
});

// Spec: FR-275
test("given a bad format, a bad scale, or an unknown figure, exportArea refuses", async (t) => {
  const { session } = exportSession(t);
  await assert.rejects(async () => session.exportArea({ format: "pdf" }), { code: "InvalidFormat" });
  await assert.rejects(async () => session.exportArea({ format: "png", scale: 5 }), { code: "InvalidScale" });
  await assert.rejects(async () => session.exportArea({ format: "png", figure: "fig-9" }), { code: "UnknownFigure", status: 409 });
});

// Why: A Board with two Pages and a function that imports an SVG with its original file, which the Leader answers with fileId.
// @purity non-pure
function svgImportSession(t) {
  const { session, paths, log } = setup(t);
  const page = join(session);
  const other = join(session, "page-0002");
  const originalSvgFile = { path: "/pictures/secret.svg", sha256: "a".repeat(64), sizeBytes: 12 };
  const place = (fileId) => {
    const placed = session.importImage({ mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,AA", at: { x: 5, y: 6 }, originalSvgFile });
    const { jobId } = page.last("jobAssigned");
    try {
      session.finishJob(page.pageId, {
        jobId, isOk: true, elements: [elementOf(`img-${fileId.slice(0, 4)}`, { type: "image", fileId })],
        files: [{ id: fileId, mimeType: "image/png", dataURL: PNG_URL }],
      });
    } catch (error) {
      assert.equal(error.status, 409);
    }
    return placed;
  };
  return { session, paths, log, page, other, place, originalSvgFile };
}

// Why: The steps before an export of an import: a refused try with a wrong file id, then a placed import.
// @purity non-pure
async function placedSvgImport(fixture) {
  await fixture.place("f".repeat(40)).catch(() => {});
  return fixture.place(PNG_ID);
}

// Spec: IMPS-404, IMPS-405
test("an import whose file id is not the SHA-1 of its picture fails with JobFailed and adds no Item", async (t) => {
  const { session, place } = svgImportSession(t);
  await assert.rejects(place("f".repeat(40)), { code: "JobFailed" });
  assert.equal(session.items().items.length, 0);
});

// Spec: IMPS-404, IMPS-548
test("a placed import keeps the link to its original SVG file in svg-links.json", async (t) => {
  const fixture = svgImportSession(t);
  const reply = await placedSvgImport(fixture);
  assert.deepEqual([reply.figure, reply.ids.length, reply.x], ["fig-2", 1, 0]);
  assert.equal(JSON.parse(fs.readFileSync(fixture.paths.svgLinks, "utf8")).originalSvgFiles[PNG_ID].path, fixture.originalSvgFile.path);
});

// Spec: IMPS-426, FR-281
test("an SVG export gives the link to the original SVG file of an import", async (t) => {
  const fixture = svgImportSession(t);
  await placedSvgImport(fixture);
  const { session, page, originalSvgFile } = fixture;
  const exported = session.exportArea({ format: "svg" });
  session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, svg: "<svg/>" });
  assert.deepEqual(await exported, { svg: "<svg/>", originalSvgFiles: [{ fileId: PNG_ID, ...originalSvgFile }] });
});

// Spec: FR-281, IMPS-426
test("no Page event, Event, Item, or Excalidraw file holds the path of the original SVG file", async (t) => {
  const fixture = svgImportSession(t);
  await placedSvgImport(fixture);
  const { session, page, other, log } = fixture;
  const exported = session.exportArea({ format: "svg" });
  session.finishJob(page.pageId, { jobId: page.last("jobAssigned").jobId, isOk: true, svg: "<svg/>" });
  await exported;
  for (const holder of [page.got, other.got, log, session.items(), session.excalidrawFile()]) {
    assert.equal(JSON.stringify(holder).includes("secret.svg"), false);
  }
});

// Spec: IMPS-401
test("given a type that is no image, importImage refuses with InvalidSource", async (t) => {
  const { session } = svgImportSession(t);
  await assert.rejects(async () => session.importImage({ mimeType: "text/html", dataUrl: "data:text/html;base64,AA" }), { code: "InvalidSource" });
});

// Why: A Board with one Item and a Page, and a scene of an image, a box, and a frame that a load would leave out.
// @purity non-pure
function loadSession(t) {
  const { session, eventsOf } = setup(t, { seed: [elementOf("a", { index: "a5" })] });
  const page = join(session);
  const scene = {
    type: "excalidraw", version: 2,
    elements: [elementOf("p", { type: "image", fileId: PNG_ID }), elementOf("q", { x: 60 }), elementOf("f", { type: "frame" })],
    files: { [PNG_ID]: { id: PNG_ID, mimeType: "image/png", dataURL: PNG_URL } },
  };
  return { session, eventsOf, page, scene };
}

// Spec: IMPS-381, FR-979, FR-980, FR-821, IMPS-384
test("a load adds the Elements as one Operation with no Page, above all Items, and counts the dropped parts", (t) => {
  const { session, eventsOf, scene } = loadSession(t);
  const reply = session.loadExcalidraw({ scene, at: { x: 500, y: 600 } });
  assert.deepEqual(reply, { opId: 1, figure: "fig-1", elementCount: 2, droppedCount: 1, x: 500, y: 600, width: 110, height: 50 });
  assert.deepEqual(eventsOf("OperationApplied").map((event) => [event.opKind, event.elementCount]), [["load", 2]]);
});

// Spec: IMPS-381, FR-274
test("a load sends the Pages the files before the Elements", (t) => {
  const { session, page, scene } = loadSession(t);
  const before = page.got.length;
  session.loadExcalidraw({ scene, at: { x: 500, y: 600 } });
  assert.deepEqual(page.got.slice(before).map((message) => message.type), ["filesAdded", "elementsChanged"], "the files come first");
});

// Spec: FR-274, FR-092
test("a load is not news", (t) => {
  const { session, scene } = loadSession(t);
  session.loadExcalidraw({ scene, at: { x: 500, y: 600 } });
  assert.equal(session.status().unsentChangeCount, 0);
});

// Spec: FR-816
test("one undo takes a load back", (t) => {
  const { session, scene } = loadSession(t);
  session.loadExcalidraw({ scene, at: { x: 500, y: 600 } });
  assert.equal(session.undo({}).opKind, "load");
  assert.equal(session.items().items.length, 1);
});

// Spec: FR-821, IMPS-384
test("a load that leaves no Element has no opId and no figure and adds no Operation", (t) => {
  const { session } = loadSession(t);
  const empty = session.loadExcalidraw({ scene: { type: "excalidraw", version: 2, elements: [elementOf("f", { type: "frame" })] } });
  assert.deepEqual(["opId" in empty, "figure" in empty, empty.elementCount, empty.droppedCount, session.status().undoCount], [false, false, 0, 1, 0],
    "opId and figure are absent when no Element is left (R3 Null Trap)");
});

// Spec: FR-274
test("given a scene that is no Excalidraw scene, loadExcalidraw refuses with InvalidSource", (t) => {
  const { session } = loadSession(t);
  assert.throws(() => session.loadExcalidraw({ scene: { type: "other" } }), { code: "InvalidSource" });
});

// Spec: FR-106, FR-518
test("a load that cannot write its Snapshot changes nothing", (t) => {
  const { session, paths, eventsOf } = setup(t);
  fs.writeFileSync(paths.snapshots, "a file in the way");
  assert.throws(() => session.loadExcalidraw({ scene: { type: "excalidraw", version: 2, elements: [elementOf("q")] } }), { code: "SnapshotFailed" });
  assert.equal(session.items().items.length, 0);
  assert.equal(eventsOf("OperationFailed")[0].opKind, "load");
  assert.equal("jobId" in eventsOf("OperationFailed")[0], false, "an Operation with no Page has no jobId (R3 Null Trap)");
});

// Spec: FR-240, IMPS-74
test("a Send that cannot be written still goes out and counts", (t) => {
  const { session, paths, eventsOf } = setup(t);
  const page = join(session);
  fs.mkdirSync(`${paths.sends}.tmp`);
  session.receiveElements(page.pageId, [text("q", "streamOpened")], null);
  assert.deepEqual(session.send(page.pageId), { sentCount: 1, isSaved: false }, "the Board alone is on the disk");
  assert.deepEqual([eventsOf("MessagesSent").length, eventsOf("SaveFailed").length, session.sendState().sendCount], [1, 1, 1]);
});

// Why: A Board with no Page and the figure fig-1 of a and b, beside the free Item c.
// @purity non-pure
function figureWithNoPage(t) {
  const figure = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-1" } };
  return setup(t, { seed: [elementOf("a", figure), elementOf("b", figure), elementOf("c")] });
}

// Spec: FR-261, FR-932, FR-100
test("a delete of a figure needs no Page", (t) => {
  const { session } = figureWithNoPage(t);
  assert.deepEqual(session.deleteItems({ figure: "fig-1" }), { opId: 1, ids: ["a", "b"], deletedCount: 2 });
  assert.equal(session.items().items.length, 1);
});

// Spec: FR-933, IMPS-148
test("an undo of a delete of a figure needs no Page and names what came back", (t) => {
  const { session, eventsOf } = figureWithNoPage(t);
  session.deleteItems({ figure: "fig-1" });
  assert.deepEqual(session.undo({}), { opId: 1, opKind: "delete", restoredCount: 2, ids: ["a", "b"], labelCount: 0 });
  assert.equal(eventsOf("OperationUndone").length, 1);
});

// Spec: FR-933
test("given no Operation left, undo refuses with NothingToUndo", (t) => {
  const { session } = figureWithNoPage(t);
  session.deleteItems({ figure: "fig-1" });
  session.undo({});
  assert.throws(() => session.undo({}), { code: "NothingToUndo" });
});

// Spec: IMPS-65
test("a tick with no change scans nothing, and the end of a typing wakes it", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  clock.advance(1000);
  const countBefore = page.got.filter((message) => message.type === "sendStatusChanged").length;
  clock.advance(1000);
  session.receiveElements(page.pageId, [text("q", "typed")], "q");
  clock.advance(250);
  assert.equal(page.got.filter((message) => message.type === "sendStatusChanged").length, countBefore, "a text that is being typed does not count (IMPS-65)");
  session.receiveElements(page.pageId, [], null);
  clock.advance(250);
  assert.deepEqual(page.last("sendStatusChanged"), { unsentChangeCount: 1, isAutoSendOn: false }, "the end of the typing alone wakes it");
});

// Why: A Board with an idle unload time of 10 s, a Page, and 5 s gone.
// @purity non-pure
function warnedIdleSession(t) {
  const { session, clock, eventsOf } = setup(t, { flags: ["--idle-unload-ms", "10000"] });
  const page = join(session);
  clock.advance(5000);
  return { session, eventsOf, page };
}

// Spec: IMPS-202, IMPS-203, FR-160
test("the idle warning reaches the open Pages and the Pages that join later", (t) => {
  const { session, eventsOf, page } = warnedIdleSession(t);
  const unloadAtMs = START_MS + 10000;
  assert.deepEqual([page.last("unloadScheduled"), eventsOf("BoardUnloadScheduled")[0].unloadAtMs], [{ unloadAtMs }, unloadAtMs]);
  assert.equal(join(session, "page-0002").last("streamOpened").unloadAtMs, unloadAtMs);
});

// Spec: IMPS-204, FR-569
test("a touch ends the idle warning", (t) => {
  const { session, page } = warnedIdleSession(t);
  session.touch();
  assert.deepEqual(page.last("unloadScheduled"), {});
});

// Spec: IMPS-348, IMPS-291
test("a closed session refuses its callers with BoardNotLoaded", (t) => {
  const { host, session } = setup(t);
  const page = join(session);
  host.close("plan", "request");
  assert.equal(session.isClosed, true);
  for (const call of [() => session.send(page.pageId), () => session.draw({}), () => session.writeAnswer({ text: "x" }),
    () => session.addPage("page-0009", () => {}, true, () => {}), () => session.openWatch("a", null, () => {}, () => {})]) {
    assert.throws(call, { code: "BoardNotLoaded", status: 409 });
  }
  session.touch();
});

// Spec: FR-924
test("auto send is off after the load", (t) => {
  const { session } = setup(t);
  assert.equal(join(session).last("streamOpened").sendStatus.isAutoSendOn, false);
});

// Why: A Board with two Pages and an unsent box, where a Person turned auto send on.
// @purity non-pure
function autoSendTurnedOn(t) {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  const other = join(session, "page-0002");
  session.receiveElements(page.pageId, [elementOf("box")], null);
  session.setAutoSend(true);
  return { eventsOf, page, other };
}

// Spec: FR-437
test("when a Person turns auto send on, the unsent changes go out at once", (t) => {
  const { eventsOf } = autoSendTurnedOn(t);
  assert.deepEqual(eventsOf("MessagesSent").map((event) => event.boardChanges.map((change) => change.id)), [["box"]]);
});

// Spec: FR-438
test("when a Person turns auto send on, every Page hears of it", (t) => {
  const { page, other } = autoSendTurnedOn(t);
  assert.deepEqual([page.last("sendStatusChanged").isAutoSendOn, other.last("sendStatusChanged").isAutoSendOn], [true, true]);
});

// Spec: FR-925
test("when auto goes off, the Board is the new Baseline, so a Send has nothing to send", (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [elementOf("box")], null);
  session.setAutoSend(false);
  assert.equal(session.status().unsentChangeCount, 0);
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: true });
  assert.equal(eventsOf("MessagesSent").length, 0);
});

// Why: A Board where a Page sent a box and a text, and a Person pressed Send.
// @purity non-pure
function sentBoxAndText(t) {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  session.receiveElements(page.pageId, [elementOf("box"), text("note", "streamOpened")], null);
  session.send(page.pageId);
  return { session, eventsOf, page };
}

// Spec: IMPS-68, IMPS-69
test("a Send gives one MessagesSent with every change", (t) => {
  const { eventsOf } = sentBoxAndText(t);
  const [sent] = eventsOf("MessagesSent");
  assert.deepEqual([sent.messages.map((message) => message.id), sent.boardChanges.map((change) => change.id)], [["note"], ["box"]]);
});

// Spec: IMPS-70, FR-433
test("a second Send with no change gives no MessagesSent", (t) => {
  const { session, eventsOf, page } = sentBoxAndText(t);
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
  session.receiveElements(page.pageId, [elementOf("box")], null);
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
  session.receiveElements(page.pageId, [elementOf("box")], null);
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
      elementOf("live", { updated: START_MS - 2 * weekMs }),
      elementOf("week", { isDeleted: true, updated: START_MS - weekMs }),
      elementOf("older", { isDeleted: true, updated: START_MS - weekMs - 1 }),
    ],
  });
  assert.deepEqual(join(session).last("streamOpened").elements.map((element) => element.id), ["live", "week"]);
});

// Spec: IMPS-17
test("the Board is checked every tickMs", (t) => {
  const { session, clock } = setup(t, { flags: ["--tick-ms", "400"] });
  const page = join(session);
  clock.advance(400);
  const countBefore = page.got.filter((message) => message.type === "sendStatusChanged").length;
  const sendStatusCount = () => page.got.filter((message) => message.type === "sendStatusChanged").length - countBefore;
  session.receiveElements(page.pageId, [elementOf("box")], null);
  clock.advance(399);
  assert.equal(sendStatusCount(), 0);
  clock.advance(1);
  assert.deepEqual([sendStatusCount(), page.last("sendStatusChanged").unsentChangeCount], [1, 1]);
});

// Spec: IMPS-118, IMPS-401
test("the picture of a mermaid Job and of an import Job is checked: another type or no file refuses the Job", async (t) => {
  const { session, eventsOf } = setup(t);
  const page = join(session);
  const finish = (files) => {
    const job = page.last("jobAssigned");
    try {
      session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [elementOf("img", { type: "image", fileId: PNG_ID })], files });
    } catch (error) {
      assert.equal(error.status, 409);
    }
  };
  const starts = [
    () => session.drawMermaid({ source: "pie\n\"a\": 1" }),
    () => session.importImage({ mimeType: "image/png", dataUrl: PNG_URL }),
  ];
  for (const start of starts) {
    for (const files of [[{ id: PNG_ID, mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA" }], []]) {
      const rejected = assert.rejects(start(), { code: "JobFailed", status: 502 });
      finish(files);
      await rejected;
    }
  }
  assert.equal(eventsOf("FileRefused").length, 4);
  assert.deepEqual(session.items().items, []);
});

// Spec: IMPS-58
test("the Board reply has every Item that is not deleted, and the number of Pages", (t) => {
  const { session } = setup(t, { seed: [elementOf("a"), text("b", "hi"), elementOf("gone", { isDeleted: true })] });
  join(session);
  join(session, "page-0002");
  const reply = session.items();
  assert.deepEqual([reply.items.map((item) => item.id), reply.openPageCount], [["a", "b"], 2]);
});

// Spec: FR-440
test("an Answer is in the Baseline at once, so a Send does not list it", async (t) => {
  const { session } = setup(t);
  const page = join(session);
  const { done } = session.writeAnswer({ text: "hi" });
  const { jobId } = page.last("jobAssigned");
  session.finishJob(page.pageId, { jobId, isOk: true, elements: [text("ans", "hi", { customData: { grwbKind: "answer" } })] });
  await done;
  assert.equal(session.items().items.length, 1);
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: true });
});

// Spec: IMPS-89, IMPS-126
test("a draw and an edit that break a rule add no Job", async (t) => {
  const { session } = setup(t, { seed: [elementOf("a")] });
  const page = join(session);
  await assert.rejects(session.draw({ elements: [{ type: "unknown", x: 0, y: 0 }] }), { code: "InvalidElements", status: 400 });
  await assert.rejects(session.edit({ changes: [{ id: "a", nothing: 1 }] }), { code: "InvalidChanges", status: 400 });
  await assert.rejects(session.edit({ changes: [{ id: "gone", x: 1 }] }), { code: "UnknownItem", status: 409 });
  session.receiveElements(page.pageId, [], "a");
  await assert.rejects(session.edit({ changes: [{ id: "a", x: 1 }] }), { code: "ItemBusy", status: 409 });
  assert.equal(page.last("jobAssigned"), undefined);
});

// Summary: failWrites makes the next writes of a file whose path holds `part` fail, as a full disk does, until the returned function runs.
// @purity non-pure
function failWrites(t, part) {
  const real = fs.writeFileSync;
  const restore = () => { fs.writeFileSync = real; };
  fs.writeFileSync = (file, ...rest) => {
    if (String(file).includes(part)) throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" });
    return real(file, ...rest);
  };
  t.after(restore);
  return restore;
}

// Why: A Board where a Person typed a text and pressed Send while no file of the Data Root could be written.
// @purity non-pure
function sendOnFullDisk(t) {
  const { session } = setup(t);
  const page = join(session);
  const restore = failWrites(t, ".json");
  session.receiveElements(page.pageId, [text("q", "one")], null);
  const firstReply = session.send(page.pageId);
  return { session, page, restore, firstReply };
}

// Spec: SCN-563, UC-11.OK, FR-040, FR-1109, IMPS-669
test("SCN-563: What the reply of a Send says of the save (a new text, and the disk takes no file)", (t) => {
  const { firstReply } = sendOnFullDisk(t);
  assert.deepEqual(firstReply, { sentCount: 1, isSaved: false });
});

// Spec: SCN-563, UC-11.OK, FR-040, FR-1109, IMPS-669
test("SCN-563: What the reply of a Send says of the save (nothing new, an earlier Send not saved, and the disk takes no file)", (t) => {
  const { session, page } = sendOnFullDisk(t);
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: false }, "the Send before is still not saved");
});

// Spec: SCN-563, UC-11.OK, FR-040, FR-072, FR-1109, IMPS-669
test("SCN-563: What the reply of a Send says of the save (nothing new, an earlier Send not saved, and the disk takes files again)", (t) => {
  const { session, page, restore } = sendOnFullDisk(t);
  session.send(page.pageId);
  restore();
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: true });
});

// Spec: SCN-563, UC-11.OK, FR-040, FR-1109, IMPS-669
test("SCN-563: What the reply of a Send says of the save (a new text, and the disk takes sends.json but not board.json)", (t) => {
  const { session, page, restore: restoreAll } = sendOnFullDisk(t);
  session.send(page.pageId);
  restoreAll();
  session.send(page.pageId);
  const restore = failWrites(t, "board.json");
  session.receiveElements(page.pageId, [text("r", "two")], null);
  assert.deepEqual(session.send(page.pageId), { sentCount: 1, isSaved: false }, "the Send alone is on the disk");
  restore();
  assert.deepEqual(session.send(page.pageId), { sentCount: 0, isSaved: true });
});

// Why: The Server stops when the last Board closes, so a test that opens a Board again keeps another one loaded.
// @purity non-pure
function keepServerOpen(host) {
  host.create({ id: "other", title: "Other" });
  host.open("other", {});
}

// Summary: holdFile makes each read of `name` fail with EBUSY, as a file that another program holds does.
// @purity non-pure
function holdFile(t, name) {
  const real = fs.readFileSync;
  const restore = () => { fs.readFileSync = real; };
  fs.readFileSync = (file, ...rest) => {
    if (path.basename(String(file)) === name) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return real(file, ...rest);
  };
  t.after(restore);
  return restore;
}

// Spec: FR-041, FR-040, FR-1037, FR-1038
test("a board.json that another program holds refuses the open and is never written over", async (t) => {
  const { host, clock, paths } = setup(t, { seed: [text("a", "one"), text("b", "two")] });
  keepServerOpen(host);
  host.close("plan");
  const before = fs.readFileSync(paths.board, "utf8");
  for (const name of ["board.json", "baseline.json", "sends.json", "svg-links.json"]) {
    if (!fs.existsSync(path.join(path.dirname(paths.board), name))) continue;
    const release = holdFile(t, name);
    await assert.rejects(host.open("plan", {}), { code: "FileUnreadable" }, name);
    release();
  }
  clock.advance(10000);
  assert.equal(fs.readFileSync(paths.board, "utf8"), before);
  host.open("plan", {});
  assert.equal(host.sessionFor("plan").items().items.length, 2);
});

// Spec: IMPS-27, FR-041, FR-855, FR-1039, FR-1040, IMPS-590
test("a bad Element of board.json is set aside with a warning, and the rest of the Board opens", (t) => {
  const { session, paths, eventsOf } = setup(t, { seed: [text("a", "one"), elementOf("x", { type: "line", points: [null] })] });
  assert.deepEqual(session.items().items.map((item) => item.id), ["a"]);
  assert.match(eventsOf("BoardFileSetAside")[0].problemText, /^board\.json held 1 elements with a wrong shape; kept as board\.json\.set-aside-/);
  const aside = fs.readdirSync(path.dirname(paths.board)).find((name) => name.includes(".set-aside-"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(paths.board), aside), "utf8")).elements[0].id, "x");
});

// Why: A Board where a Page sent a malformed line and a good text together.
// @purity non-pure
function malformedElementFromPage(t) {
  const { session, clock, eventsOf } = setup(t);
  const page = join(session);
  const reply = session.receiveElements(page.pageId, [elementOf("x", { type: "line", points: [null] }), text("q", "good")], null);
  return { session, clock, eventsOf, reply };
}

// Spec: IMPS-27, GL-1
test("a malformed Element of a Page is refused by name, and the rest is taken", (t) => {
  const { reply } = malformedElementFromPage(t);
  assert.deepEqual(reply, { changedElementCount: 1, refusedElements: [{ id: "x", reason: "points" }] });
});

// Spec: IMPS-27, GL-1
test("a malformed Element of a Page stops no timer and sets no file aside", (t) => {
  const { session, clock, eventsOf } = malformedElementFromPage(t);
  clock.advance(5000);
  assert.equal(session.status().unsentChangeCount, 1);
  assert.deepEqual(eventsOf("BoardFileSetAside"), []);
});

// Why: A Board of 5 texts of 14 MB each, above the size limit of a Board, with a Page.
// @purity non-pure
function boardAboveSizeLimit(t) {
  const seed = Array.from({ length: 5 }, (_, index) => text(`big-${index}`, "x".repeat(14 * 1024 * 1024)));
  const { session } = setup(t, { seed });
  const page = join(session);
  return { session, page };
}

// Spec: SCN-479, FR-1050, IMPS-596
test("SCN-479: A full Board (Items above 67,108,864 characters, one new Item)", (t) => {
  const { session, page } = boardAboveSizeLimit(t);
  assert.deepEqual(session.receiveElements(page.pageId, [elementOf("more")], null), { changedElementCount: 0, refusedElements: [{ id: "more", reason: "boardFull" }] });
});

// Spec: FR-1050
test("given a Board above its size limit, a known text with fewer words is taken and makes room for a new Item", (t) => {
  const { session, page } = boardAboveSizeLimit(t);
  session.receiveElements(page.pageId, [elementOf("more")], null);
  assert.deepEqual(session.receiveElements(page.pageId, [text("big-0", "small", { version: 2 })], null), { changedElementCount: 1, refusedElements: [] });
  assert.deepEqual(session.receiveElements(page.pageId, [elementOf("more")], null), { changedElementCount: 1, refusedElements: [] });
});

// Spec: SCN-479, FR-1049, FR-1050, IMPS-596
test("SCN-479: A full Board (Items above 67,108,864 characters, one known text as deleted)", (t) => {
  const { session, page } = boardAboveSizeLimit(t);
  const gone = text("big-0", "x".repeat(14 * 1024 * 1024), { version: 2, isDeleted: true });
  assert.deepEqual(session.receiveElements(page.pageId, [gone], null), { changedElementCount: 1, refusedElements: [] });
  assert.deepEqual(session.receiveElements(page.pageId, [text("new", "hello")], null), { changedElementCount: 1, refusedElements: [] });
});

// Why: A Board of 50,000 Items, the Item limit, with a Page, and a function that sends Elements from the Page.
// @purity non-pure
function boardAtItemLimit(t) {
  const many = setup(t, { seed: Array.from({ length: 50000 }, (_, index) => elementOf(`e${index}`)) });
  const other = join(many.session);
  return (...list) => many.session.receiveElements(other.pageId, list, null);
}

// Spec: SCN-479, FR-1049, IMPS-596
test("SCN-479: A full Board (50,000 Items, one new text)", (t) => {
  const send = boardAtItemLimit(t);
  assert.deepEqual(send(elementOf("more")).refusedElements, [{ id: "more", reason: "boardFull" }]);
});

// Spec: SCN-479, FR-1049, IMPS-596
test("SCN-479: A full Board (49,999 Items and deleted texts, one new text)", (t) => {
  const send = boardAtItemLimit(t);
  send(elementOf("e0", { version: 2, isDeleted: true }));
  assert.deepEqual(send(elementOf("more")).refusedElements, []);
});

// Spec: SCN-479, FR-1049, IMPS-596
test("SCN-479: A full Board (50,000 Items and one deleted text, the deleted text as not deleted)", (t) => {
  const send = boardAtItemLimit(t);
  send(elementOf("e0", { version: 2, isDeleted: true }));
  send(elementOf("more"));
  assert.deepEqual(send(elementOf("e0", { version: 3 })).refusedElements, [{ id: "e0", reason: "boardFull" }], "an Item that comes back needs a place too");
});

// Spec: FR-1049
test("given a full Board, a move of a known Item needs no room", (t) => {
  const send = boardAtItemLimit(t);
  send(elementOf("e0", { version: 2, isDeleted: true }));
  send(elementOf("more"));
  assert.deepEqual(send(elementOf("e1", { version: 2, x: 5 })).refusedElements, [], "a move needs no room");
});

// Why: A Board whose Page sent an image file while the write of the file fails, with the function that ends the failure.
// @purity non-pure
function imageWriteFailing(t) {
  const { host, session, clock, paths, eventsOf } = setup(t);
  const page = join(session);
  const restore = failWrites(t, PNG_ID);
  session.receiveFiles(page.pageId, [{ id: PNG_ID, mimeType: "image/png", dataURL: PNG_URL }]);
  return { host, session, clock, paths, eventsOf, restore };
}

// Spec: FR-571, FR-1210
test("a Board does not close while an image of it is not on the disk and its alive reply deadline stays due", async (t) => {
  const { host, session, clock, eventsOf } = imageWriteFailing(t);
  session.openWatch("a", "A", () => {}, () => {});
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  await assert.rejects(host.close("plan"), { code: "SaveFailed" });
  assert.ok(eventsOf("SaveFailed").length > 0);
  assert.equal(session.status().signal, "working");
  clock.advance(1);
  assert.equal(session.status().signal, "unresponsive");
});

// Spec: FR-230, FR-571, FR-742, FR-1027, IMPS-323
test("given repeated failed unloads, when the original grace ends, then the last Watcher drops at its original deadline", async (t) => {
  const { host, session, clock } = imageWriteFailing(t);
  const page = join(session, "page-grace");
  const watcher = session.openWatch("wb-a", "A", () => {}, () => {});
  session.postActivity("A", "working");
  watcher.close();

  clock.advance(4000);
  await assert.rejects(host.close("plan"), { code: "SaveFailed" });
  clock.advance(WATCHER_GRACE_MS - 4001);
  await assert.rejects(host.close("plan"), { code: "SaveFailed" });
  assert.deepEqual([session.status().signal, page.last("watchersChanged")], ["working", { count: 1, names: ["wb-a"] }]);
  clock.advance(1);
  assert.deepEqual([session.status().signal, page.last("watchersChanged")], ["unwatched", { count: 0, names: [] }]);
});

// Spec: IMPS-82, FR-571
test("an image whose write failed is written again, and then the Board closes", async (t) => {
  const { host, clock, paths, restore } = imageWriteFailing(t);
  // Why: The close fails while the image is not on the disk; the test before checks that failure.
  await host.close("plan").catch(() => {});
  restore();
  clock.advance(5000);
  assert.deepEqual(fs.readdirSync(paths.files), [`${PNG_ID}.json`]);
  assert.equal((await host.close("plan")).isLoadedBeforeClose, true);
});

// Why: A Board with an unsent text, closed while another Board keeps the Server open.
// @purity non-pure
function closedWithUnsentText(t) {
  const { host, session, paths, eventsOf } = setup(t);
  keepServerOpen(host);
  const page = join(session);
  session.receiveElements(page.pageId, [text("q", "streamOpened")], null);
  host.close("plan");
  return { host, paths, eventsOf };
}

// Spec: FR-076, IMPS-72
test("the first unsent text of a Board is still unsent after a close and the next open", (t) => {
  const { host } = closedWithUnsentText(t);
  assert.equal(host.readUnloadedBoard("plan").status().unsentChangeCount, 1);
  host.open("plan", {});
  assert.equal(host.sessionFor("plan").status().unsentChangeCount, 1);
});

// Spec: FR-076, IMPS-591
test("a broken baseline.json loses no unsent text, and is set aside with a notice", (t) => {
  const { host, paths, eventsOf } = closedWithUnsentText(t);
  host.open("plan", {});
  host.close("plan");
  fs.writeFileSync(paths.baseline, "{");
  host.open("plan", {});
  assert.equal(host.sessionFor("plan").status().unsentChangeCount, 1);
  assert.match(eventsOf("BoardFileSetAside").at(-1).problemText, /^baseline\.json could not be read/);
});

// Spec: FR-076, FR-092
test("an edit, a delete of a bound arrow, and an undo by Claude leave the unsent changes of a Person in the next Send", async (t) => {
  const bound = { boundElements: [{ id: "arr", type: "arrow" }] };
  const { session } = setup(t, { seed: [elementOf("box", bound), elementOf("arr", { type: "arrow", points: [[0, 0], [9, 9]], startBinding: { elementId: "box" } })] });
  const page = join(session);
  session.receiveElements(page.pageId, [text("new", "a question"), elementOf("box", { ...bound, x: 90, version: 2 })], null);
  assert.equal(session.status().unsentChangeCount, 2);
  const edit = session.edit({ changes: [{ id: "new", strokeColor: "#ff0000" }] });
  const job = page.last("jobAssigned");
  session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [text("new", "a question", { strokeColor: "#ff0000", version: 2 })] });
  await edit;
  assert.equal(session.status().unsentChangeCount, 2, "the text was never sent");
  session.deleteItems({ ids: ["arr"] });
  assert.equal(session.status().unsentChangeCount, 2, "the move was never sent");
  session.deleteItems({ ids: ["new"] });
  session.undo({});
  assert.equal(session.status().unsentChangeCount, 2, "a text that comes back is still not sent");
});

// Spec: FR-161
test("an idle Board that did not change since its last export keeps that one file", (t) => {
  const { host, session, clock, paths, eventsOf } = setup(t);
  host.create({ id: "other", title: "Other" });
  const page = join(session);
  session.receiveElements(page.pageId, [text("q", "streamOpened")], null);
  const idle = () => {
    for (let minute = 0; minute < 61; minute += 1) {
      host.open("other", {});
      clock.advance(60000);
    }
  };
  idle();
  host.open("plan", {});
  idle();
  assert.deepEqual([fs.readdirSync(paths.unloadCopies).length, eventsOf("BoardUnloaded").filter((event) => event.board === "plan").length], [1, 2]);
  host.open("plan", {});
  host.sessionFor("plan").receiveElements(page.pageId, [text("r", "more")], null);
  idle();
  assert.equal(fs.readdirSync(paths.unloadCopies).length, 2, "a changed Board gets a new file");
});

// Spec: FR-011, FR-074
test("a text that is not settled when auto goes off stays unsent", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [text("q", "streamOpened")], null);
  clock.advance(500);
  session.setAutoSend(false);
  assert.equal(session.status().unsentChangeCount, 1);
});

// Spec: FR-011, FR-013
test("with auto on, a text of a device with a slow clock and a text that was open at the start go out", (t) => {
  const { session, clock, eventsOf } = setup(t);
  const page = join(session);
  session.receiveElements(page.pageId, [text("open", "typed")], "open");
  session.setAutoSend(true);
  session.receiveElements(page.pageId, [text("late", "two minutes behind", { updated: START_MS - 120000 })], null);
  clock.advance(5000);
  assert.deepEqual(eventsOf("MessageReceived").map((event) => event.id).sort(), ["late", "open"]);
});

// Why: A Board whose tick meets an error in a text that throws, after one more tick, with the switch of the error.
// @purity non-pure
function tickWithThrowingText(t) {
  const { session, clock, eventsOf, faults } = setup(t);
  const page = join(session);
  const trapState = { isBroken: false };
  const trap = text("trap", "");
  Object.defineProperty(trap, "text", { enumerable: true, get() { if (trapState.isBroken) throw new Error("boom"); return "hello"; } });
  session.receiveElements(page.pageId, [trap], null);
  trapState.isBroken = true;
  clock.advance(1000);
  session.receiveElements(page.pageId, [text("b", "next")], null);
  clock.advance(1000);
  return { session, clock, eventsOf, faults, page, trapState };
}

// Spec: FR-040, FR-869, FR-1053, IMPS-600
test("an error in a timer of one Board is one line of debug.log with no message text", (t) => {
  const { eventsOf, faults } = tickWithThrowingText(t);
  assert.deepEqual(faults, [{ component: "RunLoadedBoard", board: "plan", event: "ErrorCaught", errorCode: "Error" }]);
  assert.deepEqual(eventsOf("BoardFileSetAside"), []);
});

// Spec: FR-869, FR-1053
test("after an error in a timer of one Board, the next tick works again", (t) => {
  const { session, clock, page, trapState } = tickWithThrowingText(t);
  trapState.isBroken = false;
  session.receiveElements(page.pageId, [text("c", "after")], null);
  clock.advance(1000);
  assert.equal(page.last("sendStatusChanged").unsentChangeCount, 3, "the next tick works again");
});

// Spec: FR-309, FR-396
test("AnswerPosted names the Items that the Answer overlaps, as the reply does", async (t) => {
  const { session, eventsOf } = setup(t, { seed: [text("mine", "note")] });
  const page = join(session);
  const { done } = session.writeAnswer({ text: "hi" });
  const { jobId } = page.last("jobAssigned");
  session.finishJob(page.pageId, { jobId, isOk: true, elements: [text("ans", "hi", { customData: { grwbKind: "answer" } })] });
  assert.deepEqual((await done).overlappedIds, ["mine"]);
  assert.deepEqual(eventsOf("AnswerPosted")[0].overlappedIds, ["mine"]);
});


// Spec: FR-1077
test("the deleted Elements have a limit too: the oldest go first, and no Item goes", (t) => {
  const chars = 14 * 1024 * 1024;
  const { session, clock, paths } = setup(t, { seed: [text("item", "stays")] });
  const page = join(session);
  for (let index = 0; index < 6; index += 1) {
    session.receiveElements(page.pageId, [text(`t${index}`, "x".repeat(chars), { version: 1, isDeleted: true, updated: START_MS + index })], null);
  }
  clock.advance(3000);
  const kept = JSON.parse(fs.readFileSync(paths.board, "utf8")).elements.map((element) => element.id);
  assert.ok(kept.includes("item") && kept.includes("t5") && !kept.includes("t0"), kept.join());
});

// Why: A closed Board whose board.json and two image files are broken or refused, opened again once.
// @purity non-pure
async function openedWithBrokenFiles(t) {
  const { host, paths, log } = setup(t);
  keepServerOpen(host);
  host.close("plan");
  fs.writeFileSync(paths.board, "{");
  fs.mkdirSync(paths.files, { recursive: true });
  fs.writeFileSync(path.join(paths.files, "picture1.json"), "{");
  fs.writeFileSync(path.join(paths.files, "picture2.json"), JSON.stringify({ formatVersion: 1, id: "picture2", mimeType: "image/svg+xml" }));
  return { host, log, reply: await host.open("plan", {}) };
}

// Spec: FR-855, FR-1071, IMPS-631, IMPS-634
test("a file that the load set aside or left out is told in the reply of the next open, once", async (t) => {
  const { host, reply } = await openedWithBrokenFiles(t);
  assert.equal(reply.notices.length, 3, reply.notices);
  assert.match(reply.notices[0], /^board\.json could not be read .*kept as board\.json\.broken-/);
  assert.match(reply.notices[1], /^the image file picture1\.json could not be read .*kept as picture1\.json\.broken-/);
  assert.match(reply.notices[2], /^the image picture2 was left out: /);
  assert.equal("notices" in await host.open("plan", {}), false);
});

// Spec: FR-855, FR-1072
test("a file that the load set aside or left out is told to the first watch stream only, and to server.log once", async (t) => {
  const { host, log } = await openedWithBrokenFiles(t);
  const streams = [[], []];
  for (const [index, lines] of streams.entries()) host.sessionFor("plan").openWatch(`wb-${index}`, `s${index}`, (line) => lines.push(JSON.parse(line)), () => {});
  assert.deepEqual(streams.map((lines) => lines.map((line) => line.event)), [["BoardFileSetAside", "BoardFileSetAside", "FileRefused"], []]);
  assert.equal(log.filter((event) => event.event === "BoardFileSetAside" && event.board === "plan").length, 2, "server.log has each one once");
});

// Spec: FR-1071
test("a file that a look at an unloaded Board set aside is told at the next open, also under a new ID", async (t) => {
  const { host, paths } = setup(t);
  keepServerOpen(host);
  host.close("plan");
  fs.writeFileSync(paths.board, "{");
  host.readUnloadedBoard("plan").status();
  host.rename("plan", { id: "plan-b" });
  assert.match((await host.open("plan-b", {})).notices.join(), /^board\.json could not be read/);
});

// Why: A Board on a disk that is full for 60 s, works for 3 s, and is full again for 60 s, with a Page that sent changes.
// @purity non-pure
function diskFullTwice(t) {
  const { host, session, clock, eventsOf } = setup(t);
  const page = join(session);
  const full = () => t.mock.method(fs, "writeFileSync", () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); });
  let mock = full();
  session.receiveFiles(page.pageId, [{ id: PNG_ID, mimeType: "image/png", dataURL: PNG_URL }]);
  session.receiveElements(page.pageId, [text("q", "kept")], null);
  session.send(page.pageId);
  clock.advance(60000);
  const failedCountFirst = eventsOf("SaveFailed").length;
  mock.mock.restore();
  clock.advance(3000);
  mock = full();
  session.receiveElements(page.pageId, [text("q2", "more")], null);
  clock.advance(60000);
  return { host, eventsOf, failedCountFirst, mockOf: () => mock };
}

// Spec: SCN-512, FR-040, FR-1075
test("SCN-512: A disk which stays full", (t) => {
  const { eventsOf, failedCountFirst, mockOf } = diskFullTwice(t);
  assert.equal(failedCountFirst, 1);
  assert.equal(eventsOf("SaveFailed").length, 2);
  mockOf().mock.restore();
});

// Spec: SCN-513, FR-853, FR-1076, IMPS-639
test("SCN-513: A stop which loses changes", (t) => {
  const { host, eventsOf, mockOf } = diskFullTwice(t);
  host.stopAll("request");
  assert.equal(eventsOf("SaveFailed").length, 3);
  mockOf().mock.restore();
});

// Spec: SCN-453, UC-19.OK, FR-230, FR-742, FR-1027, IMPS-309
test("SCN-453: Two Watchers leave one after the other", (t) => {
  const { session, clock } = setup(t);
  const page = join(session);
  const [watcherA, watcherB] = ["a", "b"].map((name) => session.openWatch(name, `session-${name}`, () => {}, () => {}));
  watcherA.close();
  clock.advance(6000);
  watcherB.close();
  clock.advance(3999);
  assert.deepEqual(page.last("watchersChanged"), { count: 2, names: ["a", "b"] });
  clock.advance(1);
  assert.deepEqual(page.last("watchersChanged"), { count: 1, names: ["b"] }, "10 s after the end of a");
  clock.advance(5999);
  assert.deepEqual([page.last("watchersChanged").count, session.status().signal], [1, "waiting"]);
  clock.advance(1);
  assert.deepEqual([page.last("watchersChanged"), page.last("signalChanged")], [{ count: 0, names: [] }, { signal: "unwatched" }], "10 s after the end of b");
});

// Why: A Board with the Watchers a and b of two sessions, where session-a posted working.
// @purity non-pure
function twoSessionsOneWorking(t) {
  const { session, clock } = setup(t);
  const page = join(session);
  const watcherA = session.openWatch("a", "session-a", () => {}, () => {});
  session.openWatch("b", "session-b", () => {}, () => {});
  session.postActivity("session-a", "working");
  return { session, clock, page, watcherA };
}

// Spec: FR-917, ADR-54
test("of two sessions, the working of one wins over the waiting of the other", (t) => {
  const { session } = twoSessionsOneWorking(t);
  assert.deepEqual(session.postActivity("session-b", "waiting"), { signal: "working" });
  assert.equal(session.status().signal, "working");
});

// Spec: FR-917, FR-418, ADR-54
test("when the Watcher of the working session drops, the waiting of the other session sets the Signal", (t) => {
  const { session, clock, page, watcherA } = twoSessionsOneWorking(t);
  session.postActivity("session-b", "waiting");
  watcherA.close();
  clock.advance(10000);
  assert.deepEqual([page.last("signalChanged"), session.status().signal], [{ signal: "waiting" }, "waiting"], "the activity of session-a went with its name");
});

// Spec: FR-417
test("given an activity other than reading, working, or waiting, postActivity refuses with InvalidActivity and keeps the Signal", (t) => {
  const { session, clock, watcherA } = twoSessionsOneWorking(t);
  session.postActivity("session-b", "waiting");
  watcherA.close();
  clock.advance(10000);
  assert.throws(() => session.postActivity("session-b", "none"), { code: "InvalidActivity", status: 400 });
  assert.equal(session.status().signal, "waiting");
});

// Spec: FR-1278, IMPS-768
test("given two Boards, when a Page posts activities during output, then each event publishes its committed Signal in order", async (t) => {
  const { host, session } = setup(t);
  await host.create({ id: "other", title: "Other" });
  await host.open("other", {});
  const other = host.sessionFor("other");
  const seen = [];
  const replies = [];
  session.openWatch("a", "A", () => {}, () => {});
  other.openWatch("b", "B", () => {}, () => {});
  session.addPage("page-first", (type, data) => {
    if (type !== "signalChanged") return;
    seen.push(["first", data.signal, session.status().signal]);
    if (data.signal === "working") {
      replies.push(other.postActivity("B", "reading"));
      replies.push(session.postActivity("A", "waiting"));
    }
  });
  session.addPage("page-second", (type, data) => {
    if (type === "signalChanged") seen.push(["second", data.signal, session.status().signal]);
  });
  other.addPage("page-other", (type, data) => {
    if (type === "signalChanged") seen.push(["other", data.signal, other.status().signal]);
  });
  assert.deepEqual(session.postActivity("A", "working"), { signal: "working" });
  assert.deepEqual(await Promise.all(replies), [{ signal: "reading" }, { signal: "waiting" }]);
  assert.deepEqual(seen, [
    ["first", "working", "working"], ["second", "working", "working"], ["other", "reading", "reading"],
    ["first", "waiting", "waiting"], ["second", "waiting", "waiting"],
  ]);
});

// Spec: FR-1208, FR-1210, FR-1278
test("given throwing log, watch and Page outputs, when a check is missed, then other streams receive committed outputs", (t) => {
  const { session, clock, faults } = setup(t, {
    writeEvent(event) {
      if (event.event === "AliveCheckRequested") throw new Error("log failed");
    },
  });
  const checkLines = [];
  session.openWatch("a", "A", () => { throw new Error("watch failed"); }, () => {});
  session.openWatch("a-other", "A", (line) => checkLines.push(JSON.parse(line).event), () => {});
  session.addPage("page-broken", (type) => {
    if (type === "signalChanged") throw new Error("Page failed");
  });
  const page = join(session);
  session.postActivity("A", "working");
  session.postActivity("A", "working");
  assert.equal(page.got.filter(({ type }) => type === "signalChanged").length, 1);
  clock.advance(ALIVE_CHECK_AFTER_MS);
  assert.deepEqual(checkLines.filter((event) => event === "AliveCheckRequested"), ["AliveCheckRequested"]);
  assert.equal(faults.filter((fault) => fault.event === "ErrorCaught").length, 1);
  clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual([session.status().signal, page.last("signalChanged")], ["unresponsive", { signal: "unresponsive" }]);
  const reload = join(session, "page-reload");
  assert.equal(reload.last("streamOpened").signal, "unresponsive");
  session.postActivity("A", "waiting");
  assert.deepEqual(reload.last("signalChanged"), { signal: "waiting" });
});

// Spec: FR-1210, FR-1213, FR-1278
test("given a pending alive reply, when the Board is renamed and then unloaded, then the deadline follows the Board until disposal", async (t) => {
  const { host, session, clock, eventsOf } = setup(t);
  await host.create({ id: "other", title: "Other" });
  await host.open("other", {});
  session.openWatch("a", "A", () => {}, () => {});
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  await host.rename("plan", { id: "renamed" });
  assert.equal(host.sessionFor("renamed"), session);
  clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(session.status().signal, "unresponsive");
  session.postActivity("A", "working");
  const deadline = [...clock.timers.values()].find((timer) => timer.everyMs === null
    && timer.atMs === clock.now() + ALIVE_CHECK_AFTER_MS);
  await host.close("renamed");
  await host.open("renamed", {});
  const reopened = host.sessionFor("renamed");
  assert.equal(join(reopened).last("streamOpened").signal, "unwatched");
  deadline.callback();
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual(eventsOf("AliveCheckRequested").map((event) => event.board), ["plan"]);
  assert.equal(reopened.status().signal, "unwatched");
});

// Spec: IMPS-304, IMPS-722
for (const action of ["close", "stop"]) {
  test(`Host ${action} clears AliveCheck and Watcher grace timers before returning`, async (t) => {
    const { host, session, clock } = setup(t);
    session.openWatch("active", "A", () => {}, () => {});
    const leaving = session.openWatch("leaving", "B", () => {}, () => {});
    session.postActivity("A", "working");
    leaving.close();

    const timerHandles = [ALIVE_CHECK_AFTER_MS, WATCHER_GRACE_MS].map((durationMs) =>
      [...clock.timers].find(([, timer]) => timer.everyMs === null && timer.atMs === clock.now() + durationMs)?.[0]);
    assert.ok(timerHandles.every((handle) => handle !== undefined));

    const reply = action === "close" ? host.close("plan") : host.stopAll("request");
    assert.equal(session.isClosed, true);
    assert.deepEqual(timerHandles.map((handle) => clock.timers.has(handle)), [false, false]);
    if (action === "close") assert.equal((await reply).isLoadedBeforeClose, true);
    else assert.equal(reply, undefined);
  });
}

// @purity semi-pure-mutable
function debugLines(folder) {
  return fs.readFileSync(path.join(folder, "debug.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

// Spec: SCN-484, FR-869, FR-1053, IMPS-600
test("SCN-484: An error in a timer of one Board", (t) => {
  const { host, session, clock, catalog, folder } = setup(t, { hasRealDebugLog: true });
  host.create({ id: "b", title: "B" });
  host.open("b", {});
  let isBroken = false;
  let errorCount = 0;
  const trap = text("trap", "");
  Object.defineProperty(trap, "text", {
    enumerable: true,
    get() {
      if (!isBroken) return "hello";
      errorCount += 1;
      throw new Error("secret words");
    },
  });
  session.receiveElements("page-0001", [trap], null);
  isBroken = true;
  host.sessionFor("b").receiveElements("page-0002", [text("kept", "of the other Board")], null);
  for (let count = 0; count < 2; count += 1) {
    session.receiveElements("page-0001", [text(`next-${count}`, "wakes the tick")], null);
    clock.advance(300);
  }
  assert.ok(errorCount >= 2, "two ticks met the error");
  clock.advance(3000);
  const [line, ...others] = debugLines(folder);
  assert.deepEqual(others, []);
  assert.deepEqual([line.component, line.event, line.board, line.errorCode], ["RunLoadedBoard", "ErrorCaught", "plan", "Error"]);
  assert.equal(fs.readFileSync(path.join(folder, "debug.log"), "utf8").includes("secret words"), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(catalog.pathsOf("b").board, "utf8")).elements.map((element) => element.id), ["kept"]);
});

// Spec: SCN-485, FR-1054, IMPS-601
test("SCN-485: An event which the state never expects", (t) => {
  const { session, clock, log, folder } = setup(t, { hasRealDebugLog: true });
  const kept = [];
  const { set } = Map.prototype;
  // Why: No call from outside can raise the event in this state, so the test puts two ended Watchers back by hand.
  const mock = t.mock.method(Map.prototype, "set", function keep(key, value) {
    if (value && value.writeLine) kept.push({ map: this, key, value });
    return set.call(this, key, value);
  });
  const watchers = ["a", "b"].map((name) => session.openWatch(name, `session-${name}`, () => {}, () => {}));
  mock.mock.restore();
  for (const watcher of watchers) watcher.close();
  clock.advance(10000);
  const eventCount = log.length;
  for (const { map, key, value } of kept) map.set(key, Object.assign(value, { isOn: true }));
  watchers[0].close();
  const [line, ...others] = debugLines(folder);
  assert.deepEqual(others, []);
  assert.deepEqual([line.component, line.event, line.errorCode], ["WatcherPresenceStateMachine", "WatcherLeft", "UnexpectedInUnwatched"]);
  assert.equal(log.length, eventCount);
});

// Spec: SCN-516, FR-1077, IMPS-630
test("SCN-516: Too many deleted Elements", (t) => {
  const items = Array.from({ length: 10 }, (_, index) => elementOf(`item${index}`));
  const deleted = Array.from({ length: 50000 }, (_, index) => elementOf(`d${index}`, { isDeleted: true, updated: START_MS - 50000 + index }));
  const { session, clock, paths } = setup(t, { seed: [...deleted, ...items] });
  session.receiveElements("page-0001", [elementOf("item0", { version: 2, isDeleted: true, updated: START_MS })], null);
  assert.equal(session.items().items.length, 9);
  clock.advance(3000);
  const saved = JSON.parse(fs.readFileSync(paths.board, "utf8")).elements;
  assert.equal(saved.filter((element) => !element.isDeleted).length, 9);
  const left = saved.filter((element) => element.isDeleted).map((element) => element.id);
  assert.equal(left.length, 37500);
  assert.deepEqual([left.includes("item0"), left.includes("d49999"), left.includes("d12501"), left.includes("d12500")], [true, true, true, false], "the oldest went");
});

// Spec: FR-040, FR-076, IMPS-663, SCN-560
test("SCN-560: The Baseline after work of the Agent", async (t) => {
  const { session, clock, paths } = setup(t, { flags: ["--save-ms", "5000"] });
  const page = join(session);
  const savedIds = () => (fs.existsSync(paths.baseline) ? JSON.parse(fs.readFileSync(paths.baseline, "utf8")).items.map((item) => item.id) : []);
  const boardIds = () => (fs.existsSync(paths.board) ? JSON.parse(fs.readFileSync(paths.board, "utf8")).elements.map((element) => element.id) : []);
  assert.deepEqual(savedIds(), []);
  // Why: The first save writes the file in any case, so only the second rectangle shows that a changed Baseline alone is enough.
  for (const ids of [["box"], ["box", "box2"]]) {
    const id = ids.at(-1);
    const drawing = session.draw({ elements: [{ id, type: "rectangle", x: 0, y: 0 }], at: { x: 10, y: 300 * ids.length } });
    const job = page.last("jobAssigned");
    session.finishJob(page.pageId, { jobId: job.jobId, isOk: true, elements: [elementOf(id, { x: 10, y: 300 * ids.length })] });
    await drawing;
    assert.deepEqual(savedIds(), ids, "a hard end right after the work leaves no Item of Claude that a Send would tell");
    assert.deepEqual(boardIds(), ids, "an Item that only baseline.json has would go out as a deletion that nobody made");
    clock.advance(5000);
    assert.deepEqual(savedIds(), ids);
    assert.equal(session.status().unsentChangeCount, 0);
  }
});

// Spec: FR-040, FR-076, IMPS-414, IMPS-661, IMPS-663
test("the save at once after an import writes the image file, then board.json, then baseline.json", async (t) => {
  const { session, paths } = setup(t, { flags: ["--save-ms", "60000"] });
  const page = join(session);
  const imagePath = path.join(paths.files, `${PNG_ID}.json`);
  const order = [];
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    rename(from, to);
    if ([imagePath, paths.board, paths.baseline].includes(to)) order.push(path.basename(to));
  });
  const placed = session.importImage({ mimeType: "image/png", dataUrl: PNG_URL, at: { x: 5, y: 6 } });
  session.finishJob(page.pageId, {
    jobId: page.last("jobAssigned").jobId, isOk: true, elements: [elementOf("img1", { type: "image", fileId: PNG_ID })],
    files: [{ id: PNG_ID, mimeType: "image/png", dataURL: PNG_URL }],
  });
  await placed;
  assert.deepEqual(order, [`${PNG_ID}.json`, "board.json", "baseline.json"], "board.json never names a picture that is not on the disk");
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.board, "utf8")).elements.map((element) => element.id), ["img1"]);
});

// Spec: IMPS-414, FR-040, IMPS-661, IMPS-662, SCN-559
test("SCN-559: A Send while board.json takes no write", (t) => {
  const { session, clock, paths } = setup(t);
  const page = join(session);
  const moves = [];
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    moves.push(path.basename(to));
    rename(from, to);
  });
  const savesNow = () => moves.splice(0).filter((name) => ["board.json", "baseline.json"].includes(name));
  session.receiveElements(page.pageId, [text("q", "one")], null);
  session.send(page.pageId);
  assert.deepEqual(savesNow(), ["board.json", "baseline.json"], "the Send saves both at once");
  session.receiveElements(page.pageId, [text("q2", "two")], null);
  const restore = failWrites(t, "board.json");
  session.send(page.pageId);
  clock.advance(6000);
  assert.deepEqual(savesNow(), []);
  restore();
  clock.advance(3000);
  assert.deepEqual(savesNow(), ["board.json", "baseline.json"]);
  const idsIn = (file, key) => JSON.parse(fs.readFileSync(file, "utf8"))[key].map((each) => each.id);
  assert.deepEqual([idsIn(paths.board, "elements"), idsIn(paths.baseline, "items")], [["q", "q2"], ["q", "q2"]]);
});

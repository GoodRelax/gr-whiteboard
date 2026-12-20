"use strict";

// BoardHub with fake pages and a fake clock (spec 3.5).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardHub } = require("../../skills/debug-board-server/scripts/lib/board-hub");

// @purity non-pure
function fakeClock() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimeout(fn) {
      const id = nextId;
      nextId += 1;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fireAll() {
      for (const [id, fn] of [...timers]) {
        timers.delete(id);
        fn();
      }
    },
  };
}

// @purity non-pure
function setup(initial = []) {
  const elements = new Map(initial.map((e) => [e.id, e]));
  const emitted = [];
  const clock = fakeClock();
  let changes = 0;
  const hub = createBoardHub({
    elements,
    events: { emit: (event) => emitted.push(event) },
    clock,
    jobTimeoutMs: 1000,
    gapPx: 40,
    lineHeightOf: () => 1.6,
    onBoardChanged: () => { changes += 1; },
  });
  return { hub, elements, emitted, clock, changes: () => changes };
}

// @purity non-pure
function fakePage() {
  const got = [];
  return { got, send: (type, data) => got.push({ type, data }), last: (type) => got.filter((m) => m.type === type).pop() };
}

// @purity pure
function text(id, version, extra = {}) {
  return { id, type: "text", version, versionNonce: 1, x: 10, y: 20, width: 100, height: 25, text: id, updated: 1, ...extra };
}

// @purity pure
function answer(id) {
  return text(id, 1, { customData: { grwbKind: "answer" } });
}

// Spec: IMPS-21, IMPS-22, IMPS-46
test("the first page is the Leader and gets the whole Board (IMPS-46)", () => {
  const { hub, emitted } = setup([text("a", 1)]);
  const p1 = fakePage();
  const p2 = fakePage();
  hub.addPage("page-0001", p1.send);
  hub.addPage("page-0002", p2.send);
  assert.equal(p1.last("hello").data.leader, true);
  assert.equal(p2.last("hello").data.leader, false);
  assert.deepEqual(p2.last("hello").data.elements.map((e) => e.id), ["a"]);
  assert.deepEqual(emitted.map((e) => [e.event, e.pageCount]), [["PageJoined", 1], ["PageJoined", 2]]);
});

// Spec: IMPS-19
test("changed elements go to the other pages only (FR-020)", () => {
  const { hub, changes } = setup([text("a", 2)]);
  const p1 = fakePage();
  const p2 = fakePage();
  hub.addPage("page-0001", p1.send);
  hub.addPage("page-0002", p2.send);
  assert.equal(hub.receiveElements("page-0001", [text("a", 1), text("b", 1)], null), 1);
  assert.equal(p1.last("elements"), undefined);
  assert.deepEqual(p2.last("elements").data.elements.map((e) => e.id), ["b"]);
  assert.equal(changes(), 1);
});

test("editingIds collects the text each page is typing (FR-013)", () => {
  const { hub } = setup();
  hub.addPage("page-0001", fakePage().send);
  hub.addPage("page-0002", fakePage().send);
  hub.receiveElements("page-0001", [], "t1");
  hub.receiveElements("page-0002", [], null);
  assert.deepEqual([...hub.editingIds()], ["t1"]);
  hub.removePage("page-0001");
  assert.deepEqual([...hub.editingIds()], []);
});

// Spec: IMPS-28, FR-030
test("an Answer waits for a page, then the Leader writes it below everything (IMPS-28, FR-030)", async () => {
  const { hub, emitted, elements } = setup([text("q", 1, { x: 300, y: 500 })]);
  const queued = hub.queueAnswer("hi", null);
  assert.equal(emitted.at(-1).event, "AnswerQueued");
  const leader = fakePage();
  const other = fakePage();
  hub.addPage("page-0001", leader.send);
  hub.addPage("page-0002", other.send);
  const job = leader.last("job").data;
  assert.deepEqual(job, { jobId: 1, kind: "answer", text: "hi", x: 300, y: 565, lineHeight: 1.6 });
  hub.finishJob("page-0001", { jobId: 1, ok: true, elements: [answer("ans1"), text("not-an-answer", 1)] });
  const result = await queued.done;
  assert.deepEqual(result, { jobId: 1, ids: ["ans1"], x: 300, y: 565 });
  assert.equal(elements.has("ans1"), true);
  assert.equal(elements.has("not-an-answer"), false);
  assert.deepEqual(other.last("elements").data.elements.map((e) => e.id), ["ans1"]);
  assert.equal(emitted.at(-1).event, "AnswerPosted");
});

// Spec: FR-402
test("the first Answer on an empty Board starts inside the view", () => {
  const { hub } = setup();
  const leader = fakePage();
  hub.addPage("page-0001", leader.send);
  hub.queueAnswer("hi", null);
  assert.deepEqual([leader.last("job").data.x, leader.last("job").data.y], [100, 100]);
});

// Spec: IMPS-33
test("jobs run one at a time, in order (FR-027)", () => {
  const { hub } = setup();
  const leader = fakePage();
  hub.addPage("page-0001", leader.send);
  hub.queueAnswer("one", { x: 0, y: 0 });
  hub.queueAnswer("two", { x: 0, y: 0 });
  assert.equal(leader.got.filter((m) => m.type === "job").length, 1);
  hub.finishJob("page-0001", { jobId: 1, ok: true, elements: [answer("x1")] });
  assert.equal(leader.last("job").data.text, "two");
});

// Spec: IMPS-49, IMPS-50
test("when the Leader leaves during a job, the next page becomes Leader and gets the job (IMPS-46)", () => {
  const { hub } = setup();
  const p1 = fakePage();
  const p2 = fakePage();
  hub.addPage("page-0001", p1.send);
  hub.addPage("page-0002", p2.send);
  hub.queueAnswer("hi", null);
  assert.equal(p1.last("job").data.jobId, 1);
  hub.removePage("page-0001");
  assert.equal(p2.last("role").data.leader, true);
  assert.equal(p2.last("job").data.jobId, 1);
});

// Spec: IMPS-45, FR-408
test("a job that is not finished in time fails with JobTimeout", async () => {
  const { hub, clock, emitted } = setup();
  hub.addPage("page-0001", fakePage().send);
  const queued = hub.queueAnswer("hi", null);
  clock.fireAll();
  await assert.rejects(queued.done, { code: "JobTimeout" });
  assert.equal(emitted.at(-1).event, "AnswerFailed");
});

test("a reply from the wrong page or for another job is refused", () => {
  const { hub } = setup();
  hub.addPage("page-0001", fakePage().send);
  hub.addPage("page-0002", fakePage().send);
  hub.queueAnswer("hi", null);
  assert.throws(() => hub.finishJob("page-0002", { jobId: 1, ok: true }), { code: "UnknownJob" });
  assert.throws(() => hub.finishJob("page-0001", { jobId: 7, ok: true }), { code: "UnknownJob" });
});

// Spec: IMPS-42, FR-123
test("a Screenshot needs an open page; its scale goes to the page (IMPS-38, FR-123)", async () => {
  const { hub } = setup();
  assert.throws(() => hub.requestShot(null), { code: "NoPage" });
  const leader = fakePage();
  hub.addPage("page-0001", leader.send);
  const region = { x: 0, y: 0, width: 10, height: 10 };
  const shot = hub.requestShot(region, 0.5);
  assert.deepEqual(leader.last("job").data, { jobId: 1, kind: "shot", region, scale: 0.5 });
  hub.finishJob("page-0001", { jobId: 1, ok: true, png: "iVBORw0KGgo" });
  assert.deepEqual(await shot.done, { png: "iVBORw0KGgo" });
});

// Spec: IMPS-5, IMPS-6, IMPS-324
test("a stop rejects the running and the waiting Jobs; bye ends the streams of the Pages (IMPS-324, FR-377, IMPS-6)", async () => {
  const { hub } = setup();
  const page = fakePage();
  const queued = hub.queueAnswer("hi", null);
  hub.rejectJobs("Stopping");
  await assert.rejects(queued.done, { code: "Stopping", status: 503 });
  let isEnded = false;
  hub.addPage("page-0001", page.send, true, () => { isEnded = true; });
  const running = hub.queueAnswer("one", null);
  const waiting = hub.queueAnswer("two", null);
  hub.rejectJobs("BoardStopped");
  await assert.rejects(running.done, { code: "BoardStopped", status: 409 });
  await assert.rejects(waiting.done, { code: "BoardStopped", status: 409 });
  assert.equal(hub.queueLength(), 0);
  hub.bye("idle");
  assert.deepEqual([page.last("bye").data, isEnded, hub.pageCount()], [{ reason: "idle" }, true, 0]);
});

test("a late close of a replaced stream leaves the new stream of the same Page (IMPS-25)", () => {
  const { hub, emitted } = setup();
  let endedCount = 0;
  const first = hub.addPage("page-0001", fakePage().send, true, () => { endedCount += 1; });
  const second = hub.addPage("page-0001", fakePage().send, true, () => { endedCount += 1; });
  assert.equal(endedCount, 1, "the new stream ends the old one");
  first.remove();
  assert.equal(hub.pageCount(), 1);
  second.remove();
  assert.equal(hub.pageCount(), 0);
  assert.equal(emitted.filter((e) => e.event === "PageLeft").length, 1);
});

// Spec: IMPS-232, IMPS-233
test("a Page cannot put an Item into a figure, and it cannot take it out (FR-626)", () => {
  const { hub, elements } = setup([text("held", 1, { customData: { grwbFigure: "fig-3" } })]);
  hub.addPage("page-0001", fakePage().send);
  hub.receiveElements("page-0001", [text("new", 1, { customData: { grwbFigure: "fig-9" } }), text("held", 2)], null);
  assert.equal(elements.get("new").customData.grwbFigure, undefined);
  assert.equal(elements.get("held").customData.grwbFigure, "fig-3");
});

// Spec: IMPS-18
test("one version of a text that two Pages report changes the Board once (FR-314, IMPS-18)", () => {
  const { hub, changes } = setup();
  hub.addPage("page-0001", fakePage().send);
  hub.addPage("page-0002", fakePage().send);
  assert.equal(hub.receiveElements("page-0001", [text("a", 1)], null), 1);
  assert.equal(hub.receiveElements("page-0002", [text("a", 1)], null), 0);
  assert.equal(changes(), 1);
});

// Spec: IMPS-59, FR-916, FR-039
test("the Signal goes to every page and to new pages; an Answer sets waiting (IMPS-59, FR-039)", () => {
  const { hub } = setup();
  const p1 = fakePage();
  hub.addPage("page-0001", p1.send);
  assert.equal(p1.last("hello").data.signal, "none");
  hub.setSignal("reading");
  hub.setSignal("reading");
  assert.deepEqual(p1.got.filter((m) => m.type === "signal").map((m) => m.data.state), ["reading"]);
  const p2 = fakePage();
  hub.addPage("page-0002", p2.send);
  assert.equal(p2.last("hello").data.signal, "reading");
  hub.queueAnswer("hi", null);
  hub.finishJob("page-0001", { jobId: 1, ok: true, elements: [answer("a1")] });
  assert.equal(hub.signal(), "waiting");
  assert.equal(p2.last("signal").data.state, "waiting");
  assert.throws(() => hub.setSignal("dancing"), { code: "InvalidSignal" });
});

// Spec: IMPS-51, IMPS-53
test("a page on screen is the Leader before a hidden page, and both hear of a change (IMPS-52)", () => {
  const { hub } = setup();
  const pc = fakePage();
  const pad = fakePage();
  hub.addPage("page-pc01", pc.send, true);
  hub.addPage("page-pad1", pad.send, true);
  assert.equal(pad.last("hello").data.leader, false);
  hub.setVisible("page-pc01", false);
  assert.deepEqual(pc.last("role").data, { leader: false });
  assert.deepEqual(pad.last("role").data, { leader: true });
  hub.setVisible("page-pc01", true);
  assert.deepEqual(pc.last("role").data, { leader: true });
  assert.deepEqual(pad.last("role").data, { leader: false });
});

// Spec: IMPS-48
test("a hidden page that joins does not take the Leader role; with no page on screen, the first page leads", () => {
  const { hub } = setup();
  const hidden = fakePage();
  const shown = fakePage();
  hub.addPage("page-hid1", hidden.send, false);
  assert.equal(hidden.last("hello").data.leader, true);
  hub.addPage("page-shw1", shown.send, true);
  assert.equal(shown.last("hello").data.leader, true);
  assert.deepEqual(hidden.last("role").data, { leader: false });
});

// Spec: IMPS-54, IMPS-55
test("a job that times out goes once to another page, then fails (IMPS-54)", async () => {
  const { hub, clock, emitted } = setup();
  const frozen = fakePage();
  const awake = fakePage();
  hub.addPage("page-frz1", frozen.send, true);
  hub.addPage("page-awk1", awake.send, true);
  const queued = hub.queueAnswer("hi", null);
  assert.ok(frozen.last("job"));
  assert.equal(awake.last("job"), undefined);
  clock.fireAll();
  assert.ok(emitted.some((e) => e.event === "JobRetried"));
  const job = awake.last("job");
  assert.equal(job.data.text, "hi");
  assert.throws(() => hub.finishJob("page-frz1", { jobId: job.data.jobId, ok: true, elements: [] }), { code: "UnknownJob" });
  clock.fireAll();
  await assert.rejects(queued.done, { code: "JobTimeout" });
});

// Spec: FR-029, IMPS-170
test("an Answer asked for at a covered place says where it went (FR-029, FR-120)", async () => {
  const { hub } = setup([text("msg", 1, { x: 0, y: 100, width: 200, height: 40 })]);
  const leader = fakePage();
  hub.addPage("page-0001", leader.send);
  const covered = hub.queueAnswer("hi", { x: 10, y: 110 });
  const job = leader.last("job").data;
  hub.finishJob("page-0001", { jobId: job.jobId, ok: true, elements: [answer("ans1")] });
  assert.deepEqual(await covered.done, { jobId: 1, ids: ["ans1"], x: 10, y: 180, requested: { x: 10, y: 110 }, moved: true });
  const free = hub.queueAnswer("hi", { x: 900.4, y: 0 });
  hub.finishJob("page-0001", { jobId: leader.last("job").data.jobId, ok: true, elements: [answer("ans2")] });
  const result = await free.done;
  assert.deepEqual([result.requested, result.moved], [{ x: 900, y: 0 }, false]);
});

// Spec: IMPS-79, FR-453
test("a new image file goes to every other page, and a refused file sends FileRejected", () => {
  const { hub, emitted } = setup();
  const [sender, other] = [fakePage(), fakePage()];
  hub.addPage("page-0001", sender.send);
  hub.addPage("page-0002", other.send);
  const good = { id: "good-file", mimeType: "image/png", dataURL: "data:image/png;base64,AA", created: 1 };
  const bad = { id: "svg-file0", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA" };
  hub.receiveFiles("page-0001", [good, bad]);
  assert.deepEqual(other.last("files").data.files, [good]);
  assert.equal(sender.last("files"), undefined);
  assert.deepEqual(emitted.filter((event) => event.event === "FileRejected").map((event) => event.id), ["svg-file0"]);
});

// Spec: IMPS-60
test("a Signal other than the four states is refused with 400 InvalidSignal", () => {
  const { hub } = setup();
  const page = fakePage();
  hub.addPage("page-0001", page.send);
  for (const state of ["", "busy", "Reading"]) {
    assert.throws(() => hub.setSignal(state), { code: "InvalidSignal", status: 400 }, state);
  }
  assert.equal(page.last("signal"), undefined);
});

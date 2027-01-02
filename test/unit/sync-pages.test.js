"use strict";

// Summary: Unit tests of SyncPages, with HandOutJobs wired as RunLoadedBoard wires it: Pages, the Leader, Jobs on the Leader, and
// Signals, with fake pages and a fake clock.

const test = require("node:test");
const assert = require("node:assert/strict");
const { wirePagesAndJobs } = require("./wired-pages-and-jobs");

// @purity non-pure
function fakeClock() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimeout(callback) {
      const id = nextId;
      nextId += 1;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fireAll() {
      for (const [id, callback] of [...timers]) {
        timers.delete(id);
        callback();
      }
    },
  };
}

// @purity non-pure
function setup(initial = []) {
  const elements = new Map(initial.map((element) => [element.id, element]));
  const emitted = [];
  const clock = fakeClock();
  let changes = 0;
  const { syncPages, handOutJobs } = wirePagesAndJobs({
    elements,
    events: { emit: (event) => emitted.push(event) },
    clock,
    jobTimeoutMs: 1000,
    gapPx: 40,
    lineHeightOf: () => 1.6,
    onBoardChanged: () => { changes += 1; },
  });
  return { syncPages, handOutJobs, elements, emitted, clock, changes: () => changes };
}

// @purity non-pure
function fakePage() {
  const got = [];
  return { got, send: (type, data) => got.push({ type, data }), last: (type) => got.filter((message) => message.type === type).pop() };
}

// @purity pure
function text(id, version, extra = {}) {
  return { id, type: "text", version, versionNonce: 1, x: 10, y: 20, width: 100, height: 25, text: id, updated: 1, ...extra };
}

// @purity pure
function answer(id) {
  return text(id, 1, { customData: { grwbKind: "answer" } });
}

// Why: A Board with one text "a" and two Pages that joined in turn.
// @purity non-pure
function boardWithTwoPages() {
  const { syncPages, emitted } = setup([text("a", 1)]);
  const firstPage = fakePage();
  const secondPage = fakePage();
  syncPages.addPage("page-0001", firstPage.send);
  syncPages.addPage("page-0002", secondPage.send);
  return { emitted, firstPage, secondPage };
}

// Spec: IMPS-22, IMPS-46
test("the first page is the Leader and the second is not", () => {
  const { firstPage, secondPage } = boardWithTwoPages();
  assert.equal(firstPage.last("streamOpened").data.isLeader, true);
  assert.equal(secondPage.last("streamOpened").data.isLeader, false);
});

// Spec: IMPS-21, FR-022
test("a page that joins gets the whole Board", () => {
  const { secondPage } = boardWithTwoPages();
  assert.deepEqual(secondPage.last("streamOpened").data.elements.map((element) => element.id), ["a"]);
});

// Spec: FR-022, TRM-377
test("each page that joins sends PageJoined with the number of open pages", () => {
  const { emitted } = boardWithTwoPages();
  assert.deepEqual(emitted.map((event) => [event.event, event.openPageCount]), [["PageJoined", 1], ["PageJoined", 2]]);
});

// Spec: IMPS-19, FR-020
test("changed elements go to the other pages only", () => {
  const { syncPages, changes } = setup([text("a", 2)]);
  const sender = fakePage();
  const other = fakePage();
  syncPages.addPage("page-0001", sender.send);
  syncPages.addPage("page-0002", other.send);
  assert.equal(syncPages.receiveElements("page-0001", [text("a", 1), text("b", 1)], null), 1);
  assert.equal(sender.last("elementsChanged"), undefined);
  assert.deepEqual(other.last("elementsChanged").data.elements.map((element) => element.id), ["b"]);
  assert.equal(changes(), 1);
});

// Spec: FR-013
test("editingIds collects the text each page is typing", () => {
  const { syncPages } = setup();
  syncPages.addPage("page-0001", fakePage().send);
  syncPages.addPage("page-0002", fakePage().send);
  syncPages.receiveElements("page-0001", [], "t1");
  syncPages.receiveElements("page-0002", [], null);
  assert.deepEqual([...syncPages.editingIds()], ["t1"]);
  syncPages.removePage("page-0001");
  assert.deepEqual([...syncPages.editingIds()], []);
});

// Why: A Board with a Message "q" whose Answer was queued before the Leader and another page joined.
// @purity non-pure
function boardWithAnswerQueuedBeforePages() {
  const { syncPages, handOutJobs, emitted, elements } = setup([text("q", 1, { x: 300, y: 500 })]);
  const queued = handOutJobs.queueAnswer("hi", null);
  const emittedAtQueue = emitted.at(-1);
  const leader = fakePage();
  const other = fakePage();
  syncPages.addPage("page-0001", leader.send);
  syncPages.addPage("page-0002", other.send);
  return { syncPages, handOutJobs, emitted, elements, queued, emittedAtQueue, leader, other };
}

// Spec: IMPS-28
test("given no page, a queued Answer sends AnswerQueued and waits", () => {
  const { emittedAtQueue } = boardWithAnswerQueuedBeforePages();
  assert.equal(emittedAtQueue.event, "AnswerQueued");
});

// Spec: IMPS-28, FR-030
test("when a Leader joins, the Leader gets the waiting Answer Job with the point below the newest Message", () => {
  const { leader } = boardWithAnswerQueuedBeforePages();
  const job = leader.last("jobAssigned").data;
  assert.deepEqual(job, { jobId: 1, jobKind: "answer", text: "hi", x: 300, y: 565, lineHeight: 1.6 });
});

// Spec: IMPS-28, IMPS-19
test("when the Leader finishes the Answer Job, the Board keeps only the Answer, sends it to the other pages, and sends AnswerPosted", async () => {
  const { handOutJobs, emitted, elements, queued, other } = boardWithAnswerQueuedBeforePages();
  handOutJobs.finishJob("page-0001", { jobId: 1, isOk: true, elements: [answer("ans1"), text("not-an-answer", 1)] });
  const result = await queued.done;
  assert.deepEqual(result, { jobId: 1, ids: ["ans1"], x: 300, y: 565 });
  assert.equal(elements.has("ans1"), true);
  assert.equal(elements.has("not-an-answer"), false);
  assert.deepEqual(other.last("elementsChanged").data.elements.map((element) => element.id), ["ans1"]);
  assert.equal(emitted.at(-1).event, "AnswerPosted");
});

// Spec: FR-402
test("the first Answer on an empty Board starts inside the view", () => {
  const { syncPages, handOutJobs } = setup();
  const leader = fakePage();
  syncPages.addPage("page-0001", leader.send);
  handOutJobs.queueAnswer("hi", null);
  assert.deepEqual([leader.last("jobAssigned").data.x, leader.last("jobAssigned").data.y], [100, 100]);
});

// Spec: IMPS-33, FR-027
test("jobs run one at a time, in order", () => {
  const { syncPages, handOutJobs } = setup();
  const leader = fakePage();
  syncPages.addPage("page-0001", leader.send);
  handOutJobs.queueAnswer("one", { x: 0, y: 0 });
  handOutJobs.queueAnswer("two", { x: 0, y: 0 });
  assert.equal(leader.got.filter((message) => message.type === "jobAssigned").length, 1);
  handOutJobs.finishJob("page-0001", { jobId: 1, isOk: true, elements: [answer("x1")] });
  assert.equal(leader.last("jobAssigned").data.text, "two");
});

// Spec: IMPS-46, IMPS-49, IMPS-50
test("when the Leader leaves during a job, the next page becomes Leader and gets the job", () => {
  const { syncPages, handOutJobs } = setup();
  const leavingLeader = fakePage();
  const nextPage = fakePage();
  syncPages.addPage("page-0001", leavingLeader.send);
  syncPages.addPage("page-0002", nextPage.send);
  handOutJobs.queueAnswer("hi", null);
  assert.equal(leavingLeader.last("jobAssigned").data.jobId, 1);
  syncPages.removePage("page-0001");
  assert.equal(nextPage.last("leaderChanged").data.isLeader, true);
  assert.equal(nextPage.last("jobAssigned").data.jobId, 1);
});

// Spec: IMPS-45, FR-408
test("a job that is not finished in time fails with JobTimeout", async () => {
  const { syncPages, handOutJobs, clock, emitted } = setup();
  syncPages.addPage("page-0001", fakePage().send);
  const queued = handOutJobs.queueAnswer("hi", null);
  clock.fireAll();
  await assert.rejects(queued.done, { code: "JobTimeout" });
  assert.equal(emitted.at(-1).event, "AnswerFailed");
});

// Spec: FR-415, TRM-441
test("a reply from the wrong page or for another job is refused with UnknownJob", () => {
  const { syncPages, handOutJobs } = setup();
  syncPages.addPage("page-0001", fakePage().send);
  syncPages.addPage("page-0002", fakePage().send);
  handOutJobs.queueAnswer("hi", null);
  assert.throws(() => handOutJobs.finishJob("page-0002", { jobId: 1, isOk: true }), { code: "UnknownJob" });
  assert.throws(() => handOutJobs.finishJob("page-0001", { jobId: 7, isOk: true }), { code: "UnknownJob" });
});

// Spec: IMPS-42
test("given no open page, requestScreenshot refuses with NoPage", () => {
  const { handOutJobs } = setup();
  assert.throws(() => handOutJobs.requestScreenshot(null), { code: "NoPage" });
});

// Spec: IMPS-38, FR-123
test("a Screenshot Job carries the area and the scale to the Leader, and the PNG comes back", async () => {
  const { syncPages, handOutJobs } = setup();
  const leader = fakePage();
  syncPages.addPage("page-0001", leader.send);
  const region = { x: 0, y: 0, width: 10, height: 10 };
  const shot = handOutJobs.requestScreenshot(region, 0.5);
  assert.deepEqual(leader.last("jobAssigned").data, { jobId: 1, jobKind: "screenshot", region, scale: 0.5 });
  handOutJobs.finishJob("page-0001", { jobId: 1, isOk: true, png: "iVBORw0KGgo" });
  assert.deepEqual(await shot.done, { png: "iVBORw0KGgo" });
});

// Spec: IMPS-5, FR-377
test("a stop rejects a waiting Job with ServerStopping", async () => {
  const { handOutJobs } = setup();
  const queued = handOutJobs.queueAnswer("hi", null);
  handOutJobs.rejectJobs("ServerStopping");
  await assert.rejects(queued.done, { code: "ServerStopping", status: 503 });
});

// Spec: IMPS-324, FR-1052
test("an unload rejects the running and the waiting Jobs with BoardNotLoaded and empties the queue", async () => {
  const { syncPages, handOutJobs } = setup();
  syncPages.addPage("page-0001", fakePage().send, true, () => {});
  const running = handOutJobs.queueAnswer("one", null);
  const waiting = handOutJobs.queueAnswer("two", null);
  handOutJobs.rejectJobs("BoardNotLoaded");
  await assert.rejects(running.done, { code: "BoardNotLoaded", status: 409 });
  await assert.rejects(waiting.done, { code: "BoardNotLoaded", status: 409 });
  assert.equal(handOutJobs.queueLength(), 0);
});

// Spec: IMPS-324, IMPS-6
test("closeStreams sends streamCloseAnnounced with the reason and ends the streams of the Pages", () => {
  const { syncPages } = setup();
  const page = fakePage();
  let isEnded = false;
  syncPages.addPage("page-0001", page.send, true, () => { isEnded = true; });
  syncPages.closeStreams("idle");
  assert.deepEqual([page.last("streamCloseAnnounced").data, isEnded, syncPages.openPageCount()], [{ reason: "idle" }, true, 0]);
});

// Spec: IMPS-25, TRM-378
test("a late close of a replaced stream leaves the new stream of the same Page", () => {
  const { syncPages, emitted } = setup();
  let endedCount = 0;
  const first = syncPages.addPage("page-0001", fakePage().send, true, () => { endedCount += 1; });
  const second = syncPages.addPage("page-0001", fakePage().send, true, () => { endedCount += 1; });
  assert.equal(endedCount, 1, "the new stream ends the old one");
  first.remove();
  assert.equal(syncPages.openPageCount(), 1);
  second.remove();
  assert.equal(syncPages.openPageCount(), 0);
  assert.equal(emitted.filter((event) => event.event === "PageLeft").length, 1);
});

// Why: A Board whose Item "held" is in fig-3, after a Page sent a new Item stamped fig-9 and "held" with no stamp.
// @purity non-pure
function elementsAfterPageStamps() {
  const { syncPages, elements } = setup([text("held", 1, { customData: { grwbFigure: "fig-3" } })]);
  syncPages.addPage("page-0001", fakePage().send);
  syncPages.receiveElements("page-0001", [text("new", 1, { customData: { grwbFigure: "fig-9" } }), text("held", 2)], null);
  return elements;
}

// Spec: IMPS-232, FR-626
test("a Page cannot put an Item into a figure", () => {
  assert.equal(elementsAfterPageStamps().get("new").customData.grwbFigure, undefined);
});

// Spec: IMPS-233
test("a Page cannot take an Item out of its figure", () => {
  assert.equal(elementsAfterPageStamps().get("held").customData.grwbFigure, "fig-3");
});

// Spec: IMPS-18, FR-314
test("one version of a text that two Pages report changes the Board once", () => {
  const { syncPages, changes } = setup();
  syncPages.addPage("page-0001", fakePage().send);
  syncPages.addPage("page-0002", fakePage().send);
  assert.equal(syncPages.receiveElements("page-0001", [text("a", 1)], null), 1);
  assert.equal(syncPages.receiveElements("page-0002", [text("a", 1)], null), 0);
  assert.equal(changes(), 1);
});

// Why: A Board with two pages that got the Signal "reading".
// @purity non-pure
function boardWithSignalSent() {
  const { syncPages, handOutJobs } = setup();
  const leader = fakePage();
  const other = fakePage();
  syncPages.addPage("page-0001", leader.send);
  syncPages.addPage("page-0002", other.send);
  syncPages.sendSignal("reading");
  return { syncPages, handOutJobs, leader, other };
}

// Spec: IMPS-59, FR-916
test("SyncPages sends the Signal of the session to every page", () => {
  const { leader, other } = boardWithSignalSent();
  assert.deepEqual([leader.last("signalChanged").data, other.last("signalChanged").data], [{ signal: "reading" }, { signal: "reading" }]);
});

// Spec: IMPS-59, ADR-54
test("an Answer sends no Signal, and SyncPages keeps no Signal of its own", () => {
  const { syncPages, handOutJobs, other } = boardWithSignalSent();
  handOutJobs.queueAnswer("hi", null);
  handOutJobs.finishJob("page-0001", { jobId: 1, isOk: true, elements: [answer("a1")] });
  assert.equal(other.got.filter((message) => message.type === "signalChanged").length, 1, "the Answer sends no Signal");
  assert.equal(syncPages.signal, undefined, "SyncPages keeps no Signal");
});

// Spec: FR-202, IMPS-643
test("a new title goes to every page", () => {
  const { syncPages } = setup();
  const list = [fakePage(), fakePage()];
  list.forEach((page, index) => syncPages.addPage(`page-000${index + 1}`, page.send));
  syncPages.sendTitle("Autumn plan");
  for (const page of list) assert.deepEqual(page.last("titleChanged").data, { title: "Autumn plan" });
});

// Spec: IMPS-51, IMPS-52, IMPS-53
test("a page on screen is the Leader before a hidden page, and both hear of a change", () => {
  const { syncPages } = setup();
  const pc = fakePage();
  const pad = fakePage();
  syncPages.addPage("page-pc01", pc.send, true);
  syncPages.addPage("page-pad1", pad.send, true);
  assert.equal(pad.last("streamOpened").data.isLeader, false);
  syncPages.setVisible("page-pc01", false);
  assert.deepEqual(pc.last("leaderChanged").data, { isLeader: false });
  assert.deepEqual(pad.last("leaderChanged").data, { isLeader: true });
  syncPages.setVisible("page-pc01", true);
  assert.deepEqual(pc.last("leaderChanged").data, { isLeader: true });
  assert.deepEqual(pad.last("leaderChanged").data, { isLeader: false });
});

// Spec: IMPS-48
test("given no page on screen, the first page leads, also when it is hidden", () => {
  const { syncPages } = setup();
  const hidden = fakePage();
  syncPages.addPage("page-hid1", hidden.send, false);
  assert.equal(hidden.last("streamOpened").data.isLeader, true);
});

// Spec: IMPS-48, IMPS-51, IMPS-53
test("given a hidden Leader, a page on screen that joins takes the Leader role", () => {
  const { syncPages } = setup();
  const hidden = fakePage();
  const shown = fakePage();
  syncPages.addPage("page-hid1", hidden.send, false);
  syncPages.addPage("page-shw1", shown.send, true);
  assert.equal(shown.last("streamOpened").data.isLeader, true);
  assert.deepEqual(hidden.last("leaderChanged").data, { isLeader: false });
});

// Why: A Board whose Answer Job went to a frozen page first, with a second page awake.
// @purity non-pure
function boardWithJobOnFrozenPage() {
  const { syncPages, handOutJobs, clock, emitted } = setup();
  const frozen = fakePage();
  const awake = fakePage();
  syncPages.addPage("page-frz1", frozen.send, true);
  syncPages.addPage("page-awk1", awake.send, true);
  const queued = handOutJobs.queueAnswer("hi", null);
  return { syncPages, handOutJobs, clock, emitted, frozen, awake, queued };
}

// Spec: IMPS-54, FR-915
test("a job that times out goes once to another page and sends JobRetried", () => {
  const { clock, emitted, frozen, awake } = boardWithJobOnFrozenPage();
  assert.ok(frozen.last("jobAssigned"));
  assert.equal(awake.last("jobAssigned"), undefined);
  clock.fireAll();
  assert.ok(emitted.some((event) => event.event === "JobRetried"));
  assert.equal(awake.last("jobAssigned").data.text, "hi");
});

// Spec: FR-415, IMPS-55
test("after a job went to another page, the first page can no longer finish it", () => {
  const { handOutJobs, clock, awake } = boardWithJobOnFrozenPage();
  clock.fireAll();
  const job = awake.last("jobAssigned");
  assert.throws(() => handOutJobs.finishJob("page-frz1", { jobId: job.data.jobId, isOk: true, elements: [] }), { code: "UnknownJob" });
});

// Spec: IMPS-55, FR-033
test("a job that times out on its second try fails with JobTimeout", async () => {
  const { clock, queued } = boardWithJobOnFrozenPage();
  clock.fireAll();
  clock.fireAll();
  await assert.rejects(queued.done, { code: "JobTimeout" });
});

// Spec: FR-029, FR-120, IMPS-170
test("an Answer asked for at a covered place says where it went", async () => {
  const { syncPages, handOutJobs } = setup([text("msg", 1, { x: 0, y: 100, width: 200, height: 40 })]);
  const leader = fakePage();
  syncPages.addPage("page-0001", leader.send);
  const covered = handOutJobs.queueAnswer("hi", { x: 10, y: 110 });
  const job = leader.last("jobAssigned").data;
  handOutJobs.finishJob("page-0001", { jobId: job.jobId, isOk: true, elements: [answer("ans1")] });
  assert.deepEqual(await covered.done, { jobId: 1, ids: ["ans1"], x: 10, y: 180, requestedPoint: { x: 10, y: 110 }, isShiftedToFreeSpace: true });
  const free = handOutJobs.queueAnswer("hi", { x: 900.4, y: 0 });
  handOutJobs.finishJob("page-0001", { jobId: leader.last("jobAssigned").data.jobId, isOk: true, elements: [answer("ans2")] });
  const result = await free.done;
  assert.deepEqual([result.requestedPoint, result.isShiftedToFreeSpace], [{ x: 900, y: 0 }, false]);
});

// Why: A Board whose first page posted a PNG file and an SVG file.
// @purity non-pure
function boardWithPostedFiles() {
  const { syncPages, emitted } = setup();
  const [sender, other] = [fakePage(), fakePage()];
  syncPages.addPage("page-0001", sender.send);
  syncPages.addPage("page-0002", other.send);
  const good = { id: "good-file", mimeType: "image/png", dataURL: "data:image/png;base64,AA", created: 1 };
  const bad = { id: "svg-file0", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA" };
  syncPages.receiveFiles("page-0001", [good, bad]);
  return { emitted, sender, other, good };
}

// Spec: IMPS-79
test("a new image file goes to every other page", () => {
  const { sender, other, good } = boardWithPostedFiles();
  assert.deepEqual(other.last("filesAdded").data.files, [good]);
  assert.equal(sender.last("filesAdded"), undefined);
});

// Spec: FR-453
test("a refused image file sends FileRefused", () => {
  const { emitted } = boardWithPostedFiles();
  assert.deepEqual(emitted.filter((event) => event.event === "FileRefused").map((event) => event.fileId), ["svg-file0"]);
});

// Why: A Board whose first Job timed out on the slow page and went to a page that then left, with a second Job waiting.
// @purity non-pure
function boardWhoseRetryPageLeft() {
  const { syncPages, handOutJobs, clock } = setup();
  const slow = fakePage();
  syncPages.addPage("page-slow", slow.send);
  syncPages.addPage("page-gone", fakePage().send);
  const first = handOutJobs.queueAnswer("one", null);
  handOutJobs.queueAnswer("two", null);
  clock.fireAll();
  syncPages.removePage("page-gone");
  return { slow, first };
}

// Spec: IMPS-55
test("a Job whose last untried page leaves fails with JobTimeout", async () => {
  const { first } = boardWhoseRetryPageLeft();
  await assert.rejects(first.done, { code: "JobTimeout" });
});

// Spec: IMPS-55, IMPS-33
test("after a Job fails because its last untried page left, the next Job goes on", async () => {
  const { slow, first } = boardWhoseRetryPageLeft();
  await assert.rejects(first.done, { code: "JobTimeout" });
  assert.equal(slow.last("jobAssigned").data.text, "two");
});

// Spec: FR-408, IMPS-5, FR-1052
test("an Answer that waits at an unload sends AnswerFailed, because write_answer may have replied already", () => {
  const { handOutJobs, emitted } = setup();
  handOutJobs.queueAnswer("hi", null);
  handOutJobs.rejectJobs("BoardNotLoaded");
  assert.deepEqual(emitted.filter((event) => event.event === "AnswerFailed").map((event) => [event.jobId, event.errorCode]), [[1, "BoardNotLoaded"]]);
});

// Spec: FR-020
test("every other Page gets a change when the stream of one Page has ended", () => {
  const { syncPages } = setup();
  syncPages.addPage("page-0001", fakePage().send);
  syncPages.addPage("page-brkn", (type) => { if (type !== "streamOpened") throw new Error("gone"); });
  const other = fakePage();
  syncPages.addPage("page-0003", other.send);
  syncPages.receiveElements("page-0001", [text("a", 1)], null);
  assert.equal(other.last("elementsChanged").data.elements.length, 1);
});

test("given a Signal broadcast, when a Page replaces another Page and throws, then the remaining current stream gets one Signal", () => {
  const { syncPages } = setup();
  const old = fakePage();
  const fresh = fakePage();
  const other = fakePage();
  let oldStream;
  syncPages.addPage("page-first", (type) => {
    if (type !== "signalChanged") return;
    syncPages.addPage("page-replace", fresh.send);
    oldStream.remove();
    throw new Error("gone");
  });
  oldStream = syncPages.addPage("page-replace", old.send);
  syncPages.addPage("page-other", other.send);
  syncPages.sendSignal("reading");
  assert.equal(old.last("signalChanged"), undefined);
  assert.equal(fresh.last("signalChanged"), undefined);
  assert.ok(fresh.last("streamOpened"));
  assert.deepEqual(other.got.filter(({ type }) => type === "signalChanged"), [
    { type: "signalChanged", data: { signal: "reading" } },
  ]);
});

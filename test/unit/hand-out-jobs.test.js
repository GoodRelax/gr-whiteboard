"use strict";

// Summary: HandOutJobs, with SyncPages wired as RunLoadedBoard wires it, runs draw, edit, mermaid, import, and export Jobs with fake
// pages and a fake clock; the JobStateMachine is driven cell by cell from state-machines.json.

const test = require("node:test");
const assert = require("node:assert/strict");
const { wirePagesAndJobs } = require("./wired-pages-and-jobs");
const { AppError } = require("../../skills/debug-board-server/scripts/lib/app-error");
const { summarizeBoard, diffBoards } = require("../../skills/debug-board-server/scripts/lib/board-diff");
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");

// @purity non-pure
function fakeClock() {
  const timers = new Map();
  let nextId = 1;
  return {
    timers,
    // @purity non-pure
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
}

// @purity non-pure
function fakePage() {
  const got = [];
  return { got, send: (type, data) => got.push({ type, data }), last: (type) => got.filter((message) => message.type === type).pop() };
}

// @purity non-pure
function setup(applyOperation, initial = []) {
  const elements = new Map(initial.map((each) => [each.id, each]));
  const emitted = [];
  const clock = fakeClock();
  const { syncPages, handOutJobs } = wirePagesAndJobs({
    elements, events: { emit: (event) => emitted.push(event) }, clock, jobTimeoutMs: 1000, gapPx: 12, indentPx: 170,
    onBoardChanged: () => {}, applyOperation,
  });
  return { syncPages, handOutJobs, elements, emitted, clock };
}

// Summary: setupWithLeader shall return SyncPages and HandOutJobs of a Board with one Page "pageAAAA1" that is the Leader.
// @purity non-pure
function setupWithLeader(applyOperation, initial = []) {
  const context = setup(applyOperation, initial);
  const leader = fakePage();
  context.syncPages.addPage("pageAAAA1", leader.send);
  return Object.assign(context, { leader });
}

// @purity pure
function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 50, height: 50, updated: 1, ...extra };
}

// @purity pure
function noChange() {
  return { changed: [], result: {} };
}

// Summary: advance fires every timer that is due when `elapsedMs` have passed since it was set.
// @purity non-pure
function advance(clock, elapsedMs) {
  for (const [id, timer] of [...clock.timers]) {
    if (timer.ms <= elapsedMs) {
      clock.timers.delete(id);
      timer.callback();
    }
  }
}

for (const kind of ["draw", "edit", "mermaid"]) {
  // Spec: SC-073, UC-13.OK, FR-455, IMPS-86, IMPS-87, IMPS-103, IMPS-122
  test(`SC-073: Draw with no Page (${kind})`, () => {
    const { handOutJobs } = setup(noChange);
    assert.throws(() => handOutJobs.queueOperation({ kind }, () => 1), (error) => error.code === "NoPage" && error.status === 503);
    assert.equal(handOutJobs.queueLength(), 0, "the queue stays empty");
  });
}

// Summary: drawSetup queues a draw Job at (200, 300) with a Leader and another Page.
// @purity non-pure
function drawSetup() {
  const added = elementOf("web", { customData: { grwbKind: "claudeItem" } });
  const context = setupWithLeader((job, reply) => ({ changed: reply.elements, result: { opId: job.opId, ids: ["web"], elementCount: 1 } }));
  const other = fakePage();
  context.syncPages.addPage("pageBBBB2", other.send);
  const { done } = context.handOutJobs.queueOperation({ kind: "draw", elements: [{ id: "web", type: "rectangle", x: 0, y: 0 }], at: { x: 200, y: 300 }, boardTargets: [] }, () => 7);
  return Object.assign(context, { added, other, done, job: context.leader.last("jobAssigned").data });
}

// Spec: FR-089, IMPS-92, IMPS-229
test("given a draw Job with at, when it is queued, then the Leader gets it with the Drawing Start Point and the figure of its opId", () => {
  const { job } = drawSetup();
  assert.deepEqual([job.jobKind, job.opId, job.figure, job.x, job.y, job.connectedItemIds], ["draw", 7, "fig-7", 200, 300, []]);
});

// Spec: FR-089, IMPS-92, IMPS-229
test("given a draw Job at the Leader, when the Leader replies ok, then the result is applied, the other Pages get the Elements, and OperationApplied is sent", async () => {
  const { handOutJobs, emitted, added, other, done, job, leader } = drawSetup();
  handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: true, elements: [added] });
  assert.deepEqual(await done, { jobId: job.jobId, opId: 7, ids: ["web"], elementCount: 1 });
  assert.deepEqual(other.last("elementsChanged").data.elements, [added]);
  assert.equal(leader.last("elementsChanged"), undefined, "the Leader already has its own drawing");
  assert.deepEqual(emitted.filter((event) => event.event === "OperationApplied"), [{ event: "OperationApplied", opId: 7, opKind: "draw", elementCount: 1 }]);
});

// Spec: FR-096, IMPS-106
test("given a mermaid Job with no at, when it is queued, then its JobTimer is twice jobTimeoutMs and the Leader gets the source at (100, 100)", () => {
  const { handOutJobs, clock, leader } = setupWithLeader(noChange);
  handOutJobs.queueOperation({ kind: "mermaid", source: "graph LR; A -->", at: null }, () => 1);
  assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [2000]);
  const job = leader.last("jobAssigned").data;
  assert.deepEqual([job.source, job.x, job.y], ["graph LR; A -->", 100, 100]);
});

// Spec: SCN-703, UC-13.OK, FR-089, IMPS-90
test("SCN-703: A Mermaid Job without at starts below the lowest current Item", () => {
  const figureMark = { grwbKind: "claudeItem", grwbFigure: "fig-1" };
  const leftBox = elementOf("left-box", { x: 100, y: 100, customData: figureMark });
  const rightBox = elementOf("right-box", { x: 300, y: 100, customData: figureMark });
  const movedBox = { ...rightBox, y: 400, version: 2 };
  const belowNote = elementOf("below-note", { type: "text", text: "Below", x: 100, y: 200, height: 25 });
  const rightNote = elementOf("right-note", { type: "text", text: "To the right", x: 600, y: 100, height: 100 });
  for (const [lowestItem, elements, expectedStartYPx] of [
    ["earlier Figure", [leftBox, rightBox], 190],
    ["moved box", [leftBox, movedBox], 490],
    ["free text below", [leftBox, rightBox, belowNote], 265],
    ["free text to the right", [leftBox, rightBox, rightNote], 240],
  ]) {
    const { handOutJobs, leader } = setupWithLeader(noChange, elements);
    handOutJobs.queueOperation({ kind: "mermaid", source: "graph LR; A-->B", at: null }, () => 2);
    assert.equal(leader.last("jobAssigned").data.y, expectedStartYPx, lowestItem);
  }
});

// Spec: FR-096, IMPS-114
test("given a mermaid Job at the Leader, when the Leader replies MermaidError, then the Job fails with 422, a failure text of 300 signs, and OperationFailed", async () => {
  const { handOutJobs, emitted, leader } = setupWithLeader(noChange);
  const { done } = handOutJobs.queueOperation({ kind: "mermaid", source: "graph LR; A -->", at: null }, () => 1);
  const job = leader.last("jobAssigned").data;
  handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: false, errorCode: "MermaidError", failureText: "Parse error ".repeat(50) });
  await assert.rejects(done, (error) => error.code === "MermaidError" && error.status === 422 && error.message.length === 300);
  assert.equal(emitted.find((event) => event.event === "OperationFailed").errorCode, "MermaidError");
});

// Spec: SC-079, UC-13.OK, FR-096
test("SC-079: The first Mermaid Job loads Mermaid", async () => {
  const { handOutJobs, clock, leader } = setupWithLeader((job) => ({ changed: [], result: { opId: job.opId } }));
  const mermaid = handOutJobs.queueOperation({ kind: "mermaid", source: "graph LR; A-->B", at: null }, () => 1);
  const mermaidJob = leader.last("jobAssigned").data;
  advance(clock, 1500);
  handOutJobs.finishJob("pageAAAA1", { jobId: mermaidJob.jobId, isOk: true, elements: [] });
  assert.equal((await mermaid.done).opId, 1);
});

// Spec: FR-096, IMPS-33
test("given a draw Job, when 1.5 x jobTimeoutMs pass with no reply, then it fails with JobTimeout", async () => {
  const { handOutJobs, clock } = setupWithLeader((job) => ({ changed: [], result: { opId: job.opId } }));
  const draw = handOutJobs.queueOperation({ kind: "draw", elements: [], at: null, boardTargets: [] }, () => 2);
  advance(clock, 1500);
  await assert.rejects(draw.done, (error) => error.code === "JobTimeout");
});

// Spec: FR-099, IMPS-156
test("given an edit Job, when it is queued, then the Leader gets its changes", () => {
  const { handOutJobs, leader } = setupWithLeader(noChange, [elementOf("web")]);
  handOutJobs.queueOperation({ kind: "edit", changes: [{ id: "web", deltaXPx: 5 }] }, () => 3);
  assert.deepEqual(leader.last("jobAssigned").data.changes, [{ id: "web", deltaXPx: 5 }]);
});

// Spec: FR-106, IMPS-156
test("given an edit Job whose result cannot be handled, when the Leader replies ok, then the Page gets 409, the Job fails with 500, and the queue is empty", async () => {
  const { handOutJobs, emitted, leader } = setupWithLeader(() => {
    throw new AppError("SnapshotFailed", 500, "disk full");
  }, [elementOf("web")]);
  const { done } = handOutJobs.queueOperation({ kind: "edit", changes: [{ id: "web", deltaXPx: 5 }] }, () => 3);
  const job = leader.last("jobAssigned").data;
  assert.throws(() => handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: true, elements: [] }),
    (error) => error.code === "SnapshotFailed" && error.status === 409);
  await assert.rejects(done, (error) => error.code === "SnapshotFailed" && error.status === 500);
  assert.equal(emitted.find((event) => event.event === "OperationFailed").opKind, "edit");
  assert.equal(handOutJobs.queueLength(), 0);
});

// Spec: FR-100, FR-103, IMPS-137, IMPS-146
test("given a Board with a Leader, when the Board Server changes Elements, then the newer ones merge and every Page gets them, the Leader too", () => {
  const { syncPages, elements, leader } = setupWithLeader(null, [elementOf("web")]);
  const deleted = elementOf("web", { version: 2, isDeleted: true });
  assert.deepEqual(syncPages.applyServerChanges([deleted, elementOf("web", { version: 1 })]), [deleted]);
  assert.equal(elements.get("web").isDeleted, true);
  assert.deepEqual(leader.last("elementsChanged").data.elements, [deleted]);
});

// Spec: FR-092, IMPS-101
test("given a Claude Item and an arrow of a Person, when the Items are listed, then only the Claude Item has isByClaude and only the arrow has its ends", () => {
  const web = elementOf("web", { customData: { grwbKind: "claudeItem" }, strokeColor: "#1971c2", backgroundColor: "transparent" });
  const arrow = elementOf("w2d", { type: "arrow", startBinding: { elementId: "web" }, endBinding: { elementId: "db" } });
  const items = toItems(new Map([["web", web], ["w2d", arrow]]));
  assert.deepEqual([items[0].isByClaude, items[0].isAnswer, items[0].strokeColor, items[0].backgroundColor], [true, false, "#1971c2", "transparent"]);
  assert.deepEqual([items[1].startId, items[1].endId, items[1].isByClaude], ["web", "db", false]);
  assert.equal("startId" in items[0], false, "only arrows and lines have startId");
});

// Spec: FR-108, IMPS-157
test("given a new text by Claude, when the Board is compared, then the text is no Message", () => {
  const label = elementOf("lbl", { type: "text", text: "Web", containerId: "web", customData: { grwbKind: "claudeItem" } });
  assert.deepEqual(diffBoards(new Map(), summarizeBoard([label]), new Map(), new Set()).messages, []);
});

// Spec: SC-075, UC-13.OK, FR-092, IMPS-157
test("SC-075: A Person moves a shape by Claude - the change is listed as moved with isByClaude true", () => {
  const web = elementOf("web", { customData: { grwbKind: "claudeItem" } });
  const before = summarizeBoard([web]);
  const after = summarizeBoard([{ ...web, x: 100, version: 2 }]);
  assert.deepEqual(diffBoards(before, after, new Map(), new Set()).changes.map((change) => [change.changeKind, change.id, change.changedAspects, change.isByClaude]),
    [["changed", "web", ["moved"], true]]);
});

// Spec: FR-279, FR-281, IMPS-403
test("given an import Job of an SVG with its original file, when it is queued, then its JobTimer is twice jobTimeoutMs and the Leader gets no original file", () => {
  const { handOutJobs, clock, leader } = setupWithLeader(noChange);
  const originalSvgFile = { path: "/secret/a.svg", sha256: "0".repeat(64), sizeBytes: 1 };
  handOutJobs.queueOperation({ kind: "import", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,AA", at: { x: 1, y: 2 }, originalSvgFile }, () => 4);
  assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [2000]);
  const job = leader.last("jobAssigned").data;
  assert.deepEqual(job, {
    jobId: job.jobId, jobKind: "import", figure: "fig-4", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,AA", at: { x: 1, y: 2 },
  });
});

// Spec: FR-279, IMPS-403
test("given an import Job at the Leader, when the Leader replies ImportUnsupported, then the Job fails with 422", async () => {
  const { handOutJobs, leader } = setupWithLeader(noChange);
  const placed = handOutJobs.queueOperation({ kind: "import", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,AA", at: { x: 1, y: 2 } }, () => 4);
  const job = leader.last("jobAssigned").data;
  handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: false, errorCode: "ImportUnsupported", failureText: "no size" });
  await assert.rejects(placed.done, (error) => error.code === "ImportUnsupported" && error.status === 422);
});

// Spec: FR-281, IMPS-403
test("given an export of the whole Board, when it is queued and the Leader replies, then its JobTimer is twice jobTimeoutMs, the Job has no region, and the reply is the SVG", async () => {
  const { handOutJobs, clock, leader } = setupWithLeader(noChange);
  const drawn = handOutJobs.requestExport({ format: "svg", region: null, elementIds: ["a"], scale: 1 });
  assert.deepEqual([...clock.timers.values()].map((timer) => timer.ms), [2000]);
  const exportJob = leader.last("jobAssigned").data;
  assert.deepEqual([exportJob.jobKind, exportJob.format, "region" in exportJob, exportJob.elementIds, exportJob.scale], ["export", "svg", false, ["a"], 1],
    "an export of the whole Board has no region (R3 Null Trap)");
  handOutJobs.finishJob("pageAAAA1", { jobId: exportJob.jobId, isOk: true, svg: "<svg/>" });
  assert.deepEqual(await drawn.done, { svg: "<svg/>" });
});

// Summary: JOB_MACHINE is the JobStateMachine of state-machines.json (R-286: the JSON is the master of 4.4.2).
const JOB_MACHINE = require("../../docs/data/state-machines.json").stateMachines.find((machine) => machine.name === "JobStateMachine");
// Why: The error code of the Job for each event that ends it in Failed (5.7).
const FAILED_CODES = Object.freeze({ JobFailed: "JobFailed", JobTimedOut: "JobTimeout", BoardUnloadStarted: "BoardNotLoaded", NoPageTimerExpired: "NoPage" });
// Why: Every cell of the JSON: each transition and each unhandled pair, with its guard; the initial transition has no trigger.
const JOB_CELLS = [
  ...JOB_MACHINE.transitions.filter((row) => row.trigger).map((row) => ({ source: row.source, trigger: row.trigger, guard: row.guard || null, expected: row.target })),
  ...JOB_MACHINE.unhandled.map((row) => ({ source: row.source, trigger: row.trigger, guard: row.guard || null, expected: row.handling })),
];

// Summary: watchOutcome shall hold "Succeeded", "Failed <code>", or "Waiting" for a Job whose promise `done` settles or not.
// @purity non-pure
function watchOutcome(done) {
  const seen = { outcome: "Waiting" };
  done.then(() => { seen.outcome = "Succeeded"; }, (error) => { seen.outcome = `Failed ${error.code}`; });
  return seen;
}

// Summary: driveJobCell shall put one Job in the source state of a cell, raise the trigger through SyncPages and HandOutJobs, and return what the Job
// did: a state name, `ignore` (no change), or `error` (HandOutJobs refuses the event, or no part of SyncPages and HandOutJobs can raise it in that state).
// @purity non-pure
async function driveJobCell({ source, trigger, guard }) {
  const { syncPages, handOutJobs, clock } = setup(noChange);
  const leader = fakePage();
  const assigned = (jobId) => leader.got.filter((message) => message.type === "jobAssigned" && message.data.jobId === jobId).length;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const isAnswer = guard !== "no Answer Job";
  // Why: The NoPageTimer starts only when the last Page leaves with Jobs, so those cells start with a Page that then leaves.
  const startsWithPage = source === "Running" || trigger === "NoPageTimerExpired" || (trigger === "LeaderLeft" && source === "Queued");
  const page = startsWithPage ? syncPages.addPage("pageAAAA1", leader.send) : null;
  if (trigger === "LeaderLeft" && source === "Queued") handOutJobs.queueAnswer("first", null);
  if (trigger === "LeaderFreed" && guard === "not first in queue") handOutJobs.queueAnswer("first", null);
  const { jobId, done } = isAnswer ? handOutJobs.queueAnswer("hi", null) : handOutJobs.queueOperation({ kind: "draw", elements: [], at: null }, () => 1);
  const seen = watchOutcome(done);
  if (trigger === "NoPageTimerExpired" && source === "Queued") page.remove();
  const queuedBefore = handOutJobs.queueLength();
  const refuses = (reply) => {
    try {
      handOutJobs.finishJob("pageAAAA1", reply);
      return false;
    } catch (error) {
      return error.code === "UnknownJob";
    }
  };
  switch (trigger) {
    case "LeaderFreed": {
      const before = assigned(jobId);
      syncPages.addPage("pageBBBB2", leader.send);
      if (source === "Queued" && guard === "first in queue") return assigned(jobId) === 1 ? "Running" : "lost";
      return assigned(jobId) === before && handOutJobs.queueLength() === queuedBefore ? "ignore" : "changed";
    }
    case "JobSucceeded":
    case "JobFailed": {
      const reply = trigger === "JobSucceeded" ? { jobId, isOk: true, elements: [] } : { jobId, isOk: false, failureText: "no" };
      if (refuses(reply)) return "error";
      await settle();
      return seen.outcome;
    }
    case "JobTimedOut":
      // Why: Only a running Job has a JobTimer, so no part of SyncPages and HandOutJobs can raise JobTimedOut for a queued Job.
      if (source === "Queued") return clock.timers.size === 0 ? "error" : "timerArmed";
      advance(clock, 1000);
      await settle();
      return seen.outcome;
    case "LeaderLeft":
      page.remove();
      await settle();
      if (source === "Queued") return handOutJobs.queueLength() === 2 && seen.outcome === "Waiting" ? "ignore" : "changed";
      return handOutJobs.queueLength() === 1 && seen.outcome === "Waiting" ? "Queued" : "lost";
    case "BoardUnloadStarted":
      handOutJobs.rejectJobs("BoardNotLoaded");
      await settle();
      return seen.outcome;
    case "NoPageTimerExpired":
      // Why: A Page that comes back clears the NoPageTimer, so no part of SyncPages and HandOutJobs can raise the event for a running Job.
      if (source === "Running") return [...clock.timers.values()].every((timer) => timer.ms === 1000) && clock.timers.size === 1 ? "ignore" : "timerArmed";
      advance(clock, 1000);
      await settle();
      return seen.outcome === "Waiting" ? (handOutJobs.queueLength() === 1 ? "Queued" : "lost") : seen.outcome;
    default:
      return `no driver for ${trigger}`;
  }
}

for (const cell of JOB_CELLS) {
  const wanted = cell.expected === "Failed" ? `Failed ${FAILED_CODES[cell.trigger]}` : cell.expected;
  // Spec: IMPS-33, IMPS-45, IMPS-49, IMPS-50, IMPS-84, FR-1051
  test(`given a Job in ${cell.source}${cell.guard ? ` [${cell.guard}]` : ""}, when ${cell.trigger} comes, then the JobStateMachine gives ${wanted}`, async () => {
    assert.equal(await driveJobCell(cell), wanted);
  });
}

// Summary: queueMermaidJob shall queue a mermaid Job with `extra`, end it with a failure, and return what the Leader got.
// @purity non-pure
function queueMermaidJob(context, extra) {
  context.handOutJobs.queueOperation({ kind: "mermaid", source: "graph LR; A", at: null, ...extra }, () => 1);
  const job = context.leader.last("jobAssigned").data;
  context.handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: false, failureText: "x" });
  return job;
}

// Spec: FR-264
test("given a mermaid Job with or without drawStyle, when the Leader gets it, then drawStyle is there only when it was given", () => {
  const context = setupWithLeader(noChange);
  assert.equal(queueMermaidJob(context, { drawStyle: "clean" }).drawStyle, "clean");
  assert.equal("drawStyle" in queueMermaidJob(context, {}), false);
});

// Spec: FR-1141
test("given a mermaid Job with or without font, when the Leader gets it, then font is there only when it was given", () => {
  const context = setupWithLeader(noChange);
  assert.equal(queueMermaidJob(context, { font: "normal" }).font, "normal");
  assert.equal("font" in queueMermaidJob(context, {}), false);
});

// Summary: drawAt shall queue a draw Job at `at`, let the Leader reply with `reply`, and return the Job and the result.
// @purity non-pure
async function drawAt(context, at, reply) {
  const { done } = context.handOutJobs.queueOperation({ kind: "draw", elements: [], at, boardTargets: [] }, () => 3);
  const job = context.leader.last("jobAssigned").data;
  context.handOutJobs.finishJob("pageAAAA1", { jobId: job.jobId, isOk: true, elements: [], ...reply });
  return { job, result: await done };
}

// Spec: SCN-593, UC-13.OK, FR-1135, FR-1136, IMPS-695
test("SCN-593: A drawing which would cover a text of a Person", async () => {
  const context = setupWithLeader((job) => ({ changed: [], result: { opId: job.opId, ids: [] } }));
  const moved = await drawAt(context, { x: 200, y: 300 }, { isShiftedToFreeSpace: true, drawingStartPoint: { x: 200, y: 420 } });
  assert.deepEqual(moved.job.requestedPoint, { x: 200, y: 300 });
  assert.deepEqual([moved.result.isShiftedToFreeSpace, moved.result.requestedPoint], [true, { x: 200, y: 300 }]);
});

// Spec: FR-1135, FR-1136, IMPS-695
test("given a draw Job with at that the Leader did not move, when it ends, then the reply has no isShiftedToFreeSpace", async () => {
  const context = setupWithLeader((job) => ({ changed: [], result: { opId: job.opId, ids: [] } }));
  const stayed = await drawAt(context, { x: 200, y: 300 }, {});
  assert.equal("isShiftedToFreeSpace" in stayed.result, false);
});

// Spec: FR-1135, IMPS-695
test("given a draw Job without at, when the Leader gets it, then it has no requestedPoint", async () => {
  const context = setupWithLeader((job) => ({ changed: [], result: { opId: job.opId, ids: [] } }));
  const free = await drawAt(context, null, {});
  assert.equal("requestedPoint" in free.job, false);
});

// Spec: IMPS-84
test("given a drawing whose only Page left, when the job time passes, then it fails with NoPage once and no later Page gets it", async () => {
  const { syncPages, handOutJobs, clock, emitted } = setupWithLeader(noChange);
  const { done } = handOutJobs.queueOperation({ kind: "draw", elements: [], at: null, boardTargets: [] }, () => 1);
  syncPages.removePage("pageAAAA1");
  advance(clock, 1000);
  await assert.rejects(done, { code: "NoPage" });
  assert.equal(emitted.filter((event) => event.event === "OperationFailed").length, 1);
  const later = fakePage();
  syncPages.addPage("pageBBBB2", later.send);
  assert.equal(later.last("jobAssigned"), undefined);
});

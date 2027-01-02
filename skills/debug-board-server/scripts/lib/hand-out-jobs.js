"use strict";

// Summary: HandOutJobs (Use Case) keeps the queue of the Jobs of one Loaded Board and gives each Job to the Leader Page (JobStateMachine).
// Spec: IMPS-33, IMPS-45, IMPS-54, IMPS-55, IMPS-84, FR-033, FR-415, ADR-009
// Why: Only the Leader writes Answers and lays out Operations, because only a browser can measure text. SyncPages (sync-pages.js)
// holds the Pages and names the Leader; it tells this queue of each joined and each left Page.

const { AppError } = require("./app-error");
const { isAnswer, isElement, figureStampsDropped, toItems } = require("./board-store");
const { placeAnswer, clearOfItems, estimateSize, frameworkBoxesOf } = require("./answer-placement");
const { chooseOrigin } = require("./operation-plans");
const { createTimer } = require("./timer-state-machine");

// Why: The font size that the Page uses for Answers (`ANSWER_FONT_SIZE` of page/lib/excalidraw-look.mjs).
const ANSWER_FONT_SIZE_PX = 20;
// Spec: IMPS-85, IMPS-103, IMPS-121, FR-278
// Why: Jobs that change the Board for the Agent (Operations).
const OPERATION_KINDS = Object.freeze(["draw", "edit", "mermaid", "import"]);
// Spec: IMPS-229, IMPS-230
// Why: These Operations make a figure; an edit makes none.
const FIGURE_KINDS = Object.freeze(["draw", "mermaid", "import"]);
// Spec: IMPS-114, IMPS-119, IMPS-403
// Why: The codes by which a page may say why a Job failed, per kind of Job.
const PAGE_CODES = Object.freeze({
  mermaid: Object.freeze(["MermaidError", "MermaidUnsupported"]),
  import: Object.freeze(["ImportUnsupported"]),
});
const PAGE_MESSAGE_CHARS = 300;
// Spec: FR-096, FR-1001
// Why: The first mermaid Job on a page loads the converter (at most about 1.7 MB), and a picture job draws at full size, so they get twice the time.
const SLOW_KINDS = Object.freeze(["mermaid", "import", "export"]);
const SLOW_TIME_FACTOR = 2;
// Spec: FR-921
// Why: The texts of a table keep the line height that its row sizes were made with.
const TABLE_LINE_HEIGHT = 1.25;
// Spec: IMPS-54
const JOB_TRIES = 2;

// Spec: FR-402
// Why: On an empty Board, (0, 0) is under the menu of a new Page, so an Answer starts a little inside.
const EMPTY_BOARD_POINT = Object.freeze({ x: 100, y: 100 });

// @purity pure
function isAnswerElement(element) {
  return isElement(element) && element.type === "text" && isAnswer(element);
}

// Spec: FR-014, IMPS-101
// Why: Answers and Claude Items are Claude's own; they are not Messages to answer.
// @purity pure
function ownIdsOf(items) {
  return new Set(items.filter((item) => item.isByClaude).map((item) => item.id));
}

// Summary: shiftOf shall return { isShiftedToFreeSpace: true, requestedPoint } when the Leader Page moved a drawing with `at` to free space, else {}.
// Spec: FR-1135, FR-1136, IMPS-695
// @purity pure
function shiftOf(job, reply) {
  if (!job.at || !job.drawingStartPoint || reply.isShiftedToFreeSpace !== true) return {};
  return { isShiftedToFreeSpace: true, requestedPoint: { x: job.drawingStartPoint.x, y: job.drawingStartPoint.y } };
}

// Summary: createHandOutJobs shall return the Job queue of one Loaded Board.
// Why: `elements` is the Board (Map id -> Element); `syncPages` is SyncPages of the same Board; `clock` gives setTimeout and clearTimeout.
// Why: `onAnswerWritten(elements)` tells the session that an Answer came in. `onOperationApplied()` comes after a Job result and its
// files are on the Board, so the session can save them at once.
// Why: `applyOperation(job, reply)` checks the result of an Operation Job, writes the Snapshot, and merges it into the Board;
// it returns `{changed, result, files?, serverChanged?}` or throws AppError. `serverChanged` are the Elements that the Leader does not have yet.
// Why: `overlapsOf(ids)` gives the Items that new Items cover.
// Spec: IMPS-21, IMPS-33, IMPS-45, IMPS-238
// @purity non-pure
function createHandOutJobs({
  elements, syncPages, events, clock, jobTimeoutMs, gapPx, indentPx = 0, onAnswerWritten = () => {}, applyOperation = null,
  onOperationApplied = () => {}, lineHeightOf = () => undefined, overlapsOf = () => [],
}) {
  const jobs = [];
  let current = null;
  let nextJobId = 1;
  // Spec: IMPS-84, FR-415
  // Why: The NoPageTimer is a TimerStateMachine of its own (4.4.12); it only ends the waiting Jobs when no Page came back.
  const noPageTimer = createTimer({ clock, durationMs: jobTimeoutMs, onExpired: () => failJobsWithNoPage() });

  // Spec: FR-029, FR-254, FR-1116, IMPS-681, FR-030, FR-402
  // @purity semi-pure-mutable
  function answerPoint(job) {
    const items = toItems(elements);
    const size = estimateSize(job.text, ANSWER_FONT_SIZE_PX, lineHeightOf());
    if (job.at) return clearOfItems(job.at, items, gapPx, size);
    if (items.length === 0) return EMPTY_BOARD_POINT;
    return placeAnswer(items, ownIdsOf(items), gapPx, indentPx, size, { answeredId: job.answeredId, frameworkBoxes: frameworkBoxesOf(elements.values()) });
  }

  // Summary: jobPayload shall return the data of `jobAssigned` for the Leader.
  // Spec: FR-264, FR-426, FR-921, IMPS-229, FR-281, IMPS-606
  // Why: The fields are picked one by one, so the original file of an import never reaches a Page.
  // @purity non-pure
  function jobPayload(job) {
    const payload = { jobId: job.id, jobKind: job.kind };
    if (job.kind === "answer") {
      const point = answerPoint(job);
      job.point = { x: Math.round(point.x), y: Math.round(point.y) };
      return Object.assign(payload, { text: job.text, x: job.point.x, y: job.point.y, lineHeight: lineHeightOf() });
    }
    // Spec: IMPS-38
    // Why: A Job for the whole Board has no `region` (R3 Null Trap).
    const area = job.region ? { region: job.region } : {};
    if (job.kind === "screenshot") return Object.assign(payload, { ...area, scale: job.scale });
    if (job.kind === "export") {
      return Object.assign(payload, { format: job.format, ...area, elementIds: job.elementIds, scale: job.scale });
    }
    if (job.kind === "edit") return Object.assign(payload, { opId: job.opId, changes: job.changes });
    const items = toItems(elements);
    job.drawingStartPoint = chooseOrigin(items, job.at, ownIdsOf(items), indentPx);
    if (job.kind === "import") {
      return Object.assign(payload, { figure: job.figure, mimeType: job.mimeType, dataUrl: job.dataUrl, at: { x: job.drawingStartPoint.x, y: job.drawingStartPoint.y } });
    }
    const body = job.kind === "draw"
      ? {
        elements: job.elements, connectedItemIds: job.boardTargets, reusedElementVersions: job.reused || {},
        lineHeight: job.isTable ? TABLE_LINE_HEIGHT : lineHeightOf(),
      }
      : { source: job.source, ...(job.drawStyle ? { drawStyle: job.drawStyle } : {}), ...(job.font ? { font: job.font } : {}) };
    // Spec: FR-1135, IMPS-695
    const asked = job.at ? { requestedPoint: { x: job.drawingStartPoint.x, y: job.drawingStartPoint.y } } : {};
    return Object.assign(payload, { opId: job.opId, figure: job.figure, ...body, x: job.drawingStartPoint.x, y: job.drawingStartPoint.y, ...asked });
  }

  // Summary: handOutNextJob shall give the first waiting Job to the Leader when no Job runs, or end it when every Page had its try.
  // Spec: IMPS-33, IMPS-55
  // @purity non-pure
  function handOutNextJob() {
    if (current !== null || jobs.length === 0) return;
    const pageId = syncPages.leaderPageId(jobs[0].tried);
    if (pageId === null) {
      // Why: Every Page that is here had its try, so the Job ends; else it would hold the queue for good (IMPS-55).
      if (syncPages.openPageCount() > 0) {
        current = jobs.shift();
        endJob(new AppError("JobTimeout", 504, `the page did not finish job ${current.id}`));
      }
      return;
    }
    current = jobs.shift();
    current.pageId = pageId;
    current.tried.add(pageId);
    const payload = jobPayload(current);
    current.timer.start();
    syncPages.sendToPage(pageId, "jobAssigned", payload);
  }

  // Summary: timeOut shall give a Job that a Page did not finish in time once to another Page, else fail the Job.
  // Spec: IMPS-45, IMPS-54, IMPS-55
  // @purity non-pure
  function timeOut(jobId) {
    const job = current;
    if (job === null || job.id !== jobId) return;
    if (job.tried.size < JOB_TRIES && syncPages.leaderPageId(job.tried) !== null) {
      events.emit({ event: "JobRetried", jobId, jobKind: job.kind });
      current = null;
      jobs.unshift(job);
      handOutNextJob();
      return;
    }
    endJob(new AppError("JobTimeout", 504, `the page did not finish job ${jobId}`));
  }

  // Spec: FR-408, FR-518
  // @purity non-pure
  function endJob(error, result) {
    const job = current;
    if (job === null) return;
    job.timer.clear();
    current = null;
    if (error) {
      if (job.kind === "answer") events.emit({ event: "AnswerFailed", jobId: job.id, errorCode: error.code, problemText: error.message });
      if (OPERATION_KINDS.includes(job.kind)) {
        events.emit({ event: "OperationFailed", opKind: job.kind, jobId: job.id, errorCode: error.code, problemText: error.message });
      }
      job.reject(error);
    } else {
      job.resolve(result);
    }
    handOutNextJob();
  }

  // @purity non-pure
  function addJob(job) {
    job.id = nextJobId;
    nextJobId += 1;
    job.tried = new Set();
    // Spec: FR-033, FR-415
    // Why: The JobTimer of the Job is a TimerStateMachine of its own (4.4.12); it runs while a Page holds the Job.
    const timeoutMs = SLOW_KINDS.includes(job.kind) ? SLOW_TIME_FACTOR * jobTimeoutMs : jobTimeoutMs;
    job.timer = createTimer({ clock, durationMs: timeoutMs, onExpired: () => timeOut(job.id) });
    const done = new Promise((resolve, reject) => {
      // @purity non-pure
      job.resolve = resolve;
      job.reject = reject;
    });
    // Why: A caller may stop waiting (an Answer replies 202 after a while); a later failure must not crash the Server.
    done.catch(() => {});
    jobs.push(job);
    handOutNextJob();
    return { jobId: job.id, done };
  }

  // Summary: notePageJoined shall stop the NoPageTimer, because a Page is here again.
  // Spec: IMPS-84, FR-415
  // @purity non-pure
  function notePageJoined() {
    noPageTimer.clear();
  }

  // Summary: notePageLeft shall give the Job of a Page that left to the next Page, and start the NoPageTimer when no Page is left.
  // Spec: IMPS-49, IMPS-50, IMPS-84
  // @purity non-pure
  function notePageLeft(pageId) {
    if (current !== null && current.pageId === pageId) {
      // Why: The Page left in the middle of a Job, so the Job goes to the next Page.
      current.timer.clear();
      current.tried.delete(pageId);
      jobs.unshift(current);
      current = null;
    }
    if (syncPages.openPageCount() === 0 && jobs.length > 0) noPageTimer.start();
  }

  // Summary: failJobsWithNoPage shall end every waiting Job but the Answers when no Page came back in time.
  // Spec: IMPS-84, FR-1051, IMPS-599
  // Why: An old drawing must not appear hours later; a Page that only reloads comes back within the time and gets the Job.
  // @purity non-pure
  function failJobsWithNoPage() {
    const ending = jobs.filter((job) => job.kind !== "answer");
    const waiting = jobs.filter((job) => job.kind === "answer");
    jobs.splice(0, jobs.length, ...waiting);
    const error = new AppError("NoPage", 503, "the page went away and did not come back; open the Board URL in a browser");
    for (const job of ending) {
      if (OPERATION_KINDS.includes(job.kind)) {
        events.emit({ event: "OperationFailed", opKind: job.kind, jobId: job.id, errorCode: error.code, problemText: error.message });
      }
      job.reject(error);
    }
  }

  // Spec: IMPS-28
  // @purity non-pure
  function queueAnswer(text, at, answeredId = null) {
    const queued = addJob({ kind: "answer", text, at, answeredId });
    if (current === null || current.id !== queued.jobId) {
      events.emit({ event: "AnswerQueued", jobId: queued.jobId, openPageCount: syncPages.openPageCount() });
    }
    return queued;
  }

  // Summary: requestScreenshot shall ask the Leader for a PNG of `region`, or of the whole Board for null.
  // Spec: IMPS-38, FR-123
  // @purity non-pure
  function requestScreenshot(region, scale = 1) {
    syncPages.throwIfNoPage();
    return addJob({ kind: "screenshot", region: region || null, scale });
  }

  // Summary: requestExport shall ask the Leader for a picture of the Items `elementIds`.
  // Spec: FR-275, FR-830, IMPS-388
  // @purity non-pure
  function requestExport({ format, region, elementIds, scale }) {
    syncPages.throwIfNoPage();
    return addJob({ kind: "export", format, region: region || null, elementIds, scale });
  }

  // Summary: queueOperation shall add a Job that changes the Board; the caller checked `job`.
  // Spec: IMPS-84, IMPS-102, IMPS-120, IMPS-87, IMPS-229, FR-278
  // Why: `reserveOpId()` gives the opId only when the Job is taken, so a refused request uses none.
  // @purity non-pure
  function queueOperation(job, reserveOpId) {
    if (!OPERATION_KINDS.includes(job.kind)) throw new AppError("Internal", 500, `unknown operation ${job.kind}`);
    syncPages.throwIfNoPage();
    const opId = reserveOpId();
    return addJob({ ...job, opId, ...(FIGURE_KINDS.includes(job.kind) ? { figure: `fig-${opId}` } : {}) });
  }

  // Summary: finishOperation shall apply the result of an Operation Job; if the check or the Snapshot fails, the Agent gets the
  // error, and the Page gets 409 and takes its Elements off.
  // Spec: FR-099, FR-102, FR-106
  // @purity non-pure
  function finishOperation(pageId, reply) {
    const job = current;
    let applied;
    try {
      applied = applyOperation(job, reply);
    } catch (error) {
      const failure = error instanceof AppError ? error : new AppError("Internal", 500, String(error && error.message));
      endJob(failure);
      throw new AppError(failure.code, 409, failure.message);
    }
    syncPages.shareOperationChanges(pageId, applied.changed, applied.serverChanged || []);
    if (Array.isArray(applied.files) && applied.files.length > 0) syncPages.receiveFiles(pageId, applied.files);
    if (applied.changed.length > 0) onOperationApplied();
    if (applied.result.opId !== undefined) {
      events.emit({ event: "OperationApplied", opId: applied.result.opId, opKind: job.kind, elementCount: applied.changed.length });
    }
    endJob(null, { jobId: job.id, ...applied.result, ...shiftOf(job, reply) });
  }

  // Summary: finishAnswer shall put the Answer of the Leader on the Board and end its Job with the place of the Answer.
  // Spec: FR-120, FR-309, FR-396, FR-440
  // @purity non-pure
  function finishAnswer(pageId, reply) {
    const answers = (Array.isArray(reply.elements) ? reply.elements : []).filter(isAnswerElement);
    const written = figureStampsDropped(answers.map((element) => (element.link ? { ...element, link: null } : element)), elements);
    syncPages.mergeChanges(written, pageId);
    onAnswerWritten(written);
    const result = { jobId: current.id, ids: written.map((element) => element.id), x: current.point.x, y: current.point.y };
    // Spec: FR-120
    if (current.at) {
      const requestedPoint = { x: Math.round(current.at.x), y: Math.round(current.at.y) };
      Object.assign(result, { requestedPoint, isShiftedToFreeSpace: requestedPoint.x !== result.x || requestedPoint.y !== result.y });
    }
    // Spec: FR-309, FR-396
    const overlaps = overlapsOf(result.ids);
    if (overlaps.length > 0) result.overlappedIds = overlaps;
    events.emit({ event: "AnswerPosted", ...result });
    endJob(null, result);
  }

  // Summary: finishJob shall end the running Job with the reply of the Leader Page.
  // Why: `reply` is { jobId, isOk, elements, files, png, svg, failureText, errorCode }.
  // @purity non-pure
  function finishJob(pageId, reply) {
    if (current === null || !reply || reply.jobId !== current.id || pageId !== current.pageId) {
      throw new AppError("UnknownJob", 409, "this job is not running on this page");
    }
    if (!reply.isOk) {
      const message = String(reply.failureText || "the page could not do the job");
      if ((PAGE_CODES[current.kind] || []).includes(reply.errorCode)) {
        endJob(new AppError(reply.errorCode, 422, message.slice(0, PAGE_MESSAGE_CHARS)));
      } else {
        endJob(new AppError("JobFailed", 502, message));
      }
      return;
    }
    if (current.kind === "screenshot") {
      endJob(null, { png: String(reply.png || "") });
      return;
    }
    if (current.kind === "export") {
      endJob(null, current.format === "svg" ? { svg: String(reply.svg || "") } : { png: String(reply.png || "") });
      return;
    }
    if (OPERATION_KINDS.includes(current.kind)) {
      finishOperation(pageId, reply);
      return;
    }
    finishAnswer(pageId, reply);
  }

  // Summary: rejectJobs shall end the running Job and every waiting Job with one error, and leave the Pages as they are.
  // Spec: IMPS-5, FR-408, FR-1052
  // Why: `ServerStopping` is for a stop of the Server and `BoardNotLoaded` for an unload (4.4.2).
  // @purity non-pure
  function rejectJobs(code) {
    noPageTimer.clear();
    if (current !== null) current.timer.clear();
    const ending = current ? [current, ...jobs] : [...jobs];
    jobs.length = 0;
    current = null;
    const error = code === "ServerStopping"
      ? new AppError("ServerStopping", 503, "the Server is stopping")
      : new AppError("BoardNotLoaded", 409, "the board is not loaded");
    for (const job of ending) {
      // Why: `write_answer` may have replied "queued" long ago, so only this Event tells that the Answer will not come.
      if (job.kind === "answer") events.emit({ event: "AnswerFailed", jobId: job.id, errorCode: error.code, problemText: error.message });
      job.reject(error);
    }
  }

  return Object.freeze({
    queueAnswer,
    requestScreenshot,
    requestExport,
    queueOperation,
    finishJob,
    rejectJobs,
    notePageJoined,
    notePageLeft,
    handOutNextJob,
    // @purity semi-pure-mutable
    queueLength: () => jobs.length + (current ? 1 : 0),
  });
}

module.exports = { createHandOutJobs };

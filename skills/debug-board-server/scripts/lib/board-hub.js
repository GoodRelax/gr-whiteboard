"use strict";

// Summary: BoardHub (Use Case) connects the open Pages of one Board, keeps the Board in step between them, and gives the Jobs to the Leader Page.
// Spec: IMPS-46, IMPS-52, IMPS-54, FR-027, IMPS-59, IMPS-84, ADR-003, ADR-009
// Why: A browser may freeze a Page in a hidden tab, so the Leader is the first Page on screen, else the first Page.
// Why: Only the Leader writes Answers and lays out Operations, because only a browser can measure text.

const { AppError } = require("./app-error");
const { newerElements, putElements, toItems, isElement, figureStampsDropped, ANSWER_MARK } = require("./board-store");
const { placeAnswer, clearOfItems, estimateSize, frameworkBoxesOf } = require("./answer-placement");
const { addFiles } = require("./board-files");
const { chooseOrigin } = require("./board-ops");
const { createTimer } = require("./timer-state-machine");

// Why: The font size that the Page uses for Answers (page/app.js).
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
// Why: The first mermaid Job on a page loads Mermaid (about 3 MB), and a picture job draws at full size, so they get twice the time.
const SLOW_KINDS = Object.freeze(["mermaid", "import", "export"]);
const SLOW_TIME_FACTOR = 2;
// Spec: FR-921
// Why: The texts of a table keep the line height that its row sizes were made with.
const TABLE_LINE_HEIGHT = 1.25;

// Spec: FR-402
// Why: On an empty Board, (0, 0) is under the menu of a new Page, so an Answer starts a little inside.
const EMPTY_BOARD_POINT = Object.freeze({ x: 100, y: 100 });

// @purity pure
function isAnswerElement(element) {
  return isElement(element) && element.type === "text" && element.customData && element.customData.grwbKind === ANSWER_MARK;
}

// Summary: unloadFieldOf shall return `{unloadAtMs}` while a warning of the idle unload shows, else no field.
// Spec: IMPS-203, IMPS-204
// Why: With no warning, the key is absent and never null (R3 Null Trap, OMPV).
// @purity pure
function unloadFieldOf(unloadAtMs) {
  return typeof unloadAtMs === "number" ? { unloadAtMs } : {};
}

// Summary: quietly shall return `run` as a function that never throws.
// Spec: FR-020
// Why: Each Page gets its change, whatever happens to the stream of another Page.
// @purity pure
function quietly(run) {
  return (...args) => {
    // @purity non-pure
    try {
      run(...args);
    } catch (error) {
      // Why: The HTTP adapter takes a broken stream off with remove().
    }
  };
}

// Summary: createBoardHub shall return the hub of one Loaded Board.
// Why: `elements` is the Board (Map id -> Element), `files` the images (Map id -> file), and `clock` gives setTimeout and clearTimeout.
// Why: `onBoardChanged(changed)`, `onAnswerWritten(elements)`, and `onFilesAdded(files)` tell the session what came in.
// Why: `onOperationApplied()` comes after a Job result and its files are on the Board, so the session can save them at once.
// Why: `applyOperation(job, reply)` checks the result of an Operation Job, writes the Snapshot, and merges it into the Board;
// it returns `{changed, result, files?, serverChanged?}` or throws AppError. `serverChanged` are the Elements that the Leader does not have yet.
// Why: `overlapsOf(ids)` gives the Items that new Items cover. `streamOpenedFields()` gives the fields of `streamOpened` that the session owns.
// Spec: IMPS-21, IMPS-33, IMPS-45, IMPS-238
// @purity non-pure
function createBoardHub({
  elements, events, clock, jobTimeoutMs, gapPx, indentPx = 0, onBoardChanged, onAnswerWritten = () => {},
  files = new Map(), onFilesAdded = () => {}, applyOperation = null, onOperationApplied = () => {}, lanLinks = () => [], isLanMode = () => false,
  unloadAtMs = () => null, lineHeightOf = () => undefined, overlapsOf = () => [], streamOpenedFields = () => ({}),
}) {
  // Why: pageId -> { send(type, data), close(), editingId, isVisible }. A Map keeps the order in which pages joined.
  const pages = new Map();
  // Spec: IMPS-54
  const JOB_TRIES = 2;
  const jobs = [];
  let current = null;
  let nextJobId = 1;
  // Spec: IMPS-84, FR-415
  // Why: The NoPageTimer is a TimerStateMachine of its own (4.4.12); it only ends the waiting Jobs when no Page came back.
  const noPageTimer = createTimer({ clock, durationMs: jobTimeoutMs, onExpired: () => failJobsWithNoPage() });
  // Spec: IMPS-65, FR-074
  let sendStatus = Object.freeze({ unsentChangeCount: 0, isAutoSendOn: false });

  // Summary: pickPage shall return the first Page on screen, else the first Page, leaving out the Pages in `skip`, or null.
  // Spec: IMPS-46, IMPS-48
  // @purity semi-pure-mutable
  function pickPage(skip = new Set()) {
    let fallback = null;
    for (const [pageId, page] of pages) {
      if (skip.has(pageId)) continue;
      if (page.isVisible) return pageId;
      if (fallback === null) fallback = pageId;
    }
    return fallback;
  }

  // @purity semi-pure-mutable
  function leaderId() {
    return pickPage();
  }

  // Summary: announceLeader shall tell the old and the new Leader when the Leader changed.
  // Spec: IMPS-51
  // Why: `toldId` already knows, because it got streamOpened.
  // @purity non-pure
  function announceLeader(before, toldId = null) {
    const after = leaderId();
    if (after === before) return;
    if (before !== null && pages.has(before)) sendTo(before, "leaderChanged", { isLeader: false });
    if (after !== null && after !== toldId) sendTo(after, "leaderChanged", { isLeader: true });
  }

  // @purity non-pure
  function sendTo(pageId, type, data) {
    const page = pages.get(pageId);
    if (page) page.send(type, data);
  }

  // @purity non-pure
  function broadcast(type, data, exceptId) {
    for (const [pageId, page] of pages) {
      if (pageId !== exceptId) page.send(type, data);
    }
  }

  // Spec: FR-014, IMPS-101
  // Why: Answers and Claude Items are Claude's own; they are not Messages to answer.
  // @purity pure
  function ownIdsOf(items) {
    return new Set(items.filter((item) => item.isByClaude).map((item) => item.id));
  }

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
  // @purity semi-pure-mutable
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

  // Spec: IMPS-33, IMPS-55
  // @purity non-pure
  function pump() {
    if (current !== null || jobs.length === 0) return;
    const pageId = pickPage(jobs[0].tried);
    if (pageId === null) {
      // Why: Every Page that is here had its try, so the Job ends; else it would hold the queue for good (IMPS-55).
      if (pages.size > 0) {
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
    sendTo(pageId, "jobAssigned", payload);
  }

  // Summary: timeOut shall give a Job that a Page did not finish in time once to another Page, else fail the Job.
  // Spec: IMPS-45, IMPS-54, IMPS-55
  // @purity non-pure
  function timeOut(jobId) {
    const job = current;
    if (job === null || job.id !== jobId) return;
    if (job.tried.size < JOB_TRIES && pickPage(job.tried) !== null) {
      events.emit({ event: "JobRetried", jobId, jobKind: job.kind });
      current = null;
      jobs.unshift(job);
      pump();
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
    pump();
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
    pump();
    return { jobId: job.id, done };
  }

  // Summary: addPage shall take the stream of one Page, send streamOpened, and return { remove }.
  // Spec: IMPS-21, IMPS-22, IMPS-203, IMPS-310
  // Why: `isPageVisible` tells whether the page is on screen now; a page that does not say counts as shown.
  // Why: `close()` ends the stream. A new stream with the same Page ID ends the old one, and `remove` of the old one then does nothing.
  // @purity non-pure
  function addPage(pageId, send, isPageVisible = true, close = () => {}) {
    const before = leaderId();
    const old = pages.get(pageId);
    const page = { send: quietly(send), close: quietly(close), editingId: null, isVisible: isPageVisible !== false };
    pages.set(pageId, page);
    noPageTimer.clear();
    if (old) old.close();
    const isLeader = leaderId() === pageId;
    send("streamOpened", {
      pageId, isLeader, sendStatus, elements: [...elements.values()], files: [...files.values()],
      isLanMode: isLanMode(), lanLinks: lanLinks(), ...unloadFieldOf(unloadAtMs()), ...streamOpenedFields(),
    });
    events.emit({ event: "PageJoined", openPageCount: pages.size });
    announceLeader(before, pageId);
    pump();
    return Object.freeze({
      // @purity non-pure
      remove() {
        if (pages.get(pageId) === page) removePage(pageId);
      },
    });
  }

  // Spec: IMPS-49, IMPS-50
  // @purity non-pure
  function removePage(pageId) {
    const before = leaderId();
    if (!pages.delete(pageId)) return;
    events.emit({ event: "PageLeft", openPageCount: pages.size });
    if (current !== null && current.pageId === pageId) {
      // Why: The Page left in the middle of a Job, so the Job goes to the next Page.
      current.timer.clear();
      current.tried.delete(pageId);
      jobs.unshift(current);
      current = null;
    }
    announceLeader(before === pageId ? null : before);
    if (pages.size === 0 && jobs.length > 0) noPageTimer.start();
    pump();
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

  // Summary: setVisible shall note that a Page was shown or hidden, and tell a change of the Leader.
  // Spec: IMPS-52, IMPS-53
  // @purity non-pure
  function setVisible(pageId, isPageVisible) {
    const page = pages.get(pageId);
    if (!page) return;
    const before = leaderId();
    page.isVisible = isPageVisible === true;
    announceLeader(before);
    pump();
  }

  // Summary: receiveElements shall merge the Elements of a Page and send the changed ones to the other Pages.
  // Spec: IMPS-19, IMPS-20, IMPS-232, IMPS-233
  // @purity non-pure
  function receiveElements(pageId, list, editingId) {
    const page = pages.get(pageId);
    if (page && editingId !== undefined) page.editingId = typeof editingId === "string" ? editingId : null;
    const changed = newerElements(elements, figureStampsDropped(Array.isArray(list) ? list : [], elements));
    putElements(elements, changed);
    if (changed.length > 0) {
      broadcast("elementsChanged", { elements: changed }, pageId);
      onBoardChanged(changed);
    }
    return changed.length;
  }

  // Summary: receiveFiles shall send new image files to the other Pages and return { addedFileCount, refusedFiles }.
  // Spec: IMPS-79, FR-083, FR-453
  // Why: With `pageId` null, the files come from the Server (a load), and every Page gets them.
  // @purity non-pure
  function receiveFiles(pageId, list) {
    const result = addFiles(files, list);
    if (result.added.length > 0) {
      broadcast("filesAdded", { files: result.added }, pageId);
      onFilesAdded(result.added);
    }
    for (const bad of result.rejected) events.emit({ event: "FileRefused", fileId: bad.id, reason: bad.reason });
    return { addedFileCount: result.added.length, refusedFiles: result.rejected.map(({ id, reason }) => ({ fileId: id, reason })) };
  }

  // @purity semi-pure-mutable
  function editingIds() {
    const ids = new Set();
    for (const page of pages.values()) {
      if (page.editingId) ids.add(page.editingId);
    }
    return ids;
  }

  // Spec: IMPS-28
  // @purity non-pure
  function queueAnswer(text, at, answeredId = null) {
    const queued = addJob({ kind: "answer", text, at, answeredId });
    if (current === null || current.id !== queued.jobId) {
      events.emit({ event: "AnswerQueued", jobId: queued.jobId, openPageCount: pages.size });
    }
    return queued;
  }

  // Spec: IMPS-42, IMPS-86, IMPS-103, IMPS-122
  // @purity semi-pure-mutable
  function throwIfNoPage() {
    if (pages.size === 0) throw new AppError("NoPage", 503, "no page is open; open the Board URL in a browser");
  }

  // Summary: requestScreenshot shall ask the Leader for a PNG of `region`, or of the whole Board for null.
  // Spec: IMPS-38, FR-123
  // @purity non-pure
  function requestScreenshot(region, scale = 1) {
    throwIfNoPage();
    return addJob({ kind: "screenshot", region: region || null, scale });
  }

  // Summary: requestExport shall ask the Leader for a picture of the Items `elementIds`.
  // Spec: FR-275, FR-830, IMPS-388
  // @purity non-pure
  function requestExport({ format, region, elementIds, scale }) {
    throwIfNoPage();
    return addJob({ kind: "export", format, region: region || null, elementIds, scale });
  }

  // Summary: queueOperation shall add a Job that changes the Board; the caller checked `job`.
  // Spec: IMPS-84, IMPS-102, IMPS-120, IMPS-87, IMPS-229, FR-278
  // Why: `reserveOpId()` gives the opId only when the Job is taken, so a refused request uses none.
  // @purity non-pure
  function queueOperation(job, reserveOpId) {
    if (!OPERATION_KINDS.includes(job.kind)) throw new AppError("Internal", 500, `unknown operation ${job.kind}`);
    throwIfNoPage();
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
    if (applied.changed.length > 0) {
      broadcast("elementsChanged", { elements: applied.changed }, pageId);
      const serverChanged = applied.serverChanged || [];
      if (serverChanged.length > 0) sendTo(pageId, "elementsChanged", { elements: serverChanged });
      onBoardChanged(applied.changed);
    }
    if (Array.isArray(applied.files) && applied.files.length > 0) receiveFiles(pageId, applied.files);
    if (applied.changed.length > 0) onOperationApplied();
    if (applied.result.opId !== undefined) {
      events.emit({ event: "OperationApplied", opId: applied.result.opId, opKind: job.kind, elementCount: applied.changed.length });
    }
    endJob(null, { jobId: job.id, ...applied.result, ...shiftOf(job, reply) });
  }

  // Summary: shiftOf shall return { isShiftedToFreeSpace: true, requestedPoint } when the Leader Page moved a drawing with `at` to free space, else {}.
  // Spec: FR-1135, FR-1136, IMPS-695
  // @purity pure
  function shiftOf(job, reply) {
    if (!job.at || !job.drawingStartPoint || reply.isShiftedToFreeSpace !== true) return {};
    return { isShiftedToFreeSpace: true, requestedPoint: { x: job.drawingStartPoint.x, y: job.drawingStartPoint.y } };
  }

  // Summary: applyServerChanges shall merge the changes that the Server itself makes (delete, undo) and send them to every Page.
  // Spec: IMPS-137, IMPS-146, FR-100, FR-103
  // @purity non-pure
  function applyServerChanges(list) {
    const changed = newerElements(elements, list);
    putElements(elements, changed);
    if (changed.length > 0) {
      broadcast("elementsChanged", { elements: changed });
      onBoardChanged(changed);
    }
    return changed;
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
    const answers = (Array.isArray(reply.elements) ? reply.elements : []).filter(isAnswerElement);
    const written = figureStampsDropped(answers.map((element) => (element.link ? { ...element, link: null } : element)), elements);
    const changed = newerElements(elements, written);
    putElements(elements, changed);
    if (changed.length > 0) {
      broadcast("elementsChanged", { elements: changed }, pageId);
      onBoardChanged(changed);
    }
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

  // @purity non-pure
  function setSendStatus(unsentChangeCount, isAutoSendOn) {
    if (unsentChangeCount === sendStatus.unsentChangeCount && isAutoSendOn === sendStatus.isAutoSendOn) return;
    sendStatus = Object.freeze({ unsentChangeCount, isAutoSendOn });
    broadcast("sendStatusChanged", sendStatus);
  }

  // Summary: setIdleWarning shall tell every Page the time of the unload, or send no time when a touch ended the warning.
  // Spec: IMPS-202, IMPS-204, FR-160
  // @purity non-pure
  function setIdleWarning(atMs) {
    broadcast("unloadScheduled", unloadFieldOf(atMs));
  }

  // Summary: sendSignal shall send `signalChanged {signal}` to every Page; the BoardSignalStateMachine of the session owns the Signal.
  // Spec: IMPS-59, ADR-54
  // @purity non-pure
  function sendSignal(signal) {
    broadcast("signalChanged", { signal });
  }

  // Spec: IMPS-309
  // @purity non-pure
  function setWatchers(view) {
    broadcast("watchersChanged", { count: view.count, names: [...view.names] });
  }

  // Spec: IMPS-318
  // @purity non-pure
  function sendUnmatched(names) {
    broadcast("mentionUnmatched", { names: [...names] });
  }

  // Spec: FR-1143, IMPS-700
  // @purity non-pure
  function sendScroll(region) {
    broadcast("scrollRequested", { region });
  }

  // Spec: IMPS-275
  // @purity non-pure
  function sendBoardIdChanged(newBoardId) {
    broadcast("boardIdChanged", { newBoardId });
  }

  // Summary: sendTitle shall tell every Page the new title of its Board.
  // Spec: FR-202, IMPS-643
  // @purity non-pure
  function sendTitle(title) {
    broadcast("titleChanged", { title });
  }

  // Spec: FR-425
  // @purity non-pure
  function sendLineHeight(lineHeight) {
    broadcast("lineHeightChanged", { lineHeight });
  }

  // Summary: sendLanMode shall send `lanModeChanged {isLanMode, lanLinks}` with the LAN links of this Board to every Page, after LAN mode
  // started or ended.
  // Spec: FR-1224, FR-1239, IMPS-731, IMPS-743
  // @purity non-pure
  function sendLanMode() {
    broadcast("lanModeChanged", { isLanMode: isLanMode(), lanLinks: lanLinks() });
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

  // Summary: closeStreams shall tell every Page why its Board goes away, and end its stream.
  // Spec: IMPS-324, IMPS-6
  // @purity non-pure
  function closeStreams(reason) {
    const leaving = [...pages.values()];
    pages.clear();
    for (const page of leaving) {
      page.send("streamClosing", { reason });
      page.close();
    }
  }

  return Object.freeze({
    addPage,
    removePage,
    setVisible,
    receiveElements,
    receiveFiles,
    editingIds,
    queueAnswer,
    throwIfNoPage,
    requestScreenshot,
    requestExport,
    queueOperation,
    applyServerChanges,
    finishJob,
    sendSignal,
    setIdleWarning,
    setSendStatus,
    sendStatus: () => sendStatus,
    setWatchers,
    sendUnmatched,
    sendBoardIdChanged,
    sendScroll,
    sendTitle,
    sendLineHeight,
    sendLanMode,
    rejectJobs,
    closeStreams,
    openPageCount: () => pages.size,
    queueLength: () => jobs.length + (current ? 1 : 0),
  });
}

module.exports = { createBoardHub };

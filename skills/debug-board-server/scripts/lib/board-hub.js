"use strict";

// BoardHub (Use Case). Connects the open pages, keeps the Board in step between them,
// and gives Jobs (write an Answer, take a Screenshot) to the Leader page. See spec 3.5.
//
// The Leader is the first page that is shown on screen; with no page on screen, the first page (IMPS-46, IMPS-52).
// A browser may freeze a page in a hidden tab, so a hidden page is a poor Leader.
// Only the Leader writes Answers, because only a browser can measure text (ADR-003).
// A Job that times out goes once to another page (IMPS-54).
// Jobs run one at a time, in arrival order (FR-027).
// The Signal ("reading", "working", "waiting", or "none") tells every page what Claude is doing (IMPS-59).
// From 0.5.0, the Leader also lays out Operations by Claude: draw, edit, and mermaid Jobs (ADR-009).
// With no page open, these fail at once with NoPage (IMPS-84); they do not wait in the queue.

const { AppError } = require("./app-error");
const { mergeElements, toItems, isElement, figureStampsDropped, ANSWER_MARK } = require("./board-store");
const { placeAnswer, clearOfItems, estimateSize } = require("./answer-placement");
const { addFiles } = require("./board-files");
const { chooseOrigin } = require("./board-ops");

// The font size that the page uses for Answers (page/app.js).
const ANSWER_FONT_SIZE_PX = 20;

const SIGNALS = Object.freeze(["none", "reading", "working", "waiting"]);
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
// Spec: FR-096
// Why: The first mermaid Job on a page loads Mermaid (about 3 MB), and a picture job draws at full size, so they get twice the time.
const SLOW_KINDS = Object.freeze(["mermaid", "import", "export"]);
const SLOW_TIME_FACTOR = 2;
// Spec: FR-921
// Why: The texts of a table keep the line height that its row sizes were made with.
const TABLE_LINE_HEIGHT = 1.25;

// On an empty Board, (0, 0) is under the menu of a new page. Start a little inside.
const EMPTY_BOARD_POINT = Object.freeze({ x: 100, y: 100 });

// @purity pure
function isAnswerElement(element) {
  return isElement(element) && element.customData && element.customData.grwbKind === ANSWER_MARK;
}

// Summary: createBoardHub shall return the hub of one Loaded Board.
// Why: `elements` is the Board (Map id -> Element), `files` the images (Map id -> file), and `clock` gives setTimeout and clearTimeout.
// Why: `onBoardChanged(changed)`, `onAnswerWritten(elements)`, and `onFilesAdded(files)` tell the session what came in.
// Why: `applyOperation(job, reply)` checks the result of an Operation Job, writes the Snapshot, and merges it into the Board;
// it returns `{changed, result, files?, serverChanged?}` or throws AppError. `serverChanged` are the Elements that the Leader does not have yet.
// Why: `overlapsOf(ids)` gives the Items that new Items cover. `helloFields()` gives the fields of `hello` that the session owns.
// Spec: IMPS-21, IMPS-33, IMPS-45, IMPS-238
// @purity non-pure
function createBoardHub({
  elements, events, clock, jobTimeoutMs, gapPx, indentPx = 0, onBoardChanged, onAnswerWritten = () => {},
  files = new Map(), onFilesAdded = () => {}, applyOperation = null, joinTargets = () => [], idleStopAtMs = () => null,
  lineHeightOf = () => undefined, overlapsOf = () => [], helloFields = () => ({}),
}) {
  // Why: pageId -> { send(type, data), close(), editingId, visible }. A Map keeps the order in which pages joined.
  const pages = new Map();
  // A Job goes to at most this many pages before it fails.
  const JOB_TRIES = 2;
  const jobs = [];
  let current = null;
  let nextJobId = 1;
  let signal = "none";
  // What the Send button shows on every page (IMPS-65, FR-074).
  let inbox = Object.freeze({ unsent: 0, autoSend: false });

  // The first page on screen, else the first page, leaving out the pages in `skip`.
  // Spec: IMPS-46, IMPS-48
  // @purity semi-pure-b
  function pickPage(skip = new Set()) {
    let fallback = null;
    for (const [pageId, page] of pages) {
      if (skip.has(pageId)) continue;
      if (page.visible) return pageId;
      if (fallback === null) fallback = pageId;
    }
    return fallback;
  }

  // @purity semi-pure-b
  function leaderId() {
    return pickPage();
  }

  // Tells the old and the new Leader when the Leader changed. `toldId` already knows (it got hello).
  // Spec: IMPS-51
  // @purity non-pure
  function announceLeader(before, toldId = null) {
    const after = leaderId();
    if (after === before) return;
    if (before !== null && pages.has(before)) sendTo(before, "role", { leader: false });
    if (after !== null && after !== toldId) sendTo(after, "role", { leader: true });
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

  // Answers and Claude Items are Claude's own; they are not Messages to answer (4.6).
  // @purity pure
  function ownIdsOf(items) {
    return new Set(items.filter((item) => item.byClaude).map((item) => item.id));
  }

  // @purity semi-pure-b
  function answerPoint(job) {
    const items = toItems(elements);
    const size = estimateSize(job.text, ANSWER_FONT_SIZE_PX, lineHeightOf());
    if (job.at) return clearOfItems(job.at, items, gapPx, size);
    if (items.length === 0) return EMPTY_BOARD_POINT;
    return placeAnswer(items, ownIdsOf(items), gapPx, indentPx, size, { answeredId: job.answeredId });
  }

  // Summary: jobPayload shall return the SSE `job` data for the Leader.
  // Spec: FR-426, FR-921, IMPS-229, FR-281
  // Why: The fields are picked one by one, so a link of an import never reaches a Page.
  // @purity semi-pure-mutable
  function jobPayload(job) {
    const payload = { jobId: job.id, kind: job.kind };
    if (job.kind === "answer") {
      const point = answerPoint(job);
      job.point = { x: Math.round(point.x), y: Math.round(point.y) };
      return Object.assign(payload, { text: job.text, x: job.point.x, y: job.point.y, lineHeight: lineHeightOf() });
    }
    if (job.kind === "shot") return Object.assign(payload, { region: job.region, scale: job.scale });
    if (job.kind === "export") {
      return Object.assign(payload, { format: job.format, region: job.region, elementIds: job.elementIds, scale: job.scale });
    }
    if (job.kind === "edit") return Object.assign(payload, { opId: job.opId, changes: job.changes });
    const items = toItems(elements);
    job.origin = chooseOrigin(items, job.at, ownIdsOf(items), indentPx);
    if (job.kind === "import") {
      return Object.assign(payload, { figure: job.figure, mimeType: job.mimeType, dataUrl: job.dataUrl, at: { x: job.origin.x, y: job.origin.y } });
    }
    const body = job.kind === "draw"
      ? {
        elements: job.elements, boardIds: job.boardTargets, reused: job.reused || {},
        lineHeight: job.isTable ? TABLE_LINE_HEIGHT : lineHeightOf(),
      }
      : { source: job.source };
    return Object.assign(payload, { opId: job.opId, figure: job.figure, ...body, x: job.origin.x, y: job.origin.y });
  }

  // Spec: IMPS-33
  // @purity non-pure
  function pump() {
    if (current !== null || jobs.length === 0) return;
    const pageId = pickPage(jobs[0].tried);
    if (pageId === null) return;
    current = jobs.shift();
    current.pageId = pageId;
    current.tried.add(pageId);
    const payload = jobPayload(current);
    const timeoutMs = SLOW_KINDS.includes(current.kind) ? SLOW_TIME_FACTOR * jobTimeoutMs : jobTimeoutMs;
    current.timer = clock.setTimeout(() => timeOut(payload.jobId), timeoutMs);
    sendTo(pageId, "job", payload);
  }

  // A page did not finish the Job in time: give it once to another page (IMPS-54), else fail.
  // Spec: IMPS-45, IMPS-54, IMPS-55
  // @purity non-pure
  function timeOut(jobId) {
    const job = current;
    if (job === null || job.id !== jobId) return;
    if (job.tried.size < JOB_TRIES && pickPage(job.tried) !== null) {
      events.emit({ event: "JobRetried", jobId, kind: job.kind });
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
    clock.clearTimeout(job.timer);
    current = null;
    if (error) {
      if (job.kind === "answer") events.emit({ event: "AnswerFailed", jobId: job.id, error: error.code, message: error.message });
      if (OPERATION_KINDS.includes(job.kind)) {
        events.emit({ event: "OperationFailed", kind: job.kind, jobId: job.id, error: error.code, message: error.message });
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
    const done = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    // A caller may stop waiting (say answers 202 after a while); a later failure must not crash the Server.
    done.catch(() => {});
    jobs.push(job);
    pump();
    return { jobId: job.id, done };
  }

  // Summary: addPage shall take the stream of one Page, say hello, and return { remove }.
  // Spec: IMPS-21, IMPS-22, IMPS-203, IMPS-310
  // Why: `visible` tells whether the page is on screen now; a page that does not say counts as shown.
  // Why: `close()` ends the stream. A new stream with the same Page ID ends the old one, and `remove` of the old one then does nothing.
  // @purity non-pure
  function addPage(pageId, send, visible = true, close = () => {}) {
    const before = leaderId();
    const old = pages.get(pageId);
    const page = { send, close, editingId: null, visible: visible !== false };
    pages.set(pageId, page);
    if (old) old.close();
    const isLeader = leaderId() === pageId;
    send("hello", {
      pageId, leader: isLeader, signal, inbox, elements: [...elements.values()], files: [...files.values()],
      join: joinTargets(), idleStopAtMs: idleStopAtMs(), ...helloFields(),
    });
    events.emit({ event: "PageJoined", pageCount: pages.size });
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
    events.emit({ event: "PageLeft", pageCount: pages.size });
    if (current !== null && current.pageId === pageId) {
      // The page left in the middle of a Job: give the Job to the next page.
      clock.clearTimeout(current.timer);
      current.tried.delete(pageId);
      jobs.unshift(current);
      current = null;
    }
    announceLeader(before === pageId ? null : before);
    pump();
  }

  // A page was shown or hidden (IMPS-52). The Leader may change.
  // Spec: IMPS-53
  // @purity non-pure
  function setVisible(pageId, visible) {
    const page = pages.get(pageId);
    if (!page) return;
    const before = leaderId();
    page.visible = visible === true;
    announceLeader(before);
    pump();
  }

  // Summary: receiveElements shall merge the Elements of a Page and send the changed ones to the other Pages.
  // Spec: IMPS-19, IMPS-20, IMPS-232, IMPS-233
  // @purity non-pure
  function receiveElements(pageId, list, editingId) {
    const page = pages.get(pageId);
    if (page && editingId !== undefined) page.editingId = typeof editingId === "string" ? editingId : null;
    const changed = mergeElements(elements, figureStampsDropped(Array.isArray(list) ? list : [], elements));
    if (changed.length > 0) {
      broadcast("elements", { elements: changed }, pageId);
      onBoardChanged(changed);
    }
    return changed.length;
  }

  // Summary: receiveFiles shall send new image files to the other Pages and return { added, rejected }.
  // Spec: IMPS-79, FR-083, FR-453
  // Why: With `pageId` null, the files come from the Server (a load), and every Page gets them.
  // @purity non-pure
  function receiveFiles(pageId, list) {
    const result = addFiles(files, list);
    if (result.added.length > 0) {
      broadcast("files", { files: result.added }, pageId);
      onFilesAdded(result.added);
    }
    for (const bad of result.rejected) events.emit({ event: "FileRejected", id: bad.id, reason: bad.reason });
    return { added: result.added.length, rejected: result.rejected };
  }

  // @purity semi-pure-b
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
      events.emit({ event: "AnswerQueued", jobId: queued.jobId, pageCount: pages.size });
    }
    return queued;
  }

  // Spec: IMPS-42, IMPS-86, IMPS-103, IMPS-122
  // @purity semi-pure-mutable
  function throwIfNoPage() {
    if (pages.size === 0) throw new AppError("NoPage", 503, "no page is open; open the Board URL in a browser");
  }

  // Summary: requestShot shall ask the Leader for a PNG of `region`, or of the whole Board for null.
  // Spec: IMPS-38, FR-123
  // @purity non-pure
  function requestShot(region, scale = 1) {
    throwIfNoPage();
    return addJob({ kind: "shot", region: region || null, scale });
  }

  // Summary: requestExport shall ask the Leader for a picture of the Items `elementIds`.
  // Spec: FR-275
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
    return addJob({ ...job, opId, figure: FIGURE_KINDS.includes(job.kind) ? `fig-${opId}` : null });
  }

  // A draw, edit, or mermaid result: the Server checks it and writes the Snapshot first (FR-099, FR-102).
  // If that fails, the Agent gets the error, and the page gets 409 and takes its Elements off (FR-106).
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
      broadcast("elements", { elements: applied.changed }, pageId);
      const serverChanged = applied.serverChanged || [];
      if (serverChanged.length > 0) sendTo(pageId, "elements", { elements: serverChanged });
      onBoardChanged(applied.changed);
    }
    if (Array.isArray(applied.files) && applied.files.length > 0) receiveFiles(pageId, applied.files);
    if (applied.result.opId !== null) {
      events.emit({ event: "OperationApplied", opId: applied.result.opId, kind: job.kind, count: applied.changed.length });
    }
    endJob(null, { jobId: job.id, ...applied.result });
  }

  // Changes that the Server itself makes (delete, undo; FR-100, FR-103) go to every page.
  // Spec: IMPS-137, IMPS-146
  // @purity non-pure
  function applyServerChanges(list) {
    const changed = mergeElements(elements, list);
    if (changed.length > 0) {
      broadcast("elements", { elements: changed });
      onBoardChanged(changed);
    }
    return changed;
  }

  // reply: { jobId, ok, elements, files, png, error, code } from the Leader page.
  // @purity non-pure
  function finishJob(pageId, reply) {
    if (current === null || !reply || reply.jobId !== current.id || pageId !== current.pageId) {
      throw new AppError("UnknownJob", 409, "this job is not running on this page");
    }
    if (!reply.ok) {
      const message = String(reply.error || "the page could not do the job");
      if ((PAGE_CODES[current.kind] || []).includes(reply.code)) {
        endJob(new AppError(reply.code, 422, message.slice(0, PAGE_MESSAGE_CHARS)));
      } else {
        endJob(new AppError("JobFailed", 502, message));
      }
      return;
    }
    if (current.kind === "shot") {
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
    const written = figureStampsDropped((Array.isArray(reply.elements) ? reply.elements : []).filter(isAnswerElement), elements);
    const changed = mergeElements(elements, written);
    if (changed.length > 0) {
      broadcast("elements", { elements: changed }, pageId);
      onBoardChanged(changed);
    }
    onAnswerWritten(written);
    const result = { jobId: current.id, ids: written.map((element) => element.id), x: current.point.x, y: current.point.y };
    // The Agent asked for a place that an Item covers, so the Answer went lower (FR-120).
    if (current.at) {
      const requested = { x: Math.round(current.at.x), y: Math.round(current.at.y) };
      Object.assign(result, { requested, moved: requested.x !== result.x || requested.y !== result.y });
    }
    events.emit({ event: "AnswerPosted", ...result });
    const overlaps = overlapsOf(result.ids);
    if (overlaps.length > 0) result.overlaps = overlaps;
    // An Answer ends Claude's turn (FR-039).
    setSignal("waiting");
    endJob(null, result);
  }

  // @purity non-pure
  function setInbox(unsent, autoSend) {
    if (unsent === inbox.unsent && autoSend === inbox.autoSend) return;
    inbox = Object.freeze({ unsent, autoSend });
    broadcast("inbox", inbox);
  }

  // The idle warning (0.6.1, FR-160): stopAtMs, or null when a touch ended it. Every Page shows it.
  // Spec: IMPS-202, IMPS-204
  // @purity non-pure
  function setIdleWarning(stopAtMs) {
    broadcast("idle", { stopAtMs });
  }

  // Spec: IMPS-59, IMPS-60
  // @purity non-pure
  function setSignal(state) {
    if (!SIGNALS.includes(state)) throw new AppError("InvalidSignal", 400, `signal must be one of ${SIGNALS.join(", ")}`);
    if (state === signal) return;
    signal = state;
    broadcast("signal", { state });
  }

  // Spec: IMPS-309
  // @purity non-pure
  function setWatchers(view) {
    broadcast("watchers", { count: view.count, names: [...view.names] });
  }

  // Spec: IMPS-318
  // @purity non-pure
  function sendUnmatched(names) {
    broadcast("unmatched", { names: [...names] });
  }

  // Spec: IMPS-275
  // @purity non-pure
  function sendMoved(id) {
    broadcast("moved", { id });
  }

  // Spec: FR-425
  // @purity non-pure
  function sendLineHeight(value) {
    broadcast("lineHeight", { value });
  }

  // Summary: rejectJobs shall end the running Job and every waiting Job with one error, and leave the Pages as they are.
  // Spec: IMPS-5
  // Why: `Stopping` is for a stop of the Server and `BoardStopped` for an unload (4.4.2).
  // @purity non-pure
  function rejectJobs(code) {
    if (current !== null) clock.clearTimeout(current.timer);
    const ending = current ? [current, ...jobs] : [...jobs];
    jobs.length = 0;
    current = null;
    const error = code === "Stopping"
      ? new AppError("Stopping", 503, "the Server is stopping")
      : new AppError("BoardStopped", 409, "the board is not loaded");
    for (const job of ending) job.reject(error);
  }

  // Summary: bye shall tell every Page why its Board goes away, and end its stream.
  // Spec: IMPS-324, IMPS-6
  // @purity non-pure
  function bye(reason) {
    const leaving = [...pages.values()];
    pages.clear();
    for (const page of leaving) {
      page.send("bye", { reason });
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
    requestShot,
    requestExport,
    queueOperation,
    applyServerChanges,
    finishJob,
    setSignal,
    setIdleWarning,
    signal: () => signal,
    setInbox,
    inbox: () => inbox,
    setWatchers,
    sendUnmatched,
    sendMoved,
    sendLineHeight,
    rejectJobs,
    bye,
    pageCount: () => pages.size,
    queueLength: () => jobs.length + (current ? 1 : 0),
  });
}

module.exports = { createBoardHub };

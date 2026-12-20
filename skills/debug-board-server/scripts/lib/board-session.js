"use strict";

// Summary: BoardSession (Use Case) is the behavior of one Loaded Board: its Elements, Jobs, Sends, Watchers, and files.
// Spec: IMPS-46, FR-070, IMPS-200, IMPS-336, ADR-012
// Why: The Host loads, moves, and unloads a session; the HTTP adapters call its public face (16.3 of the architecture).

const fs = require("fs");
const path = require("path");
const { parseAddress } = require("./address");
const { AppError } = require("./app-error");
const { summarize, summarizeBoard, diffBoards, countOf, toSentEvent, foldMoves } = require("./board-diff");
const { addFiles, checkFile, totalChars } = require("./board-files");
const { createBoardHub } = require("./board-hub");
const { isWatcherName } = require("./board-id");
const {
  checkDraw, checkMermaid, checkEdit, checkDeleteBody, planDelete, changedList, boxOf, chooseOrigin, filterDrawResult, filterEditResult,
} = require("./board-ops");
const { boundsOf, isNewer, mergeElements, pruneDeleted, toItems } = require("./board-store");
const {
  createFileStore, createSnapshotStore, loadBaseline, loadBoard, saveBaseline, saveBoard, writeFileAtomic,
} = require("./data-files");
const { toExcalidrawFile, exportFileName, parseExcalidrawFile, planLoad } = require("./excalidraw-file");
const { createIdleTimer, warnTimeOf } = require("./idle-timer");
const { boardUrls, joinTargets } = require("./lan");
const { createTrackerState, hasPendingMessages, trackMessages } = require("./message-tracker");
const { createOperationLog } = require("./operation-log");
const { isRegion, overlapsOf, overlapsRegion, regionAround, regionOfFigure } = require("./region");
const { createSentLog } = require("./sent-log");
const { createSvgLinks, isPlacedFileId } = require("./svg-links");
const { cellIdParts, planTableGrowth, wrappedCellChanges } = require("./table-grid");
const { createWatcherRegistry } = require("./watcher-registry");

// Spec: IMPS-16
const OLD_TEXT_MARGIN_MS = 30000;
const DELETED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// Spec: IMPS-202
const IDLE_WARN_MS = 5 * 60000;
// Spec: FR-275
// Why: The margin around a figure in an export; with none, the outer lines would be cut in half (owner question Q-9).
const EXPORT_FIGURE_MARGIN_PX = 40;
const EXPORT_MAX_SCALE = 4;
const EXPORT_FORMATS = Object.freeze(["png", "svg"]);
const IMPORT_TYPES = Object.freeze(["image/png", "image/svg+xml"]);
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Why: The IHDR chunk follows the signature; the width stands at byte 16 and the height at byte 20.
const PNG_HEAD_BYTES = 24;
// Spec: IMPS-219
// Why: A change of these fields can make a cell text larger.
const TEXT_SIZE_FIELDS = Object.freeze(["text", "fontSize", "fontFamily"]);
const SNAPSHOT_FILE_NAME = /^[1-9][0-9]*\.json$/;
// Spec: FR-715
// Why: The Events of the Monitor list (5.6). Only these go to the watch streams; the others stay in `server.log`.
const MONITOR_EVENTS = Object.freeze(new Set([
  "MessagesSent", "MessageReceived", "MessageEdited", "DrawingAdded", "PageJoined", "PageLeft", "AnswerFailed",
  "SaveFailed", "FileRejected", "BoardWarning", "BoardRenamed",
]));

// @purity pure
function messageOf(error) {
  return String(error && error.message);
}

// Spec: IMPS-31
// @purity pure
function pointOf(at) {
  if (at === undefined || at === null) return null;
  if (typeof at !== "object" || !Number.isFinite(at.x) || !Number.isFinite(at.y)) {
    throw new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  }
  return { x: at.x, y: at.y };
}

// Summary: pngSizeOf shall return { width, height } of a base64 PNG, or null when its head is no PNG.
// Spec: IMPS-40, IMPS-386
// @purity pure
function pngSizeOf(base64) {
  const head = Buffer.from(String(base64).slice(0, 64), "base64");
  if (head.length < PNG_HEAD_BYTES || PNG_SIGNATURE.some((byte, index) => head[index] !== byte)) return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

// @purity pure
function isPng(base64) {
  const head = Buffer.from(String(base64).slice(0, 16), "base64");
  return PNG_SIGNATURE.every((byte, index) => head[index] === byte);
}

// Summary: movedSummary shall return the Baseline summary `base` moved as the Server moved the Item from `before` to `after`.
// Spec: FR-312, FR-616
// Why: Only the difference goes into the Baseline, so an unsent change of a Person to the same Item still shows in the next Send.
// @purity pure
function movedSummary(base, before, after) {
  const moved = { ...base };
  for (const field of ["x", "y", "width", "height"]) moved[field] = base[field] + after[field] - before[field];
  if (base.shape === before.shape) moved.shape = after.shape;
  return Object.freeze(moved);
}

// Spec: FR-312
// Why: A bound text whose words and font stayed only followed its container; no Person can move it alone.
// @purity pure
function isLabelFit(before, after) {
  return !before.isDeleted && !after.isDeleted && after.type === "text" && Boolean(after.containerId)
    && after.containerId === before.containerId && TEXT_SIZE_FIELDS.every((field) => after[field] === before[field]);
}

// Summary: unsentDiffOf shall return the changes since the Baseline, as the next Send will list them.
// Spec: IMPS-65, FR-075, IMPS-76, IMPS-235
// Why: This is the one function behind the number on the Send button and the content of a Send (owner question Q-2).
// @purity pure
function unsentDiffOf({ baseline, current, firstSeenMs, editingIds }) {
  const diff = diffBoards(baseline, current, firstSeenMs, editingIds);
  return { messages: diff.messages, changes: foldMoves(diff.changes, baseline, current) };
}

// Summary: sentReplyOf shall answer a `sends` query from a Send log.
// Spec: IMPS-337, IMPS-338
// @purity semi-pure-mutable
function sentReplyOf(sentLog, query = {}) {
  if (query.atMs === undefined) return sentLog.readSince(query.since);
  const record = sentLog.readAt(query.atMs);
  if (!record) throw new AppError("NoSent", 404, "no Send with this atMs is kept");
  return record;
}

// Spec: FR-980, IMPS-382
// Why: The Excalidraw `index` is a text whose code order is the layer order; a load goes above the highest one.
// @purity pure
function highestIndexOf(elements) {
  let top = null;
  for (const element of elements.values()) {
    if (typeof element.index === "string" && (top === null || element.index > top)) top = element.index;
  }
  return top;
}

// Summary: linksOf shall return the links of one Board for the browser on this computer and for the LAN.
// Spec: FR-046, FR-952, IMPS-440
// @purity semi-pure-mutable
function linksOf({ config, networkOf, id, token }) {
  const urls = boardUrls({ lan: config.lan, port: config.port, token, addresses: networkOf().addresses, boardId: id });
  return { url: urls.local, lanUrls: urls.lan };
}

// Summary: elementMapOf shall return the Elements of `board.json` as a Map, without the deleted ones that are too old.
// @purity pure
function elementMapOf(list, nowMs) {
  const elements = new Map();
  for (const element of pruneDeleted(list.filter(Boolean), nowMs, DELETED_KEEP_MS)) {
    if (typeof element.id === "string") elements.set(element.id, element);
  }
  return elements;
}

// @purity pure
function baselineMapOf(items, fallback) {
  return items ? new Map(items.map((item) => [item.id, item])) : fallback;
}

// Summary: createBoardSession shall read the files of one Board and return its session; no timer runs before `start()`.
// Spec: FR-004, IMPS-72, IMPS-151, IMPS-413, IMPS-346, IMPS-418
// Why: `events` is the EventSink of the Server. `nonce()` and `newId()` are passed in, so tests can fix them.
// Why: `onIdle(session)` asks the Host to unload the Board. A file of a newer version throws UnsupportedDataVersion here.
// @purity non-pure
function createBoardSession({ id, catalog, config, events, clock, nonce, newId, networkOf, onIdle }) {
  let currentId = id;
  let isClosed = false;
  const pathsOf = () => catalog.pathsOf(currentId);
  const boardEvents = events.forBoard(() => currentId);
  const loadedAtMs = clock.now();
  const idleMs = config.idleStopMs > 0 ? config.idleStopMs : config.idleStopMin * 60000;

  // Summary: emit shall write one Event of this Board, and send the same line to the Watchers when it is in the Monitor list.
  // Spec: FR-060, FR-715
  // @purity non-pure
  function emit(event) {
    const line = boardEvents.emit(event);
    if (MONITOR_EVENTS.has(event.event)) watchers.write(line);
    return line;
  }

  // @purity non-pure
  function emitSaveFailed(error) {
    emit({ event: "SaveFailed", message: messageOf(error) });
  }

  // Why: An event that a state cannot have is told once and changes nothing (4.4 of the spec).
  // @purity non-pure
  function warnOfState(machineName, eventName, stateName) {
    emit({ event: "BoardWarning", message: `${machineName}: ${eventName} cannot happen in ${stateName}` });
  }

  const watchers = createWatcherRegistry({
    clock,
    boardIdOf: () => currentId,
    onWatchers: (view) => hub.setWatchers(view),
    onGraceOver: () => hub.setSignal("none"),
    onStateError: (eventName, stateName) => warnOfState("WatcherPresenceStateMachine", eventName, stateName),
  });

  const loaded = loadBoard(pathsOf().board, loadedAtMs);
  if (loaded.warning) emit({ event: "BoardWarning", message: loaded.warning });
  const elements = elementMapOf(loaded.elements, loadedAtMs);

  const fileStore = createFileStore(pathsOf);
  const files = new Map();
  for (const bad of addFiles(files, fileStore.readAll()).rejected) emit({ event: "FileRejected", id: bad.id, reason: bad.reason });

  const operationLog = createOperationLog({ store: createSnapshotStore(pathsOf, clock.now), undoDepth: config.undoDepth });
  const sentLog = createSentLog(pathsOf, clock.now);
  const svgLinks = createSvgLinks(pathsOf, clock.now);
  for (const message of [...operationLog.load(), ...sentLog.takeWarnings(), ...svgLinks.takeWarnings()]) {
    emit({ event: "BoardWarning", message });
  }
  try {
    svgLinks.pruneTo([...elements.values()].map((element) => element.fileId).filter(Boolean));
  } catch (error) {
    emitSaveFailed(error);
  }

  // Why: When the Server first got each Element, so added texts can be listed in the order they were written.
  const firstSeenMs = new Map();
  let baseline = baselineMapOf(loadBaseline(pathsOf().baseline), summarizeBoard(elements.values()));

  let isBoardDirty = false;
  let isBaselineDirty = false;
  // Why: A tick with no change since the last one does no work, so eight idle Boards cost little.
  let isTickNeeded = true;
  let lastEditingKey = "";
  let lastTouchMs = loadedAtMs;
  let tickTimer = null;
  let saveTimer = null;
  let idle = newIdleTimer();
  // Spec: FR-070, FR-924
  let autoSend = false;
  let trackerState = createTrackerState(messageItems(), loadedAtMs - OLD_TEXT_MARGIN_MS);
  // Spec: FR-617
  // Why: The cell texts that a Person changed and whose table has not grown yet.
  const pendingCellIds = new Set();

  // Spec: FR-014, FR-467
  // @purity semi-pure-mutable
  function messageItems() {
    return toItems(elements).filter((item) => !item.byClaude);
  }

  // @purity non-pure
  function newIdleTimer() {
    return createIdleTimer({
      clock,
      idleMs,
      warnMs: warnTimeOf(idleMs, IDLE_WARN_MS),
      // @purity non-pure
      onWarn(stopAtMs) {
        emit({ event: "IdleWarning", stopAtMs });
        hub.setIdleWarning(stopAtMs);
      },
      onClear: () => hub.setIdleWarning(null),
      onIdle: () => onIdle(session),
      onStateError: (eventName, stateName) => warnOfState("IdleTimerStateMachine", eventName, stateName),
    });
  }

  // Spec: FR-319, FR-423
  // @purity semi-pure-mutable
  function lineHeight() {
    const entry = catalog.get(currentId);
    return entry && entry.lineHeight !== undefined ? entry.lineHeight : config.lineHeight;
  }

  // Spec: FR-154, IMPS-206
  // @purity semi-pure-mutable
  function joinTargetsNow() {
    if (!config.lan) return [];
    const { interfaces, caPort, routeAddress } = networkOf();
    return joinTargets({ interfaces, port: config.port, caPort, token: catalog.get(currentId).token, routeAddress, boardId: currentId });
  }

  // Spec: IMPS-238
  // @purity semi-pure-mutable
  function overlapIdsOf(ids) {
    const items = toItems(elements);
    const added = new Set(ids);
    return [...overlapsOf(items.filter((item) => added.has(item.id)), items)];
  }

  // Spec: FR-202, IMPS-203, IMPS-310
  // @purity semi-pure-mutable
  function helloFields() {
    const { count, names } = watchers.shown();
    return { boardId: currentId, title: catalog.get(currentId).title, lineHeight: lineHeight(), watchers: { count, names: [...names] } };
  }

  const hub = createBoardHub({
    elements,
    files,
    events: { emit },
    clock,
    jobTimeoutMs: config.jobTimeoutMs,
    gapPx: config.answerGapPx,
    indentPx: config.answerIndentPx,
    idleStopAtMs: () => idle.warningStopAtMs(),
    joinTargets: joinTargetsNow,
    lineHeightOf: lineHeight,
    overlapsOf: overlapIdsOf,
    helloFields,
    onBoardChanged: noteBoardChange,
    // Why: Claude's own Answers are not news for Claude (FR-440).
    onAnswerWritten: takeIntoBaseline,
    applyOperation: applyJobResult,
    onFilesAdded: saveFiles,
  });

  // Section: the Board, its Baseline, and the files

  // @purity non-pure
  function noteBoardChange(changed) {
    isBoardDirty = true;
    isTickNeeded = true;
    const nowMs = clock.now();
    for (const element of changed) if (!firstSeenMs.has(element.id)) firstSeenMs.set(element.id, nowMs);
  }

  // Spec: IMPS-82
  // @purity non-pure
  function saveFiles(added) {
    for (const file of added) {
      try {
        fileStore.write(file);
      } catch (error) {
        emitSaveFailed(error);
      }
    }
  }

  // @purity non-pure
  function writeBaseline() {
    isBaselineDirty = true;
    isTickNeeded = true;
    try {
      saveBaseline(pathsOf().baseline, [...baseline.values()]);
      isBaselineDirty = false;
      return true;
    } catch (error) {
      emitSaveFailed(error);
      return false;
    }
  }

  // Summary: takeIntoBaseline shall put Claude's own work into the Baseline at once, so Send does not list it.
  // Spec: FR-092, FR-440
  // @purity non-pure
  function takeIntoBaseline(list) {
    for (const element of list) {
      if (element.isDeleted) baseline.delete(element.id);
      else baseline.set(element.id, summarize(element));
    }
    writeBaseline();
  }

  // Summary: takeMovesIntoBaseline shall put each move that no Person made into the Baseline; the file follows with the next save.
  // Spec: FR-312, FR-616
  // Why: `moves` is a list of `{before, after}` Elements.
  // @purity non-pure
  function takeMovesIntoBaseline(moves) {
    for (const { before, after } of moves) {
      const base = baseline.get(after.id);
      if (!base) continue;
      baseline.set(after.id, movedSummary(base, summarize(before), summarize(after)));
      isBaselineDirty = true;
      isTickNeeded = true;
    }
  }

  // Summary: applyOperationElements shall write the Snapshot, then merge `list` into the Board and the Baseline.
  // Spec: FR-092, IMPS-143, FR-106
  // Why: It returns the Elements that changed the Board. A Snapshot that fails throws SnapshotFailed, and nothing changes.
  // Why: `merge(fresh)` puts them on the Board: through the hub for every Page, or alone for a Job result, which the hub sends itself.
  // @purity non-pure
  function applyOperationElements(opId, kind, list, merge) {
    const fresh = list.filter((element) => isNewer(element, elements.get(element.id)));
    if (fresh.length === 0) return [];
    operationLog.record({ opId, kind, atMs: clock.now(), boardBefore: [...elements.values()], changed: changedList(fresh) });
    const changed = merge(fresh);
    takeIntoBaseline(changed);
    return changed;
  }

  // @purity non-pure
  function mergeAlone(list) {
    return mergeElements(elements, list);
  }

  // Section: the results of Jobs

  // @purity non-pure
  function refuseFile(fileId, reason) {
    emit({ event: "FileRejected", id: String(fileId).slice(0, 128), reason });
    throw new AppError("JobFailed", 502, `the image was refused: ${reason}`);
  }

  // Summary: checkedJobFiles shall return the new image files that the Elements of a Job need, each one checked.
  // Spec: IMPS-118, IMPS-401, IMPS-403
  // @purity non-pure
  function checkedJobFiles(added, list) {
    const neededIds = new Set(added.filter((element) => element.type === "image").map((element) => element.fileId));
    const checkedFiles = [];
    for (const fileId of neededIds) {
      if (files.has(fileId)) continue;
      const checked = checkFile((Array.isArray(list) ? list : []).find((candidate) => candidate && candidate.id === fileId));
      if (!checked.file) refuseFile(fileId, checked.reason);
      checkedFiles.push(checked.file);
    }
    const [unfit] = addFiles(new Map(files), checkedFiles).rejected;
    if (unfit) refuseFile(unfit.id, unfit.reason);
    return checkedFiles;
  }

  // Summary: growthAfterEdit shall plan the growth of the tables whose cell texts the edit changed.
  // Spec: IMPS-221, IMPS-222, FR-614, ADR-015
  // Why: The plan runs on a copy that has the result in it, because the Leader measured the new texts.
  // @purity semi-pure-mutable
  function growthAfterEdit(job, list) {
    const cellIds = new Set(job.changes
      .filter((change) => cellIdParts(change.id) && TEXT_SIZE_FIELDS.some((field) => field in change))
      .map((change) => change.id));
    if (cellIds.size === 0) return { changed: [], skipped: [] };
    const copy = new Map(elements);
    mergeElements(copy, list);
    const textBoxes = new Map();
    for (const element of list) {
      if (cellIds.has(element.id)) textBoxes.set(element.id, { width: element.width, height: element.height });
    }
    return planTableGrowth(copy, textBoxes, { nowMs: clock.now(), nonce });
  }

  // Summary: applyEditResult shall apply an edit and the growth of its tables as one Operation.
  // Spec: IMPS-132, IMPS-121, IMPS-223, FR-942, FR-943
  // Why: An Element in both lists is written once, with the state of the growth. `ids` names the edited Elements only.
  // @purity non-pure
  function applyEditResult(job, reply) {
    const list = filterEditResult(reply.elements, elements, job.changes.map((change) => change.id));
    const growth = growthAfterEdit(job, list);
    const grownIds = new Set(growth.changed.map((element) => element.id));
    const all = [...list.filter((element) => !grownIds.has(element.id)), ...growth.changed];
    const changed = applyOperationElements(job.opId, "edit", all, mergeAlone);
    const editedIds = new Set(list.map((element) => element.id));
    const result = {
      opId: changed.length > 0 ? job.opId : null,
      ids: changed.map((element) => element.id).filter((elementId) => editedIds.has(elementId)),
    };
    const reasons = new Set(growth.skipped.map((entry) => entry.reason));
    if (reasons.size > 0) result.tableResizeSkipped = [...reasons].join(",");
    return { changed, result, serverChanged: changed.filter((element) => grownIds.has(element.id)) };
  }

  // Spec: IMPS-404, IMPS-405
  // @purity semi-pure-mutable
  function checkPlacedImport(added, jobFiles) {
    if (added.length !== 1 || added[0].type !== "image") throw new AppError("JobFailed", 502, "the page did not place one image");
    const { fileId } = added[0];
    const file = jobFiles.find((each) => each.id === fileId) || files.get(fileId);
    if (!isPlacedFileId(fileId, file.dataURL)) throw new AppError("JobFailed", 502, "the file id of the placed image is wrong");
  }

  // Summary: storeLink shall keep the link of an import to its original file.
  // Spec: IMPS-548, IMPS-537, FR-866
  // Why: The picture is on the Board already, so a link that cannot be written only means that an export keeps the PNG.
  // @purity non-pure
  function storeLink(fileId, link) {
    if (!link) return;
    try {
      svgLinks.add(fileId, link);
    } catch (error) {
      emitSaveFailed(error);
    }
  }

  // Summary: applyJobResult shall check the result of an Operation Job, write the Snapshot, and merge the result into the Board.
  // Spec: IMPS-85, IMPS-103, FR-095, IMPS-238, IMPS-230, FR-625, IMPS-236
  // @purity non-pure
  function applyJobResult(job, reply) {
    if (job.kind === "edit") return applyEditResult(job, reply);
    const { added, targets } = filterDrawResult(
      reply.elements, elements, job.boardTargets || [], job.kind !== "draw", job.figure, job.mermaidKind || null,
    );
    const jobFiles = job.kind === "draw" ? [] : checkedJobFiles(added, reply.files);
    if (job.kind === "import") checkPlacedImport(added, jobFiles);
    const changed = applyOperationElements(job.opId, job.kind, [...added, ...targets], mergeAlone);
    const addedIds = added.map((element) => element.id);
    let ids = addedIds;
    if (job.kind === "draw") {
      // Why: One ID per Skeleton, in order; the Page tells the IDs of the Skeletons without an id.
      const fromPage = Array.isArray(reply.ids) && reply.ids.length === job.elements.length ? reply.ids : null;
      ids = job.elements.map((skeleton, index) => skeleton.id || (fromPage ? String(fromPage[index]) : null));
    }
    const result = { opId: changed.length > 0 ? job.opId : null, figure: job.figure, ids, count: added.length, ...boxOf(added) };
    if (job.kind === "mermaid") result.image = added.some((element) => element.type === "image");
    const overlaps = overlapIdsOf(addedIds);
    if (overlaps.length > 0) result.overlaps = overlaps;
    if (job.kind === "import") storeLink(added[0].fileId, job.link);
    return { changed, result, files: jobFiles };
  }

  // Section: areas and pictures

  // Summary: resolveArea shall turn the area inputs of a tool into `{region, elementIds}`; `region` null is the whole Board.
  // Spec: IMPS-38, FR-256, FR-257, IMPS-43, IMPS-44, FR-620, IMPS-227, FR-622, FR-825, ADR-019
  // Why: This is the only place that reads `focusId`, `region`, `figure`, and `exclude`.
  // @purity semi-pure-mutable
  function resolveArea({ focusId = null, region = null, figure = null, exclude = null }) {
    const items = toItems(elements);
    const inside = (area) => items.filter((item) => overlapsRegion(boundsOf(item), area));
    let area = null;
    let chosen = items;
    if (region !== null) {
      if (!isRegion(region)) throw new AppError("InvalidRegion", 400, "region needs x and y, and width and height above 0");
      area = { x: region.x, y: region.y, width: region.width, height: region.height };
      chosen = inside(area);
    } else if (figure !== null) {
      const box = regionOfFigure(items, figure);
      if (!box) throw new AppError("UnknownFigure", 409, `no item of figure ${figure} is on the Board`, { figure });
      area = {
        x: box.x - EXPORT_FIGURE_MARGIN_PX, y: box.y - EXPORT_FIGURE_MARGIN_PX,
        width: box.width + 2 * EXPORT_FIGURE_MARGIN_PX, height: box.height + 2 * EXPORT_FIGURE_MARGIN_PX,
      };
      chosen = items.filter((item) => item.figure === figure);
    } else if (focusId !== null) {
      const focus = items.find((item) => item.id === focusId);
      if (!focus) throw new AppError("JobFailed", 502, `no item ${focusId} is on the Board`);
      area = regionAround(focus, items);
      chosen = inside(area);
    }
    const left = new Set(Array.isArray(exclude) ? exclude : []);
    // Why: A label goes with its container, as everywhere else.
    const elementIds = chosen.filter((item) => !left.has(item.id) && !left.has(item.containerId)).map((item) => item.id);
    return { region: area, elementIds };
  }

  // Spec: IMPS-38, IMPS-40, IMPS-41, IMPS-42
  // @purity non-pure
  async function shot({ focusId = null, region = null, scale = 1 } = {}) {
    hub.throwIfNoPage();
    const { png } = await hub.requestShot(resolveArea({ focusId, region }).region, scale).done;
    if (!isPng(png)) throw new AppError("JobFailed", 502, "the page did not send a PNG image");
    fs.mkdirSync(config.shotDir, { recursive: true });
    const filePath = path.join(config.shotDir, `shot-${currentId}-${clock.now()}.png`);
    fs.writeFileSync(filePath, Buffer.from(png, "base64"));
    return { path: filePath };
  }

  // Summary: exportArea shall return the picture of the chosen Items, with the links to the original SVG files for `svg`.
  // Spec: FR-275, FR-825, IMPS-386, IMPS-426
  // @purity non-pure
  async function exportArea({ format, region = null, figure = null, exclude = null, scale = 1 } = {}) {
    if (!EXPORT_FORMATS.includes(format)) throw new AppError("InvalidFormat", 400, "format must be png or svg");
    if (!Number.isFinite(scale) || scale < 1 || scale > EXPORT_MAX_SCALE) {
      throw new AppError("InvalidScale", 400, `scale must be a number from 1 to ${EXPORT_MAX_SCALE}`);
    }
    hub.throwIfNoPage();
    const area = resolveArea({ region, figure, exclude });
    const fileIds = area.elementIds.map((elementId) => elements.get(elementId).fileId).filter(Boolean);
    const { png, svg } = await hub.requestExport({ format, ...area, scale }).done;
    if (format === "svg") {
      if (svg === "") throw new AppError("JobFailed", 502, "the page did not send an SVG image");
      return { svg, links: svgLinks.of(fileIds) };
    }
    const size = pngSizeOf(png);
    if (!size) throw new AppError("JobFailed", 502, "the page did not send a PNG image");
    return { png, ...size };
  }

  // Section: Sends

  // @purity semi-pure-mutable
  function unsentDiff() {
    return unsentDiffOf({ baseline, current: summarizeBoard(elements.values()), firstSeenMs, editingIds: hub.editingIds() });
  }

  // @purity semi-pure-mutable
  function unsentCount() {
    return autoSend ? 0 : countOf(unsentDiff());
  }

  // Summary: keepSend shall add one Send to `sends.json`; a write that fails still counts the Send.
  // Spec: IMPS-336, IMPS-73, IMPS-74
  // @purity non-pure
  function keepSend(event) {
    try {
      sentLog.append(event);
    } catch (error) {
      emitSaveFailed(error);
    }
  }

  // Spec: IMPS-75, IMPS-318
  // @purity non-pure
  function tellUnmatched(messages) {
    const names = watchers.unmatchedOf([...new Set(messages.flatMap((message) => message.to || []))]);
    if (names.length > 0) hub.sendUnmatched(names);
  }

  // Summary: moveBaseline shall make the Board the new Baseline, except the texts that someone is still typing.
  // Spec: IMPS-69, FR-925
  // @purity non-pure
  function moveBaseline() {
    const next = summarizeBoard(elements.values());
    for (const editingId of hub.editingIds()) {
      if (baseline.has(editingId)) next.set(editingId, baseline.get(editingId));
      else next.delete(editingId);
    }
    baseline = next;
    writeBaseline();
  }

  // Summary: sendChanges shall send every change since the last Send as one MessagesSent.
  // Spec: IMPS-68, IMPS-69, IMPS-70, IMPS-318
  // Why: The Event and the kept Send get one `atMs`, so `read_messages atMs=N` finds what the watch line tells.
  // @purity non-pure
  function sendChanges() {
    const diff = unsentDiff();
    const sent = countOf(diff);
    if (sent > 0) {
      const event = { ...toSentEvent(diff), atMs: clock.now() };
      keepSend(event);
      emit(event);
      tellUnmatched(event.messages);
    }
    moveBaseline();
    hub.setInbox(0, autoSend);
    return { sent };
  }

  // Summary: sendSettled shall send each Message that is Settled, and keep the Messages of one tick as one Send.
  // Spec: FR-011, FR-012, FR-016, FR-074, IMPS-73, IMPS-74, IMPS-75, FR-737, FR-960
  // @purity non-pure
  function sendSettled() {
    const atMs = clock.now();
    const result = trackMessages(trackerState, { items: messageItems(), editingIds: hub.editingIds() }, atMs, config.settleMs);
    trackerState = result.trackerState;
    const messages = [];
    const messageEvents = result.messageEvents.map(({ event, ...fields }) => {
      // @purity non-pure
      if (typeof fields.text !== "string") return { event, ...fields, atMs };
      const { to } = parseAddress(fields.text);
      const message = to.length > 0 ? { ...fields, to: [...to] } : fields;
      messages.push(message);
      return { event, ...message, atMs };
    });
    if (messages.length > 0) keepSend({ event: "MessagesSent", messages, changes: [], atMs });
    for (const event of messageEvents) emit(event);
    tellUnmatched(messages);
  }

  // Summary: setAutoSend shall turn the automatic sending on or off for every Page of the Board.
  // Spec: FR-074, FR-437, FR-438, FR-925
  // @purity non-pure
  function setAutoSend(isOn) {
    if (isOn === autoSend) return;
    if (isOn) {
      sendChanges();
      trackerState = createTrackerState(messageItems(), clock.now());
    } else {
      moveBaseline();
    }
    autoSend = isOn;
    hub.setInbox(unsentCount(), autoSend);
  }

  // Summary: growEditedTables shall grow each table in which a Person changed a cell text and types no more.
  // Spec: FR-188, FR-616, FR-617
  // Why: It is a Server change and no Operation, so an undo of Claude's work does not take it back.
  // @purity non-pure
  function growEditedTables() {
    if (pendingCellIds.size === 0) return;
    const editingIds = [...hub.editingIds()];
    const textBoxes = new Map();
    for (const cellId of [...pendingCellIds]) {
      const { prefix } = cellIdParts(cellId);
      if (editingIds.some((editingId) => editingId.startsWith(`${prefix}-`))) continue;
      pendingCellIds.delete(cellId);
      const element = elements.get(cellId);
      if (element && !element.isDeleted) textBoxes.set(cellId, { width: element.width, height: element.height });
    }
    if (textBoxes.size === 0) return;
    const boardBefore = new Map(elements);
    const changed = hub.applyServerChanges(planTableGrowth(elements, textBoxes, { nowMs: clock.now(), nonce }).changed);
    takeMovesIntoBaseline(changed.map((element) => ({ before: boardBefore.get(element.id), after: element })));
  }

  // Summary: tick shall do the work that waits for time: the table growth, the Send button, and the automatic sending.
  // Spec: IMPS-17, IMPS-65
  // @purity non-pure
  function tick() {
    growEditedTables();
    const editingKey = [...hub.editingIds()].sort().join("\n");
    const isChanged = isTickNeeded || editingKey !== lastEditingKey;
    if (!isChanged && !(autoSend && hasPendingMessages(trackerState))) return;
    isTickNeeded = false;
    lastEditingKey = editingKey;
    if (autoSend) sendSettled();
    else hub.setInbox(unsentCount(), autoSend);
  }

  // Section: saving, timers, and the end of the session

  // Summary: saveChanges shall write `board.json` and `baseline.json` when they changed, and report false when a write failed.
  // Spec: IMPS-414, IMPS-415
  // @purity non-pure
  function saveChanges() {
    let isSaved = true;
    if (isBoardDirty) {
      try {
        saveBoard(pathsOf().board, [...elements.values()]);
        isBoardDirty = false;
      } catch (error) {
        emitSaveFailed(error);
        isSaved = false;
      }
    }
    if (isBaselineDirty && !writeBaseline()) isSaved = false;
    return isSaved;
  }

  // Summary: saveAll shall write `board.json`, `baseline.json`, `sends.json`, and `meta.json`, and report false when a write failed.
  // Spec: FR-570, IMPS-333
  // @purity non-pure
  function saveAll() {
    const isSaved = saveChanges();
    try {
      sentLog.flush();
      catalog.update(currentId, { lastUsedMs: lastTouchMs });
      return isSaved;
    } catch (error) {
      emitSaveFailed(error);
      return false;
    }
  }

  // Summary: exportBoard shall write the Board as an `.excalidraw` file into `exports/` and return its path, or null.
  // Spec: FR-161
  // @purity non-pure
  function exportBoard() {
    try {
      const folder = pathsOf().exports;
      fs.mkdirSync(folder, { recursive: true });
      const filePath = path.join(folder, exportFileName(new Date(clock.now())));
      writeFileAtomic(filePath, JSON.stringify(toExcalidrawFile(elements, files)));
      return filePath;
    } catch (error) {
      emit({ event: "SaveFailed", message: `cannot export the board: ${messageOf(error)}` });
      return null;
    }
  }

  // @purity non-pure
  function startTimers() {
    tickTimer = clock.setInterval(tick, config.tickMs);
    saveTimer = clock.setInterval(saveChanges, config.saveMs);
    idle.touch();
    watchers.resume();
  }

  // @purity non-pure
  function stopTimers() {
    clock.clearInterval(tickTimer);
    clock.clearInterval(saveTimer);
    idle.stop();
    watchers.pause();
  }

  // Summary: unload shall run the steps 1 to 7 of the order of an unload (4.5) and return true, or return false and stay loaded.
  // Spec: FR-161, FR-162, FR-570, FR-571, IMPS-304, IMPS-324
  // Why: `isSaveNeeded` is false for a delete with a yes, because a Board that cannot be saved must still be deletable.
  // Why: A stopped IdleTimer is final, so a Board that stays loaded gets a new one, and its Pages lose an old warning.
  // @purity non-pure
  function unload(reason, { isSaveNeeded = true } = {}) {
    stopTimers();
    hub.rejectJobs("BoardStopped");
    const detail = { reason };
    if (reason === "idle") {
      detail.idleMinutes = Math.round(idleMs / 60000);
      const exportPath = exportBoard();
      if (exportPath !== null) detail.exportPath = exportPath;
    }
    if (!saveAll() && isSaveNeeded) {
      idle = newIdleTimer();
      hub.setIdleWarning(null);
      startTimers();
      return false;
    }
    isClosed = true;
    hub.bye(reason);
    // Why: The Event gives the line, so the Watchers get the same text and time as `server.log`.
    watchers.endAll(emit({ event: "BoardUnloaded", ...detail }));
    return true;
  }

  // Summary: closeForStop shall end the session for a stop of the Server: reject the Jobs, say bye, save.
  // Spec: IMPS-5, IMPS-6, IMPS-7
  // Why: A save that fails sends SaveFailed and the Server still stops; the watch streams end later, with ServerStopped.
  // @purity non-pure
  function closeForStop() {
    stopTimers();
    hub.rejectJobs("Stopping");
    hub.bye("stopped");
    saveAll();
    isClosed = true;
  }

  // Section: the Operations

  // @purity non-pure
  function runJob(job) {
    return hub.queueOperation(job, operationLog.reserveOpId).done;
  }

  // Spec: IMPS-84, IMPS-85, FR-921
  // @purity non-pure
  async function draw(body) {
    const { skeletons, at, boardTargets, reused } = checkDraw(body, elements, config.maxTextChars);
    return runJob({ kind: "draw", elements: skeletons, at, boardTargets, reused, isTable: body.isTable === true });
  }

  // Spec: IMPS-102, IMPS-236
  // @purity non-pure
  async function mermaid(body) {
    const { source, at, kind } = checkMermaid(body);
    return runJob({ kind: "mermaid", source, at, mermaidKind: kind });
  }

  // Spec: IMPS-120, IMPS-219, FR-261
  // @purity non-pure
  async function edit(body) {
    const changes = checkEdit(body, elements, hub.editingIds(), config.maxTextChars);
    return runJob({ kind: "edit", changes: wrappedCellChanges(changes, elements) });
  }

  // Summary: importImage shall place one picture through the Leader; the link to the original stays on the Server.
  // Spec: FR-278, IMPS-402
  // @purity non-pure
  async function importImage({ mimeType, dataUrl, at, link = null } = {}) {
    if (!IMPORT_TYPES.includes(mimeType) || typeof dataUrl !== "string" || !dataUrl.startsWith(`data:${mimeType};base64,`)) {
      throw new AppError("InvalidSource", 400, "give a PNG or an SVG as a base64 data URL of its mimeType");
    }
    const { opId, figure, ids, x, y, width, height } = await runJob({ kind: "import", mimeType, dataUrl, at: pointOf(at), link });
    return { opId, figure, ids, x, y, width, height };
  }

  // Summary: applyServerOperation shall apply an Operation that needs no Page and send its Event.
  // Spec: FR-106, FR-518
  // @purity non-pure
  function applyServerOperation(opId, kind, list, count, sendFiles = () => {}) {
    try {
      applyOperationElements(opId, kind, list, (fresh) => {
        // @purity non-pure
        sendFiles();
        return hub.applyServerChanges(fresh);
      });
    } catch (error) {
      emit({ event: "OperationFailed", kind, jobId: null, error: error.code || "Internal", message: messageOf(error) });
      throw error;
    }
    emit({ event: "OperationApplied", opId, kind, count });
  }

  // Spec: IMPS-135, IMPS-137, IMPS-138, IMPS-142, FR-261, FR-932
  // @purity non-pure
  function deleteItems(body) {
    const plan = planDelete(elements, checkDeleteBody(body), hub.editingIds(), clock.now(), nonce);
    if (plan.changed.length === 0) return { opId: null, ids: [], count: 0 };
    const opId = operationLog.reserveOpId();
    applyServerOperation(opId, "delete", plan.changed, plan.count);
    return { opId, ids: plan.ids, count: plan.count };
  }

  // Spec: IMPS-145, IMPS-146, IMPS-147, IMPS-148, IMPS-149, IMPS-150, FR-512, FR-933
  // @purity non-pure
  function undo(body) {
    const isForced = Boolean(body && body.force === true);
    const plan = operationLog.planLastUndo(elements, isForced, clock.now(), nonce);
    takeIntoBaseline(hub.applyServerChanges(plan.restored));
    const { opId, kind } = plan.operation;
    operationLog.forget(opId, plan.rebase);
    emit({ event: "OperationUndone", opId, kind, restored: plan.restoredCount, forced: plan.forced });
    return { opId, kind, restored: plan.restoredCount };
  }

  // Summary: load shall add the Elements of an `.excalidraw` file as one Operation, with no Page.
  // Spec: IMPS-381, FR-979, FR-815, IMPS-382, FR-980, IMPS-383, IMPS-384
  // Why: A picture that does not fit into the limit of the Board leaves the list and counts in `dropped`.
  // Why: The Pages get the files before the Elements, so no Page shows an empty picture.
  // @purity non-pure
  function load({ file, at } = {}) {
    const wanted = pointOf(at);
    const parsed = parseExcalidrawFile(file);
    const rejectedIds = new Set(addFiles(new Map(files), parsed.files).rejected.map((bad) => bad.id));
    const kept = parsed.elements.filter((element) => element.type !== "image" || !rejectedIds.has(element.fileId));
    const dropped = parsed.dropped + parsed.elements.length - kept.length;
    const items = toItems(elements);
    const ownIds = new Set(items.filter((item) => item.byClaude).map((item) => item.id));
    const origin = chooseOrigin(items, wanted, ownIds, config.answerIndentPx);
    if (kept.length === 0) return { opId: null, figure: null, count: 0, dropped, x: origin.x, y: origin.y, width: 0, height: 0 };
    const opId = operationLog.reserveOpId();
    const figure = `fig-${opId}`;
    const keptFiles = parsed.files.filter((each) => !rejectedIds.has(each.id));
    const plan = planLoad({ elements: kept, files: keptFiles, dropped }, origin, {
      nowMs: clock.now(), nonce, newId, figureId: figure, boardIds: [...elements.keys()], topIndex: highestIndexOf(elements),
    });
    applyServerOperation(opId, "load", plan.elements, plan.elements.length, () => hub.receiveFiles(null, plan.files));
    return { opId, figure, count: plan.elements.length, dropped, ...plan.box };
  }

  // Section: the Pages and the Watchers

  // Summary: receiveElements shall merge the Elements of a Page, and note the cell texts and the label fits among them.
  // Spec: IMPS-19, FR-188, FR-312
  // @purity non-pure
  function receiveElements(pageId, list, editingId) {
    const known = new Map();
    for (const element of Array.isArray(list) ? list : []) {
      if (element && elements.has(element.id)) known.set(element.id, elements.get(element.id));
    }
    const count = hub.receiveElements(pageId, list, editingId);
    const fits = [];
    for (const [elementId, before] of known) {
      const after = elements.get(elementId);
      if (after === before || after.type !== "text") continue;
      if (isLabelFit(before, after)) fits.push({ before, after });
      if (cellIdParts(elementId) && TEXT_SIZE_FIELDS.some((field) => after[field] !== before[field])) pendingCellIds.add(elementId);
    }
    takeMovesIntoBaseline(fits);
    return count;
  }

  // Spec: FR-223, IMPS-299
  // Why: The session writes the last line and ends the stream; `writeLine` gets a line with no line end.
  // @purity non-pure
  function openWatch(asked, sessionKey, writeLine, endStream) {
    if (!isWatcherName(asked)) {
      throw new AppError("InvalidWatcherName", 400, "a watcher name has 1 to 32 characters, with no space and no >");
    }
    return watchers.join(asked, sessionKey, writeLine, endStream);
  }

  // Spec: FR-726
  // Why: `loaded` tells a Loaded Board from the stored view of an Unloaded one.
  // @purity semi-pure-mutable
  function status() {
    return {
      id: currentId,
      title: catalog.get(currentId).title,
      loaded: true,
      lan: config.lan,
      pageCount: hub.pageCount(),
      watchers: watchers.view(),
      queueLength: hub.queueLength(),
      signal: hub.signal(),
      autoSend,
      unsent: unsentCount(),
      itemCount: toItems(elements).length,
      undoCount: operationLog.count(),
    };
  }

  // Summary: whileOpen shall refuse a call to a session that the Host has closed.
  // Spec: IMPS-291
  // Why: A route that waited for its body may hold a session that went away in between (11.2 of the architecture).
  // @purity pure
  function whileOpen(run) {
    return (...args) => {
      // @purity non-pure
      if (isClosed) throw new AppError("BoardStopped", 409, "the board is not loaded; open it first");
      return run(...args);
    };
  }

  // Why: The part from `relocate` on belongs to the Host; the HTTP adapters do not call it.
  const session = Object.freeze({
    say: whileOpen(({ text, at = null, answeredId = null }) => hub.queueAnswer(text, at, answeredId)),
    draw: whileOpen(draw),
    mermaid: whileOpen(mermaid),
    edit: whileOpen(edit),
    deleteItems: whileOpen(deleteItems),
    undo: whileOpen(undo),
    shot: whileOpen(shot),
    exportArea: whileOpen(exportArea),
    importImage: whileOpen(importImage),
    load: whileOpen(load),
    setSignal: whileOpen((state) => hub.setSignal(state)),
    status,
    items: () => ({ items: toItems(elements), pageCount: hub.pageCount() }),
    excalidrawFile: () => toExcalidrawFile(elements, files),
    sends: (query) => sentReplyOf(sentLog, query),
    sendCount: () => sentLog.sendCount(),
    addPage: whileOpen((pageId, send, isVisible, close) => hub.addPage(pageId, send, isVisible, close)),
    receiveElements: whileOpen(receiveElements),
    receiveFiles: whileOpen((pageId, list) => hub.receiveFiles(pageId, list)),
    finishJob: whileOpen((pageId, reply) => hub.finishJob(pageId, reply)),
    setVisible: whileOpen((pageId, isVisible) => hub.setVisible(pageId, isVisible)),
    send: whileOpen(() => sendChanges()),
    setAutoSend: whileOpen(setAutoSend),
    // Spec: IMPS-200
    // @purity non-pure
    touch() {
      if (isClosed) return;
      lastTouchMs = clock.now();
      idle.touch();
    },
    openWatch: whileOpen(openWatch),
    get id() {
      return currentId;
    },
    get isClosed() {
      return isClosed;
    },
    // Summary: relocate shall give the session the new ID of its Board, and tell the Pages and the Watchers.
    // Spec: IMPS-275, IMPS-276
    // Why: Every store reads its paths by the current ID, so nothing else changes.
    // @purity non-pure
    relocate(nextId) {
      const oldId = currentId;
      currentId = nextId;
      hub.sendMoved(nextId);
      emit({ event: "BoardRenamed", oldBoard: oldId });
    },
    start: startTimers,
    saveAll,
    unload,
    closeForStop,
    endWatch: (line) => watchers.endAll(line),
    sendLineHeight: (value) => hub.sendLineHeight(value),
    watchers: () => watchers.view(),
    nameOfSession: (sessionKey) => watchers.nameOfSession(sessionKey),
    pageCount: () => hub.pageCount(),
    lastTouchMs: () => lastTouchMs,
    lineHeight,
    imageChars: () => totalChars(files),
  });
  return session;
}

// Summary: createStoredView shall read one Unloaded Board from its files, and load nothing.
// Spec: FR-245, FR-774, FR-775, FR-776
// Why: A file that cannot be read is kept aside as at a load, so its warning goes out here.
// @purity non-pure
function createStoredView({ id, catalog, config, events, clock }) {
  const pathsOf = () => catalog.pathsOf(id);

  // @purity non-pure
  function warn(message) {
    events.forBoard(id).emit({ event: "BoardWarning", message });
  }

  // @purity non-pure
  function readElements() {
    const loaded = loadBoard(pathsOf().board, clock.now());
    if (loaded.warning) warn(loaded.warning);
    return elementMapOf(loaded.elements, clock.now());
  }

  // Why: The names are counted, because reading up to 20 whole Boards only for a number is slow.
  // @purity semi-pure-mutable
  function undoCount() {
    try {
      return Math.min(config.undoDepth, fs.readdirSync(pathsOf().snapshots).filter((name) => SNAPSHOT_FILE_NAME.test(name)).length);
    } catch (error) {
      return 0;
    }
  }

  return Object.freeze({
    // @purity non-pure
    status() {
      const elements = readElements();
      const current = summarizeBoard(elements.values());
      const baseline = baselineMapOf(loadBaseline(pathsOf().baseline), current);
      return {
        id,
        title: catalog.get(id).title,
        loaded: false,
        lan: config.lan,
        pageCount: 0,
        watchers: { count: 0, names: [] },
        queueLength: 0,
        signal: "none",
        autoSend: false,
        unsent: countOf(unsentDiffOf({ baseline, current, firstSeenMs: new Map(), editingIds: new Set() })),
        itemCount: toItems(elements).length,
        undoCount: undoCount(),
      };
    },
    // @purity non-pure
    sends(query) {
      const sentLog = createSentLog(pathsOf, clock.now);
      for (const message of sentLog.takeWarnings()) warn(message);
      return sentReplyOf(sentLog, query);
    },
    // @purity non-pure
    excalidrawFile() {
      const files = new Map();
      addFiles(files, createFileStore(pathsOf).readAll());
      return toExcalidrawFile(readElements(), files);
    },
  });
}

module.exports = { EXPORT_FIGURE_MARGIN_PX, createBoardSession, createStoredView, linksOf };

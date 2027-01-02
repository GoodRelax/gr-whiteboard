"use strict";

// Summary: RunOperations (Use Case) runs the Operations of Claude on one Loaded Board and merges their results.
// Spec: IMPS-84, IMPS-85, FR-092, FR-106
// Why: An Operation with a Page runs as a Job of HandOutJobs; delete, undo, and load need no Page and run here at once.

const { AppError } = require("./app-error");
const { arrangePlan, parsedArrangeRequest } = require("./arrange-plan");
const { addFiles, parsedImageFile } = require("./board-files");
const { planDelete, changedList, boxOf, chooseOrigin, filterDrawResult, filterEditResult, detachedArrowPatchesOf } = require("./operation-plans");
const { CLAUDE_MARK, FRAMEWORK_MARK, bumpedElement, isNewer, newerElements, putElements, toItems } = require("./board-store");
const { messageOf } = require("./keep-board-on-disk");
const { highestIndexOf, planLoad } = require("./excalidraw-file-load-plan");
const { parsedDrawRequest, parsedMermaidRequest, parsedEditRequest, parsedDeleteRequest } = require("./operation-request-rules");
const { TEXT_SIZE_FIELDS } = require("./receive-page-changes");
const { overlapsOf } = require("./region");
const { cellIdParts, planTableGrowth, wrappedCellChanges } = require("./table-grid");

const IMPORT_TYPES = Object.freeze(["image/png", "image/svg+xml"]);
// Spec: FR-1131 (5.1 undoReplyMaxIdCount)
const UNDO_REPLY_MAX_ID_COUNT = 10;

// Spec: IMPS-238
// @purity semi-pure-mutable
function overlapIdsOf(elements, ids) {
  const items = toItems(elements);
  const added = new Set(ids);
  return [...overlapsOf(items.filter((item) => added.has(item.id)), items)];
}

// Summary: createRunOperations shall return the Operations of one Loaded Board.
// Why: `sendPersonChanges` takes the work of Claude into the Baseline, and `keepBoardOnDisk` saves it; `nonce()` and `newId()` are passed in, so
// tests can fix them. `operationLog` is KeepOperationLog of the Board.
// Why: The ports `excalidrawFormat.parseExcalidrawFile(scene)` (excalidraw-file-codec.js) and `isPlacedFileId(fileId, dataUrl)`
// (svg-links.js) come from the wiring (board-server-ports.js), so this Use Case imports no Adapter.
// @purity non-pure
function createRunOperations({
  elements, files, syncPages, handOutJobs, operationLog, sendPersonChanges, keepBoardOnDisk, emit, clock, nonce, newId, config,
  excalidrawFormat, isPlacedFileId,
}) {
  const boardItems = () => toItems(elements);

  // Summary: applyOperationElements shall write the Snapshot, then merge `list` into the Board and the Baseline.
  // Spec: FR-092, IMPS-143, FR-106
  // Why: It returns the Elements that changed the Board. A Snapshot that fails throws SnapshotFailed, and nothing changes.
  // Why: `merge(fresh)` puts them on the Board: through SyncPages for every Page, or alone for a Job result, which HandOutJobs sends
  // itself.
  // @purity non-pure
  function applyOperationElements(opId, opKind, list, merge) {
    const fresh = list.filter((element) => isNewer(element, elements.get(element.id)));
    if (fresh.length === 0) return [];
    operationLog.record({ opId, opKind, atMs: clock.now(), boardBefore: [...elements.values()], changedElements: changedList(fresh) });
    const before = new Map(fresh.map((element) => [element.id, elements.get(element.id)]));
    const changed = merge(fresh);
    sendPersonChanges.takeIntoBaseline(changed, before);
    return changed;
  }

  // @purity non-pure
  function mergeAlone(list) {
    const changed = newerElements(elements, list);
    putElements(elements, changed);
    return changed;
  }

  // Section: the results of Jobs

  // @purity non-pure
  function refuseFile(fileId, reason) {
    emit({ event: "FileRefused", fileId: String(fileId).slice(0, 128), reason });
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
      const checked = parsedImageFile((Array.isArray(list) ? list : []).find((candidate) => candidate && candidate.id === fileId));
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
    putElements(copy, newerElements(copy, list));
    const textBoxes = new Map();
    for (const element of list) {
      if (cellIds.has(element.id)) textBoxes.set(element.id, { width: element.width, height: element.height });
    }
    return planTableGrowth(copy, textBoxes, { nowMs: clock.now(), nonce });
  }

  // Summary: applyEditResult shall apply an edit and the growth of its tables as one Operation.
  // Spec: IMPS-132, IMPS-121, IMPS-223, IMPS-779, FR-942, FR-943
  // @purity non-pure
  function applyEditResult(job, reply) {
    const list = filterEditResult(reply.elements, elements, job.changes.map((change) => change.id));
    const editedById = new Map(newerElements(elements, list).map((element) => [element.id, element]));
    const growth = growthAfterEdit(job, [...editedById.values()]);
    const bindingPatches = detachedArrowPatchesOf(elements, editedById, job.changes);
    const serverChangedIds = new Set([...growth.changed.map((element) => element.id), ...bindingPatches.keys()]);
    const nextById = new Map([...editedById, ...growth.changed.map((element) => [element.id, element])]);
    const nowMs = bindingPatches.size > 0 ? clock.now() : undefined;
    for (const [id, patch] of bindingPatches) {
      nextById.set(id, bumpedElement(nextById.get(id) || elements.get(id), patch, nowMs, nonce()));
    }
    const changed = applyOperationElements(job.opId, "edit", [...nextById.values()], mergeAlone);
    // Spec: FR-484, FR-1288
    // Why: `opId` is absent when nothing changed (R3 Null Trap; `editReply` of the Control API).
    const result = {
      ...(changed.length > 0 ? { opId: job.opId } : {}),
      ids: changed.map((element) => element.id).filter((elementId) => editedById.has(elementId)),
    };
    const reasons = new Set(growth.skipped.map((entry) => entry.reason));
    if (reasons.size > 0) result.tableResizeSkipReason = [...reasons].join(",");
    return { changed, result, serverChanged: changed.filter((element) => serverChangedIds.has(element.id)) };
  }

  // Spec: IMPS-404, IMPS-405
  // @purity semi-pure-mutable
  function assertPlacedImport(added, jobFiles) {
    if (added.length !== 1 || added[0].type !== "image") throw new AppError("JobFailed", 502, "the page did not place one image");
    const { fileId } = added[0];
    const file = jobFiles.find((each) => each.id === fileId) || files.get(fileId);
    if (!isPlacedFileId(fileId, file.dataURL)) throw new AppError("JobFailed", 502, "the file id of the placed image is wrong");
  }

  // Summary: applyJobResult shall check the result of an Operation Job, write the Snapshot, and merge the result into the Board.
  // Spec: IMPS-85, IMPS-103, FR-095, IMPS-238, IMPS-230, FR-625, IMPS-236
  // @purity non-pure
  function applyJobResult(job, reply) {
    if (job.kind === "edit") return applyEditResult(job, reply);
    const { added, targets } = filterDrawResult(
      reply.elements, elements, job.boardTargets || [], job.kind !== "draw", job.figure, job.mermaidKind || null,
      job.isFramework ? FRAMEWORK_MARK : CLAUDE_MARK,
    );
    const jobFiles = job.kind === "draw" ? [] : checkedJobFiles(added, reply.files);
    if (job.kind === "import") assertPlacedImport(added, jobFiles);
    const changed = applyOperationElements(job.opId, job.kind, [...added, ...targets], mergeAlone);
    const addedIds = added.map((element) => element.id);
    let ids = addedIds;
    if (job.kind === "draw") {
      // Why: One ID per Skeleton, in order; the Page tells the IDs of the Skeletons without an id.
      const fromPage = Array.isArray(reply.ids) && reply.ids.length === job.elements.length ? reply.ids : null;
      ids = job.elements.map((skeleton, index) => skeleton.id || (fromPage ? String(fromPage[index]) : null));
    }
    // Why: `opId` is absent when nothing changed (R3 Null Trap).
    const result = { ...(changed.length > 0 ? { opId: job.opId } : {}), figure: job.figure, ids, elementCount: added.length, ...boxOf(added) };
    if (job.kind === "mermaid") result.isImage = added.some((element) => element.type === "image");
    const overlaps = overlapIdsOf(elements, addedIds);
    if (overlaps.length > 0) result.overlappedIds = overlaps;
    if (job.kind === "import") keepBoardOnDisk.storeLink(added[0].fileId, job.originalSvgFile);
    return { changed, result, files: jobFiles };
  }

  // Section: the Operations

  // @purity non-pure
  function runJob(job) {
    return handOutJobs.queueOperation(job, operationLog.reserveOpId).done;
  }

  // Spec: IMPS-84, IMPS-85, FR-921, IMPS-711
  // @purity non-pure
  async function draw(body) {
    const { skeletons, at, boardTargets, reused } = parsedDrawRequest(body, elements, config.maxTextChars);
    return runJob({ kind: "draw", elements: skeletons, at, boardTargets, reused, isTable: body.isTable === true, isFramework: body.isFramework === true });
  }

  // Spec: FR-264, IMPS-102, IMPS-236
  // @purity non-pure
  async function drawMermaid(body) {
    const { source, at, kind, drawStyle, font } = parsedMermaidRequest(body);
    return runJob({ kind: "mermaid", source, at, mermaidKind: kind, drawStyle, font });
  }

  // Spec: IMPS-120, IMPS-219, FR-261
  // @purity non-pure
  async function edit(body) {
    const changes = parsedEditRequest(body, elements, syncPages.editingIds(), config.maxTextChars);
    return runJob({ kind: "edit", changes: wrappedCellChanges(changes, elements) });
  }

  // Summary: arrange shall move the blocks of the Board into rows of the asked aspect ratio as one `edit` Operation.
  // Spec: FR-1127, FR-1128, IMPS-698, FR-1168, R-306
  // Why: The Server makes every Change, so the limit of 200 Changes of a request does not hold; one undo takes the whole move back.
  // @purity non-pure
  async function arrange(body) {
    const plan = arrangePlan(boardItems(), parsedArrangeRequest(body));
    if (plan.changes.length === 0) return { ids: [], ...plan.box };
    const changes = parsedEditRequest({ changes: plan.changes }, elements, syncPages.editingIds(), config.maxTextChars, Infinity);
    const result = await runJob({ kind: "edit", changes });
    return { ...result, ...plan.box };
  }

  // Summary: importImage shall place one picture through the Leader; the link to the original stays on the Server.
  // Spec: FR-278, IMPS-402
  // Why: `at` is the checked point of the request, or null.
  // @purity non-pure
  async function importImage({ mimeType, dataUrl, at = null, originalSvgFile = null } = {}) {
    if (!IMPORT_TYPES.includes(mimeType) || typeof dataUrl !== "string" || !dataUrl.startsWith(`data:${mimeType};base64,`)) {
      throw new AppError("InvalidSource", 400, "give a PNG or an SVG as a base64 data URL of its mimeType");
    }
    const { opId, figure, ids, x, y, width, height } = await runJob({ kind: "import", mimeType, dataUrl, at, originalSvgFile });
    return { ...(opId === undefined ? {} : { opId }), figure, ids, x, y, width, height };
  }

  // Summary: applyServerOperation shall apply an Operation that needs no Page and send its Event.
  // Spec: FR-106, FR-518
  // @purity non-pure
  function applyServerOperation(opId, opKind, list, elementCount, sendFiles = () => {}) {
    try {
      applyOperationElements(opId, opKind, list, (fresh) => {
        // @purity non-pure
        sendFiles();
        return syncPages.applyServerChanges(fresh);
      });
      keepBoardOnDisk.saveChanges();
    } catch (error) {
      // Why: An Operation with no Page has no Job, so the Event has no `jobId` (R3 Null Trap).
      emit({ event: "OperationFailed", opKind, errorCode: error.code || "Internal", problemText: messageOf(error) });
      throw error;
    }
    emit({ event: "OperationApplied", opId, opKind, elementCount });
  }

  // Spec: IMPS-135, IMPS-137, IMPS-138, IMPS-142, FR-261, FR-932
  // @purity non-pure
  function deleteItems(body) {
    const plan = planDelete(elements, parsedDeleteRequest(body), syncPages.editingIds(), clock.now(), nonce);
    if (plan.changed.length === 0) return { ids: [], deletedCount: 0 };
    const opId = operationLog.reserveOpId();
    applyServerOperation(opId, "delete", plan.changed, plan.count);
    return { opId, ids: plan.ids, deletedCount: plan.count };
  }

  // Spec: IMPS-145, IMPS-146, IMPS-147, IMPS-148, IMPS-149, IMPS-150, FR-512, FR-933, IMPS-692, FR-1131, FR-1132
  // @purity non-pure
  function undo(body) {
    const overridesConflict = Boolean(body && body.overridesConflict === true);
    const plan = operationLog.planLastUndo(elements, overridesConflict, clock.now(), nonce);
    const before = new Map(plan.restored.map((element) => [element.id, elements.get(element.id)]));
    sendPersonChanges.takeIntoBaseline(syncPages.applyServerChanges(plan.restored), before);
    keepBoardOnDisk.saveChanges();
    const { opId, opKind } = plan.operation;
    operationLog.forget(opId, plan.rebase);
    emit({ event: "OperationUndone", opId, opKind, restoredCount: plan.restoredCount, isConflictOverridden: plan.isConflictOverridden });
    // Why: `unlistedItemCount` stands only when `ids` leaves Items out (R-311, OMPV).
    const ids = plan.restoredIds.slice(0, UNDO_REPLY_MAX_ID_COUNT);
    const unlisted = plan.restoredIds.length - ids.length;
    return { opId, opKind, restoredCount: plan.restoredCount, ids, ...(unlisted > 0 ? { unlistedItemCount: unlisted } : {}), labelCount: plan.labelCount };
  }

  // Summary: loadExcalidraw shall add the Elements of an `.excalidraw` file as one Operation, with no Page.
  // Spec: IMPS-381, FR-979, FR-815, IMPS-382, FR-980, IMPS-383, IMPS-384
  // Why: A picture that does not fit into the limit of the Board leaves the list and counts in `droppedCount`.
  // Why: The Pages get the files before the Elements, so no Page shows an empty picture. `at` is the checked point, or null.
  // @purity non-pure
  function loadExcalidraw({ scene, at = null } = {}) {
    const wanted = at;
    const parsed = excalidrawFormat.parseExcalidrawFile(scene);
    const rejectedIds = new Set(addFiles(new Map(files), parsed.files).rejected.map((bad) => bad.id));
    const kept = parsed.elements.filter((element) => element.type !== "image" || !rejectedIds.has(element.fileId));
    const droppedCount = parsed.droppedCount + parsed.elements.length - kept.length;
    const items = boardItems();
    const ownIds = new Set(items.filter((item) => item.isByClaude).map((item) => item.id));
    const startPoint = chooseOrigin(items, wanted, ownIds, config.answerOutdentPx);
    if (kept.length === 0) return { elementCount: 0, droppedCount, x: startPoint.x, y: startPoint.y, width: 0, height: 0 };
    const opId = operationLog.reserveOpId();
    const figure = `fig-${opId}`;
    const keptFiles = parsed.files.filter((each) => !rejectedIds.has(each.id));
    const plan = planLoad({ elements: kept, files: keptFiles, droppedCount }, startPoint, {
      nowMs: clock.now(), nonce, newId, figureId: figure, boardIds: [...elements.keys()], topIndex: highestIndexOf(elements.values()),
    });
    applyServerOperation(opId, "load", plan.elements, plan.elements.length, () => syncPages.receiveFiles(null, plan.files));
    return { opId, figure, elementCount: plan.elements.length, droppedCount, ...plan.box };
  }

  return Object.freeze({ applyJobResult, draw, drawMermaid, edit, arrange, importImage, deleteItems, undo, loadExcalidraw });
}

module.exports = { createRunOperations, overlapIdsOf };

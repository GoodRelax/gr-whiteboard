// Summary: SceneSync (Framework) shall keep the scene of Excalidraw on this Page and the Board of the Board Server in step.
// Spec: FR-020, FR-083, FR-793, FR-1044, FR-1045, FR-1126, IMPS-20, IMPS-23, IMPS-24, IMPS-78, IMPS-363, IMPS-682
// Why: The decisions stand in the Entity modules change-sync.mjs and element-author.mjs; this module reads and writes the scene by them.

import { CaptureUpdateAction, newElementWith, reconcileElements, restoreElements } from "@excalidraw/excalidraw";
import { ANSWER_FONT_SIZE } from "./excalidraw-look.mjs";
import {
  ELEMENTS_BATCH_BYTES, FILES_BATCH_BYTES, MAX_REFUSED_TOLD, batchesOf, cleanedFieldsOf, elementChangeOf, isUnclean, isLayoutOnlyAt,
  openPlanOf, refusalPlanOf, refusedElementsText, refusedFilesText, tombstoneOf, vanishedOf,
} from "./change-sync.mjs";
import { isTallerOrWider } from "./edit-plan.mjs";
import { isAnswer, markedAsAnswer, newElementsToShowOf } from "./element-author.mjs";
import { hasPasteMark, withoutPasteMark } from "./scene-import.mjs";
import { loadFonts, measureAnswer } from "./text-measure.mjs";
import { TOAST_MS } from "./toast-presenter.mjs";

// Spec: IMPS-23, IMPS-24
const FLUSH_MS = 150;
const POST_RETRY_MS = 1000;

// Summary: createSceneSync shall return the commands that keep the scene and the Board of the Server in step, through the ports of the Page.
// Why: `ports` holds what other parts of the Page own: `getApi`, `isConnected`, `openStream`, `post`, `noteDebug`, `noteFailure`,
// `showToast`, `texts`, `isPointerDown`, `lastInputMs`, `isFirstStream`, `showNew`, and `randomNonce`.
// @purity non-pure
export function createSceneSync(ports) {
  // Why: `confirmedVersionById` has the version of each Element that needs no sending. `serverCopyById` has what the Server confirmed,
  // so a refused change can go back to it. `lastCopyById` has the last state on this Page (FR-793).
  const confirmedVersionById = new Map();
  const serverCopyById = new Map();
  const lastCopyById = new Map();
  // Why: `unsentElementById` has the changes that wait for a request, `sendingElementById` those of the running request.
  const unsentElementById = new Map();
  const sendingElementById = new Map();
  let editingId = null;
  let hasEditingChanged = false;
  let flushTimer = null;
  let flushChain = Promise.resolve(true);
  let boardLineHeight = 0;
  const lineHeightCheckedIds = new Set();
  const idsToClean = new Set();
  // Why: The ids of the Elements of a pasted or dropped figure, which go to the Server in a request of their own (IMPS-688).
  const pastedIds = new Set();

  // Why: What the Server did not take waits here until the Person lets the Item go (id -> reason).
  const refusedElementReasonById = new Map();
  const refusedFileReasonById = new Map();
  // Why: A picture that the Server refused once keeps its first reason, so a picture placed again gets the same words (fileId -> reason).
  const firstRefusalReasonByFileId = new Map();
  const partlyTakenIds = new Set();

  const serverFileIds = new Set();
  let fileSendChain = Promise.resolve();
  let filesRetryTimer = null;
  const settlingSinceMsById = new Map();

  // Section: Queries of the state of the sync

  // @purity semi-pure-mutable
  function isEditingText() {
    return editingId !== null;
  }

  // @purity semi-pure-mutable
  function isFileToSend(fileId) {
    return !serverFileIds.has(fileId) && !firstRefusalReasonByFileId.has(fileId);
  }

  // Summary: relatedIds shall return the ids with what is bound to them or what they are bound to: labels, arrows, the shapes at arrow ends.
  // @purity semi-pure-mutable
  function relatedIds(ids) {
    const related = new Set(ids);
    for (const element of ports.getApi().getSceneElementsIncludingDeleted()) {
      const startId = element.startBinding && element.startBinding.elementId;
      const endId = element.endBinding && element.endBinding.elementId;
      if (ids.has(element.containerId) || ids.has(startId) || ids.has(endId)) related.add(element.id);
      if (!ids.has(element.id)) continue;
      if (element.containerId) related.add(element.containerId);
      if (startId) related.add(startId);
      if (endId) related.add(endId);
      for (const bound of Array.isArray(element.boundElements) ? element.boundElements : []) related.add(bound.id);
    }
    return related;
  }

  // Section: Changes of the Person

  // @purity non-pure
  function scheduleFlush(delayMs) {
    if (flushTimer === null) flushTimer = setTimeout(flush, delayMs);
  }

  // Summary: flush shall send the waiting changes, and resolve to true when the Server has all of them.
  // Why: One request runs at a time, so the Server gets the changes in their order.
  // @purity non-pure
  function flush() {
    flushChain = flushChain.then(flushOnce, flushOnce);
    return flushChain;
  }

  // Spec: IMPS-23, IMPS-24, FR-964, FR-1122, FR-1123, IMPS-688
  // Why: While the Page is not connected, the changes wait; `streamOpened` sends them.
  // @purity non-pure
  async function flushOnce() {
    if (flushTimer !== null) clearTimeout(flushTimer);
    flushTimer = null;
    if (!ports.isConnected()) return false;
    if (unsentElementById.size === 0 && !hasEditingChanged) return true;
    const changes = [...unsentElementById.values()].map(withoutPasteMark);
    unsentElementById.clear();
    hasEditingChanged = false;
    for (const element of changes) {
      confirmedVersionById.set(element.id, element.version);
      sendingElementById.set(element.id, element);
    }
    const pastedParts = batchesOf(changes.filter((element) => pastedIds.has(element.id)), ELEMENTS_BATCH_BYTES);
    const otherParts = batchesOf(changes.filter((element) => !pastedIds.has(element.id)), ELEMENTS_BATCH_BYTES);
    const requests = [
      ...pastedParts.batches.map((batch) => ({ batch, isPasted: true })),
      ...otherParts.batches.map((batch) => ({ batch, isPasted: false })),
    ];
    for (const element of [...pastedParts.tooLargeEntries, ...otherParts.tooLargeEntries]) refusedElementReasonById.set(element.id, "tooLarge");
    let isSent = true;
    for (const { batch, isPasted } of requests.length > 0 ? requests : [{ batch: [], isPasted: false }]) {
      try {
        if (!isSent) throw new Error("the batch before did not arrive");
        const reply = await ports.post("elements", { elements: batch, editingId, ...(isPasted ? { isPasted: true } : {}) }, { hasDebug: true, isCutWithStream: true });
        takeReply(batch, Array.isArray(reply.refusedElements) ? reply.refusedElements : []);
        if (isPasted) for (const element of batch) pastedIds.delete(element.id);
      } catch (error) {
        if (isSent) ports.noteFailure("sendElements", error);
        isSent = false;
        putBack(batch);
      }
    }
    sendingElementById.clear();
    settleRefusals();
    if (!isSent) {
      hasEditingChanged = true;
      scheduleFlush(POST_RETRY_MS);
    }
    return isSent;
  }

  // Why: The Elements go out again later, unless they changed again in the meantime.
  // @purity non-pure
  function putBack(batch) {
    for (const element of batch) {
      if (confirmedVersionById.get(element.id) === element.version) {
        if (serverCopyById.has(element.id)) confirmedVersionById.set(element.id, serverCopyById.get(element.id).version);
        else confirmedVersionById.delete(element.id);
      }
      if (!unsentElementById.has(element.id)) unsentElementById.set(element.id, element);
    }
  }

  // Summary: takeReply shall note what the Server took, and keep the Elements that it did not take for settleRefusals.
  // Spec: FR-1045, FR-1048, FR-1049, FR-1050, IMPS-596
  // @purity non-pure
  function takeReply(batch, refused) {
    const refusedIds = new Set(refused.map((entry) => entry.id));
    for (const element of batch) if (!refusedIds.has(element.id)) serverCopyById.set(element.id, element);
    for (const { id, reason } of refused) if (typeof id === "string") refusedElementReasonById.set(id, String(reason));
    if (refused.length >= MAX_REFUSED_TOLD) for (const element of batch) partlyTakenIds.add(element.id);
  }

  // Summary: settleRefusals shall bring the screen back to what the Server has, and tell the Person why.
  // Spec: FR-083, FR-1044, FR-1045, FR-1048, FR-1049, FR-1050, FR-1078, FR-1079
  // Why: It waits while the Person draws or types, because an Item must not vanish under the pointer.
  // @purity non-pure
  function settleRefusals() {
    if (!ports.getApi() || ports.isPointerDown()) return;
    settleRefusedElements();
    settleRefusedFiles();
  }

  // @purity non-pure
  function settleRefusedElements() {
    const ids = [...refusedElementReasonById.keys()].filter((id) => id !== editingId);
    if (ids.length === 0) return;
    const reasons = ids.map((id) => refusedElementReasonById.get(id));
    const { restored, removedIds } = refusalPlanOf(ids, serverCopyById);
    for (const id of ids) {
      refusedElementReasonById.delete(id);
      unsentElementById.delete(id);
      settlingSinceMsById.delete(id);
    }
    forget(removedIds);
    for (const copy of restored) {
      confirmedVersionById.set(copy.id, copy.version);
      lastCopyById.set(copy.id, copy);
    }
    const restoredById = new Map(restored.map((copy) => [copy.id, copy]));
    const api = ports.getApi();
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().filter((element) => !removedIds.has(element.id))
        .map((element) => restoredById.get(element.id) || element),
      appState: { selectedElementIds: {}, selectedLinearElement: null },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    const isMorePossible = partlyTakenIds.size > 0;
    ports.showToast(refusedElementsText(ports.texts, { removedCount: removedIds.size, restoredCount: restored.length, reasons, isMorePossible }), TOAST_MS.sticky);
    // Why: The Server names only some of the refused Elements, so the whole Board tells the rest (see openPlanOf).
    if (isMorePossible && ports.isConnected()) ports.openStream();
  }

  // Why: The image Element leaves the Board as a deletion, so no other Page keeps an empty picture.
  // @purity non-pure
  function settleRefusedFiles() {
    if (refusedFileReasonById.size === 0) return;
    const reasons = [...refusedFileReasonById.values()];
    const fileIds = new Set(refusedFileReasonById.keys());
    refusedFileReasonById.clear();
    const api = ports.getApi();
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((element) => (
        element.type === "image" && !element.isDeleted && fileIds.has(element.fileId) ? newElementWith(element, { isDeleted: true }) : element)),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    collectChanges();
    ports.showToast(refusedFilesText(ports.texts, reasons), TOAST_MS.sticky);
  }

  // Why: An Element that a Server change takes off the Page is no vanished Element (IMPS-363).
  // @purity non-pure
  function forget(ids) {
    for (const id of ids) {
      confirmedVersionById.delete(id);
      serverCopyById.delete(id);
      lastCopyById.delete(id);
      unsentElementById.delete(id);
    }
  }

  // Summary: collectChanges shall find what the Person changed since the last look, and bring back what vanished.
  // Spec: FR-020, FR-793, IMPS-23, IMPS-363
  // @purity non-pure
  function collectChanges() {
    const api = ports.getApi();
    if (!api) return;
    const nowMs = Date.now();
    const lastInputMs = ports.lastInputMs();
    const sceneIds = new Set();
    for (const element of api.getSceneElementsIncludingDeleted()) {
      const { id, version } = element;
      sceneIds.add(id);
      if (!lastCopyById.has(id) || lastCopyById.get(id).version !== version) lastCopyById.set(id, { ...element });
      if (element.type === "image" && !element.isDeleted && firstRefusalReasonByFileId.has(element.fileId) && !refusedFileReasonById.has(element.fileId)) {
        refusedFileReasonById.set(element.fileId, firstRefusalReasonByFileId.get(element.fileId));
      }
      const change = elementChangeOf(element, {
        isConfirmed: confirmedVersionById.has(id),
        confirmedVersion: confirmedVersionById.get(id),
        isRefused: refusedElementReasonById.has(id),
        isLayoutOnly: isLayoutOnlyAt({ settlingSinceMs: settlingSinceMsById.get(id), nowMs, lastInputMs }),
      });
      if (change === "unchanged") continue;
      if (change === "gone") {
        unsentElementById.delete(id);
        continue;
      }
      if (change === "layout") {
        confirmedVersionById.set(id, version);
        continue;
      }
      if (change === "new") {
        if (isUnclean(element)) idsToClean.add(id);
        if (hasPasteMark(element)) pastedIds.add(id);
      } else {
        settlingSinceMsById.delete(id);
      }
      unsentElementById.set(id, element);
    }
    takeVanished(sceneIds);
    cleanNewElements();
    if (unsentElementById.size > 0) scheduleFlush(FLUSH_MS);
  }

  // Spec: FR-793, IMPS-363, IMPS-364, IMPS-365
  // @purity non-pure
  function takeVanished(sceneIds) {
    const { restored, dropped } = vanishedOf(confirmedVersionById.keys(), sceneIds, lastCopyById);
    for (const copy of dropped) {
      const tombstone = tombstoneOf(copy, ports.randomNonce());
      lastCopyById.set(copy.id, tombstone);
      unsentElementById.set(copy.id, tombstone);
    }
    if (restored.length === 0) return;
    ports.noteDebug({ event: "vanished", count: restored.length });
    const api = ports.getApi();
    api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...restored], captureUpdate: CaptureUpdateAction.NEVER });
  }

  // Summary: cleanNewElements shall take the link, the board marks, and the paste mark off new Elements of the Person, as the Server does.
  // Spec: FR-1046, FR-1047, FR-1245, IMPS-747
  // Why: Without it, this Page would show a link that the Board does not have.
  // @purity non-pure
  function cleanNewElements() {
    if (idsToClean.size === 0 || ports.isPointerDown()) return;
    const ids = new Set(idsToClean);
    idsToClean.clear();
    const api = ports.getApi();
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((element) => (ids.has(element.id) ? newElementWith(element, cleanedFieldsOf(element)) : element)),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  // Summary: onSceneChange shall take a change of the scene of Excalidraw: the text being typed, the changes, the refusals, and new images.
  // Spec: FR-315, IMPS-376
  // @purity non-pure
  function onSceneChange(appState) {
    const editing = appState.editingTextElement;
    const nowEditingId = editing ? editing.id : null;
    if (nowEditingId !== editingId) {
      editingId = nowEditingId;
      hasEditingChanged = true;
      scheduleFlush(FLUSH_MS);
    }
    if (editing) setNewTextLineHeight(editing);
    collectChanges();
    if (refusedElementReasonById.size + refusedFileReasonById.size > 0) setTimeout(settleRefusals, 0);
    const api = ports.getApi();
    if (Object.keys(api ? api.getFiles() : {}).some(isFileToSend)) sendNewFiles();
  }

  // Summary: finishEditingText shall tell the Server with the next request that nothing is being typed on this Page.
  // Why: The text is finished: the Server would else hold the text back.
  // @purity non-pure
  function finishEditingText() {
    if (editingId === null) return;
    editingId = null;
    hasEditingChanged = true;
  }

  // @purity non-pure
  function setBoardLineHeight(lineHeight) {
    boardLineHeight = lineHeight;
  }

  // Summary: setNewTextLineHeight shall give a new text with no container the line height of the Board, before the editor shows.
  // Spec: FR-320, FR-977, IMPS-377
  // @purity non-pure
  function setNewTextLineHeight(editing) {
    if (lineHeightCheckedIds.has(editing.id)) return;
    lineHeightCheckedIds.add(editing.id);
    if (editing.containerId || confirmedVersionById.has(editing.id) || !(boardLineHeight > 0)) return;
    const api = ports.getApi();
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((element) => (
        element.id === editing.id ? newElementWith(element, { lineHeight: boardLineHeight, height: element.fontSize * boardLineHeight }) : element)),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  // Section: Images

  // Summary: sendNewFiles shall send the image files that the Server does not have yet.
  // Spec: IMPS-78, FR-449
  // @purity non-pure
  function sendNewFiles() {
    fileSendChain = fileSendChain.then(sendFilesOnce, sendFilesOnce);
    return fileSendChain;
  }

  // @purity non-pure
  async function sendFilesOnce() {
    const api = ports.getApi();
    if (!api || !ports.isConnected()) return;
    const files = Object.values(api.getFiles()).filter((file) => isFileToSend(file.id))
      .map(({ id, mimeType, dataURL, created }) => ({ id, mimeType, dataURL, ...(Number.isFinite(created) ? { created } : {}) }));
    if (files.length === 0) return;
    const { batches, tooLargeEntries } = batchesOf(files, FILES_BATCH_BYTES);
    noteRefusedFiles(tooLargeEntries.map((file) => ({ fileId: file.id, reason: "tooLarge" })));
    for (const batch of batches) {
      try {
        const reply = await ports.post("files", { files: batch }, { isCutWithStream: true });
        for (const file of batch) serverFileIds.add(file.id);
        noteRefusedFiles(Array.isArray(reply.refusedFiles) ? reply.refusedFiles : []);
      } catch (error) {
        ports.noteFailure("sendFiles", error);
        if (filesRetryTimer === null) {
          filesRetryTimer = setTimeout(() => {
            // @purity non-pure
            filesRetryTimer = null;
            sendNewFiles();
          }, POST_RETRY_MS);
        }
        return;
      }
    }
  }

  // Spec: FR-083, FR-1044, IMPS-404
  // @purity non-pure
  function noteRefusedFiles(refusedFiles) {
    if (refusedFiles.length === 0) return;
    for (const { fileId, reason } of refusedFiles) {
      if (!firstRefusalReasonByFileId.has(fileId)) firstRefusalReasonByFileId.set(fileId, String(reason));
      refusedFileReasonById.set(fileId, firstRefusalReasonByFileId.get(fileId));
    }
    settleRefusals();
  }

  // Spec: IMPS-80
  // @purity non-pure
  function applyRemoteFiles(files) {
    const api = ports.getApi();
    if (!api || !Array.isArray(files) || files.length === 0) return;
    for (const file of files) serverFileIds.add(file.id);
    api.addFiles(files);
  }

  // @purity non-pure
  function addFiles(files) {
    for (const file of files) serverFileIds.add(file.id);
    ports.getApi().addFiles(files);
  }

  // Section: Changes from the Server

  // Why: After the Page shows Elements from the Server (or from its own Job), Excalidraw lays out their labels
  // and bound arrows again and raises their versions. That is not a change by a Person: take it as known,
  // do not send it. Sent, it would look like a change of the Person (Send, UndoConflict); kept back silently,
  // it would beat the next version from the Server, and an undo would not show on this Page (see isLayoutOnlyAt).
  // @purity non-pure
  function settleLayout(ids) {
    const sinceMs = Date.now();
    for (const id of relatedIds(ids)) settlingSinceMsById.set(id, sinceMs);
  }

  // Summary: applyRemote shall put Elements of the Server into the scene; `takeIds` are those where the copy of the Server wins here.
  // Spec: FR-020, IMPS-20, FR-1126, IMPS-682, FR-035, FR-107
  // Why: The new Items to show are picked before the versions below make them known.
  // @purity non-pure
  function applyRemote(remoteElements, { takeIds, dropIds = new Set() }) {
    const api = ports.getApi();
    const remote = restoreElements(remoteElements, null);
    const newItems = newElementsToShowOf(remote, confirmedVersionById);
    const here = api.getSceneElementsIncludingDeleted().filter((element) => !dropIds.has(element.id));
    const takenById = new Map(remote.filter((element) => takeIds.has(element.id)).map((element) => [element.id, element]));
    const merged = reconcileElements(here, remote, api.getAppState()).map((element) => takenById.get(element.id) || element);
    const remoteVersionById = new Map(remote.map((element) => [element.id, element.version]));
    for (const element of remote) serverCopyById.set(element.id, { ...element });
    for (const element of merged) {
      if (remoteVersionById.get(element.id) !== element.version) continue;
      confirmedVersionById.set(element.id, element.version);
      lastCopyById.set(element.id, { ...element });
    }
    api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
    settleLayout(new Set(remote.map((element) => element.id)));
    if (ports.isFirstStream()) return;
    ports.showNew("answer", newItems.answerElements);
    ports.showNew("drawing", newItems.drawingElements);
  }

  // Why: The Elements changed the Board of the Server, so its copy wins here, unless the Person changed the Element on
  // this Page and the change is not sent yet (IMPS-20 then decides on the Server).
  // @purity non-pure
  function onElementsChanged({ elements }) {
    if (!ports.getApi() || !Array.isArray(elements) || elements.length === 0) return;
    const isOwn = (id) => unsentElementById.has(id) || sendingElementById.has(id) || id === editingId;
    applyRemote(elements, { takeIds: new Set(elements.map((element) => element.id).filter((id) => !isOwn(id))) });
  }

  // Summary: takeOpenedBoard shall bring the scene in step with the whole Board of `streamOpened`.
  // Spec: FR-022, FR-748, FR-916, FR-964, IMPS-21, IMPS-328, FR-1244, FR-1245, IMPS-748
  // Why: The Server may have restarted: it has exactly the files and the Elements of this event.
  // @purity non-pure
  function takeOpenedBoard({ elements, files }) {
    serverFileIds.clear();
    applyRemoteFiles(files);
    const plan = openPlanOf({
      local: ports.getApi().getSceneElementsIncludingDeleted(),
      server: elements,
      serverVersions: new Map([...serverCopyById].map(([id, copy]) => [id, copy.version])),
      unsentIds: new Set([...unsentElementById.keys(), ...sendingElementById.keys(), ...(editingId === null ? [] : [editingId])]),
      partlyTakenIds,
    });
    partlyTakenIds.clear();
    forget(plan.dropIds);
    for (const id of plan.takeIds) unsentElementById.delete(id);
    serverCopyById.clear();
    applyRemote(elements, plan);
    for (const id of plan.sendIds) confirmedVersionById.delete(id);
  }

  // Section: Results of the Jobs

  // Summary: putInScene shall write Elements of a Job into the scene, and mark them as known to the Server; it returns the written Elements.
  // Spec: FR-1126, IMPS-682
  // Why: `changedIds` are Elements of the scene that the Job changed as plain copies; each gets its next version here.
  // Why: A change of Claude stays out of the undo history, so Ctrl+Z takes back only what the Person did.
  // @purity non-pure
  function putInScene(planned, { changedIds }) {
    const api = ports.getApi();
    const sceneById = new Map(api.getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
    const written = planned.map((element) => {
      // @purity non-pure
      if (!changedIds.has(element.id) || !sceneById.has(element.id)) return element;
      const { version, versionNonce, updated, ...fields } = element;
      return newElementWith(sceneById.get(element.id), fields);
    });
    for (const element of written) {
      confirmedVersionById.set(element.id, element.version);
      lastCopyById.set(element.id, { ...element });
    }
    const writtenById = new Map(written.map((element) => [element.id, element]));
    const kept = [...sceneById.values()].map((element) => writtenById.get(element.id) || element);
    const added = written.filter((element) => !sceneById.has(element.id));
    api.updateScene({ elements: [...kept, ...added], captureUpdate: CaptureUpdateAction.NEVER });
    settleLayout(new Set(written.map((element) => element.id)));
    return written;
  }

  // Summary: putAnswer shall add a new Answer to the scene, mark it as known to the Server, and show it; it returns the Answer.
  // Spec: FR-399, FR-426, FR-1126, IMPS-37, IMPS-682
  // @purity non-pure
  function putAnswer(made) {
    const element = markedAsAnswer(made);
    confirmedVersionById.set(element.id, element.version);
    const api = ports.getApi();
    api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), element], captureUpdate: CaptureUpdateAction.NEVER });
    ports.showNew("answer", [element]);
    return element;
  }

  // Summary: noteServerCopies shall keep Elements that the Server took as its copies.
  // @purity non-pure
  function noteServerCopies(elements) {
    for (const element of elements) serverCopyById.set(element.id, { ...element });
  }

  // Summary: undoLocal shall take the result of a Job off this Page again.
  // Spec: FR-415, IMPS-55, IMPS-155
  // Why: Only the Board of the Server counts: new Elements go, and changed ones go back to their earlier state.
  // @purity non-pure
  function undoLocal(result) {
    const beforeById = new Map((result.before || []).map((element) => [element.id, element]));
    const ids = new Set(result.elements.map((element) => element.id));
    const newIds = new Set([...ids].filter((id) => !beforeById.has(id)));
    forget(newIds);
    for (const [id, element] of beforeById) {
      confirmedVersionById.set(id, element.version);
      lastCopyById.set(id, { ...element });
    }
    const api = ports.getApi();
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().filter((element) => !newIds.has(element.id)).map((element) => beforeById.get(element.id) || element),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  // Summary: fixAnswerSizes shall make each Answer that was measured before its font came as large as its text.
  // Spec: FR-416, FR-1124, IMPS-56, IMPS-57, IMPS-689
  // Why: The new size is no layout of Excalidraw, also right after a start (see isLayoutOnlyAt), so it goes to the Server by name.
  // Why: Excalidraw may have measured the Answer again by itself; then only the copy of the Server is too small.
  // @purity non-pure
  async function fixAnswerSizes() {
    const answerTexts = ports.getApi().getSceneElements().filter((element) => isAnswer(element) && element.type === "text");
    if (answerTexts.length === 0) return;
    await loadFonts([{ text: answerTexts.map((element) => element.text).join(""), fontSize: ANSWER_FONT_SIZE }], ports.noteFailure);
    let isChanged = false;
    const api = ports.getApi();
    const elements = api.getSceneElementsIncludingDeleted().map((element) => {
      // @purity non-pure
      if (element.isDeleted || !isAnswer(element) || element.type !== "text") return element;
      const size = measureAnswer(element.text, element.x, element.y, element.lineHeight);
      const isSmallHere = isTallerOrWider(element, size);
      const theirs = serverCopyById.get(element.id);
      if (!isSmallHere && !(theirs && theirs.version < element.version && isTallerOrWider(theirs, size))) return element;
      const fixed = isSmallHere ? newElementWith(element, { width: size.width, height: size.height }) : element;
      isChanged = isChanged || isSmallHere;
      settlingSinceMsById.delete(element.id);
      unsentElementById.set(element.id, fixed);
      return fixed;
    });
    if (isChanged) api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    if (unsentElementById.size > 0) scheduleFlush(FLUSH_MS);
  }

  return Object.freeze({
    isEditingText, collectChanges, scheduleFlush, flush, settleRefusals, onSceneChange, finishEditingText, setBoardLineHeight,
    sendNewFiles, applyRemoteFiles, addFiles, onElementsChanged, takeOpenedBoard, putInScene, putAnswer, noteServerCopies, undoLocal,
    fixAnswerSizes,
  });
}

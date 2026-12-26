"use strict";

// Summary: ReceivePageChanges (Use Case) takes the Elements and the image files that the Pages send into one Loaded Board.
// Spec: IMPS-19, IMPS-27, FR-083, FR-188

const { REFUSAL_REASONS } = require("./board-files");
const { isAnswer } = require("./board-store");
const { elementsFromPage } = require("./element-shape");
const { cellIdParts, planTableGrowth } = require("./table-grid");

const MAX_REFUSED_TOLD = 50;
// Spec: IMPS-219
// Why: A change of these fields can make a cell text larger.
const TEXT_SIZE_FIELDS = Object.freeze(["text", "fontSize", "fontFamily"]);

// Spec: FR-312
// Why: A bound text whose words and font stayed only followed its container; no Person can move it alone.
// @purity pure
function isLabelFit(before, after) {
  return !before.isDeleted && !after.isDeleted && after.type === "text" && Boolean(after.containerId)
    && after.containerId === before.containerId && TEXT_SIZE_FIELDS.every((field) => after[field] === before[field]);
}

// Spec: FR-1124, IMPS-689, FR-416
// Why: An Answer whose words, font, and place stayed only got the size of its text from the Leader Page.
// @purity pure
function isAnswerFit(before, after) {
  return !before.isDeleted && !after.isDeleted && after.type === "text" && isAnswer(before) && isAnswer(after)
    && after.x === before.x && after.y === before.y && TEXT_SIZE_FIELDS.every((field) => after[field] === before[field]);
}

// Summary: createReceivePageChanges shall return the intake of the Pages of one Loaded Board.
// Why: `syncPages` is the SyncPages of the Board, `limits` its LimitBoardSize, `sendPersonChanges` its SendPersonChanges; `imageRoomChars()` is the room that all Loaded Boards
// together have left for images.
// @purity non-pure
function createReceivePageChanges({ elements, syncPages, limits, sendPersonChanges, emit, clock, nonce, imageRoomChars }) {
  // Spec: FR-617
  // Why: The cell texts that a Person changed and whose table has not grown yet.
  const pendingCellIds = new Set();

  // Summary: receiveElements shall merge the good Elements of a Page, note the cell texts and the label fits among them, and
  // return `{changedElementCount, refusedElements}`: the number that changed the Board, and `{id, reason}` of those that it did not take.
  // Spec: IMPS-19, IMPS-27, FR-188, FR-312, FR-1011, FR-1012, GL-1, FR-1045, FR-1048, FR-1049, FR-1050, IMPS-596, IMPS-688
  // Why: `isPasted` is true for the Elements of one figure that a Person pasted or dropped.
  // @purity non-pure
  function receiveElements(pageId, sent, editingId, isPasted = false) {
    const checked = elementsFromPage(Array.isArray(sent) ? sent : [], elements, limits.maxListLength());
    const { list, refused } = limits.fittingElements(checked);
    const known = new Map();
    for (const element of list) {
      if (elements.has(element.id)) known.set(element.id, elements.get(element.id));
    }
    const count = syncPages.receiveElements(pageId, list, editingId);
    const fits = [];
    for (const [elementId, before] of known) {
      const after = elements.get(elementId);
      if (after === undefined || after === before || after.type !== "text") continue;
      if (isLabelFit(before, after) || isAnswerFit(before, after)) fits.push({ before, after });
      if (cellIdParts(elementId) && TEXT_SIZE_FIELDS.some((field) => after[field] !== before[field])) pendingCellIds.add(elementId);
    }
    sendPersonChanges.takeMovesIntoBaseline(fits);
    sendPersonChanges.notePaste(list, known, isPasted === true);
    return { changedElementCount: count, refusedElements: refused.slice(0, MAX_REFUSED_TOLD) };
  }

  // Summary: receiveFiles shall take the new images of a Page while all Loaded Boards together have room for them.
  // Spec: FR-083, FR-686, FR-1044
  // @purity non-pure
  function receiveFiles(pageId, sent) {
    const list = Array.isArray(sent) ? sent : [];
    const chars = list.reduce((sum, file) => sum + (file && typeof file.dataURL === "string" ? file.dataURL.length : 0), 0);
    if (chars <= imageRoomChars()) return syncPages.receiveFiles(pageId, sent);
    const refusedFiles = list.map((file) => ({ fileId: String(file && file.id).slice(0, 128), reason: REFUSAL_REASONS.noRoom }));
    for (const bad of refusedFiles) emit({ event: "FileRefused", ...bad });
    return { addedFileCount: 0, refusedFiles };
  }

  // Summary: growEditedTables shall grow each table in which a Person changed a cell text and types no more.
  // Spec: FR-188, FR-616, FR-617
  // Why: It is a Server change and no Operation, so an undo of Claude's work does not take it back.
  // @purity non-pure
  function growEditedTables() {
    if (pendingCellIds.size === 0) return;
    const editingIds = [...syncPages.editingIds()];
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
    const changed = syncPages.applyServerChanges(planTableGrowth(elements, textBoxes, { nowMs: clock.now(), nonce }).changed);
    sendPersonChanges.takeMovesIntoBaseline(changed.map((element) => ({ before: boardBefore.get(element.id), after: element })));
  }

  return Object.freeze({ receiveElements, receiveFiles, growEditedTables });
}

module.exports = { TEXT_SIZE_FIELDS, createReceivePageChanges };

"use strict";

// Summary: LimitBoardSize (Use Case) keeps the Elements of one Loaded Board within the limits of a Board.
// Spec: FR-1049, FR-1050, FR-1077, IMPS-630

// Why: The limit keeps the memory of the Server small; the largest Boards seen have some thousand Elements.
const MAX_BOARD_ELEMENTS = 50000;
// Why: The text of all Elements as JSON; the largest Boards seen have some MB.
const MAX_BOARD_CHARS = 64 * 1024 * 1024;
// Why: The deleted Elements stay for a while for the Pages that were away. They have the same limits as the Items, and when they pass
// one, the oldest go until this share is left, so the sort does not run at each change.
const DELETED_REST_SHARE = 0.75;

// Summary: createLimitBoardSize shall count the size of every Element of `elements` and return the checks of the limits.
// Why: `elements` is the Board (Map id -> Element); the session changes it, and `noteChanged` hears of each change.
// @purity non-pure
function createLimitBoardSize(elements) {
  // Why: id -> {chars, isDeleted} with the characters of the Element as JSON, and the sums, so the size of the Board is known at each change.
  // Why: Only the Items count against the limits of the Board, so a Person who deletes makes room at once.
  const sizes = new Map();
  let itemChars = 0;
  let deletedChars = 0;
  let deletedCount = 0;

  // Summary: noteSize shall count an Element in the sums, or take it out of them with `size` null.
  // @purity non-pure
  function noteSize(elementId, size) {
    const signed = [[sizes.get(elementId), -1], [size, 1]];
    for (const [each, sign] of signed) {
      if (!each) continue;
      if (each.isDeleted) {
        deletedChars += sign * each.chars;
        deletedCount += sign;
      } else itemChars += sign * each.chars;
    }
    if (size === null) sizes.delete(elementId);
    else sizes.set(elementId, size);
  }

  // @purity non-pure
  function noteSizes(list) {
    for (const element of list) noteSize(element.id, { chars: JSON.stringify(element).length, isDeleted: element.isDeleted === true });
  }

  // Summary: dropOldestDeleted shall take the oldest deleted Elements off the Board when all of them together pass a limit of the Board.
  // Spec: FR-1077, IMPS-630
  // Why: Without it, drawing and deleting would fill the memory of the Server for 7 days.
  // @purity non-pure
  function dropOldestDeleted() {
    if (deletedChars <= MAX_BOARD_CHARS && deletedCount <= MAX_BOARD_ELEMENTS) return;
    const oldestFirst = [...elements.values()].filter((element) => element.isDeleted).sort((a, b) => (Number(a.updated) || 0) - (Number(b.updated) || 0));
    for (const { id: elementId } of oldestFirst) {
      if (deletedChars <= DELETED_REST_SHARE * MAX_BOARD_CHARS && deletedCount <= DELETED_REST_SHARE * MAX_BOARD_ELEMENTS) return;
      noteSize(elementId, null);
      elements.delete(elementId);
    }
  }

  // Summary: itemCharsOf shall return the characters that the Element with the ID counts now as an Item, 0 for a deleted or a new one.
  // @purity semi-pure-mutable
  function itemCharsOf(elementId) {
    const size = sizes.get(elementId);
    return size && !size.isDeleted ? size.chars : 0;
  }

  // Summary: fittingElements shall leave out the Elements that would make a full Board larger.
  // Spec: FR-1049, FR-1050
  // Why: A change that makes an Item smaller or deletes it still goes through, so a Person can make room.
  // Why: A deleted Item that comes back needs a place again.
  // @purity semi-pure-mutable
  function fittingElements({ elements: list, refused }) {
    const isCountFull = sizes.size - deletedCount >= MAX_BOARD_ELEMENTS;
    const isFull = itemChars > MAX_BOARD_CHARS;
    if (!isFull && !isCountFull) return { list, refused };
    const isFitting = (element) => element.isDeleted === true || (isFull
      ? JSON.stringify(element).length <= itemCharsOf(element.id)
      : itemCharsOf(element.id) > 0);
    const tooLarge = list.filter((element) => !isFitting(element)).map((element) => ({ id: element.id, reason: "boardFull" }));
    return { list: list.filter(isFitting), refused: [...refused, ...tooLarge] };
  }

  noteSizes(elements.values());

  return Object.freeze({
    // Summary: noteChanged shall count the changed Elements, and drop the oldest deleted ones when they pass a limit.
    // @purity non-pure
    noteChanged(list) {
      noteSizes(list);
      dropOldestDeleted();
    },
    fittingElements,
    // Why: The number of Elements that a list of a Page may hold: the limit of the Items, and room for the deleted ones.
    maxListLength: () => MAX_BOARD_ELEMENTS + deletedCount,
  });
}

module.exports = { MAX_BOARD_ELEMENTS, createLimitBoardSize };

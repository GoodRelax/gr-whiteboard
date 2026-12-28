"use strict";

// Summary: BoardRenames (Entity) keeps the current Board ID of each known former ID.
// Spec: FR-207, IMPS-678

// @purity pure
function createBoardRenames() {
  const currentBoardIds = new Map();

  // @purity semi-pure-mutable
  function currentIdOf(boardId) {
    return currentBoardIds.get(boardId) ?? boardId;
  }

  // @purity non-pure
  function noteRename({ oldBoardId, newBoardId }) {
    const previousBoardId = currentIdOf(oldBoardId);
    for (const [boardId, currentBoardId] of currentBoardIds) {
      if (currentBoardId === previousBoardId) currentBoardIds.set(boardId, newBoardId);
    }
    currentBoardIds.set(previousBoardId, newBoardId);
    currentBoardIds.set(newBoardId, newBoardId);
  }

  // @purity non-pure
  function forgetBoard(boardId) {
    for (const [formerBoardId, currentBoardId] of currentBoardIds) {
      if (formerBoardId === boardId || currentBoardId === boardId) currentBoardIds.delete(formerBoardId);
    }
  }

  return Object.freeze({ currentIdOf, noteRename, forgetBoard });
}

module.exports = { createBoardRenames };

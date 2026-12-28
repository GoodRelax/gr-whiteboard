"use strict";

// Spec: FR-207, IMPS-678
// @purity non-pure
function createBoardRenames() {
  const currentIdByFormerId = new Map();

  // @purity semi-pure-mutable
  function currentIdOf(boardId) {
    return currentIdByFormerId.get(boardId) ?? boardId;
  }

  // @purity non-pure
  function noteRename({ oldBoardId: formerBoardId, newBoardId }) {
    const formerCurrentId = currentIdOf(formerBoardId);
    for (const [formerId, currentId] of currentIdByFormerId) {
      if (currentId === formerCurrentId) currentIdByFormerId.set(formerId, newBoardId);
    }
    currentIdByFormerId.set(formerCurrentId, newBoardId);
    currentIdByFormerId.set(newBoardId, newBoardId);
  }

  // @purity non-pure
  function forgetBoard(boardId) {
    for (const [formerId, currentId] of currentIdByFormerId) {
      if (formerId === boardId || currentId === boardId) currentIdByFormerId.delete(formerId);
    }
  }

  return Object.freeze({ currentIdOf, noteRename, forgetBoard });
}

module.exports = { createBoardRenames };

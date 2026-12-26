"use strict";

// Summary: OperationLog (Entity) holds the Operations that undo can take back (the OperationLogStateMachine of 4.4: no Operation is
// Empty, else Holding) and decides each step of the log, with no I/O.
// Spec: FR-102, FR-103, FR-104, FR-106, IMPS-144, IMPS-147
// Why: The Snapshot files belong to the Use Case KeepOperationLog (keep-operation-log.js): each step here returns what the files
// have to follow (`removedOpIds`, `rebased`), and the Use Case writes them through its port `store`.

const { AppError } = require("./app-error");
const { planUndo, undoConflicts } = require("./operation-plans");

// Summary: isSnapshotRecord shall be true for the record of a Snapshot file that names an Operation.
// Spec: IMPS-151
// @purity pure
function isSnapshotRecord(data) {
  return Boolean(data) && Number.isInteger(data.opId) && data.opId > 0 && Array.isArray(data.changedElements);
}

// Summary: undoPlanOf shall plan the undo of `operation` from the record of its Snapshot file, with no change.
// Spec: FR-103, FR-104, IMPS-145, IMPS-149, IMPS-150, FR-512, FR-511, IMPS-147
// Why: An Element that comes back as it was before this Operation is the same for the earlier Operations; only its version is
// new. Without the `rebase`, their undo would see a conflict.
// @purity pure
function undoPlanOf(operation, snapshotRecord, elements, nowMs, nonce) {
  const snapshot = new Map((Array.isArray(snapshotRecord && snapshotRecord.elements) ? snapshotRecord.elements : []).map((element) => [element.id, element]));
  const { restored, restoredCount, restoredIds, labelCount } = planUndo(operation.changedElements, snapshot, elements, nowMs, nonce);
  const rebase = restored
    .filter((element) => snapshot.has(element.id))
    .map((element) => ({ id: element.id, fromVersion: snapshot.get(element.id).version, toVersion: element.version }));
  return { restored, restoredCount, restoredIds, labelCount, rebase };
}

// Summary: createOperationLog shall return the empty log of one Board, which keeps at most `undoDepth` Operations.
// @purity non-pure
function createOperationLog({ undoDepth }) {
  // Why: Oldest first; each holds { opId, opKind, atMs, changedElements: [{ id, version }] }.
  const operations = [];
  let nextOpId = 1;

  // Summary: trim shall remove the oldest Operations above `undoDepth` and return their opIds.
  // Spec: IMPS-144
  // @purity non-pure
  function trim() {
    const removed = [];
    while (operations.length > undoDepth) removed.push(operations.shift().opId);
    return removed;
  }

  return Object.freeze({
    // Summary: load shall take the records of the Snapshot files of the start and the last opId given out, and return
    // `{removedOpIds}` of the Operations above `undoDepth`.
    // Spec: IMPS-151, IMPS-152, IMPS-153
    // Why: An undone Operation leaves no Snapshot file, so its opId is kept apart (`lastOpId`) and never given again (R-023).
    // @purity non-pure
    load(snapshotRecords, lastOpId) {
      const good = snapshotRecords.filter(isSnapshotRecord).sort((a, b) => a.opId - b.opId);
      for (const data of good) {
        operations.push(Object.freeze({ opId: data.opId, opKind: String(data.opKind), atMs: Number(data.atMs) || 0, changedElements: data.changedElements }));
        nextOpId = Math.max(nextOpId, data.opId + 1);
      }
      nextOpId = Math.max(nextOpId, lastOpId + 1);
      return { removedOpIds: trim() };
    },
    // Spec: FR-515
    // @purity non-pure
    reserveOpId() {
      const opId = nextOpId;
      nextOpId += 1;
      return opId;
    },
    // Summary: add shall append an Operation whose Snapshot file is written, and return `{removedOpIds}` of the Operations above `undoDepth`.
    // Spec: IMPS-143, IMPS-144
    // @purity non-pure
    add({ opId, opKind, atMs, changedElements }) {
      operations.push(Object.freeze({ opId, opKind, atMs, changedElements }));
      nextOpId = Math.max(nextOpId, opId + 1);
      return { removedOpIds: trim() };
    },
    // Summary: lastUndoable shall return `{operation, isConflictOverridden}` of the last Operation, or throw NothingToUndo, or
    // UndoConflict while a changed Element blocks the undo and `overridesConflict` is false.
    // Spec: FR-103, FR-104, IMPS-145, FR-512
    // @purity semi-pure-mutable
    lastUndoable(elements, overridesConflict) {
      const operation = operations[operations.length - 1];
      if (!operation) throw new AppError("NothingToUndo", 409, "there is no operation to undo");
      const conflicts = undoConflicts(operation.changedElements, elements);
      if (conflicts.length > 0 && !overridesConflict) {
        throw new AppError("UndoConflict", 409, `changed after the operation: ${conflicts.join(", ")}`, { ids: conflicts, opId: operation.opId });
      }
      return { operation, isConflictOverridden: conflicts.length > 0 };
    },
    // Summary: forget shall remove the Operation after its undo, move the expected versions of the earlier Operations along
    // (`rebase` of undoPlanOf), and return `{isForgotten, rebased}`; `rebased` lists `{opId, changedElements}` of each moved Operation.
    // Spec: IMPS-147
    // @purity non-pure
    forget(opId, rebase = []) {
      const index = operations.findIndex((operation) => operation.opId === opId);
      if (index < 0) return { isForgotten: false, rebased: [] };
      operations.splice(index, 1);
      const moves = new Map(rebase.map((entry) => [entry.id, entry]));
      const rebased = [];
      for (let i = 0; i < operations.length; i += 1) {
        const operation = operations[i];
        let isTouched = false;
        const changedElements = operation.changedElements.map((entry) => {
          // @purity non-pure
          const move = moves.get(entry.id);
          if (!move || move.fromVersion !== entry.version) return entry;
          isTouched = true;
          return { id: entry.id, version: move.toVersion };
        });
        if (!isTouched) continue;
        operations[i] = Object.freeze({ ...operation, changedElements });
        rebased.push({ opId: operation.opId, changedElements });
      }
      return { isForgotten: true, rebased };
    },
    // @purity semi-pure-mutable
    count: () => operations.length,
    // @purity semi-pure-mutable
    list: () => operations.slice(),
  });
}

module.exports = { createOperationLog, isSnapshotRecord, undoPlanOf };

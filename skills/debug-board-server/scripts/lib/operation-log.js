"use strict";

// Summary: OperationLog (Use Case) keeps the Operations that undo can take back, with a Snapshot of the Board before each one.
// Spec: FR-102, FR-103, FR-104, FR-106
// Why: The Snapshot files are reached through the port `store`, so tests use a fake one: `write(opId, data)` and
// `writeLastOpId(n)` throw when the file cannot be written, `read(opId)` throws when it cannot be read, `remove(opId)`,
// `readAll()` gives { snapshots, warnings } and keeps broken files aside, `readLastOpId()` gives the last opId or 0.
// Why: `reportFault(error, step)` writes a failure that the work survives to debug.log, so no failure is lost.

const { AppError } = require("./app-error");
const { planUndo, undoConflicts } = require("./board-ops");

const SNAPSHOT_FILE_VERSION = 2;

// @purity non-pure
function createOperationLog({ store, undoDepth, reportFault = () => {} }) {
  // Why: Oldest first; each holds { opId, opKind, atMs, changedElements: [{ id, version }] }.
  const operations = [];
  let nextOpId = 1;

  // Summary: load shall read the Snapshot files at the start and return the warnings, one BoardFileSetAside each.
  // Spec: IMPS-151, IMPS-152, IMPS-153
  // @purity non-pure
  function load() {
    const { snapshots, warnings } = store.readAll();
    const good = snapshots
      .filter((data) => data && Number.isInteger(data.opId) && data.opId > 0 && Array.isArray(data.changedElements))
      .sort((a, b) => a.opId - b.opId);
    for (const data of good) {
      operations.push(Object.freeze({ opId: data.opId, opKind: String(data.opKind), atMs: Number(data.atMs) || 0, changedElements: data.changedElements }));
      nextOpId = Math.max(nextOpId, data.opId + 1);
    }
    // Why: An undone Operation leaves no Snapshot file, so its opId is kept apart and never given again (R-023).
    nextOpId = Math.max(nextOpId, store.readLastOpId() + 1);
    trim();
    return warnings;
  }

  // Spec: IMPS-144
  // @purity non-pure
  function trim() {
    while (operations.length > undoDepth) {
      const oldest = operations.shift();
      try {
        store.remove(oldest.opId);
      } catch (error) {
        // Why: A file that stays is harmless, because the next start reads and trims it again; debug.log keeps the cause.
        reportFault(error, "removeSnapshot");
      }
    }
  }

  // Spec: FR-515
  // @purity non-pure
  function reserveOpId() {
    const opId = nextOpId;
    nextOpId += 1;
    try {
      store.writeLastOpId(opId);
    } catch (error) {
      // Why: The Snapshot write of this Operation fails too (FR-106); a lost number only risks reuse after a restart.
      reportFault(error, "writeLastOpId");
    }
    return opId;
  }

  // Summary: If the Snapshot file cannot be written, then record shall throw SnapshotFailed (500), and the caller applies nothing (FR-106).
  // Spec: IMPS-143, FR-106, IMPS-156, IMPS-541
  // @purity non-pure
  function record({ opId, opKind, atMs, boardBefore, changedElements }) {
    const data = { formatVersion: SNAPSHOT_FILE_VERSION, opId, opKind, atMs, elements: boardBefore, changedElements };
    try {
      store.write(opId, data);
    } catch (error) {
      throw new AppError("SnapshotFailed", 500, `cannot write the snapshot of operation ${opId}: ${error && error.code ? `${error.code} ` : ""}${error && error.message}`);
    }
    operations.push(Object.freeze({ opId, opKind, atMs, changedElements }));
    nextOpId = Math.max(nextOpId, opId + 1);
    trim();
  }

  // Summary: planLastUndo shall plan the undo of the last Operation without a change; the caller calls `forget(opId)` after it applied the plan.
  // Spec: FR-103, FR-104, IMPS-145, IMPS-149, IMPS-150, FR-512, FR-511
  // @purity non-pure
  function planLastUndo(elements, overridesConflict, nowMs, nonce) {
    const operation = operations[operations.length - 1];
    if (!operation) throw new AppError("NothingToUndo", 409, "there is no operation to undo");
    const conflicts = undoConflicts(operation.changedElements, elements);
    if (conflicts.length > 0 && !overridesConflict) {
      throw new AppError("UndoConflict", 409, `changed after the operation: ${conflicts.join(", ")}`, { ids: conflicts, opId: operation.opId });
    }
    let data;
    try {
      data = store.read(operation.opId);
    } catch (error) {
      throw new AppError("Internal", 500, `cannot read the snapshot of operation ${operation.opId}: ${error && error.code ? `${error.code} ` : ""}${error && error.message}`);
    }
    const snapshot = new Map((Array.isArray(data && data.elements) ? data.elements : []).map((element) => [element.id, element]));
    const { restored, restoredCount, restoredIds, labelCount } = planUndo(operation.changedElements, snapshot, elements, nowMs, nonce);
    // Why: An Element that comes back as it was before this Operation is the same for the earlier Operations; only its
    // version is new. Without the rebase, their undo would see a conflict.
    const rebase = restored
      .filter((element) => snapshot.has(element.id))
      .map((element) => ({ id: element.id, fromVersion: snapshot.get(element.id).version, toVersion: element.version }));
    return { operation, restored, restoredCount, restoredIds, labelCount, isConflictOverridden: conflicts.length > 0, rebase };
  }

  // Summary: forget shall remove the Operation after the caller applied its undo, and move the expected versions of the
  // earlier Operations along (`rebase` of planLastUndo), also in their Snapshot files.
  // Spec: IMPS-147
  // @purity non-pure
  function forget(opId, rebase = []) {
    const index = operations.findIndex((operation) => operation.opId === opId);
    if (index < 0) return;
    operations.splice(index, 1);
    try {
      store.remove(opId);
    } catch (error) {
      // Why: As in trim, a file that stays is harmless.
      reportFault(error, "removeSnapshot");
    }
    const moves = new Map(rebase.map((entry) => [entry.id, entry]));
    for (let i = 0; i < operations.length; i += 1) {
      const operation = operations[i];
      let touched = false;
      const changedElements = operation.changedElements.map((entry) => {
        // @purity non-pure
        const move = moves.get(entry.id);
        if (!move || move.fromVersion !== entry.version) return entry;
        touched = true;
        return { id: entry.id, version: move.toVersion };
      });
      if (!touched) continue;
      operations[i] = Object.freeze({ ...operation, changedElements });
      try {
        store.write(operation.opId, { ...store.read(operation.opId), changedElements });
      } catch (error) {
        // Why: The file keeps the old versions; after a restart, undo of that Operation asks for overridesConflict.
        reportFault(error, "rebaseSnapshot");
      }
    }
  }

  return Object.freeze({
    load,
    reserveOpId,
    record,
    planLastUndo,
    forget,
    count: () => operations.length,
    list: () => operations.slice(),
  });
}

module.exports = { createOperationLog };

"use strict";

// Summary: KeepOperationLog (Use Case) keeps the OperationLog of one Loaded Board in step with its Snapshot files.
// Spec: FR-102, FR-103, FR-104, FR-106, IMPS-143, IMPS-151
// Why: The Snapshot files are reached through the port `store`, so tests use a fake one: `write(opId, data)` and
// `writeLastOpId(n)` throw when the file cannot be written, `read(opId)` throws when it cannot be read, `remove(opId)`,
// `readAll()` gives { snapshots, warnings } and keeps broken files aside, `readLastOpId()` gives the last opId or 0.
// Why: `reportFault(error, step)` writes a failure that the work survives to debug.log, so no failure is lost. The decisions of
// each step are OperationLog (Entity, operation-log.js).

const { AppError } = require("./app-error");
const { createOperationLog, undoPlanOf } = require("./operation-log");

// Spec: IMPS-541
const SNAPSHOT_FILE_VERSION = 2;

// Summary: createKeepOperationLog shall return the OperationLog of one Board with its Snapshot files.
// @purity non-pure
function createKeepOperationLog({ store, undoDepth, reportFault = () => {} }) {
  const operationLog = createOperationLog({ undoDepth });

  // Summary: removeSnapshots shall remove the Snapshot files of Operations that left the log.
  // Spec: IMPS-144
  // Why: A file that stays is harmless, because the next start reads and trims it again; debug.log keeps the cause.
  // @purity non-pure
  function removeSnapshots(opIds) {
    for (const opId of opIds) {
      try {
        store.remove(opId);
      } catch (error) {
        reportFault(error, "removeSnapshot");
      }
    }
  }

  // Summary: load shall read the Snapshot files at the start and return the warnings, one BoardFileSetAside each.
  // Spec: IMPS-151, IMPS-152, IMPS-153
  // @purity non-pure
  function load() {
    const { snapshots, warnings } = store.readAll();
    removeSnapshots(operationLog.load(snapshots, store.readLastOpId()).removedOpIds);
    return warnings;
  }

  // Spec: FR-515
  // @purity non-pure
  function reserveOpId() {
    const opId = operationLog.reserveOpId();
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
    removeSnapshots(operationLog.add({ opId, opKind, atMs, changedElements }).removedOpIds);
  }

  // Summary: planLastUndo shall plan the undo of the last Operation without a change; the caller calls `forget(opId)` after it applied the plan.
  // Spec: FR-103, FR-104, IMPS-145, IMPS-149, IMPS-150, FR-512, FR-511
  // @purity non-pure
  function planLastUndo(elements, overridesConflict, nowMs, nonce) {
    const { operation, isConflictOverridden } = operationLog.lastUndoable(elements, overridesConflict);
    let data;
    try {
      data = store.read(operation.opId);
    } catch (error) {
      throw new AppError("Internal", 500, `cannot read the snapshot of operation ${operation.opId}: ${error && error.code ? `${error.code} ` : ""}${error && error.message}`);
    }
    return { operation, ...undoPlanOf(operation, data, elements, nowMs, nonce), isConflictOverridden };
  }

  // Summary: forget shall remove the Operation and its Snapshot file after the caller applied its undo, and write the moved
  // versions of the earlier Operations into their Snapshot files.
  // Spec: IMPS-147
  // @purity non-pure
  function forget(opId, rebase = []) {
    const { isForgotten, rebased } = operationLog.forget(opId, rebase);
    if (!isForgotten) return;
    // Why: As in removeSnapshots, a file that stays is harmless.
    removeSnapshots([opId]);
    for (const { opId: rebasedOpId, changedElements } of rebased) {
      try {
        store.write(rebasedOpId, { ...store.read(rebasedOpId), changedElements });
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
    count: operationLog.count,
    list: operationLog.list,
  });
}

module.exports = { createKeepOperationLog };

"use strict";

// Summary: Tests of OperationLog (Entity) through KeepOperationLog (Use Case) with a fake Snapshot file port: every cell of the OperationLogStateMachine read from
// state-machines.json, the restart (IMPS-151), and a Snapshot that cannot be written (FR-106).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createKeepOperationLog } = require("../../skills/debug-board-server/scripts/lib/keep-operation-log");
const { createSnapshotStore } = require("../../skills/debug-board-server/scripts/lib/board-folder-file-store");

const SPEC_MACHINE = require("../../docs/data/state-machines.json").stateMachines.find((machine) => machine.name === "OperationLogStateMachine");

function fakeStore(initial = [], { failWrite = false, lastOpId = 0 } = {}) {
  const files = new Map(initial.map((data) => [data.opId, data]));
  return {
    files,
    lastOpId,
    readLastOpId() {
      return this.lastOpId;
    },
    writeLastOpId(opId) {
      if (failWrite) throw new Error("disk full");
      this.lastOpId = opId;
    },
    write(opId, data) {
      if (failWrite) throw new Error("disk full");
      files.set(opId, JSON.parse(JSON.stringify(data)));
    },
    read(opId) {
      if (!files.has(opId)) throw new Error("no file");
      return files.get(opId);
    },
    remove(opId) {
      files.delete(opId);
    },
    readAll() {
      return { snapshots: [...files.values()], warnings: [] };
    },
  };
}

function rectangleElement(id, version, extra = {}) {
  return { id, type: "rectangle", version, versionNonce: 1, isDeleted: false, x: 0, y: 0, width: 10, height: 10, ...extra };
}

function errorOf(action) {
  try {
    action();
  } catch (error) {
    return { code: error.code, ...(error.details || {}) };
  }
  return null;
}

function snapshotFileOf(opId) {
  return { formatVersion: 2, opId, opKind: "draw", atMs: opId, elements: [], changedElements: [] };
}

// Section: the cells of the OperationLogStateMachine

// Summary: operationLogStateOf shall read the state of the OperationLogStateMachine: no Operation is Empty, else Holding.
function operationLogStateOf(operationLog) {
  return operationLog.count() === 0 ? "Empty" : "Holding";
}

// Summary: operationLogWithDrawings shall return a loaded log with `drawingCount` drawings of "d1", "d2", ..., and the Board after them.
// Why: Each drawing adds one new Element at version 1; `undoDepth` is the count, so one more Operation goes above it.
function operationLogWithDrawings(drawingCount) {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: Math.max(drawingCount, 1) });
  operationLog.load();
  const elements = new Map();
  for (let index = 1; index <= drawingCount; index += 1) {
    const id = `d${index}`;
    operationLog.record({ opId: operationLog.reserveOpId(), opKind: "draw", atMs: index, boardBefore: [...elements.values()], changedElements: [{ id, version: 1 }] });
    elements.set(id, rectangleElement(id, 1));
  }
  return { store, operationLog, elements };
}

// Summary: requestUndo shall run UndoRequested as the operation runner does: plan the undo, then forget the Operation.
// Why: The runner applies the plan and sends OperationUndone (run-loaded-board.test.js and operations.test.js check the send);
// this file checks the part of OperationLog.
function requestUndo(operationLog, elements, overridesConflict) {
  try {
    const plan = operationLog.planLastUndo(elements, overridesConflict, 9, () => 3);
    operationLog.forget(plan.operation.opId, plan.rebase);
    return { plan, error: null };
  } catch (error) {
    return { plan: null, error };
  }
}

// Why: The halves of a guard with "or" are one test each.
const GUARD_VARIANTS = Object.freeze({
  "no conflict or overridesConflict, and more than one Operation left": ["no conflict", "overridesConflict"],
  "no conflict or overridesConflict, and one Operation left": ["no conflict", "overridesConflict"],
});

// Summary: fireOperationLogEvent shall put a log in `source` (two drawings for Holding, or one for "one Operation left"),
// raise `trigger`, and return what the checks of the effect need.
function fireOperationLogEvent(cell, variant) {
  const drawingCount = cell.source === "Empty" ? 0 : (cell.guard || "").includes("one Operation left") && !(cell.guard || "").includes("more than") ? 1 : 2;
  const fixture = operationLogWithDrawings(drawingCount);
  assert.equal(operationLogStateOf(fixture.operationLog), cell.source, "the log is in the source state");
  const countBefore = fixture.operationLog.count();
  const opIdsBefore = fixture.operationLog.list().map((operation) => operation.opId);
  if (cell.trigger === "OperationApplied") {
    const opId = fixture.operationLog.reserveOpId();
    fixture.operationLog.record({ opId, opKind: "delete", atMs: 50, boardBefore: [...fixture.elements.values()], changedElements: [] });
    return { ...fixture, countBefore, opIdsBefore, opId };
  }
  assert.equal(cell.trigger, "UndoRequested", `no driver for the event ${cell.trigger}`);
  const isConflict = variant === "overridesConflict" || (cell.guard || "").startsWith("conflict");
  const lastId = `d${drawingCount}`;
  if (isConflict) fixture.elements.set(lastId, rectangleElement(lastId, 2, { strokeColor: "#e03131" }));
  const undone = requestUndo(fixture.operationLog, fixture.elements, variant === "overridesConflict");
  return { ...fixture, countBefore, opIdsBefore, lastId, ...undone };
}

// Why: Each effect of state-machines.json, word for word, with its check; an effect that is not here fails the test.
const OPERATION_LOG_EFFECT_CHECKS = Object.freeze({
  "write Snapshot, add the Operation": ({ store, operationLog, countBefore, opId }) => {
    assert.equal(store.files.get(opId).opId, opId, "the Snapshot file of the Operation");
    assert.equal(operationLog.count(), countBefore + 1);
  },
  "write Snapshot, add the Operation; remove the oldest Operation and the file of the oldest Operation above `undoDepth`": ({ store, operationLog, countBefore, opIdsBefore, opId }) => {
    assert.equal(store.files.get(opId).opId, opId, "the Snapshot file of the Operation");
    assert.equal(operationLog.count(), countBefore, "undoDepth holds");
    assert.equal(store.files.has(opIdsBefore[0]), false, "the file of the oldest Operation is gone");
    assert.deepEqual(operationLog.list().map((operation) => operation.opId), [...opIdsBefore.slice(1), opId]);
  },
  "reply 409 `NothingToUndo`": ({ error }) => assert.deepEqual([error.code, error.status], ["NothingToUndo", 409]),
  "restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone": ({ store, operationLog, countBefore, opIdsBefore, lastId, plan, error }) => {
    assert.equal(error, null);
    assert.deepEqual(plan.restored.map((element) => [element.id, element.isDeleted]), [[lastId, true]], "the drawing goes again");
    assert.equal(plan.operation.opId, opIdsBefore.at(-1), "the runner sends OperationUndone with this opId");
    assert.equal(operationLog.count(), countBefore - 1);
    assert.equal(store.files.has(opIdsBefore.at(-1)), false, "the file of the Operation is gone");
  },
  "reply 409 `UndoConflict` with the IDs": ({ store, operationLog, countBefore, opIdsBefore, lastId, error }) => {
    assert.deepEqual([error.code, error.status, error.details.ids], ["UndoConflict", 409, [lastId]]);
    assert.equal(operationLog.count(), countBefore, "nothing changes");
    assert.equal(store.files.has(opIdsBefore.at(-1)), true);
  },
});

function cellNameOf(cell, variant) {
  const guard = cell.guard ? ` [${cell.guard}]` : "";
  const half = variant ? ` (${variant})` : "";
  return `OperationLogStateMachine: given ${cell.source}, when ${cell.trigger}${guard}${half}, then -> ${cell.target}`;
}

// Spec: FR-102, FR-103, FR-104, FR-512, IMPS-143, IMPS-144, IMPS-145, IMPS-147, IMPS-149, IMPS-150
for (const cell of SPEC_MACHINE.transitions.filter((row) => row.source !== "initial")) {
  for (const variant of GUARD_VARIANTS[cell.guard] || [null]) {
    test(cellNameOf(cell, variant), () => {
      const fired = fireOperationLogEvent(cell, variant);
      assert.equal(operationLogStateOf(fired.operationLog), cell.target);
      const check = OPERATION_LOG_EFFECT_CHECKS[cell.effect];
      assert.ok(check, `no check for the effect "${cell.effect}"`);
      check(fired);
    });
  }
}

// Spec: IMPS-151, IMPS-152
test("OperationLogStateMachine: given the initial pseudostate, when no Snapshot files are there at the start, then Empty", () => {
  const row = SPEC_MACHINE.transitions.find((each) => each.source === "initial" && each.guard === "no Snapshot files at the start");
  const operationLog = createKeepOperationLog({ store: fakeStore(), undoDepth: 20 });
  operationLog.load();
  assert.equal(operationLogStateOf(operationLog), row.target);
});

// Spec: IMPS-151, IMPS-152
test("OperationLogStateMachine: given the initial pseudostate, when Snapshot files are there at the start, then Holding", () => {
  const row = SPEC_MACHINE.transitions.find((each) => each.source === "initial" && each.guard === "Snapshot files at the start");
  const operationLog = createKeepOperationLog({ store: fakeStore([snapshotFileOf(1)]), undoDepth: 20 });
  operationLog.load();
  assert.equal(operationLogStateOf(operationLog), row.target);
});

// Spec: FR-102, FR-103, IMPS-149
test("should find a cell for every pair of a state and an event of the OperationLogStateMachine", () => {
  const cells = SPEC_MACHINE.transitions.filter((cell) => cell.source !== "initial");
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  const triggers = [...new Set(cells.map((cell) => cell.trigger))];
  assert.equal(pairs.size, SPEC_MACHINE.states.length * triggers.length, "every pair has a cell");
  assert.equal((SPEC_MACHINE.unhandled || []).length, 0, "the machine has no ignore or error cell");
  assert.equal(cells.length, 6);
});

// Section: undo, restart, and failures

// Spec: IMPS-149
test("given an Empty log after the start, when undo is asked, then NothingToUndo", () => {
  const operationLog = createKeepOperationLog({ store: fakeStore(), undoDepth: 20 });
  assert.deepEqual(operationLog.load(), []);
  assert.equal(operationLog.count(), 0);
  assert.deepEqual(errorOf(() => operationLog.planLastUndo(new Map(), false, 1, () => 1)), { code: "NothingToUndo" });
});

// Spec: IMPS-143, FR-102
test("given an Empty log, when the first Operation is applied, then its Snapshot file holds the Board before it", () => {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  operationLog.load();
  const opId = operationLog.reserveOpId();
  assert.equal(opId, 1);
  operationLog.record({ opId, opKind: "draw", atMs: 5, boardBefore: [rectangleElement("old", 1)], changedElements: [{ id: "web", version: 1 }] });
  assert.equal(operationLog.count(), 1);
  assert.deepEqual(store.files.get(1), {
    formatVersion: 2, opId: 1, opKind: "draw", atMs: 5, elements: [rectangleElement("old", 1)], changedElements: [{ id: "web", version: 1 }],
  });
});

// Spec: IMPS-144, FR-102
test("given undoDepth 20 and 20 Operations, when one more is applied, then the oldest Operation and its file go", () => {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  for (let index = 0; index < 21; index += 1) {
    const opId = operationLog.reserveOpId();
    operationLog.record({ opId, opKind: "delete", atMs: index, boardBefore: [], changedElements: [] });
  }
  assert.equal(operationLog.count(), 20);
  assert.equal(store.files.has(1), false, "the oldest Snapshot file is gone");
  assert.deepEqual([...store.files.keys()].sort((a, b) => a - b)[0], 2);
});

// Summary: logWithTwoDrawings shall return a log with the drawing of "a" (opId 1) and then of "b" (opId 2), and the Board after them.
function logWithTwoDrawings() {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  operationLog.record({ opId: operationLog.reserveOpId(), opKind: "draw", atMs: 1, boardBefore: [], changedElements: [{ id: "a", version: 1 }] });
  operationLog.record({ opId: operationLog.reserveOpId(), opKind: "draw", atMs: 2, boardBefore: [rectangleElement("a", 1)], changedElements: [{ id: "b", version: 1 }] });
  const elements = new Map([["a", rectangleElement("a", 1)], ["b", rectangleElement("b", 1)]]);
  return { store, operationLog, elements };
}

// Spec: IMPS-145, IMPS-147, FR-103
test("given two Operations, when the last is undone, then its drawing is deleted and the Operation and its file go", () => {
  const { store, operationLog, elements } = logWithTwoDrawings();
  const first = operationLog.planLastUndo(elements, false, 9, () => 3);
  assert.equal(first.operation.opId, 2);
  assert.deepEqual(first.restored.map((element) => [element.id, element.isDeleted, element.version]), [["b", true, 2]]);
  operationLog.forget(2);
  assert.equal(operationLog.count(), 1);
  assert.equal(store.files.has(2), false);
});

// Spec: IMPS-145, IMPS-147, IMPS-149
test("given two Operations, when both are undone, then the log is Empty and a third undo gets NothingToUndo", () => {
  const { operationLog, elements } = logWithTwoDrawings();
  operationLog.forget(operationLog.planLastUndo(elements, false, 9, () => 3).operation.opId);
  const second = operationLog.planLastUndo(elements, false, 9, () => 3);
  assert.equal(second.operation.opId, 1);
  operationLog.forget(1);
  assert.equal(operationLog.count(), 0);
  assert.equal(errorOf(() => operationLog.planLastUndo(elements, false, 9, () => 3)).code, "NothingToUndo");
});

// Summary: logWithChangedWeb shall return a log with the drawing of "web", and a Board where a Person changed the color of "web".
function logWithChangedWeb() {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  operationLog.record({ opId: operationLog.reserveOpId(), opKind: "draw", atMs: 1, boardBefore: [], changedElements: [{ id: "web", version: 1 }] });
  const elements = new Map([["web", rectangleElement("web", 2, { strokeColor: "#e03131" })]]);
  return { store, operationLog, elements };
}

// Spec: IMPS-150, FR-104
test("given a drawing that a Person changed, when undo comes without overridesConflict, then UndoConflict names it and nothing changes", () => {
  const { store, operationLog, elements } = logWithChangedWeb();
  assert.deepEqual(errorOf(() => operationLog.planLastUndo(elements, false, 9, () => 3)), { code: "UndoConflict", ids: ["web"], opId: 1 });
  assert.equal(operationLog.count(), 1);
  assert.equal(store.files.has(1), true);
});

// Spec: IMPS-150, FR-512
test("given a drawing that a Person changed, when undo comes with overridesConflict, then the drawing is deleted anyway", () => {
  const { operationLog, elements } = logWithChangedWeb();
  const forced = operationLog.planLastUndo(elements, true, 9, () => 3);
  assert.equal(forced.isConflictOverridden, true);
  assert.deepEqual(forced.restored.map((element) => [element.id, element.isDeleted, element.version]), [["web", true, 3]]);
});

// Spec: IMPS-150, FR-104
test("given two Operations on one Element, when the later one is undone, then the earlier one expects the new version, also in its file", () => {
  const store = fakeStore();
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  operationLog.record({ opId: operationLog.reserveOpId(), opKind: "draw", atMs: 1, boardBefore: [], changedElements: [{ id: "db", version: 1 }] });
  operationLog.record({ opId: operationLog.reserveOpId(), opKind: "edit", atMs: 2, boardBefore: [rectangleElement("db", 1)], changedElements: [{ id: "db", version: 2 }] });
  const elements = new Map([["db", rectangleElement("db", 2, { y: 200 })]]);
  const plan = operationLog.planLastUndo(elements, false, 9, () => 3);
  elements.set("db", plan.restored[0]);
  operationLog.forget(2, plan.rebase);
  assert.deepEqual(operationLog.list()[0].changedElements, [{ id: "db", version: 3 }]);
  assert.deepEqual(store.files.get(1).changedElements, [{ id: "db", version: 3 }]);
  assert.equal(operationLog.planLastUndo(elements, false, 9, () => 3).isConflictOverridden, false, "no false UndoConflict");
});

// Spec: FR-106, IMPS-156
test("given a store that cannot write, when an Operation is applied, then SnapshotFailed comes and nothing is kept", () => {
  const operationLog = createKeepOperationLog({ store: fakeStore([], { failWrite: true }), undoDepth: 20 });
  const opId = operationLog.reserveOpId();
  assert.equal(errorOf(() => operationLog.record({ opId, opKind: "delete", atMs: 1, boardBefore: [], changedElements: [] })).code, "SnapshotFailed");
  assert.equal(operationLog.count(), 0);
});

// Summary: logOnFailingStore shall return a log on a store that cannot write or remove, and the faults that it reports.
function logOnFailingStore() {
  const faults = [];
  const store = { ...fakeStore([], { failWrite: true }), remove() { throw Object.assign(new Error("busy"), { code: "EBUSY" }); } };
  const operationLog = createKeepOperationLog({ store, undoDepth: 20, reportFault: (error, step) => faults.push([step, error.message]) });
  return { operationLog, faults };
}

// Spec: FR-106, FR-515
test("given a store that cannot write, when an opId is reserved, then reportFault gets the failure with the step writeLastOpId", () => {
  const { operationLog, faults } = logOnFailingStore();
  operationLog.reserveOpId();
  assert.deepEqual(faults, [["writeLastOpId", "disk full"]]);
});

// Spec: FR-106
test("given a store that cannot write, when an Operation is applied, then SnapshotFailed names the opId and the cause", () => {
  const { operationLog } = logOnFailingStore();
  const opId = operationLog.reserveOpId();
  assert.throws(() => operationLog.record({ opId, opKind: "draw", atMs: 1, boardBefore: [], changedElements: [] }), /operation 1: disk full/);
});

// Spec: IMPS-152, IMPS-153
test("given Snapshot files 5, 6, and 7 and undoDepth 2, when the log loads, then it keeps 6 and 7 and gives opId 8 next", () => {
  const operationLog = createKeepOperationLog({ store: fakeStore([5, 7, 6].map(snapshotFileOf)), undoDepth: 2 });
  operationLog.load();
  assert.deepEqual(operationLog.list().map((operation) => operation.opId), [6, 7], "only the last undoDepth are kept");
  assert.equal(operationLog.reserveOpId(), 8);
});

// Spec: IMPS-153, FR-515
test("given the last opId 7 was undone before a restart, when the next opId is reserved, then it is 8", () => {
  const store = fakeStore([5, 6].map(snapshotFileOf), { lastOpId: 7 });
  const operationLog = createKeepOperationLog({ store, undoDepth: 20 });
  operationLog.load();
  assert.equal(operationLog.reserveOpId(), 8, "opId 7 was undone; its file is gone, but its number stays used");
  assert.equal(store.lastOpId, 8);
});

// Section: the Snapshot store on disk

// Summary: snapshotStoreInTempFolder shall return a Snapshot store in a new temp folder that the test removes at its end.
function snapshotStoreInTempFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-snap-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return { folder, store: createSnapshotStore(() => ({ snapshots: path.join(folder, "snapshots") }), () => 1234) };
}

// Spec: IMPS-151
test("given no snapshots folder, when the store reads all, then it gives no Snapshot and no warning", (t) => {
  const { store } = snapshotStoreInTempFolder(t);
  assert.deepEqual(store.readAll(), { snapshots: [], warnings: [] }, "no folder yet");
});

// Spec: IMPS-143, IMPS-154
test("given a written Snapshot and a broken file, when the store reads all, then it gives the good one and sets the broken one aside with a warning", (t) => {
  const { folder, store } = snapshotStoreInTempFolder(t);
  store.write(3, { formatVersion: 2, opId: 3, opKind: "edit", atMs: 1, elements: [], changedElements: [] });
  fs.writeFileSync(path.join(folder, "snapshots", "4.json"), "{broken");
  const { snapshots, warnings } = store.readAll();
  assert.deepEqual(snapshots.map((snapshot) => snapshot.opId), [3]);
  assert.equal(warnings.length, 1);
  assert.ok(fs.existsSync(path.join(folder, "snapshots", "4.json.broken-1234")));
  assert.equal(store.read(3).opKind, "edit");
});

// Spec: IMPS-144
test("given a written Snapshot, when the store removes it, then its file is gone", (t) => {
  const { folder, store } = snapshotStoreInTempFolder(t);
  store.write(3, { formatVersion: 2, opId: 3, opKind: "edit", atMs: 1, elements: [], changedElements: [] });
  store.remove(3);
  assert.equal(fs.existsSync(path.join(folder, "snapshots", "3.json")), false);
});

// Spec: FR-515, IMPS-153
test("should keep the last opId in a file of its own that is no Snapshot", (t) => {
  const { store } = snapshotStoreInTempFolder(t);
  assert.equal(store.readLastOpId(), 0, "no file yet");
  store.writeLastOpId(9);
  assert.equal(store.readLastOpId(), 9);
  assert.deepEqual(store.readAll().snapshots, [], "the last-opId file is not a Snapshot");
});

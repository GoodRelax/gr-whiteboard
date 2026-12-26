"use strict";

// Summary: Unit tests of the copies in `unload-copies/`: UnloadCopyRules (Entity), the file functions of BoardFolderFileStore, the
// delete at the start (BoardFolder), and the copy of an idle unload through KeepBoardOnDisk (Use Case) on real files.
// Why: Every time comes from a clock of the test and from the modified times that the test sets, so no test waits (R-331, R-333).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const {
  UNLOAD_COPY_KEEP_MS, isUnloadCopyExpired, isUnloadCopyName, newestUnloadCopyOf, unloadCopyNameOf,
} = require(path.join(LIB, "unload-copy-rules"));
const { deleteExpiredUnloadCopies, readUnloadCopyFolder } = require(path.join(LIB, "board-folder-file-store"));
const { boardFolderPaths, deleteExpiredUnloadCopiesOfDataRoot } = require(path.join(LIB, "board-folder"));
const { createKeepBoardOnDisk, unchangedCopyNameOf } = require(path.join(LIB, "keep-board-on-disk"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));

const DAY_MS = 24 * 60 * 60 * 1000;
// Why: 2026-12-26 10:43 local time, the example of R-333.
const NOW = new Date(2026, 11, 26, 10, 43, 30);
const NOW_MS = NOW.getTime();

// @purity non-pure
function makeFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbs-unload-copies-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// Summary: writeAged shall write the file `name` in `folder` with the modified time `ageMs` before NOW_MS.
// @purity non-pure
function writeAged(folder, name, ageMs, text = "{}") {
  fs.mkdirSync(folder, { recursive: true });
  const filePath = path.join(folder, name);
  fs.writeFileSync(filePath, text);
  const seconds = (NOW_MS - ageMs) / 1000;
  fs.utimesSync(filePath, seconds, seconds);
  return filePath;
}

// Summary: keepBoardOf shall return the saving of the Board `boardId` in `folder` with one Element, on real files, at the clock time `nowMs()`.
// @purity non-pure
function keepBoardOf(folder, boardId, nowMs) {
  const paths = boardFolderPaths(folder);
  const events = [];
  const elements = new Map([["r1", { id: "r1", type: "rectangle", isDeleted: false }]]);
  const keep = createKeepBoardOnDisk({
    pathsOf: () => paths, boardIdOf: () => boardId, catalog: null, elements, files: new Map(), fileStore: null, svgLinks: null,
    sentLog: null, baselineItems: () => [], wasBaselineRead: () => true, lastTouchMs: () => 0, emit: (event) => events.push(event),
    clock: { now: nowMs }, store: BOARD_SERVER_PORTS.store, excalidrawFormat: BOARD_SERVER_PORTS.excalidrawFormat,
  });
  return { keep, paths, events };
}

// Spec: IMPS-761
test("given a Board ID and a local time, when a copy is named, then the name is <Board ID>-YYYYMMDD-HHMM.json", () => {
  assert.equal(unloadCopyNameOf({ boardId: "default", date: NOW, takenNames: [] }), "default-20261226-1043.json");
  assert.equal(unloadCopyNameOf({ boardId: "a", date: new Date(2027, 0, 2, 3, 4, 5), takenNames: [] }), "a-20270102-0304.json");
});

// Spec: IMPS-761
test("given the names of the minute in the folder, when a copy is named, then the name takes the next free -2, -3", () => {
  assert.equal(unloadCopyNameOf({ boardId: "a", date: NOW, takenNames: ["a-20261226-1043.json"] }), "a-20261226-1043-2.json");
  const taken = ["a-20261226-1043.json", "a-20261226-1043-2.json"];
  assert.equal(unloadCopyNameOf({ boardId: "a", date: NOW, takenNames: taken }), "a-20261226-1043-3.json");
  assert.equal(unloadCopyNameOf({ boardId: "a", date: NOW, takenNames: ["a-20261226-1042.json"] }), "a-20261226-1043.json");
});

// Spec: FR-1252
test("given names in the folder, when the names are checked, then only the copies of R-333 and of the former name count as copies", () => {
  for (const name of ["default-20261226-1043.json", "my-board-2-20261226-1043-12.json", "whiteboard-20261101-120000.excalidraw"]) {
    assert.equal(isUnloadCopyName(name), true, name);
  }
  for (const name of ["notes.json", "default-2026122-1043.json", "default-20261226-1043.excalidraw", "whiteboard-20261101-1200.excalidraw", "x"]) {
    assert.equal(isUnloadCopyName(name), false, name);
  }
});

// Spec: FR-1252
test("given the age of a copy, when it is checked, then a copy of 14 days stays and a copy of more than 14 days is expired", () => {
  assert.equal(UNLOAD_COPY_KEEP_MS, 14 * DAY_MS);
  assert.equal(isUnloadCopyExpired({ mtimeMs: NOW_MS - 14 * DAY_MS, nowMs: NOW_MS }), false, "the end of day 14");
  assert.equal(isUnloadCopyExpired({ mtimeMs: NOW_MS - 14 * DAY_MS - 1, nowMs: NOW_MS }), true, "day 15");
  assert.equal(isUnloadCopyExpired({ mtimeMs: NOW_MS, nowMs: NOW_MS }), false);
  assert.equal(isUnloadCopyExpired({ mtimeMs: NOW_MS + DAY_MS, nowMs: NOW_MS }), false, "a time after the clock is no age");
});

// Spec: FR-161, IMPS-592
test("given copies of both name forms, when the newest is looked for, then the latest modified time wins over the order of the names", () => {
  const copies = [{ name: "whiteboard-20261231-235959.excalidraw", mtimeMs: 10 }, { name: "a-20261101-0000.json", mtimeMs: 20 }];
  assert.deepEqual(newestUnloadCopyOf(copies), copies[1]);
  assert.equal(newestUnloadCopyOf([]), null);
  assert.equal(unchangedCopyNameOf({ isBoardDirty: false, copies, boardMtimeMs: 20 }), "a-20261101-0000.json");
  assert.equal(unchangedCopyNameOf({ isBoardDirty: false, copies, boardMtimeMs: 21 }), null, "board.json changed after the copy");
  assert.equal(unchangedCopyNameOf({ isBoardDirty: true, copies, boardMtimeMs: 1 }), null, "a change not on the disk yet");
  assert.equal(unchangedCopyNameOf({ isBoardDirty: false, copies: [], boardMtimeMs: 1 }), null);
});

// Spec: FR-1252, IMPS-762
test("given copies of 13 and 15 days and a file of the user, when the old copies are deleted, then only the copy of 15 days goes", (t) => {
  const folder = makeFolder(t);
  writeAged(folder, "a-20261211-1000.json", 15 * DAY_MS);
  writeAged(folder, "whiteboard-20261211-100000.excalidraw", 15 * DAY_MS);
  writeAged(folder, "a-20261213-1000.json", 13 * DAY_MS);
  writeAged(folder, "notes.json", 30 * DAY_MS);
  assert.deepEqual(deleteExpiredUnloadCopies(folder, NOW_MS), []);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["a-20261213-1000.json", "notes.json"]);
  assert.deepEqual(deleteExpiredUnloadCopies(path.join(folder, "missing"), NOW_MS), [], "a missing folder deletes nothing");
});

// Spec: IMPS-762
test("given an old copy that cannot be deleted now, when the old copies are deleted, then the others go and its name comes back", (t) => {
  const folder = makeFolder(t);
  writeAged(folder, "a-20261201-1000.json", 25 * DAY_MS);
  writeAged(folder, "a-20261202-1000.json", 24 * DAY_MS);
  const real = fs.unlinkSync;
  t.mock.method(fs, "unlinkSync", (target) => {
    if (path.basename(target) === "a-20261201-1000.json") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    real(target);
  });
  assert.deepEqual(deleteExpiredUnloadCopies(folder, NOW_MS), ["a-20261201-1000.json"]);
  assert.deepEqual(fs.readdirSync(folder), ["a-20261201-1000.json"]);
});

// Spec: FR-161, IMPS-761
test("given a folder with copies and other files, when it is read, then it returns all names, the copies with times, and the time of board.json", (t) => {
  const folder = makeFolder(t);
  const copies = path.join(folder, "unload-copies");
  writeAged(copies, "a-20261225-1000.json", DAY_MS);
  writeAged(copies, "notes.txt", DAY_MS);
  const read = readUnloadCopyFolder(copies, path.join(folder, "board.json"));
  assert.deepEqual(read.names.sort(), ["a-20261225-1000.json", "notes.txt"]);
  assert.deepEqual(read.copies, [{ name: "a-20261225-1000.json", mtimeMs: NOW_MS - DAY_MS }]);
  assert.equal(read.boardMtimeMs, null, "no board.json");
  assert.deepEqual(readUnloadCopyFolder(path.join(folder, "new"), path.join(folder, "board.json")).names, [], "it makes a missing folder");
});

// Spec: FR-161, FR-1252, IMPS-761, IMPS-762
test("SCN-663: An idle unload deletes the copies older than 14 days", (t) => {
  const folder = makeFolder(t);
  const { keep, paths, events } = keepBoardOf(folder, "default", () => NOW_MS);
  writeAged(paths.unloadCopies, "default-20261210-0900.json", 16 * DAY_MS);
  writeAged(paths.unloadCopies, "whiteboard-20261101-120000.excalidraw", 55 * DAY_MS);
  writeAged(paths.unloadCopies, "default-20261220-0900.json", 6 * DAY_MS);
  keep.noteBoardChanged();
  const exportPath = keep.writeUnloadCopy();
  assert.equal(exportPath, path.join(paths.unloadCopies, "default-20261226-1043.json"));
  assert.deepEqual(fs.readdirSync(paths.unloadCopies).sort(), ["default-20261220-0900.json", "default-20261226-1043.json"]);
  const copy = JSON.parse(fs.readFileSync(exportPath, "utf8"));
  assert.deepEqual([copy.type, copy.version, copy.elements.map((element) => element.id)], ["excalidraw", 2, ["r1"]]);
  assert.deepEqual(events, []);
});

// Spec: FR-161, IMPS-761
test("SCN-664: Two copies in one minute", (t) => {
  const folder = makeFolder(t);
  const { keep, paths } = keepBoardOf(folder, "hiring", () => NOW_MS);
  keep.noteBoardChanged();
  const first = keep.writeUnloadCopy();
  keep.noteBoardChanged();
  const second = keep.writeUnloadCopy();
  assert.deepEqual([path.basename(first), path.basename(second)], ["hiring-20261226-1043.json", "hiring-20261226-1043-2.json"]);
  assert.equal(fs.readdirSync(paths.unloadCopies).length, 2);
});

// Spec: FR-161, FR-1252, IMPS-592
test("given an unchanged Board whose only copy is 15 days old, when the idle time ends, then the old copy goes and a new copy is written", (t) => {
  const folder = makeFolder(t);
  const { keep, paths } = keepBoardOf(folder, "a", () => NOW_MS);
  writeAged(folder, "board.json", 20 * DAY_MS);
  writeAged(paths.unloadCopies, "a-20261211-0900.json", 15 * DAY_MS);
  assert.equal(path.basename(keep.writeUnloadCopy()), "a-20261226-1043.json");
  assert.deepEqual(fs.readdirSync(paths.unloadCopies), ["a-20261226-1043.json"]);
});

// Spec: FR-161, IMPS-592
test("given an unchanged Board with a copy of 2 days, when the idle time ends, then no copy is written and the path of that copy comes back", (t) => {
  const folder = makeFolder(t);
  const { keep, paths } = keepBoardOf(folder, "a", () => NOW_MS);
  writeAged(folder, "board.json", 3 * DAY_MS);
  const kept = writeAged(paths.unloadCopies, "a-20261224-0900.json", 2 * DAY_MS);
  assert.equal(keep.writeUnloadCopy(), kept);
  assert.deepEqual(fs.readdirSync(paths.unloadCopies), ["a-20261224-0900.json"]);
});

// Spec: FR-1252, IMPS-762
test("SCN-665: A start deletes the old copies of every Board and of every archived Board", (t) => {
  const root = makeFolder(t);
  const boardCopies = path.join(root, "boards", "a", "unload-copies");
  const archivedCopies = path.join(root, "archive", "b", "unload-copies");
  writeAged(boardCopies, "a-20261201-0900.json", 25 * DAY_MS);
  writeAged(boardCopies, "a-20261225-0900.json", DAY_MS);
  writeAged(archivedCopies, "whiteboard-20261101-120000.excalidraw", 55 * DAY_MS);
  writeAged(archivedCopies, "b-20261220-0900.json", 6 * DAY_MS);
  fs.mkdirSync(path.join(root, "boards", "c"), { recursive: true });
  assert.equal(deleteExpiredUnloadCopiesOfDataRoot(root, NOW_MS), 0);
  assert.deepEqual(fs.readdirSync(boardCopies), ["a-20261225-0900.json"]);
  assert.deepEqual(fs.readdirSync(archivedCopies), ["b-20261220-0900.json"]);
  assert.equal(deleteExpiredUnloadCopiesOfDataRoot(path.join(root, "none"), NOW_MS), 0, "a Data Root with no Boards deletes nothing");
});

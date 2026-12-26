"use strict";

// Summary: Unit tests of BoardFolder and BoardFolderFileStore: the Data Root layout, data file versions, and the Board catalog.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { boardFolderPaths, createBoardCatalog, dataRootPaths, moveBoardFolder } = require("../../skills/debug-board-server/scripts/lib/board-folder");
const { REDIRECT_LIFETIME_MS, redirectsAfterRename } = require("../../skills/debug-board-server/scripts/lib/board-id-redirect");
const { FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES } = require("../../skills/debug-board-server/scripts/lib/board-lifecycle");
const {
  createFileStore, createSnapshotStore, dataVersionOf, loadBaseline, loadBoard, loadFiles, saveBoard, saveFile,
} = require("../../skills/debug-board-server/scripts/lib/board-folder-file-store");

const DAY_MS = 24 * 3600 * 1000;

// @purity non-pure
function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wbs-folder-"));
}

// @purity semi-pure-mutable
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// Why: A clock that tests move by hand.
// @purity non-pure
function makeClock(startMs) {
  let nowMs = startMs;
  const clock = () => nowMs;
  clock.advance = (ms) => {
    nowMs += ms;
  };
  return clock;
}

// Spec: IMPS-536, IMPS-538, IMPS-539
test("dataRootPaths puts every path of 5.4 under the Data Root", () => {
  const root = path.resolve("data-root");
  const pathsOfDataRoot = dataRootPaths(root);
  assert.equal(pathsOfDataRoot.dataVersion, path.join(root, "data-version.json"));
  assert.equal(pathsOfDataRoot.migrationLock, path.join(root, "migration.lock"));
  assert.equal(pathsOfDataRoot.migratingReady, path.join(root, ".grwb-migrating", "ready.json"));
  assert.equal(pathsOfDataRoot.boardIdRedirects, path.join(root, "board-id-redirects.json"));
  assert.equal(pathsOfDataRoot.debugLog, path.join(root, "debug.log"));
  assert.equal(pathsOfDataRoot.debugLogOld, path.join(root, "debug.1.log"));
  assert.equal(pathsOfDataRoot.serverLog, path.join(root, "server.log"));
  assert.equal(pathsOfDataRoot.lan.ca, path.join(root, "lan", "ca.crt"));
  assert.equal(pathsOfDataRoot.boardFolder("a"), path.join(root, "boards", "a"));
  assert.equal(pathsOfDataRoot.archiveFolder("a"), path.join(root, "archive", "a"));
  assert.equal(pathsOfDataRoot.deletingFolder("a", 5), path.join(root, ".deleting", "a-5"));
  const paths = boardFolderPaths(pathsOfDataRoot.boardFolder("a"));
  assert.equal(paths.sends, path.join(root, "boards", "a", "sends.json"));
  assert.equal(paths.svgLinks, path.join(root, "boards", "a", "svg-links.json"));
  assert.equal(paths.meta, path.join(root, "boards", "a", "meta.json"));
});

// Spec: IMPS-542, IMPS-346
test("dataVersionOf reads a file with no formatVersion as version 1 and refuses a newer formatVersion", () => {
  assert.equal(dataVersionOf({ elements: [] }, 1, "board.json"), 1);
  assert.equal(dataVersionOf({ formatVersion: 1 }, 1, "board.json"), 1);
  assert.throws(() => dataVersionOf({ formatVersion: 2 }, 1, "board.json"), { code: "UnsupportedDataVersion", status: 500 });
  assert.throws(() => dataVersionOf({ formatVersion: "1" }, 1, "board.json"), (error) => error.code === undefined);
});

// Spec: IMPS-542
test("loadBoard reads a board.json with no formatVersion as version 1", () => {
  const boardPath = path.join(makeRoot(), "board.json");
  const element = { id: "a", type: "text", version: 1, versionNonce: 1 };
  fs.writeFileSync(boardPath, JSON.stringify({ elements: [element] }));
  assert.deepEqual(loadBoard(boardPath, 1).elements, [element]);
});

// Spec: IMPS-345, IMPS-346
test("given a board.json of a newer formatVersion, loadBoard refuses it with UnsupportedDataVersion and leaves the file as it is", () => {
  const boardPath = path.join(makeRoot(), "board.json");
  const newer = JSON.stringify({ formatVersion: 2, elements: [] });
  fs.writeFileSync(boardPath, newer);
  assert.throws(() => loadBoard(boardPath, 1), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(boardPath, "utf8"), newer, "unchanged");
});

// Spec: IMPS-541
test("saveBoard writes formatVersion into board.json", () => {
  const boardPath = path.join(makeRoot(), "board.json");
  saveBoard(boardPath, [{ id: "b" }]);
  assert.equal(readJson(boardPath).formatVersion, 1, "a written file carries v");
});

// Spec: IMPS-416, IMPS-417, IMPS-418
test("a broken board.json is kept aside and the Board starts empty", () => {
  const root = makeRoot();
  const boardPath = path.join(root, "board.json");
  fs.writeFileSync(boardPath, JSON.stringify({ formatVersion: 0, elements: [] }));
  const loaded = loadBoard(boardPath, 77);
  assert.deepEqual(loaded.elements, []);
  assert.match(loaded.warning, /kept as board\.json\.broken-77/);
  assert.ok(fs.existsSync(`${boardPath}.broken-77`));
});

// Spec: IMPS-72, IMPS-542
test("loadBaseline reads no file as no items, and a baseline.json with no formatVersion with only its good items", () => {
  const root = makeRoot();
  const baselinePath = path.join(root, "baseline.json");
  assert.equal(loadBaseline(baselinePath).items, null);
  fs.writeFileSync(baselinePath, JSON.stringify({ items: [{ id: "a", style: {} }, null, { id: "b" }] }));
  assert.deepEqual(loadBaseline(baselinePath).items, [{ id: "a", style: {} }]);
});

// Spec: IMPS-72, IMPS-346
test("given a baseline.json of a newer formatVersion, loadBaseline refuses it with UnsupportedDataVersion", () => {
  const baselinePath = path.join(makeRoot(), "baseline.json");
  fs.writeFileSync(baselinePath, JSON.stringify({ formatVersion: 9, items: [] }));
  assert.throws(() => loadBaseline(baselinePath), { code: "UnsupportedDataVersion" });
});

// Spec: IMPS-82, IMPS-541
test("saveFile writes an image file with formatVersion", () => {
  const filesDir = path.join(makeRoot(), "files");
  saveFile(filesDir, { id: "abcdefgh", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 });
  assert.equal(readJson(path.join(filesDir, "abcdefgh.json")).formatVersion, 1);
});

// Spec: IMPS-82, IMPS-542
test("loadFiles reads image files without formatVersion, also old files that have none", () => {
  const root = makeRoot();
  const filesDir = path.join(root, "files");
  saveFile(filesDir, { id: "abcdefgh", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 });
  fs.writeFileSync(path.join(filesDir, "old00000.json"), JSON.stringify({ id: "old00000", mimeType: "image/png", dataURL: "x", created: 2 }));
  fs.writeFileSync(path.join(filesDir, "broken00.json"), "{");
  const files = loadFiles(filesDir).sort((left, right) => left.id.localeCompare(right.id));
  assert.deepEqual(files.map((file) => file.id), ["abcdefgh", "old00000"]);
  assert.equal("formatVersion" in files[0], false);
});

// Spec: IMPS-82, FR-1038
test("given a broken image file, loadFiles keeps it aside under a new name and tells it", () => {
  const filesDir = path.join(makeRoot(), "files");
  fs.mkdirSync(filesDir);
  fs.writeFileSync(path.join(filesDir, "broken01.json"), "{");
  const told = [];
  loadFiles(filesDir, (text) => told.push(text), 7);
  assert.match(told.join(), /^the image file broken01\.json could not be read .*; kept as broken01\.json\.broken-7$/);
  assert.equal(fs.readFileSync(path.join(filesDir, "broken01.json.broken-7"), "utf8"), "{");
});

// Spec: IMPS-345, IMPS-346
test("given an image file of a newer formatVersion, loadFiles refuses it with UnsupportedDataVersion", () => {
  const filesDir = path.join(makeRoot(), "files");
  fs.mkdirSync(filesDir);
  fs.writeFileSync(path.join(filesDir, "newer000.json"), JSON.stringify({ formatVersion: 2, id: "newer000" }));
  assert.throws(() => loadFiles(filesDir), { code: "UnsupportedDataVersion" });
});

// Spec: IMPS-151, ADR-013
test("the file and Snapshot stores follow pathsOf, so a renamed Board Folder is used at once", () => {
  const root = makeRoot();
  let paths = boardFolderPaths(path.join(root, "a"));
  const files = createFileStore(() => paths);
  const snapshots = createSnapshotStore(() => paths, () => 5);
  files.write({ id: "abcdefgh", mimeType: "image/png", dataURL: "d", created: 1 });
  snapshots.write(1, { opId: 1, opKind: "draw", atMs: 1, elements: [], changedElements: [] });
  fs.renameSync(path.join(root, "a"), path.join(root, "b"));
  paths = boardFolderPaths(path.join(root, "b"));
  assert.equal(files.readAll().length, 1);
  assert.equal(snapshots.read(1).opKind, "draw");
  snapshots.write(2, { opId: 2, opKind: "edit", atMs: 2, elements: [], changedElements: [] });
  assert.ok(fs.existsSync(path.join(root, "b", "snapshots", "2.json")));
  assert.equal(fs.existsSync(path.join(root, "a")), false, "the old folder is not made again");
});

// Spec: IMPS-345, IMPS-346
test("a Snapshot of a newer version stops the load and stays as it is", () => {
  const root = makeRoot();
  const store = createSnapshotStore(() => boardFolderPaths(root), () => 9);
  store.write(3, { opId: 3, opKind: "edit", atMs: 1, elements: [], changedElements: [] });
  fs.writeFileSync(path.join(root, "snapshots", "4.json"), JSON.stringify({ formatVersion: 3, opId: 4, elements: [], changedElements: [] }));
  assert.throws(() => store.readAll(), { code: "UnsupportedDataVersion" });
  assert.ok(fs.existsSync(path.join(root, "snapshots", "4.json")));
});

// Spec: IMPS-542
test("a Snapshot with no formatVersion reads as version 1", () => {
  const root = makeRoot();
  const store = createSnapshotStore(() => boardFolderPaths(root), () => 9);
  store.write(3, { opId: 3, opKind: "edit", atMs: 1, elements: [], changedElements: [] });
  fs.writeFileSync(path.join(root, "snapshots", "4.json"), JSON.stringify({ opId: 4, elements: [], changedElements: [] }));
  assert.deepEqual(store.readAll().snapshots.map((snapshot) => snapshot.opId).sort(), [3, 4], "no v reads as v 1");
});

// Spec: IMPS-274, IMPS-277, ADR-013
test("moveBoardFolder tries 5 times, 100 ms apart, and keeps the retry count in one constant", () => {
  assert.equal(FOLDER_MOVE_TRIES, 5);
  assert.equal(FOLDER_MOVE_GAP_MS, 100);
  const root = makeRoot();
  const from = path.join(root, "boards", "a");
  fs.mkdirSync(from, { recursive: true });
  const pauses = [];
  let calls = 0;
  const flaky = (source, target) => {
    calls += 1;
    if (calls < 5) throw Object.assign(new Error("busy"), { code: "EPERM" });
    fs.renameSync(source, target);
  };
  const to = path.join(root, "archive", "a");
  assert.deepEqual(moveBoardFolder(from, to, { renameSync: flaky, pauseMs: (ms) => pauses.push(ms) }), { tries: 5 });
  assert.deepEqual(pauses, [100, 100, 100, 100]);
  assert.ok(fs.existsSync(to));
});

// Why: A Board Folder "a" with a board.json, and a rename that always fails and counts its calls.
// @purity non-pure
function lockedFolderMove() {
  const root = makeRoot();
  const from = path.join(root, "a");
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, "board.json"), "{}");
  const counter = { calls: 0 };
  const locked = () => {
    counter.calls += 1;
    throw Object.assign(new Error("locked"), { code: "EBUSY" });
  };
  return { root, from, counter, locked };
}

// Spec: IMPS-277, FR-675
test("given a folder that stays locked, moveBoardFolder fails after 5 tries and leaves the folder whole", () => {
  const { root, from, counter, locked } = lockedFolderMove();
  assert.throws(() => moveBoardFolder(from, path.join(root, "b"), { renameSync: locked, pauseMs: () => {} }), {
    code: "FolderMoveFailed",
  });
  assert.equal(counter.calls, 5);
  assert.ok(fs.existsSync(path.join(from, "board.json")));
});

// Spec: IMPS-277, FR-675
test("given a target folder that exists, moveBoardFolder fails at once with no try", () => {
  const { root, from, counter, locked } = lockedFolderMove();
  fs.mkdirSync(path.join(root, "c"));
  assert.throws(() => moveBoardFolder(from, path.join(root, "c"), { renameSync: locked }), { code: "FolderMoveFailed" });
  assert.equal(counter.calls, 0);
});

// Spec: IMPS-536, IMPS-332, IMPS-333
test("the catalog makes a Board Folder with a Token and meta.json, and a new catalog reads them back", () => {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  const entry = catalog.add({ id: "plan", title: "Plan" });
  assert.equal(entry.title, "Plan");
  assert.match(entry.token, /^[A-Za-z0-9_-]{16,128}$/);
  const meta = readJson(path.join(root, "boards", "plan", "meta.json"));
  assert.deepEqual(meta, { formatVersion: 1, id: "plan", title: "Plan", createdMs: 1000, lastUsedMs: 1000 });
  clock.advance(5);
  const updated = catalog.update("plan", { title: "Plan 2", lastUsedMs: 1005, lineHeight: 2 });
  assert.equal(updated.lineHeight, 2);
  assert.equal(readJson(path.join(root, "boards", "plan", "meta.json")).title, "Plan 2");
  const again = createBoardCatalog(root, clock);
  assert.equal(again.get("plan").token, entry.token);
  assert.equal(again.get("plan").title, "Plan 2");
  assert.equal(again.get("plan").lineHeight, 2);
  assert.deepEqual(again.list().map((item) => item.id), ["plan"]);
});

// Spec: FR-208, IMPS-283
test("add refuses an ID that a Board, an archived Board, or a live redirect uses", () => {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  catalog.add({ id: "a", title: "A" });
  catalog.add({ id: "old", title: "Old" });
  catalog.archive("old");
  catalog.add({ id: "b", title: "B" });
  catalog.rename("b", "c");
  assert.throws(() => catalog.add({ id: "a", title: "x" }), (error) => error.code === "BoardExists"
    && error.status === 409 && error.details.title === "A" && error.details.isArchived === undefined);
  assert.throws(() => catalog.add({ id: "old", title: "x" }), (error) => error.details.isArchived === true);
  assert.throws(() => catalog.add({ id: "b", title: "x" }), (error) => error.details.title === "B");
  clock.advance(REDIRECT_LIFETIME_MS + 1);
  assert.equal(catalog.add({ id: "b", title: "new B" }).title, "new B", "an ended redirect frees the ID");
});

// Why: A catalog at time 1000 whose Board "a" was renamed to "b".
// @purity non-pure
function renamedCatalog() {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  const before = catalog.add({ id: "a", title: "A" });
  const renamed = catalog.rename("a", "b");
  return { root, clock, catalog, before, renamed };
}

// Spec: IMPS-274, FR-668
test("rename moves the Board Folder to the new ID and keeps the Token", () => {
  const { root, catalog, before, renamed } = renamedCatalog();
  assert.equal(renamed.id, "b");
  assert.equal(renamed.token, before.token);
  assert.equal(fs.existsSync(path.join(root, "boards", "a")), false);
  assert.equal(readJson(path.join(root, "boards", "b", "meta.json")).id, "b");
  assert.equal(catalog.pathsOf("b").folder, path.join(root, "boards", "b"));
});

// Spec: IMPS-273, IMPS-279, FR-678
test("rename adds a redirect that resolves the old ID for 30 days", () => {
  const { root, clock, catalog } = renamedCatalog();
  assert.deepEqual(readJson(path.join(root, "board-id-redirects.json")), {
    formatVersion: 1, redirects: [{ oldBoardId: "a", newBoardId: "b", expiresAtMs: 1000 + REDIRECT_LIFETIME_MS }],
  });
  const resolved = catalog.resolve("a");
  assert.equal(resolved.entry.id, "b");
  assert.equal(resolved.oldBoardId, "a");
  clock.advance(29 * DAY_MS);
  assert.equal(catalog.resolve("a").entry.id, "b");
  clock.advance(DAY_MS);
  assert.equal(catalog.resolve("a"), null, "after 30 days the old ID gives UnknownBoard");
});

// Spec: IMPS-273, FR-678
test("given a redirect that has ended, the next start removes it from board-id-redirects.json", () => {
  const { root, clock, before } = renamedCatalog();
  clock.advance(30 * DAY_MS);
  const restarted = createBoardCatalog(root, clock);
  assert.deepEqual(readJson(path.join(root, "board-id-redirects.json")).redirects, [], "the next start removes the ended redirect");
  assert.equal(restarted.get("b").token, before.token);
});

// Spec: IMPS-273
test("redirectsAfterRename keeps a chain a to b to c as a to c", () => {
  const redirects = redirectsAfterRename([{ oldBoardId: "a", newBoardId: "b", expiresAtMs: 50 }], "b", "c", 10);
  assert.deepEqual(redirects, [
    { oldBoardId: "a", newBoardId: "c", expiresAtMs: 50 },
    { oldBoardId: "b", newBoardId: "c", expiresAtMs: 10 + REDIRECT_LIFETIME_MS },
  ]);
});

// Why: A catalog whose Board was renamed from "a" to "b" and back to "a".
// @purity non-pure
function renamedBackCatalog() {
  const catalog = createBoardCatalog(makeRoot(), makeClock(1000));
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  catalog.rename("b", "a");
  return catalog;
}

// Spec: IMPS-273, FR-681
test("a rename back to the old ID drops the redirect from that ID", () => {
  const catalog = renamedBackCatalog();
  assert.deepEqual(catalog.redirectsTo("a").map((redirect) => redirect.oldBoardId), ["b"]);
  assert.equal(catalog.resolve("a").oldBoardId, undefined);
});

// Spec: FR-681
test("given a live redirect from an ID, rename of another Board to that ID refuses with BoardExists", () => {
  const catalog = renamedBackCatalog();
  catalog.add({ id: "x", title: "X" });
  assert.throws(() => catalog.rename("x", "b"), { code: "BoardExists" });
});

// Spec: IMPS-277, FR-675, IMPS-278, ADR-013
// Why: The catalog makes one try per call; the BoardLifecycleStateMachine counts the tries and waits with the FolderMoveRetryTimer.
test("given a folder that stays locked, when the catalog renames the Board, then one try fails, the redirect goes back, and nothing changes", () => {
  const root = makeRoot();
  let tryCount = 0;
  const locked = () => {
    tryCount += 1;
    throw Object.assign(new Error("locked"), { code: "EPERM" });
  };
  const catalog = createBoardCatalog(root, makeClock(1000), { moveOptions: { renameSync: locked, pauseMs: () => assert.fail("no blocking pause") } });
  catalog.add({ id: "a", title: "A" });
  assert.throws(() => catalog.rename("a", "b"), { code: "RenameFailed", status: 500 });
  assert.equal(tryCount, 1);
  assert.ok(catalog.get("a"));
  assert.equal(catalog.get("b"), null);
  assert.equal(catalog.resolve("b"), null);
  assert.deepEqual(readJson(path.join(root, "board-id-redirects.json")).redirects, []);
  assert.ok(fs.existsSync(path.join(root, "boards", "a", "meta.json")));
});

// Spec: IMPS-345
test("rename refuses a Board of a newer version, and its meta.json stays as it is", () => {
  const root = makeRoot();
  const newer = JSON.stringify({ formatVersion: 2, id: "n", title: "Newer title", createdMs: 1, lastUsedMs: 1 });
  fs.mkdirSync(path.join(root, "boards", "n"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "n", "meta.json"), newer);
  const catalog = createBoardCatalog(root, makeClock(1000));
  assert.throws(() => catalog.rename("n", "n2"), { code: "UnsupportedDataVersion", status: 500 });
  assert.equal(fs.readFileSync(path.join(root, "boards", "n", "meta.json"), "utf8"), newer);
  assert.equal(fs.existsSync(path.join(root, "boards", "n2")), false);
  assert.equal(catalog.resolve("n2"), null);
  assert.deepEqual(catalog.redirectsTo("n2"), []);
});

// Why: A catalog whose Board "a" was renamed to "b" and then archived.
// @purity non-pure
function archivedRenamedCatalog() {
  const root = makeRoot();
  const catalog = createBoardCatalog(root, makeClock(1000));
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  const archived = catalog.archive("b");
  return { root, catalog, archived };
}

// Spec: FR-711, FR-216
test("archive moves the folder to archive/, and a redirect to the archived Board resolves to nothing", () => {
  const { root, archived, catalog } = archivedRenamedCatalog();
  assert.equal(archived.isArchived, true);
  assert.ok(fs.existsSync(path.join(root, "archive", "b", "meta.json")));
  assert.equal(catalog.resolve("a"), null);
  assert.equal(catalog.resolve("b").entry.isArchived, true);
  assert.equal(createBoardCatalog(root, makeClock(2000)).get("b").isArchived, true);
});

// Spec: FR-216
test("restore moves the folder back, and the redirect resolves again", () => {
  const { catalog } = archivedRenamedCatalog();
  const restored = catalog.restore("b");
  assert.equal(restored.isArchived, false);
  assert.equal(catalog.resolve("a").entry.id, "b");
});

// Spec: FR-216
test("given a Board that is not archived, restore refuses with BoardExists", () => {
  const { catalog } = archivedRenamedCatalog();
  catalog.restore("b");
  assert.throws(() => catalog.restore("b"), { code: "BoardExists" });
});

// Why: A catalog whose Board "a" was renamed to "b" and then removed.
// @purity non-pure
function removedRenamedCatalog() {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  fs.writeFileSync(path.join(root, "boards", "b", "svg-links.json"), "{}");
  const removal = catalog.remove("b");
  return { root, clock, catalog, removal };
}

// Spec: IMPS-296, FR-712
test("remove removes the Board Folder and drops the redirects of the Board", () => {
  const { root, catalog, removal } = removedRenamedCatalog();
  assert.deepEqual(removal, { isRemovedNow: true });
  assert.equal(catalog.get("b"), null);
  assert.equal(catalog.resolve("a"), null);
  assert.equal(fs.existsSync(path.join(root, "boards", "b")), false);
  assert.deepEqual(readJson(path.join(root, "board-id-redirects.json")).redirects, []);
});

// Spec: FR-1085, IMPS-652
test("given leftovers in .deleting, the next start removes only the rest of a delete", () => {
  const { root, clock } = removedRenamedCatalog();
  const put = (name, file) => {
    fs.mkdirSync(path.join(root, ".deleting", name, "files"), { recursive: true });
    fs.writeFileSync(path.join(root, ".deleting", name, file), "x");
  };
  put("c-1700000000000", "token.txt");
  fs.mkdirSync(path.join(root, ".deleting", "d-1700000000000"));
  for (const name of ["photo-2024", "of the user", "e-1700000000000"]) put(name, "own.txt");
  put("photo-2025", "board.json");
  createBoardCatalog(root, clock);
  assert.deepEqual(fs.readdirSync(path.join(root, ".deleting")).sort(), ["e-1700000000000", "of the user", "photo-2024", "photo-2025"], "only the rest of a delete goes");
});

// Spec: FR-712
test("given a Board that was removed, remove refuses with UnknownBoard", () => {
  const { catalog } = removedRenamedCatalog();
  assert.throws(() => catalog.remove("b"), { code: "UnknownBoard" });
});

// Why: A Data Root with a meta.json of a newer version (n), a broken one (k), and one with no formatVersion (m).
// @purity non-pure
function catalogOfNewerBrokenAndOldMeta() {
  const root = makeRoot();
  const newer = JSON.stringify({ formatVersion: 2, id: "n", title: "N", createdMs: 1, lastUsedMs: 1 });
  fs.mkdirSync(path.join(root, "boards", "n"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "n", "meta.json"), newer);
  fs.mkdirSync(path.join(root, "boards", "k"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "k", "meta.json"), "{");
  fs.mkdirSync(path.join(root, "boards", "m"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "m", "meta.json"), JSON.stringify({ id: "m", title: "M", createdMs: 3, lastUsedMs: 4 }));
  const catalog = createBoardCatalog(root, makeClock(1000));
  return { root, newer, catalog };
}

// Spec: IMPS-345, IMPS-346
test("a meta.json of a newer version stays as it is, and update of its Board refuses with UnsupportedDataVersion", () => {
  const { root, newer, catalog } = catalogOfNewerBrokenAndOldMeta();
  assert.equal(catalog.get("n").isUnsupported, true);
  assert.equal(fs.readFileSync(path.join(root, "boards", "n", "meta.json"), "utf8"), newer);
  assert.throws(() => catalog.update("n", { title: "x" }), { code: "UnsupportedDataVersion" });
});

// Spec: IMPS-542
test("a meta.json with no formatVersion reads as version 1", () => {
  const { catalog } = catalogOfNewerBrokenAndOldMeta();
  assert.equal(catalog.get("m").title, "M", "no v reads as v 1");
});

// Spec: IMPS-345, FR-041
test("a broken meta.json is kept aside, written again, and told with a warning", () => {
  const { root, catalog } = catalogOfNewerBrokenAndOldMeta();
  assert.equal(catalog.get("k").title, "k");
  assert.ok(fs.existsSync(path.join(root, "boards", "k", "meta.json.broken-1000")));
  assert.equal(readJson(path.join(root, "boards", "k", "meta.json")).formatVersion, 1);
  const warnings = catalog.takeWarnings();
  assert.equal(warnings.length, 2);
  assert.deepEqual(catalog.takeWarnings(), []);
});

// Spec: FR-045, IMPS-420
test("each Board gets a random Token of 18 bytes in token.txt of its Board Folder, and the next start reads it again", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-token-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalog = createBoardCatalog(root, () => 1);
  const tokens = ["a", "b"].map((id) => catalog.add({ id, title: id }).token);
  assert.deepEqual(tokens.map((token) => Buffer.from(token, "base64url").length), [18, 18]);
  assert.notEqual(tokens[0], tokens[1]);
  assert.equal(fs.readFileSync(path.join(root, "boards", "a", "token.txt"), "utf8").trim(), tokens[0]);
  assert.equal(createBoardCatalog(root, () => 2).get("a").token, tokens[0]);
});

// Why: A Data Root with Boards a and b and a copy "a - Copy", started while token.txt of a is held.
// @purity non-pure
function catalogWithHeldTokenAndBadFolderName(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-held-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const first = createBoardCatalog(root, () => 1);
  const { token } = first.add({ id: "a", title: "A" });
  first.add({ id: "b", title: "B" });
  fs.cpSync(first.pathsOfDataRoot.boardFolder("a"), path.join(first.pathsOfDataRoot.boards, "a - Copy"), { recursive: true });
  const real = fs.readFileSync;
  t.after(() => { fs.readFileSync = real; });
  fs.readFileSync = (file, ...rest) => {
    if (String(file) === path.join(first.pathsOfDataRoot.boardFolder("a"), "token.txt")) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    return real(file, ...rest);
  };
  const catalog = createBoardCatalog(root, () => 2);
  fs.readFileSync = real;
  return { catalog, token };
}

// Spec: FR-045, FR-201, FR-1038, FR-1092
test("given a held token.txt, the start goes on, the Board keeps its Token, and a folder with a wrong name is left out", (t) => {
  const { catalog, token } = catalogWithHeldTokenAndBadFolderName(t);
  assert.deepEqual(catalog.list().map((entry) => [entry.id, entry.isUnreadable]), [["a", true], ["b", false]]);
  assert.equal(catalog.refresh("a").token, token);
});

// Spec: FR-041, FR-1092
test("given a held token.txt and a folder with a wrong name, the catalog tells each with a warning", (t) => {
  const { catalog } = catalogWithHeldTokenAndBadFolderName(t);
  assert.equal(catalog.takeWarnings().length, 2);
});

// Spec: FR-1069, IMPS-636
test("a Board whose folder was copied by hand gets a link of its own, the original keeps its link, and the catalog tells it", () => {
  const root = makeRoot();
  const first = createBoardCatalog(root, () => 5);
  const { token } = first.add({ id: "plan", title: "Plan" });
  fs.cpSync(path.join(root, "boards", "plan"), path.join(root, "boards", "a-copy"), { recursive: true });
  const second = createBoardCatalog(root, () => 6);
  const copied = second.get("a-copy").token;
  assert.equal(second.get("plan").token, token);
  assert.ok(copied !== token && copied.length >= 16);
  assert.match(second.takeWarnings().join(), /board a-copy had the link of board plan/);
  const third = createBoardCatalog(root, () => 7);
  assert.deepEqual([third.get("plan").token, third.get("a-copy").token, third.takeWarnings()], [token, copied, []]);
});

// Why: A Data Root with a folder of the user "photos" in boards/ and archive/, and an empty folder "cut".
// @purity non-pure
function catalogWithUserFolders() {
  const root = makeRoot();
  for (const parent of ["boards", "archive"]) {
    fs.mkdirSync(path.join(root, parent, "photos"), { recursive: true });
    fs.writeFileSync(path.join(root, parent, "photos", "a.txt"), "mine");
  }
  fs.mkdirSync(path.join(root, "boards", "cut"));
  return { root, catalog: createBoardCatalog(root, () => 5) };
}

// Spec: FR-203, FR-1093, FR-1094
test("a folder of the user in boards/ or archive/ becomes no Board, gets no file, and the catalog tells it", () => {
  const { root, catalog } = catalogWithUserFolders();
  assert.deepEqual(catalog.list(), []);
  const warnings = catalog.takeWarnings();
  assert.equal(warnings.length, 2);
  assert.match(warnings.join("\n"), /the folder "photos" in boards holds no board and was left out\nthe folder "photos" in archive holds no board/);
  for (const parent of ["boards", "archive"]) assert.deepEqual(fs.readdirSync(path.join(root, parent, "photos")), ["a.txt"]);
});

// Spec: FR-1096, IMPS-654
test("given a folder of the user, create of a Board with its name refuses with BoardExists", () => {
  const { catalog } = catalogWithUserFolders();
  assert.throws(() => catalog.add({ id: "photos", title: "P" }), { code: "BoardExists" });
});

// Spec: IMPS-653
test("given an empty folder in boards/, create of a Board with its name makes the Board in the folder", () => {
  const { catalog } = catalogWithUserFolders();
  assert.equal(catalog.add({ id: "cut", title: "Cut" }).id, "cut", "an empty folder is the rest of a cut, and the next Board takes it");
});

// Spec: FR-712, FR-1085, IMPS-652, IMPS-668
test("a removal that is cut leaves a file of the Board until the end, so the next start removes the rest", (t) => {
  const root = makeRoot();
  const catalog = createBoardCatalog(root, () => 1700000000000);
  catalog.add({ id: "a", title: "A" });
  fs.mkdirSync(path.join(root, "boards", "a", "unload-copies"));
  fs.writeFileSync(path.join(root, "boards", "a", "unload-copies", "x"), "x");
  const real = fs.unlinkSync;
  const mock = t.mock.method(fs, "unlinkSync", (target) => {
    if (path.basename(target) === "x") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    real(target);
  });
  assert.deepEqual(catalog.remove("a"), { isRemovedNow: false });
  assert.match(catalog.takeWarnings().join(), /could not be removed now \(EBUSY\)/, "the warning tells the code of the cut");
  mock.mock.restore();
  assert.ok(fs.readdirSync(path.join(root, ".deleting", "a-1700000000000")).includes("token.txt"));
  createBoardCatalog(root, () => 1700000000001);
  assert.deepEqual(fs.readdirSync(path.join(root, ".deleting")), []);
});

// Spec: FR-201
test("given a boards folder that cannot be read, when the catalog starts, then it throws FileUnreadable and shows no empty Data Root", (t) => {
  const root = makeRoot();
  fs.mkdirSync(path.join(root, "boards"));
  const real = fs.readdirSync;
  t.mock.method(fs, "readdirSync", (target, ...rest) => {
    if (path.basename(String(target)) === "boards") throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return real(target, ...rest);
  });
  assert.throws(() => createBoardCatalog(root, () => 1700000000000), (error) => error.code === "FileUnreadable" && /EACCES/.test(error.message));
});

// Spec: IMPS-282, FR-855
test("given redirects of a wrong form in board-id-redirects.json, when the catalog starts, then it leaves them out and warns", () => {
  const root = makeRoot();
  const good = { oldBoardId: "old", newBoardId: "new", expiresAtMs: 1800000000000 };
  fs.writeFileSync(path.join(root, "board-id-redirects.json"), JSON.stringify({ formatVersion: 1, redirects: [good, { oldBoardId: 1 }, null] }));
  const catalog = createBoardCatalog(root, () => 1700000000000);
  assert.match(catalog.takeWarnings().join(), /had 2 redirects of a wrong form/);
});

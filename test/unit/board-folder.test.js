"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES, FORWARD_LIFETIME_MS, boardFolderPaths, createBoardCatalog, dataLayout,
  forwardsAfterRename, moveBoardFolder,
} = require("../../skills/debug-board-server/scripts/lib/board-folder");
const {
  createFileStore, createSnapshotStore, dataVersionOf, loadBaseline, loadBoard, loadFiles, saveBoard, saveFile,
} = require("../../skills/debug-board-server/scripts/lib/data-files");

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
test("dataLayout puts every path of 5.4 under the Data Root", () => {
  const root = path.resolve("data-root");
  const layout = dataLayout(root);
  assert.equal(layout.dataVersion, path.join(root, "data-version.json"));
  assert.equal(layout.migrationLock, path.join(root, "migration.lock"));
  assert.equal(layout.migratingReady, path.join(root, "migrating", "ready.json"));
  assert.equal(layout.aliases, path.join(root, "aliases.json"));
  assert.equal(layout.debugLog, path.join(root, "debug.log"));
  assert.equal(layout.debugLogOld, path.join(root, "debug.1.log"));
  assert.equal(layout.serverLog, path.join(root, "server.log"));
  assert.equal(layout.lan.ca, path.join(root, "lan", "ca.crt"));
  assert.equal(layout.boardFolder("a"), path.join(root, "boards", "a"));
  assert.equal(layout.archiveFolder("a"), path.join(root, "archive", "a"));
  assert.equal(layout.trashFolder("a", 5), path.join(root, ".trash", "a-5"));
  const paths = boardFolderPaths(layout.boardFolder("a"));
  assert.equal(paths.sends, path.join(root, "boards", "a", "sends.json"));
  assert.equal(paths.svgLinks, path.join(root, "boards", "a", "svg-links.json"));
  assert.equal(paths.meta, path.join(root, "boards", "a", "meta.json"));
});

// Spec: IMPS-542, IMPS-345, IMPS-346
test("a file with no v reads as version 1; a newer v is refused and the file stays as it is (R-277)", () => {
  assert.equal(dataVersionOf({ elements: [] }, 1, "board.json"), 1);
  assert.equal(dataVersionOf({ v: 1 }, 1, "board.json"), 1);
  assert.throws(() => dataVersionOf({ v: 2 }, 1, "board.json"), { code: "UnsupportedDataVersion", status: 500 });
  assert.throws(() => dataVersionOf({ v: "1" }, 1, "board.json"), (error) => error.code === undefined);
  const root = makeRoot();
  const boardPath = path.join(root, "board.json");
  fs.writeFileSync(boardPath, JSON.stringify({ elements: [{ id: "a" }] }));
  assert.deepEqual(loadBoard(boardPath, 1).elements, [{ id: "a" }]);
  const newer = JSON.stringify({ v: 2, elements: [] });
  fs.writeFileSync(boardPath, newer);
  assert.throws(() => loadBoard(boardPath, 1), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(boardPath, "utf8"), newer, "unchanged");
  saveBoard(boardPath, [{ id: "b" }]);
  assert.equal(readJson(boardPath).v, 1, "a written file carries v");
});

// Spec: IMPS-416, IMPS-417, IMPS-418
test("a broken board.json is kept aside and the Board starts empty", () => {
  const root = makeRoot();
  const boardPath = path.join(root, "board.json");
  fs.writeFileSync(boardPath, JSON.stringify({ v: 0, elements: [] }));
  const loaded = loadBoard(boardPath, 77);
  assert.deepEqual(loaded.elements, []);
  assert.match(loaded.warning, /kept as board\.json\.broken-77/);
  assert.ok(fs.existsSync(`${boardPath}.broken-77`));
});

// Spec: IMPS-72, IMPS-346, IMPS-542
test("baseline.json reads with or without v, and a newer v is refused", () => {
  const root = makeRoot();
  const baselinePath = path.join(root, "baseline.json");
  assert.equal(loadBaseline(baselinePath), null);
  fs.writeFileSync(baselinePath, JSON.stringify({ items: [{ id: "a" }] }));
  assert.deepEqual(loadBaseline(baselinePath), [{ id: "a" }]);
  fs.writeFileSync(baselinePath, JSON.stringify({ v: 9, items: [] }));
  assert.throws(() => loadBaseline(baselinePath), { code: "UnsupportedDataVersion" });
});

// Spec: IMPS-82, IMPS-541, IMPS-542
test("image files are written with v and read without it; old files with no v still read", () => {
  const root = makeRoot();
  const filesDir = path.join(root, "files");
  saveFile(filesDir, { id: "abcdefgh", mimeType: "image/png", dataURL: "data:image/png;base64,AA==", created: 1 });
  assert.equal(readJson(path.join(filesDir, "abcdefgh.json")).v, 1);
  fs.writeFileSync(path.join(filesDir, "old00000.json"), JSON.stringify({ id: "old00000", mimeType: "image/png", dataURL: "x", created: 2 }));
  fs.writeFileSync(path.join(filesDir, "broken00.json"), "{");
  const files = loadFiles(filesDir).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(files.map((file) => file.id), ["abcdefgh", "old00000"]);
  assert.equal("v" in files[0], false);
  fs.writeFileSync(path.join(filesDir, "newer000.json"), JSON.stringify({ v: 2, id: "newer000" }));
  assert.throws(() => loadFiles(filesDir), { code: "UnsupportedDataVersion" });
});

// Spec: IMPS-151, ADR-013
test("the file and Snapshot stores follow pathsOf, so a renamed Board Folder is used at once", () => {
  const root = makeRoot();
  let paths = boardFolderPaths(path.join(root, "a"));
  const files = createFileStore(() => paths);
  const snapshots = createSnapshotStore(() => paths, () => 5);
  files.write({ id: "abcdefgh", mimeType: "image/png", dataURL: "d", created: 1 });
  snapshots.write(1, { opId: 1, kind: "draw", atMs: 1, elements: [], changed: [] });
  fs.renameSync(path.join(root, "a"), path.join(root, "b"));
  paths = boardFolderPaths(path.join(root, "b"));
  assert.equal(files.readAll().length, 1);
  assert.equal(snapshots.read(1).kind, "draw");
  snapshots.write(2, { opId: 2, kind: "edit", atMs: 2, elements: [], changed: [] });
  assert.ok(fs.existsSync(path.join(root, "b", "snapshots", "2.json")));
  assert.equal(fs.existsSync(path.join(root, "a")), false, "the old folder is not made again");
});

// Spec: IMPS-345, IMPS-346
test("a Snapshot of a newer version stops the load and stays as it is", () => {
  const root = makeRoot();
  const store = createSnapshotStore(path.join(root, "snapshots"), () => 9);
  store.write(3, { opId: 3, kind: "edit", atMs: 1, elements: [], changed: [] });
  fs.writeFileSync(path.join(root, "snapshots", "4.json"), JSON.stringify({ v: 2, opId: 4, elements: [], changed: [] }));
  assert.throws(() => store.readAll(), { code: "UnsupportedDataVersion" });
  assert.ok(fs.existsSync(path.join(root, "snapshots", "4.json")));
  fs.writeFileSync(path.join(root, "snapshots", "4.json"), JSON.stringify({ opId: 4, elements: [], changed: [] }));
  assert.deepEqual(store.readAll().snapshots.map((s) => s.opId).sort(), [3, 4], "no v reads as v 1");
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

// Spec: IMPS-277, FR-675
test("moveBoardFolder fails after 5 tries and leaves the folder whole; a target that exists fails at once", () => {
  const root = makeRoot();
  const from = path.join(root, "a");
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, "board.json"), "{}");
  let calls = 0;
  const locked = () => {
    calls += 1;
    throw Object.assign(new Error("locked"), { code: "EBUSY" });
  };
  assert.throws(() => moveBoardFolder(from, path.join(root, "b"), { renameSync: locked, pauseMs: () => {} }), {
    code: "FolderMoveFailed",
  });
  assert.equal(calls, 5);
  assert.ok(fs.existsSync(path.join(from, "board.json")));
  fs.mkdirSync(path.join(root, "c"));
  calls = 0;
  assert.throws(() => moveBoardFolder(from, path.join(root, "c"), { renameSync: locked }), { code: "FolderMoveFailed" });
  assert.equal(calls, 0);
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
  assert.deepEqual(meta, { v: 1, id: "plan", title: "Plan", createdMs: 1000, lastUsedMs: 1000 });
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
test("add refuses an ID that a Board, an archived Board, or a live forward uses", () => {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  catalog.add({ id: "a", title: "A" });
  catalog.add({ id: "old", title: "Old" });
  catalog.archive("old");
  catalog.add({ id: "b", title: "B" });
  catalog.rename("b", "c");
  assert.throws(() => catalog.add({ id: "a", title: "x" }), (error) => error.code === "BoardExists"
    && error.status === 409 && error.details.title === "A" && error.details.archived === undefined);
  assert.throws(() => catalog.add({ id: "old", title: "x" }), (error) => error.details.archived === true);
  assert.throws(() => catalog.add({ id: "b", title: "x" }), (error) => error.details.title === "B");
  clock.advance(FORWARD_LIFETIME_MS + 1);
  assert.equal(catalog.add({ id: "b", title: "new B" }).title, "new B", "an ended forward frees the ID");
});

// Spec: IMPS-273, IMPS-274, FR-668, IMPS-279, FR-678
test("rename adds a forward, moves the folder, keeps the Token, and resolves the old ID for 30 days", () => {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  const before = catalog.add({ id: "a", title: "A" });
  const renamed = catalog.rename("a", "b");
  assert.equal(renamed.id, "b");
  assert.equal(renamed.token, before.token);
  assert.equal(fs.existsSync(path.join(root, "boards", "a")), false);
  assert.equal(readJson(path.join(root, "boards", "b", "meta.json")).id, "b");
  assert.equal(catalog.pathsOf("b").folder, path.join(root, "boards", "b"));
  assert.deepEqual(readJson(path.join(root, "aliases.json")), {
    v: 1, forwards: [{ oldId: "a", newId: "b", expiresAtMs: 1000 + FORWARD_LIFETIME_MS }],
  });
  const resolved = catalog.resolve("a");
  assert.equal(resolved.entry.id, "b");
  assert.equal(resolved.movedFrom, "a");
  clock.advance(29 * DAY_MS);
  assert.equal(catalog.resolve("a").entry.id, "b");
  clock.advance(DAY_MS);
  assert.equal(catalog.resolve("a"), null, "after 30 days the old ID gives NoSuchBoard");
  const restarted = createBoardCatalog(root, clock);
  assert.deepEqual(readJson(path.join(root, "aliases.json")).forwards, [], "the next start removes the ended forward");
  assert.equal(restarted.get("b").token, before.token);
});

// Spec: IMPS-273, FR-681
test("a chain a to b to c keeps a to c, and a rename back drops the forward from the new ID", () => {
  const forwards = forwardsAfterRename([{ oldId: "a", newId: "b", expiresAtMs: 50 }], "b", "c", 10);
  assert.deepEqual(forwards, [
    { oldId: "a", newId: "c", expiresAtMs: 50 },
    { oldId: "b", newId: "c", expiresAtMs: 10 + FORWARD_LIFETIME_MS },
  ]);
  const root = makeRoot();
  const catalog = createBoardCatalog(root, makeClock(1000));
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  catalog.rename("b", "a");
  assert.deepEqual(catalog.forwardsTo("a").map((forward) => forward.oldId), ["b"]);
  assert.equal(catalog.resolve("a").movedFrom, null);
  catalog.add({ id: "x", title: "X" });
  assert.throws(() => catalog.rename("x", "b"), { code: "BoardExists" });
});

// Spec: IMPS-277, FR-675, IMPS-278
test("a rename that fails 5 times takes the forward back and changes nothing", () => {
  const root = makeRoot();
  const locked = () => {
    throw Object.assign(new Error("locked"), { code: "EPERM" });
  };
  const catalog = createBoardCatalog(root, makeClock(1000), { moveOptions: { renameSync: locked, pauseMs: () => {} } });
  catalog.add({ id: "a", title: "A" });
  assert.throws(() => catalog.rename("a", "b"), { code: "RenameFailed", status: 500 });
  assert.ok(catalog.get("a"));
  assert.equal(catalog.get("b"), null);
  assert.equal(catalog.resolve("b"), null);
  assert.deepEqual(readJson(path.join(root, "aliases.json")).forwards, []);
  assert.ok(fs.existsSync(path.join(root, "boards", "a", "meta.json")));
});

// Spec: IMPS-345
test("rename refuses a Board of a newer version, and its meta.json stays as it is", () => {
  const root = makeRoot();
  const newer = JSON.stringify({ v: 2, id: "n", title: "Newer title", createdMs: 1, lastUsedMs: 1 });
  fs.mkdirSync(path.join(root, "boards", "n"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "n", "meta.json"), newer);
  const catalog = createBoardCatalog(root, makeClock(1000));
  assert.throws(() => catalog.rename("n", "n2"), { code: "UnsupportedDataVersion", status: 500 });
  assert.equal(fs.readFileSync(path.join(root, "boards", "n", "meta.json"), "utf8"), newer);
  assert.equal(fs.existsSync(path.join(root, "boards", "n2")), false);
  assert.equal(catalog.resolve("n2"), null);
  assert.deepEqual(catalog.forwardsTo("n2"), []);
});

// Spec: FR-711, FR-216
test("archive and restore move the folder; a forward to an archived Board resolves to nothing", () => {
  const root = makeRoot();
  const catalog = createBoardCatalog(root, makeClock(1000));
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  const archived = catalog.archive("b");
  assert.equal(archived.archived, true);
  assert.ok(fs.existsSync(path.join(root, "archive", "b", "meta.json")));
  assert.equal(catalog.resolve("a"), null);
  assert.equal(catalog.resolve("b").entry.archived, true);
  assert.equal(createBoardCatalog(root, makeClock(2000)).get("b").archived, true);
  const restored = catalog.restore("b");
  assert.equal(restored.archived, false);
  assert.equal(catalog.resolve("a").entry.id, "b");
  assert.throws(() => catalog.restore("b"), { code: "BoardExists" });
});

// Spec: IMPS-296, FR-712
test("remove moves the folder to .trash, removes it, and drops the forwards; a leftover goes at the next start", () => {
  const root = makeRoot();
  const clock = makeClock(1000);
  const catalog = createBoardCatalog(root, clock);
  catalog.add({ id: "a", title: "A" });
  catalog.rename("a", "b");
  fs.writeFileSync(path.join(root, "boards", "b", "svg-links.json"), "{}");
  assert.deepEqual(catalog.remove("b"), { isRemovedNow: true });
  assert.equal(catalog.get("b"), null);
  assert.equal(catalog.resolve("a"), null);
  assert.equal(fs.existsSync(path.join(root, "boards", "b")), false);
  assert.deepEqual(readJson(path.join(root, "aliases.json")).forwards, []);
  fs.mkdirSync(path.join(root, ".trash", "c-5"), { recursive: true });
  createBoardCatalog(root, clock);
  assert.deepEqual(fs.readdirSync(path.join(root, ".trash")), []);
  assert.throws(() => catalog.remove("b"), { code: "NoSuchBoard" });
});

// Spec: IMPS-345
test("a meta.json of a newer version stays as it is; a broken one is kept aside with a warning", () => {
  const root = makeRoot();
  const newer = JSON.stringify({ v: 2, id: "n", title: "N", createdMs: 1, lastUsedMs: 1 });
  fs.mkdirSync(path.join(root, "boards", "n"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "n", "meta.json"), newer);
  fs.mkdirSync(path.join(root, "boards", "k"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "k", "meta.json"), "{");
  fs.mkdirSync(path.join(root, "boards", "m"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "m", "meta.json"), JSON.stringify({ id: "m", title: "M", createdMs: 3, lastUsedMs: 4 }));
  const catalog = createBoardCatalog(root, makeClock(1000));
  assert.equal(catalog.get("n").isUnsupported, true);
  assert.equal(fs.readFileSync(path.join(root, "boards", "n", "meta.json"), "utf8"), newer);
  assert.throws(() => catalog.update("n", { title: "x" }), { code: "UnsupportedDataVersion" });
  assert.equal(catalog.get("m").title, "M", "no v reads as v 1");
  assert.equal(catalog.get("k").title, "k");
  assert.ok(fs.existsSync(path.join(root, "boards", "k", "meta.json.broken-1000")));
  assert.equal(readJson(path.join(root, "boards", "k", "meta.json")).v, 1);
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

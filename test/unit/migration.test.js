"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  DEFAULT_BOARD_TITLE, MIGRATION_WAIT_LIMIT_MS, forgetKeptFolder, checkMigrationDue, isProcessAlive, readKeptFolder, migrateIfNeeded,
  moveFormerCertSettings,
} = require("../../skills/debug-board-server/scripts/lib/migration");
const { createBoardCatalog, lanFolderPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");

// Why: The pid of a process that does not run; the tests pass their own process check anyway.
const DEAD_PID = 999999;
const WORK_FOLDER = ".grwb-migrating";

// Why: Every test makes its own Data Root in the temp folder, never the owner's data folder.
// @purity non-pure
function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wbs-migrate-"));
}

// Summary: makeWorkFolder shall make the working folder of a migration with its mark, as a run that was cut leaves it.
// @purity non-pure
function makeWorkFolder(root) {
  fs.mkdirSync(path.join(root, WORK_FOLDER), { recursive: true });
  fs.writeFileSync(path.join(root, WORK_FOLDER, "made-by-gr-whiteboard"), "");
}

// @purity semi-pure-mutable
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// Summary: makeOldBoard shall write a 0.7.x data folder `<root>/board/` with a Board, a Token, an image, a Snapshot, and the CA.
// @purity non-pure
function makeOldBoard(root) {
  const old = path.join(root, "board");
  fs.mkdirSync(path.join(old, "files"), { recursive: true });
  fs.mkdirSync(path.join(old, "snapshots"), { recursive: true });
  fs.writeFileSync(path.join(old, "board.json"), JSON.stringify({ v: 1, elements: [{ id: "e1" }] }));
  fs.writeFileSync(path.join(old, "token.txt"), "TOKEN0123456789abcdef\n");
  fs.writeFileSync(path.join(old, "baseline.json"), JSON.stringify({ v: 1, items: [] }));
  fs.writeFileSync(path.join(old, "files", "abcdefgh.json"), JSON.stringify({ id: "abcdefgh" }));
  fs.writeFileSync(path.join(old, "snapshots", "1.json"), JSON.stringify({ v: 1, opId: 1, elements: [], changed: [] }));
  fs.writeFileSync(path.join(old, "ca.crt"), "CA");
  fs.writeFileSync(path.join(old, "ca-key.pem"), "CAKEY");
  fs.writeFileSync(path.join(old, "cert.pem"), "CERT");
  fs.writeFileSync(path.join(old, "server.log"), "old log");
  return old;
}

// @purity non-pure
function testPorts(extra = {}) {
  return { nowMs: () => 5000, bootMs: 0, pid: 4242, isProcessAlive: () => false, processStartMs: () => null, pauseMs: () => {}, ...extra };
}

// Summary: assertMigrated shall check the layout of 0.8.0 after a migration of `makeOldBoard`.
// @purity semi-pure-mutable
function assertMigrated(root) {
  assert.deepEqual(readJson(path.join(root, "data-version.json")), { formatVersion: 2 });
  const folder = path.join(root, "boards", "default");
  assert.deepEqual(readJson(path.join(folder, "board.json")).elements, [{ id: "e1" }]);
  assert.equal(fs.readFileSync(path.join(folder, "token.txt"), "utf8"), "TOKEN0123456789abcdef\n");
  assert.ok(fs.existsSync(path.join(folder, "files", "abcdefgh.json")));
  assert.ok(fs.existsSync(path.join(folder, "snapshots", "1.json")));
  assert.equal(readJson(path.join(folder, "meta.json")).title, DEFAULT_BOARD_TITLE);
  assert.equal(readJson(path.join(folder, "meta.json")).formatVersion, 1);
  assert.deepEqual(readJson(path.join(folder, "sends.json")), { formatVersion: 1, sendCount: 0, sends: [] });
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca.crt"), "utf8"), "CA");
  assert.equal(fs.readFileSync(path.join(root, "lan", "cert.pem"), "utf8"), "CERT");
  assert.equal(fs.existsSync(path.join(folder, "server.log")), false);
  assert.equal(fs.existsSync(path.join(root, "board")), false);
  assert.ok(fs.existsSync(path.join(root, "board.migrated", "board.json")), "board.migrated is kept");
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER)), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
}

// Spec: IMPS-256, IMPS-540
test("given a Data Root with no board folder, when the migration runs, then the Data Root only gets data-version.json and the outcome is Fresh", () => {
  const root = path.join(makeRoot(), "new-root");
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Fresh" });
  assert.deepEqual(readJson(path.join(root, "data-version.json")), { formatVersion: 2 });
  assert.deepEqual(fs.readdirSync(root), ["data-version.json"]);
});

// Spec: IMPS-256, IMPS-540
test("given a Data Root that a migration made Fresh, when the migration runs again, then it does nothing and the outcome is Done", () => {
  const root = path.join(makeRoot(), "new-root");
  migrateIfNeeded(root, testPorts());
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" });
});

// Spec: IMPS-347, FR-968, FR-969
test("given a data-version.json above 2, when the migration runs, then it stops with MigrationFailed and changes nothing", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const versionPath = path.join(root, "data-version.json");
  fs.writeFileSync(versionPath, JSON.stringify({ formatVersion: 3 }));
  const namesBefore = fs.readdirSync(root).sort();
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => {
    assert.equal(error.code, "MigrationFailed");
    assert.deepEqual(error.details, { step: "version", foundVersion: 3, knownVersion: 2 });
    return true;
  });
  assert.equal(fs.readFileSync(versionPath, "utf8"), JSON.stringify({ formatVersion: 3 }));
  assert.deepEqual(fs.readdirSync(root).sort(), namesBefore);
});

// Spec: IMPS-347, IMPS-256
test("given no board folder and a data-version.json of version 2 or one that is empty or broken, when the migration runs, then the outcome is Done", () => {
  const root = makeRoot();
  const versionPath = path.join(root, "data-version.json");
  for (const text of ["{", "", "\0\0", "{\"formatVersion\":2,\"kept", "{ \"formatVersion\": 2 }", JSON.stringify({ formatVersion: 2 })]) {
    fs.writeFileSync(versionPath, text);
    assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" }, text);
  }
});

// Spec: IMPS-264, IMPS-347
test("a newer version that another process writes during the wait stops this process too", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: 31337, startedMs: 1 }));
  const ports = testPorts({
    isProcessAlive: () => true,
    pauseMs: () => fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ formatVersion: 3 })),
  });
  assert.throws(() => migrateIfNeeded(root, ports), (error) => error.code === "MigrationFailed" && error.details.foundVersion === 3);
  assert.ok(fs.existsSync(path.join(root, "migration.lock")), "the lock of the other process stays");
});

// Spec: IMPS-257, IMPS-258, IMPS-259, IMPS-260, IMPS-261, IMPS-262, IMPS-263, FR-953
test("given a board folder of 0.7.x, when the migration runs, then board/ becomes boards/default/ and lan/ with the same Token and CA, and board.migrated stays", () => {
  const root = makeRoot();
  makeOldBoard(root);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assertMigrated(root);
  const catalog = createBoardCatalog(root, () => 6000);
  assert.equal(catalog.get("default").token, "TOKEN0123456789abcdef");
  assert.equal(catalog.get("default").title, DEFAULT_BOARD_TITLE);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" });
});

// Spec: SCN-445, GL-4, FR-1019, IMPS-566, IMPS-567, IMPS-744
test("SCN-445: The migration writes the new keys", () => {
  const root = makeRoot();
  const old = makeOldBoard(root);
  const item = { id: "a", type: "line", shape: "0,0 5,5", byClaude: true, style: {} };
  const snapshot = { v: 1, opId: 3, kind: "draw", atMs: 7, elements: [], changed: [{ id: "a", version: 1 }] };
  const info = { addresses: ["10.0.0.2"], named: ["10.0.0.2"], caSerial: "01", createdMs: 1, notAfterMs: 2 };
  fs.writeFileSync(path.join(old, "baseline.json"), JSON.stringify({ v: 1, items: [item, null] }));
  fs.writeFileSync(path.join(old, "snapshots", "3.json"), JSON.stringify(snapshot));
  fs.writeFileSync(path.join(old, "snapshots", "4.json"), "{broken");
  fs.writeFileSync(path.join(old, "snapshots", "last-op-id.json"), JSON.stringify({ v: 1, opId: 4 }));
  fs.writeFileSync(path.join(old, "cert-info.json"), JSON.stringify(info));
  fs.mkdirSync(path.join(old, "exports"));
  fs.writeFileSync(path.join(old, "exports", "one.excalidraw"), "copy");
  const bytesOf = (folder) => fs.readdirSync(folder, { recursive: true }).map(String).sort()
    .map((name) => [name, fs.statSync(path.join(folder, name)).isFile() ? fs.readFileSync(path.join(folder, name), "utf8") : null]);
  const before = bytesOf(old);
  migrateIfNeeded(root, testPorts());
  const folder = path.join(root, "boards", "default");
  assert.deepEqual(readJson(path.join(folder, "baseline.json")), { formatVersion: 2, items: [{ id: "a", type: "line", points: "0,0 5,5", isByClaude: true, style: {} }, null] });
  assert.deepEqual(readJson(path.join(folder, "snapshots", "3.json")), { formatVersion: 2, opId: 3, opKind: "draw", atMs: 7, elements: [], changedElements: [{ id: "a", version: 1 }] });
  assert.equal(fs.readFileSync(path.join(folder, "snapshots", "4.json"), "utf8"), "{broken", "a broken file stays for its reader");
  assert.deepEqual(readJson(path.join(folder, "snapshots", "last-op-id.json")), { formatVersion: 1, opId: 4 });
  assert.deepEqual(readJson(path.join(root, "lan", "cert-settings.json")), {
    formatVersion: 2, lanAddresses: ["10.0.0.2"], certAddresses: ["10.0.0.2"], caSerial: "01", createdMs: 1, notAfterMs: 2,
  });
  assert.equal(fs.existsSync(path.join(root, "lan", "cert-info.json")), false, "the copy has the new name only");
  assert.equal(fs.readFileSync(path.join(folder, "unload-copies", "one.excalidraw"), "utf8"), "copy");
  assert.equal(fs.existsSync(path.join(folder, "exports")), false);
  assert.deepEqual(bytesOf(path.join(root, "board.migrated")), before);
});

// Spec: IMPS-745
test("given lan/cert-info.json and no cert-settings.json, when moveFormerCertSettings runs, then the file has the name cert-settings.json and the same content", () => {
  const lan = lanFolderPaths(path.join(makeRoot(), "lan"));
  fs.mkdirSync(lan.folder);
  fs.writeFileSync(lan.formerCertSettings, "{\"formatVersion\":2,\"caSerial\":\"01\"}");
  moveFormerCertSettings(lan);
  assert.deepEqual([fs.readFileSync(lan.certSettings, "utf8"), fs.existsSync(lan.formerCertSettings)], ["{\"formatVersion\":2,\"caSerial\":\"01\"}", false]);
});

// Spec: IMPS-745
test("given both lan/cert-info.json and cert-settings.json, when moveFormerCertSettings runs, then both files stay as they are", () => {
  const lan = lanFolderPaths(path.join(makeRoot(), "lan"));
  fs.mkdirSync(lan.folder);
  fs.writeFileSync(lan.formerCertSettings, "former");
  fs.writeFileSync(lan.certSettings, "now");
  moveFormerCertSettings(lan);
  assert.deepEqual([fs.readFileSync(lan.formerCertSettings, "utf8"), fs.readFileSync(lan.certSettings, "utf8")], ["former", "now"]);
});

// Spec: IMPS-745
test("given a lan folder with no cert-info.json, when moveFormerCertSettings runs, then it makes no file", () => {
  const lan = lanFolderPaths(path.join(makeRoot(), "lan"));
  fs.mkdirSync(lan.folder);
  moveFormerCertSettings(lan);
  assert.deepEqual(fs.readdirSync(lan.folder), []);
});

// Spec: IMPS-264, IMPS-265
test("given a cut before ready.json and the stale lock of the cut run, when the migration runs again, then it takes the lock and starts again from board/", () => {
  const root = makeRoot();
  makeOldBoard(root);
  makeWorkFolder(root);
  fs.mkdirSync(path.join(root, WORK_FOLDER, "boards", "default"), { recursive: true });
  fs.writeFileSync(path.join(root, WORK_FOLDER, "boards", "default", "board.json"), "{half");
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: DEAD_PID, startedMs: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Spec: IMPS-266
test("a cut after ready.json finishes the renames that remain", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.mkdirSync(path.join(root, "boards", "default"), { recursive: true });
  fs.cpSync(path.join(root, "board", "board.json"), path.join(root, "boards", "default", "board.json"));
  fs.cpSync(path.join(root, "board", "token.txt"), path.join(root, "boards", "default", "token.txt"));
  fs.cpSync(path.join(root, "board", "files"), path.join(root, "boards", "default", "files"), { recursive: true });
  fs.cpSync(path.join(root, "board", "snapshots"), path.join(root, "boards", "default", "snapshots"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "default", "meta.json"), JSON.stringify({ formatVersion: 1, id: "default", title: DEFAULT_BOARD_TITLE }));
  fs.writeFileSync(path.join(root, "boards", "default", "sends.json"), JSON.stringify({ formatVersion: 1, sendCount: 0, sends: [] }));
  makeWorkFolder(root);
  fs.mkdirSync(path.join(root, WORK_FOLDER, "lan"), { recursive: true });
  fs.writeFileSync(path.join(root, WORK_FOLDER, "lan", "ca.crt"), "CA");
  fs.writeFileSync(path.join(root, WORK_FOLDER, "lan", "cert.pem"), "CERT");
  fs.writeFileSync(path.join(root, WORK_FOLDER, "ready.json"), JSON.stringify({ formatVersion: 1 }));
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: DEAD_PID, startedMs: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Spec: IMPS-262, IMPS-266
test("a cut after board/ was renamed but before data-version.json still finishes", () => {
  const root = makeRoot();
  makeOldBoard(root);
  migrateIfNeeded(root, testPorts());
  fs.rmSync(path.join(root, "data-version.json"));
  makeWorkFolder(root);
  fs.writeFileSync(path.join(root, WORK_FOLDER, "ready.json"), JSON.stringify({ formatVersion: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Summary: failOnLanRename shall rename like fs.renameSync, but fail with EPERM on the rename to lan.
// @purity non-pure
function failOnLanRename(from, to) {
  if (path.basename(to) === "lan") throw Object.assign(new Error("locked"), { code: "EPERM" });
  fs.renameSync(from, to);
}

// Spec: IMPS-267, IMPS-270
test("given a rename to lan that fails, when the migration runs, then it throws MigrationFailed with the step rename", () => {
  const root = makeRoot();
  makeOldBoard(root);
  assert.throws(() => migrateIfNeeded(root, testPorts({ renameSync: failOnLanRename })), (error) => error.code === "MigrationFailed"
    && error.details.step === "rename");
});

// Spec: IMPS-267, IMPS-268, IMPS-269
test("given a rename to lan that fails, when the migration ends, then the renames of this run are taken back and board/ is as it was", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const before = fs.readdirSync(path.join(root, "board")).sort();
  assert.throws(() => migrateIfNeeded(root, testPorts({ renameSync: failOnLanRename })), { code: "MigrationFailed" });
  assert.deepEqual(fs.readdirSync(path.join(root, "board")).sort(), before);
  assert.equal(fs.existsSync(path.join(root, "boards")), false, "the rename of boards was taken back");
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER)), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
  assert.equal(fs.existsSync(path.join(root, "data-version.json")), false);
});

// Spec: IMPS-267, IMPS-269
test("given a migration whose rename to lan failed, when the next start runs the migration, then it migrates", () => {
  const root = makeRoot();
  makeOldBoard(root);
  assert.throws(() => migrateIfNeeded(root, testPorts({ renameSync: failOnLanRename })), { code: "MigrationFailed" });
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" }, "the next start migrates");
  assertMigrated(root);
});

// Spec: IMPS-267, IMPS-268
test("a failed write of data-version.json takes back all three renames", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const failVersion = () => {
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  };
  assert.throws(() => migrateIfNeeded(root, testPorts({ writeDataVersion: failVersion })), { code: "MigrationFailed" });
  assert.ok(fs.existsSync(path.join(root, "board", "board.json")));
  assert.equal(fs.existsSync(path.join(root, "board.migrated")), false);
  assert.equal(fs.existsSync(path.join(root, "boards")), false);
  assert.equal(fs.existsSync(path.join(root, "lan")), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
});

// Spec: IMPS-268, IMPS-269
test("a copy error removes migrating/ and the lock, and board/ stays", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const failCopy = () => {
    throw Object.assign(new Error("no space"), { code: "ENOSPC" });
  };
  assert.throws(() => migrateIfNeeded(root, testPorts({ copySync: failCopy })), (error) => error.details.step === "copy");
  assert.ok(fs.existsSync(path.join(root, "board", "board.json")));
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER)), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
});

// Spec: IMPS-264
test("a lock of a live process makes the caller wait until data-version.json appears", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const lockText = JSON.stringify({ pid: 31337, startedMs: 1 });
  fs.writeFileSync(path.join(root, "migration.lock"), lockText);
  let pauses = 0;
  const ports = testPorts({
    isProcessAlive: (pid) => pid === 31337,
    pauseMs: () => {
      pauses += 1;
      if (pauses === 3) fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ formatVersion: 2 }));
    },
  });
  assert.deepEqual(migrateIfNeeded(root, ports), { migrationOutcome: "DoneByOther" });
  assert.equal(pauses, 3);
  assert.equal(fs.readFileSync(path.join(root, "migration.lock"), "utf8"), lockText, "the lock of the other process stays");
  assert.ok(fs.existsSync(path.join(root, "board")), "this caller moved nothing");
});

// Spec: IMPS-264, IMPS-270
test("a lock of a live process that lasts 120 s fails with MigrationFailed", () => {
  assert.equal(MIGRATION_WAIT_LIMIT_MS, 120000);
  const root = makeRoot();
  makeOldBoard(root);
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: 31337, startedMs: 1 }));
  let nowMs = 0;
  const ports = testPorts({
    nowMs: () => nowMs,
    isProcessAlive: () => true,
    pauseMs: (ms) => {
      nowMs += ms;
    },
  });
  assert.throws(() => migrateIfNeeded(root, ports), (error) => error.code === "MigrationFailed" && error.details.step === "wait");
  assert.ok(nowMs >= 120000 && nowMs < 121000);
  assert.ok(fs.existsSync(path.join(root, "migration.lock")));
});

// Spec: IMPS-264
test("a lock from before the start of the computer is taken over, also when another program has its pid now", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: 31337, startedMs: 1000 }));
  const ports = testPorts({ bootMs: 2000, isProcessAlive: () => true, pauseMs: () => assert.fail("nobody holds the lock, so there is nothing to wait for") });
  assert.deepEqual(migrateIfNeeded(root, ports), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Why: The lock file gets a time 60 s back, and the migration reads the same clock as the file system; no test waits.
// Spec: IMPS-264
test("given an empty lock file older than the grace time, when the migration runs, then the lock counts as stale and the migration goes on", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const lockPath = path.join(root, "migration.lock");
  fs.writeFileSync(lockPath, "");
  const oldSeconds = (Date.now() - 60000) / 1000;
  fs.utimesSync(lockPath, oldSeconds, oldSeconds);
  assert.deepEqual(migrateIfNeeded(root, testPorts({ nowMs: Date.now })), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Spec: IMPS-264
test("given the pid of this process and the pid 0, when isProcessAlive checks them, then this process is alive and 0 is not", () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(0), false);
});

// Why: The state after a crash between the rename of `boards` and the rename of `lan`.
// @purity non-pure
function cutAfterBoards(root) {
  fs.cpSync(path.join(root, "board"), path.join(root, "boards", "default"), { recursive: true });
  makeWorkFolder(root);
  fs.mkdirSync(path.join(root, WORK_FOLDER, "lan"), { recursive: true });
  fs.writeFileSync(path.join(root, WORK_FOLDER, "ready.json"), JSON.stringify({ formatVersion: 1, isBoardsFolderMade: true }));
}

// @purity non-pure
function writeNewerWork(root) {
  fs.writeFileSync(path.join(root, "board", "board.json"), JSON.stringify({ v: 1, elements: [{ id: "e1" }, { id: "newer" }] }));
}

// @purity semi-pure-mutable
function migratedIds(root) {
  return readJson(path.join(root, "boards", "default", "board.json")).elements.map((element) => element.id);
}

// @purity pure
function failWhen(isFailing) {
  return (from, to) => {
    if (isFailing(path.basename(from), path.basename(to))) throw Object.assign(new Error("locked"), { code: "EPERM" });
    fs.renameSync(from, to);
  };
}

// Spec: IMPS-266, FR-653
test("while board/ is still there, the next run takes its newest data, not the copy of an earlier run", () => {
  const root = makeRoot();
  makeOldBoard(root);
  cutAfterBoards(root);
  writeNewerWork(root);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assert.deepEqual(migratedIds(root), ["e1", "newer"]);
  assert.ok(fs.existsSync(path.join(root, "board.migrated")));
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER)), false);
});

// Spec: IMPS-266, IMPS-267, FR-653
test("a failed run takes back the renames of an earlier run too, so later work in board/ is migrated", () => {
  const root = makeRoot();
  makeOldBoard(root);
  cutAfterBoards(root);
  const locked = testPorts({ renameSync: failWhen((from) => from === "board") });
  assert.throws(() => migrateIfNeeded(root, locked), (error) => error.details.step === "rename");
  assert.deepEqual(fs.readdirSync(root), ["board"], "only the old folder is left");
  writeNewerWork(root);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assert.deepEqual(migratedIds(root), ["e1", "newer"]);
});

// Summary: failWithLockedTakeBack shall run a migration in which the rename of board and the take-back of boards/default fail.
// @purity non-pure
function failWithLockedTakeBack(root) {
  makeOldBoard(root);
  const locked = testPorts({ renameSync: failWhen((from, to) => from === "board" || (from === "default" && to === "default" && fs.existsSync(path.join(root, "boards", "default")))) });
  assert.throws(() => migrateIfNeeded(root, locked), { code: "MigrationFailed" });
}

// Spec: IMPS-267, IMPS-269
test("given a rename that cannot be taken back, when the failed migration ends, then boards/ and migrating/ready.json stay and the lock is gone", () => {
  const root = makeRoot();
  failWithLockedTakeBack(root);
  assert.ok(fs.existsSync(path.join(root, "boards")));
  assert.ok(fs.existsSync(path.join(root, WORK_FOLDER, "ready.json")));
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
});

// Spec: IMPS-266, IMPS-267, IMPS-269
test("given a failed migration whose rename could not be taken back and later work in board/, when the next run starts, then it migrates the newest data", () => {
  const root = makeRoot();
  failWithLockedTakeBack(root);
  writeNewerWork(root);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assert.deepEqual(migratedIds(root), ["e1", "newer"]);
});

// Spec: IMPS-267, IMPS-269, FR-953
test("given a failed migration in which board.migrated could not be taken back, when the next run starts, then it ends the migration with the new folders in place", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const failing = testPorts({
    renameSync: failWhen((from) => from === "board.migrated"),
    writeDataVersion: () => {
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    },
  });
  assert.throws(() => migrateIfNeeded(root, failing), { code: "MigrationFailed" });
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assertMigrated(root);
});

// Summary: migrateLaterWork shall migrate a Data Root, cut it behind the last rename, let 0.7.x make a new board/ with later work, and migrate again.
// @purity non-pure
function migrateLaterWork(root) {
  makeOldBoard(root);
  migrateIfNeeded(root, testPorts());
  fs.rmSync(path.join(root, "data-version.json"));
  makeWorkFolder(root);
  fs.writeFileSync(path.join(root, WORK_FOLDER, "ready.json"), JSON.stringify({ formatVersion: 1 }));
  fs.mkdirSync(path.join(root, "board"));
  fs.writeFileSync(path.join(root, "board", "board.json"), JSON.stringify({ v: 1, elements: [{ id: "later" }] }));
  fs.writeFileSync(path.join(root, "board", "token.txt"), "TOKENlater0123456789\n");
  return migrateIfNeeded(root, testPorts());
}

// Spec: IMPS-266, FR-656
test("given a new board/ of 0.7.x after a cut behind the last rename, when the migration runs, then both the old and the new work stay on the disk", () => {
  const root = makeRoot();
  assert.deepEqual(migrateLaterWork(root), { migrationOutcome: "Migrated" });
  assert.deepEqual(migratedIds(root), ["later"]);
  assert.deepEqual(readJson(path.join(root, "board.migrated", "board.json")).elements, [{ id: "e1" }]);
  assert.deepEqual(readJson(path.join(root, "board.migrated-2", "board.json")).elements, [{ id: "later" }]);
  assert.equal(fs.existsSync(path.join(root, "board")), false, "the next start finds no later work, because the Board default has it");
});

// Spec: FR-656
test("given a migration that kept old work aside, when the kept folder is read and then forgotten, then it names board.migrated until it is forgotten, and the old work stays", () => {
  const root = makeRoot();
  migrateLaterWork(root);
  assert.equal(readKeptFolder(root), "board.migrated", "the Server can tell the user where the old work is");
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" });
  forgetKeptFolder(root);
  assert.equal(readKeptFolder(root), null);
  assert.deepEqual(readJson(path.join(root, "data-version.json")), { formatVersion: 2 });
  assert.ok(fs.existsSync(path.join(root, "board.migrated", "board.json")));
});

// Spec: FR-656
test("a migration whose Board shows all the work names no kept folder", () => {
  const root = makeRoot();
  assert.equal(readKeptFolder(root), null);
  makeOldBoard(root);
  migrateIfNeeded(root, testPorts());
  assert.equal(readKeptFolder(root), null);
});

// Spec: IMPS-263, FR-653
test("after a migration whose working folder could not be removed, ready.json is gone, so no later run takes boards/ for a copy", (t) => {
  const root = makeRoot();
  makeOldBoard(root);
  const realRemove = fs.rmdirSync;
  let refusedCount = 0;
  t.mock.method(fs, "rmdirSync", (target) => {
    if (path.basename(String(target)) === WORK_FOLDER) {
      refusedCount += 1;
      throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    }
    realRemove(target);
  });
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
  assert.ok(refusedCount > 0);
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER, "ready.json")), false);
  assert.deepEqual(migratedIds(root), ["e1"]);
});

// Summary: migrateBesideOwnBoards shall put a boards/ folder that no migration made beside board/, fail one migration, and migrate again.
// @purity non-pure
function migrateBesideOwnBoards(root) {
  makeOldBoard(root);
  fs.mkdirSync(path.join(root, "boards", "mine"), { recursive: true });
  fs.writeFileSync(path.join(root, "boards", "mine", "board.json"), "mine");
  const locked = testPorts({ renameSync: failWhen((from) => from === "board") });
  assert.throws(() => migrateIfNeeded(root, locked), { code: "MigrationFailed" });
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Migrated" });
}

// Spec: IMPS-258
test("given a boards/ folder that no migration made, when the migration runs, then that folder stays as it is", () => {
  const root = makeRoot();
  migrateBesideOwnBoards(root);
  assert.equal(fs.readFileSync(path.join(root, "boards", "mine", "board.json"), "utf8"), "mine");
});

// Spec: IMPS-258
test("given a boards/ folder that no migration made, when the migration runs, then the work of 0.7.x shows beside it and board/ is kept as board.migrated", () => {
  const root = makeRoot();
  migrateBesideOwnBoards(root);
  assert.deepEqual(migratedIds(root), ["e1"], "the work of 0.7.x shows beside the other Board");
  assert.ok(fs.existsSync(path.join(root, "board.migrated", "board.json")));
});

// Spec: IMPS-347, FR-969
test("a data-version.json that is there and cannot be read stops with MigrationFailed and changes nothing", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.mkdirSync(path.join(root, "data-version.json"));
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && error.details.step === "version");
  assert.deepEqual(fs.readdirSync(root).sort(), ["board", "data-version.json"]);
});

// Spec: FR-665, FR-969, FR-1037
test("a file that another program holds stops the check with an error that names the file, the cause, and the way out", (t) => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, "server.log"), "my notes");
  const realRead = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (file, ...rest) => {
    if (path.basename(String(file)) === "server.log") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return realRead(file, ...rest);
  });
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && error.details.step === "check"
    && error.message === "server.log is there but cannot be read (EBUSY); nothing changed; close the program that holds it, then start again");
  assert.deepEqual(fs.readdirSync(root), ["server.log"]);
});

// Spec: IMPS-256
test("checkMigrationDue is true only for a Data Root that a migration would change", () => {
  const root = makeRoot();
  assert.equal(checkMigrationDue(root), false);
  makeOldBoard(root);
  assert.equal(checkMigrationDue(root), true);
  assert.deepEqual(fs.readdirSync(root), ["board"], "the question changes nothing");
  migrateIfNeeded(root, testPorts());
  assert.equal(checkMigrationDue(root), false);
});

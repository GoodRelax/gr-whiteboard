"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  DEFAULT_BOARD_TITLE, MIGRATION_WAIT_LIMIT_MS, isProcessAlive, migrateIfNeeded,
} = require("../../skills/debug-board-server/scripts/lib/migration");
const { createBoardCatalog } = require("../../skills/debug-board-server/scripts/lib/board-folder");

// Why: The pid of a process that does not run; the tests pass their own process check anyway.
const DEAD_PID = 999999;

// Why: Every test makes its own Data Root in the temp folder, never the owner's data folder.
// @purity non-pure
function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wbs-migrate-"));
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
  return { nowMs: () => 5000, pid: 4242, isProcessAlive: () => false, pauseMs: () => {}, ...extra };
}

// Summary: assertMigrated shall check the layout of 0.8.0 after a migration of `makeOldBoard`.
// @purity semi-pure-mutable
function assertMigrated(root) {
  assert.deepEqual(readJson(path.join(root, "data-version.json")), { v: 2 });
  const folder = path.join(root, "boards", "default");
  assert.deepEqual(readJson(path.join(folder, "board.json")).elements, [{ id: "e1" }]);
  assert.equal(fs.readFileSync(path.join(folder, "token.txt"), "utf8"), "TOKEN0123456789abcdef\n");
  assert.ok(fs.existsSync(path.join(folder, "files", "abcdefgh.json")));
  assert.ok(fs.existsSync(path.join(folder, "snapshots", "1.json")));
  assert.equal(readJson(path.join(folder, "meta.json")).title, DEFAULT_BOARD_TITLE);
  assert.equal(readJson(path.join(folder, "meta.json")).v, 1);
  assert.deepEqual(readJson(path.join(folder, "sends.json")), { v: 1, sendCount: 0, sends: [] });
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca.crt"), "utf8"), "CA");
  assert.equal(fs.readFileSync(path.join(root, "lan", "cert.pem"), "utf8"), "CERT");
  assert.equal(fs.existsSync(path.join(folder, "server.log")), false);
  assert.equal(fs.existsSync(path.join(root, "board")), false);
  assert.ok(fs.existsSync(path.join(root, "board.migrated", "board.json")), "board.migrated is kept");
  assert.equal(fs.existsSync(path.join(root, "migrating")), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
}

// Spec: IMPS-256, IMPS-540
test("a Data Root with no board folder only gets data-version.json (Fresh), and a second call does nothing (Done)", () => {
  const root = path.join(makeRoot(), "new-root");
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: false, state: "Fresh" });
  assert.deepEqual(readJson(path.join(root, "data-version.json")), { v: 2 });
  assert.deepEqual(fs.readdirSync(root), ["data-version.json"]);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: false, state: "Done" });
});

// Spec: IMPS-347, FR-968, FR-969
test("a data-version.json above 2 stops with MigrationFailed and changes nothing", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const versionPath = path.join(root, "data-version.json");
  fs.writeFileSync(versionPath, JSON.stringify({ v: 3 }));
  const namesBefore = fs.readdirSync(root).sort();
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => {
    assert.equal(error.code, "MigrationFailed");
    assert.deepEqual(error.details, { step: "version", found: 3, known: 2 });
    return true;
  });
  assert.equal(fs.readFileSync(versionPath, "utf8"), JSON.stringify({ v: 3 }));
  assert.deepEqual(fs.readdirSync(root).sort(), namesBefore);
  for (const text of ["{", "null", "{}", JSON.stringify({ v: 2 })]) {
    fs.writeFileSync(versionPath, text);
    assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: false, state: "Done" }, text);
  }
});

// Spec: IMPS-264, IMPS-347
test("a newer version that another process writes during the wait stops this process too", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: 31337, startedMs: 1 }));
  const ports = testPorts({
    isProcessAlive: () => true,
    pauseMs: () => fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ v: 3 })),
  });
  assert.throws(() => migrateIfNeeded(root, ports), (error) => error.code === "MigrationFailed" && error.details.found === 3);
  assert.ok(fs.existsSync(path.join(root, "migration.lock")), "the lock of the other process stays");
});

// Spec: IMPS-257, IMPS-258, IMPS-259, IMPS-260, IMPS-261, IMPS-262, IMPS-263, FR-953
test("board/ becomes boards/default/ and lan/, with the same Token and CA, and board.migrated stays", () => {
  const root = makeRoot();
  makeOldBoard(root);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: true, state: "Migrated" });
  assertMigrated(root);
  const catalog = createBoardCatalog(root, () => 6000);
  assert.equal(catalog.get("default").token, "TOKEN0123456789abcdef");
  assert.equal(catalog.get("default").title, DEFAULT_BOARD_TITLE);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: false, state: "Done" });
});

// Spec: IMPS-264, IMPS-265
test("a cut before ready.json starts again from board/, and a stale lock is taken over", () => {
  const root = makeRoot();
  makeOldBoard(root);
  fs.mkdirSync(path.join(root, "migrating", "boards", "default"), { recursive: true });
  fs.writeFileSync(path.join(root, "migrating", "boards", "default", "board.json"), "{half");
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: DEAD_PID, startedMs: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: true, state: "Migrated" });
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
  fs.writeFileSync(path.join(root, "boards", "default", "meta.json"), JSON.stringify({ v: 1, id: "default", title: DEFAULT_BOARD_TITLE }));
  fs.writeFileSync(path.join(root, "boards", "default", "sends.json"), JSON.stringify({ v: 1, sendCount: 0, sends: [] }));
  fs.mkdirSync(path.join(root, "migrating", "lan"), { recursive: true });
  fs.writeFileSync(path.join(root, "migrating", "lan", "ca.crt"), "CA");
  fs.writeFileSync(path.join(root, "migrating", "lan", "cert.pem"), "CERT");
  fs.writeFileSync(path.join(root, "migrating", "ready.json"), JSON.stringify({ v: 1 }));
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: DEAD_PID, startedMs: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: true, state: "Migrated" });
  assertMigrated(root);
});

// Spec: IMPS-262, IMPS-266
test("a cut after board/ was renamed but before data-version.json still finishes", () => {
  const root = makeRoot();
  makeOldBoard(root);
  migrateIfNeeded(root, testPorts());
  fs.rmSync(path.join(root, "data-version.json"));
  fs.mkdirSync(path.join(root, "migrating"));
  fs.writeFileSync(path.join(root, "migrating", "ready.json"), JSON.stringify({ v: 1 }));
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: true, state: "Migrated" });
  assertMigrated(root);
});

// Spec: IMPS-267, IMPS-268, IMPS-269, IMPS-270
test("a rename that fails takes back the renames of this run, leaves board/ as it was, and throws MigrationFailed", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const before = fs.readdirSync(path.join(root, "board")).sort();
  const failOnLan = (from, to) => {
    if (path.basename(to) === "lan") throw Object.assign(new Error("locked"), { code: "EPERM" });
    fs.renameSync(from, to);
  };
  assert.throws(() => migrateIfNeeded(root, testPorts({ renameSync: failOnLan })), (error) => error.code === "MigrationFailed"
    && error.details.step === "rename");
  assert.deepEqual(fs.readdirSync(path.join(root, "board")).sort(), before);
  assert.equal(fs.existsSync(path.join(root, "boards")), false, "the rename of boards was taken back");
  assert.equal(fs.existsSync(path.join(root, "migrating")), false);
  assert.equal(fs.existsSync(path.join(root, "migration.lock")), false);
  assert.equal(fs.existsSync(path.join(root, "data-version.json")), false);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrated: true, state: "Migrated" }, "the next start migrates");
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
  assert.equal(fs.existsSync(path.join(root, "migrating")), false);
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
      if (pauses === 3) fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ v: 2 }));
    },
  });
  assert.deepEqual(migrateIfNeeded(root, ports), { migrated: false, state: "DoneByOther" });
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
test("an empty lock file older than the grace time is stale; this process counts as alive", () => {
  const root = makeRoot();
  makeOldBoard(root);
  const lockPath = path.join(root, "migration.lock");
  fs.writeFileSync(lockPath, "");
  const oldSeconds = (Date.now() - 60000) / 1000;
  fs.utimesSync(lockPath, oldSeconds, oldSeconds);
  assert.deepEqual(migrateIfNeeded(root, testPorts({ nowMs: Date.now })), { migrated: true, state: "Migrated" });
  assertMigrated(root);
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(0), false);
});

"use strict";

// Summary: Tests of the step from 0.7.x to 0.8.0 for data that lies directly in the Data Root and for work that 0.7.x did after the migration.
// Why: The test of a path of any script runs in a child process, so it is in test/integration/former-data-paths.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const migration = require(path.join(LIB, "migration"));

const { checkMigrationDue, readKeptFolder, migrateIfNeeded } = migration;
const WORK_FOLDER = ".grwb-migrating";
const FORMER_COPY = "whiteboard-20261101-120000.excalidraw";
const WORK_MARK = "made-by-gr-whiteboard";
const FORMER_TOKEN = "formerTokenFormerToken01";
const LATER_TOKEN = "laterTokenlaterTokenla02";
const FORMER_LOG = "{\"v\":1,\"event\":\"ServerReady\",\"version\":\"0.7.16-alpha\",\"controlPort\":47999,\"atMs\":1}\n";

// @purity non-pure
function makeRoot(t, ...names) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-former-"));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const root = path.join(top, ...names);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

// Summary: writeFormerData shall write into `folder` what 0.7.16 kept in its data folder.
// @purity non-pure
function writeFormerData(folder, { ids = ["first"], token = FORMER_TOKEN } = {}) {
  for (const name of ["files", "snapshots", "exports"]) fs.mkdirSync(path.join(folder, name), { recursive: true });
  const elements = ids.map((id) => ({ id, type: "text", text: id, version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: 1 }));
  fs.writeFileSync(path.join(folder, "board.json"), JSON.stringify({ v: 1, elements }));
  fs.writeFileSync(path.join(folder, "token.txt"), `${token}\n`);
  fs.writeFileSync(path.join(folder, "baseline.json"), JSON.stringify({ v: 1, items: [] }));
  fs.writeFileSync(path.join(folder, "files", "abcdefgh.json"), JSON.stringify({ id: "abcdefgh" }));
  fs.writeFileSync(path.join(folder, "snapshots", "1.json"), JSON.stringify({ v: 1, opId: 1, elements: [], changed: [] }));
  fs.writeFileSync(path.join(folder, "exports", FORMER_COPY), "copy");
  fs.writeFileSync(path.join(folder, "ca.crt"), "CA");
  fs.writeFileSync(path.join(folder, "server.log"), FORMER_LOG);
}

// Why: No test asks the computer about a pid, because any program may have it.
// @purity pure
function testPorts(extra = {}) {
  let nowMs = 5000;
  return { nowMs: () => nowMs, bootMs: 0, pid: 4242, isProcessAlive: () => false, processStartMs: () => null, pauseMs: (ms) => { nowMs += ms; }, ...extra };
}

// @purity semi-pure-mutable
function idsOf(folder) {
  return JSON.parse(fs.readFileSync(path.join(folder, "board.json"), "utf8")).elements.map((element) => element.id);
}

// Summary: snapshotOf shall return every path below `folder` with the text of each file, to compare before and after.
// @purity semi-pure-mutable
function snapshotOf(folder) {
  return fs.readdirSync(folder, { recursive: true }).map(String).sort()
    .map((name) => [name, fs.statSync(path.join(folder, name)).isFile() ? fs.readFileSync(path.join(folder, name), "utf8") : null]);
}

// Spec: FR-663, IMPS-610
test("given a copy that differs from its original, when the migration runs, then it fails at the step copy and leaves board/ as it was", (t) => {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  const before = snapshotOf(root);
  const realWrite = fs.writeFileSync;
  const shortCopy = t.mock.method(fs, "writeFileSync", (target, bytes, options) => {
    const isCopy = String(target).includes(WORK_FOLDER) && path.basename(String(target)) === "board.json";
    return realWrite(target, isCopy ? bytes.subarray(1) : bytes, options);
  });
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && error.details.step === "copy");
  shortCopy.mock.restore();
  assert.deepEqual(snapshotOf(root), before);
});

// Summary: migrateDataInRoot shall write data of 0.7.x and a file of the user directly into a new Data Root, migrate it once, and return the root and the outcome.
// @purity non-pure
function migrateDataInRoot(t) {
  const root = makeRoot(t);
  writeFormerData(root);
  fs.writeFileSync(path.join(root, "of-the-user.txt"), "mine");
  const isDue = checkMigrationDue(root);
  return { root, isDue, outcome: migrateIfNeeded(root, testPorts()) };
}

// Spec: SCN-493, GL-4, FR-653, FR-656, IMPS-609, IMPS-612
test("SCN-493: The data of 0.7.x directly in the Data Root", (t) => {
  const { root, isDue, outcome } = migrateDataInRoot(t);
  assert.equal(isDue, true);
  assert.deepEqual(outcome, { migrationOutcome: "Migrated" });
  assert.deepEqual(fs.readdirSync(root).sort(), ["board.migrated", "boards", "data-version.json", "lan", "of-the-user.txt"]);
  assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"]);
  assert.equal(createBoardCatalog(root, () => 6000).get("default").token, FORMER_TOKEN);
  const other = makeRoot(t);
  writeFormerData(other);
  assert.deepEqual(snapshotOf(path.join(root, "board.migrated")), snapshotOf(other));
});

// Spec: FR-953
test("given data of 0.7.x directly in the Data Root, when it migrates, then its CA is the CA of lan/", (t) => {
  const { root } = migrateDataInRoot(t);
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca.crt"), "utf8"), "CA");
});

// Spec: FR-653, IMPS-612
test("given data of 0.7.x directly in the Data Root, when it migrates, then its export copies are unload copies of the Board default", (t) => {
  const { root } = migrateDataInRoot(t);
  assert.ok(fs.existsSync(path.join(root, "boards", "default", "unload-copies", FORMER_COPY)));
});

// Spec: FR-656, FR-1064
test("given data of 0.7.x directly in the Data Root, when it migrates, then no kept folder is told, because the Board shows all the work", (t) => {
  const { root } = migrateDataInRoot(t);
  assert.equal(readKeptFolder(root), null);
});

// Spec: FR-653
test("given data of 0.7.x that migrated from the Data Root, when the next start runs, then the migration is Done", (t) => {
  const { root } = migrateDataInRoot(t);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" });
});

// Spec: FR-653, FR-663, IMPS-265, IMPS-266
test("given a migration of data in the Data Root that is cut before any file call, when the next start runs, then the Board holds the whole work", (t) => {
  const changing = ["writeFileSync", "linkSync", "renameSync", "mkdirSync", "unlinkSync", "rmdirSync", "utimesSync"];
  let cutAt = 1;
  for (let isCut = true; isCut; cutAt += 1) {
    const root = makeRoot(t);
    writeFormerData(root);
    let callCount = 0;
    isCut = false;
    const cutMocks = changing.map((name) => {
      const realCall = fs[name];
      return t.mock.method(fs, name, (...args) => {
        callCount += 1;
        if (callCount >= cutAt) {
          isCut = true;
          throw Object.assign(new Error("cut"), { code: "ECUT" });
        }
        return realCall(...args);
      });
    });
    try {
      migrateIfNeeded(root, testPorts());
    } catch (error) {
      assert.equal(error.code, "MigrationFailed");
    }
    for (const cutMock of cutMocks) cutMock.mock.restore();
    migrateIfNeeded(root, testPorts());
    assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"], `cut before call ${cutAt}`);
    assert.equal(fs.readFileSync(path.join(root, "boards", "default", "token.txt"), "utf8").trim(), FORMER_TOKEN, `cut before call ${cutAt}`);
    assert.deepEqual(idsOf(path.join(root, "board.migrated")), ["first"], `cut before call ${cutAt}`);
  }
  assert.ok(cutAt > 20, `${cutAt} cuts`);
});

// Spec: FR-1056, FR-1057, IMPS-609
test("given a board.json of unclear origin in the Data Root, when the start runs, then it fails with a message of the way out and nothing changes", (t) => {
  for (const text of [JSON.stringify({ v: 1, elements: [] }), JSON.stringify({ rows: [1, 2] }), "{"]) {
    const root = makeRoot(t);
    fs.writeFileSync(path.join(root, "board.json"), text);
    const before = snapshotOf(root);
    assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => {
      assert.equal(error.code, "MigrationFailed");
      assert.match(error.message, /board\.json.*not clear.*nothing changed.*GRWB_DATA_ROOT/);
      assert.ok(error.message.length <= 200, `${error.message.length} characters`);
      return true;
    });
    assert.deepEqual(snapshotOf(root), before);
  }
});

const LATER_WORK_PLACES = [["the folder board/", (root) => path.join(root, "board")], ["the Data Root", (root) => root]];

// Summary: importLaterWork shall migrate data of 0.7.x from `folderOf(root)`, then write later work of 0.7.x there and start again.
// @purity non-pure
function importLaterWork(t, folderOf) {
  const root = makeRoot(t);
  writeFormerData(folderOf(root));
  migrateIfNeeded(root, testPorts());
  const defaultBefore = snapshotOf(path.join(root, "boards", "default"));
  fs.mkdirSync(folderOf(root), { recursive: true });
  writeFormerData(folderOf(root), { ids: ["later"], token: LATER_TOKEN });
  return { root, defaultBefore, outcome: migrateIfNeeded(root, testPorts()) };
}

// Spec: FR-1059, FR-1060, FR-1061
for (const [label, folderOf] of LATER_WORK_PLACES) {
  test(`given later work of 0.7.x in ${label}, when the next start runs, then the work is the Board from-0-7 with its Board Token and a dated title`, (t) => {
    const { root, outcome } = importLaterWork(t, folderOf);
    assert.deepEqual(outcome, { migrationOutcome: "LaterWorkImported" });
    assert.deepEqual(idsOf(path.join(root, "boards", "from-0-7")), ["later"]);
    const catalog = createBoardCatalog(root, () => 6000);
    assert.match(catalog.get("from-0-7").title, /^0\.7\.x .* \(\d{4}-\d{2}-\d{2}\)$/);
    assert.equal(catalog.get("from-0-7").token, LATER_TOKEN);
  });
}

// Spec: FR-1063
for (const [label, folderOf] of LATER_WORK_PLACES) {
  test(`given later work of 0.7.x in ${label}, when the next start imports it, then the Board default stays unchanged`, (t) => {
    const { root, defaultBefore } = importLaterWork(t, folderOf);
    assert.deepEqual(snapshotOf(path.join(root, "boards", "default")), defaultBefore);
  });
}

// Spec: FR-1062
for (const [label, folderOf] of LATER_WORK_PLACES) {
  test(`given later work of 0.7.x in ${label}, when the next start imports it, then its originals are in board.migrated-2 beside the first originals`, (t) => {
    const { root } = importLaterWork(t, folderOf);
    assert.deepEqual([idsOf(path.join(root, "board.migrated")), idsOf(path.join(root, "board.migrated-2"))], [["first"], ["later"]]);
  });
}

// Spec: FR-1064
for (const [label, folderOf] of LATER_WORK_PLACES) {
  test(`given later work of 0.7.x in ${label}, when the next start imports it, then the Board and the folder are told until they are forgotten`, (t) => {
    const { root } = importLaterWork(t, folderOf);
    assert.equal(readKeptFolder(root), "board.migrated-2");
    const [told] = migration.readImportedBoards(root);
    assert.deepEqual(told, { id: "from-0-7", folder: "board.migrated-2" });
    migration.forgetKeptFolder(root);
    assert.deepEqual([readKeptFolder(root), migration.readImportedBoards(root)], [null, []]);
  });
}

// Spec: FR-1059
for (const [label, folderOf] of LATER_WORK_PLACES) {
  test(`given later work of 0.7.x in ${label} that was imported, when the start after it runs, then the migration is Done`, (t) => {
    const { root } = importLaterWork(t, folderOf);
    assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "Done" }, "one import for one piece of work");
  });
}

// Summary: importRenamedBackWork shall migrate board/, add an archived Board from-0-7 and a Board ID Redirect of from-0-7-2, rename board.migrated back to board/, and start again.
// @purity non-pure
function importRenamedBackWork(t) {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  fs.mkdirSync(path.join(root, "archive", "from-0-7"), { recursive: true });
  fs.writeFileSync(path.join(root, "board-id-redirects.json"), JSON.stringify({ v: 1, redirects: [{ oldBoardId: "from-0-7-2", newBoardId: "x", expiresAtMs: 1 }] }));
  fs.renameSync(path.join(root, "board.migrated"), path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  return root;
}

// Spec: SCN-496, GL-4, FR-1060
test("SCN-496: The ID of the Board of later work", (t) => {
  const root = importRenamedBackWork(t);
  assert.deepEqual(fs.readdirSync(path.join(root, "boards")).sort(), ["default", "from-0-7-3"]);
});

// Spec: SCN-498, GL-10, FR-1059, IMPS-623
test("SCN-498: Later work with the Board Token of another Board", (t) => {
  const root = importRenamedBackWork(t);
  const catalog = createBoardCatalog(root, () => 6000);
  assert.equal(catalog.get("default").token, FORMER_TOKEN);
  assert.notEqual(catalog.get("from-0-7-3").token, FORMER_TOKEN, "one link never opens two Boards");
});

// Summary: leaveLockedLaterWork shall write later work into board/ after a migration, and start once while board/ cannot be renamed.
// @purity non-pure
function leaveLockedLaterWork(t) {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  writeFormerData(path.join(root, "board"), { ids: ["later"], token: LATER_TOKEN });
  const before = snapshotOf(root);
  const lockedRename = (from, to) => {
    if (path.basename(from) === "board") throw Object.assign(new Error("locked"), { code: "EPERM" });
    fs.renameSync(from, to);
  };
  return { root, before, left: migrateIfNeeded(root, testPorts({ renameSync: lockedRename })) };
}

// Spec: FR-663, FR-1065, FR-1068
test("given later work in board/ that cannot be moved, when the start runs, then the work stays in its folder with a reason and nothing changes", (t) => {
  const { root, before, left } = leaveLockedLaterWork(t);
  assert.equal(left.migrationOutcome, "LaterWorkLeft");
  assert.match(left.problemText, /stays in the folder board of the data folder/);
  assert.deepEqual(snapshotOf(root), before);
});

// Spec: FR-1065, FR-1059
test("given later work that was left in board/, when the next start can move it, then the work is the Board from-0-7", (t) => {
  const { root } = leaveLockedLaterWork(t);
  assert.deepEqual(migrateIfNeeded(root, testPorts()), { migrationOutcome: "LaterWorkImported" });
  assert.deepEqual(idsOf(path.join(root, "boards", "from-0-7")), ["later"]);
});

// Spec: IMPS-622
test("given an import whose ready.json could not be removed, when the next run imports more later work, then the edited Board stays as edited", (t) => {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  writeFormerData(path.join(root, "board"), { ids: ["later"] });
  const realUnlink = fs.unlinkSync;
  const busyReady = t.mock.method(fs, "unlinkSync", (target) => {
    if (path.basename(String(target)) === "ready.json") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    realUnlink(target);
  });
  assert.equal(migrateIfNeeded(root, testPorts()).migrationOutcome, "LaterWorkImported");
  busyReady.mock.restore();
  fs.writeFileSync(path.join(root, "boards", "from-0-7", "board.json"), JSON.stringify({ v: 1, elements: [{ id: "edited" }] }));
  writeFormerData(path.join(root, "board"), { ids: ["third"] });
  migration.forgetKeptFolder(root);
  assert.equal(migrateIfNeeded(root, testPorts({ nowMs: () => 9000 })).migrationOutcome, "LaterWorkImported");
  assert.deepEqual(idsOf(path.join(root, "boards", "from-0-7")), ["edited"]);
  assert.deepEqual(idsOf(path.join(root, "boards", "from-0-7-2")), ["third"]);
});

// Summary: startBesideUnclearFolder shall migrate board/, make a new board/ with a note of the user only, and start again.
// @purity non-pure
function startBesideUnclearFolder(t) {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  fs.mkdirSync(path.join(root, "board"));
  fs.writeFileSync(path.join(root, "board", "notes.txt"), "mine");
  return { root, left: migrateIfNeeded(root, testPorts()) };
}

// Spec: FR-1067, FR-1068
test("given a folder board/ with no sign of 0.7.x beside finished data, when the start runs, then the caller hears LaterWorkLeft with the reason", (t) => {
  const { left } = startBesideUnclearFolder(t);
  assert.equal(left.migrationOutcome, "LaterWorkLeft");
  assert.match(left.problemText, /board.*not clear.*stays/);
});

// Spec: FR-1067, FR-1085
test("given a folder board/ with no sign of 0.7.x beside finished data, when the start runs, then the folder stays as it is", (t) => {
  const { root } = startBesideUnclearFolder(t);
  assert.deepEqual(fs.readdirSync(path.join(root, "board")), ["notes.txt"]);
});

// Summary: writeUserFolder shall make a folder of the user with one file in it and one below it.
// @purity non-pure
function writeUserFolder(folder) {
  fs.mkdirSync(path.join(folder, "inner"), { recursive: true });
  fs.writeFileSync(path.join(folder, "mine.txt"), "mine");
  fs.writeFileSync(path.join(folder, "inner", "deep.txt"), "deep");
}

// @purity pure
function failWhen(isFailing) {
  return (from, to) => {
    if (isFailing(path.basename(from), path.basename(to))) throw Object.assign(new Error("locked"), { code: "EPERM" });
    fs.renameSync(from, to);
  };
}

// Spec: FR-653, FR-1085, IMPS-263, IMPS-645
test("given a folder migrating/ of the user, when the migration runs, then the folder stays and the own working folder goes", (t) => {
  const root = makeRoot(t);
  writeFormerData(root);
  writeUserFolder(path.join(root, "migrating"));
  const before = snapshotOf(path.join(root, "migrating"));
  assert.equal(migrateIfNeeded(root, testPorts()).migrationOutcome, "Migrated");
  assert.deepEqual(snapshotOf(path.join(root, "migrating")), before);
  assert.equal(fs.existsSync(path.join(root, WORK_FOLDER)), false, "the own working folder goes");
});

// Spec: FR-663, FR-1085, IMPS-646
test("given a working folder with no mark of the whiteboard, when the migration runs, then it fails and nothing changes", (t) => {
  const unmarked = makeRoot(t);
  writeFormerData(unmarked);
  writeUserFolder(path.join(unmarked, WORK_FOLDER));
  const whole = snapshotOf(unmarked);
  assert.throws(() => migrateIfNeeded(unmarked, testPorts()), (error) => error.code === "MigrationFailed" && /not of the whiteboard; nothing changed/.test(error.message));
  assert.deepEqual(snapshotOf(unmarked), whole);
});

// Spec: FR-1085, IMPS-645, IMPS-646
test("given a working folder with the mark and files of the user beside it, when the migration runs, then the files of the user stay", (t) => {
  const marked = makeRoot(t);
  writeFormerData(marked);
  writeUserFolder(path.join(marked, WORK_FOLDER));
  fs.writeFileSync(path.join(marked, WORK_FOLDER, WORK_MARK), "");
  assert.equal(migrateIfNeeded(marked, testPorts()).migrationOutcome, "Migrated");
  assert.deepEqual(fs.readdirSync(path.join(marked, WORK_FOLDER)).sort(), ["inner", WORK_MARK, "mine.txt"].sort());
});

// Spec: FR-663, IMPS-648
for (const isThere of [true, false]) {
  test(`given a migration that fails, when boards/ ${isThere ? "was there" : "was not there"} before, then the Data Root is as before`, (t) => {
    const root = makeRoot(t);
    writeFormerData(path.join(root, "board"));
    if (isThere) fs.mkdirSync(path.join(root, "boards"));
    const before = snapshotOf(root);
    assert.throws(() => migrateIfNeeded(root, testPorts({ renameSync: failWhen((from) => from === "board") })), { code: "MigrationFailed" });
    assert.deepEqual(snapshotOf(root), before);
  });
}

// Spec: FR-663, FR-1097, FR-1098, IMPS-649, IMPS-650
test("given a stale migration.lock that nobody can remove, when the migration runs, then the error names the cause and the way out and the data stays", (t) => {
  const root = makeRoot(t);
  writeFormerData(root);
  fs.writeFileSync(path.join(root, "migration.lock"), JSON.stringify({ pid: 99, startedMs: 1 }));
  const before = snapshotOf(path.join(root, "files"));
  const heldLock = t.mock.method(fs, "unlinkSync", () => { throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); });
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && error.details.step === "lock"
    && /migration\.lock.*cannot be removed \(EBUSY\); close the program that holds it, or delete the file$/.test(error.message));
  heldLock.mock.restore();
  assert.deepEqual(snapshotOf(path.join(root, "files")), before);
  assert.equal(fs.existsSync(path.join(root, "boards")), false);
});

// Spec: IMPS-264, FR-663, FR-1097
test("given a file migration.lock of the user, when the migration runs, then the start names the file as no lock of the whiteboard and the file stays", (t) => {
  const root = makeRoot(t);
  writeFormerData(root);
  const lockPath = path.join(root, "migration.lock");
  fs.writeFileSync(lockPath, "# mine");
  fs.utimesSync(lockPath, 1, 1);
  const before = snapshotOf(root);
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && /migration\.lock that the whiteboard did not make/.test(error.message));
  assert.deepEqual(snapshotOf(root), before);
});

// Summary: migrateBesideUserBoardFolder shall write data of 0.7.x into the Data Root and a folder board/ of the user, and migrate once.
// @purity non-pure
function migrateBesideUserBoardFolder(t) {
  const root = makeRoot(t);
  writeFormerData(root);
  writeUserFolder(path.join(root, "board"));
  const before = snapshotOf(path.join(root, "board"));
  return { root, before, outcome: migrateIfNeeded(root, testPorts()) };
}

// Spec: FR-653, IMPS-609
test("given data of 0.7.x in the Data Root and a folder board/ of the user, when the migration runs, then the data in the Data Root becomes default", (t) => {
  const { root, outcome } = migrateBesideUserBoardFolder(t);
  assert.equal(outcome.migrationOutcome, "Migrated");
  assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "boards")), ["default"]);
});

// Spec: FR-1084, FR-1068
test("given data of 0.7.x in the Data Root and a folder board/ of the user, when the migration runs, then board/ stays and the user hears of the place", (t) => {
  const { root, before, outcome } = migrateBesideUserBoardFolder(t);
  assert.match(outcome.problemText, /the folder board in the data folder may be work of 0\.7\.x, but that is not clear, so it stays/);
  assert.deepEqual(snapshotOf(path.join(root, "board")), before);
});

// Spec: FR-1084, FR-1068
test("given only a folder board/ of the user, when the start runs, then the start is Fresh, board/ stays, and the user hears of the place", (t) => {
  const alone = makeRoot(t);
  writeUserFolder(path.join(alone, "board"));
  const before = snapshotOf(path.join(alone, "board"));
  const fresh = migrateIfNeeded(alone, testPorts());
  assert.equal(fresh.migrationOutcome, "Fresh");
  assert.match(fresh.problemText, /the folder board in the data folder/);
  assert.deepEqual(snapshotOf(path.join(alone, "board")), before);
});

// Spec: FR-1056, FR-1057, IMPS-609
test("given a folder board/ with a board.json but no second sign of 0.7.x, when the first start runs, then it fails at the step check and nothing changes", (t) => {
  const root = makeRoot(t);
  fs.mkdirSync(path.join(root, "board"));
  fs.writeFileSync(path.join(root, "board", "board.json"), JSON.stringify({ rows: 3 }));
  const before = snapshotOf(root);
  assert.equal(checkMigrationDue(root), false);
  assert.throws(() => migrateIfNeeded(root, testPorts()), (error) => error.code === "MigrationFailed" && error.details.step === "check" && error.message.length <= 200);
  assert.deepEqual(snapshotOf(root), before);
});

// Spec: FR-653, FR-953, IMPS-609
test("given a folder board/ in which only the LAN setup ran, when the migration runs, then its CA goes to the new data folder", (t) => {
  const root = makeRoot(t);
  fs.mkdirSync(path.join(root, "board"));
  fs.writeFileSync(path.join(root, "board", "ca.crt"), "-----BEGIN CERTIFICATE-----\nx");
  fs.writeFileSync(path.join(root, "board", "ca-key.pem"), "key");
  fs.writeFileSync(path.join(root, "board", "cert-info.json"), JSON.stringify({ caSerial: "01", notAfterMs: 5 }));
  assert.equal(migrateIfNeeded(root, testPorts()).migrationOutcome, "Migrated");
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca-key.pem"), "utf8"), "key");
});

// Summary: startBareFormerTwice shall migrate board/, then twice write a bare start of 0.7.x into board/ (the second time with an empty board.json) and start; it returns what each start left.
// @purity non-pure
function startBareFormerTwice(t) {
  const root = makeRoot(t);
  writeFormerData(path.join(root, "board"));
  migrateIfNeeded(root, testPorts());
  const starts = [];
  for (const [index, hasEmptyBoard] of [false, true].entries()) {
    fs.mkdirSync(path.join(root, "board"));
    fs.writeFileSync(path.join(root, "board", "token.txt"), `${LATER_TOKEN}\n`);
    fs.writeFileSync(path.join(root, "board", "server.log"), FORMER_LOG);
    if (hasEmptyBoard) fs.writeFileSync(path.join(root, "board", "board.json"), JSON.stringify({ v: 1, elements: [] }));
    starts.push({
      label: hasEmptyBoard ? "with an empty board.json" : "with no board.json",
      outcome: migrateIfNeeded(root, testPorts()),
      boardIds: fs.readdirSync(path.join(root, "boards")),
      isBoardFolderThere: fs.existsSync(path.join(root, "board")),
      keptToken: fs.readFileSync(path.join(root, `board.migrated-${index + 2}`, "token.txt"), "utf8"),
      told: [readKeptFolder(root), migration.readKeptFolderNotices(root)],
    });
  }
  return starts;
}

// Spec: FR-1086
test("given a bare start of 0.7.x after the update, when the next start runs, then no Board is made and board/ is gone", (t) => {
  for (const start of startBareFormerTwice(t)) {
    assert.deepEqual(start.outcome, { migrationOutcome: "Done" }, start.label);
    assert.deepEqual(start.boardIds, ["default"], start.label);
    assert.equal(start.isBoardFolderThere, false, start.label);
  }
});

// Spec: FR-1087, FR-1062
test("given a bare start of 0.7.x after the update, when the next start runs, then its files are in the next board.migrated-N", (t) => {
  for (const start of startBareFormerTwice(t)) assert.equal(start.keptToken, `${LATER_TOKEN}\n`, start.label);
});

// Spec: FR-1087
test("given a bare start of 0.7.x after the update, when the next start runs, then nobody hears of it", (t) => {
  for (const start of startBareFormerTwice(t)) assert.deepEqual(start.told, [null, []], start.label);
});

// Summary: migrateWithBadLinks shall write data of 0.7.x into board/ with a link that leads to nothing and a link back to board/, and migrate once.
// @purity non-pure
function migrateWithBadLinks(t) {
  const root = makeRoot(t);
  const old = path.join(root, "board");
  writeFormerData(old);
  // Why: A junction needs no rights on Windows; the other systems take no notice of the type.
  fs.symlinkSync(path.join(root, "nowhere"), path.join(old, "files", "dead"), "junction");
  fs.symlinkSync(old, path.join(old, "snapshots", "loop"), "junction");
  return { root, outcome: migrateIfNeeded(root, testPorts()) };
}

// Spec: FR-1088
test("given data of 0.7.x with a link to nothing and a link to a folder above it, when it migrates, then the rest migrates without the links", (t) => {
  const { root, outcome } = migrateWithBadLinks(t);
  assert.deepEqual(outcome, { migrationOutcome: "Migrated" });
  assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "boards", "default", "files")), ["abcdefgh.json"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "boards", "default", "snapshots")), ["1.json"], "nothing of the folder above came in through the link");
});

// Spec: FR-1088
test("given data of 0.7.x with a link to nothing, when it migrates, then the link stays with the originals", (t) => {
  const { root } = migrateWithBadLinks(t);
  assert.equal(fs.lstatSync(path.join(root, "board.migrated", "files", "dead")).isSymbolicLink(), true);
});

// Spec: FR-1089
test("given data of 0.7.x with two bad links, when it migrates, then the user is told their names once until the notice is forgotten", (t) => {
  const { root } = migrateWithBadLinks(t);
  const [text, ...others] = migration.readKeptFolderNotices(root);
  assert.deepEqual(others, []);
  assert.match(text, /lead to nothing.* were left out: "[^"]*dead", "[^"]*loop"; they stay with the originals/);
  migration.forgetKeptFolder(root);
  assert.deepEqual(migration.readKeptFolderNotices(root), []);
});

// Spec: FR-1100, IMPS-587, IMPS-655
test("given a sentence that no reply held yet, when the next start runs, then the sentence is there once until it was told", (t) => {
  const root = makeRoot(t);
  migration.rememberNotices(root, ["too early"]);
  assert.deepEqual(fs.readdirSync(root), [], "without data there is nothing to remember");
  migrateIfNeeded(root, testPorts());
  migration.rememberNotices(root, ["one", "two"]);
  migration.rememberNotices(root, ["two", "three"]);
  assert.deepEqual(migration.readKeptFolderNotices(root), ["one", "two", "three"]);
  writeFormerData(path.join(root, "board"), { ids: ["later"], token: LATER_TOKEN });
  migrateIfNeeded(root, testPorts());
  assert.equal(migration.readKeptFolderNotices(root).length, 4, "an import keeps what is not told yet");
  migration.forgetKeptFolder(root);
  assert.deepEqual(migration.readKeptFolderNotices(root), []);
});

const USER_DATA_VERSION_TEXTS = ["{\"name\":\"mine\"}", "1.2.3", "null"];

// Summary: migrateBesideUserDataVersion shall write data of 0.7.x and a data-version.json of the user with `text` into the Data Root, and migrate once.
// @purity non-pure
function migrateBesideUserDataVersion(t, text) {
  const root = makeRoot(t);
  writeFormerData(root);
  fs.writeFileSync(path.join(root, "data-version.json"), text);
  const isDue = checkMigrationDue(root);
  return { root, isDue, outcome: migrateIfNeeded(root, testPorts()) };
}

// Spec: FR-653, IMPS-665
test("given a data-version.json of the user beside data of 0.7.x, when the migration runs, then the data of 0.7.x still becomes the Board default", (t) => {
  for (const text of USER_DATA_VERSION_TEXTS) {
    const { root, isDue, outcome } = migrateBesideUserDataVersion(t, text);
    assert.equal(isDue, true, text);
    assert.equal(outcome.migrationOutcome, "Migrated", text);
    assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"], text);
  }
});

// Spec: FR-1106, FR-1107, IMPS-665
test("given a data-version.json of the user, when the migration runs, then the file is kept under another name that the user is told once", (t) => {
  for (const text of USER_DATA_VERSION_TEXTS) {
    const { root } = migrateBesideUserDataVersion(t, text);
    const [kept] = fs.readdirSync(root).filter((name) => name.startsWith("data-version.json.set-aside-"));
    assert.equal(fs.readFileSync(path.join(root, kept), "utf8"), text);
    assert.deepEqual(migration.readKeptFolderNotices(root).map((notice) => notice.endsWith(`it is kept as ${kept}`)), [true], text);
  }
});

// Spec: FR-653, FR-1106
test("given a data-version.json of the user that was kept aside, when the second start runs, then the migration is Done", (t) => {
  for (const text of USER_DATA_VERSION_TEXTS) {
    const { root } = migrateBesideUserDataVersion(t, text);
    assert.equal(migrateIfNeeded(root, testPorts()).migrationOutcome, "Done", text);
  }
});

// Spec: FR-663, FR-1106, IMPS-666
test("given a write of data-version.json that fails, when the migration runs, then the file of the user gets its name back", (t) => {
  const root = makeRoot(t);
  writeFormerData(root);
  fs.writeFileSync(path.join(root, "data-version.json"), "mine");
  const before = snapshotOf(root);
  const realWrite = fs.writeFileSync;
  const fullDisk = t.mock.method(fs, "writeFileSync", (target, ...rest) => {
    if (path.basename(String(target)) === "data-version.json.tmp") throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    return realWrite(target, ...rest);
  });
  assert.throws(() => migrateIfNeeded(root, testPorts()), { code: "MigrationFailed" });
  fullDisk.mock.restore();
  assert.deepEqual(snapshotOf(root), before);
});

// Spec: FR-953, FR-1108
test("given own files and a folder lan/ beside data of 0.7.x in the Data Root, when it migrates, then the user hears once where the files and the CA went", (t) => {
  const both = makeRoot(t);
  writeFormerData(both);
  fs.writeFileSync(path.join(both, "files", "holiday.jpg"), "mine");
  fs.mkdirSync(path.join(both, "lan"));
  fs.writeFileSync(path.join(both, "lan", "party.txt"), "mine");
  migrateIfNeeded(both, testPorts());
  assert.deepEqual(migration.readKeptFolderNotices(both), [
    "the folder board.migrated of the data folder now holds files that the whiteboard did not write, and the CA of the LAN mode (ca.crt, ca-key.pem), because a folder lan was there already",
  ]);
  assert.equal(fs.readFileSync(path.join(both, "board.migrated", "files", "holiday.jpg"), "utf8"), "mine");
  assert.equal(fs.readFileSync(path.join(both, "board.migrated", "ca.crt"), "utf8"), "CA");
  assert.deepEqual(fs.readdirSync(path.join(both, "lan")), ["party.txt"]);
});

// Spec: FR-1108
test("given an own file in board/ of 0.7.x, when it migrates, then the user hears once that board.migrated holds files of the user", (t) => {
  const inFolder = makeRoot(t);
  writeFormerData(path.join(inFolder, "board"));
  fs.writeFileSync(path.join(inFolder, "board", "notes.txt"), "mine");
  migrateIfNeeded(inFolder, testPorts());
  assert.deepEqual(migration.readKeptFolderNotices(inFolder), ["the folder board.migrated of the data folder now holds files that the whiteboard did not write"]);
});

// Spec: FR-1108
test("given only temporary and broken files of the whiteboard beside data of 0.7.x, when it migrates, then the user hears nothing", (t) => {
  const plain = makeRoot(t);
  writeFormerData(plain);
  for (const name of ["files/abcdefgh.json.tmp", "files/abcdefgh.json.broken-5", "snapshots/last-op-id.json"]) fs.writeFileSync(path.join(plain, name), "{}");
  migrateIfNeeded(plain, testPorts());
  assert.deepEqual(migration.readKeptFolderNotices(plain), []);
});

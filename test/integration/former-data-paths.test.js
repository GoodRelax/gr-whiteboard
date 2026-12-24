"use strict";

// Summary: Tests of the step from 0.7.x to 0.8.0 for a Data Root whose path has letters of any script or a long path, in a child process.
// Why: A fault of Node.js itself with such a path ends the process with no error (IMPS-628), so the steps run in a process of their own.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const FORMER_TOKEN = "formerTokenFormerToken01";
const FORMER_LOG = "{\"v\":1,\"event\":\"ServerReady\",\"version\":\"0.7.16-alpha\",\"controlPort\":47999,\"atMs\":1}\n";
// Why: Japanese letters, spaces, an accent, and a sign above U+FFFF, written with escapes so the code stays ASCII.
const WIDE_NAME = "\u592a\u90ce J\u00fcrgen \ud83d\ude00 x";
const LONG_NAMES = Array.from({ length: 6 }, (_, i) => `${"long-name-".repeat(5)}${i}`);

// Summary: makeRoot shall make a new Data Root below a temporary folder that the test removes, and return its path.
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
function writeFormerData(folder) {
  for (const name of ["files", "snapshots", "exports"]) fs.mkdirSync(path.join(folder, name), { recursive: true });
  const elements = [{ id: "first", type: "text", text: "first", version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: 1 }];
  fs.writeFileSync(path.join(folder, "board.json"), JSON.stringify({ v: 1, elements }));
  fs.writeFileSync(path.join(folder, "token.txt"), `${FORMER_TOKEN}\n`);
  fs.writeFileSync(path.join(folder, "baseline.json"), JSON.stringify({ v: 1, items: [] }));
  fs.writeFileSync(path.join(folder, "files", "abcdefgh.json"), JSON.stringify({ id: "abcdefgh" }));
  fs.writeFileSync(path.join(folder, "snapshots", "1.json"), JSON.stringify({ v: 1, opId: 1, elements: [], changed: [] }));
  fs.writeFileSync(path.join(folder, "exports", "whiteboard-20261101-120000.excalidraw"), "copy");
  fs.writeFileSync(path.join(folder, "ca.crt"), "CA");
  fs.writeFileSync(path.join(folder, "server.log"), FORMER_LOG);
}

// @purity semi-pure-mutable
function idsOf(folder) {
  return JSON.parse(fs.readFileSync(path.join(folder, "board.json"), "utf8")).elements.map((element) => element.id);
}

// Summary: migrateLockAndDeleteInChild shall take the Server lock, migrate, add and remove a Board, and release the lock in a child process.
// @purity non-pure
function migrateLockAndDeleteInChild(root) {
  const source = `
    const [lib, root] = process.argv.slice(1);
    const { migrateIfNeeded } = require(lib + "/migration");
    const { takeServerLock } = require(lib + "/server-lock");
    const { createBoardCatalog } = require(lib + "/board-folder");
    const lock = takeServerLock(root);
    const { migrationOutcome } = migrateIfNeeded(root);
    const catalog = createBoardCatalog(root, Date.now);
    catalog.add({ id: "gone", title: "Gone" });
    const { isRemovedNow } = catalog.remove("gone");
    lock.release();
    process.stdout.write(JSON.stringify({ migrationOutcome, isRemovedNow }));`;
  const childRun = spawnSync(process.execPath, ["-e", source, LIB, root], { encoding: "utf8", windowsHide: true });
  return { code: childRun.status, out: childRun.stdout, error: childRun.stderr };
}

// Spec: SCN-491, GL-4, FR-653, FR-712, IMPS-258, IMPS-574, IMPS-628
for (const [label, names] of [["Japanese letters, an accent, spaces, and an emoji", [WIDE_NAME]], ["a path of more than 260 characters", [...LONG_NAMES, "\u592a\u90ce"]]]) {
  test(`SCN-491: A Data Root with letters outside ASCII or with a long path - ${label}`, (t) => {
    const root = makeRoot(t, ...names);
    writeFormerData(path.join(root, "board"));
    const childRun = migrateLockAndDeleteInChild(root);
    assert.equal(childRun.code, 0, `the process ended with ${childRun.code} ${childRun.error}`);
    assert.deepEqual(JSON.parse(childRun.out), { migrationOutcome: "Migrated", isRemovedNow: true });
    assert.deepEqual(idsOf(path.join(root, "boards", "default")), ["first"]);
    assert.equal(fs.readFileSync(path.join(root, "boards", "default", "files", "abcdefgh.json"), "utf8"), JSON.stringify({ id: "abcdefgh", formatVersion: 1 }), "the migration gives each data file of 0.7.x formatVersion (5.13)");
    assert.deepEqual(fs.readdirSync(root).sort(), [".deleting", "board.migrated", "boards", "data-version.json", "lan"]);
    assert.deepEqual(fs.readdirSync(path.join(root, ".deleting")), []);
  });
}

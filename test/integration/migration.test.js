"use strict";

// Summary: Integration tests of the first start of 0.8.0 on the data of 0.7.16: each place of the data, a cut, a failed step, and later work.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const {
  BOARD_CLI, freePorts, launchServer, noticesOf, onEnd, readJson, runProgram, serverOn, startMcp, startProgram, startServer, stopDetachedServer, tempFolder, textElement, until,
} = require("./board-server-fixtures");
const {
  CLAUDE_ITEM_ID, LAN_TEXTS, OLD_EXPORT_NAME, OLD_IMAGE, OLD_OP_ID, OLD_TOKEN, bytesUnder, oldElements, oldText, writeBoardFile, writeOldData,
} = require("./migration-data");

const SKILL_DIR = path.join(__dirname, "..", "..", "skills", "debug-board-server");
const MIGRATION = path.join(SKILL_DIR, "scripts", "lib", "migration.js");
// Why: The data folder of the Skill and the installed packages are no part of the plugin as a person copies it.
const SKILL_COPY_SKIPPED_NAMES = Object.freeze([".data", "node_modules"]);
const NEW_FOLDERS = Object.freeze(["boards", "lan", ".grwb-migrating", "migration.lock"]);
// Why: The name of a folder with letters outside ASCII, written with escapes so the code stays ASCII.
const JAPANESE_NAME = "\u592a\u90ce \u306e\u30c7\u30fc\u30bf";
const OLD_IDS = Object.freeze(oldElements().map((each) => each.id).sort());
// Why: The file calls of the migration, counted by one whole run, so each cut lies inside it.
const MAX_CUTS = 40;
const WORK_FOLDER = ".grwb-migrating";
const WORK_MARK = "made-by-gr-whiteboard";
const UNCLEAR_BOARD = "{\"elements\": []}";
// Why: A lock of another program is waited for during 3 s, so an answer in less time did not wait.
// Why: A Data Root whose writes all fail makes board.js start try for the 3 s of IMPS-615 and then end, so that program is a clock of the product (T-07).
const NO_WRITE_SCRIPT = `
const fs = require("fs");
for (const name of ["writeFileSync", "linkSync"]) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (args.some((each) => String(each).startsWith(process.env.GRWB_CLOSED_ROOT))) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return real(...args);
  };
}`;

// Why: It comes before the program under test. It ends the process before the rename number GRWB_CUT_AT or a rename to GRWB_CUT_TO, or it refuses the copy of board.json and
// the renames whose target ends with a part of GRWB_REFUSED. With "other-byte" in it, the disk keeps another byte in that copy.
// Why: A file whose path ends with GRWB_KEPT cannot be removed, and the disk is full for a file whose path ends with GRWB_FULL.
// Why: The count of renames goes to GRWB_TELL_COUNT at the end.
const FAULT_SCRIPT = `
const fs = require("fs");
const cutAt = Number(process.env.GRWB_CUT_AT || 0);
const refused = (process.env.GRWB_REFUSED || "").split(";").filter(Boolean);
const deny = () => { throw Object.assign(new Error("refused by the test"), { code: "EPERM" }); };
const rename = fs.renameSync;
let count = 0;
fs.renameSync = (from, to) => {
  count += 1;
  const isCutHere = process.env.GRWB_CUT_TO && String(to).split("\\\\").join("/").endsWith(process.env.GRWB_CUT_TO);
  if (count === cutAt || isCutHere) process.kill(process.pid, "SIGKILL");
  if (refused.some((end) => String(to).split("\\\\").join("/").endsWith(end))) deny();
  return rename(from, to);
};
const write = fs.writeFileSync;
fs.writeFileSync = (to, data, ...rest) => {
  const full = process.env.GRWB_FULL;
  if (full && String(to).split("\\\\").join("/").endsWith(full)) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
  const isCopy = String(to).split("\\\\").join("/").endsWith("/.grwb-migrating/boards/default/board.json");
  if (isCopy && refused.includes("copy")) deny();
  if (!isCopy || !refused.includes("other-byte")) return write(to, data, ...rest);
  const changed = Buffer.from(data);
  changed[changed.length - 1] ^= 1;
  return write(to, changed, ...rest);
};
const unlink = fs.unlinkSync;
fs.unlinkSync = (target) => {
  if (process.env.GRWB_KEPT && String(target).split("\\\\").join("/").endsWith(process.env.GRWB_KEPT)) deny();
  return unlink(target);
};
if (process.env.GRWB_TELL_COUNT) process.on("exit", () => fs.writeFileSync(process.env.GRWB_TELL_COUNT, String(count)));
`;
const MIGRATE_SCRIPT = "require(process.argv[2]).migrateIfNeeded(process.argv[3]);";

// Summary: oldRoot shall make a Data Root of the plugin, with the data of 0.7.16 in board/.
function oldRoot(t, options) {
  const dataRoot = tempFolder(t, "old");
  writeOldData(path.join(dataRoot, "board"), options);
  return dataRoot;
}

// Summary: faultEnv shall return the environment which loads FAULT_SCRIPT before a Node program.
function faultEnv(t, values) {
  const script = path.join(tempFolder(t, "fault"), "fault.js");
  fs.writeFileSync(script, FAULT_SCRIPT);
  return { NODE_OPTIONS: `--require "${script.split(path.sep).join("/")}"`, ...values };
}

// Summary: startCli shall run board.js start with its own ports, and return the result and the calls to the Server.
async function startCli(t, dataRoot, { flags = ["--data-root", dataRoot], env, cli = BOARD_CLI } = {}) {
  const [port, controlPort] = await freePorts(2);
  const server = serverOn(t, { dataRoot, port, controlPort });
  onEnd(t, () => stopDetachedServer(server));
  const result = await runProgram(t, cli, ["start", ...flags, "--port", String(port), "--control-port", String(controlPort)], { env });
  return { ...result, server };
}

// Summary: startRetryWindowClock shall start board.js start on a Data Root which takes no write; that program ends after the 3 s of IMPS-615.
async function startRetryWindowClock(t) {
  const dataRoot = tempFolder(t, "nowrite");
  const script = path.join(tempFolder(t, "nowrite-preload"), "nowrite.js");
  fs.writeFileSync(script, NO_WRITE_SCRIPT);
  const env = { NODE_OPTIONS: `--require "${script.split(path.sep).join("/")}"`, GRWB_CLOSED_ROOT: dataRoot };
  const [port, controlPort] = await freePorts(2);
  const program = startProgram(t, BOARD_CLI, ["start", "--data-root", dataRoot, "--port", String(port), "--control-port", String(controlPort)], { env });
  program.child.stdin.end();
  return program;
}

async function shownIds(server) {
  return (await (await server.openBoard("default"))("/board")).json.items.map((item) => item.id).sort();
}

// Summary: assertOldWork shall check that the Board "default" shows the old Items and images, and opens with the old Board Token.
async function assertOldWork(server, ids = OLD_IDS) {
  assert.deepEqual(await shownIds(server), [...ids].sort());
  const opened = await (await server.page("default", { token: OLD_TOKEN })).opened();
  assert.deepEqual(opened.files, [OLD_IMAGE]);
}

function leftOvers(dataRoot) {
  return NEW_FOLDERS.filter((name) => fs.existsSync(path.join(dataRoot, name)));
}

// Summary: startServerOnOldRoot shall make a Data Root with the data of 0.7.16 and start a Server on it; it returns the Data Root, the bytes of board/ before the start, the Server, and the Board Folder of "default".
async function startServerOnOldRoot(t) {
  const dataRoot = oldRoot(t);
  const before = bytesUnder(path.join(dataRoot, "board"));
  const server = await startServer(t, { dataRoot });
  return { dataRoot, before, server, folder: server.pathsOfDataRoot.boardFolder("default") };
}

// Spec: SC-152, UC-1.OK, FR-653, FR-656, FR-953, FR-205, IMPS-271
test("SC-152: Migration of a 0.7.x board", async (t) => {
  const { dataRoot, server } = await startServerOnOldRoot(t);
  assert.deepEqual(leftOvers(dataRoot), ["boards", "lan"]);
  assert.ok(fs.existsSync(server.pathsOfDataRoot.boardMigrated));
  await assertOldWork(server);
  assert.equal((await server.board("default")("/status")).json.unsentChangeCount, 0);
});

// Spec: SCN-445, GL-4, FR-1019, IMPS-566, IMPS-567, IMPS-744
test("SCN-445: The migration writes the new keys", async (t) => {
  const { before, server, folder } = await startServerOnOldRoot(t);
  const baseline = readJson(path.join(folder, "baseline.json"));
  assert.equal(baseline.formatVersion, 2);
  for (const item of baseline.items) {
    assert.deepEqual(["points", "isByClaude", "shape", "byClaude"].map((key) => key in item), [true, true, false, false], item.id);
  }
  const snapshot = readJson(path.join(folder, "snapshots", `${OLD_OP_ID}.json`));
  assert.deepEqual([snapshot.formatVersion, snapshot.opKind, snapshot.changedElements, "kind" in snapshot, "changed" in snapshot], [2, "draw", [{ id: CLAUDE_ITEM_ID, version: 1 }], false, false]);
  const certRecord = readJson(server.pathsOfDataRoot.lan.certRecord);
  assert.deepEqual([certRecord.formatVersion, certRecord.lanAddresses, certRecord.certAddresses, "addresses" in certRecord, "named" in certRecord], [2, ["192.168.0.2"], ["192.168.0.2"], false, false]);
  for (const [name, text] of Object.entries(LAN_TEXTS)) assert.equal(fs.readFileSync(path.join(server.pathsOfDataRoot.lan.folder, name), "utf8"), text);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.lan.formerCertRecord), false, "lan/ holds no cert-info.json (IMPS-744)");
  assert.deepEqual(fs.readdirSync(path.join(folder, "unload-copies")), [OLD_EXPORT_NAME]);
  assert.deepEqual(bytesUnder(server.pathsOfDataRoot.boardMigrated), before);
  const board = await server.openBoard("default");
  const undone = await board("/undo", {});
  assert.deepEqual([undone.status, undone.json.opId, undone.json.opKind], [200, OLD_OP_ID, "draw"]);
  assert.deepEqual(await shownIds(server), OLD_IDS.filter((id) => id !== CLAUDE_ITEM_ID));
});

// Spec: FR-653, FR-953
test("given a data folder whose path has Japanese letters and a space, when board.js start runs, then the old work is migrated", async (t) => {
  const dataRoot = path.join(tempFolder(t, "letters"), JAPANESE_NAME);
  writeOldData(path.join(dataRoot, "board"));
  const started = await startCli(t, dataRoot);
  assert.equal(started.code, 0, `exit code ${started.code} ${started.stdout}`);
  await assertOldWork(started.server);
});

// Summary: isKept shall tell whether a file under the Data Root still has the bytes.
// Why: Only the plugin had a folder board/ below its data folder; in the other places the files lay in the folder itself.
function isKept(dataRoot, bytes) {
  return [...bytesUnder(dataRoot).values()].includes(bytes);
}

// Spec: FR-653, FR-1016
test("given the data of 0.7.16 in board/ of the data folder of the plugin, when open_board starts the Board Server, then the old work shows", async (t) => {
  const mcp = await startMcp(t, { dataRoot: oldRoot(t) });
  const opened = await mcp.tool("open_board", { board: "default" });
  assert.equal(opened.isError, false, opened.text);
  await assertOldWork(mcp.server);
});

// Spec: FR-653, FR-1016
test("given the data of 0.7.16 in the folder of GRWB_DATA_DIR, when open_board starts the Board Server, then the old work shows and the old board.json is kept", async (t) => {
  const dataRoot = tempFolder(t, "variable");
  writeOldData(dataRoot);
  const bytes = bytesUnder(dataRoot).get("board.json");
  const mcp = await startMcp(t, { dataRoot, env: { CLAUDE_PLUGIN_DATA: "", GRWB_DATA_DIR: dataRoot } });
  const opened = await mcp.tool("open_board", { board: "default" });
  assert.equal(opened.isError, false, opened.text);
  await assertOldWork(mcp.server);
  assert.ok(isKept(dataRoot, bytes), "the old board.json is kept");
});

// Spec: FR-653, FR-1016
test("given the data of 0.7.16 in the folder of --data, when board.js start runs, then the old work shows and the old board.json is kept", async (t) => {
  const dataRoot = tempFolder(t, "flag");
  writeOldData(dataRoot);
  const bytes = bytesUnder(dataRoot).get("board.json");
  const started = await startCli(t, dataRoot, { flags: ["--data", dataRoot] });
  assert.equal(started.code, 0, started.stdout);
  await assertOldWork(started.server);
  assert.ok(isKept(dataRoot, bytes), "the old board.json is kept");
});

// Spec: FR-653, FR-1016
test("given the data of 0.7.16 in the folder .data of the Skill, when board.js start runs with no flag, then the old work shows", async (t) => {
  // Why: The test works on a copy of the Skill, so it never touches the data of a person who uses this folder.
  // Why: The copy takes every entry of the Skill as the plugin ships it (also vendor-manifest.json, IMPS-754), and leaves out
  // only the data folder and node_modules, so a new file of the Skill comes with the copy.
  const copy = path.join(tempFolder(t, "skill"), "debug-board-server");
  for (const name of fs.readdirSync(SKILL_DIR).filter((each) => !SKILL_COPY_SKIPPED_NAMES.includes(each))) {
    fs.cpSync(path.join(SKILL_DIR, name), path.join(copy, name), { recursive: true });
  }
  const dataRoot = path.join(copy, ".data");
  writeOldData(dataRoot);
  const started = await startCli(t, dataRoot, { flags: [], cli: path.join(copy, "scripts", "board.js") });
  assert.equal(started.code, 0, started.stdout);
  await assertOldWork(started.server);
});

// Summary: cutMigrationStates shall count the renames of one whole migration, then for each rename cut a new migration of the data of 0.7.16 just before it, and return what each cut left.
async function cutMigrationStates(t) {
  const script = path.join(tempFolder(t, "script"), "migrate.js");
  fs.writeFileSync(script, MIGRATE_SCRIPT);
  const countPath = path.join(tempFolder(t, "count"), "count.txt");
  const env = faultEnv(t, {});
  const whole = await runProgram(t, script, [MIGRATION, oldRoot(t)], { env: { ...env, GRWB_TELL_COUNT: countPath } });
  assert.equal(whole.code, 0, whole.stderr);
  const renameCount = Number(fs.readFileSync(countPath, "utf8"));
  assert.ok(renameCount >= 4 && renameCount <= MAX_CUTS, `${renameCount} renames`);
  const states = [];
  for (let cutAt = 1; cutAt <= renameCount; cutAt += 1) {
    const dataRoot = oldRoot(t);
    const cut = await runProgram(t, script, [MIGRATION, dataRoot], { env: { ...env, GRWB_CUT_AT: String(cutAt) } });
    assert.notEqual(cut.code, 0, `cut ${cutAt}`);
    const has = (...parts) => fs.existsSync(path.join(dataRoot, ...parts));
    states.push({
      cutAt, dataRoot, hasOldFolder: has("board"), hasMark: has(WORK_FOLDER, WORK_MARK), hasReady: has(WORK_FOLDER, "ready.json"), hasNewBoard: has("boards", "default"),
    });
  }
  return states;
}

// Summary: statesWhere shall return the cut states that fit `isWanted`, and check that at least one cut leaves such a state.
function statesWhere(states, isWanted, what) {
  const wanted = states.filter(isWanted);
  assert.ok(wanted.length > 0, `no cut leaves ${what}`);
  return wanted;
}

// Summary: addSixthItem shall let 0.7.x add the text "note5" to board/, as a user who goes on with 0.7.x after a cut.
function addSixthItem(dataRoot) {
  writeBoardFile(path.join(dataRoot, "board"), [...oldElements(), oldText("note5", "note 5", { y: 400 })]);
}

// Spec: FR-653, IMPS-265, IMPS-266, IMPS-267, IMPS-583
test("given a migration cut before any one of its renames, when the Board Server starts, then the start ends the migration with the newest work of 0.7.x", async (t) => {
  for (const { cutAt, dataRoot, hasOldFolder } of await cutMigrationStates(t)) {
    // Why: After a cut the user may go on with 0.7.x, which works in board/ as long as it is there.
    if (hasOldFolder) addSixthItem(dataRoot);
    const server = await startServer(t, { dataRoot });
    assert.deepEqual(await shownIds(server), hasOldFolder ? [...OLD_IDS, "note5"].sort() : OLD_IDS, `cut ${cutAt}`);
    assert.equal(server.tokenOf("default"), OLD_TOKEN, `cut ${cutAt}`);
    assert.equal(readJson(server.pathsOfDataRoot.dataVersion).formatVersion, 2);
    assert.deepEqual(leftOvers(dataRoot), ["boards", "lan"], `cut ${cutAt}`);
    assert.ok(fs.existsSync(server.pathsOfDataRoot.boardMigrated), `cut ${cutAt}`);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SC-187, GL-4, FR-653, IMPS-265
test("SC-187: A migration cut by a crash", async (t) => {
  const states = statesWhere(await cutMigrationStates(t), (state) => state.hasMark && !state.hasReady, "the mark without ready.json");
  for (const { cutAt, dataRoot } of states) {
    const server = await startServer(t, { dataRoot });
    assert.deepEqual(await shownIds(server), OLD_IDS, `cut ${cutAt}`);
    assert.equal(server.tokenOf("default"), OLD_TOKEN, `cut ${cutAt}`);
    assert.ok(fs.existsSync(server.pathsOfDataRoot.boardMigrated), `cut ${cutAt}`);
    assert.deepEqual(leftOvers(dataRoot), ["boards", "lan"], `cut ${cutAt}`);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SC-206, GL-4, FR-953, IMPS-583
test("SC-206: A migration cut during the renames", async (t) => {
  const isDuringRenames = (state) => state.hasReady && state.hasNewBoard && state.hasOldFolder;
  for (const { cutAt, dataRoot } of statesWhere(await cutMigrationStates(t), isDuringRenames, "ready.json beside boards/default/ and board/")) {
    const server = await startServer(t, { dataRoot });
    assert.equal(server.tokenOf("default"), OLD_TOKEN, `cut ${cutAt}`);
    assert.deepEqual(leftOvers(dataRoot), ["boards", "lan"], `cut ${cutAt}`);
    assert.ok(fs.existsSync(server.pathsOfDataRoot.boardMigrated), `cut ${cutAt}`);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SCN-463, GL-4, IMPS-266
test("SCN-463: A migration cut after the last rename", async (t) => {
  const isAfterLastRename = (state) => state.hasReady && !state.hasOldFolder;
  for (const { cutAt, dataRoot } of statesWhere(await cutMigrationStates(t), isAfterLastRename, "ready.json without board/")) {
    const server = await startServer(t, { dataRoot });
    assert.equal(readJson(server.pathsOfDataRoot.dataVersion).formatVersion, 2);
    assert.deepEqual(leftOvers(dataRoot), ["boards", "lan"], `cut ${cutAt}`);
    assert.deepEqual(await shownIds(server), OLD_IDS, `cut ${cutAt}`);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SCN-464, GL-4, IMPS-583, IMPS-267
test("SCN-464: A migration takes the newest data", async (t) => {
  const isDuringRenames = (state) => state.hasReady && state.hasNewBoard && state.hasOldFolder;
  for (const { cutAt, dataRoot } of statesWhere(await cutMigrationStates(t), isDuringRenames, "ready.json beside boards/default/ and board/")) {
    addSixthItem(dataRoot);
    const server = await startServer(t, { dataRoot });
    assert.deepEqual(await shownIds(server), [...OLD_IDS, "note5"].sort(), `cut ${cutAt}`);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SCN-376, FR-663, FR-665, IMPS-267, IMPS-268, IMPS-269, IMPS-270
test("SCN-376: A step of the migration fails", async (t) => {
  for (const refused of ["copy", "/boards/default", "/board.migrated"]) {
    const dataRoot = oldRoot(t);
    const before = bytesUnder(path.join(dataRoot, "board"));
    // Why: The target /boards/default also matches the way back into .grwb-migrating/, which no step needs when the first rename fails.
    const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_REFUSED: refused }) });
    assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"], refused);
    assert.deepEqual(bytesUnder(path.join(dataRoot, "board")), before, refused);
    assert.deepEqual(leftOvers(dataRoot), [], refused);
    const again = await startServer(t, { dataRoot });
    assert.deepEqual(await shownIds(again), OLD_IDS, refused);
    assert.equal(await again.stop(), 0);
  }
});

// Spec: SCN-474, FR-665, IMPS-269, IMPS-584
test("SCN-474: A rename which the migration cannot take back", async (t) => {
  const dataRoot = oldRoot(t);
  const before = bytesUnder(path.join(dataRoot, "board"));
  const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_REFUSED: "/board.migrated;/.grwb-migrating/boards/default" }) });
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.ok(fs.existsSync(path.join(dataRoot, ".grwb-migrating", "ready.json")));
  assert.equal(fs.existsSync(path.join(dataRoot, "migration.lock")), false);
  assert.deepEqual(bytesUnder(path.join(dataRoot, "board")), before);
  await assertOldWork(await startServer(t, { dataRoot }));
});

// Spec: SCN-377, FR-968, FR-969, NFR-22, IMPS-347
test("SCN-377: A data folder of a newer version", async (t) => {
  const dataRoot = oldRoot(t);
  fs.writeFileSync(path.join(dataRoot, "data-version.json"), JSON.stringify({ formatVersion: 3 }));
  const before = bytesUnder(dataRoot);
  const started = await startCli(t, dataRoot);
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.deepEqual(bytesUnder(dataRoot), before);
});

// Summary: foldersWith shall return the names of the folders of the Data Root which hold exactly the files of `bytes`.
function foldersWith(dataRoot, bytes) {
  const wanted = JSON.stringify([...bytes]);
  return fs.readdirSync(dataRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => entry.name).filter((name) => JSON.stringify([...bytesUnder(path.join(dataRoot, name))]) === wanted);
}

// Spec: SCN-465, FR-1035, FR-1036, IMPS-585, IMPS-586, IMPS-587, FR-1034, FR-1058
test("SCN-465: A folder with earlier work", async (t) => {
  const dataRoot = oldRoot(t);
  fs.renameSync(path.join(dataRoot, "board"), path.join(dataRoot, "board.migrated"));
  const newer = [1, 2, 3].map((number) => oldText(`newer${number}`, `newer ${number}`, { y: 60 * number }));
  writeOldData(path.join(dataRoot, "board"), { elements: newer });
  const [earlier, later] = ["board.migrated", "board"].map((name) => bytesUnder(path.join(dataRoot, name)));
  const server = await startServer(t, { dataRoot });
  const told = await server.waitForEvent("BoardFileSetAside");
  assert.match(told.problemText, /board\.migrated/);
  const names = server.events().map((event) => event.event);
  assert.ok(names.indexOf("ServerStarted") < names.indexOf("BoardFileSetAside"));
  const replies = [await server.board("default")("/open", {}), await server.board("default")("/open", {})];
  assert.deepEqual(replies.map((reply) => reply.json.keptFolder), ["board.migrated", undefined]);
  assert.deepEqual(await shownIds(server), ["newer1", "newer2", "newer3"]);
  assert.deepEqual(foldersWith(dataRoot, earlier), ["board.migrated"]);
  assert.equal(foldersWith(dataRoot, later).length, 1);
  assert.deepEqual(readJson(server.pathsOfDataRoot.dataVersion), { formatVersion: 2 });
});

// Spec: FR-1036, SCN-495, FR-1059, FR-1062, FR-1063, FR-1064, IMPS-586
test("SCN-495: Work of 0.7.x after the migration", async (t) => {
  const dataRoot = oldRoot(t);
  const first = await startServer(t, { dataRoot });
  assert.deepEqual(await shownIds(first), OLD_IDS);
  assert.equal(await first.stop(), 0);
  const laterToken = "anotherTokenanotherToken";
  writeOldData(path.join(dataRoot, "board"), { elements: [oldText("after1", "after the migration")], token: laterToken });
  const later = bytesUnder(path.join(dataRoot, "board"));

  const second = await startServer(t, { dataRoot });
  const { json } = await second.control("/v1/boards");
  const [added, ...others] = json.boards.map((row) => row.id).filter((id) => id !== "default");
  assert.deepEqual(others, []);
  const told = await second.waitForEvent("BoardFileSetAside");
  assert.ok(told.problemText.includes(added), told.problemText);
  const opened = await second.board("default")("/open", {});
  assert.deepEqual(foldersWith(dataRoot, later), [opened.json.keptFolder]);
  assert.deepEqual(await shownIds(second), OLD_IDS);
  const board = await second.openBoard(added);
  assert.deepEqual((await board("/board")).json.items.map((item) => item.id), ["after1"]);
  assert.equal(second.tokenOf(added), laterToken);
  assert.equal(second.tokenOf("default"), OLD_TOKEN);
  assert.equal(await second.stop(), 0);

  const third = await startServer(t, { dataRoot });
  assert.equal((await third.control("/v1/boards")).json.boards.length, 2);
  assert.equal((await third.board("default")("/open", {})).json.keptFolder, undefined);
  assert.deepEqual(third.allEvents("BoardFileSetAside"), []);
});

// Summary: newRoot shall make a Data Root of 0.8.0 with the Board "default", and return its path when no Server runs on it any more.
async function newRoot(t, { isMigrated = false } = {}) {
  const dataRoot = isMigrated ? oldRoot(t) : tempFolder(t, "new");
  const server = await startServer(t, { dataRoot });
  if (!isMigrated) await server.createBoard("default");
  assert.equal(await server.stop(), 0);
  return dataRoot;
}

async function boardIds(server) {
  return (await server.control("/v1/boards?includesArchived=1")).json.boards.map((row) => row.id).sort();
}

// Summary: stopCli shall stop a Server which board.js started, and wait until the Data Root is free.
async function stopCli(server) {
  await server.control("/v1/stop", {});
  await until(() => !fs.existsSync(path.join(server.dataRoot, "server.lock")), "the end of the Server");
}

// Summary: assertToldAfterStart shall check that the Server named a place after ServerStarted.
async function assertToldAfterStart(server, place) {
  const told = await server.waitForEvent("BoardFileSetAside");
  assert.match(told.problemText, place);
  const names = server.events().map((event) => event.event);
  assert.ok(names.indexOf("ServerStarted") >= 0 && names.indexOf("ServerStarted") < names.indexOf("BoardFileSetAside"));
}

// Spec: SCN-492, FR-663, FR-665, IMPS-610
test("SCN-492: A copy which differs from the original", async (t) => {
  const dataRoot = oldRoot(t);
  const before = bytesUnder(dataRoot);
  const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_REFUSED: "other-byte" }) });
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.deepEqual(bytesUnder(dataRoot), before);
});

// Spec: SCN-494, GL-8, FR-1056, FR-1057, IMPS-609, IMPS-620
test("SCN-494: A board.json of an unclear origin", async (t) => {
  const direct = tempFolder(t, "unclear");
  fs.writeFileSync(path.join(direct, "board.json"), UNCLEAR_BOARD);
  const before = bytesUnder(direct);
  const server = await launchServer(t, { dataRoot: direct });
  assert.equal(await server.waitForExit(), 7);
  const failed = JSON.parse(server.output.stdout.trim().split("\n").pop());
  assert.deepEqual([failed.event, failed.reason], ["ServerFailed", "MigrationFailed"]);
  assert.match(failed.problemText, /GRWB_DATA_ROOT/);
  assert.deepEqual(bytesUnder(direct), before);
});

// Spec: SCN-532, GL-8, FR-1056, FR-1057, IMPS-609
test("SCN-532: A folder board/ with a board.json of an unclear origin", async (t) => {
  const inBoard = tempFolder(t, "unclear");
  fs.mkdirSync(path.join(inBoard, "board"));
  fs.writeFileSync(path.join(inBoard, "board", "board.json"), UNCLEAR_BOARD);
  const beforeInBoard = bytesUnder(inBoard);
  const started = await startCli(t, inBoard);
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.match(started.json.problemText, /GRWB_DATA_ROOT/);
  assert.deepEqual(bytesUnder(inBoard), beforeInBoard);
});

// Spec: SCN-497, FR-653, IMPS-611
test("SCN-497: A Board \"default\" before the first migration", async (t) => {
  const dataRoot = tempFolder(t, "both");
  const first = await startServer(t, { dataRoot });
  await first.createBoard("default");
  await (await first.page("default")).elements([textElement("mine1", "one"), textElement("mine2", "two", { y: 200 })]);
  assert.equal(await first.stop(), 0);
  fs.rmSync(first.pathsOfDataRoot.dataVersion);
  writeOldData(path.join(dataRoot, "board"));
  const second = await startServer(t, { dataRoot });
  assert.deepEqual(await shownIds(second), ["mine1", "mine2"]);
  const later = await second.openBoard("from-0-7");
  assert.deepEqual((await later("/board")).json.items.map((item) => item.id).sort(), OLD_IDS);
});

// Spec: SCN-500, FR-1065, IMPS-626
test("SCN-500: An import which cannot go back", async (t) => {
  const dataRoot = await newRoot(t, { isMigrated: true });
  writeOldData(path.join(dataRoot, "board"), { elements: [oldText("after1", "later")], token: "anotherTokenanotherToken" });
  const before = bytesUnder(path.join(dataRoot, "board"));
  const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_REFUSED: `/board.migrated-2;/${WORK_FOLDER}/boards/from-0-7` }) });
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.ok(fs.existsSync(path.join(dataRoot, WORK_FOLDER, "ready.json")));
  assert.deepEqual(bytesUnder(path.join(dataRoot, "board")), before);
});

// Spec: SCN-501, FR-1059, IMPS-622
test("SCN-501: A rest of a complete import", async (t) => {
  const dataRoot = await newRoot(t, { isMigrated: true });
  writeOldData(path.join(dataRoot, "board"), { elements: [oldText("after1", "later")], token: "anotherTokenanotherToken" });
  const { server, json } = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_KEPT: `/${WORK_FOLDER}/ready.json` }) });
  assert.equal(json.isOk, true, JSON.stringify(json));
  await server.openBoard("from-0-7");
  await (await server.page("from-0-7")).elements([textElement("person1", "of the Person")]);
  await stopCli(server);
  for (const name of ["ready.json", WORK_MARK]) assert.ok(fs.existsSync(path.join(dataRoot, WORK_FOLDER, name)), name);

  const again = await startServer(t, { dataRoot });
  const board = await again.openBoard("from-0-7");
  assert.deepEqual((await board("/board")).json.items.map((item) => item.id).sort(), ["after1", "person1"]);
  assert.deepEqual(await boardIds(again), ["default", "from-0-7"]);
});

// Spec: SCN-502, FR-1067, FR-1068
test("SCN-502: A folder or a file of an unclear origin beside the data of 0.8.0", async (t) => {
  for (const [name, text, place] of [["board/notes.txt", "my notes", /the folder board\b/], ["board.json", UNCLEAR_BOARD, /board\.json/]]) {
    const dataRoot = await newRoot(t);
    const filePath = path.join(dataRoot, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
    const server = await startServer(t, { dataRoot });
    await assertToldAfterStart(server, place);
    assert.deepEqual(await boardIds(server), ["default"], name);
    assert.equal(fs.readFileSync(filePath, "utf8"), text);
    if (name.startsWith("board/")) assert.deepEqual(fs.readdirSync(path.join(dataRoot, "board")), ["notes.txt"]);
  }
});

// Spec: SCN-526, FR-1085, IMPS-646
test("SCN-526: A folder of the user with the name of the working folder", async (t) => {
  const dataRoot = oldRoot(t);
  fs.mkdirSync(path.join(dataRoot, WORK_FOLDER));
  fs.writeFileSync(path.join(dataRoot, WORK_FOLDER, "notes.txt"), "my notes");
  const before = bytesUnder(dataRoot);
  const started = await startCli(t, dataRoot);
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.ok(started.json.problemText.includes(WORK_FOLDER), started.json.problemText);
  assert.deepEqual(bytesUnder(dataRoot), before);
});

// Spec: SCN-527, FR-1085, IMPS-645, IMPS-647
test("SCN-527: A file of the user in the working folder", async (t) => {
  const dataRoot = oldRoot(t);
  const script = path.join(tempFolder(t, "script"), "migrate.js");
  fs.writeFileSync(script, MIGRATE_SCRIPT);
  const cut = await runProgram(t, script, [MIGRATION, dataRoot], { env: faultEnv(t, { GRWB_CUT_AT: "3" }) });
  assert.notEqual(cut.code, 0);
  const folder = path.join(dataRoot, WORK_FOLDER);
  const mark = fs.readFileSync(path.join(folder, WORK_MARK), "utf8");
  fs.writeFileSync(path.join(folder, "notes.txt"), "my notes");
  const server = await startServer(t, { dataRoot });
  assert.deepEqual(await shownIds(server), OLD_IDS);
  assert.deepEqual(fs.readdirSync(folder).sort(), [WORK_MARK, "notes.txt"].sort());
  assert.deepEqual([WORK_MARK, "notes.txt"].map((name) => fs.readFileSync(path.join(folder, name), "utf8")), [mark, "my notes"]);
});

// Spec: SCN-528, FR-663, IMPS-648
test("SCN-528: The folder boards/ after a failed migration", async (t) => {
  for (const isThere of [true, false]) {
    const dataRoot = oldRoot(t);
    const boards = path.join(dataRoot, "boards");
    if (isThere) fs.mkdirSync(boards);
    const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_REFUSED: "/board.migrated" }) });
    assert.equal(started.json.errorCode, "MigrationFailed");
    assert.deepEqual(fs.existsSync(boards) ? fs.readdirSync(boards) : null, isThere ? [] : null);
  }
});

// Spec: SCN-529, FR-1097, FR-1098, IMPS-649, IMPS-650
test("SCN-529: A file of the user with the name of a lock file", async (t) => {
  for (const [name, errorCode] of [["server.lock", "DataRootInUse"], ["migration.lock", "MigrationFailed"]]) {
    const dataRoot = oldRoot(t);
    const filePath = path.join(dataRoot, name);
    fs.writeFileSync(filePath, "my shopping list");
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(filePath, hourAgo, hourAgo);
    const before = bytesUnder(dataRoot);
    const retryWindowClock = await startRetryWindowClock(t);
    const started = await startCli(t, dataRoot);
    assert.equal(started.json.errorCode, errorCode);
    assert.ok(started.json.problemText.includes(name) && /[Mm]ove it away/.test(started.json.problemText), started.json.problemText);
    assert.equal(retryWindowClock.output.code, null, `${name}: board.js names the file at once, before a retry window of 3 s ends`);
    assert.deepEqual(bytesUnder(dataRoot), before, name);
  }
});

// Spec: SCN-533, FR-1084, FR-1068
test("SCN-533: A folder board/ of the user at the first start", async (t) => {
  const dataRoot = tempFolder(t, "user");
  const folder = path.join(dataRoot, "board");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "notes.txt"), "my notes");
  const before = bytesUnder(folder);
  for (let count = 0; count < 2; count += 1) {
    const server = await startServer(t, { dataRoot });
    await assertToldAfterStart(server, /the folder board\b/);
    assert.equal(await server.stop(), 0);
  }
  assert.deepEqual(bytesUnder(folder), before);
});

// Spec: SCN-537, FR-1086, FR-1087
test("SCN-537: Later data of 0.7.x with no work", async (t) => {
  for (const boardText of [null, JSON.stringify({ v: 1, elements: [] })]) {
    const dataRoot = await newRoot(t, { isMigrated: true });
    const folder = path.join(dataRoot, "board");
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "token.txt"), "anotherTokenanotherToken\n");
    fs.writeFileSync(path.join(folder, "server.log"), "{\"v\":1,\"event\":\"ServerReady\",\"controlPort\":1,\"atMs\":1}\n");
    if (boardText !== null) fs.writeFileSync(path.join(folder, "board.json"), boardText);
    const before = bytesUnder(folder);
    const server = await startServer(t, { dataRoot });
    assert.deepEqual(await boardIds(server), ["default"]);
    assert.deepEqual(bytesUnder(path.join(dataRoot, "board.migrated-2")), before);
    assert.deepEqual(server.allEvents("BoardFileSetAside"), []);
  }
});

// Spec: SCN-538, FR-1088, FR-1089
test("SCN-538: Links without an end in the data of 0.7.x", async (t) => {
  const dataRoot = oldRoot(t);
  const old = path.join(dataRoot, "board");
  const names = ["link-1", "link-2", "link-3", "link-4", "link-5"];
  // Why: A junction needs no rights on Windows; the other systems take no notice of the type.
  for (const [index, name] of names.entries()) fs.symlinkSync(index === 0 ? path.join(dataRoot, "nowhere") : old, path.join(old, "files", name), "junction");
  const mcp = await startMcp(t, { dataRoot });
  const opened = await mcp.tool("open_board", { board: "default" });
  assert.equal(opened.isError, false, opened.text);
  const notices = opened.text.split("\n").filter((line) => line.startsWith("notice: "));
  assert.equal(notices.length, 1, opened.text);
  assert.equal(names.filter((name) => notices[0].includes(name)).length, 3, notices[0]);
  assert.match(notices[0], /and 2 more/);
  assert.deepEqual(await shownIds(mcp.server), OLD_IDS);
  assert.deepEqual(fs.readdirSync(mcp.server.pathsOf("default").files), [`${OLD_IMAGE.id}.json`]);
  const kept = path.join(dataRoot, "board.migrated", "files");
  assert.deepEqual(names.map((name) => fs.lstatSync(path.join(kept, name)).isSymbolicLink()), names.map(() => true));
});

// Spec: SCN-553, FR-653, FR-1106, FR-1107, IMPS-665
test("SCN-553: A data-version.json of the user", async (t) => {
  for (const text of ["{\"name\": \"mine\"}", "1.2.3", "null"]) {
    const dataRoot = oldRoot(t);
    fs.writeFileSync(path.join(dataRoot, "data-version.json"), text);
    const mcp = await startMcp(t, { dataRoot });
    const opened = await mcp.tool("open_board", { board: "default" });
    assert.equal(opened.isError, false, opened.text);
    assert.deepEqual(await shownIds(mcp.server), OLD_IDS, text);
    const kept = fs.readdirSync(dataRoot).filter((name) => /^data-version\.json\.set-aside-\d+$/.test(name));
    assert.equal(kept.length, 1, text);
    assert.equal(fs.readFileSync(path.join(dataRoot, kept[0]), "utf8"), text);
    const notices = noticesOf(opened.text);
    assert.deepEqual(notices.map((notice) => notice.includes(kept[0])), [true], opened.text);
    assert.equal(readJson(mcp.server.pathsOfDataRoot.dataVersion).formatVersion, 2);
  }
});

// Spec: SCN-554, FR-663, FR-1106, IMPS-666
test("SCN-554: A full disk beside a data-version.json of the user", async (t) => {
  const dataRoot = oldRoot(t);
  fs.writeFileSync(path.join(dataRoot, "data-version.json"), "mine");
  const before = bytesUnder(dataRoot);
  const started = await startCli(t, dataRoot, { env: faultEnv(t, { GRWB_FULL: "/data-version.json.tmp" }) });
  assert.deepEqual([started.code, started.json.errorCode], [7, "MigrationFailed"]);
  assert.deepEqual(bytesUnder(dataRoot), before);
});

// Summary: putOwnFiles shall put a photo of the user between the images of 0.7.x, and a folder lan/ of the user beside the CA of 0.7.x.
function putOwnFiles(dataRoot, { hasPhoto, hasLanFolder }) {
  if (hasPhoto) fs.writeFileSync(path.join(dataRoot, "board", "files", "holiday.jpg"), "my photo");
  if (!hasLanFolder) return;
  fs.mkdirSync(path.join(dataRoot, "lan"));
  fs.writeFileSync(path.join(dataRoot, "lan", "party.txt"), "my party");
}

// Summary: assertOwnFilesTold shall check the one notice about the folder of the originals, and that the files of the user are the same.
function assertOwnFilesTold(dataRoot, openText, { hasPhoto, hasLanFolder }) {
  const notices = noticesOf(openText);
  assert.equal(notices.length, hasPhoto || hasLanFolder ? 1 : 0, openText);
  for (const notice of notices) {
    assert.match(notice, /\bboard\.migrated\b/);
    assert.deepEqual([/\bfiles that the whiteboard did not write\b/.test(notice), /\bCA\b/.test(notice)], [hasPhoto, hasLanFolder], notice);
  }
  if (hasPhoto) assert.equal(fs.readFileSync(path.join(dataRoot, "board.migrated", "files", "holiday.jpg"), "utf8"), "my photo");
  if (hasLanFolder) assert.deepEqual([...bytesUnder(path.join(dataRoot, "lan"))], [["party.txt", Buffer.from("my party").toString("base64")]]);
}

const OWN_FILES = Object.freeze([
  { hasPhoto: true, hasLanFolder: false }, { hasPhoto: false, hasLanFolder: true }, { hasPhoto: true, hasLanFolder: true }, { hasPhoto: false, hasLanFolder: false },
]);

// Spec: SCN-555, FR-1108
test("SCN-555: What else lies with the originals", async (t) => {
  for (const own of OWN_FILES) {
    const dataRoot = oldRoot(t);
    putOwnFiles(dataRoot, own);
    const before = bytesUnder(path.join(dataRoot, "board"));
    const mcp = await startMcp(t, { dataRoot });
    const { text } = await mcp.tool("open_board", { board: "default" });
    assertOwnFilesTold(dataRoot, text, own);
    assert.deepEqual(bytesUnder(path.join(dataRoot, "board.migrated")), before);
    assert.deepEqual(noticesOf((await mcp.tool("open_board", { board: "default" })).text), []);
  }
});

// Spec: FR-1108, IMPS-667
test("a migration cut after the move of the originals still tells what lies with them at the next start", async (t) => {
  const script = path.join(tempFolder(t, "script"), "migrate.js");
  fs.writeFileSync(script, MIGRATE_SCRIPT);
  const own = { hasPhoto: true, hasLanFolder: true };
  const dataRoot = oldRoot(t);
  putOwnFiles(dataRoot, own);
  const cut = await runProgram(t, script, [MIGRATION, dataRoot], { env: faultEnv(t, { GRWB_CUT_TO: "/data-version.json" }) });
  assert.notEqual(cut.code, 0);
  assert.equal(fs.existsSync(path.join(dataRoot, "board")), false, "the originals have their new name");
  const ready = readJson(path.join(dataRoot, WORK_FOLDER, "ready.json"));
  assert.deepEqual([ready.hasForeignFiles, ready.isCaKept], [true, true]);
  const mcp = await startMcp(t, { dataRoot });
  assertOwnFilesTold(dataRoot, (await mcp.tool("open_board", { board: "default" })).text, own);
});

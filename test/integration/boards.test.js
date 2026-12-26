"use strict";

// Summary: Integration tests of many Boards: create, rename, archive, delete, the limits, the unload, and the stop of the Server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const {
  SERVER, element, freePorts, httpsStatusOf, onEnd, readJson, request, serverOn, startFakeControl, startMcp, startProgram, startServer, tempFolder, textElement, until,
  permittedLanAddresses, withLimit, writeLanFiles,
} = require("./board-server-fixtures");

const DAY_MS = 24 * 60 * 60 * 1000;
const REPLY_LIMIT_MS = 5000;
// Why: No save comes in the time of a test, so what is on the disk came from the step under test.
const LONG_SAVE_FLAGS = Object.freeze(["--save-ms", "600000"]);
const isWindows = process.platform === "win32";

const fiveTexts = () => [1, 2, 3, 4, 5].map((number) => textElement(`note${number}`, `note ${number}`, { y: 60 * number }));
const boardPathOf = (server, id) => path.join(server.pathsOfDataRoot.boardFolder(id), "board.json");
const archivedPathOf = (server, id) => path.join(server.pathsOfDataRoot.archiveFolder(id), "board.json");

function savedTexts(filePath) {
  return readJson(filePath).elements.map((each) => each.text).sort();
}

// Summary: rowsOf shall return the rows of the list of Boards by their ID.
async function rowsOf(server, query = "") {
  const { json } = await server.control(`/v1/boards${query}`);
  return new Map(json.boards.map((row) => [row.id, row]));
}

async function loadedIds(server) {
  return [...(await rowsOf(server)).values()].filter((row) => row.isLoaded).map((row) => row.id).sort();
}

// Summary: blockSaves shall make each later save of a Board fail, because a folder has the name of the temporary file.
function blockSaves(server, boardId) {
  fs.mkdirSync(path.join(server.pathsOfDataRoot.boardFolder(boardId), "meta.json.tmp"));
}

// Summary: eightBoards shall load "b1" to "b8" and touch them in this order, so "b1" has the oldest touch.
async function eightBoards(server) {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => `b${number}`);
  for (const id of ids) await server.createBoard(id);
  assert.equal((await server.control("/v1/boards", { id: "b9", title: "b9" })).status, 201);
  return ids;
}

async function touchInOrder(server, ids) {
  for (const id of ids) await server.openBoard(id);
}

// Spec: SC-168, UC-2.RJ1, FR-201
test("SC-168: Board IDs", async (t) => {
  const server = await startServer(t);
  for (const id of ["Ab", "-a", "a-", "con", "a".repeat(33)]) {
    const refused = await server.control("/v1/boards", { id, title: "T" });
    assert.deepEqual([refused.status, refused.json.errorCode], [400, "InvalidBoardId"], id);
  }
  assert.equal((await server.control("/v1/boards", { id: "a", title: "A" })).status, 201);
});

// Spec: SC-154, UC-2.RJ2, FR-208, FR-680, IMPS-283
test("SC-154: An ID clash", async (t) => {
  const server = await startServer(t);
  assert.equal((await server.control("/v1/boards", { id: "ramen-costs", title: "Ramen costs" })).status, 201);
  const before = fs.readFileSync(server.pathsOf("ramen-costs").meta, "utf8");
  const clash = await server.control("/v1/boards", { id: "ramen-costs", title: "Other" });
  assert.deepEqual([clash.json.errorCode, clash.json.id, clash.json.title], ["BoardExists", "ramen-costs", "Ramen costs"]);
  assert.equal(fs.readFileSync(server.pathsOf("ramen-costs").meta, "utf8"), before);
  assert.deepEqual(fs.readdirSync(server.pathsOfDataRoot.boards).sort(), ["ramen-costs"]);
});

// Summary: startServerWithRenamedBoard shall start a Server whose Board "hiring" has an open Page, the unsaved text "late note", and one delete, and rename the Board to "dev-fun".
async function startServerWithRenamedBoard(t) {
  const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
  const board = await server.createBoard("hiring");
  const token = server.tokenOf("hiring");
  const page = await server.page("hiring");
  await page.elements([textElement("late1", "late note"), element("box1"), element("box2")]);
  assert.equal((await board("/delete-items", { ids: ["box1"] })).status, 200);
  const renamed = await board("/rename", { newBoardId: "dev-fun" });
  return { server, token, page, renamed };
}

// Spec: SC-153, UC-4.OK, FR-206, FR-207, FR-667, FR-668, FR-671, FR-672, FR-952, IMPS-272, IMPS-274, IMPS-279
test("SC-153: The ID changes while a Page is open", async (t) => {
  const { server, token, page, renamed } = await startServerWithRenamedBoard(t);
  assert.deepEqual([renamed.status, renamed.json.id, renamed.json.board], [200, "dev-fun", "dev-fun"]);
  assert.ok(savedTexts(boardPathOf(server, "dev-fun")).includes("late note"));
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
  assert.equal(server.tokenOf("dev-fun"), token);
  assert.deepEqual(await page.waitFor("boardIdChanged"), { newBoardId: "dev-fun" });
  assert.equal(page.isClosed(), false);
  const old = await server.board("hiring")("/status");
  assert.deepEqual([old.json.board, old.json.oldBoardId, old.json.openPageCount], ["dev-fun", "hiring", 1]);
});

// Spec: SC-201, UC-17.OK, FR-103, FR-667
test("SC-201: Undo after a rename", async (t) => {
  const { server } = await startServerWithRenamedBoard(t);
  const current = server.board("dev-fun");
  assert.equal((await current("/delete-items", { ids: ["box2"] })).status, 200);
  for (let count = 0; count < 2; count += 1) assert.equal((await current("/undo", {})).status, 200);
  assert.deepEqual((await current("/board")).json.items.map((item) => item.id).sort(), ["box1", "box2", "late1"]);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
});

// Spec: SCN-402, FR-678, FR-956, IMPS-281
test("SCN-402: An old ID after 30 days", async (t) => {
  const first = await startServer(t);
  await first.createBoard("dev-fun");
  assert.equal(await first.stop(), 0);
  const ended = { oldBoardId: "hiring", newBoardId: "dev-fun", expiresAtMs: Date.now() - DAY_MS };
  fs.writeFileSync(first.pathsOfDataRoot.boardIdRedirects, JSON.stringify({ formatVersion: 1, redirects: [ended] }));
  const second = await startServer(t, { dataRoot: first.dataRoot });
  const reply = await second.board("hiring")("/status");
  assert.deepEqual([reply.status, reply.json.errorCode], [404, "UnknownBoard"]);
});

// Summary: startServerWithHiringAndRamen shall start a Server with the Boards "hiring" and "ramen-costs" (title "Ramen costs") and return the Server and the calls to "hiring".
async function startServerWithHiringAndRamen(t) {
  const server = await startServer(t);
  const board = await server.createBoard("hiring");
  await server.createBoard("ramen-costs", "Ramen costs");
  return { server, board };
}

// Spec: SCN-232, UC-4.RJ1, FR-201, FR-649
test("SCN-232: A new Board ID which breaks the rule", async (t) => {
  const { server, board } = await startServerWithHiringAndRamen(t);
  assert.equal((await board("/rename", { newBoardId: "Dev Fun" })).json.errorCode, "InvalidBoardId");
  assert.deepEqual([...(await rowsOf(server)).keys()].sort(), ["hiring", "ramen-costs"]);
});

// Spec: SCN-233, UC-4.RJ2, FR-681
test("SCN-233: A new Board ID which another Board uses", async (t) => {
  const { server, board } = await startServerWithHiringAndRamen(t);
  const clash = await board("/rename", { newBoardId: "ramen-costs" });
  assert.deepEqual([clash.json.errorCode, clash.json.id, clash.json.title], ["BoardExists", "ramen-costs", "Ramen costs"]);
  assert.deepEqual([...(await rowsOf(server)).keys()].sort(), ["hiring", "ramen-costs"]);
});

const ONLY_WINDOWS_HOLDS = { skip: !isWindows && "only Windows keeps a folder with an open file" };

// Summary: holdFolder shall open a file inside a folder and return the release of the file.
// Why: An open file inside the folder keeps Windows from a rename of the folder.
function holdFolder(folder) {
  const heldPath = path.join(folder, "held.txt");
  const handle = fs.openSync(heldPath, "w");
  return () => {
    fs.closeSync(handle);
    fs.rmSync(heldPath);
  };
}

// Summary: startServerWithSavedHiring shall start a Server with the Board "keeper" and the Board "hiring", whose 5 texts are saved, and return the Server and the calls to "hiring".
async function startServerWithSavedHiring(t) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring");
  await (await server.page("hiring")).elements(fiveTexts());
  await until(() => fs.existsSync(boardPathOf(server, "hiring")), "the save of the Board");
  return { server, board };
}

// Spec: SCN-369, UC-4.OK, FR-675, FR-676, IMPS-277, IMPS-278
test("SCN-369: A rename of the folder which fails", ONLY_WINDOWS_HOLDS, async (t) => {
  const { server, board } = await startServerWithSavedHiring(t);
  const release = holdFolder(server.pathsOfDataRoot.boardFolder("hiring"));
  assert.equal((await board("/rename", { newBoardId: "dev-fun" })).json.errorCode, "RenameFailed");
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("dev-fun")), false);
  assert.deepEqual(readJson(server.pathsOfDataRoot.boardIdRedirects).redirects, []);
  assert.equal(readJson(boardPathOf(server, "hiring")).elements.length, 5);
  release();
});

// Spec: SC-198, UC-5.OK, FR-1003, FR-1004, IMPS-556
test("SC-198: A folder move that fails", ONLY_WINDOWS_HOLDS, async (t) => {
  const { server, board } = await startServerWithSavedHiring(t);
  const release = holdFolder(server.pathsOfDataRoot.boardFolder("hiring"));
  assert.equal((await board("/archive", {})).json.errorCode, "FolderMoveFailed");
  assert.equal(fs.existsSync(server.pathsOfDataRoot.archiveFolder("hiring")), false);
  assert.equal((await rowsOf(server)).get("hiring").isLoaded, false);
  assert.equal(readJson(boardPathOf(server, "hiring")).elements.length, 5);
  release();
});

// Spec: SCN-381, UC-7.OK, FR-1003, FR-1004, IMPS-556
test("SCN-381: A deletion of a folder which another program holds", ONLY_WINDOWS_HOLDS, async (t) => {
  const { server, board } = await startServerWithSavedHiring(t);
  const release = holdFolder(server.pathsOfDataRoot.boardFolder("hiring"));
  assert.equal((await board("", { isDeletionPermitted: true }, "DELETE")).json.errorCode, "FolderMoveFailed");
  assert.equal(readJson(boardPathOf(server, "hiring")).elements.length, 5);
  release();
});

// Spec: SCN-421, UC-6.OK, FR-1003, FR-1004, IMPS-556
test("SCN-421: A restore of a folder which another program holds", ONLY_WINDOWS_HOLDS, async (t) => {
  const { server, board } = await startServerWithSavedHiring(t);
  assert.equal((await board("/archive", {})).status, 200);
  const release = holdFolder(server.pathsOfDataRoot.archiveFolder("hiring"));
  assert.equal((await board("/unarchive", {})).json.errorCode, "FolderMoveFailed");
  assert.equal(readJson(archivedPathOf(server, "hiring")).elements.length, 5);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
  release();
});

// Summary: startServerWithArchivedHiring shall start a Server whose Board "hiring" (title "Hiring") has a Watcher, 5 texts, and the unsaved text "late note", and archive "hiring".
async function startServerWithArchivedHiring(t) {
  const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring", "Hiring");
  const watch = server.watch("hiring", { watcherName: "ClaudeA" });
  await watch.waitFor("WatchStarted");
  await (await server.page("hiring")).elements([...fiveTexts(), textElement("late1", "late note", { y: 500 })]);
  assert.equal((await board("/archive", {})).status, 200);
  return { server, board, watch };
}

// Spec: SCN-234, UC-5.OK, FR-162, FR-216, FR-710, FR-711
test("SCN-234: Archive a Board", async (t) => {
  const { server, watch } = await startServerWithArchivedHiring(t);
  assert.equal((await watch.waitFor("BoardUnloaded")).reason, "archived");
  assert.equal(savedTexts(archivedPathOf(server, "hiring")).length, 6);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
});

// Spec: SCN-389, UC-5.OK, FR-711, FR-1002
test("SCN-389: An archive keeps the unsaved changes", async (t) => {
  const { server } = await startServerWithArchivedHiring(t);
  assert.ok(savedTexts(archivedPathOf(server, "hiring")).includes("late note"));
});

// Spec: SC-199, UC-1.RJ2, FR-705, IMPS-295
test("SC-199: An archived Board", async (t) => {
  const { board } = await startServerWithArchivedHiring(t);
  assert.equal((await board("/open", {})).json.errorCode, "BoardIsArchived");
});

// Spec: SCN-382, UC-2.RJ2, FR-208, FR-680, IMPS-283
test("SCN-382: A new Board with the ID of an archived Board", async (t) => {
  const { server } = await startServerWithArchivedHiring(t);
  const clash = await server.control("/v1/boards", { id: "hiring", title: "New plan" });
  assert.deepEqual([clash.json.errorCode, clash.json.title, clash.json.isArchived], ["BoardExists", "Hiring", true]);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
});

// Spec: SCN-235, UC-6.OK, FR-216
test("SCN-235: Restore an archived Board", async (t) => {
  const { server, board } = await startServerWithArchivedHiring(t);
  assert.equal((await board("/unarchive", {})).status, 200);
  assert.ok(savedTexts(boardPathOf(server, "hiring")).includes("late note"));
  assert.equal(fs.existsSync(server.pathsOfDataRoot.archiveFolder("hiring")), false);
});

// Summary: startServerWithRedirectedHiring shall start a Server whose Board "jobs" is renamed to "hiring", so a Board ID Redirect leads to it, and whose 5 texts are saved with an open Page.
async function startServerWithRedirectedHiring(t) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.createBoard("jobs");
  assert.equal((await server.board("jobs")("/rename", { newBoardId: "hiring" })).status, 200);
  const board = server.board("hiring");
  const page = await server.page("hiring");
  await page.elements(fiveTexts());
  await until(() => fs.existsSync(boardPathOf(server, "hiring")), "the save of the Board");
  return { server, board, page };
}

// Spec: SCN-390, UC-7.OK, FR-713
test("SCN-390: A deletion of a Board without confirm true", async (t) => {
  const { server, board, page } = await startServerWithRedirectedHiring(t);
  for (const body of [{}, { isDeletionPermitted: "true" }, { isDeletionPermitted: false }]) {
    assert.equal((await board("", body, "DELETE")).json.errorCode, "PermissionNeeded", JSON.stringify(body));
  }
  assert.equal(readJson(boardPathOf(server, "hiring")).elements.length, 5);
  assert.equal(page.isClosed(), false);
});

// Spec: SCN-391, UC-7.OK, FR-712
test("SCN-391: A deletion of a Board with confirm true", async (t) => {
  const { server, board } = await startServerWithRedirectedHiring(t);
  assert.equal((await board("", { isDeletionPermitted: true }, "DELETE")).status, 200);
  assert.equal(fs.existsSync(server.pathsOfDataRoot.boardFolder("hiring")), false);
  assert.deepEqual(fs.existsSync(server.pathsOfDataRoot.deleting) ? fs.readdirSync(server.pathsOfDataRoot.deleting) : [], []);
  assert.deepEqual(readJson(server.pathsOfDataRoot.boardIdRedirects).redirects, []);
});

// Summary: startServerWith50Boards shall start a Server with the archived Board "hiring" and 50 stored Boards, and return the Server and a create of a Board.
async function startServerWith50Boards(t) {
  const server = await startServer(t);
  const create = (id) => server.control("/v1/boards", { id, title: id });
  await create("hiring");
  assert.equal((await server.board("hiring")("/archive", {})).status, 200);
  for (let number = 1; number <= 50; number += 1) assert.equal((await create(`board-${number}`)).status, 201);
  return { server, create };
}

// Spec: SCN-230, UC-2.RJ3, FR-685, FR-690, IMPS-290
test("SCN-230: A 51st Board", async (t) => {
  const { server, create } = await startServerWith50Boards(t);
  const refused = await create("board-51");
  assert.deepEqual([refused.json.errorCode, refused.json.storedCount], ["TooManyBoards", 50]);
  const rows = await rowsOf(server);
  assert.deepEqual([rows.size, rows.has("board-51")], [50, false]);
});

// Spec: SCN-236, UC-6.RJ1, FR-685, FR-690, IMPS-290
test("SCN-236: Restore a Board with 50 stored Boards", async (t) => {
  const { server } = await startServerWith50Boards(t);
  const refused = await server.board("hiring")("/unarchive", {});
  assert.deepEqual([refused.json.errorCode, refused.json.storedCount], ["TooManyBoards", 50]);
  assert.ok(fs.existsSync(server.pathsOfDataRoot.archiveFolder("hiring")));
});

// Summary: startServerWithNinthBoardOpened shall load "b1" to "b8" with the oldest touch and the unsaved text "late note" on "b1", and then open "b9".
async function startServerWithNinthBoardOpened(t) {
  const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
  const ids = await eightBoards(server);
  const page = await server.page("b1");
  await page.elements([textElement("late1", "late note")]);
  page.close();
  await until(async () => (await server.board("b1")("/status")).json.openPageCount === 0, "the end of the Page");
  await touchInOrder(server, ids.slice(1));
  assert.equal(fs.existsSync(boardPathOf(server, "b1")), false);
  await server.openBoard("b9");
  return { server, ids };
}

// Spec: SC-158, UC-1.OK, FR-211, FR-686
test("SC-158: A ninth Board", async (t) => {
  const { server, ids } = await startServerWithNinthBoardOpened(t);
  assert.deepEqual(server.allEvents("BoardUnloaded").map((event) => [event.board, event.reason, event.exportPath]), [["b1", "lru", undefined]]);
  assert.deepEqual(await loadedIds(server), [...ids.slice(1), "b9"]);
});

// Spec: SCN-370, UC-1.OK, FR-686, FR-1002
test("SCN-370: A Board which makes room keeps the unsaved changes", async (t) => {
  const { server } = await startServerWithNinthBoardOpened(t);
  assert.deepEqual(savedTexts(boardPathOf(server, "b1")), ["late note"]);
});

// Spec: SCN-293, FR-686
test("SCN-293: The Board which makes room", async (t) => {
  const server = await startServer(t);
  const ids = await eightBoards(server);
  await server.page("b1");
  await touchInOrder(server, ids);
  await server.openBoard("b9");
  assert.equal((await server.waitForEvent("BoardUnloaded")).board, "b2");
  for (const id of [...ids.filter((each) => !["b1", "b2"].includes(each)), "b9"]) await server.page(id);
  await touchInOrder(server, ["b1", ...ids.slice(2), "b9"]);
  await server.openBoard("b2");
  assert.deepEqual(server.allEvents("BoardUnloaded").map((event) => [event.board, event.reason]), [["b2", "lru"], ["b1", "lru"]]);
  for (const id of ["b1", "b2"]) assert.equal(fs.existsSync(server.pathsOf(id).unloadCopies), false);
});

// Summary: startServerWithUnsavableOldestBoard shall load "b1" to "b8", make each save of "b1" fail, and open "b9".
async function startServerWithUnsavableOldestBoard(t) {
  const server = await startServer(t);
  const ids = await eightBoards(server);
  blockSaves(server, "b1");
  await server.openBoard("b9");
  return { server, ids };
}

// Spec: SCN-294, UC-1.OK, FR-687
test("SCN-294: The save of the chosen Board fails", async (t) => {
  const { server, ids } = await startServerWithUnsavableOldestBoard(t);
  assert.deepEqual(await loadedIds(server), ["b1", ...ids.slice(2), "b9"]);
});

// Spec: SCN-295, UC-1.OK, FR-688, FR-689, IMPS-289
test("SCN-295: No Board can make room", async (t) => {
  const { server, ids } = await startServerWithUnsavableOldestBoard(t);
  for (const id of [...ids.slice(2), "b9"]) blockSaves(server, id);
  const refused = await server.board("b2")("/open", {});
  assert.equal(refused.json.errorCode, "SaveFailed");
  assert.deepEqual(await loadedIds(server), ["b1", ...ids.slice(2), "b9"]);
});

// Summary: startServerWithClosedHiring shall load "hiring" and "ramen-costs", each with an open Page, put the unsaved text "late note" on "hiring", and close "hiring".
async function startServerWithClosedHiring(t) {
  const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
  await server.createBoard("hiring");
  await server.createBoard("ramen-costs");
  const pages = [await server.page("hiring"), await server.page("ramen-costs")];
  await pages[0].elements([textElement("late1", "late note")]);
  const closed = await server.board("hiring")("/close", {});
  return { server, pages, closed };
}

// Spec: SCN-353, UC-8.OK, FR-162, IMPS-324
test("SCN-353: A close while another Board stays Loaded", async (t) => {
  const { server, pages, closed } = await startServerWithClosedHiring(t);
  assert.deepEqual([closed.json.isLoadedBeforeClose, closed.json.isServerStopping], [true, false]);
  assert.deepEqual(await pages[0].waitFor("streamCloseAnnounced"), { reason: "request" });
  assert.equal(pages[1].isClosed(), false);
  assert.deepEqual(await loadedIds(server), ["ramen-costs"]);
});

// Spec: SCN-354, UC-8.OK, FR-1002
test("SCN-354: A close keeps the unsaved changes", async (t) => {
  const { server } = await startServerWithClosedHiring(t);
  assert.deepEqual(savedTexts(boardPathOf(server, "hiring")), ["late note"]);
});

// Spec: SC-130, UC-8.OK, FR-162, FR-572, FR-573
test("SC-130: A close of the last Loaded Board", async (t) => {
  const { server } = await startServerWithClosedHiring(t);
  const watch = server.watch("ramen-costs", { watcherName: "ClaudeA" });
  await watch.waitFor("WatchStarted");
  assert.equal((await server.board("ramen-costs")("/close", {})).json.isServerStopping, true);
  assert.equal(await server.waitForExit(), 0);
  assert.deepEqual([watch.events.at(-1).event, watch.events.at(-1).reason], ["BoardUnloaded", "request"]);
  assert.equal(server.allEvents("ServerStopped")[0].reason, "lastBoard");
  assert.equal(fs.existsSync(server.pathsOf("ramen-costs").unloadCopies), false);
});

// Summary: startServerWithUnloadedHiring shall start a Server with the Board "keeper" and the Board "hiring", which holds one sent text, and close "hiring".
async function startServerWithUnloadedHiring(t) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring");
  const page = await server.page("hiring");
  await page.elements([textElement("hello1", "hello")]);
  await page.send();
  assert.equal((await board("/close", {})).status, 200);
  return { server, board, page };
}

// Spec: SC-202, UC-21.OK, FR-774, FR-775, FR-776, FR-970
test("SC-202: Read an Unloaded Board", async (t) => {
  const { server, board } = await startServerWithUnloadedHiring(t);
  const status = await board("/status");
  assert.deepEqual([status.json.isLoaded, status.json.itemCount, status.json.sendCount], [false, 1, 1]);
  assert.equal((await board("/sends?since=0")).json.sends.length, 1);
  assert.deepEqual((await board("/excalidraw")).json.scene.elements.map((each) => each.text), ["hello"]);
  assert.deepEqual(await loadedIds(server), ["keeper"]);
});

// Spec: SCN-384, UC-1.OK, FR-212, FR-777, IMPS-348
test("SCN-384: A write to an Unloaded Board", async (t) => {
  const { server, board } = await startServerWithUnloadedHiring(t);
  const refusals = [
    await board("/draw", { elements: [{ type: "rectangle", x: 0, y: 0, width: 10, height: 10 }] }),
    await board("/answer", { text: "hi" }),
    await board("/delete-items", { deletesAllItems: true, isDeletionPermitted: true }),
    await board("/board"),
  ];
  for (const refused of refusals) assert.deepEqual([refused.status, refused.json.errorCode], [409, "BoardNotLoaded"]);
  assert.deepEqual(await loadedIds(server), ["keeper"]);
});

// Spec: SCN-272, UC-11.OK, FR-434, IMPS-71
test("SCN-272: A Send for an Unloaded Board", async (t) => {
  const { server, page } = await startServerWithUnloadedHiring(t);
  const refused = await page.send();
  assert.deepEqual([refused.status, refused.json.errorCode], [409, "BoardNotLoaded"]);
  assert.deepEqual(await loadedIds(server), ["keeper"]);
});

// Spec: SCN-296, UC-1.OK, FR-212, FR-691, FR-693, IMPS-291
test("SCN-296: A Page of an Unloaded Board", async (t) => {
  const { server } = await startServerWithUnloadedHiring(t);
  assert.equal((await request(server.port, "GET", "/b/hiring/")).status, 200);
  const stream = await server.pageWithoutWait("hiring").refused();
  assert.deepEqual([stream.status, stream.json.errorCode], [409, "BoardNotLoaded"]);
  assert.deepEqual(await loadedIds(server), ["keeper"]);
});

// Spec: SCN-292
test("SCN-292: The root address without a Board \"default\"", async (t) => {
  const server = await startServer(t);
  const reply = await request(server.port, "GET", "/");
  assert.deepEqual([reply.status, reply.headers.location], [302, "/b/default/"]);
});

// Spec: SCN-261, FR-006, FR-377, FR-379, FR-380, FR-573, FR-853, IMPS-4, IMPS-5, IMPS-6, IMPS-7, IMPS-8, IMPS-9, IMPS-10, IMPS-11
test("SCN-261: A stop with two Loaded Boards", async (t) => {
  const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
  const parts = [];
  for (const id of ["a", "b"]) {
    const board = await server.createBoard(id);
    const page = await server.page(id);
    const watch = server.watch(id, { watcherName: "ClaudeA" });
    await watch.waitFor("WatchStarted");
    await page.elements([textElement(`late-${id}`, `late ${id}`)]);
    const drawn = board("/draw", { elements: [{ type: "rectangle", x: 0, y: 0, width: 100, height: 50 }] });
    await page.takeJob("draw");
    parts.push({ id, page, watch, drawn });
  }
  assert.equal((await server.control("/v1/stop", {})).status, 202);
  assert.equal(await server.waitForExit(), 0);
  for (const { id, page, watch, drawn } of parts) {
    assert.equal((await drawn).json.errorCode, "ServerStopping");
    assert.deepEqual(page.received.at(-1), { type: "streamCloseAnnounced", data: { reason: "stopped" } });
    const last = watch.events.at(-1);
    assert.deepEqual([last.event, last.reason], ["ServerStopped", "request"]);
    assert.deepEqual(savedTexts(boardPathOf(server, id)), [`late ${id}`]);
  }
  assert.equal(server.events().at(-1).event, "ServerStopped");
});

// Summary: openRequest shall send the first half of a request and return a function which sends the rest and resolves to the reply.
// Why: A connection in the middle of a request stays open for a moment while the Server stops, and a new one would be refused.
async function openRequest(t, port, firstHalf) {
  const socket = net.connect({ host: "127.0.0.1", port });
  onEnd(t, () => socket.destroy());
  await withLimit(new Promise((resolve) => socket.once("connect", resolve)), "the connection", REPLY_LIMIT_MS);
  socket.on("error", () => undefined);
  let text = "";
  socket.on("data", (chunk) => { text += chunk; });
  const ended = new Promise((resolve) => socket.once("close", resolve));
  await new Promise((resolve) => socket.write(firstHalf, resolve));
  return async (rest) => {
    socket.write(rest);
    await withLimit(ended, "the reply", REPLY_LIMIT_MS);
    const [head, ...body] = text.split("\r\n\r\n");
    return { status: Number(head.split(" ")[1]), body: body.join("\r\n\r\n") };
  };
}

// Summary: repliesDuringStop shall send requests which the Server finishes to read only after its stop has begun.
async function repliesDuringStop(t, requests) {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const finishes = [];
  for (const [method, target] of requests) {
    finishes.push(await openRequest(t, server.controlPort, `${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1:${server.controlPort}\r\n`));
  }
  // Why: One full reply on a later connection shows that the Server has read the halves before.
  await server.control("/v1/status");
  assert.equal((await server.control("/v1/stop", {})).status, 202);
  // Why: The stop begins after the reply, so only its Event shows that it has begun.
  await server.waitForEvent("ServerStopped");
  return Promise.all(finishes.map((finish) => finish("Content-Length: 0\r\nConnection: close\r\n\r\n")));
}

// Spec: SCN-262, UC-8.OK, FR-298, FR-876, IMPS-435
test("SCN-262: Requests to a Board Server which is stopping - GET /v1/boards and POST /v1/boards/hiring/open get 503 ServerStopping", async (t) => {
  const refused = await repliesDuringStop(t, [["GET", "/v1/boards"], ["POST", "/v1/boards/hiring/open"]]);
  for (const reply of refused) {
    assert.equal(reply.status, 503);
    assert.match(reply.body, /"errorCode":"ServerStopping"/);
  }
});

// Spec: SCN-262, UC-8.OK, IMPS-436
test("SCN-262: Requests to a Board Server which is stopping - GET /v1/status gets the state Stopping", async (t) => {
  const [status] = await repliesDuringStop(t, [["GET", "/v1/status"]]);
  assert.equal(status.status, 200);
  assert.match(status.body, /"state":"Stopping"/);
});

// Spec: SC-205, FR-298, IMPS-550
test("SC-205: A stop during a large body", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const token = server.tokenOf("default");
  const text = JSON.stringify({ pageId: "page-late-01", elements: [textElement("late1", "late")] });
  const replied = new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port: server.port, method: "POST", path: "/b/default/api/elements", agent: false,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text), "x-board-token": token },
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    });
    req.on("error", reject);
    req.write(text.slice(0, 20), async () => {
      await server.control("/v1/status");
      await server.control("/v1/stop", {});
      await server.waitForEvent("ServerStopped");
      req.end(text.slice(20));
    });
  });
  const reply = await withLimit(replied, "the reply", REPLY_LIMIT_MS);
  assert.deepEqual([reply.status, reply.json.errorCode], [409, "BoardNotLoaded"]);
});

// Spec: SCN-422
test("SCN-422: A signal stops the Board Server", { skip: isWindows && "Windows ends a process at once and sends it no signal" }, async (t) => {
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const server = await startServer(t, { flags: LONG_SAVE_FLAGS });
    await server.createBoard("hiring");
    await (await server.page("hiring")).elements([textElement("late1", "late note")]);
    server.child.kill(signal);
    assert.equal(await server.waitForExit(), 0);
    assert.equal(server.allEvents("ServerStopped")[0].reason, "request");
    assert.deepEqual(savedTexts(boardPathOf(server, "hiring")), ["late note"]);
  }
});

// Summary: startServerAndMcp shall start a Server and an MCP Server which uses it.
async function startServerAndMcp(t) {
  const server = await startServer(t);
  const mcp = await startMcp(t, server);
  return { server, mcp };
}

// Spec: SC-155, UC-1.RJ1, FR-213, FR-704, IMPS-294
test("SC-155: open_board does not make a Board", async (t) => {
  const { mcp } = await startServerAndMcp(t);
  const unknown = await mcp.tool("open_board", { board: "nothing" });
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /^UnknownBoard .*\nnext: call create_board/s);
});

// Spec: SC-150, UC-2.OK, FR-200, FR-202, FR-214, FR-1169, FR-651, FR-749
test("SC-150: Two topics, two Boards", async (t) => {
  const { mcp } = await startServerAndMcp(t);
  assert.match((await mcp.tool("create_board", { id: "ramen-costs", title: "Ramen costs" })).text, /^ok open board=ramen-costs .*isCreated=true/);
  assert.match((await mcp.tool("create_board", { id: "hiring", title: "Hiring" })).text, /^ok open board=hiring /);
  assert.match((await mcp.tool("read_status")).text, /boardState=running board=hiring /);
});

// Spec: SCN-231, UC-3.OK, FR-215, FR-726
test("SCN-231: The list of Boards", async (t) => {
  const { server, mcp } = await startServerAndMcp(t);
  await mcp.tool("create_board", { id: "ramen-costs", title: "Ramen costs" });
  await mcp.tool("create_board", { id: "hiring", title: "Hiring" });
  await server.createBoard("old-plan");
  assert.equal((await server.board("old-plan")("/archive", {})).status, 200);
  assert.equal((await server.board("ramen-costs")("/close", {})).status, 200);
  await server.page("hiring");
  await server.watch("hiring", { watcherName: "ClaudeA" }).waitFor("WatchStarted");
  const [count, columns, ...rows] = (await mcp.tool("list_boards")).text.split("\n").map((line) => line.split("\t"));
  assert.deepEqual([count, columns], [["boards=2"], ["id", "title", "isLoaded", "openPageCount", "watcherCount", "lastUsed"]]);
  assert.deepEqual(rows.map((row) => row.slice(0, 5)), [["hiring", "Hiring", "true", "1", "1:ClaudeA"], ["ramen-costs", "Ramen costs", "false", "0", "0"]]);
  assert.match(rows[0][5], /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
});

// Spec: SCN-297, UC-1.OK, FR-695, FR-696, FR-697
test("SCN-297: open_board loads and binds a Board", async (t) => {
  const { server, mcp } = await startServerAndMcp(t);
  await server.createBoard("keeper");
  await server.createBoard("hiring", "Hiring");
  assert.equal((await server.board("hiring")("/close", {})).status, 200);
  assert.match((await mcp.tool("open_board", { board: "hiring" })).text, /^ok open board=hiring /);
  assert.equal((await rowsOf(server)).get("hiring").isLoaded, true);
  assert.match((await mcp.tool("read_status")).text, /boardState=running board=hiring /);
});

// Summary: lanServerOf shall start a Board Server whose Data Root holds the certificate files of the test, or return null without node-forge.
// @purity non-pure
async function lanServerOf(t) {
  const dataRoot = tempFolder(t, "lan");
  if (!writeLanFiles(dataRoot)) return null;
  return startServer(t, { dataRoot });
}

const NEEDS_FORGE = "needs node-forge in the skill folder";

// Spec: SCN-238, SC-060, FR-1222, FR-1223, FR-1224, FR-1225, FR-044, FR-046, FR-859, IMPS-731, IMPS-732, ADR-57
// Why: With a LAN address, the test also checks that `--lan-port` is closed on that address before the request and serves the Page
// on it after the request (FR-046, FR-1222), and that each LAN link names an address of the certificate (FR-859).
test("SCN-238 (Board Server): A LAN start while a Board Server with LAN mode off holds a Board", async (t) => {
  const server = await lanServerOf(t);
  if (server === null) return t.skip(NEEDS_FORGE);
  const [address] = permittedLanAddresses();
  await server.createBoard("hiring", "Hiring");
  if (address !== undefined) assert.equal(await httpsStatusOf(server.lanPort, "/b/hiring/", address), "ECONNREFUSED", "--lan-port is closed before the request");
  const page = await server.page("hiring");
  const watch = server.watch("hiring", { watcherName: "claude-2", session: "s2" });
  await watch.waitFor("WatchStarted");
  const started = await server.control("/v1/start-lan-mode", {});
  assert.deepEqual([started.status, started.json.isLanMode, started.json.lanPort], [200, true, server.lanPort], started.text);
  await page.waitFor("lanModeChanged");
  assert.deepEqual([page.all("streamCloseAnnounced").length, page.isClosed(), watch.all("WatchLost").length, watch.isClosed()], [0, false, 0, false]);
  assert.deepEqual([server.allEvents("LanModeStarted").length, server.allEvents("ServerStopped").length], [1, 0]);
  const status = await server.control("/v1/status");
  assert.deepEqual([status.json.isLanMode, status.json.lanPort, status.json.loadedCount], [true, server.lanPort, 1]);
  assert.equal(await httpsStatusOf(server.lanPort, "/b/hiring/"), 200, "the Page over https on --lan-port");
  if (address !== undefined) assert.equal(await httpsStatusOf(server.lanPort, "/b/hiring/", address), 200, "the Page over https on the LAN address");
  assert.equal((await request(server.port, "GET", "/b/hiring/")).status, 200, "the Page over http on 127.0.0.1");
  const link = await server.board("hiring")("/url");
  assert.match(link.json.url, new RegExp(`^http://127\\.0\\.0\\.1:${server.port}/b/hiring/#t=`));
  assert.deepEqual(link.json.lanUrls.map((url) => url.split("#")[0]), permittedLanAddresses().map((each) => `https://${each}:${server.lanPort}/b/hiring/`), link.text);
  return undefined;
});

// Spec: SCN-648, FR-1229, FR-006
test("SCN-648: The stop of the Board Server ends LAN mode", async (t) => {
  const server = await lanServerOf(t);
  if (server === null) return t.skip(NEEDS_FORGE);
  await server.createBoard("hiring", "Hiring");
  const page = await server.page("hiring");
  assert.equal((await server.control("/v1/start-lan-mode", {})).status, 200);
  assert.equal(await server.stop(), 0);
  await page.waitFor("streamCloseAnnounced");
  for (const port of [server.lanPort, server.caPort]) {
    const isOpen = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    assert.equal(isOpen, false, `port ${port} is closed after ServerStopped`);
  }
});

// Spec: SCN-647, FR-1227, FR-1228, IMPS-733
test("SCN-647 (Board Server): The port of LAN mode is in use", async (t) => {
  const dataRoot = tempFolder(t, "lan-busy");
  if (!writeLanFiles(dataRoot)) return t.skip(NEEDS_FORGE);
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, "0.0.0.0", resolve));
  onEnd(t, () => new Promise((resolve) => blocker.close(resolve)));
  const server = await startServer(t, { dataRoot, flags: ["--lan-port", String(blocker.address().port)] });
  await server.createBoard("hiring", "Hiring");
  const refused = await server.control("/v1/start-lan-mode", {});
  assert.deepEqual([refused.status, refused.json.errorCode], [409, "PortInUse"]);
  assert.deepEqual(server.allEvents("LanModeFailed").map((event) => event.reason), ["PortInUse"]);
  const status = await server.control("/v1/status");
  assert.deepEqual([status.json.isLanMode, status.json.loadedCount], [false, 1]);
});

// Spec: SCN-229, FR-141, FR-1230, ADR-57
test("SCN-229: open_board with isLanMode false is refused and sends nothing to the Board Server", async (t) => {
  const control = await startFakeControl(t, () => ({ formatVersion: 2, controlApiVersion: 2, state: "Serving", isLanMode: true, loadedCount: 1, version: "0.8.0" }));
  const mcp = await startMcp(t, { controlPort: control.port });
  const refused = await mcp.tool("open_board", { board: "ramen-costs", isLanMode: false });
  assert.match(refused.text, /^InvalidArguments field=isLanMode .*\nnext: /s);
  assert.equal(control.requests.some((seen) => seen.target === "/v1/stop" || seen.target === "/v1/start-lan-mode" || seen.target.endsWith("/open")), false);
});

// Summary: assertToolStartsServer shall make the earlier tool calls with a stop of the Board Server after each, and then check that the call under test, with no Board Server, starts the Board Server and passes.
async function assertToolStartsServer(t, earlierCalls, [name, args, start]) {
  const mcp = await startMcp(t, { dataRoot: tempFolder(t, "cold") });
  const lockPath = path.join(mcp.server.dataRoot, "server.lock");
  const stopServer = async () => {
    await mcp.server.control("/v1/stop", {});
    await until(() => !fs.existsSync(lockPath), "the end of the Server");
  };
  for (const [earlierName, earlierArgs] of earlierCalls) {
    const earlier = await mcp.tool(earlierName, earlierArgs);
    assert.equal(earlier.isError, false, earlier.text);
    await stopServer();
  }
  assert.equal(fs.existsSync(lockPath), false);
  const reply = await mcp.tool(name, args);
  assert.equal(reply.isError, false, reply.text);
  assert.ok(reply.text.startsWith(start), reply.text);
  await stopServer();
}

const CREATE_HIRING = ["create_board", { id: "hiring", title: "Hiring" }, "ok open board=hiring"];
const ARCHIVE_HIRING = ["archive_board", { board: "hiring" }, "ok archive board=hiring"];

// Spec: SCN-307, UC-2.OK, FR-245, FR-773
test("SCN-307: A new Board starts the Board Server", async (t) => {
  await assertToolStartsServer(t, [], CREATE_HIRING);
});

// Spec: SCN-429, UC-4.OK, FR-245, FR-773
test("SCN-429: A rename starts the Board Server", async (t) => {
  await assertToolStartsServer(t, [CREATE_HIRING], ["rename_board", { board: "hiring", title: "Jobs" }, "ok rename board=hiring"]);
});

// Spec: SCN-430, UC-5.OK, FR-245, FR-773
test("SCN-430: An archive starts the Board Server", async (t) => {
  await assertToolStartsServer(t, [CREATE_HIRING], ARCHIVE_HIRING);
});

// Spec: SCN-431, UC-6.OK, FR-245, FR-773
test("SCN-431: A restore starts the Board Server", async (t) => {
  await assertToolStartsServer(t, [CREATE_HIRING, ARCHIVE_HIRING], ["unarchive_board", { board: "hiring" }, "ok unarchive board=hiring"]);
});

// Spec: SCN-432, UC-7.OK, FR-245, FR-773
test("SCN-432: A deletion starts the Board Server", async (t) => {
  await assertToolStartsServer(t, [CREATE_HIRING], ["delete_board", { board: "hiring", isDeletionPermitted: true }, "ok delete board=hiring"]);
});

// Spec: SC-169, FR-237, FR-573, FR-752
test("SC-169: No Board loads", async (t) => {
  const server = await startServer(t, { flags: ["--empty-stop-ms", "1000"] });
  assert.equal((await server.control("/v1/boards")).status, 200);
  assert.equal(await server.waitForExit(), 0);
  assert.equal(server.allEvents("ServerStopped")[0].reason, "noBoard");
});

// Summary: twoSessions shall start a Server with the one Loaded Board "hiring" and two sessions which know it.
async function twoSessions(t) {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const sessions = [await startMcp(t, server), await startMcp(t, server)];
  await sessions[0].tool("open_board", { board: "hiring" });
  await sessions[1].tool("list_boards");
  return { server, sessions };
}

// Spec: SC-197, FR-694, IMPS-437, IMPS-438, IMPS-439
test("SC-197: An open during a stop", async (t) => {
  const { server, sessions: [closing, opening] } = await twoSessions(t);
  const watch = server.watch("hiring", { watcherName: "ClaudeA" });
  await watch.waitFor("WatchStarted");
  const oldPid = readJson(path.join(server.dataRoot, "server.lock")).pid;
  assert.match((await closing.tool("close_board")).text, /^ok close board=hiring /);
  assert.match((await opening.tool("open_board", { board: "hiring" })).text, /^ok open board=hiring /);
  // Why: The order shows the wait: the old Server has ended with code 0 and a new Server holds the lock (T-07). The 5 s cap of
  // the wait (IMPS-437) is a timer of ensureServer, which its unit test drives with a fake clock; no wall-clock bound here.
  assert.equal(await server.waitForExit(), 0);
  assert.notEqual(readJson(path.join(server.dataRoot, "server.lock")).pid, oldPid, "a new Board Server holds the Data Root");
  assert.equal(watch.events.at(-1).event, "BoardUnloaded");
  const { json } = await server.control("/v1/status");
  assert.deepEqual([json.state, json.loadedCount], ["Serving", 1]);
});

// Spec: FR-694, IMPS-438
test("an open and the close of the last Board at the same time both succeed", async (t) => {
  const { sessions: [closing, opening] } = await twoSessions(t);
  const [closed, opened] = await Promise.all([closing.tool("close_board"), opening.tool("open_board", { board: "hiring" })]);
  assert.match(closed.text, /^ok close board=hiring /);
  assert.match(opened.text, /^ok open board=hiring /);
});

// Spec: SCN-483, FR-1052, FR-408
test("SCN-483: An unload with a waiting Answer", async (t) => {
  const server = await startServer(t);
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring");
  const answered = board("/answer", { text: "hi" });
  const queued = await server.waitForEvent("AnswerQueued");
  await board("/close", {});
  const failed = await server.waitForEvent("AnswerFailed");
  assert.deepEqual([failed.jobId, failed.errorCode], [queued.jobId, "BoardNotLoaded"]);
  assert.equal((await answered).json.errorCode, "BoardNotLoaded");
});

// Spec: SCN-298, FR-706, FR-709
test("SCN-298: The reply of open_board", async (t) => {
  const server = await startServer(t);
  await server.createBoard("hiring", "Hiring");
  await server.watch("hiring", { watcherName: "wb-sales", session: "other" }).waitFor("WatchStarted");
  const mcp = await startMcp(t, server);
  const first = (await mcp.tool("open_board", { board: "hiring" })).text;
  assert.match(first, /^ok open board=hiring title="Hiring" .*watcherCount=1 watcherNames=wb-sales /);
  const [, name, key] = /\nwatch: node ".*client\.js" watch --board hiring --watcher-name (\S+) --session (\S+) /.exec(first);
  assert.equal(name, `claude-${key.slice(0, 4)}`);
  await mcp.tool("open_board", { board: "hiring", watcherName: "wb-dev" });
  assert.match((await mcp.tool("open_board", { board: "hiring" })).text, /--watcher-name wb-dev /);
});

// Why: It comes before the first Server. Once, it holds the reply to a status request back until the Server listens no more, so the asker
// hears of a Server which runs and finds none at its next request.
const HELD_STATUS_SCRIPT = `
const fs = require("fs");
const http = require("http");
const { end } = http.ServerResponse.prototype;
http.ServerResponse.prototype.end = function (...args) {
  const flag = process.env.GRWB_HOLD_STATUS;
  if (this.req.url !== "/v1/status" || !fs.existsSync(flag)) return end.apply(this, args);
  fs.renameSync(flag, flag + ".held");
  const { server } = this.socket;
  const timer = setInterval(() => {
    if (server.listening) return;
    clearInterval(timer);
    end.apply(this, args);
  }, 5);
  return this;
};
`;

// Spec: SCN-518, FR-694, IMPS-635
test("SCN-518: A Board Server which ends during open_board", async (t) => {
  const folder = tempFolder(t, "race");
  const flag = path.join(folder, "hold.flag");
  const script = path.join(folder, "hold.js");
  fs.writeFileSync(script, HELD_STATUS_SCRIPT);
  const dataRoot = tempFolder(t, "data");
  const [port, controlPort] = await freePorts(2);
  const server = serverOn(t, { dataRoot, port, controlPort });
  const first = startProgram(t, SERVER, ["--data-root", dataRoot, "--port", String(port), "--control-port", String(controlPort)], {
    env: { NODE_OPTIONS: `--require "${script.split(path.sep).join("/")}"`, GRWB_HOLD_STATUS: flag },
  });
  await server.waitForEvent("ServerStarted");
  await server.createBoard("hiring");
  const mcp = await startMcp(t, { dataRoot, port, controlPort });

  fs.writeFileSync(flag, "");
  const opening = mcp.tool("open_board", { board: "hiring" });
  await until(() => fs.existsSync(`${flag}.held`), "the status request of open_board");
  const closed = await server.board("hiring")("/close", {});
  assert.deepEqual([closed.status, closed.json.isServerStopping], [200, true]);
  const { text } = await opening;
  assert.match(text, /^ok open board=hiring /);
  assert.equal(await withLimit(first.exited, "the end of the first Server", REPLY_LIMIT_MS), 0);
  assert.notEqual(readJson(path.join(dataRoot, "server.lock")).pid, first.child.pid);
  assert.equal((await server.control("/v1/status")).json.loadedCount, 1);
});

"use strict";

// Summary: Tests of the idle time of one Board on the real Board Server: the warning, a touch, a read, the unload copy, and the end of the Server.
// Why: --idle-unload-ms takes the place of the 60 minutes; the warning comes at half of such a short time.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");

const IDLE_MS = 3000;
const IDLE_FLAGS = Object.freeze(["--idle-unload-ms", String(IDLE_MS)]);

// Summary: waitForWarning shall wait for a warning on the Page that says a later time than `afterMs`.
// @purity non-pure
function waitForWarning(page, afterMs = 0) {
  return page.waitFor("unloadScheduled", (data) => data.unloadAtMs !== undefined && data.unloadAtMs > afterMs);
}

// Summary: idleBoardWithWatch shall start a Server with the idle time, the Board "hiring" with one Page and one Watcher, and two Elements.
// @purity non-pure
async function idleBoardWithWatch(t) {
  const server = await fixtures.startServer(t, { flags: IDLE_FLAGS });
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  const watch = server.watch("hiring", { watcherName: "me" });
  await watch.waitFor("WatchStarted");
  await page.elements([fixtures.element("r1"), fixtures.element("gone", { isDeleted: true, version: 2 })]);
  return { server, page, watch };
}

// Spec: SC-129, FR-159, IMPS-203
test("SC-129: The warning of the idle time", async (t) => {
  const { server, page } = await idleBoardWithWatch(t);
  assert.equal("unloadAtMs" in page.all("streamOpened")[0], false, "without a warning streamOpened has no unloadAtMs (IMPS-203)");
  const { unloadAtMs } = await waitForWarning(page);
  const scheduled = await server.waitForEvent("BoardUnloadScheduled");
  assert.deepEqual([scheduled.board, scheduled.unloadAtMs], ["hiring", unloadAtMs]);
  // Why: The times come from the Server's own Event, not from the clock of the test (T-07).
  assert.ok(unloadAtMs > scheduled.atMs, "the warning tells a time after the warning");
});

// Spec: SC-128, FR-161, FR-568, IMPS-761
test("SC-128: The idle time ends", async (t) => {
  const { server, page, watch } = await idleBoardWithWatch(t);
  const { unloadAtMs } = await waitForWarning(page);
  assert.equal(await server.waitForExit(), 0);
  const unloaded = await watch.waitFor("BoardUnloaded");
  assert.ok(unloaded.atMs >= unloadAtMs, "the Board does not unload before the time that the warning told");
  assert.deepEqual([unloaded.reason, unloaded.idleMinutes], ["idle", 0]);
  const { unloadCopies } = server.pathsOf("hiring");
  assert.equal(path.dirname(unloaded.exportPath), unloadCopies);
  assert.match(path.basename(unloaded.exportPath), /^hiring-\d{8}-\d{4}\.json$/, "the name of R-333");
  const copy = fixtures.readJson(unloaded.exportPath);
  assert.deepEqual([copy.type, copy.version, copy.elements.map((element) => element.id)], ["excalidraw", 2, ["r1"]]);
  assert.ok(fixtures.readJson(server.pathsOf("hiring").board).elements.some((element) => element.id === "r1"), "board.json is saved as well");
  assert.equal(page.all("streamCloseAnnounced")[0].reason, "idle");
  assert.equal(server.events().at(-1).event, "ServerStopped");
  assert.equal(server.events().at(-1).reason, "lastBoard");
});

// Spec: SCN-351, FR-159, FR-569, IMPS-204
for (const { name, touch } of [
  { name: "a click of a Person", touch: ({ page }) => page.post("/api/activity", {}) },
  { name: "an Answer of the Agent", touch: ({ board, page }) => Promise.all([
    board("/answer", { text: "hi" }), page.answerJob("answer", (job) => [fixtures.answerElement("a1", job)]),
  ]).then(([reply]) => reply) },
  { name: "an open by the Agent", touch: ({ board }) => board("/open", {}) },
  { name: "the stream of a second Page", touch: ({ server }) => server.page("default").then(() => ({ status: 200 })) },
]) {
  // Spec: SCN-351, FR-159, FR-569, IMPS-204
  test(`SCN-351: A touch ends the warning - ${name}`, async (t) => {
    const server = await fixtures.startServer(t, { flags: IDLE_FLAGS });
    const board = await server.createBoard("default");
    const page = await server.page("default");
    const { unloadAtMs } = await waitForWarning(page);
    assert.equal((await touch({ server, board, page })).status, 200);
    await page.waitFor("unloadScheduled", (data) => !("unloadAtMs" in data));
    const next = await waitForWarning(page, unloadAtMs);
    assert.ok(next.unloadAtMs > unloadAtMs);
    assert.equal((await board("/status")).json.isLoaded, true, "the Board is still Loaded after a part of the new time");
    assert.equal(server.allEvents("BoardUnloaded").length, 0);
  });
}

// Spec: SCN-352, FR-159
test("SCN-352: A read is no touch", async (t) => {
  const server = await fixtures.startServer(t, { flags: IDLE_FLAGS });
  const board = await server.createBoard("default");
  const page = await server.page("default");
  await page.elements([fixtures.textElement("m1", "hello")]);
  await page.send();
  const { unloadAtMs } = await waitForWarning(page);
  for (const reply of [
    await board("/status"), await board("/board"), await board("/sends?since=0"), await board("/excalidraw"), await board("/activity", { session: "k1", activity: "working" }),
    await server.control("/v1/boards"), await server.control("/v1/status"),
  ]) assert.equal(reply.status, 200);
  const [shot] = await Promise.all([board("/screenshot", {}), page.answerJob("screenshot", () => ({ isOk: true, png: fixtures.TINY_PNG_BASE64 }))]);
  assert.equal(shot.status, 200);
  const watch = server.watch("default", { watcherName: "me" });
  await watch.waitFor("WatchStarted");
  const unloaded = await server.waitForEvent("BoardUnloaded");
  assert.equal(page.all("unloadScheduled").length, 1, "the warning stays");
  assert.ok(unloaded.atMs >= unloadAtMs && unloaded.atMs < unloadAtMs + 1000, "no read moves the time");
});

// Spec: SC-156, FR-159
test("SC-156: One idle Board unloads, the Board Server stays", async (t) => {
  const server = await fixtures.startServer(t, { flags: IDLE_FLAGS });
  await server.createBoard("idle-one");
  await server.createBoard("busy");
  const page = await server.page("busy");
  await fixtures.until(async () => {
    await page.post("/api/activity", {});
    return server.allEvents("BoardUnloaded").length > 0;
  }, "the unload of the idle Board");
  assert.deepEqual(server.allEvents("BoardUnloaded").map((event) => event.board), ["idle-one"]);
  const { boards } = (await server.control("/v1/boards")).json;
  assert.deepEqual(boards.map((each) => [each.id, each.isLoaded]).sort(), [["busy", true], ["idle-one", false]]);
  assert.equal(server.output.code, null);
});

// Spec: FR-237, FR-752
test("given a Server with no Loaded Board, when the empty time passes, then the Server stops with reason noBoard", async (t) => {
  const server = await fixtures.startServer(t, { flags: ["--empty-stop-ms", "1000"] });
  assert.equal(await server.waitForExit(), 0);
  assert.equal(server.events().at(-1).reason, "noBoard");
});

// Summary: lastBoardWithLateNote shall start a Server that saves late, with the only Board "hiring", a Page, a Watcher, and an unsaved text.
// @purity non-pure
async function lastBoardWithLateNote(t) {
  const server = await fixtures.startServer(t, { flags: ["--save-ms", "60000"] });
  const board = await server.createBoard("hiring");
  const page = await server.page("hiring");
  const watch = server.watch("hiring", { watcherName: "me" });
  await watch.waitFor("WatchStarted");
  await page.elements([fixtures.textElement("m1", "late note")]);
  assert.equal(fs.existsSync(server.pathsOf("hiring").board) && fs.readFileSync(server.pathsOf("hiring").board, "utf8").includes("late note"), false);
  return { server, board, watch };
}

// Spec: SCN-354, FR-162, FR-1002
test("SCN-354: A close keeps the unsaved changes", async (t) => {
  const { server, board } = await lastBoardWithLateNote(t);
  const closed = await board("/close", {});
  assert.deepEqual([closed.status, closed.json.isLoadedBeforeClose, closed.json.isServerStopping], [200, true, true]);
  assert.ok(fs.readFileSync(server.pathsOf("hiring").board, "utf8").includes("late note"));
});

// Spec: SC-130, FR-162, FR-572
test("SC-130: A close of the last Loaded Board", async (t) => {
  const { server, board, watch } = await lastBoardWithLateNote(t);
  await board("/close", {});
  const unloaded = await watch.waitFor("BoardUnloaded");
  assert.deepEqual([unloaded.reason, unloaded.exportPath], ["request", undefined]);
  assert.equal(await server.waitForExit(), 0);
  assert.equal(server.events().at(-1).reason, "lastBoard");
  assert.equal(fs.existsSync(server.pathsOf("hiring").unloadCopies), false);
});

// Spec: SCN-261, FR-006
test("SCN-261: A stop with two Loaded Boards", async (t) => {
  const server = await fixtures.startServer(t, { flags: ["--save-ms", "60000"] });
  const pages = [];
  for (const id of ["one", "two"]) {
    await server.createBoard(id);
    const page = await server.page(id);
    await page.elements([fixtures.textElement(`m-${id}`, `text of ${id}`)]);
    pages.push(page);
  }
  assert.equal(await server.stop(), 0);
  for (const id of ["one", "two"]) {
    assert.deepEqual(fixtures.readJson(server.pathsOf(id).board).elements.map((element) => element.id), [`m-${id}`]);
    assert.equal(fs.existsSync(server.pathsOf(id).unloadCopies), false);
  }
  for (const page of pages) assert.equal(page.all("streamCloseAnnounced")[0].reason, "stopped");
  assert.deepEqual([server.events().at(-1).event, server.events().at(-1).reason], ["ServerStopped", "request"]);
});

// Spec: SC-157, FR-159
test("SC-157: A watch does not keep a Board alive", async (t) => {
  const server = await fixtures.startServer(t, { flags: ["--idle-unload-ms", "1000"] });
  await server.createBoard("a");
  const watch = server.watch("a", { watcherName: "me" });
  const unloaded = await watch.waitFor("BoardUnloaded");
  assert.equal(unloaded.reason, "idle");
  await fixtures.withLimit(watch.closed, "the end of the watch stream", 5000);
});

// Spec: SCN-470, FR-161, IMPS-592
test("SCN-470: A second idle unload without a change", async (t) => {
  const server = await fixtures.startServer(t, { flags: ["--idle-unload-ms", "1000"] });
  await server.createBoard("a");
  await server.createBoard("awake");
  const keepAwake = await server.page("awake");
  const page = await server.page("a");
  await page.elements([fixtures.element("r1")]);
  const waitForUnloads = (count) => fixtures.until(async () => {
    // @purity non-pure
    await keepAwake.post("/api/activity", {});
    const unloads = server.allEvents("BoardUnloaded").filter((event) => event.board === "a");
    return unloads.length >= count ? unloads : null;
  }, `unload ${count} of the Board`);
  await waitForUnloads(1);
  await server.openBoard("a");
  const [first, second] = await waitForUnloads(2);
  // Why: Without the check of IMPS-592 the second unload would write a second copy (`-2` in the same minute, IMPS-761).
  assert.ok(second.atMs - first.atMs >= 1000);
  assert.equal(second.exportPath, first.exportPath);
  assert.equal(fs.readdirSync(server.pathsOf("a").unloadCopies).length, 1);
});

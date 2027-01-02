"use strict";

// Summary: Tests of server.js as a process of its own, on free ports and a temporary Data Root.
// Why: The tests start child processes, so they sit at the integration level (spec 6.1: unit tests start no process).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const fixtures = require("./board-server-fixtures");

const PAGE_ID = "page-0001";
// Why: A start, a save, or an end of server.js takes at most a few seconds; the limit only ends a test that hangs.
const EVENT_LIMIT_MS = 20000;

// Summary: requestJson shall send a request with a JSON body and resolve to { status, body } with the parsed reply.
function requestJson(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    request.on("error", reject);
    request.end(data);
  });
}

// Summary: startServerProcess shall start server.js and resolve at its ServerStarted or ServerFailed line.
async function startServerProcess(t, folder, env = {}, flags = []) {
  const [port, controlPort] = await fixtures.freePorts(2);
  const child = spawn(process.execPath, [fixtures.SERVER, "--data-root", folder, "--port", port, "--control-port", controlPort, "--save-ms", "100", ...flags], {
    env: { ...process.env, ...env }, windowsHide: true,
  });
  const ended = new Promise((resolve) => child.on("close", resolve));
  fixtures.onEnd(t, () => {
    child.kill();
    return fixtures.withLimit(ended, "the end of server.js", EVENT_LIMIT_MS);
  });
  let text = "";
  const eventsNow = () => text.split("\n").slice(0, -1).map((line) => JSON.parse(line));
  // Why: It resolves as soon as `count` Events with one of the names came out, so no test waits for a fixed time.
  const waitFor = (names, count = 1) => fixtures.withLimit(new Promise((resolve) => {
    const check = () => {
      const found = eventsNow().filter((event) => names.includes(event.event));
      if (found.length < count) return;
      child.stdout.off("data", check);
      resolve(found[0]);
    };
    child.stdout.on("data", check);
    check();
  }), `the Events ${names.join(", ")}`, EVENT_LIMIT_MS);
  child.stdout.prependListener("data", (chunk) => { text += chunk; });
  return {
    first: await waitFor(["ServerStarted", "ServerFailed"]), port, controlPort, waitFor, kill: () => child.kill("SIGKILL"),
    // Summary: exitCode shall resolve to the exit code of server.js, or reject after a limit.
    exitCode: () => fixtures.withLimit(ended, "the end of server.js", EVENT_LIMIT_MS),
    // Summary: stop shall end server.js with POST /v1/stop and resolve to its exit code.
    async stop() {
      await requestJson(controlPort, "POST", "/v1/stop");
      return fixtures.withLimit(ended, "the end of server.js", EVENT_LIMIT_MS);
    },
  };
}

// Summary: dataFolderOf shall make an empty Data Root that goes away after the test.
function dataFolderOf(t) {
  return fixtures.tempFolder(t, "process");
}

// Section: start and stop

// Spec: FR-005, NFR-007, ADR-57
test("given an empty Data Root, when server.js starts, then ServerStarted has the version and the ports, and no field of LAN mode", async (t) => {
  const server = await startServerProcess(t, dataFolderOf(t));
  assert.deepEqual(Object.keys(server.first).sort(), ["atMs", "controlPort", "event", "formatVersion", "level", "port", "version"]);
});

// Spec: SCN-328, FR-009, IMPS-14, IMPS-15, ADR-57
test("given the retired flag --mode lan or the 0.7.x flag --lan, when server.js starts, then it sends ServerFailed InvalidConfig and exits with 2", async (t) => {
  for (const flags of [["--mode", "lan"], ["--lan"]]) {
    const server = await startServerProcess(t, dataFolderOf(t), {}, flags);
    assert.deepEqual([server.first.event, server.first.reason, await server.exitCode()], ["ServerFailed", "InvalidConfig", 2], flags.join(" "));
  }
});

// Spec: FR-1020, FR-1021, IMPS-572
test("given a running Server, when a second server.js starts on the same Data Root, then it sends ServerFailed DataRootInUse, exits with 5, and keeps server.log", async (t) => {
  const folder = dataFolderOf(t);
  await startServerProcess(t, folder);
  const second = await startServerProcess(t, folder);
  assert.deepEqual([second.first.event, second.first.reason, await second.exitCode()], ["ServerFailed", "DataRootInUse", 5]);
  assert.match(fs.readFileSync(path.join(folder, "server.log"), "utf8"), /"ServerStarted"/);
});

// Spec: FR-1020, IMPS-574
test("given a running Server, when POST /v1/stop ends it, then it exits with 0 and removes server.lock", async (t) => {
  const folder = dataFolderOf(t);
  const server = await startServerProcess(t, folder);
  assert.equal(await server.stop(), 0);
  assert.equal(fs.existsSync(path.join(folder, "server.lock")), false);
});

// Summary: serverOnFullDisk shall start a Server whose disk takes no write, after a text on each of two Boards and two SaveFailed.
async function serverOnFullDisk(t) {
  const folder = dataFolderOf(t);
  const flag = path.join(folder, "full.flag");
  const preload = path.join(folder, "preload.js");
  fs.writeFileSync(preload, `
    const fs = require("fs");
    const isFull = () => fs.existsSync(process.env.GRWB_TEST_FLAG);
    for (const name of ["writeFileSync", "writeSync", "appendFileSync"]) {
      const realWrite = fs[name];
      fs[name] = (...args) => {
        if (args[0] !== 1 && args[0] !== 2 && isFull()) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        return realWrite(...args);
      };
    }`);
  const server = await startServerProcess(t, folder, { NODE_OPTIONS: `--require "${preload.replace(/\\/g, "/")}"`, GRWB_TEST_FLAG: flag });
  assert.equal(server.first.event, "ServerStarted");
  const ids = ["one", "two"];
  const tokens = {};
  for (const id of ids) {
    await requestJson(server.controlPort, "POST", "/v1/boards", { id, title: id });
    const opened = await requestJson(server.controlPort, "POST", `/v1/boards/${id}/open`, { session: "s" });
    [, tokens[id]] = opened.body.url.split("#t=");
  }
  fs.writeFileSync(flag, "");
  for (const id of ids) {
    const textElement = { id: `text-${id}`, type: "text", text: id, version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: 1 };
    const reply = await requestJson(server.port, "POST", `/b/${id}/api/elements`, { pageId: PAGE_ID, elements: [textElement], editingId: null }, { "x-board-token": tokens[id] });
    assert.deepEqual(reply.body, { formatVersion: 2, changedElementCount: 1 });
  }
  await server.waitFor(["SaveFailed"], 2);
  return { server, folder, flag, ids };
}

// Spec: FR-040
test("given a disk that takes no write, when a save of each Board fails, then the Server still answers", async (t) => {
  const { server } = await serverOnFullDisk(t);
  assert.equal((await requestJson(server.controlPort, "GET", "/v1/status")).body.loadedCount, 2);
});

// Spec: FR-040
test("given a disk that took no write, when there is room again and the Server stops, then it has saved every Board", async (t) => {
  const { server, folder, flag, ids } = await serverOnFullDisk(t);
  fs.rmSync(flag);
  assert.equal(await server.stop(), 0);
  for (const id of ids) assert.match(fs.readFileSync(path.join(folder, "boards", id, "board.json"), "utf8"), new RegExp(`text-${id}`));
});

// Section: data of 0.7.x

// Summary: startFormerServer shall answer as a Server of 0.7.x does, and return its control port and a function that stops it.
async function startFormerServer(t) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{\"formatVersion\":1,\"state\":\"Ready\"}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  fixtures.onEnd(t, () => (server.listening ? stop() : undefined));
  return { port: server.address().port, stop };
}

// Summary: writeFormerData shall write the data of a Board of 0.7.x with one text Item `id` into `folder`.
function writeFormerData(folder, id, controlPort) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "server.log"), `{"v":1,"event":"ServerReady","controlPort":${controlPort},"atMs":1}\n`);
  fs.writeFileSync(path.join(folder, "token.txt"), `token-of-${id}-0123456789\n`);
  fs.writeFileSync(path.join(folder, "board.json"), JSON.stringify({ formatVersion: 1, elements: [{ id, type: "text", text: id, version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: 1 }] }));
}

// Summary: migratedDataRoot shall return a Data Root whose data of 0.7.x a Server has migrated, with the folder board/ of 0.7.x in it.
async function migratedDataRoot(t) {
  const folder = dataFolderOf(t);
  const oldFolder = path.join(folder, "board");
  writeFormerData(oldFolder, "first", 1);
  const moved = await startServerProcess(t, folder);
  assert.equal(moved.first.event, "ServerStarted");
  assert.equal(await moved.stop(), 0);
  return { folder, oldFolder };
}

// Spec: SCN-462, IMPS-256, FR-1032, FR-1033, IMPS-618, IMPS-619
test("SCN-462: A start or a LAN setup while a program answers (server.js while a Server of 0.7.x runs)", async (t) => {
  const folder = dataFolderOf(t);
  const oldFolder = path.join(folder, "board");
  const former = await startFormerServer(t);
  writeFormerData(oldFolder, "first", former.port);
  const before = fs.readFileSync(path.join(oldFolder, "server.log"), "utf8");
  const refused = await startServerProcess(t, folder);
  assert.deepEqual([refused.first.event, refused.first.reason, await refused.exitCode()], ["ServerFailed", "MigrationFailed", 7]);
  assert.match(refused.first.problemText, new RegExp(`older Board Server is running on the control port ${former.port}`));
  assert.deepEqual(fs.readdirSync(oldFolder).sort(), ["board.json", "server.log", "token.txt"]);
  assert.equal(fs.readFileSync(path.join(oldFolder, "server.log"), "utf8"), before);
});

// Spec: FR-1036, IMPS-256, IMPS-586
test("given data of 0.7.x and no Server of 0.7.x, when server.js starts, then it migrates the data and starts", async (t) => {
  const { folder } = await migratedDataRoot(t);
  assert.ok(fs.existsSync(path.join(folder, "boards", "default", "board.json")));
});

// Spec: SCN-499, FR-1059, FR-1064, FR-1065, FR-1066, FR-1068
test("SCN-499: Later work which stays in place (a Server of 0.7.x runs)", async (t) => {
  const { folder, oldFolder } = await migratedDataRoot(t);
  const again = await startFormerServer(t);
  writeFormerData(oldFolder, "later", again.port);
  const beside = await startServerProcess(t, folder);
  assert.equal(beside.first.event, "ServerStarted", "the Boards of 0.8.0 are whole, so the Server starts");
  assert.match((await beside.waitFor(["BoardFileSetAside"])).problemText, /stays where it is/);
  await beside.stop();
  assert.ok(fs.existsSync(path.join(oldFolder, "board.json")));
});

// Summary: laterWorkDataRoot shall return a migrated Data Root with later work of 0.7.x in board/ that stayed in place once.
async function laterWorkDataRoot(t) {
  const { folder, oldFolder } = await migratedDataRoot(t);
  const again = await startFormerServer(t);
  writeFormerData(oldFolder, "later", again.port);
  const beside = await startServerProcess(t, folder);
  await beside.waitFor(["BoardFileSetAside"]);
  await beside.stop();
  await again.stop();
  return folder;
}

// Spec: SCN-499, FR-1066, FR-1073, IMPS-618, IMPS-619
test("given later work of 0.7.x and no Server of 0.7.x, when server.js starts, then the work becomes the Board from-0-7 and is told", async (t) => {
  const folder = await laterWorkDataRoot(t);
  const last = await startServerProcess(t, folder);
  assert.match((await last.waitFor(["BoardFileSetAside"])).problemText, /now the board from-0-7, and the folder board\.migrated-2/);
  await requestJson(last.controlPort, "POST", "/v1/boards/from-0-7/open", { session: "s" });
  const items = (await requestJson(last.controlPort, "GET", "/v1/boards/from-0-7/board")).body.items.map((item) => item.id);
  assert.deepEqual(items, ["later"]);
});

// Spec: FR-1073, IMPS-586
test("given later work that became the Board from-0-7, when the Board opens, then the reply tells the kept folder once and no other Board tells it", async (t) => {
  const folder = await laterWorkDataRoot(t);
  const last = await startServerProcess(t, folder);
  await last.waitFor(["BoardFileSetAside"]);
  const opened = await requestJson(last.controlPort, "POST", "/v1/boards/from-0-7/open", { session: "s" });
  assert.deepEqual([opened.body.keptFolder, opened.body.notices.length], ["board.migrated-2", 1]);
  assert.equal("notices" in (await requestJson(last.controlPort, "POST", "/v1/boards/default/open", { session: "s" })).body, false);
});

// Spec: FR-663, IMPS-620
test("given data of 0.7.x and a wrong flag, when server.js starts, then it ends with InvalidConfig and leaves the data and its log as they are", async (t) => {
  const folder = dataFolderOf(t);
  writeFormerData(folder, "first", 1);
  const before = fs.readdirSync(folder).sort().map((name) => fs.readFileSync(path.join(folder, name), "utf8"));
  const wrong = await startServerProcess(t, folder, {}, ["--tick-ms", "1"]);
  assert.deepEqual([wrong.first.reason, await wrong.exitCode()], ["InvalidConfig", 2]);
  assert.deepEqual(fs.readdirSync(folder).sort().map((name) => fs.readFileSync(path.join(folder, name), "utf8")), before);
});

// Section: files of the user and notices

// Summary: setAsideLogDataRoot shall return a Data Root where a first Server set a server.log of the user aside, and its notice text.
async function setAsideLogDataRoot(t) {
  const folder = dataFolderOf(t);
  fs.writeFileSync(path.join(folder, "server.log"), "notes of the user");
  const first = await startServerProcess(t, folder);
  const { problemText } = await first.waitFor(["BoardFileSetAside"]);
  await first.stop();
  return { folder, problemText };
}

// Spec: SCN-530, FR-889, FR-1090, FR-1091, IMPS-651
test("SCN-530: A server.log of the user", async (t) => {
  const { folder, problemText } = await setAsideLogDataRoot(t);
  const [kept, ...others] = fs.readdirSync(folder).filter((name) => name.startsWith("server.log.set-aside-"));
  assert.deepEqual(others, []);
  assert.ok(problemText.includes(kept), problemText);
  assert.equal(fs.readFileSync(path.join(folder, kept), "utf8"), "notes of the user");
});

// Spec: FR-1090, IMPS-651
test("given the server.log of an earlier Server, when the next Server starts, then it sets no file aside", async (t) => {
  const { folder } = await setAsideLogDataRoot(t);
  const second = await startServerProcess(t, folder);
  assert.equal(second.first.event, "ServerStarted");
  assert.equal(fs.readdirSync(folder).filter((name) => name.startsWith("server.log.set-aside-")).length, 1);
});

// Spec: FR-1100, IMPS-655
test("given a notice of a Server that ended before any open, when the next Servers open a Board, then only the first open tells it", async (t) => {
  const { folder, problemText } = await setAsideLogDataRoot(t);
  const second = await startServerProcess(t, folder);
  await requestJson(second.controlPort, "POST", "/v1/boards", { id: "a", title: "A" });
  const openNotices = async () => (await requestJson(second.controlPort, "POST", "/v1/boards/a/open", { session: "s" })).body.notices;
  assert.deepEqual(await openNotices(), [problemText]);
  assert.equal(await openNotices(), undefined);
  await second.stop();
  const third = await startServerProcess(t, folder);
  assert.equal("notices" in (await requestJson(third.controlPort, "POST", "/v1/boards/a/open", { session: "s" })).body, false);
});

// Spec: SCN-557, FR-1100, IMPS-655
test("SCN-557: A hard end before the user has heard of a file", async (t) => {
  const folder = dataFolderOf(t);
  const boardFolder = path.join(folder, "boards", "plan");
  fs.mkdirSync(boardFolder, { recursive: true });
  fs.writeFileSync(path.join(folder, "data-version.json"), "{\"formatVersion\":2}");
  fs.writeFileSync(path.join(boardFolder, "meta.json"), "{");
  fs.writeFileSync(path.join(boardFolder, "token.txt"), "token-0123456789-abcdef\n");
  const first = await startServerProcess(t, folder);
  const { problemText } = await first.waitFor(["BoardFileSetAside"]);
  first.kill();
  await first.exitCode();
  const second = await startServerProcess(t, folder);
  const { body } = await requestJson(second.controlPort, "POST", "/v1/boards/plan/open", { session: "s" });
  assert.deepEqual(body.notices, [problemText]);
});

// Summary: sentBeforeHardEndDataRoot shall return a Data Root whose Server was killed right after the reply of a Send of one text.
// Why: No save by time comes, because saveMs is 600000, so only the Send itself can have saved the Board.
async function sentBeforeHardEndDataRoot(t) {
  const folder = dataFolderOf(t);
  const first = await startServerProcess(t, folder, {}, ["--save-ms", "600000"]);
  await requestJson(first.controlPort, "POST", "/v1/boards", { id: "plan", title: "Plan" });
  const opened = await requestJson(first.controlPort, "POST", "/v1/boards/plan/open", { session: "s" });
  const headers = { "x-board-token": opened.body.url.split("#t=")[1] };
  const textElement = { id: "text-one", type: "text", text: "one", version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: 1 };
  await requestJson(first.port, "POST", "/b/plan/api/elements", { pageId: PAGE_ID, elements: [textElement], editingId: null }, headers);
  assert.equal((await requestJson(first.port, "POST", "/b/plan/api/send", { pageId: PAGE_ID }, headers)).body.sentCount, 1);
  first.kill();
  await first.exitCode();
  return folder;
}

// Spec: SCN-558, FR-011, FR-040, IMPS-662
test("SCN-558: A hard end right after a Send", async (t) => {
  const folder = await sentBeforeHardEndDataRoot(t);
  const second = await startServerProcess(t, folder);
  await requestJson(second.controlPort, "POST", "/v1/boards/plan/open", { session: "s2" });
  const { body } = await requestJson(second.controlPort, "GET", "/v1/boards/plan/status");
  assert.deepEqual([body.itemCount, body.unsentChangeCount], [1, 0]);
});

// Spec: FR-1102, IMPS-656
test("given a hard end right after a Send, when a new session opens the Board, then the reply tells the unread Send", async (t) => {
  const folder = await sentBeforeHardEndDataRoot(t);
  const second = await startServerProcess(t, folder);
  const again = await requestJson(second.controlPort, "POST", "/v1/boards/plan/open", { session: "s2" });
  assert.deepEqual([again.body.sendCount, again.body.unreadStartPoint], [1, { seenCount: 0, shownSeqs: [] }]);
});

// Spec: FR-1103, IMPS-660
test("given a note of a read of the Send, when the next Server starts, then the status has no unreadStartPoint", async (t) => {
  const folder = await sentBeforeHardEndDataRoot(t);
  const second = await startServerProcess(t, folder);
  await requestJson(second.controlPort, "POST", "/v1/boards/plan/open", { session: "s2" });
  await requestJson(second.controlPort, "POST", "/v1/boards/plan/sends/shown", { seqs: [1] });
  await second.stop();
  const third = await startServerProcess(t, folder);
  assert.equal("unreadStartPoint" in (await requestJson(third.controlPort, "GET", "/v1/boards/plan/status")).body, false);
});

// Spec: SCN-552, FR-1090, FR-1091, FR-1073, IMPS-651
test("SCN-552: The debug logs of the user", async (t) => {
  const folder = dataFolderOf(t);
  for (const name of ["debug.log", "debug.1.log"]) fs.writeFileSync(path.join(folder, name), `my ${name}`);
  const server = await startServerProcess(t, folder);
  await requestJson(server.controlPort, "POST", "/v1/boards", { id: "a", title: "A" });
  const { notices } = (await requestJson(server.controlPort, "POST", "/v1/boards/a/open", { session: "s" })).body;
  assert.deepEqual(notices.map((text) => /^a (\S+) that the whiteboard did not write/.exec(text)[1]), ["debug.log", "debug.1.log"]);
  const kept = fs.readdirSync(folder).filter((name) => name.includes(".set-aside-"));
  assert.deepEqual(kept.map((name) => fs.readFileSync(path.join(folder, name), "utf8")).sort(), ["my debug.1.log", "my debug.log"]);
});

// Why: Each row is [the call of fs that fails, the file]; each is one row of the Scenario Outline.
const HELD_DEBUG_LOGS = [["renameSync", "debug.log"], ["renameSync", "debug.1.log"], ["openSync", "debug.log"]];
// Spec: SCN-564, FR-287, FR-1090, FR-1091, FR-1073, FR-1111, FR-1112
for (const [fsCall, name] of HELD_DEBUG_LOGS) {
  test(`SCN-564: A debug log of the user which another program holds (${fsCall} of ${name})`, async (t) => {
    const folder = dataFolderOf(t);
    const preload = path.join(dataFolderOf(t), "preload.js");
    fs.writeFileSync(preload, `
      const fs = require("fs");
      const realCall = fs.${fsCall};
      fs.${fsCall} = (file, ...rest) => {
        if (String(file).endsWith("${name}")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        return realCall(file, ...rest);
      };`);
    fs.writeFileSync(path.join(folder, name), "my notes");
    const server = await startServerProcess(t, folder, { NODE_OPTIONS: `--require "${preload.replace(/\\/g, "/")}"` });
    assert.equal(server.first.event, "ServerStarted");
    await requestJson(server.controlPort, "POST", "/v1/debug-log", { tool: "read_status", errorCode: "ok", durationMs: 1 });
    await requestJson(server.controlPort, "POST", "/v1/boards", { id: "a", title: "A" });
    const openNotices = async () => (await requestJson(server.controlPort, "POST", "/v1/boards/a/open", { session: "s" })).body.notices;
    const notices = await openNotices();
    assert.equal(notices.length, 1, notices.join());
    assert.ok(notices[0].startsWith(`${name} in the data folder cannot be read or renamed (EBUSY); it stays as it is`), notices[0]);
    assert.ok(notices[0].length <= 200, `${notices[0].length}`);
    assert.equal(await openNotices(), undefined);
    await server.stop();
    assert.deepEqual(fs.readdirSync(folder).filter((each) => each.startsWith("debug.")), [name]);
    assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), "my notes");
  });
}

// Spec: SCN-621, GL-11, FR-1037, IMPS-720
test("SCN-621: given a boards/ which the Board Server cannot read, when the Board Server starts, then it sends ServerFailed Internal that names boards and exits with 6", async (t) => {
  const folder = dataFolderOf(t);
  fs.writeFileSync(path.join(folder, "data-version.json"), "{\"formatVersion\":2}");
  // Why: A file in the place of the folder cannot be read as a folder (ENOTDIR), on every system and for every user.
  fs.writeFileSync(path.join(folder, "boards"), "no folder");
  const server = await startServerProcess(t, folder);
  assert.deepEqual([server.first.event, server.first.reason, await server.exitCode()], ["ServerFailed", "Internal", 6]);
  assert.match(server.first.problemText, /\bboards\b/);
  assert.match(server.first.problemText, /ENOTDIR/);
  assert.equal(fs.readFileSync(path.join(folder, "boards"), "utf8"), "no folder");
});

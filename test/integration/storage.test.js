"use strict";

// Summary: Integration tests of the files of the Boards: saving, a crash, files which cannot be read, and two Servers on one Data Root.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const {
  BOARD_CLI, CLIENT, MCP, SERVER, TINY_PNG_URL, answerElement, element, freePorts, launchServer, noticesOf, onEnd, readJson, runProgram, serverOn, startMcp, startProgram, startServer, stopDetachedServer, tempFolder, textElement,
  until, withLimit,
} = require("./board-server-fixtures");
const { bytesUnder, writeOldData } = require("./migration-data");

const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_SAVE_FLAGS = Object.freeze(["--save-ms", "600000"]);
const HOLD_LIMIT_MS = 15000;
// Spec: IMPS-572 (5.10: exit code 5 is DataRootInUse, OMPV)
const DATA_ROOT_IN_USE_EXIT_CODE = 5;
const WAY_OUT = /close the program|delete the file/;
// Why: The path comes in by the environment, so no sign of it can change the command.
const HOLD_COMMAND = "$f=[IO.File]::Open($env:GRWB_HELD_FILE,'Open','Read',$env:GRWB_HELD_SHARE); 'held'; [void][Console]::In.ReadLine(); $f.Close()";

// Summary: boardFile shall return the path of a data file of a Board.
function boardFile(server, boardId, name) {
  return path.join(server.pathsOfDataRoot.boardFolder(boardId), name);
}

function namesOf(server, boardId) {
  return fs.readdirSync(server.pathsOfDataRoot.boardFolder(boardId)).sort();
}

function savedIds(filePath) {
  return readJson(filePath).elements.map((each) => each.id).sort();
}

// Summary: holdFile shall keep every other program from opening a file, and return a function which lets it go.
// Why: Windows has a lock for that; the other systems take the rights away, which does not count for the root user.
// Why: With `share` "Read", others on Windows can read the file but not rename it.
async function holdFile(t, filePath, share = "None") {
  if (process.platform !== "win32") {
    const { mode } = fs.statSync(filePath);
    fs.chmodSync(filePath, 0);
    return async () => fs.chmodSync(filePath, mode);
  }
  const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", HOLD_COMMAND], {
    env: { ...process.env, GRWB_HELD_FILE: filePath, GRWB_HELD_SHARE: share }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
  });
  const ended = new Promise((resolve) => holder.on("close", resolve));
  onEnd(t, () => holder.kill());
  let text = "";
  holder.stdout.on("data", (chunk) => { text += chunk; });
  await until(() => text.includes("held"), `the lock on ${path.basename(filePath)}`, HOLD_LIMIT_MS);
  return async () => {
    holder.stdin.end("\n");
    await withLimit(ended, "the end of the lock", HOLD_LIMIT_MS);
  };
}

// Summary: serverWithStoredBoard shall start a Server with the Unloaded Board "hiring" of `elements`, which an earlier run saved.
async function serverWithStoredBoard(t, elements) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  if (elements.length > 0) await page.elements(elements);
  assert.equal((await server.board("hiring")("/close", {})).status, 200);
  return server;
}

const fiveTexts = () => [1, 2, 3, 4, 5].map((number) => textElement(`note${number}`, `note ${number}`, { y: 60 * number }));

// Summary: restartedStoredBoard shall send "hello", let the Agent answer "hi", write the draft "draft1", stop the Server, and start it again.
async function restartedStoredBoard(t) {
  const first = await startServer(t, { flags: LONG_SAVE_FLAGS });
  const board = await first.createBoard("default");
  const page = await first.page("default");
  await page.elements([textElement("hello1", "hello")]);
  assert.equal((await page.send()).json.sentCount, 1);
  const answered = board("/answer", { text: "hi" });
  await page.answerJob("answer", (job) => [textElement("answer1", "hi", { x: job.x, y: job.y, customData: { grwbKind: "answer" } })]);
  assert.equal((await answered).status, 200);
  await page.elements([textElement("draft1", "draft", { y: 400 })]);
  const boardPath = boardFile(first, "default", "board.json");
  const savedBeforeStop = savedIds(boardPath);
  assert.equal(await first.stop(), 0);
  const second = await startServer(t, { dataRoot: first.dataRoot });
  const again = await second.openBoard("default");
  return { boardPath, savedBeforeStop, second, again };
}

// Spec: SC-050, FR-853, FR-006
test("SC-050: The Board comes back", async (t) => {
  const { boardPath, savedBeforeStop, second } = await restartedStoredBoard(t);
  assert.deepEqual(savedBeforeStop, ["answer1", "hello1"], "the Send and the Answer are saved at once, the draft only by the stop");
  assert.deepEqual(savedIds(boardPath), ["answer1", "draft1", "hello1"]);
  const opened = await (await second.page("default")).opened();
  assert.deepEqual(opened.elements.map((each) => each.text).sort(), ["draft", "hello", "hi"]);
});

// Spec: SC-183, FR-240, IMPS-663
test("SC-183: read_messages after a restart", async (t) => {
  const { again } = await restartedStoredBoard(t);
  const { json: sends } = await again("/sends?since=0");
  assert.deepEqual(sends.sends.map((record) => record.sentContent.messages.map((message) => message.text)), [["hello"]]);
});

// Spec: SCN-332, FR-076, IMPS-72
test("SCN-332: The unsent changes after a restart", async (t) => {
  const { again } = await restartedStoredBoard(t);
  await until(async () => (await again("/status")).json.unsentChangeCount === 1, "one unsent change");
});

// Spec: SCN-330, FR-040, IMPS-414, IMPS-82
test("SCN-330: A crash after the save interval", async (t) => {
  const first = await startServer(t);
  await first.createBoard("default");
  const page = await first.page("default");
  const image = { id: "image0001abcd", mimeType: "image/png", dataURL: TINY_PNG_URL, created: 5 };
  assert.equal((await page.post("/api/files", { files: [image] })).json.addedFileCount, 1);
  assert.deepEqual(readJson(boardFile(first, "default", path.join("files", `${image.id}.json`))), { formatVersion: 1, ...image });
  await page.elements([textElement("crash1", "crash note")]);
  await until(() => fs.existsSync(boardFile(first, "default", "board.json")), "the save of the Board");
  first.kill();
  await first.waitForExit();
  assert.ok(fs.existsSync(path.join(first.dataRoot, "server.lock")), "a crash leaves the lock");

  const second = await startServer(t, { dataRoot: first.dataRoot });
  await second.openBoard("default");
  const opened = await (await second.page("default")).opened();
  assert.deepEqual(opened.elements.map((each) => each.text), ["crash note"]);
  assert.deepEqual(opened.files, [image]);
  assert.equal(readJson(path.join(second.dataRoot, "server.lock")).pid, second.child.pid);
});

// Spec: SCN-566, FR-076, IMPS-663
test("SCN-566: A hard end right after an Answer", async (t) => {
  // Why: No save by time comes in this test, so only the Answer itself can have saved the Board.
  const first = await startServer(t, { flags: LONG_SAVE_FLAGS });
  const board = await first.createBoard("default");
  const page = await first.page("default");
  const [answered, { job }] = await Promise.all([board("/answer", { text: "answer of Claude" }), page.answerJob("answer", (each) => [answerElement("a1", each)])]);
  assert.equal(answered.status, 200, answered.text);
  first.kill();
  await first.waitForExit();

  const second = await startServer(t, { dataRoot: first.dataRoot });
  await second.openBoard("default");
  const again = await second.page("default");
  await again.elements([answerElement("a1", job), textElement("next1", "next question", { y: 400 })]);
  assert.equal((await again.send()).status, 200);
  const sent = await second.waitForEvent("MessagesSent");
  assert.deepEqual(sent.messages.map((message) => message.text), ["next question"]);
  assert.doesNotMatch(JSON.stringify(sent), /answer of Claude/);
});

// Spec: SCN-331, FR-041, FR-854, FR-855, IMPS-416, IMPS-417, IMPS-418
test("SCN-331: A board.json which the Board Server cannot read", async (t) => {
  for (const contentOf of [(bytes) => bytes.subarray(0, 100), () => Buffer.from("not json")]) {
    const server = await serverWithStoredBoard(t, fiveTexts());
    const boardPath = boardFile(server, "hiring", "board.json");
    const content = contentOf(fs.readFileSync(boardPath));
    fs.writeFileSync(boardPath, content);
    const board = await server.openBoard("hiring");
    const kept = namesOf(server, "hiring").filter((name) => /^board\.json\.broken-\d+$/.test(name));
    assert.equal(kept.length, 1);
    assert.deepEqual(fs.readFileSync(boardFile(server, "hiring", kept[0])), content);
    assert.deepEqual((await board("/board")).json.items, []);
    assert.match((await server.waitForEvent("BoardFileSetAside")).problemText, /board\.json/);
  }
});

// Spec: SCN-434, FR-991, IMPS-419
test("SCN-434: A deleted Element after 7 days", async (t) => {
  const server = await serverWithStoredBoard(t, []);
  const deletedAgo = (id, days) => element(id, { isDeleted: true, updated: Date.now() - days * DAY_MS });
  const boardPath = boardFile(server, "hiring", "board.json");
  fs.writeFileSync(boardPath, JSON.stringify({ formatVersion: 1, elements: [deletedAgo("old", 8), deletedAgo("new", 6)] }));
  await server.openBoard("hiring");
  await (await server.page("hiring")).elements([textElement("text1", "a text")]);
  await until(() => savedIds(boardPath).includes("text1"), "the next save");
  assert.deepEqual(savedIds(boardPath), ["new", "text1"]);
});

// Spec: SCN-466, FR-1037, FR-1038, IMPS-588
test("SCN-466: A data file which another program holds - a held board.json, baseline.json, or sends.json", async (t) => {
  const server = await serverWithStoredBoard(t, fiveTexts());
  for (const name of ["board.json", "baseline.json", "sends.json"]) {
    const filePath = boardFile(server, "hiring", name);
    if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, JSON.stringify({ formatVersion: 1, sendCount: 0, sends: [] }));
    const bytes = fs.readFileSync(filePath);
    const before = namesOf(server, "hiring");
    const release = await holdFile(t, filePath);
    const refused = await server.board("hiring")("/open", {});
    assert.deepEqual([refused.status, refused.json.errorCode], [500, "FileUnreadable"], name);
    await release();
    assert.deepEqual(fs.readFileSync(filePath), bytes, name);
    assert.deepEqual(namesOf(server, "hiring"), before, name);
  }
  assert.equal((await (await server.openBoard("hiring"))("/board")).json.items.length, 5);
});

// Spec: SCN-466, FR-1037, FR-1038, FR-045, IMPS-588
test("SCN-466: A data file which another program holds - a held Board Token file at the next start", async (t) => {
  const first = await serverWithStoredBoard(t, fiveTexts());
  const token = first.tokenOf("hiring");
  assert.equal(await first.stop(), 0);
  const release = await holdFile(t, first.pathsOf("hiring").token);
  const second = await startServer(t, { dataRoot: first.dataRoot });
  await second.openBoard("keeper");
  assert.equal((await second.board("hiring")("/open", {})).json.errorCode, "FileUnreadable");
  await release();
  await second.openBoard("hiring");
  assert.equal(second.tokenOf("hiring"), token);
  assert.equal((await (await second.page("hiring")).opened()).elements.length, 5);
});

// Spec: SCN-467, FR-516, IMPS-589
test("SCN-467: A Snapshot which another program holds", async (t) => {
  const server = await startServer(t);
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring");
  await (await server.page("hiring")).elements([element("box1"), element("box2")]);
  for (const id of ["box1", "box2"]) assert.equal((await board("/delete-items", { ids: [id] })).status, 200);
  assert.equal((await board("/close", {})).status, 200);
  const release = await holdFile(t, boardFile(server, "hiring", path.join("snapshots", "1.json")));
  await server.openBoard("hiring");
  assert.equal((await board("/status")).json.undoCount, 1);
  await server.waitForEvent("BoardFileSetAside");
  await release();
});

// Spec: SCN-468, FR-1039, FR-1040, FR-855, IMPS-590
test("SCN-468: A saved Element with a wrong shape", async (t) => {
  const server = await serverWithStoredBoard(t, fiveTexts().slice(0, 3));
  const boardPath = boardFile(server, "hiring", "board.json");
  const bad = element("bad1", { x: "ten" });
  fs.writeFileSync(boardPath, JSON.stringify({ formatVersion: 1, elements: [...readJson(boardPath).elements, bad] }));
  const board = await server.openBoard("hiring");
  assert.deepEqual((await board("/board")).json.items.map((item) => item.id).sort(), ["note1", "note2", "note3"]);
  const [kept, ...others] = namesOf(server, "hiring").filter((name) => /^board\.json\.set-aside-\d+$/.test(name));
  assert.deepEqual(others, []);
  assert.deepEqual(readJson(boardFile(server, "hiring", kept)).elements, [bad]);
  await server.waitForEvent("BoardFileSetAside");
});

// Spec: SCN-469, IMPS-72, IMPS-591
test("SCN-469: A baseline.json with a broken content", async (t) => {
  const server = await serverWithStoredBoard(t, []);
  const drawn = element("drawn1", { customData: { grwbKind: "claudeItem" } });
  fs.writeFileSync(boardFile(server, "hiring", "board.json"), JSON.stringify({ formatVersion: 1, elements: [textElement("note1", "note"), drawn] }));
  fs.writeFileSync(boardFile(server, "hiring", "baseline.json"), "not json");
  const board = await server.openBoard("hiring");
  assert.equal((await board("/status")).json.unsentChangeCount, 1);
});

// Spec: SCN-378, FR-771, FR-772, NFR-22, IMPS-345, IMPS-346
test("SCN-378: A Board with a file of a newer version", async (t) => {
  for (const [name, v] of [["board.json", 2], ["baseline.json", 3], ["sends.json", 2], ["snapshots/7.json", 3]]) {
    const server = await serverWithStoredBoard(t, []);
    const filePath = boardFile(server, "hiring", name);
    const text = JSON.stringify({ v, elements: [], items: [], sends: [], sendCount: 4 });
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
    const refused = await server.board("hiring")("/open", {});
    assert.equal(refused.json.errorCode, "UnsupportedDataVersion", name);
    assert.equal(fs.readFileSync(filePath, "utf8"), text, name);
    const { json } = await server.control("/v1/boards");
    assert.equal(json.boards.find((row) => row.id === "hiring").isLoaded, false, name);
  }
});

// Spec: SCN-475, IMPS-603, IMPS-604
test("SCN-475: The Send count of an Unloaded Board", async (t) => {
  const server = await serverWithStoredBoard(t, []);
  const sendsPath = boardFile(server, "hiring", "sends.json");
  const sends = [1, 2, 3].map((seq) => ({ seq, atMs: seq, sentContent: { event: "MessagesSent", messages: [], boardChanges: [] } }));
  const countNow = async () => (await server.board("hiring")("/url")).json.sendCount;
  fs.writeFileSync(sendsPath, JSON.stringify({ formatVersion: 1, sendCount: 3, sends }));
  assert.equal(await countNow(), 3);
  const release = await holdFile(t, sendsPath);
  assert.equal(await countNow(), null);
  await release();
  fs.writeFileSync(sendsPath, JSON.stringify({ formatVersion: 2, sendCount: 3, sends }));
  assert.equal(await countNow(), 0);
});

// Spec: SCN-458, FR-1020, FR-1021, IMPS-569, IMPS-570, IMPS-571, IMPS-572, IMPS-573
test("SCN-458: A second Board Server on one Data Root", async (t) => {
  const first = await startServer(t);
  await first.createBoard("default");
  const second = await launchServer(t, { dataRoot: first.dataRoot });
  assert.equal(await second.waitForExit(), DATA_ROOT_IN_USE_EXIT_CODE);
  const failed = JSON.parse(second.output.stdout.trim().split("\n").pop());
  assert.deepEqual([failed.event, failed.reason], ["ServerFailed", "DataRootInUse"]);

  const [port, controlPort] = await freePorts(2);
  const started = await runProgram(t, BOARD_CLI, ["start", "--data-root", first.dataRoot, "--port", String(port), "--control-port", String(controlPort)]);
  assert.deepEqual([started.code, started.json.errorCode], [1, "DataRootInUse"]);
  assert.equal((await first.control("/v1/status")).json.loadedCount, 1);
  assert.doesNotMatch(fs.readFileSync(first.logPath, "utf8"), /DataRootInUse/);
});

// Summary: startOnStaleLock shall write `lock` as server.lock of a new Data Root and run board.js start; it returns the result and the paths.
async function startOnStaleLock(t, lock) {
  const dataRoot = tempFolder(t, "stale");
  const [port, controlPort] = await freePorts(2);
  const server = serverOn(t, { dataRoot, port, controlPort });
  onEnd(t, () => stopDetachedServer(server));
  const lockPath = path.join(dataRoot, "server.lock");
  fs.writeFileSync(lockPath, JSON.stringify(lock));
  const flags = ["--data-root", dataRoot, "--port", String(port), "--control-port", String(controlPort)];
  const started = await runProgram(t, BOARD_CLI, ["start", ...flags]);
  return { started, server, lockPath, controlPort };
}

// Spec: SCN-459, IMPS-264, IMPS-574
test("SCN-459: A stale server.lock", async (t) => {
  const staleLocks = [
    { pid: 999999, startedMs: Date.now() },
    { pid: process.pid, startedMs: 1000 },
    // Why: The program started a moment ago, so it cannot be the Server which wrote the lock a minute ago.
    { pid: startProgram(t, MCP).child.pid, startedMs: Date.now() - 60000 },
  ];
  for (const lock of staleLocks) {
    const { started, server, lockPath } = await startOnStaleLock(t, lock);
    assert.equal(started.json.isOk, true, started.stdout);
    assert.notEqual(readJson(lockPath).pid, lock.pid);
    assert.equal(server.events()[0].event, "ServerStarted");
  }
});

// Spec: SCN-460, IMPS-575
test("SCN-460: The end of a Board Server frees the Data Root", async (t) => {
  const { started, lockPath, controlPort } = await startOnStaleLock(t, { pid: 999999, startedMs: Date.now() });
  assert.equal(started.json.isOk, true, started.stdout);
  const stopped = await runProgram(t, BOARD_CLI, ["stop", "--control-port", String(controlPort)]);
  assert.equal(stopped.json.isRunningBeforeStop, true);
  await until(() => !fs.existsSync(lockPath), "the end of server.lock");
});

// Spec: FR-1020, IMPS-264, IMPS-575, SCN-505, IMPS-614
test("SCN-505: Many starts on one stale lock", async (t) => {
  const dataRoot = tempFolder(t, "race");
  fs.writeFileSync(path.join(dataRoot, "server.lock"), JSON.stringify({ pid: 999999, startedMs: Date.now() }));
  const servers = await Promise.all([1, 2, 3, 4].map(() => launchServer(t, { dataRoot })));
  const eventOf = (server) => /"event":"(ServerStarted|ServerFailed)"/.exec(server.output.stdout);
  const found = await Promise.all(servers.map((server) => until(() => eventOf(server), "the end of the start", HOLD_LIMIT_MS)));
  assert.deepEqual(found.map((match) => match[1]).sort(), ["ServerFailed", "ServerFailed", "ServerFailed", "ServerStarted"]);
  const winner = servers[found.findIndex((match) => match[1] === "ServerStarted")];
  assert.equal(readJson(path.join(dataRoot, "server.lock")).pid, winner.child.pid);
  for (const server of servers) if (server !== winner) assert.equal(await server.waitForExit(), DATA_ROOT_IN_USE_EXIT_CODE);
});

// Spec: FR-1021, IMPS-570, IMPS-571
test("a stale server.lock which cannot be moved ends the start with an error", { skip: process.platform !== "win32" && "only Windows keeps an open file from a rename" }, async (t) => {
  const dataRoot = tempFolder(t, "held");
  const lockPath = path.join(dataRoot, "server.lock");
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedMs: Date.now() }));
  const release = await holdFile(t, lockPath, "Read");
  const server = await launchServer(t, { dataRoot });
  assert.notEqual(await server.waitForExit(), 0);
  assert.match(server.output.stdout, /"event":"ServerFailed"/);
  await release();
});

const DEBUG_REPORT = Object.freeze({ tool: "read_status", errorCode: "ok", durationMs: 1, toolItemCount: 0, board: "default" });

// Summary: stoppedServerWithBoard shall start a Server, create the Board "default", and stop the Server again.
async function stoppedServerWithBoard(t) {
  const first = await startServer(t);
  await first.createBoard("default");
  assert.equal(await first.stop(), 0);
  return first;
}

// Spec: SCN-375, FR-287, FR-889, IMPS-355
test("SCN-375: The log keeps the lines over a restart", async (t) => {
  const first = await stoppedServerWithBoard(t);
  const lines = [1, 2, 3].map((number) => JSON.stringify({ formatVersion: 2, atMs: number, event: "kept" })).join("\n");
  fs.writeFileSync(first.pathsOfDataRoot.debugLog, `${lines}\n`);
  const second = await startServer(t, { dataRoot: first.dataRoot });
  assert.equal((await second.control("/v1/debug-log", DEBUG_REPORT)).status, 200);
  const after = fs.readFileSync(second.pathsOfDataRoot.debugLog, "utf8");
  assert.ok(after.startsWith(`${lines}\n`));
  assert.deepEqual(after.trim().split("\n").slice(3).map((line) => JSON.parse(line).tool), ["read_status"]);
});

// Spec: SC-180, FR-288, IMPS-355
test("SC-180: The log stays small", async (t) => {
  const first = await stoppedServerWithBoard(t);
  const full = `{"formatVersion":2,"tool":"${"x".repeat(102372)}"}\n`;
  fs.writeFileSync(first.pathsOfDataRoot.debugLog, full);
  fs.writeFileSync(first.pathsOfDataRoot.debugLogOld, "{\"formatVersion\":2,\"tool\":\"older\"}\n");
  const third = await startServer(t, { dataRoot: first.dataRoot });
  await third.control("/v1/debug-log", DEBUG_REPORT);
  assert.equal(fs.readFileSync(third.pathsOfDataRoot.debugLogOld, "utf8") === full, true, "the full log is the old one now");
  assert.equal(fs.readFileSync(third.pathsOfDataRoot.debugLog, "utf8").trim().split("\n").length, 1);
});

// Spec: SCN-408, FR-889
test("SCN-408: A new start empties server.log", async (t) => {
  const first = await stoppedServerWithBoard(t);
  const second = await startServer(t, { dataRoot: first.dataRoot });
  // Why: The start is known from the standard output, which the Server writes before the line in server.log.
  await second.waitForEvent("ServerStarted");
  assert.equal(second.events()[0].event, "ServerStarted");
});

// Summary: preloadEnv shall return the environment which runs `source` before a Node program.
function preloadEnv(t, source, values = {}) {
  const script = path.join(tempFolder(t, "preload"), "preload.js");
  fs.writeFileSync(script, source);
  return { NODE_OPTIONS: `--require "${script.split(path.sep).join("/")}"`, ...values };
}

// Summary: startedWith shall start server.js on a Data Root with an environment of its own, and return the program and the calls to it.
async function startedWith(t, dataRoot, env, flags = []) {
  const [port, controlPort] = await freePorts(2);
  const program = startProgram(t, SERVER, ["--data-root", dataRoot, "--port", String(port), "--control-port", String(controlPort), ...flags], { env });
  const printed = () => program.output.stdout.split("\n").slice(0, -1).map((line) => JSON.parse(line));
  return { ...program, printed, server: serverOn(t, { dataRoot, port, controlPort }) };
}

// Summary: timedStart shall run board.js start and return the result and the time which it took.
async function timedStart(t, dataRoot, env) {
  const [port, controlPort] = await freePorts(2);
  onEnd(t, () => stopDetachedServer(serverOn(t, { dataRoot, port, controlPort })));
  const startedMs = performance.now();
  const result = await runProgram(t, BOARD_CLI, ["start", "--data-root", dataRoot, "--port", String(port), "--control-port", String(controlPort)], { env });
  return { result, tookMs: performance.now() - startedMs };
}

// Summary: assertWaitedRetryWindow shall check that board.js start ended no earlier than the 3 s of IMPS-615.
// Why: The program runs inside the measured time, so its own 3 s wait can only make the time longer; no upper bound, because
// a loaded PC only makes the time longer too (T-07). No Board Server runs here, so no Event of the product gives the time.
function assertWaitedRetryWindow(tookMs) {
  assert.ok(tookMs >= 2900, `${tookMs} ms`);
}

// Spec: SCN-504, FR-1020, IMPS-264
test("SCN-504: A step of the clock does not free a lock", async (t) => {
  const first = await startServer(t);
  const lockPath = path.join(first.dataRoot, "server.lock");
  const lock = readJson(lockPath);
  // Why: The second Server sees a computer which started after the time of the lock, as after a step of the clock.
  const second = await startedWith(t, first.dataRoot, preloadEnv(t, "require(\"os\").uptime = () => 0;"));
  assert.equal(await withLimit(second.exited, "the end of the second Server", HOLD_LIMIT_MS), DATA_ROOT_IN_USE_EXIT_CODE);
  const failed = second.printed().pop();
  assert.deepEqual([failed.event, failed.reason], ["ServerFailed", "DataRootInUse"]);
  assert.equal((await first.control("/v1/status")).status, 200);
  assert.deepEqual(readJson(lockPath), lock);
});

// Spec: SCN-506, FR-1021, IMPS-615
test("SCN-506: A lock or a folder which takes no change - the Data Root takes no write", async (t) => {
  const dataRoot = tempFolder(t, "readonly");
  const env = preloadEnv(t, `
    const fs = require("fs");
    for (const name of ["writeFileSync", "linkSync"]) {
      const real = fs[name];
      fs[name] = (...args) => {
        if (args.some((each) => String(each).startsWith(process.env.GRWB_CLOSED_ROOT))) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        return real(...args);
      };
    }`, { GRWB_CLOSED_ROOT: dataRoot });
  const { result, tookMs } = await timedStart(t, dataRoot, env);
  assert.equal(result.json.errorCode, "Internal", result.stdout);
  assert.match(result.json.problemText, /cannot be written \(EACCES\).*check its rights.*GRWB_DATA_ROOT/);
  assertWaitedRetryWindow(tookMs);
});

const ONLY_WINDOWS = Object.freeze({ skip: process.platform !== "win32" && "only Windows keeps an open file from its removal" });

// Summary: startOnHeldLock shall run board.js start beside data of 0.7.x while another program holds the stale lock `name`.
async function startOnHeldLock(t, name) {
  const dataRoot = tempFolder(t, "heldlock");
  writeOldData(path.join(dataRoot, "board"));
  const lockPath = path.join(dataRoot, name);
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedMs: Date.now() }));
  const release = await holdFile(t, lockPath, "Read");
  const { result, tookMs } = await timedStart(t, dataRoot);
  await release();
  return { json: result.json, tookMs };
}

// Spec: SCN-506, FR-665, FR-1021, IMPS-615
test("SCN-506: A lock or a folder which takes no change - another program holds a stale lock", ONLY_WINDOWS, async (t) => {
  for (const [name, errorCode] of [["server.lock", "DataRootInUse"], ["migration.lock", "MigrationFailed"]]) {
    const { json, tookMs } = await startOnHeldLock(t, name);
    assert.equal(json.errorCode, errorCode, JSON.stringify(json));
    assert.ok(json.problemText.includes(name), json.problemText);
    assert.match(json.problemText, /\((EPERM|EBUSY|EACCES)\)/);
    if (name === "server.lock") assert.match(json.problemText, WAY_OUT);
    assertWaitedRetryWindow(tookMs);
  }
});

// Spec: SCN-506, IMPS-615
test("SCN-506: A lock or a folder which takes no change - a stale migration.lock which nobody can remove names the way out", ONLY_WINDOWS, async (t) => {
  const { json } = await startOnHeldLock(t, "migration.lock");
  assert.match(json.problemText, WAY_OUT);
});

// Spec: SCN-509, FR-1071, FR-1072, IMPS-631, IMPS-632
test("SCN-509: The user hears of a file which the load kept under another name", async (t) => {
  const server = await serverWithStoredBoard(t, fiveTexts());
  fs.writeFileSync(boardFile(server, "hiring", "board.json"), "not json");
  const mcp = await startMcp(t, server);
  const replies = [];
  for (let count = 0; count < 2; count += 1) replies.push((await mcp.tool("open_board", { board: "hiring" })).text);
  assert.ok(replies[0].split("\n").at(-1).startsWith("notice: tell the user: \"board.json could not be read"), replies[0]);
  assert.deepEqual(replies.map((text) => noticesOf(text).length), [1, 0]);

  const [, args] = /^watch: node "[^"]*" (.*)$/m.exec(replies[0]);
  const watch = startProgram(t, CLIENT, args.split(" "));
  const names = () => watch.output.stdout.split("\n").slice(0, -1).map((line) => JSON.parse(line).event);
  await until(() => names().includes("BoardFileSetAside"), "the Event on the watch stream");
  const page = await server.page("hiring");
  await page.elements([textElement("new1", "new")]);
  await page.send();
  // Why: The Send comes last, so a second BoardFileSetAside would stand before it.
  await until(() => names().includes("MessagesSent"), "the Send");
  assert.deepEqual(names().slice(0, 2), ["WatchStarted", "BoardFileSetAside"]);
  assert.equal(names().filter((name) => name === "BoardFileSetAside").length, 1);
});

// Summary: repliesWithNotices shall return three replies of open_board while the Server has five texts for the user, the second one long.
async function repliesWithNotices(t, texts) {
  const first = await startServer(t);
  await first.createBoard("plan");
  assert.equal(await first.stop(), 0);
  fs.writeFileSync(first.pathsOfDataRoot.dataVersion, JSON.stringify({ formatVersion: 2, untoldNotices: texts }));
  const mcp = await startMcp(t, await startServer(t, { dataRoot: first.dataRoot }));
  const replies = [];
  for (let count = 0; count < 3; count += 1) replies.push((await mcp.tool("open_board", { board: "plan" })).text);
  return replies;
}

// Spec: SCN-510, FR-1073, IMPS-631, IMPS-632, IMPS-633
test("SCN-510: More than three notices - three notices in one reply, the rest in the next", async (t) => {
  const texts = ["first", "x".repeat(400), "third", "fourth", "fifth"];
  const replies = await repliesWithNotices(t, texts);
  const told = replies.map(noticesOf);
  assert.deepEqual(told.map((list) => list.length), [3, 2, 0]);
  for (const [index, text] of told.flat().entries()) assert.equal(text.slice(0, 5), texts[index].slice(0, 5));
  for (const reply of replies) {
    const rest = reply.split("\n").filter((line) => !line.startsWith("notice: ")).join("\n");
    assert.ok(rest.length <= 450, `${rest.length} characters`);
  }
});

// Spec: SCN-510, IMPS-632
test("SCN-510: More than three notices - a long notice is cut at 200 characters", async (t) => {
  const [first] = await repliesWithNotices(t, ["x".repeat(400)]);
  const [text] = noticesOf(first);
  assert.equal(text, `${"x".repeat(200)}...(+200)`);
});

// Spec: SCN-511, FR-855, FR-1071, IMPS-634
test("SCN-511: An image file with a broken content", async (t) => {
  const images = ["image0001abcd", "image0002abcd"].map((id) => ({ id, mimeType: "image/png", dataURL: TINY_PNG_URL, created: 5 }));
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  await page.post("/api/files", { files: images });
  await page.elements(images.map((image, index) => element(`picture${index}`, { type: "image", fileId: image.id, x: 200 * index })));
  assert.equal((await server.board("hiring")("/close", {})).status, 200);
  const { files } = server.pathsOf("hiring");
  const brokenName = `${images[0].id}.json`;
  fs.writeFileSync(path.join(files, brokenName), "not json");

  const mcp = await startMcp(t, server);
  const { text } = await mcp.tool("open_board", { board: "hiring" });
  assert.deepEqual(noticesOf(text).map((notice) => notice.includes(brokenName)), [true], text);
  assert.deepEqual((await (await server.page("hiring")).opened()).files, [images[1]]);
  const kept = fs.readdirSync(files).filter((name) => name !== `${images[1].id}.json`);
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^image0001abcd\.json\.broken-\d+$/);
  assert.equal(fs.readFileSync(path.join(files, kept[0]), "utf8"), "not json");
  await server.waitForEvent("BoardFileSetAside", (event) => event.problemText.includes(brokenName));
});

// Spec: SCN-513, FR-853, FR-1076, IMPS-639
test("SCN-513: A stop which loses changes", async (t) => {
  const dataRoot = tempFolder(t, "full");
  const notes = tempFolder(t, "notes");
  const flag = path.join(notes, "full.flag");
  const tries = path.join(notes, "tries.txt");
  fs.writeFileSync(tries, "");
  const env = preloadEnv(t, `
    const fs = require("fs");
    const path = require("path");
    const write = fs.writeFileSync;
    fs.writeFileSync = (to, ...rest) => {
      if (!String(to).startsWith(process.env.GRWB_FULL_ROOT) || !fs.existsSync(process.env.GRWB_FULL_FLAG)) return write(to, ...rest);
      if (path.basename(String(to)) === "board.json.tmp") fs.appendFileSync(process.env.GRWB_TRIES, "try ");
      throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    };`, { GRWB_FULL_ROOT: dataRoot, GRWB_FULL_FLAG: flag, GRWB_TRIES: tries });
  const started = await startedWith(t, dataRoot, env, LONG_SAVE_FLAGS);
  await until(() => started.printed().some((event) => event.event === "ServerStarted"), "ServerStarted");
  await started.server.createBoard("hiring");
  const page = await started.server.page("hiring");
  fs.writeFileSync(flag, "");
  // Why: An image goes to the disk at once, so the first SaveFailed needs no save interval.
  await page.post("/api/files", { files: [{ id: "image0001abcd", mimeType: "image/png", dataURL: TINY_PNG_URL, created: 5 }] });
  await page.elements([textElement("late1", "late note")]);
  const failures = () => started.printed().filter((event) => event.event === "SaveFailed").length;
  await until(() => failures() === 1, "the first SaveFailed");
  assert.equal(fs.readFileSync(tries, "utf8"), "");

  const stopped = await runProgram(t, BOARD_CLI, ["stop", "--control-port", String(started.server.controlPort)]);
  assert.equal(stopped.json.isOk, true, stopped.stdout + stopped.stderr);
  await withLimit(started.exited, "the end of the Server", HOLD_LIMIT_MS);
  assert.equal(fs.readFileSync(tries, "utf8"), "try try try ");
  assert.equal(failures(), 2);
  const names = started.printed().map((event) => event.event);
  assert.ok(names.lastIndexOf("SaveFailed") < names.indexOf("ServerStopped"), names.join());
});

// Summary: copiedBoard shall make the Data Root of a Board "hiring" and a copy of its folder as "copy", with no Server on it.
async function copiedBoard(t) {
  const server = await serverWithStoredBoard(t, fiveTexts());
  const token = server.tokenOf("hiring");
  assert.equal(await server.stop(), 0);
  fs.cpSync(server.pathsOfDataRoot.boardFolder("hiring"), server.pathsOfDataRoot.boardFolder("copy"), { recursive: true });
  return { dataRoot: server.dataRoot, pathsOfDataRoot: server.pathsOfDataRoot, token };
}

// Spec: SCN-514, FR-1069, FR-1070, IMPS-636
test("SCN-514: A copied Board Folder", async (t) => {
  const { dataRoot, token } = await copiedBoard(t);
  const server = await startServer(t, { dataRoot });
  assert.equal(server.tokenOf("hiring") === token, true);
  assert.equal(server.tokenOf("copy") === token, false);
  const told = await server.waitForEvent("BoardFileSetAside");
  assert.ok(/\bhiring\b/.test(told.problemText) && /\bcopy\b/.test(told.problemText), told.problemText);
});

// Spec: SCN-515, FR-1069, IMPS-637
test("SCN-515: A copied Board Folder whose token.txt takes no write", async (t) => {
  const { dataRoot, pathsOfDataRoot, token } = await copiedBoard(t);
  // Why: A folder with the name of the temporary file keeps every new token.txt out, on each system.
  fs.mkdirSync(path.join(pathsOfDataRoot.boardFolder("copy"), "token.txt.tmp", "inner"), { recursive: true });
  const server = await startServer(t, { dataRoot });
  const mcp = await startMcp(t, server);
  assert.match((await mcp.tool("open_board", { board: "copy" })).text, /^FileUnreadable /);
  await server.openBoard("hiring");
  assert.equal((await (await server.page("hiring", { token })).opened()).boardId, "hiring");
  const refusal = await server.pageWithoutWait("copy", { token }).refused();
  assert.deepEqual([refusal.status, refusal.json.errorCode], [403, "InvalidToken"]);
});

// Spec: SCN-531, FR-1085, IMPS-652
test("SCN-531: A folder of the user in .deleting/", async (t) => {
  const dataRoot = tempFolder(t, "deleting");
  const deleting = path.join(dataRoot, ".deleting");
  for (const name of ["plan-1790000000000", "my photos"]) {
    fs.mkdirSync(path.join(deleting, name), { recursive: true });
    fs.writeFileSync(path.join(deleting, name, "board.json"), name);
  }
  const before = bytesUnder(path.join(deleting, "my photos"));
  await startServer(t, { dataRoot });
  assert.deepEqual(fs.readdirSync(deleting), ["my photos"]);
  assert.deepEqual(bytesUnder(path.join(deleting, "my photos")), before);
});

// Spec: SCN-556, FR-712, FR-1085, IMPS-652, IMPS-668
test("SCN-556: What the start removes in .deleting/", async (t) => {
  const cases = [["plan-1700000000000", "token.txt", false], ["plan-1700000000000", null, false], ["plan-1700000000000", "own.txt", true], ["photo-2025", "board.json", true]];
  for (const [name, file, isKept] of cases) {
    const dataRoot = tempFolder(t, "deleting");
    const folder = path.join(dataRoot, ".deleting", name);
    fs.mkdirSync(folder, { recursive: true });
    if (file !== null) fs.writeFileSync(path.join(folder, file), "some bytes");
    const server = await startServer(t, { dataRoot });
    assert.equal(fs.existsSync(folder), isKept, `${name} with ${file}`);
    if (isKept) assert.deepEqual([...bytesUnder(folder)], [[file, Buffer.from("some bytes").toString("base64")]]);
    assert.equal(await server.stop(), 0);
  }
});

// Spec: SCN-534, FR-1092, FR-1093, FR-1094, FR-1095
test("SCN-534: A folder which is no Board Folder", async (t) => {
  const boardText = JSON.stringify({ formatVersion: 1, elements: [textElement("note1", "a note")] });
  const cases = [["boards/My Plans", "board.json", "My Plans"], ["archive/My Plans", "board.json", "My Plans"], ["boards/notes", "todo.txt", "notes"], ["boards/notes", null, null]];
  for (const [place, file, told] of cases) {
    const first = await startServer(t);
    await first.createBoard("plan");
    assert.equal(await first.stop(), 0);
    const folder = path.join(first.dataRoot, place);
    fs.mkdirSync(folder, { recursive: true });
    if (file !== null) fs.writeFileSync(path.join(folder, file), boardText);
    const server = await startServer(t, { dataRoot: first.dataRoot });
    const { json } = await server.control("/v1/boards?includesArchived=1");
    assert.deepEqual(json.boards.map((row) => row.id), ["plan"], place);
    assert.deepEqual(fs.readdirSync(folder), file === null ? [] : [file]);
    if (file !== null) assert.equal(fs.readFileSync(path.join(folder, file), "utf8"), boardText);
    const texts = server.allEvents("BoardFileSetAside").map((event) => event.problemText);
    assert.deepEqual(texts.map((text) => text.includes(told)), told === null ? [] : [true], texts.join());
  }
});

// Spec: SCN-535, FR-1096, IMPS-653, IMPS-654
test("SCN-535: A new Board with the ID of such a folder", async (t) => {
  const server = await startServer(t);
  const folder = server.pathsOfDataRoot.boardFolder("notes");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "todo.txt"), "my list");
  const mcp = await startMcp(t, server);
  assert.match((await mcp.tool("create_board", { id: "notes", title: "Notes" })).text, /^BoardExists /);
  assert.deepEqual(fs.readdirSync(folder), ["todo.txt"]);
  assert.equal(fs.readFileSync(path.join(folder, "todo.txt"), "utf8"), "my list");
  fs.rmSync(path.join(folder, "todo.txt"));
  assert.match((await mcp.tool("create_board", { id: "notes", title: "Notes" })).text, /^ok /);
  for (const name of ["meta.json", "token.txt"]) assert.ok(fs.existsSync(path.join(folder, name)), name);
});

// Spec: SCN-536, FR-1100, IMPS-655
test("SCN-536: A stop before the user has heard of a file", async (t) => {
  const first = await serverWithStoredBoard(t, fiveTexts());
  await first.createBoard("plan");
  const { files } = first.pathsOf("hiring");
  fs.mkdirSync(files, { recursive: true });
  for (let number = 1; number <= 5; number += 1) fs.writeFileSync(path.join(files, `image000${number}.json`), "not json");
  const mcp = await startMcp(t, first);
  assert.equal(noticesOf((await mcp.tool("open_board", { board: "hiring" })).text).length, 3);
  assert.equal(await first.stop(), 0);

  const second = await startServer(t, { dataRoot: first.dataRoot });
  const next = await startMcp(t, second);
  const texts = [];
  for (let count = 0; count < 2; count += 1) texts.push(noticesOf((await next.tool("open_board", { board: "plan" })).text));
  assert.deepEqual(texts.map((list) => list.length), [2, 0]);
  for (const text of texts[0]) assert.ok(text.startsWith("board hiring: "), text);
  assert.equal("untoldNotices" in readJson(second.pathsOfDataRoot.dataVersion), false);
});

// Spec: SCN-565, FR-1090, IMPS-672, IMPS-674
test("SCN-565: A server.log of the user which another program holds", ONLY_WINDOWS, async (t) => {
  // Why: With "None" nobody can read the file, so the check of the migration cannot tell whose it is. With "Read" only the rename fails.
  for (const [share, reason, code] of [["None", "MigrationFailed", 7], ["Read", "Internal", 6]]) {
    const dataRoot = tempFolder(t, "ownlog");
    const logPath = path.join(dataRoot, "server.log");
    fs.writeFileSync(logPath, "log of my own server");
    const release = await holdFile(t, logPath, share);
    const server = await launchServer(t, { dataRoot });
    assert.equal(await server.waitForExit(), code, share);
    const failed = JSON.parse(server.output.stdout.trim().split("\n").pop());
    assert.deepEqual([failed.event, failed.reason], ["ServerFailed", reason], share);
    assert.match(failed.problemText, /server\.log/, share);
    await release();
    assert.equal(fs.readFileSync(logPath, "utf8"), "log of my own server", share);
    assert.deepEqual(fs.readdirSync(dataRoot).filter((name) => name.startsWith("server.log")), ["server.log"], share);
  }
});

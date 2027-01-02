"use strict";

// Summary: Tests of client.js as a child process: `wait` on a log file, and `watch` and `sent` against the real Board Server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");

// Why: "konnichiwa" in Japanese, built from code points so this file stays ASCII.
const JAPANESE_TEXT = String.fromCharCode(0x3053, 0x3093, 0x306b, 0x3061, 0x306f);

// @purity pure
function eventLine(event, extra = {}) {
  return `${JSON.stringify({ formatVersion: 2, event, ...extra })}\n`;
}

// Summary: startWatch shall start `client.js watch` on one Board and return it with the lines that it printed.
// @purity non-pure
async function startWatch(t, server, boardId, name = "me") {
  const program = fixtures.startProgram(t, fixtures.CLIENT, [
    "watch", "--board", boardId, "--watcher-name", name, "--session", `key-${name}`, "--control-port", String(server.controlPort),
  ]);
  const lines = () => program.output.stdout.split("\n").slice(0, -1).map((line) => JSON.parse(line));
  const waitFor = (event) => fixtures.until(() => lines().find((line) => line.event === event), `${event} from client.js watch`);
  await waitFor("WatchStarted");
  return { ...program, lines, waitFor };
}

// Spec: FR-061, FR-890
test("given server.log holds only an old ServerStarted, when wait runs, then the old line does not end the wait and wait ends with StartTimeout", async (t) => {
  const log = path.join(fixtures.tempFolder(t), "server.log");
  fs.writeFileSync(log, eventLine("ServerStarted", { atMs: Date.now() - 60000, port: 2 }));
  // Why: wait reads the log before its own timeout ends, so its StartTimeout shows that it read the old line and went on waiting.
  const { code, json } = await fixtures.runProgram(t, fixtures.CLIENT, ["wait", "--log", log, "--timeout-ms", "500"]);
  assert.deepEqual([code, json.event], [1, "StartTimeout"], "the old line does not end the wait");
});

// Spec: FR-061, FR-890
test("given server.log holds an old ServerStarted, when a new ServerStarted comes, then wait prints the new one", async (t) => {
  const log = path.join(fixtures.tempFolder(t), "server.log");
  fs.writeFileSync(log, eventLine("ServerStarted", { atMs: Date.now() - 60000, port: 2 }));
  const run = fixtures.startProgram(t, fixtures.CLIENT, ["wait", "--log", log, "--timeout-ms", "10000"]);
  fs.writeFileSync(log, eventLine("ServerStarted", { atMs: Date.now(), port: 1 }));
  assert.equal(await fixtures.withLimit(run.exited, "the end of wait", 10000), 0);
  assert.equal(JSON.parse(run.output.stdout).port, 1);
});

// Spec: FR-891
test("given no Server starts, when wait runs, then it prints StartTimeout and exits with 1", async (t) => {
  const log = path.join(fixtures.tempFolder(t), "server.log");
  const { code, json } = await fixtures.runProgram(t, fixtures.CLIENT, ["wait", "--log", log, "--timeout-ms", "500"]);
  assert.deepEqual([code, json.formatVersion, json.event], [1, 2, "StartTimeout"]);
});

// Summary: watchedSend shall start a Server with the Board "default", a Page, and client.js watch, and send a Japanese text and 60 rectangles.
// @purity non-pure
async function watchedSend(t) {
  const server = await fixtures.startServer(t);
  await server.createBoard("default");
  const page = await server.page("default");
  const watch = await startWatch(t, server, "default");
  const many = Array.from({ length: 60 }, (_, i) => fixtures.element(`r${i}`, { x: i * 200 }));
  await page.elements([fixtures.textElement("m1", JAPANESE_TEXT, { y: 900 }), ...many]);
  assert.equal((await page.send()).json.sentCount, 61);
  return { server, page, watch };
}

// Spec: SC-124, FR-078, FR-145, IMPS-713
test("SC-124: The watch names the tool", async (t) => {
  const { watch } = await watchedSend(t);
  assert.equal(watch.lines()[0].watcherName, "me");
  const short = await watch.waitFor("MessagesSent");
  const { atMs } = short;
  assert.deepEqual(short, {
    formatVersion: 2, event: "MessagesSent", board: "default", atMs, level: "info", messageCount: 1, changeCount: 60, nextCall: `read_messages sentAtMs=${atMs} board=default`,
  });
});

// Spec: FR-892
test("given two Sends, when client.js sent runs with the atMs of the first and without a time, then it prints the whole first Send and the last Send", async (t) => {
  const { server, page, watch } = await watchedSend(t);
  const { atMs } = await watch.waitFor("MessagesSent");
  await page.elements([fixtures.textElement("m2", "second", { y: 1200 })]);
  await page.send();
  const sent = (...args) => fixtures.runProgram(t, fixtures.CLIENT, ["sent", ...args, "--control-port", String(server.controlPort)]);
  const first = await sent("--sent-at-ms", String(atMs));
  assert.equal(first.code, 0);
  assert.equal(first.json.boardChanges.length, 60);
  assert.equal(first.json.messages[0].text, JAPANESE_TEXT);
  assert.deepEqual((await sent()).json.messages.map((message) => message.text), ["second"], "without a time, the last Send");
});

// Spec: FR-892, IMPS-461
test("given a Board with no Send, when client.js sent runs, then it prints UnknownSend and exits with 1", async (t) => {
  const server = await fixtures.startServer(t);
  await server.createBoard("default");
  const port = ["--control-port", String(server.controlPort)];
  for (const args of [["sent"], ["sent", "--sent-at-ms", "5"]]) {
    const { code, json } = await fixtures.runProgram(t, fixtures.CLIENT, [...args, ...port]);
    assert.deepEqual([code, json.errorCode], [1, "UnknownSend"], args.join(" "));
  }
});

// Spec: FR-219, FR-715, FR-940
test("given two Boards, when the watched Board closes, then watch has printed only the Monitor Events of its Board and ends with code 0", async (t) => {
  const server = await fixtures.startServer(t);
  const board = await server.createBoard("notes");
  await server.createBoard("other");
  const watch = await startWatch(t, server, "notes");
  assert.equal((await board("/answer", { text: "" })).status, 400);
  const page = await server.page("notes");
  const other = await server.page("other");
  await other.elements([fixtures.textElement("x1", "for the other board")]);
  await other.send();
  await page.elements([fixtures.textElement("m1", "for this board")]);
  await page.send();
  await watch.waitFor("MessagesSent");
  await board("/close", {});
  assert.equal(await fixtures.withLimit(watch.exited, "the end of watch", 8000), 0);
  assert.deepEqual(watch.lines().map((line) => [line.event, line.board]), [
    ["WatchStarted", "notes"], ["PageJoined", "notes"], ["MessagesSent", "notes"], ["BoardUnloaded", "notes"],
  ]);
  assert.equal(server.output.code, null, "the other Board keeps the Server running");
});

// Spec: FR-715
test("given no such Board, when watch runs, then it prints UnknownBoard and exits with 1", async (t) => {
  const server = await fixtures.startServer(t);
  const { code, json } = await fixtures.runProgram(t, fixtures.CLIENT, ["watch", "--board", "nobody", "--control-port", String(server.controlPort)]);
  assert.deepEqual([code, json.errorCode], [1, "UnknownBoard"]);
});

// Spec: FR-715, IMPS-306
test("given a running watch, when the Server crashes and starts again, then the same watch connects again and prints the Send that came in between", async (t) => {
  const dataRoot = fixtures.tempFolder(t, "data");
  const first = await fixtures.startServer(t, { dataRoot });
  await first.createBoard("notes");
  const watch = await startWatch(t, first, "notes");
  // Why: A crash writes no last line, so the watch tries again for 10 s.
  first.kill();
  await first.waitForExit();
  const second = await fixtures.startServer(t, { dataRoot, port: first.port, controlPort: first.controlPort });
  await second.openBoard("notes");
  const page = await second.page("notes");
  await page.elements([fixtures.textElement("m1", "in the gap")]);
  await page.send();
  const line = await watch.waitFor("MessagesSent");
  assert.equal(line.messageCount, 1);
  assert.equal(watch.lines().filter((each) => each.event === "WatchStarted").length, 1, "the same watch goes on");
});

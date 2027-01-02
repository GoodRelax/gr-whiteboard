"use strict";

// Summary: Tests of board.js, setup.js, and client.js as a user runs them, against the Board Server that board.js starts in the background.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");

// Summary: cliOn shall return the calls of board.js on an own Data Root and own ports, and stop its Server after the test.
// @purity non-pure
async function cliOn(t) {
  const dataRoot = fixtures.tempFolder(t, "cli");
  const [port, controlPort, caPort] = await fixtures.freePorts(3);
  const server = fixtures.serverOn(t, { dataRoot, port, controlPort });
  fixtures.onEnd(t, () => fixtures.stopDetachedServer(server));
  const control = ["--control-port", String(controlPort)];
  return {
    server,
    start: (...args) => fixtures.runProgram(t, fixtures.BOARD_CLI, ["start", "--data-root", dataRoot, "--port", String(port), "--ca-port", String(caPort), ...control, ...args]),
    run: (...args) => fixtures.runProgram(t, fixtures.BOARD_CLI, [...args, ...control]),
  };
}

// @purity semi-pure-mutable
function pidOf(server) {
  return fixtures.readJson(path.join(server.dataRoot, "server.lock")).pid;
}

// Spec: SCN-259, FR-001, FR-374, FR-375
test("SCN-259: Start with no Board Server", async (t) => {
  const { server, start } = await cliOn(t);
  const first = await start("--shows-link");
  assert.deepEqual([first.code, first.json.isOk, first.json.isAlreadyRunning, first.json.board], [0, true, false, "default"]);
  assert.equal(server.allEvents("ServerStarted").length, 1);
  assert.equal((await fixtures.request(server.port, "GET", new URL(first.json.url).pathname)).status, 200);
});

// Spec: SC-002, FR-002
test("SC-002: Start twice", async (t) => {
  const { server, start } = await cliOn(t);
  const first = await start("--shows-link");
  const pid = pidOf(server);
  const second = await start("--shows-link");
  assert.deepEqual([second.code, second.json.isAlreadyRunning], [0, true]);
  assert.equal(second.json.url === first.json.url, true, "the link is another one");
  assert.equal(pidOf(server), pid);
});

// Spec: FR-006
test("given a Server that board.js started, when board.js stop runs twice, then the first stops the Server and the second finds none", async (t) => {
  const { server, start, run } = await cliOn(t);
  await start();
  const stopped = await run("stop");
  assert.deepEqual([stopped.code, stopped.json.isRunningBeforeStop], [0, true]);
  assert.equal(server.events().at(-1).event, "ServerStopped");
  assert.equal((await run("stop")).json.isRunningBeforeStop, false);
});

// Spec: SC-174, FR-266, FR-267
test("SC-174: The link stays hidden", async (t) => {
  const { server, start, run } = await cliOn(t);
  const started = await start();
  const token = server.tokenOf("default");
  const shown = [started, await run("status")];
  for (const { stdout } of shown) {
    assert.equal(stdout.includes(token), false, "the output holds the Token");
    assert.ok(stdout.includes("#t=***"));
  }
  const whole = await run("status", "--shows-link");
  assert.equal(whole.stdout.includes(`#t=${token}`), true, "the output holds no whole link");
});

// Spec: SCN-330, FR-040, FR-996
test("SCN-330: A crash after the save interval", async (t) => {
  const { server, start } = await cliOn(t);
  await start("--save-ms", "100");
  const page = await server.page("default");
  await page.elements([fixtures.textElement("m1", "crash note")]);
  const { board } = server.pathsOf("default");
  await fixtures.until(() => fs.existsSync(board) && fs.readFileSync(board, "utf8").includes("crash note"), "the save of the Board");
  process.kill(pidOf(server), "SIGKILL");
  await page.closed;
  const again = await start();
  assert.deepEqual([again.code, again.json.isAlreadyRunning], [0, false]);
  const [opened] = (await server.page("default")).all("streamOpened");
  assert.deepEqual(opened.elements.map((element) => element.text), ["crash note"]);
});

// Spec: SCN-490, NFR-006
test("SCN-490: The version in the output of the tools", async (t) => {
  const folder = fixtures.tempFolder(t, "cli");
  const log = path.join(folder, "server.log");
  fs.writeFileSync(log, "");
  const [port] = await fixtures.freePorts(1);
  const control = ["--control-port", String(port)];
  for (const [file, args, input] of [
    [fixtures.BOARD_CLI, ["status", ...control]],
    [fixtures.SETUP, ["--checks-lan-mode", "--data-root", folder, ...control]],
    [fixtures.CLIENT, ["wait", "--timeout-ms", "100", "--log", log]],
    [fixtures.CLIENT, ["edit", ...control], "not json"],
  ]) {
    const { stdout } = await fixtures.runProgram(t, file, args, { input });
    const lines = stdout.trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(lines.length > 0 && lines.every((line) => line.formatVersion === 2), `${path.basename(file)} ${args[0]}: ${stdout}`);
  }
});

// Spec: SCN-444, FR-1016, FR-1017, IMPS-565
test("SCN-444: A former flag or environment variable", async (t) => {
  const dataRoot = fixtures.tempFolder(t, "cli");
  const [port, controlPort] = await fixtures.freePorts(2);
  const server = fixtures.serverOn(t, { dataRoot, port, controlPort });
  fixtures.onEnd(t, () => fixtures.stopDetachedServer(server));
  const started = await fixtures.runProgram(t, fixtures.BOARD_CLI, ["start", "--data", dataRoot, "--port", String(port), "--control-port", String(controlPort)]);
  assert.deepEqual([started.code, started.json.dataRoot], [0, dataRoot]);
  assert.equal(started.stderr.trim(), "renamed: --data is now --data-root");
});

"use strict";

// Summary: Tests of board.js, setup.js, and server.js as child processes, against a fake Control API, each with its own temporary Data Root.
// Why: The tests start child processes, so they sit at the integration level (spec 6.1: unit tests start no process).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const fixtures = require("./board-server-fixtures");

const TOKEN = "token-that-must-not-show";
const LINK = `http://127.0.0.1:47830/b/a/#t=${TOKEN}`;
const MASKED = "http://127.0.0.1:47830/b/a/#t=***";
const OPEN_BODY = "{\"session\":\"board-js\"}";
const SERVING = Object.freeze({ state: "Serving", controlApiVersion: 2, isLanMode: false, logPath: "log", dataRoot: "data" });
const OPENED = Object.freeze({ id: "a", title: "T", url: LINK, lanUrls: [LINK], openPageCount: 1 });
// Why: A child that reached a lock waits at the barrier at most this long, so a test that fails never leaves it waiting.
const BARRIER_LIMIT_MS = 20000;

// Summary: runCli shall run a script of debug-board-server to its end, with a limit, and return { code, stdout, stderr, json }.
function runCli(t, script, args, env = {}) {
  return fixtures.runProgram(t, script, args, { env });
}

// Summary: freePortOf shall return one port that no program of this computer uses now.
async function freePortOf() {
  const [port] = await fixtures.freePorts(1);
  return port;
}

// Summary: startFakeControlApi shall listen on a free port and answer each request from `answers`.
// Why: `answers` maps "METHOD path" to [status, body], or to a list of them that is used up in order.
async function startFakeControlApi(t, answers) {
  const asked = [];
  const server = http.createServer((request, response) => {
    const parts = [];
    request.on("data", (part) => parts.push(part));
    request.on("end", () => {
      const key = `${request.method} ${request.url}`;
      const text = Buffer.concat(parts).toString("utf8");
      asked.push(text ? `${key} ${text}` : key);
      const found = answers[key] || [404, { errorCode: "UnknownRoute", problemText: "no route" }];
      const [status, body] = Array.isArray(found[0]) ? found.shift() : found;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify({ formatVersion: 2, ...body }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  fixtures.onEnd(t, () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { asked, flags: ["--control-port", String(server.address().port)] };
}

// Summary: preloadOptions shall return the environment that loads `source` into each Node child before its own code.
function preloadOptions(folder, source) {
  const preload = path.join(folder, "preload.js");
  fs.writeFileSync(preload, source);
  return { NODE_OPTIONS: `--require "${preload.split(path.sep).join("/")}"` };
}

// Summary: serverExitPreload shall return the environment that makes server.js end at once with `exitCode` and no line in its log.
function serverExitPreload(folder, exitCode) {
  return preloadOptions(folder, `if (/server\\.js$/.test(process.argv[1])) process.exit(${exitCode});`);
}

// Summary: lockBarrierPreload shall return the environment that stops board.js at its first read of the lock file `lockName`.
// Why: The child writes `reached-<pid>` into `markFolder` and goes on when the test writes `go` there. So the test places its step
// while the child surely waits for the lock, and no test waits for a fixed time.
function lockBarrierPreload(folder, markFolder, lockName) {
  return preloadOptions(folder, `
    const fs = require("fs");
    const path = require("path");
    if (/board\\.js$/.test(process.argv[1])) {
      const realReadFileSync = fs.readFileSync;
      let isReached = false;
      fs.readFileSync = function readFileSyncAtBarrier(file, ...rest) {
        if (!isReached && String(file).endsWith(${JSON.stringify(lockName)})) {
          isReached = true;
          fs.writeFileSync(path.join(${JSON.stringify(markFolder)}, "reached-" + process.pid), "");
          const goPath = path.join(${JSON.stringify(markFolder)}, "go");
          const deadlineMs = Date.now() + ${BARRIER_LIMIT_MS};
          const pauseCell = new Int32Array(new SharedArrayBuffer(4));
          while (!fs.existsSync(goPath) && Date.now() < deadlineMs) Atomics.wait(pauseCell, 0, 0, 20);
        }
        return realReadFileSync.call(this, file, ...rest);
      };
    }`);
}

// Summary: waitForBarrier shall resolve when `count` children stand at the barrier of `markFolder`, or throw after a limit.
function waitForBarrier(markFolder, count) {
  return fixtures.until(
    () => fs.readdirSync(markFolder).filter((name) => name.startsWith("reached-")).length >= count,
    `${count} board.js at the lock`, BARRIER_LIMIT_MS,
  );
}

// Summary: startArgsOn shall return the arguments of `board.js start --skips-board` on `dataRoot` and free ports.
async function startArgsOn(dataRoot, controlPort) {
  return ["start", "--skips-board", "--data-root", dataRoot, "--port", String(await freePortOf()), "--control-port", String(controlPort)];
}

// Section: start and status on a running Board Server

// Spec: FR-002, FR-242, FR-266, FR-766
test("given a running Server, when board.js start opens a Board, then the reply masks the Token in each link", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, { "GET /v1/status": [200, SERVING], "POST /v1/boards/a/open": [200, OPENED] });
  const masked = await runCli(t, fixtures.BOARD_CLI, ["start", "--board", "a", ...flags]);
  assert.equal(masked.code, 0);
  assert.ok(!masked.stdout.includes(TOKEN));
  assert.deepEqual([masked.json.isAlreadyRunning, masked.json.board, masked.json.url, masked.json.lanUrls], [true, "a", MASKED, [MASKED]]);
  assert.deepEqual(asked, ["GET /v1/status", `POST /v1/boards/a/open ${OPEN_BODY}`]);
});

// Spec: FR-267
test("given a running Server, when board.js start runs with --shows-link, then the reply holds the whole link", async (t) => {
  const { flags } = await startFakeControlApi(t, { "GET /v1/status": [200, SERVING], "POST /v1/boards/a/open": [200, OPENED] });
  assert.equal((await runCli(t, fixtures.BOARD_CLI, ["start", "--board", "a", "--shows-link", ...flags])).json.url, LINK);
});

// Spec: FR-242, FR-765
test("given no default Board, when board.js start runs, then it creates the default Board and opens it", async (t) => {
  const answers = {
    "GET /v1/status": [200, SERVING],
    "POST /v1/boards/default/open": [[404, { errorCode: "UnknownBoard", problemText: "none" }], [200, { ...OPENED, id: "default" }]],
    "POST /v1/boards": [201, { id: "default" }],
  };
  const { flags, asked } = await startFakeControlApi(t, answers);
  const reply = await runCli(t, fixtures.BOARD_CLI, ["start", ...flags]);
  assert.deepEqual([reply.code, reply.json.board], [0, "default"]);
  assert.equal(asked.length, 4);
  assert.match(asked[2], /^POST \/v1\/boards \{"id":"default","title":"[^"]+"\}$/);
});

// Spec: FR-767
test("given a running Server, when board.js start runs with --skips-board, then it opens no Board", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, { "GET /v1/status": [200, SERVING] });
  const none = await runCli(t, fixtures.BOARD_CLI, ["start", "--skips-board", ...flags]);
  assert.deepEqual([none.code, none.json.isOk, none.json.url], [0, true, undefined]);
  assert.deepEqual(asked, ["GET /v1/status"]);
});

// Spec: FR-767, FR-1017, R-327
test("given a running Server, when board.js start runs with the former switch --no-board of 0.8.0, then it opens no Board and tells the new name", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, { "GET /v1/status": [200, SERVING] });
  const none = await runCli(t, fixtures.BOARD_CLI, ["start", "--no-board", ...flags]);
  assert.deepEqual([none.code, none.json.isOk, none.json.url, none.stderr], [0, true, undefined, "renamed: --no-board is now --skips-board\n"]);
  assert.deepEqual(asked, ["GET /v1/status"]);
});

// Why: Each row is [the flags, the error]; every refusal asks at most for the status and starts nothing.
const START_REFUSALS = [
  [["--board", "../a"], "InvalidBoardId"],
  [["--board", "a", "--skips-board"], "InvalidConfig"],
];
// Spec: FR-242, FR-767
for (const [args, errorCode] of START_REFUSALS) {
  test(`given a running Server, when board.js start gets ${args.join(" ")}, then it refuses with ${errorCode} and starts nothing`, async (t) => {
    const { flags, asked } = await startFakeControlApi(t, { "GET /v1/status": [200, SERVING] });
    const reply = await runCli(t, fixtures.BOARD_CLI, ["start", ...args, ...flags]);
    assert.deepEqual([reply.code, reply.json.errorCode], [1, errorCode]);
    assert.ok(asked.every((line) => line === "GET /v1/status"));
  });
}

// Spec: FR-002, FR-375, ADR-57
test("given a running Server with LAN mode on, when board.js start runs, then it joins the Server with isAlreadyRunning true and compares no mode", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, { "GET /v1/status": [200, { ...SERVING, isLanMode: true }] });
  const joined = await runCli(t, fixtures.BOARD_CLI, ["start", "--skips-board", ...flags]);
  assert.deepEqual([joined.code, joined.json.isOk, joined.json.isAlreadyRunning, joined.json.isLanMode], [0, true, true, true]);
  assert.deepEqual(asked, ["GET /v1/status"]);
});

// Section: board.js start-lan-mode (R-315)

const LAN_LINK = `https://10.0.0.2:47833/b/hiring/#t=${TOKEN}`;

// Spec: SCN-650, FR-1235, IMPS-736
test("SCN-650: board.js starts LAN mode on a running Board Server", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, {
    "GET /v1/status": [[200, SERVING], [200, { ...SERVING, isLanMode: true, lanPort: 47833 }]],
    "POST /v1/start-lan-mode": [200, { isLanMode: true, lanPort: 47833, lanAddressCount: 1 }],
    "POST /v1/boards/hiring/open": [200, { ...OPENED, id: "hiring", url: "http://127.0.0.1:47830/b/hiring/#t=" + TOKEN, lanUrls: [LAN_LINK] }],
  });
  const reply = await runCli(t, fixtures.BOARD_CLI, ["start-lan-mode", "--board", "hiring", ...flags]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.isAlreadyRunning, reply.json.isLanMode], [0, true, true, true], reply.stdout);
  assert.deepEqual(reply.json.lanUrls, ["https://10.0.0.2:47833/b/hiring/#t=***"]);
  assert.equal(reply.stdout.includes(TOKEN), false);
  assert.deepEqual(asked, ["GET /v1/status", "POST /v1/start-lan-mode {}", "GET /v1/status", `POST /v1/boards/hiring/open ${OPEN_BODY}`]);
});

// Spec: SCN-643, FR-1218, FR-1236, IMPS-729
test("SCN-643: board.js asks for LAN mode after the end of LAN mode", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, {
    "GET /v1/status": [200, SERVING],
    "POST /v1/start-lan-mode": [409, { errorCode: "CertMissing", problemText: "LAN mode ended after 2035-12-31; the board works on this computer" }],
  });
  const reply = await runCli(t, fixtures.BOARD_CLI, ["start-lan-mode", ...flags]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.errorCode, reply.json.isLanMode], [1, false, "CertMissing", false]);
  assert.match(reply.json.problemText, /^LAN mode ended/);
  assert.deepEqual(asked, ["GET /v1/status", "POST /v1/start-lan-mode {}"], "no Board opens after a refusal");
});

// Spec: FR-1016, FR-1017, 5.13, FR-1235
test("given board.js start --lan of 0.7.x, when it runs, then it runs as start-lan-mode and tells the new name on standard error", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, {
    "GET /v1/status": [[200, SERVING], [200, { ...SERVING, isLanMode: true }]],
    "POST /v1/start-lan-mode": [200, { isLanMode: true, lanPort: 47833, lanAddressCount: 1 }],
  });
  const reply = await runCli(t, fixtures.BOARD_CLI, ["start", "--lan", "--skips-board", ...flags]);
  assert.deepEqual([reply.code, reply.json.isLanMode, reply.stderr], [0, true, "renamed: --lan is now start-lan-mode\n"]);
  assert.ok(asked.includes("POST /v1/start-lan-mode {}"), asked.join(" | "));
});

// Spec: FR-770
test("given a Server of 0.7.x, when board.js start runs, then it refuses with ServerOutdated and shows no Token", async (t) => {
  const { flags } = await startFakeControlApi(t, { "GET /v1/status": [200, { state: "Ready", lan: false, url: LINK }] });
  const old = await runCli(t, fixtures.BOARD_CLI, ["start", ...flags]);
  assert.deepEqual([old.code, old.json.errorCode, old.stdout.includes(TOKEN)], [1, "ServerOutdated", false]);
});

// Spec: FR-705
test("given an archived Board, when board.js start opens it, then it prints BoardIsArchived", async (t) => {
  const answers = { "GET /v1/status": [200, SERVING], "POST /v1/boards/a/open": [409, { errorCode: "BoardIsArchived", problemText: "archived" }] };
  const { flags } = await startFakeControlApi(t, answers);
  assert.equal((await runCli(t, fixtures.BOARD_CLI, ["start", "--board", "a", ...flags])).json.errorCode, "BoardIsArchived");
});

// Why: Board `a` is loaded and `b` is not; the Server of 0.7.x puts the link into its status too.
const STATUS_ANSWERS = Object.freeze({
  "GET /v1/status": [200, { ...SERVING, url: LINK, lanUrls: [LINK] }],
  "GET /v1/boards": [200, { boards: [{ id: "a", title: "T", isLoaded: true, openPageCount: 1 }, { id: "b", title: "U", isLoaded: false }] }],
  "GET /v1/boards/a/url": [200, { url: LINK, lanUrls: [LINK] }],
});

// Spec: FR-266, FR-768, IMPS-341
test("given a Loaded and an Unloaded Board, when board.js status runs, then it shows only the Loaded Board with a masked link", async (t) => {
  const { flags, asked } = await startFakeControlApi(t, { ...STATUS_ANSWERS });
  const reply = await runCli(t, fixtures.BOARD_CLI, ["status", ...flags]);
  assert.ok(!reply.stdout.includes(TOKEN));
  assert.deepEqual(reply.json.boards.map((board) => [board.id, board.url]), [["a", MASKED]]);
  assert.ok(!asked.includes("GET /v1/boards/b/url"));
});

// Spec: FR-267, IMPS-341
test("given a Loaded Board, when board.js status runs with --shows-link, then it shows the whole link", async (t) => {
  const { flags } = await startFakeControlApi(t, { ...STATUS_ANSWERS });
  assert.equal((await runCli(t, fixtures.BOARD_CLI, ["status", "--shows-link", ...flags])).json.boards[0].url, LINK);
});

// Section: the migration first

// Summary: newerDataRoot shall return a Data Root whose data-version.json is newer than the product knows.
function newerDataRoot(t) {
  const root = fixtures.tempFolder(t, "cli-newer");
  fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ formatVersion: 3 }));
  return root;
}

// Spec: IMPS-256, FR-008
test("given a newer Data Root and another program on the control port, when board.js start runs, then it names PortInUse before any migration", async (t) => {
  const root = newerDataRoot(t);
  const { flags } = await startFakeControlApi(t, {});
  const busy = await runCli(t, fixtures.BOARD_CLI, ["start", "--data-root", root, ...flags]);
  assert.equal(busy.json.errorCode, "PortInUse");
});

// Spec: IMPS-256, IMPS-270, IMPS-347, FR-968, FR-969
test("given a newer Data Root, when board.js start runs, then it ends with code 7 MigrationFailed and changes nothing", async (t) => {
  const root = newerDataRoot(t);
  const board = await runCli(t, fixtures.BOARD_CLI, ["start", "--skips-board", "--data-root", root, "--control-port", String(await freePortOf())]);
  assert.deepEqual([board.code, board.json.errorCode], [7, "MigrationFailed"]);
  assert.deepEqual(fs.readdirSync(root), ["data-version.json"]);
});

// Spec: IMPS-256, IMPS-270, IMPS-347, FR-968, FR-969
for (const mode of ["--checks-lan-mode", "--prepares-lan-mode"]) {
  test(`given a newer Data Root, when setup.js ${mode} runs, then it ends with code 7 MigrationFailed at the step migration and changes nothing`, async (t) => {
    const root = newerDataRoot(t);
    const setup = await runCli(t, fixtures.SETUP, [mode, "--data-root", root, "--forge-dir", path.join(root, "forge")]);
    assert.deepEqual([setup.code, setup.json.errorCode, setup.json.step], [7, "MigrationFailed", "migration"]);
    assert.deepEqual(fs.readdirSync(root), ["data-version.json"]);
  });
}

// Spec: IMPS-544, IMPS-545
test("given a cert-record.json of a newer version, when setup.js --checks-lan-mode runs, then it refuses with UnsupportedDataVersion and leaves the file as it is", async (t) => {
  const root = fixtures.tempFolder(t, "cli-cert");
  fs.mkdirSync(path.join(root, "lan"));
  const file = path.join(root, "lan", "cert-record.json");
  fs.writeFileSync(file, "{\"formatVersion\":3}");
  const reply = await runCli(t, fixtures.SETUP, ["--checks-lan-mode", "--data-root", root]);
  assert.deepEqual([reply.code, reply.json.errorCode, reply.json.step], [1, "UnsupportedDataVersion", "setup"]);
  assert.equal(fs.readFileSync(file, "utf8"), "{\"formatVersion\":3}");
});

// Spec: IMPS-544, IMPS-545, IMPS-746, FR-1031
test("given only the former name lan/cert-info.json of a newer version, when setup.js --checks-lan-mode runs, then it reads that file, refuses with UnsupportedDataVersion, and leaves the file under its name", async (t) => {
  const root = fixtures.tempFolder(t, "cli-cert-former");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(path.join(root, "lan"));
  const file = path.join(root, "lan", "cert-info.json");
  fs.writeFileSync(file, "{\"formatVersion\":3}");
  const reply = await runCli(t, fixtures.SETUP, ["--checks-lan-mode", "--data-root", root]);
  assert.deepEqual([reply.code, reply.json.errorCode, reply.json.step], [1, "UnsupportedDataVersion", "setup"]);
  assert.deepEqual([fs.readFileSync(file, "utf8"), fs.existsSync(path.join(root, "lan", "cert-record.json"))], ["{\"formatVersion\":3}", false]);
});

// Section: the start of a Board Server

// Spec: FR-009, ADR-57
test("given the retired flag --mode, when board.js start runs, then it refuses with InvalidConfig and starts no Server", async (t) => {
  const root = fixtures.tempFolder(t, "cli-mode");
  const reply = await runCli(t, fixtures.BOARD_CLI, ["start", "--mode", "lan", "--data-root", root, "--control-port", String(await freePortOf())]);
  assert.deepEqual([reply.code, reply.json.errorCode], [1, "InvalidConfig"]);
  assert.equal(fs.existsSync(path.join(root, "server.log")), false);
});

// Summary: lanStartOn shall run `board.js start-lan-mode` (or `start --lan` of 0.7.x) on `root` and free ports, stop the Board Server at the
// end of the test, and return the reply, the control port, and the log path.
// @purity non-pure
async function lanStartOn(t, root, command) {
  const [port, controlPort, caPort, lanPort] = await fixtures.freePorts(4);
  const ports = ["--port", String(port), "--control-port", String(controlPort), "--ca-port", String(caPort), "--lan-port", String(lanPort)];
  fixtures.onEnd(t, () => fixtures.stopDetachedServer({ dataRoot: root, controlPort }));
  const reply = await runCli(t, fixtures.BOARD_CLI, [...command, "--skips-board", ...ports]);
  return { reply, port, controlPort, lanPort };
}

// Spec: SCN-413, FR-998, FR-1227, FR-1228, FR-1236, IMPS-553
test("SCN-413: LAN mode without a certificate", async (t) => {
  const root = fixtures.tempFolder(t, "cli-lan");
  const { reply, port, controlPort } = await lanStartOn(t, root, ["start-lan-mode", "--data-root", root]);
  assert.deepEqual([reply.code, reply.json.errorCode, reply.json.isAlreadyRunning], [1, "CertMissing", false], reply.stdout);
  const status = await fixtures.request(controlPort, "GET", "/v1/status");
  assert.deepEqual([status.status, status.json.isLanMode, "lanPort" in status.json], [200, false, false]);
  // Why: The Page waits for the libraries of the Page (503 PageLibrariesUnavailable before, IMPS-760); the open of a Board
  // waits for them (IMPS-759), so the GET below meets ready copies without a sleep.
  await fixtures.serverOn(t, { dataRoot: root, port, controlPort }).createBoard("default");
  assert.equal((await fixtures.request(port, "GET", "/b/default/")).status, 200, "the local address serves on");
  const failed = fixtures.readEvents(path.join(root, "server.log")).filter((event) => event.event === "LanModeFailed");
  assert.deepEqual(failed.map((event) => event.reason), ["CertMissing"]);
});

// Spec: FR-001
test("given a wrong command, when board.js or setup.js runs, then it ends with code 2", async (t) => {
  assert.deepEqual([(await runCli(t, fixtures.BOARD_CLI, ["dance"])).code, (await runCli(t, fixtures.SETUP, [])).code], [2, 2]);
});

// Spec: FR-1021, IMPS-615
test("given a data folder that takes no write, when board.js start runs, then it prints Internal that names the data folder", async (t) => {
  const root = fixtures.tempFolder(t, "cli-blocked");
  const file = path.join(root, "a-file");
  fs.writeFileSync(file, "");
  const blocked = await runCli(t, fixtures.BOARD_CLI, ["start", "--skips-board", "--data-root", path.join(file, "data"), "--control-port", String(await freePortOf())]);
  assert.deepEqual([blocked.code, blocked.json.errorCode], [1, "Internal"]);
  assert.match(blocked.json.problemText, /^the data folder cannot be written /);
});

// Spec: SCN-508, FR-001, IMPS-617
test("SCN-508: A Board Server which ends with no line in the log", async (t) => {
  const root = fixtures.tempFolder(t, "cli-ended");
  const env = serverExitPreload(root, 6);
  const ended = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(path.join(root, "data"), await freePortOf()), env);
  // Why: Internal with the exit code shows the reply of the exit; a reply after the 15 s limit would be StartTimeout.
  assert.deepEqual([ended.code, ended.json.errorCode], [1, "Internal"]);
  assert.match(ended.json.problemText, /exit code 6/);
});

// Why: The problemText of IMPS-764 for a list that the system cannot find.
const MANIFEST_MISSING_TEXT = "vendor-manifest.json of the plugin, the list of the libraries of the page, is missing or cannot be read (ENOENT); install the plugin again";

// Summary: manifestMissingPreload shall return the environment in which every read of vendor-manifest.json fails with ENOENT, in
// board.js and in server.js, as in a broken install of the plugin.
function manifestMissingPreload(folder) {
  return preloadOptions(folder, `
    const fs = require("fs");
    const realReadFileSync = fs.readFileSync;
    fs.readFileSync = function readFileSyncWithNoManifest(file, ...rest) {
      if (/vendor-manifest\\.json$/.test(String(file))) throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
      return realReadFileSync.call(fs, file, ...rest);
    };`);
}

// Spec: SCN-667, IMPS-764, FR-001
test("SCN-667: A missing list of the libraries names the install of the plugin as the cause", async (t) => {
  const root = fixtures.tempFolder(t, "cli-no-manifest");
  const env = manifestMissingPreload(root);
  const dataRoot = path.join(root, "data");
  const started = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(dataRoot, await freePortOf()), env);
  assert.deepEqual([started.code, started.json.errorCode, started.json.problemText], [1, "Internal", MANIFEST_MISSING_TEXT], started.stdout);
  assert.equal(fs.existsSync(dataRoot), false, "the data folder does not change");
  const serverRoot = path.join(root, "server-data");
  const ports = ["--port", String(await freePortOf()), "--control-port", String(await freePortOf())];
  const ended = await fixtures.runProgram(t, fixtures.SERVER, ["--data-root", serverRoot, ...ports], { env, limitMs: 15000 });
  const logged = fixtures.readEvents(path.join(serverRoot, "server.log")).filter((event) => event.event === "ServerFailed");
  assert.deepEqual(logged.map((event) => [event.reason, event.problemText]), [["Internal", MANIFEST_MISSING_TEXT]]);
  assert.equal(ended.code, 6);
});

// Spec: SCN-668, IMPS-765
test("SCN-668: An unexpected error of the start leaves its line in server.log", async (t) => {
  const root = fixtures.tempFolder(t, "cli-unexpected");
  // Why: The Board API makes its http server after the log is open, and no rule of the start handles a throw there.
  const env = preloadOptions(root, `
    if (/server\\.js$/.test(process.argv[1])) require("http").createServer = () => { throw new Error("unexpected error of the test"); };`);
  const serverRoot = path.join(root, "data");
  const ports = ["--port", String(await freePortOf()), "--control-port", String(await freePortOf())];
  const ended = await fixtures.runProgram(t, fixtures.SERVER, ["--data-root", serverRoot, ...ports], { env, limitMs: 15000 });
  const logged = fixtures.readEvents(path.join(serverRoot, "server.log")).filter((event) => event.event === "ServerFailed");
  assert.deepEqual(logged.map((event) => event.reason), ["Internal"]);
  assert.match(logged[0].problemText, /unexpected error of the test/);
  assert.equal(ended.code, 6);
});

// Spec: SCN-540, FR-1021, IMPS-617
test("SCN-540: Another Board Server takes the Data Root during the start", async (t) => {
  const root = fixtures.tempFolder(t, "cli-beaten");
  const env = serverExitPreload(root, 5);
  const beaten = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(path.join(root, "free"), await freePortOf()), env);
  assert.deepEqual([beaten.code, beaten.json.errorCode], [1, "DataRootInUse"]);
});

// Spec: IMPS-617
test("given a server.js that ends with code 4 and no line in its log, when board.js start runs, then it prints PortInUse", async (t) => {
  const root = fixtures.tempFolder(t, "cli-taken");
  const env = serverExitPreload(root, 4);
  const taken = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(path.join(root, "taken"), await freePortOf()), env);
  assert.deepEqual([taken.code, taken.json.errorCode], [1, "PortInUse"], "exit code 4 is PortInUse only (OMPV)");
});

// Spec: SCN-565, FR-1090, IMPS-672
test("SCN-565: A server.log of the user which another program holds", async (t) => {
  const root = fixtures.tempFolder(t, "cli-held");
  const folder = path.join(root, "data");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "data-version.json"), "{\"formatVersion\":2}");
  fs.writeFileSync(path.join(folder, "server.log"), "log of my own server");
  const env = preloadOptions(root, `
    const fs = require("fs");
    const realRenameSync = fs.renameSync;
    fs.renameSync = (from, ...rest) => {
      if (String(from).endsWith("server.log")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      return realRenameSync(from, ...rest);
    };`);
  const held = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(folder, await freePortOf()), env);
  assert.deepEqual([held.code, held.json.errorCode], [1, "Internal"]);
  assert.equal(held.json.problemText, "server.log in the data folder cannot be read or renamed (EBUSY); nothing changed; close the program that holds it, then start again");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["data-version.json", "server.log"]);
  assert.equal(fs.readFileSync(path.join(folder, "server.log"), "utf8"), "log of my own server");
});

// Summary: dataRootTakenByThisProcess shall return a Data Root whose server.lock names this test process, which runs.
function dataRootTakenByThisProcess(t) {
  const root = fixtures.tempFolder(t, "cli-taken-root");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.writeFileSync(path.join(root, "server.lock"), JSON.stringify({ pid: process.pid, startedMs: Date.now() }));
  return root;
}

// Spec: SCN-561, FR-002, FR-1021, IMPS-573, IMPS-664
test("SCN-561: A start beside another start on the Data Root (the Board Server of the other start answers soon)", async (t) => {
  const root = dataRootTakenByThisProcess(t);
  const markFolder = fixtures.tempFolder(t, "cli-marks");
  const controlPort = await freePortOf();
  const starting = runCli(t, fixtures.BOARD_CLI, await startArgsOn(root, controlPort), lockBarrierPreload(markFolder, markFolder, "server.lock"));
  await waitForBarrier(markFolder, 1);
  const faster = http.createServer((request, response) => response.end(JSON.stringify({ formatVersion: 2, ...SERVING })));
  await new Promise((resolve) => faster.listen(controlPort, "127.0.0.1", resolve));
  fixtures.onEnd(t, () => {
    faster.closeAllConnections();
    return new Promise((resolve) => faster.close(resolve));
  });
  fs.writeFileSync(path.join(markFolder, "go"), "");
  const joined = await starting;
  assert.deepEqual([joined.code, joined.json.isOk, joined.json.isAlreadyRunning], [0, true, true], joined.stdout);
});

// Spec: SCN-561, FR-1021, IMPS-573, IMPS-664
test("SCN-561: A start beside another start on the Data Root (no Board Server answers)", async (t) => {
  const root = dataRootTakenByThisProcess(t);
  const alone = await runCli(t, fixtures.BOARD_CLI, await startArgsOn(root, await freePortOf()));
  assert.deepEqual([alone.code, alone.json.errorCode], [1, "DataRootInUse"]);
});

// Spec: SCN-507, IMPS-264, IMPS-256, FR-1020, IMPS-616
test("SCN-507: A second start during a long migration", async (t) => {
  const root = fixtures.tempFolder(t, "cli-migration");
  fs.mkdirSync(path.join(root, "board"));
  fs.writeFileSync(path.join(root, "board", "board.json"), JSON.stringify({ formatVersion: 1, elements: [] }));
  fs.writeFileSync(path.join(root, "board", "token.txt"), "token-0123456789-abcdef\n");
  const lockPath = path.join(root, "migration.lock");
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedMs: Date.now() }));
  const markFolder = fixtures.tempFolder(t, "cli-marks");
  const controlPort = await freePortOf();
  const serverLockPath = path.join(root, "server.lock");
  // Why: The Board Server of the other start waits up to 3 s for the lock, so it can start when the first one stops.
  fixtures.onEnd(t, async () => {
    await fixtures.stopDetachedServer({ dataRoot: root, controlPort });
    await fixtures.until(() => fs.existsSync(serverLockPath), "the Board Server of the other start", 1000).catch(() => undefined);
    await fixtures.stopDetachedServer({ dataRoot: root, controlPort });
  });
  const args = await startArgsOn(root, controlPort);
  const env = lockBarrierPreload(markFolder, markFolder, "migration.lock");
  const starts = [runCli(t, fixtures.BOARD_CLI, args, env), runCli(t, fixtures.BOARD_CLI, args, env)];
  // Why: Both starts stand at migration.lock, so both gave server.lock back; a start that held it would block the other one here.
  await waitForBarrier(markFolder, 2);
  fs.unlinkSync(lockPath);
  fs.writeFileSync(path.join(markFolder, "go"), "");
  const replies = await Promise.all(starts);
  assert.deepEqual(replies.map((reply) => [reply.code, reply.json.isOk]), [[0, true], [0, true]], JSON.stringify(replies.map((reply) => reply.json)));
  assert.ok(fs.existsSync(path.join(root, "boards", "default", "board.json")));
});

// Section: former flags and settings

// Spec: SCN-444, FR-1016, FR-1017, IMPS-565
test("SCN-444: A former flag or environment variable (board.js start --data)", async (t) => {
  const root = fixtures.tempFolder(t, "cli-former");
  const { reply } = await lanStartOn(t, root, ["start", "--lan", "--data", root]);
  assert.deepEqual([reply.code, reply.json.errorCode], [1, "CertMissing"], "--lan asks for LAN mode, and the Data Root has no certificate");
  assert.equal(reply.stderr, "renamed: --lan is now start-lan-mode\nrenamed: --data is now --data-root\n");
  assert.ok(fs.existsSync(path.join(root, "data-version.json")), "--data names the Data Root");
});

// Spec: FR-1016, FR-1017, IMPS-565
test("given the former flag --data, when setup.js --checks-lan-mode runs, then standard error names --data-root and standard output stays JSON", async (t) => {
  const root = fixtures.tempFolder(t, "cli-former-setup");
  const setup = await runCli(t, fixtures.SETUP, ["--checks-lan-mode", "--data", root]);
  assert.deepEqual([setup.code, setup.json.formatVersion, setup.stderr], [0, 2, "renamed: --data is now --data-root\n"]);
});

// Spec: FR-064, FR-1017, R-327
test("given the former switch --check of 0.8.0, when setup.js runs, then it checks as --checks-lan-mode and tells the new name", async (t) => {
  const root = fixtures.tempFolder(t, "cli-former-check");
  const setup = await runCli(t, fixtures.SETUP, ["--check", "--data-root", root]);
  assert.deepEqual([setup.code, setup.json.formatVersion, setup.stderr], [0, 2, "renamed: --check is now --checks-lan-mode\n"]);
});

// Summary: takenPortOf shall return a port that a server of this test holds until the end of the test.
async function takenPortOf(t) {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, "127.0.0.1", resolve));
  fixtures.onEnd(t, () => new Promise((resolve) => taken.close(resolve)));
  return taken.address().port;
}

// Why: Each row is [the case, a function that makes the flags, the reason, the exit code].
const SERVER_FAILURES = [
  ["a port below 1024", async () => ["--port", "80"], "InvalidConfig", 2],
  ["a port in use", async (t) => ["--port", String(await takenPortOf(t)), "--control-port", String(await freePortOf())], "PortInUse", 4],
];
// Spec: IMPS-12, IMPS-13, IMPS-14, IMPS-15
for (const [label, flagsOf, reason, exitCode] of SERVER_FAILURES) {
  test(`given ${label}, when server.js starts, then it sends ServerFailed ${reason} and exits with ${exitCode}`, async (t) => {
    const root = fixtures.tempFolder(t, "cli-server");
    const started = await fixtures.runProgram(t, fixtures.SERVER, ["--data-root", root, ...(await flagsOf(t))], { limitMs: 15000 });
    const failed = started.stdout.trim().split("\n").map((line) => JSON.parse(line)).find((event) => event.event === "ServerFailed");
    assert.deepEqual([failed && failed.reason, started.code], [reason, exitCode]);
  });
}

// Spec: IMPS-14
test("given a --control-port out of 1024 to 65535, when board.js status runs, then it refuses with InvalidConfig", async (t) => {
  for (const bad of ["70000", "0", "abc"]) {
    const result = await runCli(t, fixtures.BOARD_CLI, ["status", "--control-port", bad]);
    assert.deepEqual([result.code, result.json.errorCode], [1, "InvalidConfig"], bad);
    assert.match(result.json.problemText, /--control-port must be an integer from 1024 to 65535/);
  }
});

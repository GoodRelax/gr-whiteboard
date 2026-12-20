"use strict";

// Summary: Tests of board.js and setup.js as child processes, against a fake Control API, each with its own temporary Data Root.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const SCRIPTS = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts");
const TOKEN = "token-that-must-not-show";
const LINK = `http://127.0.0.1:47830/b/a/#t=${TOKEN}`;
const MASKED = "http://127.0.0.1:47830/b/a/#t=***";
const OPEN_BODY = "{\"session\":\"board-js\"}";

function run(script, args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: "utf8", windowsHide: true }, (error, stdout) => {
      resolve({ code: error ? error.code : 0, stdout, json: stdout.startsWith("{") ? JSON.parse(stdout) : null });
    });
  });
}

async function withRoot(use) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-cli-"));
  try {
    await use(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Why: A port that was free a moment ago, so no program of this computer answers on it.
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Why: `answers` maps "METHOD path" to [status, body], or to a list of them that is used up in order.
async function withServer(answers, use) {
  const asked = [];
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (part) => parts.push(part));
    req.on("end", () => {
      const key = `${req.method} ${req.url}`;
      const text = Buffer.concat(parts).toString("utf8");
      asked.push(text ? `${key} ${text}` : key);
      const found = answers[key] || [404, { error: "NotFound", message: "no route" }];
      const [status, body] = Array.isArray(found[0]) ? found.shift() : found;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ v: 1, ...body }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await use({ asked, flags: ["--control-port", String(server.address().port)] });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const SERVING = Object.freeze({ state: "Serving", controlApiVersion: 2, lan: false, logPath: "log", dataDir: "data" });
const OPENED = Object.freeze({ id: "a", title: "T", url: LINK, lanUrls: [LINK], pageCount: 1 });

// Spec: FR-002, FR-242, FR-266, FR-267, FR-766
test("start on a running Server opens the Board and masks its links; --show-link prints them whole", async () => {
  await withServer({ "GET /v1/status": [200, SERVING], "POST /v1/boards/a/open": [200, OPENED] }, async ({ flags, asked }) => {
    const masked = await run("board.js", ["start", "--board", "a", ...flags]);
    assert.equal(masked.code, 0);
    assert.ok(!masked.stdout.includes(TOKEN));
    assert.deepEqual([masked.json.alreadyRunning, masked.json.board, masked.json.url, masked.json.lanUrls], [true, "a", MASKED, [MASKED]]);
    assert.deepEqual(asked, ["GET /v1/status", `POST /v1/boards/a/open ${OPEN_BODY}`]);
    assert.ok((await run("board.js", ["start", "--board", "a", "--show-link", ...flags])).json.url === LINK);
  });
});

// Spec: FR-242, FR-765
test("start creates the default Board when it does not exist, then opens it", async () => {
  const answers = {
    "GET /v1/status": [200, SERVING],
    "POST /v1/boards/default/open": [[404, { error: "NoSuchBoard", message: "none" }], [200, { ...OPENED, id: "default" }]],
    "POST /v1/boards": [201, { id: "default" }],
  };
  await withServer(answers, async ({ flags, asked }) => {
    const reply = await run("board.js", ["start", ...flags]);
    assert.deepEqual([reply.code, reply.json.board], [0, "default"]);
    assert.equal(asked.length, 4);
    assert.match(asked[2], /^POST \/v1\/boards \{"id":"default","title":"[^"]+"\}$/);
  });
});

// Spec: IMPS-3, FR-376, FR-767
test("start with --no-board opens nothing, and each refusal starts nothing", async () => {
  await withServer({ "GET /v1/status": [200, SERVING] }, async ({ flags, asked }) => {
    const none = await run("board.js", ["start", "--no-board", ...flags]);
    assert.deepEqual([none.code, none.json.ok, none.json.url], [0, true, undefined]);
    const cases = [[["--lan", "--no-board"], "RunningInOtherMode"], [["--board", "../a"], "InvalidBoardId"], [["--board", "a", "--no-board"], "InvalidConfig"]];
    for (const [args, error] of cases) {
      const reply = await run("board.js", ["start", ...args, ...flags]);
      assert.deepEqual([reply.code, reply.json.error], [1, error]);
    }
    assert.ok(asked.every((line) => line === "GET /v1/status"));
  });
  await withServer({ "GET /v1/status": [200, { state: "Ready", lan: false, url: LINK }] }, async ({ flags }) => {
    const old = await run("board.js", ["start", ...flags]);
    assert.deepEqual([old.code, old.json.error, old.stdout.includes(TOKEN)], [1, "ServerOutdated", false]);
  });
  const archived = { "GET /v1/status": [200, SERVING], "POST /v1/boards/a/open": [409, { error: "BoardArchived", message: "archived" }] };
  await withServer(archived, async ({ flags }) => {
    assert.equal((await run("board.js", ["start", "--board", "a", ...flags])).json.error, "BoardArchived");
  });
});

// Spec: FR-266, IMPS-341
test("status shows each Loaded Board with a masked link, also the link of an older Server", async () => {
  const answers = {
    "GET /v1/status": [200, { ...SERVING, url: LINK, lanUrls: [LINK] }],
    "GET /v1/boards": [200, { boards: [{ id: "a", title: "T", loaded: true, pageCount: 1 }, { id: "b", title: "U", loaded: false }] }],
    "GET /v1/boards/a/link": [200, { url: LINK, lanUrls: [LINK] }],
  };
  await withServer(answers, async ({ flags, asked }) => {
    const reply = await run("board.js", ["status", ...flags]);
    assert.ok(!reply.stdout.includes(TOKEN));
    assert.deepEqual(reply.json.boards.map((board) => [board.id, board.url]), [["a", MASKED]]);
    assert.ok(!asked.includes("GET /v1/boards/b/link"));
    assert.ok((await run("board.js", ["status", "--show-link", ...flags])).json.boards[0].url === LINK);
  });
});

// Spec: IMPS-256, IMPS-270, IMPS-347, FR-968, FR-969
test("board.js and setup.js migrate first: a newer Data Root ends both with code 7 and changes nothing", async () => {
  await withRoot(async (root) => {
    fs.writeFileSync(path.join(root, "data-version.json"), JSON.stringify({ v: 3 }));
    await withServer({}, async ({ flags }) => {
      const busy = await run("board.js", ["start", "--data", root, ...flags]);
      assert.equal(busy.json.error, "PortInUse", "another program on the port is named before any migration");
    });
    const board = await run("board.js", ["start", "--no-board", "--data", root, "--control-port", String(await freePort())]);
    assert.deepEqual([board.code, board.json.error], [7, "MigrationFailed"]);
    for (const mode of ["--check", "--lan"]) {
      const setup = await run("setup.js", [mode, "--data", root, "--forge-dir", path.join(root, "forge")]);
      assert.deepEqual([setup.code, setup.json.error, setup.json.step], [7, "MigrationFailed", "migration"]);
    }
    assert.deepEqual(fs.readdirSync(root), ["data-version.json"]);
  });
});

// Spec: IMPS-256, IMPS-539, SC-189
test("setup.js looks for the CA in lan/, after it moved the old folder there", async () => {
  await withRoot(async (root) => {
    fs.mkdirSync(path.join(root, "board"));
    for (const name of ["cert.pem", "key.pem", "ca.crt", "ca-key.pem"]) fs.writeFileSync(path.join(root, "board", name), `old ${name}`);
    const reply = await run("setup.js", ["--check", "--data", root]);
    assert.deepEqual([reply.code, reply.json.cert, reply.json.lanReady], [0, true, false]);
    assert.equal(fs.readFileSync(path.join(root, "lan", "ca.crt"), "utf8"), "old ca.crt");
  });
});

// Spec: IMPS-544, IMPS-545
test("setup.js refuses a cert-info.json of a newer version and leaves it as it is", async () => {
  await withRoot(async (root) => {
    fs.mkdirSync(path.join(root, "lan"));
    const file = path.join(root, "lan", "cert-info.json");
    fs.writeFileSync(file, "{\"v\":2}");
    const reply = await run("setup.js", ["--check", "--data", root]);
    assert.deepEqual([reply.code, reply.json.error, reply.json.step], [1, "UnsupportedDataVersion", "setup"]);
    assert.equal(fs.readFileSync(file, "utf8"), "{\"v\":2}");
  });
});

test("LAN mode without a certificate starts no Server; a wrong command gets the usage", async () => {
  await withRoot(async (root) => {
    const reply = await run("board.js", ["start", "--lan", "--data", root, "--control-port", String(await freePort())]);
    assert.deepEqual([reply.code, reply.json.error], [1, "CertMissing"]);
    assert.equal(fs.existsSync(path.join(root, "server.log")), false);
  });
  assert.deepEqual([(await run("board.js", ["dance"])).code, (await run("setup.js", [])).code], [2, 2]);
});

// Spec: IMPS-12, IMPS-13, IMPS-14, IMPS-15
test("server.js with a wrong setting or a port in use sends ServerFailed and exits with 2 or 4", async () => {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, "127.0.0.1", resolve));
  const script = path.join(SCRIPTS, "server.js");
  const cases = [
    [["--port", "80"], "InvalidConfig", 2],
    [["--port", String(taken.address().port), "--control-port", String(await freePort())], "PortInUse", 4],
  ];
  try {
    for (const [flags, reason, exitCode] of cases) {
      await withRoot(async (root) => {
        const { code, output } = await new Promise((resolve) => {
          const options = { encoding: "utf8", windowsHide: true, timeout: 15000 };
          execFile(process.execPath, [script, "--data", root, ...flags], options, (error, stdout) => {
            resolve({ code: error ? error.code : 0, output: stdout });
          });
        });
        const failed = output.trim().split("\n").map((line) => JSON.parse(line)).find((event) => event.event === "ServerFailed");
        assert.deepEqual([failed && failed.reason, code], [reason, exitCode]);
      });
    }
  } finally {
    await new Promise((resolve) => taken.close(resolve));
  }
});

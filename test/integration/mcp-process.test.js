"use strict";

// Summary: Tests of mcp.js as a child process over stdio against a fake Control API (moved from test/unit/mcp-tools.test.js, T-30).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const SCRIPTS = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts");
const { TOOLS } = require(path.join(SCRIPTS, "mcp"));
const TOKEN = "TESTtoken0123456789";
const BOARD_LINK = `http://127.0.0.1:1/b/sales/#t=${TOKEN}`;

// Summary: makeFolder shall make a temporary folder that the test removes, and return its path.
// @purity non-pure
function makeFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-process-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// Summary: startFakeControlApi shall answer the Control API on a free port: GET /v1/status, the posts of the debug log and the activity, and `routes`.
// Why: `routes` maps "METHOD /path" to a body; every reply of a Board gets `board` and `sendCount` 0, as the wrapper of the API adds them.
// @purity non-pure
async function startFakeControlApi(t, routes) {
  const requests = [];
  const server = http.createServer((incoming, response) => {
    const chunks = [];
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", () => {
      const [urlPath] = incoming.url.split("?");
      const key = `${incoming.method} ${urlPath}`;
      if (key !== "GET /v1/status" && key !== "POST /v1/debug-log") requests.push({ method: incoming.method, path: urlPath });
      const status = { controlApiVersion: 2, state: "Serving", isLanMode: false, loadedCount: 1, version: "9.9.9" };
      const activityRoute = /^POST \/v1\/boards\/[^/]+\/activity$/.test(key) ? { [key]: {} } : {};
      const all = { "GET /v1/status": status, "POST /v1/debug-log": {}, ...activityRoute, ...routes };
      const boardId = /^\/v1\/boards\/([^/]+)/.exec(urlPath);
      response.writeHead(all[key] ? 200 : 404, { "content-type": "application/json" });
      response.end(JSON.stringify({ formatVersion: 2, ...(boardId ? { board: boardId[1], sendCount: 0 } : {}), ...(all[key] || { errorCode: "UnknownRoute" }) }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { port: server.address().port, requests };
}

// Summary: runMcpProcess shall run mcp.js with `calls` on standard input until the process ends, and return the replies, the logs, and each start of the opener.
// Why: A preloaded file takes the place of `spawn`, so no browser opens, and the test sees how the opener would start.
// @purity non-pure
async function runMcpProcess(folder, port, calls) {
  const preload = path.join(folder, "preload.js");
  const spawned = path.join(fs.mkdtempSync(path.join(folder, "mcp-")), "spawned.txt");
  fs.writeFileSync(preload, [
    "const fs = require(\"fs\");",
    "require(\"child_process\").spawn = (command, args, options) => {",
    "  fs.appendFileSync(process.env.TEST_SPAWNED, JSON.stringify({ command, args, options }) + \"\\n\");",
    "  return { on: () => undefined, unref: () => undefined };",
    "};",
  ].join("\n"));
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: folder, TEST_SPAWNED: spawned };
  delete env.GRWB_OPEN_BROWSER;
  const child = spawn(process.execPath, ["--require", preload, path.join(SCRIPTS, "mcp.js"), "--control-port", String(port)], { env, windowsHide: true });
  let stdoutText = "";
  let stderrText = "";
  child.stdout.on("data", (chunk) => { stdoutText += chunk; });
  child.stderr.on("data", (chunk) => { stderrText += chunk; });
  child.stdin.end(calls.map(([method, params], i) => `${JSON.stringify({ jsonrpc: "2.0", id: i + 1, method, params })}\n`).join(""));
  const code = await new Promise((resolve) => child.on("close", resolve));
  const replies = stdoutText.trim().split("\n").map((line) => JSON.parse(line)).sort((a, b) => a.id - b.id).map((reply) => reply.result);
  const opens = fs.existsSync(spawned) ? fs.readFileSync(spawned, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { code, stdoutText, stderrText, replies, opens };
}

const OPEN_CALL = ["tools/call", { name: "open_board", arguments: { board: "sales" } }];

// Summary: runTwoOpensAndAShot shall run one MCP Server process with two open_board calls and a take_screenshot that fails.
// @purity non-pure
async function runTwoOpensAndAShot(t) {
  const folder = makeFolder(t);
  const fake = await startFakeControlApi(t, {
    "POST /v1/boards/sales/open": { id: "sales", title: "Sales", openPageCount: 0, watchers: { count: 0, names: [] }, watcherName: null, isLoadedBeforeOpen: true, lineHeight: 1.25, url: BOARD_LINK, lanUrls: [] },
    "POST /v1/boards/sales/screenshot": { path: path.join(folder, "none.png") },
  });
  const mcpRun = await runMcpProcess(folder, fake.port, [OPEN_CALL, OPEN_CALL, ["tools/call", { name: "take_screenshot", arguments: { board: "sales" } }]]);
  return { folder, fake, mcpRun };
}

// Spec: IMPS-191, FR-148
test("given open_board with no Page, when the MCP Server process opens the browser, then the link is one argument of the opener without a shell", async (t) => {
  const { mcpRun } = await runTwoOpensAndAShot(t);
  assert.equal(mcpRun.opens.length, 2);
  for (const { args, options } of mcpRun.opens) assert.deepEqual([args.filter((arg) => arg.includes(TOKEN)), options.shell], [[BOARD_LINK], false]);
});

// Spec: IMPS-298
test("given two MCP Server processes, when each opens the Board, then each process keeps one session key of its own", async (t) => {
  const { folder, fake, mcpRun } = await runTwoOpensAndAShot(t);
  const keys = mcpRun.replies.slice(0, 2).map((reply) => / --session (\S+)/.exec(reply.content[0].text)[1]);
  assert.match(keys[0], /^[0-9a-f]{8}$/);
  assert.equal(keys[1], keys[0]);
  const other = await runMcpProcess(folder, fake.port, [OPEN_CALL]);
  assert.notEqual(/ --session (\S+)/.exec(other.replies[0].content[0].text)[1], keys[0], "another process has another key");
});

// Spec: FR-537, FR-148
test("given a tool that fails, when the MCP Server process replies, then the log goes to standard error and no output holds the Board Token", async (t) => {
  const { mcpRun } = await runTwoOpensAndAShot(t);
  assert.match(mcpRun.replies[2].content[0].text, /^Internal /);
  assert.match(mcpRun.stderrText, /^\[whiteboard-mcp\] a tool failed: /);
  assert.equal((mcpRun.stdoutText + mcpRun.stderrText).includes(TOKEN), false);
});

// Spec: FR-128, FR-539
test("given the end of standard input, when the MCP Server process ends, then the exit code is 0 and the Board Server goes on", async (t) => {
  const { fake, mcpRun } = await runTwoOpensAndAShot(t);
  assert.equal(mcpRun.code, 0, "the end of standard input ends the process");
  assert.equal(fake.requests.some((request) => request.path === "/v1/stop"), false, "the Board Server goes on");
});

// Spec: IMPS-775
test("stdio accepts the unlisted end_turn tool with an invalid configuration", async (t) => {
  const { code, replies } = await runMcpProcess(makeFolder(t), 0, [
    ["initialize", { protocolVersion: "2025-06-18" }],
    ["tools/list", {}],
    ["tools/call", { name: "end_turn", arguments: {} }],
    ["tools/call", { name: "read_status", arguments: { board: "sales" } }],
  ]);
  assert.equal(code, 0);
  assert.equal(replies[0].serverInfo.name, "board-control");
  assert.equal(replies[1].tools.some(({ name }) => name === "end_turn"), false);
  assert.deepEqual(replies[2], { content: [] });
  assert.match(replies[3].content[0].text, /^InvalidConfig /);
});

// Spec: FR-129, IMPS-174, IMPS-716
// Why: A port that was free a moment ago stands for a port where nothing listens; a port below 1024 is InvalidConfig (FR-130).
test("given no Board Server, when the MCP Server process starts, then it answers initialize, tools/list, and a tool call with NoServer", async (t) => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const freePort = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const { code, replies } = await runMcpProcess(makeFolder(t), freePort, [["initialize", { protocolVersion: "2025-06-18" }], ["tools/list", {}], ["tools/call", { name: "read_status", arguments: { board: "sales" } }]]);
  assert.deepEqual([code, replies[0].serverInfo.name, replies[1].tools.length], [0, "board-control", TOOLS.length]);
  assert.equal(JSON.stringify(replies[1].tools).includes("additionalProperties"), false, "tools/list sends the listed schemas");
  assert.equal(replies[2].content[0].text, "NoServer the board is not running\nnext: call open_board to restart the board");
});

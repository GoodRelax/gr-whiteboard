"use strict";

// Summary: Helpers of the integration tests: the real server.js as a child process, a fake Page, a watch stream, and the MCP Server.
// Why: Each test gets its own temporary Data Root and its own free ports, and all of it ends and goes away after the test, also after a failure.

const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { boardFolderPaths, dataRootPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");
const { isPermittedAddress, lanAddresses } = require("../../skills/debug-board-server/scripts/lib/lan");
const { readVendorCacheFolder } = require("../vendor-cache");

const SCRIPTS = path.join(__dirname, "..", "..", "skills");
const SERVER = path.join(SCRIPTS, "debug-board-server", "scripts", "server.js");
const BOARD_CLI = path.join(SCRIPTS, "debug-board-server", "scripts", "board.js");
const SETUP = path.join(SCRIPTS, "debug-board-server", "scripts", "setup.js");
const CLIENT = path.join(SCRIPTS, "talk-on-board", "scripts", "client.js");
const MCP = path.join(SCRIPTS, "talk-on-board", "scripts", "mcp.js");
// Spec: IMPS-758
// Why: Each Board Server of the tests (also through board.js and mcp.js) takes the libraries of the Page from the cache of the
// tests, never from the internet; `node test/vendor-cache.js` fills the cache once.
process.env.GRWB_VENDOR_COPIES_FOLDER = readVendorCacheFolder();
const HOST = "127.0.0.1";
// Why: Below the dynamic range (49152 and up on Windows and macOS, 32768 and up on Linux), so no outgoing connection takes
// a port between the probe and the use, and far below 47830 to 47832 of a real Board Server.
const FIRST_PORT = 12000;
const PORT_COUNT = 20000;
const POLL_MS = 20;
const START_LIMIT_MS = 15000;
const EVENT_LIMIT_MS = 8000;
const EXIT_LIMIT_MS = 10000;
const REQUEST_LIMIT_MS = 30000;
const PROGRAM_LIMIT_MS = 30000;
// Why: Another program may take a port between the probe of freePorts and the listen of the child (check-then-act, T-12),
// so startServer tries new ports when the child ends with PortInUse; a few tries make a second loss very unlikely.
const START_TRY_COUNT = 5;
const PORT_IN_USE_EXIT_CODE = 4;
// Why: `node --test` runs the files in parallel processes, so a port is claimed by a file in this folder before the probe, and
// no other test process takes it (T-12). The claim ends with the process; a claim older than this is left from a run that died.
const PORT_CLAIM_FOLDER = path.join(os.tmpdir(), "wbi-port-claims");
const PORT_CLAIM_MAX_AGE_MS = 60 * 60 * 1000;
const claimedPorts = new Set();
// Why: Short times keep the tests fast; a test that needs other values gives its own flags, and the last one counts.
const FAST_FLAGS = Object.freeze(["--settle-ms", "200", "--tick-ms", "50", "--save-ms", "100", "--job-timeout-ms", "3000"]);
const TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TINY_PNG_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

// Section: time, folders, ports

// @purity non-pure
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Summary: until shall return the first truthy value of `check` (it may be async), or throw after `limitMs`.
// @purity non-pure
async function until(check, what, limitMs = EVENT_LIMIT_MS) {
  const deadlineMs = Date.now() + limitMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadlineMs) throw new Error(`timed out after ${limitMs} ms waiting for ${what}`);
    await delay(POLL_MS);
  }
}

// Summary: assertNoEventUntil shall wait for `barrier`, and then assert that `countUnwanted()` is 0.
// Why: A sleep shows that nothing happened only when the sleep was long enough (T-06). The barrier is a later event that
// the Server must handle after the step under test, so when the barrier has come, an unwanted event of the step would have come too.
// Why: `barrier` is a function that returns a promise, so the wait starts only after the step under test.
// @purity non-pure
async function assertNoEventUntil(barrier, countUnwanted, what) {
  await barrier();
  assert.equal(countUnwanted(), 0, what);
}

// Summary: withLimit shall settle like `promise`, or reject after `limitMs`.
// @purity non-pure
function withLimit(promise, what, limitMs) {
  let timer = null;
  const limit = new Promise((resolve, reject) => {
    // @purity non-pure
    timer = setTimeout(() => reject(new Error(`timed out after ${limitMs} ms waiting for ${what}`)), limitMs);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const cleanups = new WeakMap();

// Summary: onEnd shall run `cleanup` after the test, the last one first.
// Why: `t.after` runs its hooks in the order of their registration, and then a folder would go before the program that uses it.
// @purity non-pure
function onEnd(t, cleanup) {
  if (!cleanups.has(t)) {
    const list = [];
    cleanups.set(t, list);
    t.after(async () => {
      // @purity non-pure
      for (const run of list.reverse()) await run();
    });
  }
  cleanups.get(t).push(cleanup);
}

// Summary: tempFolder shall make a folder that goes away after the test.
// @purity non-pure
function tempFolder(t, name = "test") {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `wbi-${name}-`));
  onEnd(t, () => fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined));
  return folder;
}

// @purity non-pure
function isPortFree(port) {
  return new Promise((resolve) => {
    // @purity non-pure
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, HOST, () => probe.close(() => resolve(true)));
  });
}

// Summary: claimPort shall claim `port` for this process across all test processes, and return false when another one holds it.
// Why: The exclusive create of a file is atomic, so two processes never claim one port (check-then-act, T-12).
// @purity non-pure
function claimPort(port) {
  const claim = path.join(PORT_CLAIM_FOLDER, String(port));
  fs.mkdirSync(PORT_CLAIM_FOLDER, { recursive: true });
  try {
    fs.closeSync(fs.openSync(claim, "wx"));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const ageMs = Date.now() - fs.statSync(claim, { throwIfNoEntry: false })?.mtimeMs;
    if (!(ageMs > PORT_CLAIM_MAX_AGE_MS)) return false;
    fs.rmSync(claim, { force: true });
    return claimPort(port);
  }
  if (claimedPorts.size === 0) process.once("exit", releasePorts);
  claimedPorts.add(port);
  return true;
}

// Summary: releasePorts shall end every claim of this process.
// @purity non-pure
function releasePorts() {
  for (const port of claimedPorts) fs.rmSync(path.join(PORT_CLAIM_FOLDER, String(port)), { force: true });
  claimedPorts.clear();
}

// Summary: freePorts shall return `count` different ports on which nothing listens, each claimed for this process.
// Why: A port stays claimed until the process ends, so the files of one run never share a port; a program outside the tests may
// still take one, and startServer then starts again on new ports.
// @purity non-pure
async function freePorts(count) {
  const ports = [];
  while (ports.length < count) {
    const port = FIRST_PORT + Math.floor(Math.random() * PORT_COUNT);
    if (claimedPorts.has(port) || !claimPort(port)) continue;
    if (await isPortFree(port)) ports.push(port);
  }
  return ports;
}

// Section: HTTP

// @purity pure
function jsonOrNull(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

// Summary: request shall resolve to { status, headers, text, json } of one HTTP request to 127.0.0.1.
// Why: `body` goes out as JSON, and `rawBody` as it is. `path` goes out as written, so a test can send a wrong path.
// @purity non-pure
function request(port, method, target, { body, rawBody, headers = {}, limitMs = REQUEST_LIMIT_MS } = {}) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const data = rawBody !== undefined ? rawBody : body === undefined ? "" : JSON.stringify(body);
    const req = http.request({
      host: HOST, port, method, path: target, agent: false,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers },
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, headers: res.headers, text, json: jsonOrNull(text) });
      });
    });
    req.setTimeout(limitMs, () => req.destroy(new Error(`no reply to ${method} ${target} in ${limitMs} ms`)));
    req.on("error", reject);
    req.end(data);
  });
}

// Section: the fake Page

// Summary: openPage shall open the stream of a fake Page on one Board and return the Page.
// Why: `received` holds every stream event as { type, data } in its order; the Page answers no Job by itself.
// Why: The method `opened` waits for `streamOpened`, or throws with the status and the error code of a refusal.
// @purity non-pure
function openPage(t, { port, boardId, token, pageId, isPageVisible }) {
  const received = [];
  const answeredJobIds = new Set();
  let refusal = null;
  let isClosed = false;
  let noteClosed;
  const closed = new Promise((resolve) => { noteClosed = resolve; });
  const visible = isPageVisible === undefined ? "" : `&isPageVisible=${isPageVisible ? "1" : "0"}`;
  const target = `/b/${boardId}/api/stream?boardToken=${encodeURIComponent(token)}&pageId=${pageId}${visible}`;
  const req = http.get({ host: HOST, port, path: target, agent: false }, (res) => {
    // @purity non-pure
    // Why: The chunks after the last end of an event wait in a list and join only when a chunk ends an event, so a first event of
    // 60 MB (a Board near the size limit, SCN-522) costs one join and one split, not one split of the whole text for each chunk.
    const pendingChunks = [];
    let lastChar = "";
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      pendingChunks.push(chunk);
      const endsEvent = chunk.includes("\n\n") || (lastChar === "\n" && chunk.startsWith("\n"));
      if (chunk.length > 0) lastChar = chunk[chunk.length - 1];
      if (res.statusCode !== 200 || !endsEvent) return;
      const blocks = pendingChunks.join("").split("\n\n");
      pendingChunks.length = 0;
      pendingChunks.push(blocks.pop());
      for (const block of blocks) {
        const type = /^event: (.*)$/m.exec(block);
        const data = /^data: (.*)$/m.exec(block);
        if (type && data) received.push({ type: type[1], data: JSON.parse(data[1]) });
      }
    });
    res.on("end", () => {
      if (res.statusCode !== 200) refusal = { status: res.statusCode, json: jsonOrNull(pendingChunks.join("")) };
    });
    res.on("error", () => undefined);
    res.on("close", () => {
      isClosed = true;
      noteClosed();
    });
  });
  req.on("error", () => {
    // @purity non-pure
    isClosed = true;
    noteClosed();
  });
  onEnd(t, () => req.destroy());

  const all = (type) => received.filter((event) => event.type === type).map((event) => event.data);
  // @purity non-pure
  function waitFor(type, matches = () => true, limitMs = EVENT_LIMIT_MS) {
    return until(() => {
      if (refusal) throw new Error(`the stream of ${pageId} was refused: ${refusal.status} ${refusal.json && refusal.json.errorCode}`);
      return all(type).find(matches);
    }, `${type} on ${pageId}`, limitMs);
  }
  const post = (route, body) => request(port, "POST", `/b/${boardId}${route}`, { body: { pageId, ...body }, headers: { "x-board-token": token } });

  return Object.freeze({
    pageId,
    received,
    all,
    waitFor,
    post,
    closed,
    isClosed: () => isClosed,
    refusal: () => refusal,
    opened: () => waitFor("streamOpened"),
    refused: () => until(() => refusal, `the refusal of ${pageId}`),
    elements: (elements, editingId = null) => post("/api/elements", { elements, editingId }),
    send: () => post("/api/send", {}),
    jobs: (jobKind) => all("jobAssigned").filter((job) => jobKind === undefined || job.jobKind === jobKind),
    // Summary: takeJob shall wait for the next Job of `jobKind` that no takeJob returned before.
    // @purity non-pure
    async takeJob(jobKind, limitMs) {
      const job = await waitFor("jobAssigned", (data) => data.jobKind === jobKind && !answeredJobIds.has(data.jobId), limitMs);
      answeredJobIds.add(job.jobId);
      return job;
    },
    // Summary: answerJob shall answer the next Job of `jobKind` with `make(job)`, and return { job, reply }.
    // Why: `make` returns a list of Elements, or the whole body of a result such as { isOk: false, errorCode, failureText }.
    // @purity non-pure
    async answerJob(jobKind, make) {
      const job = await this.takeJob(jobKind);
      const made = make(job);
      const result = Array.isArray(made) ? { isOk: true, elements: made } : made;
      return { job, reply: await post("/api/job", { jobId: job.jobId, ...result }) };
    },
    close: () => req.destroy(),
  });
}

// Section: the watch stream of the Control API

// Summary: openWatch shall open one watch stream of the Control API and collect its lines as Events.
// @purity non-pure
function openWatch(t, { controlPort, boardId, watcherName, session }) {
  const events = [];
  let refusal = null;
  let isClosed = false;
  let noteClosed;
  const closed = new Promise((resolve) => { noteClosed = resolve; });
  const query = new URLSearchParams();
  if (watcherName !== undefined) query.set("watcherName", watcherName);
  if (session !== undefined) query.set("session", session);
  const text = query.toString();
  const target = `/v1/boards/${boardId}/watch${text === "" ? "" : `?${text}`}`;
  const req = http.get({ host: HOST, port: controlPort, path: target, agent: false }, (res) => {
    // @purity non-pure
    let buffer = "";
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      buffer += chunk;
      if (res.statusCode !== 200) return;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) events.push(JSON.parse(line));
    });
    res.on("end", () => {
      if (res.statusCode !== 200) refusal = { status: res.statusCode, json: jsonOrNull(buffer) };
    });
    res.on("error", () => undefined);
    res.on("close", () => {
      isClosed = true;
      noteClosed();
    });
  });
  req.on("error", () => {
    // @purity non-pure
    isClosed = true;
    noteClosed();
  });
  onEnd(t, () => req.destroy());
  return Object.freeze({
    events,
    closed,
    isClosed: () => isClosed,
    all: (name) => events.filter((event) => event.event === name),
    waitFor: (name, matches = () => true, limitMs) => until(() => events.find((event) => event.event === name && matches(event)), `${name} on the watch stream`, limitMs),
    refused: () => until(() => refusal, "the refusal of the watch stream"),
    close: () => req.destroy(),
  });
}

// Section: the Board Server

// @purity semi-pure-mutable
function readEvents(logPath) {
  let text;
  try {
    text = fs.readFileSync(logPath, "utf8");
  } catch (error) {
    return [];
  }
  // Why: The last part has no line end while the Server writes it.
  return text.split("\n").slice(0, -1).filter(Boolean).map((line) => JSON.parse(line));
}

// @purity semi-pure-mutable
function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// Summary: serverOn shall return the calls to a Board Server on known ports and a known Data Root, whoever started it.
// @purity pure
function serverOn(t, { dataRoot, port, controlPort }) {
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  let pageCount = 0;
  const events = () => readEvents(pathsOfDataRoot.serverLog);
  // Why: GET without a body, POST with one; a third value names another method.
  const control = (target, body, method) => request(controlPort, method || (body === undefined ? "GET" : "POST"), target, { body });
  const pathsOf = (boardId) => boardFolderPaths(pathsOfDataRoot.boardFolder(boardId));
  const tokenOf = (boardId) => fs.readFileSync(pathsOf(boardId).token, "utf8").trim();

  return Object.freeze({
    dataRoot, port, controlPort, pathsOfDataRoot, events, control, pathsOf, tokenOf,
    logPath: pathsOfDataRoot.serverLog,
    allEvents: (name) => events().filter((event) => event.event === name),
    waitForEvent: (name, matches = () => true, limitMs) => until(
      () => events().find((event) => event.event === name && matches(event)), `the Event ${name} in server.log`, limitMs,
    ),
    // Why: The calls of one Board, with paths below /v1/boards/<id>.
    board: (boardId) => (route, body, method) => control(`/v1/boards/${boardId}${route}`, body, method),
    // Summary: createBoard shall create a Board and load it, and return its calls.
    // @purity non-pure
    async createBoard(boardId, title = boardId) {
      const created = await control("/v1/boards", { id: boardId, title });
      if (created.status !== 201) throw new Error(`create ${boardId}: ${created.status} ${created.text}`);
      return this.openBoard(boardId);
    },
    // @purity non-pure
    async openBoard(boardId, body = {}) {
      const opened = await control(`/v1/boards/${boardId}/open`, body);
      if (opened.status !== 200) throw new Error(`open ${boardId}: ${opened.status} ${opened.text}`);
      return this.board(boardId);
    },
    // Summary: page shall open a fake Page on a Loaded Board and wait for its first event.
    // @purity non-pure
    async page(boardId, options = {}) {
      const page = this.pageWithoutWait(boardId, options);
      await page.opened();
      return page;
    },
    // @purity non-pure
    pageWithoutWait(boardId, { pageId, token, isPageVisible } = {}) {
      pageCount += 1;
      const name = pageId || `page-test-${String(pageCount).padStart(4, "0")}`;
      return openPage(t, { port, boardId, token: token === undefined ? tokenOf(boardId) : token, pageId: name, isPageVisible });
    },
    watch: (boardId, options = {}) => openWatch(t, { controlPort, boardId, ...options }),
  });
}

// Summary: startProgram shall start a Node program and collect what it prints.
// Why: `output.code` is null while it runs, and the signal name after a kill.
// @purity non-pure
function startProgram(t, file, args = [], { env = {}, cwd } = {}) {
  const child = spawn(process.execPath, [file, ...args], { env: { ...process.env, ...env }, cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const output = { stdout: "", stderr: "", code: null };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output.stdout += chunk; });
  child.stderr.on("data", (chunk) => { output.stderr += chunk; });
  child.stdin.on("error", () => undefined);
  const exited = new Promise((resolve) => {
    // @purity non-pure
    child.on("close", (code, signal) => {
      output.code = code === null ? signal : code;
      resolve(output.code);
    });
  });
  onEnd(t, () => {
    // @purity non-pure
    if (output.code === null) child.kill("SIGKILL");
    return withLimit(exited, "the end of a program", EXIT_LIMIT_MS);
  });
  return Object.freeze({ child, output, exited, kill: () => child.kill("SIGKILL") });
}

// Summary: runProgram shall run a Node program to its end and return { code, stdout, stderr, json }; `json` is its last output line.
// @purity non-pure
async function runProgram(t, file, args = [], { input = "", limitMs = PROGRAM_LIMIT_MS, ...options } = {}) {
  const program = startProgram(t, file, args, options);
  program.child.stdin.end(input);
  await withLimit(program.exited, `the end of ${path.basename(file)}`, limitMs);
  return { ...program.output, json: jsonOrNull(program.output.stdout.trim().split("\n").pop()) };
}

// Summary: launchServer shall start server.js and return at once, also when the start will fail.
// @purity non-pure
async function launchServer(t, { dataRoot = tempFolder(t, "data"), port, controlPort, flags = [] } = {}) {
  const [freePort, freeControlPort, caPort, lanPort] = await freePorts(4);
  const ports = { port: port || freePort, controlPort: controlPort || freeControlPort };
  const calls = serverOn(t, { dataRoot, ...ports });
  // Why: The ports of LAN mode are free ports too, so a test that starts LAN mode meets no whiteboard of the user (R-315).
  const program = startProgram(t, SERVER, [
    "--data-root", dataRoot, "--port", String(ports.port), "--control-port", String(ports.controlPort), "--ca-port", String(caPort), "--lan-port", String(lanPort),
    "--screenshot-dir", path.join(dataRoot, "screenshots"), ...FAST_FLAGS, ...flags,
  ]);
  program.child.stdin.end();
  return Object.freeze({
    ...calls,
    ...program,
    caPort,
    lanPort,
    // Summary: stop shall end the Server with POST /v1/stop and return the exit code.
    // @purity non-pure
    async stop() {
      await request(ports.controlPort, "POST", "/v1/stop");
      return withLimit(program.exited, "the end of the Server", EXIT_LIMIT_MS);
    },
    waitForExit: (limitMs = EXIT_LIMIT_MS) => withLimit(program.exited, "the end of the Server", limitMs),
  });
}

// Summary: startServer shall start server.js and wait until it listens; it throws when the start fails.
// Why: The first Event line on standard output belongs to this process; server.log may still hold the lines of an earlier run.
// Why: When this helper picked the ports and the child ends with PortInUse, another program took a port after the probe (T-12),
// so the start runs again on new ports, at most START_TRY_COUNT times. Ports that the test gives are never changed.
// @purity non-pure
async function startServer(t, options = {}) {
  const isPortPicked = options.port === undefined && options.controlPort === undefined;
  const dataRoot = options.dataRoot || tempFolder(t, "data");
  for (let tryNumber = 1; ; tryNumber += 1) {
    const server = await launchServer(t, { ...options, dataRoot });
    const printed = () => server.output.stdout.split("\n").slice(0, -1).map(jsonOrNull).filter(Boolean);
    const startOutcome = await until(() => {
      const failed = printed().find((event) => event.event === "ServerFailed");
      if (failed || server.output.code !== null) return { isStarted: false, failedReason: failed ? failed.reason : null };
      return printed().some((event) => event.event === "ServerStarted") ? { isStarted: true } : null;
    }, "ServerStarted", START_LIMIT_MS);
    if (startOutcome.isStarted) return server;
    const isPortTaken = startOutcome.failedReason === "PortInUse" || server.output.code === PORT_IN_USE_EXIT_CODE;
    if (!isPortPicked || !isPortTaken || tryNumber >= START_TRY_COUNT) {
      throw new Error(`the Server did not start: ${server.output.stdout} ${server.output.stderr}`);
    }
    await server.waitForExit();
  }
}

// Summary: prepareJobTimeoutBarrier shall load a spare Board with one Page that answers no Job, and return the barrier.
// Why: The barrier posts a Screenshot to the spare Board and resolves when the Server replies 504 JobTimeout, so the
// Server's own JobTimer has run jobTimeoutMs since the barrier began; a test reads time from the Server and not from a sleep (T-07).
// @purity non-pure
async function prepareJobTimeoutBarrier(server, boardId = "spare-job-timer") {
  const spareBoard = await server.createBoard(boardId);
  await server.page(boardId);
  // @purity non-pure
  return async function waitPastJobTimeout() {
    const shot = await spareBoard("/screenshot", {});
    assert.deepEqual([shot.status, shot.json.errorCode], [504, "JobTimeout"], "the barrier Job ends by the JobTimer of the Server");
  };
}

// Section: a fake Control API

// Summary: startFakeControl shall listen on a free port, keep each request, and answer with `reply(request)`.
// Why: `reply` returns the JSON body; a body with `status` in `{status, json}` form sets the status too.
// @purity non-pure
async function startFakeControl(t, reply) {
  const requests = [];
  const server = http.createServer((req, res) => {
    // @purity non-pure
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const seen = { method: req.method, target: req.url, body: jsonOrNull(raw) };
      requests.push(seen);
      const made = reply(seen);
      const { status, json } = made && made.json !== undefined ? made : { status: 200, json: made };
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((resolve) => server.listen(0, HOST, resolve));
  onEnd(t, () => {
    // @purity non-pure
    server.closeAllConnections();
    server.close();
  });
  return Object.freeze({ port: server.address().port, requests });
}

// Section: the MCP Server

// @purity pure
function textOf(result) {
  return result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

// Summary: startMcp shall start mcp.js with its own Data Root and free ports, and return a JSON-RPC client and the calls to its Board Server.
// Why: The Board Server of a tool call is a detached process, so the cleanup stops it through its Control API, and by its pid when that fails.
// @purity non-pure
async function startMcp(t, { dataRoot = tempFolder(t, "mcp"), port, controlPort, env = {}, args = [] } = {}) {
  const [freePort, freeControlPort] = await freePorts(2);
  const ports = { port: port || freePort, controlPort: controlPort || freeControlPort };
  const server = serverOn(t, { dataRoot, ...ports });
  onEnd(t, () => stopDetachedServer(server));
  const program = startProgram(t, MCP, args, {
    env: {
      CLAUDE_PLUGIN_DATA: dataRoot, GRWB_OPEN_BROWSER: "0", GRWB_CONTROL_PORT: String(ports.controlPort), GRWB_BOARD_PORT: String(ports.port),
      GRWB_DATA_ROOT: "", GRWB_IDLE_UNLOAD: "", GRWB_IDLE_UNLOAD_MS: "", GRWB_DATA_DIR: "", GRWB_IDLE_STOP_MIN: "", GRWB_IDLE_STOP_MS: "", ...env,
    },
  });
  let nextId = 1;
  const lines = () => program.output.stdout.split("\n").slice(0, -1);

  // @purity non-pure
  async function rpc(method, params) {
    const id = nextId;
    nextId += 1;
    program.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return until(() => {
      if (program.output.code !== null) throw new Error(`the MCP Server ended: ${program.output.stderr}`);
      return lines().map(jsonOrNull).find((message) => message && message.id === id);
    }, `the reply to ${method}`, 60000);
  }
  // @purity non-pure
  async function tool(name, toolArgs = {}) {
    const reply = await rpc("tools/call", { name, arguments: toolArgs });
    if (reply.error) throw new Error(`${name}: ${JSON.stringify(reply.error)}`);
    return { isError: reply.result.isError === true, text: textOf(reply.result), content: reply.result.content };
  }
  return Object.freeze({
    ...program, server, rpc, tool, lines,
    // Summary: end shall close the standard input and return the exit code.
    // @purity non-pure
    end() {
      program.child.stdin.end();
      return withLimit(program.exited, "the end of the MCP Server", EXIT_LIMIT_MS);
    },
  });
}

// Summary: noticesOf shall return the texts for the user in the reply of a tool.
// @purity pure
function noticesOf(text) {
  const start = "notice: tell the user: ";
  return text.split("\n").filter((line) => line.startsWith(start)).map((line) => JSON.parse(line.slice(start.length)));
}

// Summary: stopDetachedServer shall end a Board Server that the test did not start itself.
// @purity non-pure
async function stopDetachedServer(server) {
  const lockPath = path.join(server.dataRoot, "server.lock");
  if (!fs.existsSync(lockPath)) return;
  // Why: A test may put a file of the user there, and then no Server runs.
  const lock = jsonOrNull(fs.readFileSync(lockPath, "utf8"));
  if (lock === null) return;
  const { pid } = lock;
  await request(server.controlPort, "POST", "/v1/stop", { limitMs: 2000 }).catch(() => undefined);
  // Why: A second start that waits for the lock can take it at once, so the pid tells the end of this Board Server.
  const holdsLock = () => fs.existsSync(lockPath) && jsonOrNull(fs.readFileSync(lockPath, "utf8"))?.pid === pid;
  await until(() => !holdsLock(), "the end of the Board Server", 5000).catch(() => {
    // @purity non-pure
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      // Why: The process has ended by itself.
    }
  });
}

// Section: LAN mode

// Summary: writeLanFiles shall write a self-signed certificate for localhost, 127.0.0.1, and `addresses` into `lan/` of the Data Root as
// the server certificate and as the CA, and return true; it returns false when node-forge is not in the skill folder.
// Why: One RSA key of 2048 bits is quick; the Board Server reads `cert.pem`, `key.pem`, and `ca.crt` at the start of LAN mode.
// Why: `addresses` defaults to the LAN addresses of this computer inside the networks of FR-155, as setup.js names them (FR-860), so
// the Board Server offers a link on each of them (FR-859).
// @purity non-pure
function writeLanFiles(dataRoot, { notAfterMs = Date.UTC(2035, 0, 1), addresses = permittedLanAddresses() } = {}) {
  let forge;
  try {
    forge = require(require.resolve("node-forge", { paths: [path.join(__dirname, "..", "..", "skills", "debug-board-server")] }));
  } catch {
    return false;
  }
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const forgeKey = forge.pki.privateKeyFromPem(keyPem);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.UTC(2026, 0, 1));
  cert.validity.notAfter = new Date(notAfterMs);
  cert.setSubject([{ name: "commonName", value: "localhost" }]);
  cert.setIssuer([{ name: "commonName", value: "localhost" }]);
  const altNames = [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }, ...addresses.map((ip) => ({ type: 7, ip }))];
  cert.setExtensions([{ name: "subjectAltName", altNames }]);
  cert.sign(forgeKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(cert);
  const lan = dataRootPaths(dataRoot).lan;
  fs.mkdirSync(path.dirname(lan.cert), { recursive: true });
  fs.writeFileSync(lan.cert, certPem);
  fs.writeFileSync(lan.key, keyPem);
  fs.writeFileSync(lan.ca, certPem);
  return true;
}

// Summary: permittedLanAddresses shall return the LAN addresses of this computer inside the networks of FR-155.
// @purity semi-pure-mutable
function permittedLanAddresses() {
  return lanAddresses(os.networkInterfaces()).filter(isPermittedAddress);
}

// Summary: httpsStatusOf shall resolve to the status of GET `target` over https on `host` (default 127.0.0.1), or to the code of the error.
// Why: The certificate of the test is self-signed, so the check of the chain is off for this request only.
// @purity non-pure
function httpsStatusOf(port, target, host = HOST) {
  return new Promise((resolve) => {
    const req = require("https").get({ host, port, path: target, agent: false, rejectUnauthorized: false }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", (error) => resolve(error.code || "Error"));
  });
}

// Section: Elements

// Summary: element shall return a rectangle Element in the form that a Page posts; `extra` wins.
// @purity semi-pure-mutable
function element(id, extra = {}) {
  return {
    id, type: "rectangle", version: 1, versionNonce: 11, isDeleted: false, x: 0, y: 0, width: 160, height: 80, angle: 0,
    updated: Date.now(), strokeColor: "#1971c2", backgroundColor: "transparent", ...extra,
  };
}

// @purity semi-pure-mutable
function textElement(id, text, extra = {}) {
  return element(id, { type: "text", text, originalText: text, containerId: null, x: 50, y: 60, width: 80, height: 25, ...extra });
}

// Summary: answerElement shall return the Text Item that a Page makes for an Answer Job.
// Why: The Server takes only Elements with the mark of an Answer from such a Job.
// @purity semi-pure-mutable
function answerElement(id, job, extra = {}) {
  return textElement(id, job.text, { x: job.x, y: job.y, customData: { grwbKind: "answer" }, ...extra });
}

module.exports = {
  BOARD_CLI, CLIENT, MCP, SERVER, SETUP, TINY_PNG_BASE64, TINY_PNG_URL,
  answerElement, assertNoEventUntil, delay, element, freePorts, httpsStatusOf, prepareJobTimeoutBarrier, launchServer, noticesOf, onEnd, openPage, openWatch, readEvents, readJson, request, runProgram, serverOn, startFakeControl,
  startMcp, startProgram, startServer, stopDetachedServer, tempFolder, textElement, textOf, until, withLimit, writeLanFiles, permittedLanAddresses,
};

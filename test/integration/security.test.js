"use strict";

// Summary: Integration tests of the safety of the two APIs: Board Token, Origin, Host, limits, and what may reach the log.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const net = require("net");
const os = require("os");
const {
  BOARD_CLI, TINY_PNG_URL, element, httpsStatusOf, onEnd, readJson, request, runProgram, startServer, tempFolder, textElement, until, withLimit, writeLanFiles,
} = require("./board-server-fixtures");
const { lanAddresses } = require("../../skills/debug-board-server/scripts/lib/lan");

const MB = 1024 * 1024;
const CONNECT_LIMIT_MS = 2000;
const CLOSE_LIMIT_MS = 5000;
// Spec: IMPS-597
const WAITING_LIMIT_CHARS = 64 * MB;
const LARGE_TEXT_CHARS = 6 * MB;
// Why: The system keeps some tens of MB in buffers of its own before the data waits in the Server.
const MAX_LARGE_POSTS = 60;
const TAIL_CHARS = 4096;
const NEW_PNG = Object.freeze({ id: "image0001abcd", mimeType: "image/png", dataURL: TINY_PNG_URL, created: 5 });

// Summary: canConnect shall resolve to true when a program listens on the address and the port.
function canConnect(address, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: address, port });
    const end = (isOpen) => {
      socket.destroy();
      resolve(isOpen);
    };
    socket.setTimeout(CONNECT_LIMIT_MS, () => end(false));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });
}

// Summary: stateOf shall return what a refused request must not change.
async function stateOf(server, boardId) {
  const { json: status } = await server.board(boardId)("/status");
  const { json: board } = await server.board(boardId)("/board");
  const { sendCount, isAutoSendOn, unsentChangeCount, openPageCount, queueLength } = status;
  return { items: board.items, sendCount, isAutoSendOn, unsentChangeCount, openPageCount, queueLength };
}

// Spec: SC-040, FR-857, IMPS-421
test("SC-040: A request without the Board Token", async (t) => {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  const leader = await server.page("default");
  await leader.elements([textElement("hello1", "hello")]);
  await leader.waitFor("sendStatusChanged", (data) => data.unsentChangeCount === 1);
  const answered = board("/answer", { text: "hi" });
  const job = await leader.takeJob("answer");
  const before = await stateOf(server, "default");

  const posts = [
    ["/api/elements", { elements: [textElement("stranger1", "strange")] }],
    ["/api/files", { files: [NEW_PNG] }],
    ["/api/send", {}],
    ["/api/auto-send", { isAutoSendOn: true }],
    ["/api/job", { jobId: job.jobId, isOk: true, elements: [textElement("stranger2", "strange")] }],
    ["/api/visibility", { isPageVisible: false }],
    ["/api/activity", {}],
  ];
  for (const headers of [{}, { "x-board-token": "wrong" }]) {
    for (const [route, body] of posts) {
      const reply = await request(server.port, "POST", `/b/default${route}`, { body: { pageId: leader.pageId, ...body }, headers });
      assert.deepEqual([reply.status, reply.json.errorCode], [403, "InvalidToken"], `${route} ${JSON.stringify(headers)}`);
    }
  }
  for (const query of ["pageId=page-strange", "boardToken=wrong&pageId=page-strange"]) {
    const reply = await request(server.port, "GET", `/b/default/api/stream?${query}`);
    assert.deepEqual([reply.status, reply.json.errorCode], [403, "InvalidToken"], query);
  }

  assert.deepEqual(await stateOf(server, "default"), before);
  assert.equal(leader.isClosed(), false);
  const later = await server.page("default");
  assert.deepEqual((await later.opened()).files, []);
  const answer = textElement("answer1", "hi", { x: job.x, y: job.y, customData: { grwbKind: "answer" } });
  assert.equal((await leader.post("/api/job", { jobId: job.jobId, isOk: true, elements: [answer] })).status, 200);
  assert.deepEqual((await answered).json.ids, ["answer1"]);
});

// Spec: SCN-412, FR-997, IMPS-552
test("SCN-412: A body above the limit", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const headers = { "x-board-token": server.tokenOf("default") };
  const before = await stateOf(server, "default");
  for (const [sizeMb, route] of [[9, "/api/elements"], [33, "/api/job"], [41, "/api/files"]]) {
    const reply = await request(server.port, "POST", `/b/default${route}`, { rawBody: Buffer.alloc(sizeMb * MB, " "), headers });
    assert.deepEqual([reply.status, reply.json.errorCode], [413, "TooLarge"], route);
  }
  assert.deepEqual(await stateOf(server, "default"), before);
});

// Spec: SCN-433, FR-990, IMPS-62
test("SCN-433: A request which no list holds", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const headers = { "x-board-token": server.tokenOf("default") };
  for (const [port, method, target] of [
    [server.port, "GET", "/b/default/api/nothing"], [server.port, "PUT", "/b/default/api/send"], [server.controlPort, "GET", "/v1/nothing"],
  ]) {
    const reply = await request(port, method, target, { headers });
    assert.deepEqual([reply.status, reply.json.errorCode], [404, "UnknownRoute"], `${method} ${target}`);
  }
});

// Spec: SC-041, FR-048, IMPS-422
test("SC-041: Another web site", async (t) => {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  const token = server.tokenOf("default");
  const body = { pageId: "page-strange", elements: [textElement("stranger1", "strange")] };
  const foreign = await request(server.port, "POST", "/b/default/api/elements", { body, headers: { "x-board-token": token, origin: "https://evil.example" } });
  assert.deepEqual([foreign.status, foreign.json.errorCode], [403, "InvalidOrigin"]);
  assert.deepEqual((await board("/board")).json.items, []);
  const own = await request(server.port, "POST", "/b/default/api/elements", { body, headers: { "x-board-token": token, origin: `http://127.0.0.1:${server.port}` } });
  assert.equal(own.status, 200);
});

// Summary: strangerHeadersOf shall return the headers of a web page or of another host name for the Control API of the Server.
function strangerHeadersOf(server) {
  return [
    { origin: "https://evil.example" }, { origin: `http://127.0.0.1:${server.port}` }, { "sec-fetch-site": "cross-site" },
    { host: `evil.example:${server.controlPort}` },
  ];
}

// Spec: SCN-326, UC-10.RJ1, FR-864, IMPS-425
test("SCN-326: A web page or another host name at the Control API", async (t) => {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  for (const headers of strangerHeadersOf(server)) {
    const posted = await request(server.controlPort, "POST", "/v1/boards/default/answer", { body: { text: "hi" }, headers });
    assert.deepEqual([posted.status, posted.json.errorCode], [403, "NotLocal"], JSON.stringify(headers));
  }
  assert.equal((await board("/status")).json.queueLength, 0);
});

// Spec: SCN-486, GL-10, FR-864, IMPS-425
test("SCN-486: A browser request to the Control API", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  for (const headers of strangerHeadersOf(server)) {
    const read = await request(server.controlPort, "GET", "/v1/status", { headers });
    assert.deepEqual([read.status, read.json.errorCode], [403, "NotLocal"], JSON.stringify(headers));
  }
  assert.equal((await request(server.controlPort, "GET", "/v1/status", { headers: { host: `localhost:${server.controlPort}` } })).status, 200);
});

// Spec: SCN-327, UC-10.RJ1, FR-049, IMPS-424
test("SCN-327: The Control API listens on the local computer only - local mode", async (t) => {
  const [address] = lanAddresses(os.networkInterfaces());
  if (address === undefined) return t.skip("this computer has no LAN address");
  const server = await startServer(t);
  await server.createBoard("default");
  assert.equal(await canConnect(address, server.controlPort), false);
  assert.equal((await server.control("/v1/status")).status, 200);
  return undefined;
});

// Spec: SCN-327, UC-10.RJ1, FR-049, IMPS-424, ADR-57
// Why: LAN mode opens only `--lan-port` and `--ca-port` on all addresses; the Control API stays on 127.0.0.1, and the LAN port has no
// route of the Control API (review N No 3).
test("SCN-327: The Control API listens on the local computer only - LAN mode on", async (t) => {
  const [address] = lanAddresses(os.networkInterfaces());
  if (address === undefined) return t.skip("this computer has no LAN address");
  const dataRoot = tempFolder(t, "lan");
  if (!writeLanFiles(dataRoot)) return t.skip("needs node-forge in the skill folder");
  const server = await startServer(t, { dataRoot });
  await server.createBoard("default");
  const started = await server.control("/v1/start-lan-mode", {});
  assert.equal(started.status, 200, started.text);
  assert.equal(await canConnect(address, server.controlPort), false);
  assert.equal(await httpsStatusOf(server.lanPort, "/v1/status", address), 404, "the LAN port has no route of the Control API");
  assert.equal((await server.control("/v1/status")).status, 200);
  return undefined;
});

// Spec: SCN-328, UC-1.OK, FR-044
test("SCN-328: The Page of a local Board Server stays on the local computer", async (t) => {
  const [address] = lanAddresses(os.networkInterfaces());
  if (address === undefined) return t.skip("this computer has no LAN address");
  const server = await startServer(t);
  await server.createBoard("default");
  assert.equal(await canConnect(address, server.port), false);
  assert.equal((await request(server.port, "GET", "/b/default/")).status, 200);
  return undefined;
});

// Spec: SCN-329, FR-863, NFR-011, NFR-014, NFR-24
test("SCN-329: The Content Security Policy of the Page", async (t) => {
  const server = await startServer(t);
  // Why: The Page waits for the libraries of the Page (503 PageLibrariesUnavailable before, IMPS-760); the open of a Board
  // waits for them (IMPS-759), so the GET below meets the Page and its policy without a sleep.
  await server.createBoard("default");
  const page = await request(server.port, "GET", "/b/default/");
  const policy = new Map(page.headers["content-security-policy"].split("; ").map((part) => [part.split(" ")[0], part.split(" ").slice(1)]));
  const [own, hash, ...others] = policy.get("script-src");
  assert.deepEqual([own, others], ["'self'", []]);
  assert.match(hash, /^'sha256-[A-Za-z0-9+/]{43}='$/);
  assert.deepEqual(policy.get("connect-src"), ["'self'"]);
  assert.doesNotMatch(page.headers["content-security-policy"], /esm\.sh/);
  assert.doesNotMatch(page.headers["content-security-policy"], /unsafe-eval/);
});

// Spec: SC-151, FR-045, FR-857, FR-858
test("SC-151: A Board Token opens one Board only", async (t) => {
  const server = await startServer(t);
  await server.createBoard("a");
  await server.createBoard("b");
  const tokens = [server.tokenOf("a"), server.tokenOf("b")];
  assert.notEqual(tokens[0], tokens[1]);
  for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{24}$/);
  const refusal = await server.pageWithoutWait("b", { token: tokens[0] }).refused();
  assert.deepEqual([refusal.status, refusal.json.errorCode], [403, "InvalidToken"]);
});

// Spec: SC-182, FR-754, IMPS-334, IMPS-335
test("SC-182: A wrong Board Token tells nothing", async (t) => {
  const server = await startServer(t);
  await server.createBoard("loaded");
  for (const id of ["unloaded", "archived"]) await server.control("/v1/boards", { id, title: id });
  assert.equal((await server.board("archived")("/archive", {})).status, 200);
  const replies = [];
  for (const id of ["loaded", "unloaded", "archived", "unknown"]) {
    const { status, text, headers } = await request(server.port, "GET", `/b/${id}/api/stream?boardToken=wrong&pageId=page-strange`);
    const { date, ...rest } = headers;
    replies.push({ status, text, headers: rest });
  }
  assert.equal(replies[0].status, 403);
  for (const reply of replies) assert.deepEqual(reply, replies[0]);
});

// Summary: stoppedServerAfterSendAndAnswer shall run a Server where a Page of "default" sends "hello", the Agent answers "hi", and a stream of "default" is asked with the Board Token of "hiring"; it stops the Server and returns what the steps gave.
async function stoppedServerAfterSendAndAnswer(t) {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  await server.createBoard("hiring");
  const tokens = [server.tokenOf("default"), server.tokenOf("hiring")];
  const page = await server.page("default");
  await page.elements([textElement("hello1", "hello")]);
  const sent = await page.send();
  const answered = board("/answer", { text: "hi" });
  await page.answerJob("answer", (job) => [textElement("answer1", "hi", { x: job.x, y: job.y, customData: { grwbKind: "answer" } })]);
  assert.equal((await answered).status, 200);
  const refusal = await request(server.port, "GET", `/b/default/api/stream?boardToken=${tokens[1]}&pageId=page-strange`);
  const status = await server.control("/v1/status");
  assert.equal(await server.stop(), 0);
  return { server, tokens, sent, refusal, status };
}

// Spec: SC-042, UC-10.RJ1, NFR-005
test("SC-042: Board Token not in the log", async (t) => {
  const { server, tokens, refusal } = await stoppedServerAfterSendAndAnswer(t);
  assert.deepEqual([refusal.status, refusal.json.errorCode], [403, "InvalidToken"]);
  const printed = [server.output.stdout, server.output.stderr, JSON.stringify(server.events()), refusal.text].join("\n");
  for (const token of tokens) assert.equal(printed.includes(token), false);
});

// Spec: SCN-446, GL-4, NFR-006, IMPS-543, IMPS-568
test("SCN-446: The version of Events and replies", async (t) => {
  const { server, sent, status } = await stoppedServerAfterSendAndAnswer(t);
  assert.deepEqual([sent.json.formatVersion, status.json.formatVersion], [2, 2]);
  const events = server.events();
  assert.ok(events.length > 0);
  assert.deepEqual(events.filter((event) => event.formatVersion !== 2), []);
});

// Spec: FR-867
test("no path of the Board API replies with an SVG image", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const page = await server.page("default");
  await page.post("/api/files", { files: [NEW_PNG] });
  await page.elements([element("box")]);
  const targets = [
    `/b/default/api/files/${NEW_PNG.id}.svg`, `/${NEW_PNG.id}.svg`, "/", "/index.html", "/app.js", "/favicon.ico", "/ca.crt", "/b/default/",
    "/page/scene-import.mjs",
  ];
  for (const target of targets) {
    const reply = await request(server.port, "GET", target);
    assert.doesNotMatch(String(reply.headers["content-type"]), /svg/, target);
  }
});

// Summary: startServerWithBox shall start a Server whose Board "default" holds the rectangle "box" from an open Page.
async function startServerWithBox(t) {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  const page = await server.page("default");
  await page.elements([element("box")]);
  return { server, board, page };
}

// Summary: assertEachRefusedBesideGood shall send each bad Element with a good new rectangle, check that only the bad one is refused with its reason, and check that the Board holds "box" and the good rectangles.
async function assertEachRefusedBesideGood(board, page, cases) {
  for (const [index, [bad, reason]] of cases.entries()) {
    const { json } = await page.elements([bad, element(`ok${index}`)]);
    assert.deepEqual([json.changedElementCount, json.refusedElements.map((each) => each.reason)], [1, [reason]], reason);
  }
  const good = ["box", ...cases.map((each, index) => `ok${index}`)].sort();
  const { json } = await board("/board");
  assert.deepEqual(json.items.map((item) => item.id).sort(), good);
  assert.equal(json.items.find((item) => item.id === "box").type, "rectangle");
}

// Spec: SCN-275, UC-10.OK, IMPS-27, FR-026
test("SCN-275: An Element which breaks the form", async (t) => {
  const { board, page } = await startServerWithBox(t);
  const without = (key) => Object.fromEntries(Object.entries(element("bad1")).filter(([name]) => name !== key));
  await assertEachRefusedBesideGood(board, page, [
    [without("id"), "id"], [element("i".repeat(65)), "id"], [without("type"), "type"],
    [element("new1", { version: "3" }), "version"], [without("versionNonce"), "versionNonce"],
  ]);
});

// Spec: SCN-477, GL-1, FR-1045, FR-1048, IMPS-27, IMPS-596, IMPS-629, FR-1011, FR-1012, IMPS-31, IMPS-32
test("SCN-477: An Element which the Board Server leaves out", async (t) => {
  const { board, page } = await startServerWithBox(t);
  const points = Array.from({ length: 50001 }, (each, index) => [index, 0]);
  await assertEachRefusedBesideGood(board, page, [
    [element("new1", { type: "embeddable" }), "type"], [element("new1", { type: "iframe" }), "type"], [element("new1", { type: "spaceship" }), "type"],
    [element("box", { type: "ellipse", version: 2 }), "type"], [element("new1", { type: "line", points }), "points"],
    [element("new1", { x: 1e10 }), "x"], [5, "element"],
  ]);
});

// Spec: SCN-478, GL-1, FR-1046, FR-1047
test("SCN-478: What a new Element of a Page loses", async (t) => {
  const { server, page } = await startServerWithBox(t);
  await page.send();
  await page.elements([element("linked", { link: "https://example.com/", customData: { grwbKind: "claudeItem" } })]);
  await page.send();
  const opened = await (await server.page("default")).opened();
  const linked = opened.elements.find((each) => each.id === "linked");
  assert.deepEqual([linked.link, linked.customData.grwbKind], [null, undefined]);
  const { boardChanges } = server.allEvents("MessagesSent").at(-1);
  assert.deepEqual(boardChanges.map((change) => [change.id, change.changeKind]), [["linked", "added"]]);
});

// Spec: SC-181, FR-289, FR-868, FR-869, IMPS-352, IMPS-353
test("SC-181: A page cannot write text into the log", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const page = await server.page("default");
  await page.post("/api/activity", { debugEvents: [{ event: "send", count: 3, note: "secret words" }, { event: "secret words" }] });
  const text = fs.readFileSync(server.pathsOfDataRoot.debugLog, "utf8");
  assert.deepEqual(text.trim().split("\n").map((line) => JSON.parse(line)).map(({ event, component, count }) => [event, component, count]), [["send", "page", 3]]);
  assert.equal(text.includes("secret words"), false);
  assert.equal(server.events().some((event) => event.event === "send"), false);
  assert.doesNotMatch(server.output.stdout, /"event":"send"/);
});

// Spec: SC-174, FR-266, FR-267
test("SC-174: The link stays hidden", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const token = server.tokenOf("default");
  const ports = ["--control-port", String(server.controlPort)];
  for (const args of [["start", ...ports], ["status", ...ports]]) {
    const { stdout, stderr } = await runProgram(t, BOARD_CLI, args);
    assert.match(stdout, /#t=\*\*\*/, args[0]);
    assert.equal(`${stdout}${stderr}`.includes(token), false, args[0]);
  }
  const shown = await runProgram(t, BOARD_CLI, ["status", "--shows-link", ...ports]);
  assert.equal(shown.stdout.includes(`#t=${token}`), true);
});

// Spec: SCN-243, FR-083, FR-453
test("SCN-243: A picture which the Board Server refuses", async (t) => {
  const server = await startServer(t);
  await server.createBoard("default");
  const page = await server.page("default");
  const other = await server.page("default");
  const pictures = [
    { ...NEW_PNG, id: "picture-bmp", mimeType: "image/bmp", dataURL: "data:image/bmp;base64,Qk0=" },
    { ...NEW_PNG, id: "picture-svg", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+" },
    { ...NEW_PNG, id: "picture-gif", dataURL: "data:image/gif;base64,R0lGODlh" },
    { ...NEW_PNG, id: "picture-large", dataURL: `data:image/png;base64,${"A".repeat(9 * MB)}` },
  ];
  for (const picture of pictures) {
    const { json } = await page.post("/api/files", { files: [picture] });
    assert.deepEqual([json.addedFileCount, json.refusedFiles.map((each) => each.fileId)], [0, [picture.id]]);
    await server.waitForEvent("FileRefused", (event) => event.fileId === picture.id);
  }
  assert.equal((await page.post("/api/files", { files: [NEW_PNG] })).json.addedFileCount, 1);
  assert.deepEqual((await other.waitFor("filesAdded")).files, [NEW_PNG]);
  assert.equal(other.all("filesAdded").length, 1);
});

// Spec: SCN-479, FR-1049, IMPS-596
test("SCN-479: A full Board", async (t) => {
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.control("/v1/boards", { id: "full", title: "full" });
  const many = Array.from({ length: 49999 }, (each, index) => ({ id: `e${index}`, type: "rectangle", version: 1, versionNonce: 1, x: index, y: 0, width: 1, height: 1 }));
  fs.writeFileSync(server.pathsOf("full").board, JSON.stringify({ formatVersion: 1, elements: [...many, textElement("text1", "old words")] }));
  await server.openBoard("full");
  const page = await server.page("full");
  const refused = await page.elements([textElement("text2", "one more")]);
  assert.deepEqual(refused.json, { formatVersion: 2, changedElementCount: 0, refusedElements: [{ id: "text2", reason: "boardFull" }] });
  assert.equal((await page.elements([textElement("text1", "other words", { version: 2 })])).json.changedElementCount, 1);
  assert.equal((await server.board("full")("/close", {})).status, 200);
  const saved = readJson(server.pathsOf("full").board).elements;
  assert.deepEqual([saved.length, saved.find((each) => each.id === "text1").text], [50000, "other words"]);
});

// Summary: rawStream shall open the event stream of a Page on a plain socket, and keep only the last characters of it.
// Why: A plain socket can stop reading, and it reads many MB without taking them apart.
function rawStream(t, server, boardId, pageId) {
  const socket = net.connect({ host: "127.0.0.1", port: server.port });
  onEnd(t, () => socket.destroy());
  socket.on("error", () => undefined);
  let tail = "";
  socket.on("data", (chunk) => { tail = (tail + chunk.toString("latin1")).slice(-TAIL_CHARS); });
  const closed = new Promise((resolve) => socket.once("close", resolve));
  socket.write(`GET /b/${boardId}/api/stream?boardToken=${server.tokenOf(boardId)}&pageId=${pageId} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`);
  return { socket, closed, tail: () => tail };
}

// Spec: SCN-480, IMPS-597
test("SCN-480: A Page which does not read the stream", async (t) => {
  const server = await startServer(t);
  const board = await server.createBoard("default");
  const paused = rawStream(t, server, "default", "page-paused");
  const reader = rawStream(t, server, "default", "page-reader");
  for (const stream of [paused, reader]) await until(() => stream.tail().includes("event: streamOpened"), "streamOpened");
  paused.socket.pause();
  const headers = { "x-board-token": server.tokenOf("default") };
  const post = (each) => request(server.port, "POST", "/b/default/api/elements", { body: { pageId: "page-writer", elements: [each] }, headers });
  const pageCount = async () => (await board("/status")).json.openPageCount;
  assert.equal(await pageCount(), 2);

  const words = "x".repeat(LARGE_TEXT_CHARS);
  let postCount = 0;
  while (postCount < MAX_LARGE_POSTS && await pageCount() === 2) {
    postCount += 1;
    const { json } = await post(textElement("large1", words, { version: postCount, originalText: null }));
    assert.equal(json.changedElementCount, 1);
  }
  assert.equal(await pageCount(), 1, `${postCount} changes`);
  assert.ok(postCount * LARGE_TEXT_CHARS > WAITING_LIMIT_CHARS, `${postCount} changes are below the limit`);
  paused.socket.resume();
  await withLimit(paused.closed, "the end of the stream", CLOSE_LIMIT_MS);
  await post(textElement("marker1", "after the cut"));
  await until(() => reader.tail().includes("after the cut"), "the change on the other Page");

  const { elements } = await (await server.page("default", { pageId: "page-paused" })).opened();
  assert.deepEqual(elements.map((each) => [each.id, each.version]), [["large1", postCount], ["marker1", 1]]);
});

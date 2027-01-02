"use strict";

// Summary: Tests of the Operations of Claude (draw, edit, mermaid, delete, undo) on the real server.js, and of the client.js commands for them.
// Why: A fake Page answers the Jobs with prepared Elements, so the Server side runs without a browser.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const BOX = Object.freeze([Object.freeze({ id: "box", type: "rectangle", x: 0, y: 0, width: 160, height: 80 })]);
const SKELETONS = Object.freeze([
  { id: "web", type: "rectangle", x: 0, y: 0, width: 160, height: 80, label: { text: "Web" } },
  { id: "db", type: "rectangle", x: 300, y: 0, width: 160, height: 80 },
  { id: "w2d", type: "arrow", x: 160, y: 40, start: { id: "web" }, end: { id: "db" } },
]);
const SHORT_JOB_TIMEOUT_FLAGS = Object.freeze(["--job-timeout-ms", "1000"]);
const UNDO_DEPTH_FLAGS = Object.freeze(["--undo-depth", "2"]);

// Summary: startBoard shall start a Server with the Loaded Board "default" and `pageCount` open Pages.
// @purity non-pure
async function startBoard(t, pageCount, options) {
  const server = await fixtures.startServer(t, options);
  const board = await server.createBoard("default");
  const pages = [];
  for (let i = 0; i < pageCount; i += 1) pages.push(await server.page("default"));
  return { server, board, pages };
}

// Summary: drawnFor shall return the Elements that a Page makes for SKELETONS at the Drawing Start Point of the Job.
// @purity semi-pure-mutable
function drawnFor({ x, y }) {
  return [
    fixtures.element("web", { x, y, boundElements: [{ id: "web-l", type: "text" }, { id: "w2d", type: "arrow" }] }),
    fixtures.textElement("web-l", "Web", { containerId: "web", x: x + 60, y: y + 28, width: 40 }),
    fixtures.element("db", { x: x + 300, y, boundElements: [{ id: "w2d", type: "arrow" }] }),
    fixtures.element("w2d", {
      type: "arrow", x: x + 160, y: y + 40, width: 140, height: 0, points: [[0, 0], [140, 0]],
      startBinding: { elementId: "web", focus: 0, gap: 1 }, endBinding: { elementId: "db", focus: 0, gap: 1 },
    }),
  ];
}

// Summary: runJob shall send one request of the Agent and let `page` answer its Job; it returns { status, json, job, pageReply }.
// @purity non-pure
async function runJob(board, page, jobKind, route, body, make) {
  const [reply, { job, reply: pageReply }] = await Promise.all([board(route, body), page.answerJob(jobKind, make)]);
  return { status: reply.status, json: reply.json, job, pageReply };
}

// @purity non-pure
function drawThree(board, page) {
  return runJob(board, page, "draw", "/draw", { elements: SKELETONS, at: { x: 200, y: 300 } }, drawnFor);
}

// Summary: drawnBoard shall start a Board with `pageCount` Pages on which the first Page has drawn SKELETONS for the Agent.
// @purity non-pure
async function drawnBoard(t, pageCount) {
  const started = await startBoard(t, pageCount);
  const drawn = await drawThree(started.board, started.pages[0]);
  return { ...started, drawn };
}

// @purity non-pure
async function itemsOf(board) {
  return (await board("/board")).json.items;
}

// @purity non-pure
async function itemOf(board, id) {
  return (await itemsOf(board)).find((item) => item.id === id);
}

// Summary: boardWhosePageLeft shall start a Board with the rectangle "web" whose only Page has left.
// @purity non-pure
async function boardWhosePageLeft(t) {
  const { board, pages: [page] } = await startBoard(t, 1);
  await page.elements([fixtures.element("web")]);
  page.close();
  await fixtures.until(async () => (await board("/status")).json.openPageCount === 0, "the Page to leave");
  return board;
}

// Summary: boardWithTypedText shall start a Board with the rectangle "web" and the Text Item "t1" in which a Person types.
// @purity non-pure
async function boardWithTypedText(t) {
  const started = await startBoard(t, 1);
  await started.pages[0].elements([fixtures.element("web"), fixtures.textElement("t1", "typing", { x: 900 })], "t1");
  return started;
}

// Summary: boardWithMovedDrawing shall draw SKELETONS and let a second Page move "web" by 100 px and send the move.
// @purity non-pure
async function boardWithMovedDrawing(t) {
  const { server, board, pages: [page, other] } = await drawnBoard(t, 2);
  await other.elements([{ ...drawnFor({ x: 200, y: 300 })[0], version: 5, x: 300, customData: { grwbKind: "claudeItem" } }]);
  await other.send();
  return { server, board };
}

// Summary: boardWith25ItemsAndTypedText shall start a Board with 25 rectangles and the Text Item "t1" in which a Person types, all sent.
// @purity non-pure
async function boardWith25ItemsAndTypedText(t) {
  const started = await startBoard(t, 1);
  const [page] = started.pages;
  await page.elements([...Array.from({ length: 25 }, (_, i) => fixtures.element(`p${i}`, { x: i * 10 })), fixtures.textElement("t1", "typing", { y: 900 })], "t1");
  await page.send();
  return started;
}

// Summary: boardWithoutSnapshotFolder shall start a Board with the rectangle "db" whose snapshots folder is a file, so no Snapshot can be written.
// @purity non-pure
async function boardWithoutSnapshotFolder(t) {
  const started = await startBoard(t, 1);
  await started.pages[0].elements([fixtures.element("db")]);
  const { snapshots } = started.server.pathsOf("default");
  fs.rmSync(snapshots, { recursive: true, force: true });
  // Why: A file where the folder has to be, so every write there fails on each operating system.
  fs.writeFileSync(snapshots, "not a folder");
  return started;
}

// Summary: fakeControlClient shall start a fake Control API and return it with a runner of client.js against it and a maker of input files.
// @purity non-pure
async function fakeControlClient(t, reply = () => ({ formatVersion: 2, opId: 1 })) {
  const fake = await fixtures.startFakeControl(t, reply);
  const folder = fixtures.tempFolder(t, "client");
  const fileWith = (name, text) => {
    // @purity non-pure
    const file = path.join(folder, name);
    fs.writeFileSync(file, text);
    return file;
  };
  const runClient = (args, input) => fixtures.runProgram(t, fixtures.CLIENT, [...args, "--control-port", String(fake.port)], { input });
  return { fake, fileWith, runClient };
}

// Summary: assertClientPosts shall run each client command and assert that the fake Control API got exactly the expected requests.
// Why: Each row is [args, route, body, input, boardId]; the board is "default" when the row names none.
// @purity non-pure
async function assertClientPosts({ fake, runClient }, rows) {
  const expected = [];
  for (const [args, route, body, input, boardId = "default"] of rows) {
    const { code, stdout } = await runClient(args, input);
    assert.equal(code, 0, `${args[0]}: ${stdout}`);
    expected.push({ method: "POST", target: `/v1/boards/${boardId}${route}`, body });
  }
  assert.deepEqual(fake.requests, expected);
}

// Summary: briefControlClient shall start a fake Control API that answers sent, board, and shot, and return the runner and the fake.
// @purity non-pure
async function briefControlClient(t, sentContent, items) {
  const fake = await fixtures.startFakeControl(t, ({ target }) => {
    // @purity pure
    if (target.includes("/sends")) return { formatVersion: 2, sends: [{ seq: 1, atMs: 7, sentContent }], sendCount: 1 };
    return target.endsWith("/board") ? { formatVersion: 2, items, openPageCount: 1 } : { formatVersion: 2, path: "shot.png" };
  });
  const printed = async (args) => (await fixtures.runProgram(t, fixtures.CLIENT, [...args, "--control-port", String(fake.port)])).json;
  return { fake, printed };
}

const BRIEF_SENT_CONTENT = Object.freeze({
  event: "MessagesSent",
  messages: [{ id: "m1", text: "draw it", x: 0, y: 0, isInShape: false }],
  boardChanges: [
    { changeKind: "edited", id: "t1", type: "text", x: 0, y: 50, text: "new words", oldText: "old words" },
    { changeKind: "changed", id: "a1", type: "arrow", x: 9, y: 9, changedAspects: ["moved"], oldPosition: { x: 0, y: 0 }, isByClaude: true },
  ],
});
const BRIEF_ITEMS = Object.freeze([
  { id: "t1", type: "text", x: 1, y: 2, width: 3, height: 4, text: "hi", strokeColor: "#1971c2" },
  { id: "l1", type: "line", x: 5, y: 6, width: 0, height: 730, points: [[0, 0], [0, 730]], startId: null, endId: null },
]);

// Summary: drawnTenBoxesWithLabel shall draw ten boxes for the Agent, the first with the label "b0-l", and return the Board and a maker of the label.
// @purity non-pure
async function drawnTenBoxesWithLabel(t) {
  const started = await startBoard(t, 1);
  const ids = Array.from({ length: 10 }, (_, i) => `b${i}`);
  const skeletons = ids.map((id, i) => ({ id, type: "rectangle", x: i * 200, y: 0, width: 160, height: 80 }));
  const label = (extra) => fixtures.textElement("b0-l", "Web", { containerId: "b0", x: 60, y: 28, ...extra });
  await runJob(started.board, started.pages[0], "draw", "/draw", { elements: skeletons, at: { x: 0, y: 0 } }, (job) => [...job.elements.map(({ id, x }) => fixtures.element(id, { x })), label()]);
  return { ...started, ids, label };
}

// Summary: movedTenBoxesSend shall move the ten boxes and their label, add the text "hello", and return the reply and the Event of the Send.
// @purity non-pure
async function movedTenBoxesSend(t) {
  const { server, pages: [page], ids, label } = await drawnTenBoxesWithLabel(t);
  await page.elements([
    ...ids.map((id, i) => fixtures.element(id, { version: 2, x: i * 200 + 300, y: 200 })),
    label({ version: 3, x: 355, y: 228, width: 50 }), fixtures.textElement("m1", "hello", { y: 900 }),
  ]);
  await page.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 2);
  const reply = await page.send();
  return { reply, sent: server.allEvents("MessagesSent")[0] };
}

// Summary: drawnLine shall draw the line "l1" of 730 px for the Agent at (100, 100), and return the Board and its Page.
// @purity non-pure
async function drawnLine(t) {
  const started = await startBoard(t, 1);
  const points = [[0, 0], [0, 730]];
  await runJob(started.board, started.pages[0], "draw", "/draw", { elements: [{ id: "l1", type: "line", x: 0, y: 0, points }], at: { x: 100, y: 100 } }, ({ x, y }) => [
    fixtures.element("l1", { type: "line", x, y, width: 0, height: 730, points }),
  ]);
  return { ...started, points };
}

// Summary: boardWithThreeDeletions shall run three deletions with undoDepth 2, and return the Server, the Board, and a lister of the Snapshot files.
// @purity non-pure
async function boardWithThreeDeletions(t) {
  const started = await startBoard(t, 1, { flags: UNDO_DEPTH_FLAGS });
  await started.pages[0].elements(["e1", "e2", "e3"].map((id) => fixtures.element(id)));
  for (const id of ["e1", "e2", "e3"]) await started.board("/delete-items", { ids: [id] });
  const { snapshots } = started.server.pathsOf("default");
  const numbered = () => fs.readdirSync(snapshots).filter((name) => /^\d+\.json/.test(name)).sort();
  return { ...started, snapshots, numbered };
}

// Spec: SC-070, FR-092, IMPS-84
test("SC-070: Two boxes and an arrow", async (t) => {
  const { server, board, pages: [, other], drawn } = await drawnBoard(t, 2);
  assert.deepEqual([drawn.job.x, drawn.job.y, drawn.job.opId, drawn.job.figure, drawn.pageReply.status], [200, 300, 1, "fig-1", 200]);
  assert.deepEqual([drawn.status, drawn.json.opId, drawn.json.ids, drawn.json.elementCount, drawn.json.figure], [200, 1, ["web", "db", "w2d"], 4, "fig-1"]);
  assert.deepEqual([drawn.json.x, drawn.json.y, drawn.json.width, drawn.json.height], [200, 300, 460, 80]);
  const { elements } = await other.waitFor("elementsChanged");
  assert.equal(elements.length, 4);
  assert.ok(elements.every((element) => element.customData.grwbKind === "claudeItem"));
  assert.deepEqual(fixtures.readJson(path.join(server.pathsOf("default").snapshots, "1.json")).opKind, "draw");
  const web = await itemOf(board, "web");
  assert.deepEqual([web.isByClaude, web.strokeColor, web.figure], [true, "#1971c2", "fig-1"]);
  assert.equal((await board("/status")).json.undoCount, 1);
  const [applied] = server.allEvents("OperationApplied");
  assert.deepEqual([applied.opId, applied.opKind, applied.elementCount, applied.board], [1, "draw", 4, "default"]);
});

// Spec: SC-092, FR-092
test("SC-092: board shows the arrow ends", async (t) => {
  const { board } = await drawnBoard(t, 1);
  const w2d = await itemOf(board, "w2d");
  assert.deepEqual([w2d.startId, w2d.endId], ["web", "db"]);
});

// Spec: SC-074, FR-092
test("SC-074: A drawing by Claude is not news", async (t) => {
  const { board } = await drawnBoard(t, 1);
  // Why: /status counts the unsent changes when it replies, so no wait for a tick is needed.
  assert.equal((await board("/status")).json.unsentChangeCount, 0);
});

// Spec: SCN-334, FR-092
test("SCN-334: A Send after a drawing by Claude", async (t) => {
  const { pages: [page] } = await drawnBoard(t, 1);
  assert.equal((await page.send()).json.sentCount, 0);
});

// Spec: SC-071, FR-088, IMPS-88
test("SC-071: A Skeleton breaks a rule", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  await page.elements([fixtures.element("web")]);
  for (const [field, skeleton] of [
    ["type", { type: "image" }], ["type", { type: "embeddable" }], ["type", { type: "iframe" }], ["type", { type: "frame" }],
    ["link", { type: "rectangle", link: "https://x.example" }], ["customData", { type: "rectangle", customData: {} }], ["width", { type: "rectangle", width: 20001 }],
  ]) {
    const { status, json } = await board("/draw", { elements: [{ x: 0, y: 0, ...skeleton }] });
    assert.deepEqual([status, json.errorCode, json.index, json.field], [400, "InvalidElements", 0, field], JSON.stringify(skeleton));
  }
  const taken = await board("/draw", { elements: [SKELETONS[0]] });
  assert.deepEqual([taken.status, taken.json.errorCode, taken.json.ids], [409, "DuplicateId", ["web"]]);
  assert.equal(page.jobs().length, 0);
});

// Spec: SC-101, FR-088
test("SC-101: A bad place", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  const place = await board("/draw", { elements: BOX, at: { x: 1 } });
  assert.deepEqual([place.status, place.json.errorCode], [400, "InvalidAt"]);
  assert.equal(page.jobs().length, 0);
});

// Spec: SC-073, IMPS-84
test("SC-073: Draw with no Page", async (t) => {
  const board = await boardWhosePageLeft(t);
  for (const [route, body] of [["/draw", { elements: BOX }], ["/mermaid", { source: "graph LR; A-->B" }]]) {
    const { status, json } = await board(route, body);
    assert.deepEqual([status, json.errorCode], [503, "NoPage"], route);
  }
  assert.equal((await board("/status")).json.queueLength, 0);
});

// Spec: SC-100, IMPS-84
test("SC-100: Edit with no Page", async (t) => {
  const board = await boardWhosePageLeft(t);
  const { status, json } = await board("/edit", { changes: [{ id: "web", deltaXPx: 1 }] });
  assert.deepEqual([status, json.errorCode], [503, "NoPage"]);
  assert.equal((await board("/status")).json.queueLength, 0);
});

// Spec: SC-089, FR-103
test("SC-089: Nothing to undo", async (t) => {
  const board = await boardWhosePageLeft(t);
  const undo = await board("/undo", {});
  assert.deepEqual([undo.status, undo.json.errorCode], [409, "NothingToUndo"]);
});

// Spec: SC-083, FR-261, IMPS-139
test("SC-083: Edit refused", async (t) => {
  const { board, pages: [page] } = await boardWithTypedText(t);
  for (const [changes, status, errorCode, index, field, ids] of [
    [[{ id: "nope", deltaXPx: 1 }], 409, "UnknownItem", undefined, undefined, ["nope"]],
    [[{ id: "t1", deltaXPx: 1 }], 409, "ItemBusy", undefined, undefined, ["t1"]],
    [[{ id: "web", strokeWidth: 0 }], 400, "InvalidChanges", 0, "strokeWidth", undefined],
    [[{ id: "web", deltaXPx: 1 }, { id: "web", deltaYPx: 1 }], 400, "InvalidChanges", 1, undefined, undefined],
    [[{ id: "web", x: 1, deltaXPx: 1 }], 400, "InvalidChanges", 0, undefined, undefined],
  ]) {
    const { status: given, json } = await board("/edit", { changes });
    assert.deepEqual([given, json.errorCode, json.index, json.ids], [status, errorCode, index, ids], JSON.stringify(changes));
    if (field) assert.equal(json.field, field);
  }
  assert.equal(page.jobs().length, 0);
  assert.deepEqual((await itemsOf(board)).map((item) => item.id), ["web", "t1"]);
});

// Spec: SC-099, FR-261, IMPS-140
test("SC-099: Delete refused", async (t) => {
  const { board, pages: [page] } = await boardWithTypedText(t);
  for (const [body, status, errorCode, ids] of [
    [{ ids: ["web", "x"] }, 409, "UnknownItem", ["x"]], [{ ids: ["web", "t1"] }, 409, "ItemBusy", ["t1"]], [{ ids: ["web"], deletesAllItems: true }, 400, "InvalidIds", undefined],
  ]) {
    const { status: given, json } = await board("/delete-items", body);
    assert.deepEqual([given, json.errorCode, json.ids], [status, errorCode, ids], JSON.stringify(body));
  }
  assert.equal(page.jobs().length, 0);
  assert.deepEqual((await itemsOf(board)).map((item) => item.id), ["web", "t1"]);
});

// Spec: SC-082, FR-099, IMPS-132, IMPS-133, IMPS-134
test("SC-082: A moved shape keeps the arrow of the shape", async (t) => {
  const { board, pages: [page] } = await drawnBoard(t, 1);
  await page.elements([fixtures.textElement("note", "note", { x: 900, y: 900 })]);
  const edited = await runJob(board, page, "edit", "/edit", { changes: [{ id: "db", deltaYPx: 200 }] }, () => [
    fixtures.element("db", { version: 2, x: 500, y: 500, boundElements: [{ id: "w2d", type: "arrow" }], customData: { grwbKind: "answer" } }),
    fixtures.element("w2d", { type: "arrow", version: 2, x: 360, y: 340, points: [[0, 0], [140, 200]], startBinding: { elementId: "web" }, endBinding: { elementId: "db" } }),
    fixtures.textElement("note", "changed", { version: 9 }),
  ]);
  assert.deepEqual(edited.job.changes, [{ id: "db", deltaYPx: 200 }]);
  assert.deepEqual([edited.status, edited.json.opId, [...edited.json.ids].sort()], [200, 2, ["db", "w2d"]]);
  assert.equal((await itemOf(board, "note")).text, "note");
  const db = await itemOf(board, "db");
  assert.deepEqual([db.y, db.isByClaude, db.isAnswer], [500, true, false], "the mark stays as it was");
  const undone = await board("/undo", {});
  assert.deepEqual([undone.json.opKind, undone.json.restoredCount], ["edit", 2]);
  assert.equal((await itemOf(board, "db")).y, 300);
});

// Spec: SC-080, FR-931, FR-093a
test("SC-080: Bad source values", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  for (const source of [
    undefined, "   ", "x".repeat(20001), "gantt\n title A", "graph LR; A-->B; style A fill:#f00", "graph LR; A-->B; CLICK A href 'https://a.example'",
    "graph LR; A-->B; classDef red fill:#f00", "graph LR; A:::red --> B", "%%{init: {}}%%\ngraph LR; A-->B",
  ]) {
    const { status, json } = await board("/mermaid", { source });
    assert.deepEqual([status, json.errorCode], [400, "InvalidSource"], String(source).slice(0, 60));
  }
  assert.equal(page.jobs().length, 0);
});

// Spec: SC-077, FR-095
test("SC-077: Mermaid cannot read the source", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  const message = `Parse error on line 1 ${"x".repeat(400)}`;
  const broken = await runJob(board, page, "mermaid", "/mermaid", { source: "graph LR; A -->" }, () => ({ isOk: false, errorCode: "MermaidError", failureText: message }));
  assert.deepEqual([broken.status, broken.json.errorCode, broken.json.problemText], [422, "MermaidError", message.slice(0, 300)]);
  assert.deepEqual(await itemsOf(board), []);
});

// Spec: SC-078, FR-083, IMPS-118
test("SC-078: A Mermaid type without shapes", async (t) => {
  const { server, board, pages: [page, other] } = await startBoard(t, 2);
  const pictureOf = (id, file) => (job) => ({
    isOk: true, elements: [fixtures.element(id, { type: "image", fileId: file.id, x: job.x, y: job.y, width: 400, height: 300, status: "saved" })], files: [{ created: 1, ...file }],
  });
  const source = "pie title Pets\n \"Dogs\" : 3\n \"Cats\" : 2";
  const pie = await runJob(board, page, "mermaid", "/mermaid", { source }, pictureOf("pic1", { id: "pngfile0001", mimeType: "image/png", dataURL: fixtures.TINY_PNG_URL }));
  assert.deepEqual([pie.status, pie.json.isImage, pie.json.ids], [200, true, ["pic1"]]);
  assert.equal(fixtures.readJson(path.join(server.pathsOf("default").files, "pngfile0001.json")).mimeType, "image/png");
  assert.equal((await other.waitFor("filesAdded")).files[0].id, "pngfile0001");

  const svg = await runJob(board, page, "mermaid", "/mermaid", { source }, pictureOf("pic2", { id: "svgfile0001", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zz4=" }));
  assert.deepEqual([svg.status, svg.json.errorCode, svg.pageReply.status], [502, "JobFailed", 409], "the Page takes its drawing off again");
  assert.deepEqual((await itemsOf(board)).map((item) => item.id), ["pic1"]);
  assert.deepEqual([(await board("/undo", {})).json.opKind, await itemsOf(board)], ["mermaid", []]);
});

// Spec: SC-079, FR-915
test("SC-079: The first Mermaid Job loads Mermaid", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1, { flags: SHORT_JOB_TIMEOUT_FLAGS });
  const waitPastJobTimeout = await fixtures.prepareJobTimeoutBarrier(server);
  const drawing = board("/mermaid", { source: "graph LR; A --> B" });
  const job = await page.takeJob("mermaid");
  // Why: The barrier ends by the Server's own JobTimer, so the Mermaid Job has run longer than jobTimeoutMs when the Page answers.
  await waitPastJobTimeout();
  assert.equal((await page.post("/api/job", { jobId: job.jobId, isOk: true, elements: [fixtures.element("m1", { x: job.x, y: job.y })] })).status, 200);
  assert.equal((await drawing).status, 200);
});

// Spec: SC-088, FR-302
test("SC-088: Undo a drawing after a Person changed the drawing", async (t) => {
  const { server, board } = await boardWithMovedDrawing(t);
  const [{ messages, boardChanges }] = server.allEvents("MessagesSent");
  assert.deepEqual(messages, []);
  assert.deepEqual(boardChanges.map((change) => [change.changeKind, change.figure, change.movedItemCount, change.moveDistance, change.firstIds, change.isPartialMove]), [
    ["movedTogether", "fig-1", 1, { deltaXPx: 100, deltaYPx: 0 }, ["web"], true],
  ]);
  const conflict = await board("/undo", {});
  assert.deepEqual([conflict.status, conflict.json.errorCode, conflict.json.ids], [409, "UndoConflict", ["web"]]);
  assert.equal((await itemOf(board, "web")).x, 300);
});

// Spec: SCN-339, FR-302
test("SCN-339: Force an undo over the change of a Person", async (t) => {
  const { server, board } = await boardWithMovedDrawing(t);
  const forced = await board("/undo", { overridesConflict: true });
  assert.deepEqual([forced.status, forced.json.opKind], [200, "draw"]);
  assert.deepEqual(await itemsOf(board), []);
  assert.equal(server.allEvents("OperationUndone")[0].isConflictOverridden, true);
});

// Spec: SC-084, FR-497, IMPS-137, IMPS-138
test("SC-084: Delete two Items", async (t) => {
  const { server, board, pages: [page] } = await drawnBoard(t, 1);
  page.close();
  const removed = await board("/delete-items", { ids: ["web", "w2d"] });
  assert.deepEqual([removed.status, removed.json.deletedCount, [...removed.json.ids].sort()], [200, 2, ["w2d", "web", "web-l"]]);
  const snapshot = fixtures.readJson(path.join(server.pathsOf("default").snapshots, `${removed.json.opId}.json`));
  assert.equal(snapshot.elements.find((element) => element.id === "web").isDeleted, false, "the Snapshot is the Board before the delete");
  assert.equal((await board("/status")).json.unsentChangeCount, 0);
  const [opened] = (await server.page("default")).all("streamOpened");
  const byId = new Map(opened.elements.map((element) => [element.id, element]));
  for (const id of ["web", "web-l", "w2d"]) assert.deepEqual([byId.get(id).isDeleted, byId.get(id).version], [true, 2], id);
  assert.equal(JSON.stringify(byId.get("db").boundElements || []).includes("w2d"), false);
});

// Spec: SC-085, FR-101, IMPS-142
test("SC-085: Delete more than 20 Items", async (t) => {
  const { board } = await boardWith25ItemsAndTypedText(t);
  const asked = await board("/delete-items", { deletesAllItems: true });
  assert.deepEqual([asked.status, asked.json.errorCode, asked.json.itemsToDeleteCount], [409, "PermissionNeeded", 25]);
  assert.equal((await itemsOf(board)).length, 26, "the Board does not change");
});

// Spec: SCN-337, FR-101, IMPS-142
test("SCN-337: Delete all Items with confirm", async (t) => {
  const { board } = await boardWith25ItemsAndTypedText(t);
  const erased = await board("/delete-items", { deletesAllItems: true, isDeletionPermitted: true });
  assert.deepEqual([erased.status, erased.json.deletedCount], [200, 25]);
  assert.deepEqual((await itemsOf(board)).map((item) => item.id), ["t1"], "the text in the editor stays");
});

// Spec: SC-087, FR-101, IMPS-142
test("SC-087: Undo a deletion", async (t) => {
  const { board } = await boardWith25ItemsAndTypedText(t);
  const before = (await board("/status")).json.unsentChangeCount;
  const erased = await board("/delete-items", { deletesAllItems: true, isDeletionPermitted: true });
  const back = await board("/undo", {});
  assert.deepEqual([back.json.opId, back.json.opKind, back.json.restoredCount], [erased.json.opId, "delete", 25]);
  assert.equal((await itemsOf(board)).length, 26);
  assert.equal((await board("/status")).json.unsentChangeCount, before);
});

// Spec: FR-1131, FR-509
// Why: The Board Server lists at most `undoReplyMaxIdCount` (10) IDs and counts the rest (R-311).
test("given 25 deleted Items, when the Agent undoes the deletion, then the reply lists 10 IDs of the Items and unlistedItemCount 15", async (t) => {
  const { board } = await boardWith25ItemsAndTypedText(t);
  await board("/delete-items", { deletesAllItems: true, isDeletionPermitted: true });
  const back = await board("/undo", {});
  const deletedIds = Array.from({ length: 25 }, (_, index) => `p${index}`);
  assert.deepEqual([back.status, back.json.restoredCount, back.json.ids.length, back.json.unlistedItemCount], [200, 25, 10, 15]);
  assert.equal(back.json.ids.every((id) => deletedIds.includes(id)), true, "each listed ID is an Item that came back");
});

// Spec: FR-1131
test("given one deleted Item, when the Agent undoes the deletion, then the reply lists its ID and has no unlistedItemCount", async (t) => {
  const { board } = await drawnBoard(t, 1);
  await board("/delete-items", { ids: ["db"] });
  const back = await board("/undo", {});
  assert.deepEqual([back.status, back.json.ids.includes("db"), back.json.ids.length <= 10], [200, true, true]);
  assert.equal(Object.hasOwn(back.json, "unlistedItemCount"), false, "no count when ids lists every Item");
});

// Spec: SC-090, IMPS-151
test("SC-090: Undo after a restart", async (t) => {
  const { server, board } = await drawnBoard(t, 1);
  const second = await board("/delete-items", { ids: ["db"] });
  assert.equal(second.json.opId, 2);
  await board("/undo", {});
  await server.stop();

  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  const again = await later.openBoard("default");
  assert.equal((await again("/status")).json.undoCount, 1);
  const undone = await again("/undo", {});
  assert.deepEqual([undone.status, undone.json.opId, undone.json.opKind], [200, 1, "draw"]);
  const newPage = await later.page("default");
  await newPage.elements([fixtures.element("p1")]);
  assert.equal((await again("/delete-items", { ids: ["p1"] })).json.opId, 3, "the undone opId 2 is not given again");
});

// Spec: SC-074a, FR-016
test("SC-074a: DrawingAdded does not count Claude Items", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1);
  await page.post("/api/auto-send", { isAutoSendOn: true });
  await page.elements([fixtures.element("pen1")]);
  await server.waitForEvent("DrawingAdded", (event) => event.totalDrawingCount === 1);
  await drawThree(board, page);
  // Why: The pen line pen2 comes after the drawing of Claude, so its DrawingAdded shows whether the drawing was counted.
  await page.elements([fixtures.element("pen2", { x: 900 })]);
  const added = await server.waitForEvent("DrawingAdded", (event) => event.totalDrawingCount === 2);
  assert.equal(added.addedDrawingCount, 1);
  assert.deepEqual(server.allEvents("DrawingAdded").map((event) => event.totalDrawingCount), [1, 2]);
});

// Spec: SCN-335, FR-016
test("SCN-335: The label of a drawing by Claude is no Message", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1);
  await page.post("/api/auto-send", { isAutoSendOn: true });
  await drawThree(board, page);
  // Why: The text m9 comes after the label "Web" of Claude, so when m9 is reported, a report of the label would have come too.
  await fixtures.assertNoEventUntil(
    async () => {
      await page.elements([fixtures.textElement("m9", "after the drawing", { y: 900 })]);
      await server.waitForEvent("MessageReceived", (event) => event.id === "m9");
    },
    () => server.allEvents("MessageReceived").filter((event) => event.id !== "m9").length,
    "the label of a drawing by Claude is no Message",
  );
});

// Spec: FR-929, FR-930
test("given a deleted Item, when the Agent draws its id again, then only a version above the deleted one is taken", async (t) => {
  const { board, pages: [page, other] } = await startBoard(t, 2);
  const drawBox = (version) => runJob(board, page, "draw", "/draw", { elements: BOX }, (job) => [fixtures.element("box", { x: job.x, y: job.y, version })]);
  assert.equal((await drawBox(1)).status, 200);
  assert.equal((await board("/draw", { elements: BOX })).json.errorCode, "DuplicateId", "a live id stays taken");
  assert.equal((await board("/delete-items", { ids: ["box"] })).json.deletedCount, 1);

  const low = await drawBox(1);
  assert.deepEqual([low.status, low.json.errorCode, low.job.reusedElementVersions], [502, "JobFailed", { box: 2 }]);
  assert.equal((await drawBox(3)).status, 200);
  const shown = await other.waitFor("elementsChanged", (data) => data.elements.some((element) => element.id === "box" && element.version === 3));
  assert.equal(shown.elements[0].isDeleted, false);

  assert.equal((await board("/undo", {})).json.opKind, "draw");
  assert.deepEqual(await itemsOf(board), []);
  assert.equal((await board("/undo", {})).json.opKind, "delete");
  assert.deepEqual((await itemsOf(board)).map((item) => item.id), ["box"]);
});

// Spec: SCN-338, FR-106
test("SCN-338: A deletion without a Snapshot", async (t) => {
  const { server, board } = await boardWithoutSnapshotFolder(t);
  const removed = await board("/delete-items", { ids: ["db"] });
  assert.deepEqual([removed.status, removed.json.errorCode], [500, "SnapshotFailed"]);
  assert.equal((await itemOf(board, "db")).x, 0);
  assert.deepEqual(server.allEvents("OperationFailed").map((event) => [event.opKind, event.errorCode]), [["delete", "SnapshotFailed"]]);
});

// Spec: SC-103, FR-106
test("SC-103: The Snapshot fails for a Job", async (t) => {
  const { server, board, pages: [page] } = await boardWithoutSnapshotFolder(t);
  const edited = await runJob(board, page, "edit", "/edit", { changes: [{ id: "db", deltaXPx: 10 }] }, () => [fixtures.element("db", { version: 2, x: 10 })]);
  assert.deepEqual([edited.pageReply.status, edited.pageReply.json.errorCode], [409, "SnapshotFailed"]);
  assert.deepEqual([edited.status, edited.json.errorCode], [500, "SnapshotFailed"]);
  assert.equal((await itemOf(board, "db")).x, 0, "the Page takes its change off");
  assert.deepEqual(server.allEvents("OperationFailed").map((event) => [event.opKind, event.errorCode]), [["edit", "SnapshotFailed"]]);
});

// Spec: SC-111, FR-120
test("SC-111: An Answer that had to move", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  await page.elements([fixtures.textElement("m1", "hello there", { x: 0, y: 100, width: 100 })]);
  const answerOf = (id) => (job) => [fixtures.answerElement(id, job, { width: 20 })];
  for (const [id, askedY, isShiftedToFreeSpace] of [["a1", 110, true], ["a2", 900, false]]) {
    const { json } = await runJob(board, page, "answer", "/answer", { text: "ok", at: { x: 10, y: askedY } }, answerOf(id));
    assert.deepEqual([json.requestedPoint, json.isShiftedToFreeSpace, json.x], [{ x: 10, y: askedY }, isShiftedToFreeSpace, 10]);
    if (isShiftedToFreeSpace) assert.ok(json.y >= 125, "below the text");
    else assert.equal(json.y, askedY);
  }
});

// Spec: SCN-340, FR-109
test("SCN-340: The client reads a file which is not JSON", async (t) => {
  const { fake, fileWith, runClient } = await fakeControlClient(t);
  const broken = await runClient(["draw", "--file", fileWith("broken.json", "not json")]);
  assert.deepEqual([broken.code, broken.json.errorCode, fake.requests.length], [1, "InvalidJson", 0]);
});

// Spec: SC-093, FR-109, IMPS-158
test("SC-093: The client reads a file", async (t) => {
  const client = await fakeControlClient(t);
  const draw = client.fileWith("draw.json", BYTE_ORDER_MARK + JSON.stringify(BOX));
  await assertClientPosts(client, [[["draw", "--file", draw, "--at", "200,300"], "/draw", { elements: BOX, at: { x: 200, y: 300 } }]]);
});

// Spec: SC-104, FR-519, FR-934
test("SC-104: The client commands", async (t) => {
  const client = await fakeControlClient(t);
  const source = "graph LR\n  A --> B";
  await assertClientPosts(client, [
    [["mermaid", "--file", client.fileWith("a.mmd", `${source}\n`)], "/mermaid", { source }],
    [["mermaid"], "/mermaid", { source }, `${source}\n`],
    [["edit", "--file", client.fileWith("edit.json", JSON.stringify([{ id: "r1", deltaXPx: 10 }]))], "/edit", { changes: [{ id: "r1", deltaXPx: 10 }] }],
    [["delete", "r1", "r2"], "/delete-items", { ids: ["r1", "r2"] }],
    [["delete", "--deletes-all-items", "--deletion-permitted"], "/delete-items", { deletesAllItems: true, isDeletionPermitted: true }],
    [["undo", "--overrides-conflict"], "/undo", { overridesConflict: true }],
    [["undo", "--board", "notes"], "/undo", {}, "", "notes"],
  ]);
});

// Spec: FR-109
test("given a real Server with no Page, when client.js sends a command, then it exits with 1 and prints the error reply", async (t) => {
  const { server } = await startBoard(t, 0);
  const runClient = (args, input) => fixtures.runProgram(t, fixtures.CLIENT, [...args, "--control-port", String(server.controlPort)], { input });
  const draw = await runClient(["draw"], JSON.stringify(BOX));
  assert.deepEqual([draw.code, draw.json.errorCode, draw.json.board], [1, "NoPage", "default"]);
  const undo = await runClient(["undo"]);
  assert.deepEqual([undo.code, undo.json.errorCode], [1, "NothingToUndo"]);
  const board = await runClient(["board"]);
  assert.deepEqual([board.code, board.json.items], [0, []]);
});

// Spec: SC-112, FR-121, FR-122, FR-535
test("SC-112: Smaller replies for the Agent", async (t) => {
  const { fake, printed } = await briefControlClient(t, BRIEF_SENT_CONTENT, BRIEF_ITEMS);
  assert.deepEqual(await printed(["sent", "--prints-brief-fields"]), {
    formatVersion: 2, event: "MessagesSent", atMs: 7,
    messages: [{ id: "m1", text: "draw it" }],
    boardChanges: [
      { id: "t1", changeKind: "edited", type: "text", text: "new words", oldText: "old words" },
      { id: "a1", changeKind: "changed", type: "arrow", changedAspects: ["moved"], moveDistance: [9, 9], isByClaude: true },
    ],
  });
  assert.deepEqual(await printed(["sent"]), { formatVersion: 2, ...BRIEF_SENT_CONTENT, atMs: 7 }, "without --prints-brief-fields, the whole Send");
  await printed(["shot", "r1", "--scale", "0.5"]);
  await printed(["shot"]);
  assert.deepEqual(fake.requests.filter((each) => each.target.endsWith("/screenshot")).map((each) => each.body), [{ focusId: "r1", scale: 0.5 }, {}]);
});

// Spec: SCN-344, FR-122
test("SCN-344: The chosen fields of the Board", async (t) => {
  const { printed } = await briefControlClient(t, BRIEF_SENT_CONTENT, BRIEF_ITEMS);
  assert.deepEqual(await printed(["board", "--fields", "id,type,points"]), {
    formatVersion: 2, items: [{ id: "t1", type: "text" }, { id: "l1", type: "line", points: [[0, 0], [0, 730]] }], openPageCount: 1,
  });
});

// Spec: SC-072, FR-460
test("SC-072: An arrow to a shape that a Person drew", async (t) => {
  const { board, pages: [page, other] } = await startBoard(t, 2);
  await page.elements([fixtures.element("p1", { x: 500 })]);
  const arrow = { id: "a1", type: "arrow", x: 0, y: 0, points: [[0, 0], [400, 0]], end: { id: "p1" } };
  const { job, status, json } = await runJob(board, page, "draw", "/draw", { elements: [arrow], at: { x: 100, y: 40 } }, ({ x, y }) => [
    fixtures.element("a1", { type: "arrow", x, y, width: 400, height: 0, points: [[0, 0], [400, 0]], endBinding: { elementId: "p1", focus: 0, gap: 1 } }),
    fixtures.element("p1", { x: 500, version: 2, boundElements: [{ id: "a1", type: "arrow" }] }),
  ]);
  assert.deepEqual([job.connectedItemIds, status, json.ids], [["p1"], 200, ["a1"]]);
  const { elements } = await other.waitFor("elementsChanged", (data) => data.elements.some((element) => element.id === "a1"));
  assert.deepEqual(elements.find((element) => element.id === "p1").boundElements, [{ id: "a1", type: "arrow" }]);
  assert.equal((await itemOf(board, "a1")).endId, "p1");
  assert.equal((await itemOf(board, "p1")).isByClaude, false);
});

// Spec: SC-075, FR-302
test("SC-075: A Person moves a shape by Claude", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1);
  await runJob(board, page, "draw", "/draw", { elements: BOX, at: { x: 0, y: 0 } }, () => [fixtures.element("box")]);
  await page.elements([fixtures.element("box", { version: 2, x: 100, customData: { grwbKind: "claudeItem" } })]);
  await page.send();
  const [{ boardChanges }] = server.allEvents("MessagesSent");
  assert.deepEqual(boardChanges.map((change) => [change.changeKind, change.figure, change.movedItemCount, change.moveDistance, change.isPartialMove]), [
    ["movedTogether", "fig-1", 1, { deltaXPx: 100, deltaYPx: 0 }, false],
  ]);
});

// Spec: SC-219, FR-431
test("SC-219: A label fit is not a move of the Person", async (t) => {
  const { pages: [page], label } = await drawnTenBoxesWithLabel(t);
  await page.elements([label({ version: 2, x: 55, width: 50 })]);
  assert.equal((await page.send()).json.sentCount, 0, "a label fit is no change of a Person");
});

// Spec: SC-207, FR-302
test("SC-207: A whole figure moves", async (t) => {
  const { sent: { boardChanges } } = await movedTenBoxesSend(t);
  assert.deepEqual(boardChanges.map((change) => [change.changeKind, change.movedItemCount, change.isPartialMove, change.isScreenshotNeeded]), [["movedTogether", 10, false, undefined]]);
});

// Spec: SCN-415, FR-312
test("SCN-415: A Send has the lines of the number", async (t) => {
  const { reply, sent: { messages } } = await movedTenBoxesSend(t);
  assert.equal(reply.json.sentCount, 2);
  assert.deepEqual(messages.map((message) => message.text), ["hello"]);
});

// Spec: SCN-435, FR-992
test("SCN-435: A Page cannot change the figure id", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  await runJob(board, page, "draw", "/draw", { elements: BOX, at: { x: 0, y: 0 } }, () => [fixtures.element("box")]);
  await page.elements([fixtures.element("box", { version: 2, x: 50, customData: { grwbKind: "claudeItem", grwbFigure: "fig-9" } })]);
  const box = await itemOf(board, "box");
  assert.deepEqual([box.x, box.figure], [50, "fig-1"]);
});

// Spec: SC-110, FR-530, FR-532
test("SC-110: Points of arrows and lines", async (t) => {
  const { board, points } = await drawnLine(t);
  const line = await itemOf(board, "l1");
  assert.deepEqual([line.points, line.width, line.height], [points, 0, 730]);
});

// Spec: SCN-343, FR-119
test("SCN-343: An Answer on a line", async (t) => {
  const { board, pages: [page] } = await drawnLine(t);
  const { json } = await runJob(board, page, "answer", "/answer", { text: "hello", at: { x: 90, y: 200 } }, (job) => [fixtures.answerElement("a1", job)]);
  assert.equal(json.x, 90);
  assert.ok(json.y > 830);
});

// Spec: SC-216, FR-309
test("SC-216: A drawing that overlaps", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  await page.elements([fixtures.textElement("m1", "in the way", { x: 100, y: 100 })]);
  const { json } = await runJob(board, page, "draw", "/draw", { elements: BOX, at: { x: 90, y: 90 } }, ({ x, y }) => [fixtures.element("box", { x, y })]);
  assert.deepEqual(json.overlappedIds, ["m1"]);
});

// Spec: SCN-488, IMPS-607
test("SCN-488: An unknown drawing style", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  const { status, json } = await board("/mermaid", { source: "graph LR", drawStyle: "bold" });
  assert.deepEqual([status, json.errorCode, page.jobs().length], [400, "InvalidSource", 0]);
});

// Spec: SC-086, FR-505, IMPS-143, IMPS-144
test("SC-086: A Snapshot before each Operation", async (t) => {
  const { numbered } = await boardWithThreeDeletions(t);
  assert.deepEqual(numbered(), ["2.json", "3.json"], "only the last undoDepth Snapshots stay");
});

// Spec: SC-102, FR-516, IMPS-152, IMPS-154
test("SC-102: A broken Snapshot file", async (t) => {
  const { server, snapshots, numbered } = await boardWithThreeDeletions(t);
  await server.stop();
  fs.writeFileSync(path.join(snapshots, "3.json"), "not json");
  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot, flags: UNDO_DEPTH_FLAGS });
  const again = await later.openBoard("default");
  assert.match(numbered().join(" "), /^2\.json 3\.json\.broken-\d+$/);
  assert.equal((await later.waitForEvent("BoardFileSetAside")).board, "default");
  const undone = await again("/undo", {});
  assert.deepEqual([undone.status, undone.json.opId, (await itemsOf(again)).map((item) => item.id)], [200, 2, ["e2"]]);
});

// Spec: SC-087a, FR-103
test("SC-087a: The Answer after an undo goes below the newest Message", async (t) => {
  const { board, pages: [page] } = await startBoard(t, 1);
  await page.elements([fixtures.textElement("m1", "first", { y: 0, updated: Date.now() - 5000 })]);
  await page.elements([fixtures.textElement("m2", "undo that", { y: 400 })]);
  await page.send();
  await board("/delete-items", { ids: ["m1", "m2"] });
  await board("/undo", {});
  const { json } = await runJob(board, page, "answer", "/answer", { text: "done" }, (job) => [fixtures.answerElement("a1", job)]);
  assert.equal(json.y, 400 + 25 + 8);
});

// Spec: SCN-418, FR-1001
test("SCN-418: An export which takes longer than jobTimeoutMs", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1, { flags: SHORT_JOB_TIMEOUT_FLAGS });
  const waitPastJobTimeout = await fixtures.prepareJobTimeoutBarrier(server);
  await page.elements([fixtures.element("r1")]);
  const exporting = board("/export", { format: "png" });
  const exportJob = await page.takeJob("export");
  // Why: The barrier ends by the Server's own JobTimer, so the export Job has run longer than jobTimeoutMs when the Page answers.
  await waitPastJobTimeout();
  await page.post("/api/job", { jobId: exportJob.jobId, isOk: true, png: fixtures.TINY_PNG_BASE64 });
  const exported = await exporting;
  assert.deepEqual([exported.status, exported.json.png], [200, fixtures.TINY_PNG_BASE64]);
});

// Spec: SCN-419, FR-1001
test("SCN-419: An import which takes longer than jobTimeoutMs", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1, { flags: SHORT_JOB_TIMEOUT_FLAGS });
  const waitPastJobTimeout = await fixtures.prepareJobTimeoutBarrier(server);
  const importing = board("/import-image", { mimeType: "image/png", dataUrl: fixtures.TINY_PNG_URL });
  const importJob = await page.takeJob("import");
  await waitPastJobTimeout();
  // Why: The file id is the SHA-1 of the text of the dataURL (IMPS-404), and the Server checks that.
  const fileId = crypto.createHash("sha1").update(fixtures.TINY_PNG_URL).digest("hex");
  await page.post("/api/job", {
    jobId: importJob.jobId, isOk: true, elements: [fixtures.element("pic", { type: "image", fileId, ...importJob.at })],
    files: [{ id: fileId, mimeType: "image/png", dataURL: fixtures.TINY_PNG_URL, created: 1 }],
  });
  const imported = await importing;
  assert.deepEqual([imported.status, imported.json.ids], [200, ["pic"]], JSON.stringify(imported.json));
});

// Spec: SCN-482, FR-1051
test("SCN-482: The last Page leaves before a drawing", async (t) => {
  const { server, board, pages: [page] } = await startBoard(t, 1, { flags: SHORT_JOB_TIMEOUT_FLAGS });
  const shot = board("/screenshot", {});
  await page.takeJob("screenshot");
  const drawing = board("/draw", { elements: BOX });
  await fixtures.until(async () => (await board("/status")).json.queueLength === 2, "the drawing in the queue");
  page.close();
  const reply = await drawing;
  assert.deepEqual([reply.status, reply.json.errorCode, (await shot).json.errorCode], [503, "NoPage", "NoPage"]);
  const later = await server.page("default");
  // Why: The queue gives Jobs in order, so when the later Page gets a new Screenshot Job, an old drawing Job would have come first.
  await fixtures.assertNoEventUntil(
    () => Promise.all([board("/screenshot", {}), later.answerJob("screenshot", () => ({ isOk: true, png: fixtures.TINY_PNG_BASE64 }))]),
    () => later.jobs().filter((job) => job.jobKind !== "screenshot").length,
    "the drawing never appears later",
  );
  assert.deepEqual(await itemsOf(board), []);
});

// Spec: SC-081, FR-484
test("SC-081: New color and new label", async (t) => {
  const { board, pages: [page, other] } = await drawnBoard(t, 2);
  const changes = [{ id: "web", backgroundColor: "#ffc9c9", text: "Web server" }];
  const { status, json } = await runJob(board, page, "edit", "/edit", { changes }, () => [
    fixtures.element("web", { x: 200, y: 300, version: 2, backgroundColor: "#ffc9c9", boundElements: [{ id: "web-l", type: "text" }, { id: "w2d", type: "arrow" }] }),
    fixtures.textElement("web-l", "Web server", { containerId: "web", x: 230, y: 328, width: 100, version: 2 }),
  ]);
  assert.deepEqual([status, json.opId, [...json.ids].sort()], [200, 2, ["web", "web-l"]]);
  const { elements } = await other.waitFor("elementsChanged", (data) => data.elements.some((element) => element.id === "web" && element.version === 2));
  assert.deepEqual([elements.find((element) => element.id === "web").backgroundColor, elements.find((element) => element.id === "web-l").text], ["#ffc9c9", "Web server"]);
});

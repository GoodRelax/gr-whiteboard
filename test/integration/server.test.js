"use strict";

// Summary: Tests of one Board on the real server.js with fake Pages: sync, Sends, auto send, Answers, files, the Leader, and saving.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");
const { version: PACKAGE_VERSION } = require("../../skills/debug-board-server/package.json");

const PNG_FILE = Object.freeze({ id: "file0001abcd", mimeType: "image/png", dataURL: fixtures.TINY_PNG_URL, created: 5 });
const SVG_FILE = Object.freeze({ id: "file0002abcd", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zz4=" });
// Why: With settleMs 0 a finished text is Settled at the next tick, so one tick of the Server is enough for a barrier.
const SETTLE_NOW_FLAGS = Object.freeze(["--settle-ms", "0"]);

// Summary: boardWithPages shall start a Server with the Loaded Board "default" and `count` open Pages.
// @purity non-pure
async function boardWithPages(t, count, options) {
  const server = await fixtures.startServer(t, options);
  const board = await server.createBoard("default");
  const pages = [];
  for (let i = 0; i < count; i += 1) pages.push(await server.page("default"));
  return { server, board, pages };
}

// Summary: boardWithAutoSend shall start a Board with two Pages, and turn auto send on from the first Page.
// @purity non-pure
async function boardWithAutoSend(t, options) {
  const started = await boardWithPages(t, 2, options);
  const [page, other] = started.pages;
  assert.equal((await page.post("/api/auto-send", { isAutoSendOn: true })).json.isAutoSendOn, true);
  await other.waitFor("sendStatusChanged", (status) => status.isAutoSendOn);
  return started;
}

// Summary: sentTextBoard shall start a Board with two Pages, where the second Page has sent the text "hello" (m1).
// @purity non-pure
async function sentTextBoard(t) {
  const started = await boardWithPages(t, 2);
  const other = started.pages[1];
  await other.elements([fixtures.textElement("m1", "hello")]);
  await other.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 1);
  assert.equal((await other.send()).json.sentCount, 1);
  return started;
}

// Summary: restartedBoardWithDraft shall save the sent text "sent" and the unsent text "draft", stop the Server, and start it again.
// @purity non-pure
async function restartedBoardWithDraft(t) {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "sent")]);
  await page.send();
  await page.elements([fixtures.textElement("m2", "draft", { y: 300 })]);
  const token = server.tokenOf("default");
  assert.equal(await server.stop(), 0);
  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  const board = await later.openBoard("default");
  return { page, token, later, board };
}

// Summary: answerWithLineHeight shall let the Agent write the Answer `id` and the Page answer it; it returns the line height of the Job.
// @purity non-pure
async function answerWithLineHeight(board, page, id) {
  const [, { job }] = await Promise.all([
    board("/answer", { text: id }), page.answerJob("answer", (data) => [fixtures.answerElement(id, data, { lineHeight: data.lineHeight })]),
  ]);
  return job.lineHeight;
}

// Spec: SC-001, FR-005, FR-060, FR-044
test("SC-001: The report of the start", async (t) => {
  const server = await fixtures.startServer(t);
  const [started] = server.events();
  assert.deepEqual([started.event, started.version, started.port, started.controlPort], ["ServerStarted", PACKAGE_VERSION, server.port, server.controlPort]);
  assert.deepEqual(["itemCount" in started, "isLanMode" in started], [false, false]);
  const { json } = await server.control("/v1/status");
  assert.deepEqual([json.controlApiVersion, json.loadedCount, json.storedCount, json.state, json.isLanMode], [2, 0, 0, "Waiting", false]);
  assert.equal(await server.stop(), 0);
});

// Spec: SC-003, IMPS-13
test("SC-003: Port in use", async (t) => {
  const first = await fixtures.startServer(t);
  const second = await fixtures.launchServer(t, { port: first.port });
  assert.equal(await second.waitForExit(), 4);
  assert.deepEqual([second.events().at(-1).event, second.events().at(-1).reason], ["ServerFailed", "PortInUse"]);
});

// Spec: SC-030, FR-020, FR-925
test("SC-030: Changes reach the other Page", async (t) => {
  const { pages: [leader, other] } = await boardWithPages(t, 2);
  assert.deepEqual([leader, other].map((page) => page.all("streamOpened")[0].isLeader), [true, false]);
  assert.deepEqual(other.all("streamOpened")[0].sendStatus, { unsentChangeCount: 0, isAutoSendOn: false });
  assert.equal((await other.elements([fixtures.textElement("m1", "hello")], "m1")).json.changedElementCount, 1);
  const { elements } = await leader.waitFor("elementsChanged");
  assert.deepEqual(elements.map((element) => [element.id, element.text]), [["m1", "hello"]]);
  assert.equal(other.all("elementsChanged").length, 0, "the sender does not get its own change back");
});

// Spec: SC-030, FR-011, FR-076
test("SC-030: Changes reach the other Page - given a Page types a text, when the Server counts the unsent changes, then the typed text is not counted", async (t) => {
  const { board, pages: [, other] } = await boardWithPages(t, 2);
  await other.elements([fixtures.textElement("m1", "hello")], "m1");
  // Why: The finished text m2 comes after the typed text m1, so the count of the next tick shows whether m1 counts too.
  await fixtures.assertNoEventUntil(
    async () => {
      await other.elements([fixtures.textElement("m2", "done", { y: 300 })], "m1");
      await other.waitFor("sendStatusChanged");
    },
    () => other.all("sendStatusChanged").filter((status) => status.unsentChangeCount !== 1).length,
    "a text that somebody types is not counted",
  );
  assert.equal((await board("/status")).json.unsentChangeCount, 1);
});

// Spec: SC-030, FR-011, FR-076
test("SC-030: Changes reach the other Page - given a text that a Page has left, when nobody sends, then the Agent gets nothing until Send", async (t) => {
  const { server, board, pages: [, other] } = await boardWithPages(t, 2);
  await other.elements([fixtures.textElement("m1", "hello")], "m1");
  await other.elements([], null);
  await other.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 1);
  assert.equal((await board("/status")).json.unsentChangeCount, 1);
  assert.equal(server.events().some((event) => event.event.startsWith("Message")), false, "nothing goes to the Agent before Send");
});

// Spec: SC-030, FR-011, FR-076
test("SC-030: Changes reach the other Page - when a Page sends, then the Agent gets the text once and a second Send sends nothing", async (t) => {
  const { server, pages: [, other] } = await sentTextBoard(t);
  const [sent] = server.allEvents("MessagesSent");
  assert.equal(sent.board, "default");
  assert.deepEqual(sent.messages.map((message) => [message.id, message.text, message.x, message.y]), [["m1", "hello", 50, 60]]);
  assert.deepEqual(sent.boardChanges, []);
  await other.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 0);
  assert.equal((await other.send()).json.sentCount, 0, "a Send with nothing new sends nothing");
  assert.equal(server.allEvents("MessagesSent").length, 1);
});

// Spec: SC-030, FR-076
test("SC-030: Changes reach the other Page - given a sent text, when a Page moves it and sends, then the Send holds a move and no Message", async (t) => {
  const { server, pages: [, other] } = await sentTextBoard(t);
  await other.elements([fixtures.textElement("m1", "hello", { version: 2, x: 250 })]);
  await other.send();
  const moved = server.allEvents("MessagesSent")[1];
  assert.deepEqual(moved.messages, []);
  assert.deepEqual(moved.boardChanges.map((change) => [change.changeKind, change.id, change.changedAspects, change.oldPosition]), [
    ["changed", "m1", ["moved"], { x: 50, y: 60 }],
  ]);
});

// Spec: SC-031, IMPS-20
test("SC-031: Same Element, two changes", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  for (const [version, versionNonce, keptVersion, keptNonce] of [[3, 4, 3, 4], [3, 6, 3, 5], [4, 9, 4, 9], [2, 1, 3, 5]]) {
    const id = `a-${version}-${versionNonce}`;
    await page.elements([fixtures.element(id, { version: 3, versionNonce: 5 })]);
    await page.elements([fixtures.element(id, { version, versionNonce })]);
    const later = await server.page("default");
    const kept = later.all("streamOpened")[0].elements.find((element) => element.id === id);
    assert.deepEqual([kept.version, kept.versionNonce], [keptVersion, keptNonce], id);
    later.close();
  }
});

// Spec: SC-020, FR-030
test("SC-020: Answer below the newest Message, a little to the left", async (t) => {
  const { board, pages: [leader, other] } = await boardWithPages(t, 2);
  await other.elements([fixtures.textElement("m1", "2+3?", { x: 1410, y: 500 })]);
  await other.send();
  const [said, { job, reply }] = await Promise.all([
    board("/answer", { text: "5" }),
    leader.answerJob("answer", (data) => [fixtures.answerElement("a1", data)]),
  ]);
  assert.deepEqual([job.text, job.x, job.y], ["5", 1240, 533]);
  assert.equal(reply.status, 200);
  assert.deepEqual([said.status, said.json.ids, said.json.x, said.json.y, said.json.board], [200, ["a1"], 1240, 533, "default"]);
  const { elements } = await other.waitFor("elementsChanged", (data) => data.elements.some((element) => element.id === "a1"));
  assert.equal(elements[0].text, "5");
  assert.equal((await board("/status")).json.unsentChangeCount, 0);
  assert.deepEqual((await board("/board")).json.items.map((item) => [item.id, item.isAnswer]), [["m1", false], ["a1", true]]);
});

// Spec: SC-021, FR-397, IMPS-30
test("SC-021: No Page open", async (t) => {
  const { board } = await boardWithPages(t, 0);
  const said = await board("/answer", { text: "hi" });
  assert.deepEqual([said.status, said.json.isQueued, said.json.openPageCount], [202, true, 0]);
});

// Spec: SCN-325, FR-397, FR-914, IMPS-30
test("SCN-325: A queued Answer waits for a Page", async (t) => {
  const { server, board } = await boardWithPages(t, 0);
  const said = await board("/answer", { text: "hi" });
  const page = await server.page("default");
  const { job } = await page.answerJob("answer", (data) => [fixtures.answerElement("a1", data)]);
  assert.equal(job.jobId, said.json.jobId);
  const posted = await server.waitForEvent("AnswerPosted");
  assert.deepEqual([posted.ids, posted.board], [["a1"], "default"]);
});

// Spec: SC-023, FR-026, IMPS-31
test("SC-023: Blank text", async (t) => {
  const { board, pages: [page] } = await boardWithPages(t, 1);
  const reply = await board("/answer", { text: "   " });
  assert.deepEqual([reply.status, reply.json.errorCode, reply.json.board], [400, "InvalidText", "default"]);
  assert.equal(page.jobs().length, 0);
});

// Spec: SCN-273, FR-026, IMPS-31
test("SCN-273: An Answer which the Board Server refuses", async (t) => {
  const { server, board, pages: [page] } = await boardWithPages(t, 1);
  for (const [body, errorCode] of [[{ text: "x".repeat(2001) }, "InvalidText"], [{ text: "hi", at: { x: 1 } }, "InvalidAt"]]) {
    const reply = await board("/answer", body);
    assert.deepEqual([reply.status, reply.json.errorCode, reply.json.board], [400, errorCode, "default"]);
  }
  for (const [rawBody, errorCode] of [["{}", "InvalidText"], ["not json", "InvalidJson"]]) {
    const reply = await fixtures.request(server.controlPort, "POST", "/v1/boards/default/answer", { rawBody });
    assert.deepEqual([reply.status, reply.json.errorCode], [400, errorCode]);
  }
  assert.equal(page.jobs().length, 0);
});

// Spec: SCN-396, FR-033, IMPS-45, IMPS-49, IMPS-51
test("SCN-396: No Page finishes a Job", async (t) => {
  const { server, board, pages: [first, second, third] } = await boardWithPages(t, 3, { flags: ["--job-timeout-ms", "1000"] });
  const shot = await board("/screenshot", {});
  assert.deepEqual([shot.status, shot.json.errorCode], [504, "JobTimeout"]);
  assert.deepEqual([first, second, third].map((page) => page.jobs("screenshot").length), [1, 1, 0]);
  assert.equal(server.allEvents("JobRetried").length, 1);
});

// Spec: SC-022, FR-033, IMPS-55
test("SC-022: The Leader Page closes", async (t) => {
  const { board, pages: [first, second] } = await boardWithPages(t, 2);
  first.close();
  await second.waitFor("leaderChanged", (data) => data.isLeader === true);
  const [again] = await Promise.all([board("/screenshot", {}), second.answerJob("screenshot", () => ({ isOk: true, png: fixtures.TINY_PNG_BASE64 }))]);
  assert.equal(again.status, 200);
});

// Spec: SCN-342, FR-534, IMPS-172
test("SCN-342: A Screenshot with a bad scale", async (t) => {
  const { board, pages: [page] } = await boardWithPages(t, 1);
  for (const scale of [0, 2, "0.5"]) {
    const bad = await board("/screenshot", { scale });
    assert.deepEqual([bad.status, bad.json.errorCode], [400, "InvalidScale"], String(scale));
  }
  assert.equal(page.jobs().length, 0);
});

// Spec: SC-109, FR-405
test("SC-109: A smaller Screenshot", async (t) => {
  const { board, pages: [page] } = await boardWithPages(t, 1);
  const [shot, { job }] = await Promise.all([board("/screenshot", { scale: 0.5 }), page.answerJob("screenshot", () => ({ isOk: true, png: fixtures.TINY_PNG_BASE64 }))]);
  assert.deepEqual([shot.status, job.scale, "region" in job], [200, 0.5, false], "a Screenshot of the whole view has no region");
});

// Spec: SC-024, FR-404, FR-405
test("SC-024: Screenshot", async (t) => {
  const { server, board, pages: [page] } = await boardWithPages(t, 1);
  const [shot] = await Promise.all([board("/screenshot", {}), page.answerJob("screenshot", () => ({ isOk: true, png: fixtures.TINY_PNG_BASE64 }))]);
  assert.equal(path.dirname(shot.json.path), path.join(server.dataRoot, "screenshots"));
  assert.match(path.basename(shot.json.path), /^shot-default-\d+\.png$/);
  assert.equal(fs.readFileSync(shot.json.path).toString("base64"), fixtures.TINY_PNG_BASE64);
});

// Spec: FR-404, FR-405
test("given the Page answers a Screenshot Job with bytes that are no PNG, when the Agent asks for a Screenshot, then the reply is 502 JobFailed", async (t) => {
  const { board, pages: [page] } = await boardWithPages(t, 1);
  const [broken] = await Promise.all([board("/screenshot", {}), page.answerJob("screenshot", () => ({ isOk: true, png: "bm90IGEgcG5n" }))]);
  assert.deepEqual([broken.status, broken.json.errorCode], [502, "JobFailed"]);
});

// Spec: SCN-324, FR-437, FR-438
test("SCN-324: Auto send is off after the load of a Board", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1, { flags: SETTLE_NOW_FLAGS });
  await page.elements([fixtures.textElement("m0", "before auto send")]);
  // Why: With auto send off, the tick that counts a Settled text sends sendStatusChanged in place of MessageReceived.
  await fixtures.assertNoEventUntil(
    () => page.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 1),
    () => server.allEvents("MessageReceived").length,
    "auto send is off after the load",
  );
});

// Spec: SC-010, FR-070, FR-074
test("SC-010: A new text", async (t) => {
  const { server, pages: [page] } = await boardWithAutoSend(t);
  await page.elements([fixtures.textElement("m1", "hello", { y: 200 })], null);
  const received = await server.waitForEvent("MessageReceived");
  assert.deepEqual([received.id, received.text, received.board], ["m1", "hello", "default"]);
});

// Spec: SC-011, FR-070, FR-074
test("SC-011: Text that a Person is typing", async (t) => {
  const { server, pages: [page, other] } = await boardWithAutoSend(t, { flags: SETTLE_NOW_FLAGS });
  await page.elements([fixtures.textElement("m1", "hel", { y: 200 })], "m1");
  // Why: The other Page leaves the finished text m2 after "hel", so when m2 is reported, a report of "hel" would have come too.
  await fixtures.assertNoEventUntil(
    async () => {
      await other.elements([fixtures.textElement("m2", "barrier", { y: 600 })], null);
      await server.waitForEvent("MessageReceived", (event) => event.id === "m2");
    },
    () => server.allEvents("MessageReceived").filter((event) => event.id === "m1").length,
    "a text that the Person still types is not reported",
  );
  await page.elements([fixtures.textElement("m1", "hello", { y: 200, version: 2 })], null);
  await server.waitForEvent("MessageReceived", (event) => event.id === "m1");
  assert.deepEqual(server.allEvents("MessageReceived").filter((event) => event.id === "m1").map((event) => event.text), ["hello"]);
});

// Spec: SC-012, FR-070, FR-074
test("SC-012: An edit", async (t) => {
  const { server, pages: [page] } = await boardWithAutoSend(t);
  await page.elements([fixtures.textElement("m1", "hello", { y: 200 })], null);
  await server.waitForEvent("MessageReceived");
  await page.elements([fixtures.textElement("m1", "hello world", { y: 200, version: 3 })]);
  assert.equal((await server.waitForEvent("MessageEdited")).text, "hello world");
  assert.deepEqual(server.allEvents("MessageReceived").map((event) => event.text), ["hello"]);
});

// Spec: SC-204, FR-070, FR-074
test("SC-204: A quiet Board still auto-sends", async (t) => {
  const { server, pages: [page] } = await boardWithAutoSend(t);
  await page.elements([fixtures.textElement("m1", "hello", { y: 200 })], "m1");
  await page.elements([], null);
  const received = await server.waitForEvent("MessageReceived");
  assert.deepEqual([received.id, received.text], ["m1", "hello"]);
});

// Spec: SC-014, FR-074
test("SC-014: A drawing", async (t) => {
  const { server, pages: [page] } = await boardWithAutoSend(t);
  await page.elements([fixtures.element("pen1", { type: "freedraw", points: [[0, 0], [5, 5]] })]);
  await server.waitForEvent("DrawingAdded", (event) => event.totalDrawingCount === 1);
  await page.elements(["pen2", "pen3"].map((id) => fixtures.element(id, { type: "freedraw", points: [[0, 0], [5, 5]] })));
  const added = await server.waitForEvent("DrawingAdded", (event) => event.totalDrawingCount === 3);
  assert.equal(added.addedDrawingCount, 2);
});

// Spec: SCN-397, IMPS-59, FR-917, ADR-54
test("SCN-397: Two sessions set the Signal", async (t) => {
  const { server, board, pages } = await boardWithPages(t, 2);
  const watch = server.watch("default", { watcherName: "wb-a", session: "k1" });
  await watch.waitFor("WatchStarted");
  assert.equal((await board("/activity", { session: "k1", activity: "working" })).json.signal, "working");
  assert.equal((await board("/activity", { session: "k2", activity: "reading" })).json.signal, "working", "working wins over reading");
  assert.equal((await board("/activity", { session: "k1", activity: "waiting" })).json.signal, "reading");
  for (const page of pages) {
    await page.waitFor("signalChanged", (data) => data.signal === "reading");
    assert.deepEqual(page.all("signalChanged").map((data) => data.signal), ["waiting", "working", "reading"]);
  }
  watch.close();
});

// Spec: FR-417, IMPS-60
test("given a watched Board, when a session posts an unknown activity, then the reply is InvalidActivity and the Signal stays", async (t) => {
  const { server, board } = await boardWithPages(t, 1);
  const watch = server.watch("default", { watcherName: "wb-a", session: "k1" });
  await watch.waitFor("WatchStarted");
  assert.equal((await board("/activity", { session: "k1", activity: "reading" })).json.signal, "reading");
  assert.equal((await board("/activity", { session: "k1", activity: "bad" })).json.errorCode, "InvalidActivity");
  assert.equal((await board("/status")).json.signal, "reading");
  watch.close();
});

// Spec: SCN-620, GL-3, FR-1206, IMPS-719
test("SCN-620: when an activity comes with a session of 65 characters, then the reply is 400 InvalidSession and the Signal stays", async (t) => {
  const { server, board } = await boardWithPages(t, 1);
  const watch = server.watch("default", { watcherName: "wb-a", session: "k1" });
  await watch.waitFor("WatchStarted");
  const before = (await board("/status")).json.signal;
  const refused = await board("/activity", { session: "x".repeat(65), activity: "reading" });
  assert.deepEqual([refused.status, refused.json.errorCode], [400, "InvalidSession"]);
  assert.equal((await board("/status")).json.signal, before);
  watch.close();
});

// Spec: FR-083, FR-449, IMPS-79, IMPS-81
test("given two Pages, when a Page posts a PNG and an SVG file, then the other Page gets only the PNG and the SVG is refused", async (t) => {
  const { server, pages: [first, second] } = await boardWithPages(t, 2);
  assert.deepEqual(first.all("streamOpened")[0].files, []);
  const reply = await first.post("/api/files", { files: [PNG_FILE, SVG_FILE] });
  assert.deepEqual([reply.json.addedFileCount, reply.json.refusedFiles.map((file) => file.fileId)], [1, ["file0002abcd"]]);
  assert.deepEqual((await second.waitFor("filesAdded")).files, [PNG_FILE]);
  assert.equal(first.all("filesAdded").length, 0, "the sender does not get its own file back");
  assert.equal(server.allEvents("FileRefused")[0].fileId, "file0002abcd");
  assert.equal((await first.post("/api/files", { files: [PNG_FILE] })).json.addedFileCount, 0, "a known file is not added twice");
});

// Spec: FR-452, IMPS-82, IMPS-83
test("given a Page posted an image file, when the Server stops and starts, then the file and its image Element come back", async (t) => {
  const { server, pages: [first] } = await boardWithPages(t, 1);
  await first.post("/api/files", { files: [PNG_FILE] });
  assert.deepEqual(fixtures.readJson(path.join(server.pathsOf("default").files, "file0001abcd.json")), { formatVersion: 1, ...PNG_FILE });
  await first.elements([fixtures.element("pic", { type: "image", fileId: PNG_FILE.id })]);
  assert.equal(await server.stop(), 0);
  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  await later.openBoard("default");
  const [opened] = (await later.page("default")).all("streamOpened");
  assert.deepEqual([opened.files, opened.elements.map((element) => element.fileId)], [[PNG_FILE], [PNG_FILE.id]]);
});

// Spec: SC-050, FR-004
test("SC-050: The Board comes back", async (t) => {
  const { page, token, later, board } = await restartedBoardWithDraft(t);
  assert.equal(page.all("streamCloseAnnounced")[0].reason, "stopped");
  assert.equal(later.tokenOf("default"), token, "the Token stays, so an open Page can come back");
  assert.deepEqual((await board("/board")).json.items.map((item) => item.text), ["sent", "draft"]);
});

// Spec: SCN-332, FR-004, FR-076
test("SCN-332: The unsent changes after a restart", async (t) => {
  const { later } = await restartedBoardWithDraft(t);
  const opened = await later.page("default");
  await opened.waitFor("sendStatusChanged", (status) => status.unsentChangeCount === 1);
  assert.equal((await opened.send()).json.sentCount, 1);
  assert.deepEqual(later.allEvents("MessagesSent")[0].messages.map((message) => message.text), ["draft"]);
});

// Spec: SCN-446, NFR-006, IMPS-543, IMPS-568
test("SCN-446: The version of Events and replies", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "hello")]);
  const replies = [await page.send(), await server.control("/v1/status"), await server.control("/v1/nothing")];
  assert.deepEqual(replies.map((reply) => [reply.status, reply.json.formatVersion]), [[200, 2], [200, 2], [404, 2]]);
  const events = server.events();
  assert.ok(events.length >= 4);
  assert.ok(events.every((event) => event.formatVersion === 2));
});

// Spec: SC-042, NFR-005
test("SC-042: Board Token not in the log", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  const token = server.tokenOf("default");
  await page.elements([fixtures.textElement("m1", `my token is ${token}`)]);
  await page.send();
  assert.equal(server.allEvents("MessagesSent").length, 1);
  assert.equal(fs.readFileSync(server.logPath, "utf8").includes(token), false, "server.log holds a Token");
  assert.equal((server.output.stdout + server.output.stderr).includes(token), false, "the output holds a Token");
});

// Spec: SCN-408, NFR-005
test("SCN-408: A new start empties server.log", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "hello")]);
  await page.send();
  await server.stop();
  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  // Why: The start is known from the standard output, which the Server writes before the line in server.log.
  await later.waitForEvent("ServerStarted");
  assert.deepEqual(later.events().map((event) => event.event), ["ServerStarted"]);
});

// Spec: SCN-323, FR-004, FR-014, IMPS-74
test("SCN-323: A text of the saved Board is not news", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "old note")]);
  await server.stop();
  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  await later.openBoard("default");
  const opened = await later.page("default");
  await opened.post("/api/auto-send", { isAutoSendOn: true });
  await opened.elements([fixtures.textElement("m2", "new note", { y: 300 })]);
  const received = await later.waitForEvent("MessageReceived");
  assert.equal(received.text, "new note");
  // Why: "old note" is older than "new note", so a report of it would come no later than the report of "new note".
  assert.deepEqual(later.allEvents("MessageReceived").map((event) => event.id), ["m2"]);
});

// Spec: SC-195, FR-299, FR-739, IMPS-75
test("SC-195: Auto send counts as a Send", async (t) => {
  const { board, server, pages: [page] } = await boardWithAutoSend(t);
  const { sendCount } = (await board("/status")).json;
  await page.elements([fixtures.textElement("m2", "new note > Z", { y: 300 })]);
  const received = await server.waitForEvent("MessageReceived");
  assert.deepEqual([received.text, received.to], ["new note > Z", ["Z"]]);
  assert.deepEqual((await page.waitFor("mentionUnmatched")).names, ["Z"]);
  const sends = (await board(`/sends?since=${sendCount}`)).json;
  assert.deepEqual([sends.sendCount, sends.sends.length], [sendCount + 1, 1]);
});

// Spec: SC-013, FR-014
test("SC-013: Answers are not Messages", async (t) => {
  const { board, server, pages: [page] } = await boardWithAutoSend(t);
  await Promise.all([board("/answer", { text: "hi" }), page.answerJob("answer", (data) => [fixtures.answerElement("a1", data)])]);
  // Why: The text m3 comes after the Answer, so when m3 is reported, a report of the Answer would have come too.
  await fixtures.assertNoEventUntil(
    async () => {
      await page.elements([fixtures.textElement("m3", "after the answer", { y: 900 })]);
      await server.waitForEvent("MessageReceived", (event) => event.id === "m3");
    },
    () => server.allEvents("MessageReceived").filter((event) => event.id !== "m3").length,
    "an Answer is no Message",
  );
});

// Spec: SCN-265, FR-913
test("SCN-265: Two texts with the same words", async (t) => {
  const { server, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "ok"), fixtures.textElement("m2", "ok", { y: 300 })]);
  await page.send();
  assert.deepEqual(server.allEvents("MessagesSent")[0].messages.map((message) => [message.id, message.text]), [["m1", "ok"], ["m2", "ok"]]);
});

// Spec: SC-227, FR-254
test("SC-227: given a Message that the Agent read, when an Answer comes without at, then the Answer starts one step to the left, just below it", async (t) => {
  const { board, pages: [page] } = await boardWithPages(t, 1);
  await page.elements([fixtures.textElement("m1", "question", { x: 100, y: 100, height: 60 })]);
  await page.send();
  const [said] = await Promise.all([board("/answer", { text: "5", answeredId: "m1" }), page.answerJob("answer", (data) => [fixtures.answerElement("a1", data)])]);
  assert.deepEqual([said.json.x, said.json.y], [100 - 40, 168], "x = the left edge - answerStepPx (40)");
});

// Spec: SCN-394, FR-415, IMPS-55
test("SCN-394: The first Page finishes an Answer Job late", async (t) => {
  const { board, pages: [first, second] } = await boardWithPages(t, 2, { flags: ["--job-timeout-ms", "1000"] });
  const saying = board("/answer", { text: "hi" });
  const job = await first.takeJob("answer");
  await second.answerJob("answer", (data) => [fixtures.answerElement("a1", data)]);
  assert.equal((await saying).status, 200);
  const late = await first.post("/api/job", { jobId: job.jobId, isOk: true, elements: [fixtures.answerElement("a2", job)] });
  assert.deepEqual([late.status, late.json.errorCode], [409, "UnknownJob"]);
  assert.deepEqual((await board("/board")).json.items.map((item) => item.id), ["a1"]);
});

// Spec: SCN-483, FR-1052
test("SCN-483: An unload with a waiting Answer", async (t) => {
  const { server, board } = await boardWithPages(t, 0);
  await server.createBoard("other");
  const queued = await board("/answer", { text: "hi" });
  assert.equal(queued.status, 202);
  await board("/close", {});
  const failed = await server.waitForEvent("AnswerFailed");
  assert.deepEqual([failed.jobId, failed.errorCode, failed.board], [queued.json.jobId, "BoardNotLoaded", "default"]);
});

// Spec: SC-226, FR-423, FR-425, FR-918, FR-919, FR-922
test("SC-226: The line height", async (t) => {
  const { server, board, pages: [page] } = await boardWithPages(t, 1, { flags: ["--line-height", "1.5"] });
  assert.equal((await board("/open", {})).json.lineHeight, 1.5);
  assert.equal(await answerWithLineHeight(board, page, "old"), 1.5);
  assert.equal((await board("/open", { lineHeight: 2 })).json.lineHeight, 2);
  assert.equal(await answerWithLineHeight(board, page, "new"), 2);
  const wrong = await board("/open", { lineHeight: 4 });
  assert.deepEqual([wrong.status, wrong.json.errorCode], [400, "InvalidLineHeight"]);
  await server.stop();

  const later = await fixtures.startServer(t, { dataRoot: server.dataRoot });
  const again = await later.openBoard("default");
  assert.equal((await again("/open", {})).json.lineHeight, 2);
  const { elements } = (await later.page("default")).all("streamOpened")[0];
  assert.deepEqual(elements.map((element) => [element.id, element.lineHeight]), [["old", 1.5], ["new", 2]]);
  const refused = await fixtures.launchServer(t, { flags: ["--line-height", "4"] });
  assert.equal(await refused.waitForExit(), 2);
  assert.equal(refused.events().at(-1).reason, "InvalidConfig");
});

// Spec: SCN-406, FR-423, FR-425
test("SCN-406: A new line height leaves the old texts", async (t) => {
  const { server, board, pages: [page] } = await boardWithPages(t, 1, { flags: ["--line-height", "1.5"] });
  assert.equal(await answerWithLineHeight(board, page, "old"), 1.5);
  assert.equal((await board("/open", { lineHeight: 2 })).json.lineHeight, 2);
  assert.equal((await page.waitFor("lineHeightChanged")).lineHeight, 2);
  assert.equal(await answerWithLineHeight(board, page, "new"), 2);
  const { elements } = (await server.page("default")).all("streamOpened")[0];
  assert.deepEqual(elements.map((element) => [element.id, element.lineHeight]), [["old", 1.5], ["new", 2]]);
});

// Spec: SCN-310, IMPS-251, IMPS-252, IMPS-253, IMPS-254
test("SCN-310: The addresses of the two APIs", async (t) => {
  const server = await fixtures.startServer(t);
  for (const id of ["hiring", "ramen-costs"]) {
    await server.createBoard(id);
    const page = await server.page(id);
    assert.equal(page.all("streamOpened")[0].boardId, id);
    assert.equal((await server.control(`/v1/boards/${id}/status`)).json.id, id);
  }
  assert.equal((await server.control("/v1/status")).json.loadedCount, 2);
  assert.equal((await server.control("/v1/boards")).json.boards.length, 2);
  const get = (target) => fixtures.request(server.port, "GET", target);
  for (const target of ["/b/hiring/", "/app.js", "/page/scene-import.mjs"]) assert.equal((await get(target)).status, 200, target);
  assert.equal((await get("/favicon.ico")).status, 204);
  const home = await get("/");
  assert.deepEqual([home.status, home.headers.location], [302, "/b/default/"]);
  for (const target of ["/v1/status", "/v1/boards"]) assert.equal((await get(target)).status, 404, target);
});

// Spec: SCN-357, IMPS-197
test("SCN-357: The CA certificate without the Board Token", async (t) => {
  const server = await fixtures.startServer(t);
  fs.mkdirSync(server.pathsOfDataRoot.lan.folder, { recursive: true });
  fs.writeFileSync(server.pathsOfDataRoot.lan.ca, "a CA file");
  assert.equal((await fixtures.request(server.port, "GET", "/ca.crt")).status, 404, "a local Server gives no CA certificate");
});

// Summary: Playwright tests of the talk: a Person writes and draws on the real Page, sends, and the Agent answers.

import aliveCheck from "../integration/alive-check-api.test.js";
import { CLEAR_X, box, expect, boardServerFixtures, note, settlePageTasks, test } from "./page-actions.mjs";

const { aliveApi, ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS } = aliveCheck;

const NOTHING_NEW = "Nothing new since your last Send.";
// Why: IMPS-376 gives the Page 500 ms to post a closed text.
const CLOSED_TEXT_POST_LIMIT_MS = 500;

// Summary: recordClosedTextPosts shall make the Page note the time of its own clock at each post of Elements with no open text editor.
// Why: The time comes from the fake clock of the Page, so the check does not depend on how fast the computer runs the test.
// @purity non-pure
function recordClosedTextPosts(page) {
  return page.addInitScript(() => {
    // @purity non-pure
    window.closedTextPostTimes = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const body = init && typeof init.body === "string" ? init.body : "";
      if (String(input).endsWith("/api/elements") && body.includes("\"editingId\":null")) window.closedTextPostTimes.push(Date.now());
      return originalFetch(input, init);
    };
  });
}

// Summary: sendTexts shall write and send one text for each word, and return after the Board Server has every Send.
// @purity non-pure
async function sendTexts(board, person, words) {
  for (const [index, word] of words.entries()) {
    await person.writeText({ x: CLEAR_X, y: 100 + index * 100 }, word);
    await person.send();
    await board.waitForSend(index + 1);
    await expect(person.count).toHaveCount(0);
  }
}

// Spec: SCN-285, UC-11.OK, FR-315, IMPS-376
test("SCN-285: A closed text reaches the Board Server", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true, prepare: recordClosedTextPosts });
  await person.startText({ x: CLEAR_X, y: 100 }, "hello");
  await person.page.keyboard.press("Escape");
  const closedAtMs = await person.page.evaluate(() => Date.now());
  expect(await person.texts()).toEqual(["hello"]);
  await settlePageTasks(person.page);
  // Why: runFor fires each timer at its own time, so the time that the Page notes is the time of its timer.
  await person.page.clock.runFor(CLOSED_TEXT_POST_LIMIT_MS);
  await boardServerFixtures.until(async () => (await board.items()).some((item) => item.text === "hello"), "the text on the Server");
  const [postedAtMs] = await person.page.evaluate(() => window.closedTextPostTimes);
  expect(postedAtMs - closedAtMs).toBeLessThanOrEqual(CLOSED_TEXT_POST_LIMIT_MS);
});

// Spec: SCN-602, UC-11.OK, FR-1146, IMPS-685
test("SCN-602: No notice after a Send", async ({ board }) => {
  const person = await board.open();
  await person.writeText({ x: CLEAR_X, y: 100 }, "hello");
  await expect(person.count).toHaveText("1");
  await person.send();
  const sent = await board.waitForSend(1);
  await expect(person.count).toHaveCount(0);
  await expect(person.notice).toHaveCount(0);
  expect(sent.messages.map((message) => message.text)).toEqual(["hello"]);
});

// Spec: SC-222, UC-11.OK, FR-806, FR-807
test("SC-222: A Send right after the Person closes the text editor", async ({ board }) => {
  const person = await board.open();
  // Why: The text editor closes and Send comes at once, with no time between.
  await person.startText({ x: CLEAR_X, y: 200 }, "second");
  const at = await person.sendButton.boundingBox();
  const replied = person.page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/send"));
  await person.page.keyboard.press("Escape");
  await person.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  const sent = await board.waitForSend(1);
  expect(sent.messages.map((message) => message.text)).toEqual(["second"]);
  // Why: A notice of nothing new would come with the reply of the Send, so the check waits until the Page has handled the reply.
  await replied;
  await settlePageTasks(person.page);
  await expect(person.notice.filter({ hasText: NOTHING_NEW })).toHaveCount(0);
});

// Spec: SC-223, UC-11.OK, FR-808
// Why: The other row of SC-223, a Send while the disk is full, is in refusals.spec.mjs.
test("SC-223: The words after a Send (nothing new)", async ({ board }) => {
  const person = await board.open();
  await sendTexts(board, person, ["hello"]);
  await person.send();
  await expect(person.notice).toContainText(NOTHING_NEW);
});

// Spec: SCN-239, UC-11.RJ1, FR-433, FR-808, IMPS-70
test("SCN-239: A Send with nothing new", async ({ board }) => {
  const person = await board.open();
  await sendTexts(board, person, ["first", "second", "third"]);
  await person.send();
  // Why: The notice comes with the reply of the Send, so the Board Server has handled the Send when the notice shows.
  await expect(person.notice).toContainText(NOTHING_NEW);
  expect((await board.status()).sendCount).toBe(3);
  expect(board.sends().length).toBe(3);
});

// Spec: SCN-271, UC-11.OK, FR-072, FR-431, FR-432, IMPS-66, IMPS-67, IMPS-68, IMPS-69
test("SCN-271: A Send takes the open text and every change", async ({ board }) => {
  await board.seed([box("r1", 100, 100, 200, 100, { backgroundColor: "#ffec99" })], { isSent: true });
  const person = await board.open();
  const posts = [];
  person.page.on("request", (request) => {
    // @purity non-pure
    if (request.method() !== "POST") return;
    const route = new URL(request.url()).pathname.split("/api/")[1];
    if (route === "send" || (route === "elements" && request.postData().includes("hello"))) posts.push(route);
  });
  await person.drag({ x: 150, y: 150 }, { x: 250, y: 150 });
  await person.page.keyboard.press("Escape");
  await person.startText({ x: 500, y: 400 }, "hello");
  await person.send();
  await expect(person.editor).toHaveCount(0);
  const sent = await board.waitForSend(2);
  expect(sent.messages.map((message) => message.text)).toEqual(["hello"]);
  expect(sent.boardChanges.map((change) => [change.id, change.changedAspects])).toEqual([["r1", ["moved"]]]);
  expect([posts[0], posts.at(-1)]).toEqual(["elements", "send"]);
  expect((await board.status()).unsentChangeCount).toBe(0);
});

// Spec: SCN-423, UC-11.OK, FR-073
for (const [system, keys] of [["Windows", "Control+Shift+Enter"], ["a Mac", "Meta+Shift+Enter"]]) {
  test(`SCN-423: A Send with the keyboard (${system}, ${keys})`, async ({ board }) => {
    const person = await board.open();
    await person.startText({ x: CLEAR_X, y: 100 }, "hello");
    await person.page.keyboard.press(keys);
    await expect(person.editor).toHaveCount(0);
    const sent = await board.waitForSend(1);
    expect(sent.messages.map((message) => message.text)).toEqual(["hello"]);
    expect(board.sends().length).toBe(1);
  });
}

// Spec: SC-221, UC-11.OK, FR-314
test("SC-221: Two Pages, one Send", async ({ board }) => {
  const first = await board.open();
  const second = await board.open();
  await first.writeText({ x: CLEAR_X, y: 100 }, "only once");
  await expect.poll(() => second.texts()).toEqual(["only once"]);
  await first.send();
  await board.waitForSend(1);
  const read = await board.tool("read_messages");
  expect(read.match(/only once/g)).toHaveLength(1);
  // Why: A later Send of the second Page is the barrier: a copy of the first text or of its Send would come before it.
  await second.writeText({ x: CLEAR_X, y: 200 }, "from the second");
  await second.send();
  const later = await board.waitForSend(2);
  expect(later.messages.map((message) => message.text)).toEqual(["from the second"]);
  expect(board.sends().length).toBe(2);
});

// Spec: SCN-270, UC-19.OK, FR-923
test("SCN-270: The unsent count leaves out the text in the editor", async ({ board }) => {
  await board.seed([box("a", 100, 100, 80, 80, { backgroundColor: "#ffec99" }), box("b", 100, 300, 80, 80, { backgroundColor: "#ffec99" })], { isSent: true });
  const person = await board.open();
  await person.drag({ x: 140, y: 140 }, { x: 240, y: 140 });
  await person.page.keyboard.press("Escape");
  await person.drag({ x: 140, y: 340 }, { x: 240, y: 340 });
  await person.page.keyboard.press("Escape");
  await expect(person.count).toHaveText("2");
  await person.startText({ x: 500, y: 400 }, "hel");
  // Why: The Page posts the open text too, so the Server has it before the number is read.
  await boardServerFixtures.until(async () => (await board.items()).some((item) => item.text === "hel"), "the open text on the Server");
  // Why: The Board Server counts the lines of the next Send and tells the Pages, so its count after the open text is what the Page shows.
  expect((await board.status()).unsentChangeCount).toBe(2);
  await expect(person.count).toHaveText("2");
});

// Spec: SCN-414, UC-19.OK, FR-428, IMPS-65
test("SCN-414: The number on the Send button is the number of lines", async ({ board }) => {
  const person = await board.open();
  await board.draw(Array.from({ length: 10 }, (_, i) => (
    { id: `p${i}`, type: "rectangle", x: (i % 5) * 80, y: Math.floor(i / 5) * 80, width: 60, height: 60, backgroundColor: "#a5d8ff", fillStyle: "solid" })), { x: 100, y: 100 });
  await expect.poll(async () => (await person.elements()).length).toBe(10);
  await expect(person.count).toHaveCount(0);
  await person.page.keyboard.press("Control+A");
  await person.drag({ x: 290, y: 130 }, { x: 390, y: 130 });
  await person.page.keyboard.press("Escape");
  await expect.poll(async () => (await person.element("p9")).x).toBeCloseTo(520, 0);
  await expect(person.count).toHaveText("1");
  await person.writeText({ x: CLEAR_X, y: 500 }, "hello");
  await expect(person.count).toHaveText("2");
  await person.send();
  await expect(person.count).toHaveCount(0);
  await board.seed(Array.from({ length: 120 }, (_, i) => note(`n${i}`, `note ${i}`, 1200 + (i % 10) * 120, Math.floor(i / 10) * 40)));
  await expect(person.count).toHaveText("120");
});

// Summary: lineHeightOf shall return the line height of the text with these words on a Page.
// @purity non-pure
async function lineHeightOf(person, text) {
  return (await person.elements()).find((element) => element.text === text)?.lineHeight;
}

// Spec: SC-228, UC-11.OK, FR-320, IMPS-371, IMPS-377
test("SC-228: A first key and a new text", async ({ board }) => {
  await board.call("/open", { lineHeight: 1.8 });
  const person = await board.open();
  await person.page.keyboard.press("t");
  expect(await person.activeTool()).toBe("text");
  await person.clickAt({ x: CLEAR_X, y: 100 });
  await expect(person.editor).toBeVisible();
  await person.page.keyboard.type("first");
  await person.closeEditor();
  expect(await lineHeightOf(person, "first")).toBe(1.8);
});

// Spec: SCN-319, UC-11.OK, FR-320, IMPS-377
test("SCN-319: A new text after a change of the line height", async ({ board }) => {
  await board.call("/open", { lineHeight: 1.8 });
  const person = await board.open();
  await person.writeText({ x: CLEAR_X, y: 100 }, "first");
  expect(await lineHeightOf(person, "first")).toBe(1.8);
  await board.tool("open_board", { lineHeight: 2 });
  // Why: The new line height comes with an event of the stream, so a later text shows it; each try writes a text of its own.
  let attempt = 0;
  await expect(async () => {
    // @purity non-pure
    attempt += 1;
    const text = `later ${attempt}`;
    await person.writeText({ x: CLEAR_X, y: 200 + attempt * 60 }, text);
    expect(await lineHeightOf(person, text)).toBe(2);
    expect(await lineHeightOf(person, "first")).toBe(1.8);
  }).toPass({ timeout: 10000 });
});

// Spec: SCN-286, UC-11.OK, FR-977
test("SCN-286: The line height of a text in a shape", async ({ board }) => {
  await board.call("/open", { lineHeight: 2 });
  await board.seed([
    box("r1", 100, 100, 300, 200, { boundElements: [{ id: "r1-t", type: "text" }] }),
    note("r1-t", "one line", 206, 187, { containerId: "r1", textAlign: "center", verticalAlign: "middle" }),
  ]);
  const person = await board.open();
  await person.openEditorAt({ x: 250, y: 200 });
  await person.page.keyboard.press("End");
  await person.page.keyboard.press("Enter");
  await person.page.keyboard.type("two");
  await person.closeEditor();
  const label = await person.element("r1-t");
  expect([label.originalText, label.lineHeight]).toEqual(["one line\ntwo", 1.25]);
});

// Spec: SCN-318, UC-11.OK, FR-299, IMPS-73, IMPS-74, IMPS-75
test("SCN-318: Auto send counts an edited text as a Send", async ({ board }) => {
  const person = await board.open();
  await person.autoButton.click();
  await expect(person.autoButton).toHaveAttribute("aria-pressed", "true");
  await person.writeText({ x: CLEAR_X, y: 100 }, "hello");
  await boardServerFixtures.until(() => board.server.allEvents("MessageReceived").find((event) => event.board === board.id), "the Event of the first text");
  const before = (await board.status()).sendCount;
  await person.openEditorAt({ x: CLEAR_X + 20, y: 110 });
  await person.page.keyboard.press("End");
  await person.page.keyboard.type(" > Z");
  await person.closeEditor();
  await expect(person.notice).toContainText("No watcher named Z on this board.");
  expect((await board.status()).sendCount).toBe(before + 1);
  expect(await board.tool("read_messages")).toContain("hello > Z");
});

// Summary: recordMarks shall make the Page note each Status mark that the palette shows from now on, in order.
// @purity non-pure
function recordMarks(person) {
  return person.page.evaluate(() => {
    // @purity non-pure
    window.grwbE2eMarks = [];
    const markOf = () => [...(document.querySelector(".wbp-mark")?.classList || [])].find((name) => name.startsWith("wbp-") && name !== "wbp-btn" && name !== "wbp-mark");
    const note = () => {
      // @purity non-pure
      const mark = markOf();
      if (mark && window.grwbE2eMarks[window.grwbE2eMarks.length - 1] !== mark) window.grwbE2eMarks.push(mark);
    };
    note();
    new MutationObserver(note).observe(document.querySelector(".wbp"), { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
  });
}

// Spec: SCN-570, UC-19.OK, FR-180, FR-1113, IMPS-678
// Why: The MCP ReadHoldTimer holds the eye for three seconds after the read reply (4.4.10 and 4.4.12).
// This test checks the order on the real Page: waiting, the eye, then the turning arc.
test("SCN-570: The eye, then the spinner after a read", async ({ board }) => {
  // Why: read_messages needs a Send to read (UnknownSend before the first Send).
  await board.seed([note("q1", "What next?", 500, 100)], { isSent: true });
  const person = await board.open();
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await recordMarks(person);
  await board.tool("read_messages");
  await expect(person.mark).toHaveClass(/wbp-working/, { timeout: 5000 });
  expect(await person.page.evaluate(() => window.grwbE2eMarks)).toEqual(["wbp-waiting", "wbp-reading", "wbp-working"]);
  watch.close();
});

// Spec: SCN-670, SCN-673, FR-039, FR-1114, FR-1271, FR-1274, IMPS-59
test("A first drawing starts work and a superseded Answer leaves the newer activity in place", async ({ board }) => {
  const person = await board.open();
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await board.tool("draw_table", { rows: [["Plan"]], at: { x: CLEAR_X, y: 100 } });
  await expect(person.mark).toHaveClass(/wbp-working/);
  await recordMarks(person);

  // Why: Holding the Page's Answer result lets a new post supersede the Answer before the server accepts it.
  let acceptAnswerRoute;
  const answerRoute = new Promise((resolve) => { acceptAnswerRoute = resolve; });
  await person.page.route("**/api/job", acceptAnswerRoute, { times: 1 });
  const answer = board.tool("write_answer", { text: "Ready.", at: { x: CLEAR_X, y: 400 } });
  const route = await Promise.race([
    boardServerFixtures.withLimit(answerRoute, "the Answer result from the Page", 5000),
    answer.then(() => { throw new Error("the Answer finished before the Page result was released"); }),
  ]);
  try {
    await board.tool("show_activity", { activity: "working" });
  } finally {
    await route.continue();
  }
  await answer;

  // Why: The next post uses the same ordered sender as Answer completion, so the Page reaches reading after either outcome.
  await board.tool("show_activity", { activity: "reading" });
  await expect(person.mark).toHaveClass(/wbp-reading/);
  expect(await person.page.evaluate(() => window.grwbE2eMarks)).toEqual(["wbp-working", "wbp-reading"]);
  await board.tool("show_activity", { activity: "waiting" });
  expect(await board.tool("read_status")).toContain("signal=waiting");
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await person.page.reload();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  watch.close();
});

// Spec: SCN-629, FR-1277, FR-1278
test("SCN-629: Removing a session reveals reading on the Page", async ({ scope, openOn }) => {
  const context = await aliveApi(scope.t, { pageLibrariesFolder: process.env.GRWB_VENDOR_COPIES_FOLDER });
  await context.watch("wb-b", "B");
  const person = await openOn(context.pageServer, "plan");
  expect((await context.post("A", "working")).json.signal).toBe("working");
  await expect(person.mark).toHaveClass(/wbp-working/);
  await recordMarks(person);

  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  expect((await context.post("B", "reading")).json.signal).toBe("working");
  context.clock.advance(1);
  await expect(person.mark).toHaveClass(/wbp-reading/);
  expect(await person.page.evaluate(() => window.grwbE2eMarks)).toEqual(["wbp-working", "wbp-reading"]);
});

// Spec: SCN-575, UC-11.OK, FR-254, FR-1117, IMPS-680
test("SCN-575: An Answer at the lower left of the text of the Person", async ({ board }) => {
  // Why: note() gives a text of one line 25 px high, so a top of 275 puts the bottom at 300.
  await board.seed([note("why", "Why?", 500, 275)], { isSent: true });
  const person = await board.open();
  await board.tool("read_messages");
  await board.tool("write_answer", { text: "Because.", answeredId: "why" });
  let answer;
  await expect.poll(async () => {
    // @purity non-pure
    answer = (await person.elements()).find((element) => element.text === "Because.");
    return Boolean(answer);
  }).toBe(true);
  const why = await board.item("why");
  expect([why.x, why.y + why.height], "the text of the Person on the Board Server").toEqual([500, 300]);
  expect([answer.x, answer.y]).toEqual([460, 308]);
  const onServer = await board.item(answer.id);
  expect([onServer.x, onServer.y]).toEqual([460, 308]);
});

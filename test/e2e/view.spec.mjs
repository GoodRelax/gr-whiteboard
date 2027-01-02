// Summary: Playwright tests of the view of the Page: the first view, the scroll to an Answer or a drawing, and the button "new answer".
// Why: A fresh Page has no key and no click yet, so it counts as a Person who has done nothing for 5 s.
// Why: The Pages here have the fake clock, so a test moves the time of a scroll instead of waiting for it.

import { CLEAR_X, box, expect, boardServerFixtures, isInside, note, settlePageTasks, test } from "./page-actions.mjs";

const PADDING_PX = 40;
// Why: One scroll of the Page takes SCROLL_MS (300 ms, page/lib/view-scroller.mjs).
const SCROLL_MS = 300;
// Why: For LAYOUT_SETTLE_MS (2.5 s, page/lib/change-sync.mjs) after a load, the Page takes some changes as the layout of Excalidraw.
const LAYOUT_SETTLE_MS = 2500;
const SETTLE_ROUND_LIMIT = 5;
const FIGURE = Object.freeze({ type: "rectangle", x: 0, y: 0, strokeColor: "#1971c2" });

// Summary: boxOnBoard shall return the box of one Item after the Page shows it.
// @purity non-pure
async function boxOnBoard(person, matches) {
  let found;
  await expect.poll(async () => {
    // @purity non-pure
    found = (await person.elements()).find(matches);
    return Boolean(found);
  }).toBe(true);
  return { x: found.x, y: found.y, width: found.width, height: found.height };
}

// Summary: settledView shall move the fake clock of the Page over one scroll until the view stays the same, and return the view.
// Why: A scroll of the Page ends at its last frame, so one jump of SCROLL_MS ends it; a round with no change shows that no
// other scroll follows. The number of rounds has a limit.
// @purity non-pure
async function settledView(person) {
  let last = await person.view();
  for (let round = 0; round < SETTLE_ROUND_LIMIT; round += 1) {
    await person.page.clock.fastForward(SCROLL_MS);
    await settlePageTasks(person.page);
    const now = await person.view();
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error(`the view still moved after ${SETTLE_ROUND_LIMIT} scrolls`);
}

// Summary: expectScrollToDrawing shall draw a rectangle of the Agent and check that the Page scrolls until the whole drawing is in view.
// @purity non-pure
async function expectScrollToDrawing(board, at, size) {
  const person = await board.open({ hasFakeClock: true });
  // Why: Firefox lays the window out in 1/60 px, so the first view may end 1/6 px off the window; whole pixels count here.
  const firstView = Object.fromEntries(Object.entries(await person.view()).map(([name, value]) => [name, Math.round(value)]));
  expect(firstView).toEqual({ left: 0, top: 0, right: 1000, bottom: 700, zoom: 1 });
  await board.draw([{ id: "new", ...FIGURE, ...size }], at);
  const drawn = await boxOnBoard(person, (element) => element.id === "new");
  expect(drawn).toEqual({ ...at, ...size });
  await expect.poll(async () => isInside(drawn, await person.view())).toBe(true);
  expect(isInside(drawn, await settledView(person))).toBe(true);
}

// Spec: SC-091, UC-13.OK, FR-107
test("SC-091: A drawing outside the view", async ({ board }) => {
  await expectScrollToDrawing(board, { x: 3000, y: 3000 }, { width: 160, height: 80 });
});

// Spec: SC-091a, UC-13.OK, FR-107
test("SC-091a: A drawing partly outside the view", async ({ board }) => {
  await expectScrollToDrawing(board, { x: 900, y: 300 }, { width: 300, height: 100 });
});

// Spec: SC-224, UC-13.OK, FR-317
test("SC-224: The view after a drawing", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await board.draw([{ id: "new", ...FIGURE, width: 1200, height: 800 }], { x: 2000, y: 1500 });
  const drawn = await boxOnBoard(person, (element) => element.id === "new");
  await expect.poll(async () => (await person.view()).zoom).toBeLessThan(1);
  const view = await settledView(person);
  expect(view.zoom).toBeGreaterThanOrEqual(0.5);
  expect(isInside(drawn, view, PADDING_PX / view.zoom)).toBe(true);
});

// Spec: SCN-287, UC-13.OK, FR-975
test("SCN-287: A drawing larger than the view", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await board.draw([{ id: "new", ...FIGURE, width: 4000, height: 3000 }], { x: 2000, y: 1500 });
  await boxOnBoard(person, (element) => element.id === "new");
  await expect.poll(async () => (await person.view()).left).toBeGreaterThan(1000);
  const view = await settledView(person);
  expect(isInside({ x: 2000, y: 1500, width: 100, height: 100 }, view)).toBe(true);
  expect(view.zoom).toBeGreaterThanOrEqual(0.5);
});

// Spec: SCN-268, UC-11.OK, FR-035
test("SCN-268: An Answer outside the view", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await board.tool("write_answer", { text: "far away", at: { x: 3000, y: 3000 } });
  const answer = await boxOnBoard(person, (element) => element.text === "far away");
  await expect.poll(async () => isInside(answer, await person.view())).toBe(true);
  expect(isInside(answer, await settledView(person))).toBe(true);
});

// Spec: SCN-386, UC-11.OK, FR-809
test("SCN-386: The view after an Answer", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await board.seed([note("q1", "a question\nwith a second line", 2500, 2000)], { isSent: true });
  await board.tool("write_answer", { text: "the answer" });
  const answer = await boxOnBoard(person, (element) => element.text === "the answer");
  expect(answer.y).toBeGreaterThan(2000);
  await expect.poll(async () => isInside(answer, await person.view())).toBe(true);
  const view = await settledView(person);
  expect(isInside({ x: 2500, y: 2000, width: 50, height: 10 }, view)).toBe(true);
  expect(isInside(answer, view)).toBe(true);
});

// Spec: SCN-288, UC-11.OK, FR-976
test("SCN-288: An Answer to a text higher than the view", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  const text = Array.from({ length: 36 }, (_, i) => `line ${i + 1}`).join("\n");
  await board.seed([note("q1", text, 2500, 2000)], { isSent: true });
  await board.tool("write_answer", { text: "the answer" });
  await boxOnBoard(person, (element) => element.text === "the answer");
  await expect.poll(async () => (await person.view()).top).toBeGreaterThan(1000);
  const view = await settledView(person);
  expect(2000 - view.top).toBeGreaterThanOrEqual(0);
  expect(2000 - view.top).toBeLessThanOrEqual(PADDING_PX);
  expect(isInside({ x: 2500, y: 2000, width: 50, height: 10 }, view)).toBe(true);
});

// Summary: heldBackAnswer shall let a Person type while the Agent writes an Answer outside the view, and return the box of the
// Answer and the view from before it, after the Page shows the button "new answer".
// @purity non-pure
async function heldBackAnswer(board, person) {
  await person.startText({ x: CLEAR_X, y: 100 }, "still typ");
  const before = await person.view();
  await board.tool("write_answer", { text: "held back", at: { x: 3000, y: 3000 } });
  const answer = await boxOnBoard(person, (element) => element.text === "held back");
  await expect(person.newAnswerButton).toBeVisible();
  return { answer, before };
}

// Spec: SC-170, UC-11.OK, FR-250, FR-251
test("SC-170: The Page stays still while a Person types", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  const { before } = await heldBackAnswer(board, person);
  await expect(person.newAnswerButton).toHaveText("New answer");
  await person.page.keyboard.type("ing");
  await expect(person.editor).toHaveValue("still typing");
  // Why: A scroll that had started would end within one jump of the fake clock.
  await person.page.clock.fastForward(SCROLL_MS);
  await settlePageTasks(person.page);
  expect(await person.view()).toEqual(before);
});

// Spec: SCN-372, UC-11.OK, FR-778, FR-779
test("SCN-372: The \"new answer\" button", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  const { answer } = await heldBackAnswer(board, person);
  await person.page.keyboard.type("ing");
  await person.newAnswerButton.click();
  await expect.poll(async () => isInside(answer, await person.view())).toBe(true);
  await expect(person.newAnswerButton).toHaveCount(0);
  expect(await person.texts()).toContain("still typing");
});

// Spec: SCN-416, UC-10.OK, FR-022
test("SCN-416: An unintended object at the edge is in the first view", async ({ board }) => {
  await board.seed([box("figure", 0, 0, 800, 600), box("stray", 6000, 4000, 20, 20)]);
  const person = await board.open({ size: { width: 1280, height: 800 }, hasFakeClock: true });
  await expect.poll(async () => (await person.view()).zoom).toBeLessThan(1);
  const view = await settledView(person);
  expect(isInside({ x: 0, y: 0, width: 800, height: 600 }, view)).toBe(true);
  expect(isInside({ x: 6000, y: 4000, width: 20, height: 20 }, view)).toBe(true);
});

// Spec: SCN-525, UC-10.OK, FR-022, IMPS-644
test("SCN-525: The first view of a Board with an Item far away", async ({ board }) => {
  await board.seed([...Array.from({ length: 10 }, (_, i) => box(`near${i}`, i * 30, 0, 20, 20)), box("far", 100000, 0, 20, 20)]);
  // Why: At the lowest zoom of 1%, a window of 1000 px shows 100,000 px, and this Board is 20 px wider.
  const person = await board.open({ size: { width: 1280, height: 800 }, hasFakeClock: true });
  await expect.poll(async () => (await person.view()).zoom).toBeLessThan(0.1);
  const view = await settledView(person);
  const elements = await person.elements();
  expect(elements.length).toBe(11);
  expect(elements.filter((element) => !isInside(element, view))).toEqual([]);
});

const SMALL_ANSWERS = Object.freeze({ a1: "a long answer that needs its room", a2: "two lines\nin this answer" });

// Summary: smallAnswers shall put two Answers with too small boxes on the Board and return the fake Leader Page that wrote them.
// @purity non-pure
async function smallAnswers(board) {
  const leader = await board.fakePage();
  for (const [answerId, text] of Object.entries(SMALL_ANSWERS)) {
    const written = board.call("/answer", { text });
    const { reply } = await leader.answerJob("answer", (job) => [note(answerId, job.text, job.x, job.y, {
      width: 30, height: 12, strokeColor: "#1971c2", customData: { grwbKind: "answer" },
    })]);
    expect(reply.status).toBe(200);
    await written;
  }
  expect((await board.item("a1")).width).toBe(30);
  return leader;
}

// Summary: expectWholeAnswers shall check that each Answer is as large as its text on its Page, on the Server, and on another Page.
// @purity non-pure
async function expectWholeAnswers(board, person, other) {
  await expect(person.page.locator(".wbp-leader")).toBeVisible();
  for (const answerId of Object.keys(SMALL_ANSWERS)) {
    const { width, height } = await boardServerFixtures.until(async () => {
      // @purity non-pure
      const item = await board.item(answerId);
      return item.width > 30 && item.height > 12 ? item : null;
    }, `the new size of ${answerId} on the Server`);
    const drawn = await person.element(answerId);
    const textWidth = await person.page.evaluate((text) => {
      // @purity semi-pure-mutable
      const context = document.createElement("canvas").getContext("2d");
      context.font = "20px Excalifont, Xiaolai";
      return Math.max(...text.split("\n").map((line) => context.measureText(line).width));
    }, drawn.text);
    expect(Math.abs(width - textWidth)).toBeLessThanOrEqual(2);
    expect(height).toBeCloseTo(drawn.text.split("\n").length * 25, 0);
    await expect.poll(async () => (await other.element(answerId)).width).toBe(drawn.width);
  }
}

// Spec: SCN-269, UC-11.OK, FR-416, IMPS-56, IMPS-57
for (const [name, openForMs] of [["that has been open for a while", LAYOUT_SETTLE_MS + 500], ["that has just loaded", 0]]) {
  test(`SCN-269: The next Leader Page measures the Answers again (a Page ${name})`, async ({ board }) => {
    const leader = await smallAnswers(board);
    const person = await board.open({ hasFakeClock: true });
    const other = await board.open({ hasFakeClock: true });
    await expect(person.page.locator(".wbp-member")).toBeVisible();
    // Why: For 2.5 s after a load, the Page takes some changes as the layout of Excalidraw, so both times count; the fake clock
    // gives a Page the time since its load.
    if (openForMs > 0) await person.page.clock.fastForward(openForMs);
    expect((await person.element("a1")).width).toBe(30);
    leader.close();
    await expectWholeAnswers(board, person, other);
  });
}

// Spec: SCN-269, UC-11.OK, FR-416, IMPS-56, IMPS-57
test("SCN-269: The next Leader Page measures the Answers again (a Page that is the Leader Page from its start)", async ({ board }) => {
  const leader = await smallAnswers(board);
  leader.close();
  await boardServerFixtures.until(async () => (await board.status()).openPageCount === 0, "the end of the first Page");
  const person = await board.open();
  const other = await board.open();
  await expect(other.page.locator(".wbp-member")).toBeVisible();
  await expectWholeAnswers(board, person, other);
});

// Summary: figureOf shall return the figure id of the reply of a drawing tool.
// @purity pure
function figureOf(reply) {
  const found = /figure=(fig-[0-9]+)/.exec(reply);
  expect(found, "the figure id in the reply").not.toBeNull();
  return found[1];
}

// Summary: drawnRectangle shall draw one rectangle of the Agent with draw_skeletons at a Board Point and return its figure id.
// @purity non-pure
async function drawnRectangle(board, id, at) {
  return figureOf(await board.tool("draw_skeletons", { elements: [{ id, type: "rectangle", x: 0, y: 0, width: 200, height: 100 }], at }));
}

// Spec: SCN-599, UC-11.OK, UC-13.OK, FR-1143, IMPS-700
// Why: The first drawing lies far from the second one; each Page scrolls to the second one, so the first one is outside both views.
test("SCN-599: The Agent shows a figure to the Person", async ({ board }) => {
  const first = await board.open({ hasFakeClock: true });
  const second = await board.open({ hasFakeClock: true });
  const figure = await drawnRectangle(board, "fig-box", { x: 6000, y: 4000 });
  await boxOnBoard(first, (element) => element.id === "fig-box");
  await drawnRectangle(board, "near-box", { x: 0, y: 0 });
  const figureBox = { x: 6000, y: 4000, width: 200, height: 100 };
  for (const person of [first, second]) {
    await boxOnBoard(person, (element) => element.id === "near-box");
    // Why: The view in the text tells a late scroll to the figure (zoom 1) from a late fit of the whole Board (zoom below 0.2).
    const viewBefore = await settledView(person);
    expect(isInside(figureBox, viewBefore), `the figure before scroll_view, view ${JSON.stringify(viewBefore)}`).toBe(false);
  }
  const reply = await board.tool("scroll_view", { figure });
  expect(reply).toBe("ok scroll openPageCount=2");
  for (const person of [first, second]) {
    await expect.poll(async () => isInside(figureBox, await person.view())).toBe(true);
    expect(isInside(figureBox, await settledView(person)), "the whole figure after scroll_view").toBe(true);
  }
});

// Summary: newAnswerButtonPlaceOf shall return the box of the "new answer" button, the width of the window, and the top of the lowest
// controls of Excalidraw.
// @purity non-pure
function newAnswerButtonPlaceOf(person) {
  return person.page.evaluate(() => {
    // @purity non-pure
    const button = document.querySelector(".wbp-new-answer").getBoundingClientRect();
    const controls = [...document.querySelectorAll(".excalidraw .layer-ui__wrapper__footer-left, .excalidraw .layer-ui__wrapper__footer-right, .excalidraw .App-bottom-bar .Island")]
      .map((node) => node.getBoundingClientRect()).filter((at) => at.width > 0 && at.height > 0);
    return {
      buttonMiddle: button.left + button.width / 2, buttonBottom: button.bottom, windowWidth: window.innerWidth, windowHeight: window.innerHeight,
      controlCount: controls.length, controlsTop: Math.min(...controls.map((at) => at.top)),
    };
  });
}

// Spec: SCN-601, UC-11.OK, FR-1145, FR-1151
// Why: The Answer lies far from the later drawing at (0, 0), so the Page shows the drawing and the Answer is outside the view when the
// Person starts to type.
test("SCN-601: A held scroll of scroll_view", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await board.tool("write_answer", { text: "far answer", at: { x: 3000, y: 3000 } });
  const answerId = (await person.elements()).find((element) => element.text === "far answer")?.id;
  expect(answerId, "the Answer on the Page").toBeTruthy();
  await drawnRectangle(board, "near-box", { x: 0, y: 0 });
  await boxOnBoard(person, (element) => element.id === "near-box");
  const shown = await settledView(person);
  expect(isInside({ x: 3000, y: 3000, width: 10, height: 10 }, shown)).toBe(false);
  await expect(person.newAnswerButton).toHaveCount(0);
  await person.startText({ x: shown.left + CLEAR_X, y: shown.top + 300 }, "still typ");
  const before = await person.view();
  expect(await board.tool("scroll_view", { focusId: answerId })).toBe("ok scroll openPageCount=1");
  await expect(person.newAnswerButton).toBeVisible();
  await person.page.clock.fastForward(SCROLL_MS);
  await settlePageTasks(person.page);
  expect(await person.view(), "the Page keeps the view").toEqual(before);
  await expect(person.editor).toHaveValue("still typ");
  const place = await newAnswerButtonPlaceOf(person);
  expect(Math.abs(place.buttonMiddle - place.windowWidth / 2), "the button in the middle").toBeLessThanOrEqual(2);
  expect(place.controlCount, "the controls of Excalidraw at the bottom").toBeGreaterThan(0);
  expect(place.buttonBottom, "the button above the controls of Excalidraw").toBeLessThanOrEqual(place.controlsTop);
  expect(place.windowHeight - place.buttonBottom, "the button at the bottom edge").toBeLessThan(150);
});

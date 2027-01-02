// Summary: Playwright tests of two Pages and the Server: a change on the other Page, what a second Page gets, and what happens after a fault.
// Why: How fast a change arrives (NFR-38) is a performance check in sync-latency.spec.mjs.

import fs from "node:fs";
import { CLEAR_X, box, expect, boardServerFixtures, test } from "./page-actions.mjs";
import { plainSvg, pngOf, pngUrl } from "./pictures.mjs";

const PNG = pngOf(20, 10, [47, 158, 68, 255]);
// Why: The Page posts a failed change again after POST_RETRY_MS (1 s, page/lib/scene-sync.mjs, IMPS-24).
const POST_RETRY_MS = 1000;
const RETRY_NOTE = "retry note";

// Spec: UC-10.OK, FR-020, IMPS-23
test("given two Pages with a rectangle, when a Person moves it on the first Page, then the second Page shows it at the new place", async ({ board }) => {
  await board.seed([box("r1", 200, 200, 200, 100, { backgroundColor: "#ffec99" })]);
  const first = await board.open();
  const second = await board.open();
  await first.drag({ x: 300, y: 250 }, { x: 400, y: 250 }, { releases: false });
  await first.page.mouse.up();
  const placed = (await first.element("r1")).x;
  expect(Math.abs(placed - 300)).toBeLessThanOrEqual(1);
  await expect.poll(async () => (await second.element("r1")).x, { message: "the new place on the second Page", timeout: 5000 }).toBe(placed);
});

// Spec: SCN-274, UC-10.OK, FR-022, IMPS-21, IMPS-22, IMPS-310
test("SCN-274: What a second Page gets", async ({ board }) => {
  await board.seed([box("a", 100, 100, 80, 80), box("b", 300, 100, 80, 80), box("c", 500, 100, 80, 80)]);
  const watch = board.watch();
  const first = await board.open();
  await expect(first.page.locator(".wbp-leader")).toBeVisible();
  const second = await board.open();
  expect((await second.elements()).map((element) => element.id).sort()).toEqual(["a", "b", "c"]);
  await expect(second.page.locator(".wbp-member")).toBeVisible();
  await expect(second.chain).toHaveAttribute("aria-label", /another page writes Claude's answers/);
  await expect(second.mark).toHaveAttribute("aria-label", "Claude: waiting for you. Watching: ClaudeA.");
  const third = await board.fakePage();
  const [opened] = third.all("streamOpened");
  third.close();
  expect([opened.isLeader, opened.watchers]).toEqual([false, { count: 1, names: ["ClaudeA"] }]);
  watch.close();
});

// Summary: recordRetryNotePosts shall make the Page note the time of its own clock at each post of Elements that holds the retry note.
// @purity non-pure
function recordRetryNotePosts(page) {
  return page.addInitScript((words) => {
    // @purity non-pure
    window.retryNotePostTimes = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const body = init && typeof init.body === "string" ? init.body : "";
      if (String(input).endsWith("/api/elements") && body.includes(words)) window.retryNotePostTimes.push(Date.now());
      return originalFetch(input, init);
    };
  }, RETRY_NOTE);
}

// Spec: SCN-385, UC-10.OK, FR-020, IMPS-24
test("SCN-385: A failed post goes out again", async ({ board }) => {
  const first = await board.open({ hasFakeClock: true, prepare: recordRetryNotePosts });
  const second = await board.open();
  let failedCount = 0;
  await first.page.route("**/api/elements", async (route) => {
    // @purity non-pure
    if (!route.request().postData().includes(RETRY_NOTE) || failedCount > 0) return route.continue();
    failedCount += 1;
    return route.abort("failed");
  });
  // Why: The text comes in one step, so the first post with it is the one that fails.
  await first.startText({ x: CLEAR_X, y: 100 }, "");
  await first.page.keyboard.insertText(RETRY_NOTE);
  await first.closeEditor();
  await expect.poll(() => failedCount, { message: "the failed post" }).toBe(1);
  // Why: runFor fires the retry timer of the Page at its own time, so the test does not wait the second in real time.
  await first.page.clock.runFor(POST_RETRY_MS + 100);
  await expect.poll(() => second.texts()).toEqual([RETRY_NOTE]);
  const times = await first.page.evaluate(() => window.retryNotePostTimes);
  expect(times.length).toBeGreaterThanOrEqual(2);
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(900);
  expect(times[1] - times[0]).toBeLessThanOrEqual(2000);
});

// Spec: SC-191, UC-11.OK, FR-793, IMPS-363, IMPS-364, IMPS-365
test("SC-191: A vanished Element comes back", async ({ board }) => {
  await board.seed([box("kept", 100, 100, 80, 80), box("lost", 300, 100, 80, 80)]);
  const person = await board.open();
  const vanishedLines = () => {
    // @purity semi-pure-mutable
    const { debugLog } = board.server.pathsOfDataRoot;
    const text = fs.existsSync(debugLog) ? fs.readFileSync(debugLog, "utf8") : "";
    return text.split("\n").filter((line) => line.includes(board.id) && line.includes("vanished"));
  };
  // Why: The scene itself loses the Element, so Excalidraw tells the Page no change until the Person draws.
  await person.call((app) => {
    // @purity non-pure
    const { scene } = app;
    const list = scene.getElementsIncludingDeleted().filter((element) => element.id !== "lost");
    scene.replaceAllElements(list);
  });
  await person.drawBox({ x: 300, y: 400 }, { x: 420, y: 480 });
  await expect.poll(async () => (await person.elements()).length).toBe(3);
  expect((await person.element("lost")).x).toBe(300);
  await boardServerFixtures.until(() => vanishedLines().length > 0, "the vanished line of debug.log");
  // Why: The Page sends its debug events with its next post of Elements, so a second drawing that reaches the Server is the barrier.
  await person.drawBox({ x: 500, y: 400 }, { x: 620, y: 480 });
  await expect.poll(async () => (await board.items()).length, { message: "the second drawing on the Server" }).toBe(4);
  expect(vanishedLines().length).toBe(1);
  expect((await board.items()).map((item) => item.id)).toContain("lost");
});

// Spec: SCN-243, UC-20.RJ1, FR-083, FR-453
// Why: The row with 198 MB of images on the Board is a unit test (board-files), because it would fill the memory of the browser.
test("SCN-243: A picture which the Board Server refuses", async ({ board }) => {
  const first = await board.open();
  const second = await board.open();
  const bmp = Buffer.concat([Buffer.from("BM"), Buffer.alloc(100 * 1024)]);
  const url = (mimeType, data) => `data:${mimeType};base64,${data.toString("base64")}`;
  const files = [
    { id: "refused-bmp-01", mimeType: "image/bmp", dataURL: url("image/bmp", bmp) },
    { id: "refused-svg-01", mimeType: "image/svg+xml", dataURL: url("image/svg+xml", Buffer.from(plainSvg().padEnd(1024, " "))) },
    { id: "refused-gif-01", mimeType: "image/png", dataURL: url("image/gif", PNG) },
    { id: "refused-big-01", mimeType: "image/png", dataURL: url("image/png", Buffer.concat([PNG, Buffer.alloc(7 * 1024 * 1024)])) },
  ];
  const rejected = () => board.server.allEvents("FileRefused").filter((event) => event.board === board.id);
  // Why: The Page posts with its own Board Token, so the test never sees the Token.
  const post = (file) => first.page.evaluate(async (given) => {
    // @purity non-pure
    const boardToken = new URLSearchParams(window.location.hash.slice(1)).get("t");
    const reply = await fetch("api/files", {
      method: "POST", headers: { "content-type": "application/json", "x-board-token": boardToken }, body: JSON.stringify({ pageId: "page-of-a-test-01", files: [{ created: 1, ...given }] }),
    });
    return reply.status;
  }, file);
  for (const [i, file] of files.entries()) {
    await post(file);
    await boardServerFixtures.until(() => rejected().length === i + 1, `FileRefused for ${file.id}`);
  }
  // Why: A good picture after the others shows that the second Page has everything that came before.
  expect(await post({ id: "accepted-png-01", mimeType: "image/png", dataURL: pngUrl(PNG) })).toBe(200);
  await expect.poll(async () => (await second.files()).map((file) => file.id)).toEqual(["accepted-png-01"]);
});

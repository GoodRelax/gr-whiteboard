// Summary: Playwright tests of the life of a Board on the screen: two Boards in two tabs, a rename, a stop, a restart, and a Board that is gone.
// Why: The tests that stop a Board Server start their own one, so the shared Board Server of the worker keeps serving.

import { CLEAR_X, boardOf, box, expect, boardServerFixtures, settlePageTasks, skipUnlessClipboardTestable, test } from "./page-actions.mjs";

const RETRY_LIMIT_MS = 20000;
const GRACE_MS = 10000;
// Why: The Page opens its stream again after PAGE_RETRY_MS (5 s, page/lib/stream-connection.mjs).
const PAGE_RETRY_MS = 5000;
const EVENT_SOURCE_CLOSED = 2;

// Summary: ownBoard shall start a Board Server only for this test, with the Board "default".
// @purity non-pure
async function ownBoard(scope, openOn, options = {}) {
  const server = await boardServerFixtures.startServer(scope.t, { flags: ["--job-timeout-ms", "40000"], ...options });
  const control = await server.createBoard("default", "Notes");
  return boardOf({ server, mcp: null, id: "default", control, scope, open: (pageOptions) => openOn(server, "default", pageOptions) });
}

// Summary: restartedServer shall start a new Board Server on the Data Root and the ports of a stopped one, and load the Board "default".
// @purity non-pure
async function restartedServer(scope, server) {
  const again = await boardServerFixtures.startServer(scope.t, { dataRoot: server.dataRoot, port: server.port, controlPort: server.controlPort });
  const control = await again.openBoard("default");
  return { again, control };
}

// Summary: pastedGreenPicture shall paste a green picture of 100 x 50 px in the middle of the view and return its Element after the
// Board Server has it.
// Why: A picture of one color lets a test check its place on the canvas after a restart.
// @purity non-pure
async function pastedGreenPicture(board, person) {
  skipUnlessClipboardTestable(person.page);
  await person.page.evaluate(async () => {
    // @purity non-pure
    const canvas = Object.assign(document.createElement("canvas"), { width: 100, height: 50 });
    const context = canvas.getContext("2d");
    context.fillStyle = "#2f9e44";
    context.fillRect(0, 0, 100, 50);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  });
  const middle = await person.toWindow({ x: 400, y: 300 });
  await person.page.mouse.move(middle.x, middle.y);
  await person.page.keyboard.press("Control+V");
  await expect.poll(async () => (await board.items()).filter((item) => item.type === "image").length).toBe(1);
  // Why: Excalidraw first puts a square in the place of a pasted picture and gives it the size of the picture when the picture
  // has loaded, so the picture is on the Board when the Board Server holds the size of the picture (100 x 50).
  const boxOf = ({ x, y, width, height }) => [x, y, width, height];
  let picture;
  await expect.poll(async () => {
    // @purity non-pure
    picture = (await person.elements()).find((element) => element.type === "image");
    return [picture.width, picture.height];
  }, { message: "the size of the picture on the Page" }).toEqual([100, 50]);
  await expect.poll(async () => boxOf(await board.item(picture.id)), { message: "the picture on the Board Server" }).toEqual(boxOf(picture));
  await person.page.keyboard.press("Escape");
  return picture;
}

// Summary: recordStreams shall make the Page keep each EventSource that it opens, so a test can read how many it opened and their state.
// @purity non-pure
function recordStreams(page) {
  return page.addInitScript(() => {
    // @purity non-pure
    window.openedStreams = [];
    const NativeEventSource = window.EventSource;
    window.EventSource = class extends NativeEventSource {
      constructor(...args) {
        super(...args);
        window.openedStreams.push(this);
      }
    };
  });
}

// Spec: SC-150, UC-2.OK, FR-202
test("SC-150: Two topics, two Boards", async ({ host: { server }, board, openOn }) => {
  const otherId = `${board.id}-b`;
  const other = await server.createBoard(otherId, "Hiring");
  const first = await board.open();
  const second = await openOn(server, otherId);
  expect([await first.page.title(), await second.page.title()]).toEqual(["Notes", "Hiring"]);
  await first.writeText({ x: CLEAR_X, y: 100 }, "for the notes");
  await boardServerFixtures.until(async () => (await board.items()).some((item) => item.text === "for the notes"), "the text of the first Board on the Server");
  await second.writeText({ x: CLEAR_X, y: 100 }, "for the hiring");
  await second.send();
  const sent = await boardServerFixtures.until(() => server.allEvents("MessagesSent").find((event) => event.board === otherId), "the Send of the second Board");
  expect(sent.messages.map((message) => message.text)).toEqual(["for the hiring"]);
  await expect(first.count).toHaveText("1");
  await expect(second.count).toHaveCount(0);
  // Why: Both texts reached the Board Server before the end of the Send, and each Page got its count after them, so a text of
  // the other Board would show by now.
  expect([await first.texts(), await second.texts()]).toEqual([["for the notes"], ["for the hiring"]]);
  expect((await other("", { isDeletionPermitted: true }, "DELETE")).status).toBe(200);
});

// Spec: SC-153, UC-4.OK, FR-671, FR-672, FR-202, IMPS-280
test("SC-153: The ID changes while a Page is open", async ({ host: { server }, board }) => {
  const person = await board.open();
  await person.writeText({ x: CLEAR_X, y: 100 }, "before");
  await person.page.evaluate(() => { window.isSameLoad = true; });
  const fragmentLength = await person.page.evaluate(() => window.location.hash.length);
  const newId = `${board.id}-n`;
  await board.tool("rename_board", { newBoardId: newId, title: "New title" });
  try {
    await expect.poll(() => person.boardIdInAddress()).toBe(`/b/${newId}/`);
    await expect.poll(() => person.page.title(), { timeout: RETRY_LIMIT_MS }).toBe("New title");
    expect(await person.page.evaluate(() => window.location.hash.length)).toBe(fragmentLength);
    await person.connected();
    await person.writeText({ x: CLEAR_X, y: 200 }, "after");
    await boardServerFixtures.until(async () => (await server.board(newId)("/board")).json.items.some((item) => item.text === "after"), "the text on the renamed Board");
    await person.page.reload();
    await person.connected(RETRY_LIMIT_MS);
    expect((await person.texts()).sort()).toEqual(["after", "before"]);
    expect(await person.page.evaluate(() => window.isSameLoad)).toBeUndefined();
  } finally {
    await server.board(newId)("/rename", { newBoardId: board.id });
  }
});

// Spec: SCN-521, UC-4.OK, FR-202, IMPS-643
for (const [name, withId] of [["a new title", false], ["a new id and a new title", true]]) {
  test(`SCN-521: A new title on an open Page (${name})`, async ({ host: { server }, board }) => {
    const person = await board.open();
    const listener = await board.fakePage();
    const newId = `${board.id}-t`;
    await board.tool("rename_board", { title: "Autumn", ...(withId ? { newBoardId: newId } : {}) });
    try {
      expect(await listener.waitFor("titleChanged")).toMatchObject({ title: "Autumn" });
      const names = listener.received.map((event) => event.type).filter((type) => ["boardIdChanged", "titleChanged"].includes(type));
      expect(names).toEqual(withId ? ["boardIdChanged", "titleChanged"] : ["titleChanged"]);
      await expect.poll(() => person.page.title()).toBe("Autumn");
      await expect(person.palette.locator(".wbp-title")).toHaveCount(0);
    } finally {
      listener.close();
      if (withId) await server.board(newId)("/rename", { newBoardId: board.id });
    }
  });
}

// Spec: SC-138, UC-19.OK, FR-226, FR-228
// Why: The row "the Board Server stops" of SC-161 checks the same mark.
test("SC-138: No Signal while not connected", async ({ scope, openOn }) => {
  const board = await ownBoard(scope, openOn);
  const person = await board.open();
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await board.call("/activity", { session: "e2e", activity: "reading" });
  await expect(person.mark).toHaveClass(/wbp-reading/);
  expect(await board.server.stop()).toBe(0);
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  await expect(person.mark).toHaveAttribute("aria-label", /^This board stopped\./);
  await expect(person.mark).toHaveCSS("color", "rgb(134, 142, 150)");
  await expect(person.chain).toHaveClass(/wbp-off/);
  await expect(person.page.locator(".wbp-reading, .wbp-working, .wbp-waiting")).toHaveCount(0);
  watch.close();
});

// Spec: SC-164, UC-19.OK, FR-232, FR-583, FR-743, FR-744, FR-439
test("SC-164: Send on a stopped Board Server", async ({ scope, openOn }) => {
  const board = await ownBoard(scope, openOn);
  const person = await board.open();
  await person.writeText({ x: CLEAR_X, y: 100 }, "line one");
  await person.writeText({ x: CLEAR_X, y: 200 }, "line two");
  await expect(person.count).toHaveText("2");
  expect(await board.server.stop()).toBe(0);
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  await expect(person.sendButton).toBeDisabled();
  await expect(person.sendButton).toHaveClass(/wbp-dim/);
  await expect(person.count).toHaveText("2");
  await expect(person.autoButton).toBeDisabled();
  await expect(person.autoButton).toHaveClass(/wbp-dim/);
  const posts = [];
  person.page.on("request", (request) => request.method() === "POST" && posts.push(new URL(request.url()).pathname.split("/api/")[1]));
  await person.page.keyboard.press("Control+Shift+Enter");
  // Why: The keys of a Send act at once, so a text written after them is the barrier: a Send or its notice would come before its end.
  await person.writeText({ x: CLEAR_X, y: 400 }, "made while stopped");
  expect(posts.includes("send")).toBe(false);
  expect(await person.notice.count()).toBe(0);
});

// Spec: SCN-333, UC-20.OK, FR-452, IMPS-83
test("SCN-333: An image after a restart", async ({ scope, openOn }) => {
  const board = await ownBoard(scope, openOn);
  const person = await board.open();
  const picture = await pastedGreenPicture(board, person);
  expect(await board.server.stop()).toBe(0);
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  const { again } = await restartedServer(scope, board.server);
  const fresh = await openOn(again, "default");
  const restored = await fresh.element(picture.id);
  expect([restored.x, restored.y, restored.width, restored.height]).toEqual([picture.x, picture.y, picture.width, picture.height]);
  expect((await fresh.files()).map((file) => file.id)).toEqual([picture.fileId]);
  const center = await fresh.toWindow({ x: picture.x + picture.width / 2, y: picture.y + picture.height / 2 });
  await expect.poll(() => fresh.page.evaluate(({ x, y }) => {
    // @purity semi-pure-mutable
    const canvas = document.querySelector("canvas.static");
    const at = canvas.getBoundingClientRect();
    const scale = canvas.width / at.width;
    return [...canvas.getContext("2d").getImageData((x - at.left) * scale, (y - at.top) * scale, 1, 1).data];
  }, center)).toEqual([47, 158, 68, 255]);
});

// Spec: UC-19.OK, FR-748, FR-964
test("given a text made while the Board Server was stopped, when the Board Server starts again, then the Page connects without a reload and the Board Server takes the text", async ({ scope, openOn }) => {
  const board = await ownBoard(scope, openOn);
  const person = await board.open();
  await person.writeText({ x: CLEAR_X, y: 100 }, "line one");
  await boardServerFixtures.until(async () => (await board.items()).some((item) => item.text === "line one"), "the first text on the Server");
  await person.page.evaluate(() => { window.isSameLoad = true; });
  expect(await board.server.stop()).toBe(0);
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  await person.writeText({ x: CLEAR_X, y: 400 }, "made while stopped");
  const { control } = await restartedServer(scope, board.server);
  await person.connected(RETRY_LIMIT_MS);
  await expect(person.sendButton).toBeEnabled();
  expect(await person.page.evaluate(() => window.isSameLoad)).toBe(true);
  await expect.poll(async () => (await control("/board")).json.items.map((item) => item.text).filter(Boolean).sort()).toEqual(["line one", "made while stopped"]);
});

// Spec: SC-165, UC-1.OK, FR-748, FR-234, IMPS-325
test("SC-165: The Agent restarts the Board", async ({ scope, openOn, tabs }) => {
  const mcp = await boardServerFixtures.startMcp(scope.t);
  await mcp.tool("create_board", { id: "default", title: "Notes" });
  const person = await openOn(mcp.server, "default");
  await person.writeText({ x: CLEAR_X, y: 100 }, "still here");
  await boardServerFixtures.until(async () => (await mcp.server.board("default")("/board")).json.items.length === 1, "the text on the Server");
  await person.page.evaluate(() => { window.isSameLoad = true; });
  await mcp.tool("close_board", { board: "default" });
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  await expect(person.sendButton).toBeDisabled();
  // Why: The close of the last Board ends the Server; the next open then starts a new one.
  await boardServerFixtures.until(async () => !(await mcp.server.control("/v1/status").catch(() => null)), "the end of the Server");
  const tabCount = tabs.pages().length;
  const opened = await mcp.tool("open_board", { board: "default" });
  expect(opened.isError, opened.text).toBe(false);
  expect(opened.text).toMatch(/^watch: node ".*client\.js" watch --board default /m);
  await person.connected(RETRY_LIMIT_MS);
  await expect(person.sendButton).toBeEnabled();
  expect(await person.page.evaluate(() => window.isSameLoad)).toBe(true);
  expect(tabs.pages().length).toBe(tabCount);
  expect(await person.texts()).toEqual(["still here"]);
});

// Spec: SCN-296, UC-1.OK, FR-212, FR-691, FR-693, IMPS-291, FR-226
test("SCN-296: A Page of an Unloaded Board", async ({ host: { server, mcp }, board, browserName }) => {
  await board.call("/close", {});
  const statuses = [];
  const person = await board.open({
    waitsForBoard: false,
    prepare: async (page) => {
      page.on("response", (response) => response.url().includes("/api/stream") && statuses.push(response.status()));
      // Why: The Page counts its own streams, in every browser: the WebKit of Playwright gives no `response` event for an
      // EventSource (the run of 2026-12-26: the Page showed the stopped mark, and the test saw 0 replies).
      await page.addInitScript(() => {
        const NativeEventSource = window.EventSource;
        window.grwbE2eStreamOpens = 0;
        window.EventSource = class extends NativeEventSource {
          constructor(url, options) {
            super(url, options);
            if (String(url).includes("/api/stream")) window.grwbE2eStreamOpens += 1;
          }
        };
      });
    },
  });
  await expect(person.mark).toHaveClass(/wbp-stopped/, { timeout: 45000 });
  // Why: The timer of the Page (5 s) gives the next stream after the first one.
  await expect.poll(() => person.page.evaluate(() => window.grwbE2eStreamOpens), { timeout: RETRY_LIMIT_MS }).toBeGreaterThanOrEqual(2);
  // Why: Only Chromium and Firefox report the replies to an EventSource; the direct request below checks the 409 in every browser.
  if (browserName !== "webkit") expect(new Set(statuses)).toEqual(new Set([409]));
  const refused = server.pageWithoutWait(board.id);
  expect((await refused.refused()).json.errorCode).toBe("BoardNotLoaded");
  expect((await mcp.tool("list_boards")).text).toMatch(new RegExp(`^${board.id}\\tNotes\\tfalse\\t`, "m"));
});

// Spec: SCN-292, UC-1.OK, FR-205, FR-954, IMPS-271
test("SCN-292: The root address without a Board \"default\"", async ({ host: { server }, openOn }) => {
  const direct = await boardServerFixtures.request(server.port, "GET", "/");
  expect([direct.status, direct.headers.location]).toEqual([302, "/b/default/"]);
  // Why: An old bookmark has a code after #t=, and the browser keeps it over the redirect.
  const person = await openOn(server, "default", { path: "/#t=old-bookmark", waitsForBoard: false });
  expect(await person.boardIdInAddress()).toBe("/b/default/");
  await expect(person.mark).toHaveClass(/wbp-stopped/, { timeout: 45000 });
});

// Spec: SCN-306, UC-19.OK, FR-745, FR-747, IMPS-326, IMPS-327
for (const [tool, words] of [["archive_board", /archived/], ["delete_board", /deleted/]]) {
  test(`SCN-306: The Board of a Page is gone (${tool})`, async ({ host: { server, mcp }, board, openOn }) => {
    const id = `${board.id}-g`;
    await server.createBoard(id, "Hiring");
    let streamCount = 0;
    const person = await openOn(server, id, {
      hasFakeClock: true,
      prepare: async (page) => {
        await recordStreams(page);
        page.on("request", (request) => { if (request.url().includes("/api/stream")) streamCount += 1; });
      },
    });
    const { isError, text } = await mcp.tool(tool, { board: id, ...(tool === "delete_board" ? { isDeletionPermitted: true } : {}) });
    expect(isError, text).toBe(false);
    await expect(person.gone).toContainText(words);
    await expect(person.gone).toContainText("stays only in this tab");
    await expect(person.mark).toHaveClass(/wbp-stopped/);
    // Why: The fake clock jumps over twice the retry time of the Page, and a closed EventSource shows that the browser does not
    // try again by itself either.
    await person.page.clock.fastForward(2 * PAGE_RETRY_MS);
    await settlePageTasks(person.page);
    expect(await person.page.evaluate(() => window.openedStreams.map((stream) => stream.readyState))).toEqual([EVENT_SOURCE_CLOSED]);
    expect(streamCount).toBe(1);
    if (tool === "archive_board") expect((await mcp.tool("delete_board", { board: id, isDeletionPermitted: true })).isError).toBe(false);
  });
}

// Spec: SCN-305, UC-19.OK, FR-230, FR-742, IMPS-323
// Why: The Board Server holds the grace of 10 s (WATCHER_GRACE_MS), and the unit test of track-watchers checks its length with a
// fake clock; this test checks that the Page keeps the mark at the end of the Watcher and shows unwatched after the grace.
test("SCN-305: The last Watcher ends", async ({ board }) => {
  const person = await board.open();
  await expect(person.mark).toHaveClass(/wbp-unwatched/);
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await board.tool("show_activity", { activity: "waiting" });
  watch.close();
  await expect.poll(() => board.watcherCount(), { message: "the end of the Watcher on the Board Server" }).toBe(0);
  // Why: A rectangle of another Page comes through the same stream after the end of the Watcher, so when the Page shows it,
  // the Page has every event of that end.
  await board.seed([box("barrier", 600, 400, 20, 20)]);
  await expect.poll(async () => Boolean(await person.element("barrier")), { message: "the barrier on the Page" }).toBe(true);
  expect(await person.mark.getAttribute("class")).toBe("wbp-btn wbp-mark wbp-waiting");
  await expect(person.mark).toHaveClass(/wbp-unwatched/, { timeout: GRACE_MS + 5000 });
  await expect(person.mark).toHaveAttribute("aria-label", "No Claude is watching this board. A Send reaches nobody now.");
  await expect(person.mark).toHaveCSS("color", "rgb(134, 142, 150)");
  expect((await board.status()).signal).toBe("unwatched");
});

// Spec: SCN-626, UC-19.OK, FR-1212, FR-229
// Why: `aliveCheckAfterMs` and `aliveReplyTimeoutMs` are fixed values with no flag (5.1), so the Board Server would need four
// minutes to send the Signal `unresponsive`. The Board Server side runs in test/integration/alive-check-api.test.js; here the
// stream of the Page gets the same `signalChanged` line, and the test checks the error mark and the tooltip TXT-106.
test("SCN-626: No answer to the alive check (the error mark of the Page)", async ({ board }) => {
  const person = await board.open({ prepare: recordStreams });
  const watch = board.watch({ watcherName: "ClaudeA", session: "s-a" });
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await person.page.evaluate(() => {
    // @purity non-pure
    const stream = window.openedStreams.at(-1);
    stream.dispatchEvent(new MessageEvent("signalChanged", { data: JSON.stringify({ signal: "unresponsive" }) }));
  });
  await expect(person.mark).toHaveClass(/wbp-unresponsive/);
  await expect(person.mark).toHaveAttribute("aria-label", "Claude does not answer. Look at the Claude Code chat. Watching: ClaudeA.");
  // Why: A real activity post of the session sends the next Signal, which ends the error mark (FR-1213).
  await board.call("/activity", { session: "s-a", activity: "reading" });
  await expect(person.mark).toHaveClass(/wbp-reading/);
  watch.close();
});

// Spec: SCN-605, UC-1.OK, UC-2.OK, FR-1150, IMPS-684
test("SCN-605: A new Board in the dark theme", async ({ board, host, openOn }) => {
  const first = await board.open();
  await first.page.keyboard.press("Alt+Shift+D");
  await expect(first.page.locator(".excalidraw.theme--dark").first()).toBeVisible();
  const newId = `${board.id}-b`;
  const reply = await host.mcp.tool("create_board", { id: newId, title: "Second" });
  expect(reply.isError, reply.text.split("\n")[0]).toBe(false);
  const second = await openOn(host.server, newId);
  await expect(second.page.locator(".excalidraw.theme--dark").first()).toBeVisible();
  expect(await second.boardIdInAddress()).toBe(`/b/${newId}/`);
});

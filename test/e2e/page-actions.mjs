// Summary: Helpers of the Playwright tests: one Board Server and one MCP Server for each worker, a new Board for each test,
// a Person who works on the real Page with the mouse and the keyboard, and the libraries of esm.sh from a local cache.
// Why: Nothing here prints the address of a Page, because the address holds the Board Token.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test as base, expect } from "@playwright/test";

const require = createRequire(import.meta.url);
export const boardServerFixtures = require("../integration/board-server-fixtures.js");

export { expect };

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
// Why: The first Page loads its libraries from the library cache, or from esm.sh when the cache does not have them yet.
const LOAD_LIMIT_MS = 45000;
// Why: The browser needs more time for a Job than the fake Page of the integration tests; the first Mermaid Job loads Mermaid.
const SERVER_FLAGS = Object.freeze(["--job-timeout-ms", "40000", "--tick-ms", "200"]);
const ANCHOR_BOARD = "anchor";
export const VIEW = Object.freeze({ width: 1000, height: 700 });
// Why: The left properties panel is open from the start (FR-252) and covers the window left of about 220 px while a tool or a
// selection shows it, so a Person clicks a new Board (no scroll, zoom 1) right of it, at this Board x.
export const CLEAR_X = 300;
const LIBRARY_HOST = "esm.sh";
// Why: The Page keeps the theme under this key of the storage of the browser (app.js THEME_KEY); the context of `tabs` lives for the whole worker.
const THEME_KEY = "grwb-theme";
const LIBRARY_ADDRESSES = "https://esm.sh/**";
// Why: `.gitignore` of the repository lists `.run/`, so the cached libraries stay out of git.
const LIBRARY_CACHE_DIR = path.join(E2E_DIR, "..", "..", ".run", "e2e-library-cache");
// Why: `route.fetch` gives the body without its transfer coding, so these headers of the network reply no longer fit the body.
const DROPPED_LIBRARY_HEADERS = Object.freeze(new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "set-cookie", "date", "age", "alt-svc"]));
const BROWSER_PERMISSIONS = Object.freeze(["clipboard-read", "clipboard-write"]);
const DRAG_STEPS = 6;
// Why: A notice that stays open is checked past the longest time of any other notice (TOAST_MS.long, 12 s, page/lib/toast-presenter.mjs).
const STICKY_CHECK_MS = 13000;
let fakePageCount = 0;

// Section: Cleanup

// Summary: testScope shall return the part of a node:test context that the helpers of the integration tests use, and its end.
// Why: `end` runs each hook once, so a fixture may end the scope early and the scope fixture ends it again without harm.
// @purity pure
export function testScope() {
  const hooks = [];
  return {
    t: { after: (hook) => hooks.push(hook) },
    // @purity non-pure
    async end() {
      while (hooks.length > 0) await hooks.shift()();
    },
  };
}

// Section: The libraries of esm.sh

// Summary: libraryCacheFilesOf shall return the paths of the reply and of the body that the cache keeps for one address.
// @purity pure
function libraryCacheFilesOf(address) {
  const key = crypto.createHash("sha256").update(address).digest("hex");
  return { replyFile: path.join(LIBRARY_CACHE_DIR, `${key}.json`), bodyFile: path.join(LIBRARY_CACHE_DIR, `${key}.body`) };
}

// Summary: writeWhole shall write a file under a temporary name and then rename it, so no reader sees half of it.
// Why: Two workers may fill the same entry at once; the later rename wins, and both bodies are the same.
// @purity non-pure
function writeWhole(file, data) {
  const partFile = `${file}.${process.pid}.${crypto.randomUUID()}.part`;
  fs.writeFileSync(partFile, data);
  try {
    fs.renameSync(partFile, file);
  } catch (error) {
    fs.rmSync(partFile, { force: true });
    if (!fs.existsSync(file)) throw error;
  }
}

// Summary: serveLibrary shall answer a request of a Page to esm.sh from the library cache, and fill the cache from the network on a miss.
// Why: A slow or absent network then fails only the test that checks the real hosts (library-hosts.spec.mjs).
// Why: A redirect stays a redirect, so the browser asks for the new address again and resolves relative imports from it.
// @purity non-pure
async function serveLibrary(route) {
  const request = route.request();
  if (request.method() !== "GET") return route.continue();
  const { replyFile, bodyFile } = libraryCacheFilesOf(request.url());
  if (fs.existsSync(replyFile)) {
    const { status, headers } = JSON.parse(fs.readFileSync(replyFile, "utf8"));
    return route.fulfill({ status, headers, body: fs.readFileSync(bodyFile) });
  }
  let reply;
  try {
    reply = await route.fetch({ maxRedirects: 0 });
  } catch {
    return route.abort("internetdisconnected");
  }
  const status = reply.status();
  const headers = Object.fromEntries(Object.entries(reply.headers()).filter(([name]) => !DROPPED_LIBRARY_HEADERS.has(name.toLowerCase())));
  const body = await reply.body();
  if (status < 400) {
    fs.mkdirSync(LIBRARY_CACHE_DIR, { recursive: true });
    writeWhole(bodyFile, body);
    writeWhole(replyFile, JSON.stringify({ address: request.url(), status, headers }));
  }
  return route.fulfill({ status, headers, body });
}

// Summary: newTabs shall open a browser context whose Pages take the libraries of esm.sh from the library cache.
// Why: `hasFakeClock` installs the fake clock of Playwright before any Page loads; the clock then runs with the real time
// until a test moves it, and it holds for every Page of the context.
// Why: `isTestCertTrusted` lets the context take the self-signed certificate of a test of LAN mode, as a device that trusts the CA does.
// @purity non-pure
export async function newTabs(browser, { hasFakeClock = false, isCacheUsed = true, isTestCertTrusted = false } = {}) {
  const context = await browser.newContext({ viewport: VIEW, permissions: [...BROWSER_PERMISSIONS], ignoreHTTPSErrors: isTestCertTrusted });
  if (isCacheUsed) await context.route(LIBRARY_ADDRESSES, serveLibrary);
  if (hasFakeClock) await context.clock.install();
  return context;
}

// Section: The Page of a Person

// Summary: callPage shall run `work(app, value)` in the browser, where `app` is the running Excalidraw component of the Page.
// Why: The Page keeps the API of Excalidraw for itself, so the test finds the component from its element on the screen.
// Why: Playwright sends a function as text, so `work` uses only its own parameters.
// @purity non-pure
async function callPage(page, work, value) {
  const app = await page.evaluateHandle(() => {
    // @purity non-pure
    const node = document.querySelector(".excalidraw-container") || document.querySelector(".excalidraw");
    const key = node ? Object.keys(node).find((name) => name.startsWith("__reactFiber$")) : undefined;
    let fiber = key ? node[key] : null;
    while (fiber && !(fiber.stateNode && fiber.stateNode.scene && fiber.stateNode.state)) fiber = fiber.return;
    if (!fiber) throw new Error("the Page shows no Excalidraw component");
    return fiber.stateNode;
  });
  try {
    return await app.evaluate(work, value);
  } finally {
    await app.dispose();
  }
}

// Summary: settlePageTasks shall return after the tasks that the Page queued so far have run, such as a render of React.
// Why: React and Excalidraw finish a change in a task of a MessageChannel, which the fake clock does not hold back, and the
// tasks of the channels run in their order; two rounds also cover a task that the first round queued.
// @purity non-pure
export async function settlePageTasks(page) {
  for (let round = 0; round < 2; round += 1) {
    await page.evaluate(() => new Promise((resolve) => {
      // @purity non-pure
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve(true);
      channel.port2.postMessage(null);
    }));
  }
}

// Summary: openTab shall open one Page of a Board in a new tab and wait until its stream is open.
// Why: An error of `goto` holds the address, so the error here is a new one without it.
// @purity non-pure
export async function openTab(context, server, boardId, { size = VIEW, prepare, waitsForBoard = true, path: address } = {}) {
  const page = await context.newPage();
  await page.setViewportSize(size);
  if (prepare) await prepare(page);
  const hosts = new Set();
  page.on("request", (request) => {
    // @purity non-pure
    const url = new URL(request.url());
    if (/^(http|ws)s?:$/.test(url.protocol)) hosts.add(url.host);
  });
  const target = address === undefined ? `/b/${boardId}/#t=${server.tokenOf(boardId)}` : address;
  try {
    await page.goto(`http://127.0.0.1:${server.port}${target}`, { timeout: LOAD_LIMIT_MS });
  } catch (error) {
    throw new Error(`the Page of ${boardId} did not load: ${String(error.message).split("\n")[0].replace(/#t=\S+/g, "#t=...").replace(/\bhttp\S+/g, "the address")}`);
  }
  const person = personOn(page, server, hosts);
  if (waitsForBoard) await person.connected(LOAD_LIMIT_MS);
  return person;
}

// Summary: personOn shall return the acts and the looks of a Person on one Page.
// @purity pure
function personOn(page, server, hosts) {
  const call = (work, value) => callPage(page, work, value);
  // Summary: toWindow shall return the window point of a Board Point.
  // @purity non-pure
  const toWindow = (point) => call((app, { x, y }) => {
    const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = app.state;
    return { x: (x + scrollX) * zoom.value + offsetLeft, y: (y + scrollY) * zoom.value + offsetTop };
  }, point);
  const elements = () => call((app) => JSON.parse(JSON.stringify(app.scene.getNonDeletedElements())));
  // Summary: canvasPointOf shall return the window point of a Board Point, and fail when a part of the Page covers the canvas there.
  // Why: A click on the panel or the palette does nothing on the canvas, and the test would fail later with a vague message.
  // @purity non-pure
  const canvasPointOf = async (at) => {
    const point = await toWindow(at);
    const isCanvas = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.matches(".excalidraw canvas.interactive")), point);
    expect(isCanvas, `the canvas at the Board Point (${at.x}, ${at.y})`).toBe(true);
    return point;
  };

  const person = {
    page, call, toWindow, elements,
    hosts: () => [...hosts],
    chain: page.locator(".wbp-conn"),
    mark: page.locator(".wbp-mark"),
    sendButton: page.locator(".wbp-send"),
    autoButton: page.locator(".wbp-auto"),
    panelButton: page.locator(".wbp-panel"),
    foldButton: page.locator(".wbp-fold"),
    palette: page.locator(".wbp"),
    count: page.locator(".wbp-count"),
    notice: page.locator(".Toast"),
    gone: page.locator(".wbp-banner-alert"),
    newAnswerButton: page.locator(".wbp-new-answer"),
    editor: page.locator("textarea.excalidraw-wysiwyg"),
    connected: (timeout = 15000) => expect(page.locator(".wbp-leader, .wbp-member")).toBeVisible({ timeout }),
    element: async (id) => (await elements()).find((element) => element.id === id),
    texts: async () => (await elements()).filter((element) => element.type === "text").map((element) => element.originalText || element.text),
    files: () => call((app) => Object.values(app.files).map(({ id, mimeType, dataURL }) => ({ id, mimeType, dataURL }))),
    // Summary: view shall return the part of the Board in the window, in Board Points, with the zoom.
    view: () => call((app) => {
      const { scrollX, scrollY, zoom, width, height } = app.state;
      return { left: 0 - scrollX, top: 0 - scrollY, right: -scrollX + width / zoom.value, bottom: -scrollY + height / zoom.value, zoom: zoom.value };
    }),
    activeTool: () => call((app) => app.state.activeTool.type),
    // Summary: hasBoardFocus shall return whether the container of Excalidraw has the focus, so a key reaches the Board.
    // Why: Excalidraw 0.18.1 listens for keys on its container only (no `handleKeyboardGlobally`).
    hasBoardFocus: () => page.evaluate(() => Boolean(document.activeElement?.classList.contains("excalidraw-container"))),
    // Summary: drag shall move the pressed mouse from one Board Point to another.
    // @purity non-pure
    async drag(from, to, { releases = true } = {}) {
      const start = await canvasPointOf(from);
      const end = await toWindow(to);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: DRAG_STEPS });
      if (releases) await page.mouse.up();
    },
    // Summary: drawBox shall draw a rectangle with the tool of Excalidraw and return its id.
    // @purity non-pure
    async drawBox(from, to) {
      const before = new Set((await elements()).map((element) => element.id));
      await page.keyboard.press("r");
      await expect.poll(() => person.activeTool()).toBe("rectangle");
      await person.drag(from, to);
      let made;
      await expect.poll(async () => {
        // @purity non-pure
        made = (await elements()).find((element) => element.type === "rectangle" && !before.has(element.id));
        return Boolean(made);
      }).toBe(true);
      return made.id;
    },
    // Summary: startText shall open the text editor at a Board Point and type.
    // @purity non-pure
    async startText(at, text) {
      await page.keyboard.press("t");
      await expect.poll(() => person.activeTool()).toBe("text");
      const point = await canvasPointOf(at);
      await page.mouse.click(point.x, point.y);
      await expect(person.editor).toBeVisible();
      await page.keyboard.type(text);
    },
    // @purity non-pure
    async writeText(at, text) {
      await person.startText(at, text);
      await person.closeEditor();
    },
    // @purity non-pure
    async closeEditor() {
      await page.keyboard.press("Escape");
      await expect(person.editor).toHaveCount(0);
    },
    // @purity non-pure
    async clickAt(at, options) {
      const point = await canvasPointOf(at);
      await page.mouse.click(point.x, point.y, options);
    },
    // @purity non-pure
    async openEditorAt(at) {
      const point = await canvasPointOf(at);
      await page.mouse.dblclick(point.x, point.y);
      await expect(person.editor).toBeVisible();
    },
    send: () => person.sendButton.click(),
    // Summary: paste shall put a text on the clipboard and press Ctrl+V.
    // @purity non-pure
    async paste(text) {
      await page.evaluate((value) => navigator.clipboard.writeText(value), text);
      await page.keyboard.press("Control+V");
    },
    // Summary: drop shall drop one file at a Board Point.
    // @purity non-pure
    async drop({ name, type, data }, at = { x: 500, y: 350 }) {
      const point = await toWindow(at);
      await page.evaluate(({ base64, fileName, mimeType, x, y }) => {
        // @purity non-pure
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([bytes], fileName, { type: mimeType }));
        const target = document.querySelector(".excalidraw canvas.interactive");
        for (const kind of ["dragenter", "dragover", "drop"]) {
          target.dispatchEvent(new DragEvent(kind, { clientX: x, clientY: y, dataTransfer, bubbles: true, cancelable: true }));
        }
      }, { base64: Buffer.from(data).toString("base64"), fileName: name, mimeType: type, ...point });
    },
    boardIdInAddress: () => page.evaluate(() => window.location.pathname),
    server,
  };
  return person;
}

// Section: The shared Board Server

// Summary: restoreSharedServer shall bring the shared Board Server back to serving with only the anchor Board, and fail the test
// when the Board Server is not there any more.
// Why: The tests share no state (6.1 of the spec), so whatever Boards a test left behind go away before the next test.
// @purity non-pure
async function restoreSharedServer(server) {
  const listed = await server.control("/v1/boards?includesArchived=1");
  expect(listed.status, "the list of the shared Board Server").toBe(200);
  for (const { id } of listed.json.boards) {
    if (id !== ANCHOR_BOARD) await server.board(id)("", { isDeletionPermitted: true }, "DELETE");
  }
  const status = await server.control("/v1/status");
  const after = await server.control("/v1/boards?includesArchived=1");
  expect({
    state: status.json.state,
    boards: after.json.boards.map(({ id, isLoaded, watchers }) => ({ id, isLoaded, watcherCount: watchers.count })),
  }, "the shared Board Server after the test").toEqual({ state: "Serving", boards: [{ id: ANCHOR_BOARD, isLoaded: true, watcherCount: 0 }] });
}

// Section: The fixtures

// Summary: test is the test of Playwright with `host` (the shared Servers of the worker), `board` (a new Board of the test),
// `openOn` (Pages of any Board Server), and `scope` (the cleanup of the test).
// Why: The tests of a worker share one browser context, as the tabs of one browser do; a test that needs the fake clock gets
// its own context, because the clock holds for the whole context.
export const test = base.extend({
  sharedServers: [async ({}, use) => {
    // @purity non-pure
    const scope = testScope();
    try {
      const server = await boardServerFixtures.startServer(scope.t, { flags: SERVER_FLAGS });
      // Why: The Server stops with its last Loaded Board, and each test closes its own Board.
      await server.createBoard(ANCHOR_BOARD);
      const mcp = await boardServerFixtures.startMcp(scope.t, { dataRoot: server.dataRoot, port: server.port, controlPort: server.controlPort });
      await use({ server, mcp });
    } finally {
      await scope.end();
    }
  }, { scope: "worker", timeout: 60000 }],

  tabs: [async ({ browser }, use) => {
    // @purity non-pure
    const context = await newTabs(browser);
    await use(context);
    await context.close();
  }, { scope: "worker" }],

  scope: async ({}, use) => {
    // @purity non-pure
    const scope = testScope();
    await use(scope);
    await scope.end();
  },

  // Summary: host shall give the shared Servers to one test, and bring the Board Server back to the anchor Board after it.
  // Why: The scope ends first, so the watch streams and the fake Pages of the test are closed before the check.
  host: async ({ sharedServers, scope }, use) => {
    // @purity non-pure
    await use(sharedServers);
    await scope.end();
    await restoreSharedServer(sharedServers.server);
  },

  // Summary: openOn shall open a Page of any Board Server in the browser; the Page closes after the test.
  // Why: Each Page may ask only its Board Server and esm.sh, so every test checks the hosts of its requests.
  // Why: `hasFakeClock: true` opens the Page in a context of this test with the fake clock (newTabs).
  openOn: async ({ tabs, browser }, use) => {
    // @purity non-pure
    const people = [];
    let clockTabs = null;
    await use(async (server, boardId, { hasFakeClock = false, ...options } = {}) => {
      if (hasFakeClock && clockTabs === null) clockTabs = await newTabs(browser, { hasFakeClock: true });
      const person = await openTab(hasFakeClock ? clockTabs : tabs, server, boardId, options);
      people.push(person);
      return person;
    });
    const others = people.flatMap((person) => person.hosts().filter((host) => host !== LIBRARY_HOST && host !== `127.0.0.1:${person.server.port}`));
    // Why: A test that turns on the dark theme would leave it in the storage of the shared context, and the next test would open in the dark theme.
    for (const { page } of people) {
      if (!page.isClosed()) await page.evaluate((key) => window.localStorage.removeItem(key), THEME_KEY);
      await page.close();
    }
    if (clockTabs !== null) await clockTabs.close();
    expect(others, "hosts beside the Board Server and esm.sh").toEqual([]);
  },

  board: async ({ host, openOn, scope }, use, testInfo) => {
    // @purity non-pure
    const { server, mcp } = host;
    const id = `e2e-${testInfo.workerIndex}-${testInfo.testId.slice(-12)}-${testInfo.retry}${testInfo.repeatEachIndex}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const control = await server.createBoard(id, "Notes");
    await use(boardOf({ server, mcp, id, control, scope, open: (options) => openOn(server, id, options) }));
    await control("", { isDeletionPermitted: true }, "DELETE");
  },
});

// Summary: boardOf shall return the calls of one Board: its Pages, the tools of the Agent, and its state on the Server.
// Why: The watch streams and the fake Pages belong to the scope of the test, so they end with the test, also after a failure.
// @purity pure
export function boardOf({ server, mcp, id, control, scope, open }) {
  const board = {
    server, id, control, open,
    // Summary: call shall send one request of the Agent and return the JSON of its reply, or throw.
    // @purity non-pure
    async call(route, body, method) {
      const { status, json, text } = await control(route, body, method);
      if (status >= 300) throw new Error(`${route}: ${status} ${text}`);
      return json;
    },
    // Summary: tool shall call one tool of the MCP Server for this Board and return the text of its reply, or throw.
    // @purity non-pure
    async tool(name, args = {}) {
      const reply = await board.triedTool(name, args);
      if (reply.isError) throw new Error(`${name}: ${reply.text}`);
      return reply.text;
    },
    triedTool: (name, args = {}) => mcp.tool(name, { board: id, ...args }),
    draw: (elements, at = { x: 0, y: 0 }) => board.call("/draw", { elements, at }),
    items: async () => (await board.call("/board")).items,
    item: async (itemId) => (await board.items()).find((item) => item.id === itemId),
    status: () => board.call("/status"),
    // Summary: fakePage shall open a fake Page of the integration tests on this Board and wait for its first event.
    // @purity non-pure
    async fakePage() {
      fakePageCount += 1;
      const pageId = `page-e2e-${String(fakePageCount).padStart(4, "0")}`;
      const fake = boardServerFixtures.openPage(scope.t, { port: server.port, boardId: id, token: server.tokenOf(id), pageId });
      await fake.opened();
      return fake;
    },
    // Summary: seed shall put Elements of a Person on the Board through another Page, and return after the Server has them.
    // @purity non-pure
    async seed(elements, { isSent = false } = {}) {
      const writer = await board.fakePage();
      const reply = await writer.elements(elements);
      if (reply.status !== 200 || (reply.json.refusedElements || []).length > 0) throw new Error(`seed: ${reply.status} ${reply.text}`);
      if (isSent) await writer.send();
      writer.close();
      return elements;
    },
    sends: () => server.allEvents("MessagesSent").filter((event) => event.board === id),
    waitForSend: (number = 1) => boardServerFixtures.until(() => board.sends()[number - 1], `the Send ${number} of the Board`),
    messages: async () => (await board.call("/sends?since=0")).sends,
    folder: (name) => boardServerFixtures.tempFolder(scope.t, name),
    watch: ({ watcherName = "ClaudeA", session = "s-a" } = {}) => boardServerFixtures.openWatch(scope.t, { controlPort: server.controlPort, boardId: id, watcherName, session }),
    // Summary: watcherCount shall return the number of Watchers that the Board Server lists for this Board now.
    // @purity non-pure
    async watcherCount() {
      const { json } = await server.control("/v1/boards");
      return json.boards.find((entry) => entry.id === id).watchers.count;
    },
  };
  return board;
}

// Section: Checks

// Summary: staysOpen shall check that a notice stays past the time of every other notice, and that it goes when the Person closes it.
// Why: The Page must have the fake clock (`hasFakeClock: true`), so the test moves the time of the Page instead of waiting 13 s.
// @purity non-pure
export async function staysOpen(person, words) {
  await expect(person.notice).toContainText(words);
  await person.page.clock.fastForward(STICKY_CHECK_MS);
  await settlePageTasks(person.page);
  expect(await person.notice.count(), "the notice after the time of every other notice").toBe(1);
  await expect(person.notice).toContainText(words);
  await person.notice.getByRole("button").click();
  await expect(person.notice).toHaveCount(0);
}

// Summary: isInside shall be true when a box with its margin lies in a view.
// @purity pure
export function isInside(box, view, margin = 0) {
  return box.x - margin >= view.left - 1 && box.y - margin >= view.top - 1
    && box.x + box.width + margin <= view.right + 1 && box.y + box.height + margin <= view.bottom + 1;
}

// Section: Elements of a Person

let nonce = 1;

// Summary: box shall return a rectangle of a Person with every field that Excalidraw draws.
// @purity non-pure
export function box(id, x, y, width, height, extra = {}) {
  nonce += 1;
  return boardServerFixtures.element(id, {
    x, y, width, height, seed: nonce, versionNonce: nonce, fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100,
    groupIds: [], frameId: null, roundness: null, boundElements: [], link: null, locked: false, ...extra,
  });
}

// Summary: note shall return a text of a Person in the font Excalifont.
// @purity non-pure
export function note(id, text, x, y, extra = {}) {
  const lines = text.split("\n");
  const longest = Math.max(...lines.map((line) => line.length));
  return box(id, x, y, longest * 11 + 4, lines.length * 25, {
    type: "text", text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25, ...extra,
  });
}

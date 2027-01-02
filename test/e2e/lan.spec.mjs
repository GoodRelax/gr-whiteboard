// Summary: Playwright tests of LAN mode beside the local address: Join with no reload, the Join dialog, the Page on a LAN device, and the
// texts of the deprecated years and of the end of LAN mode.
// Why: Each test that starts LAN mode starts its own Board Server, so the shared Board Server of the worker stays in local mode for the
// other files. The clock of the Page is the fake clock of Playwright; the Board Server keeps the real clock, so its certificate stays valid.
// Why: Nothing here prints a Board URL, because it holds the Board Token: a check reads the address without its `#t=` part.

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardOf, expect, boardServerFixtures, isClipboardTestable, newTabs, test } from "./page-actions.mjs";
import { textOf, textsOf } from "../../skills/debug-board-server/page/lib/ui-text.mjs";

const UI_TEXT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "skills", "debug-board-server", "page", "ui-text.json");
const TEXTS = textsOf(JSON.parse(fs.readFileSync(UI_TEXT_FILE, "utf8")));
// Why: The first day lies between `certDeprecatedFrom` and `caNotAfter` of 5.1 (FR-1220); the second one lies after `caNotAfter` (FR-1221).
const DEPRECATED_DAY = new Date("2031-06-01T00:00:00Z");
const ENDED_DAY = new Date("2036-01-01T00:00:00Z");
const LOAD_LIMIT_MS = 45000;
const NEEDS_LAN_ADDRESS = "needs a LAN address of this computer inside the networks of FR-155";

// Summary: addressWithoutToken shall return an address without its fragment, so a failed check never prints a Board Token.
// @purity pure
function addressWithoutToken(address) {
  return String(address).split("#")[0];
}

// Summary: lanBoardOf shall start a Board Server only for this test, whose Data Root holds the certificate files of the test, with the
// Board `boardId`.
// Why: `writeLanFiles` makes one RSA key of 2048 bits with node:crypto, which takes well under a second (the files of the unit and
// integration tests), so the test needs no run of setup.js.
// Why: `certAddresses` names the LAN addresses of the certificate; an empty list leaves only 127.0.0.1 and localhost, so FR-859 offers
// no LAN address.
// @purity non-pure
async function lanBoardOf(scope, openOn, boardId, title, flags = [], certAddresses = boardServerFixtures.permittedLanAddresses()) {
  const dataRoot = boardServerFixtures.tempFolder(scope.t, "lan-e2e");
  expect(boardServerFixtures.writeLanFiles(dataRoot, { addresses: certAddresses }), "node-forge in the skill folder").toBe(true);
  const server = await boardServerFixtures.startServer(scope.t, { dataRoot, flags: ["--job-timeout-ms", "40000", ...flags] });
  const control = await server.createBoard(boardId, title);
  return boardOf({ server, mcp: null, id: boardId, control, scope, open: (options) => openOn(server, boardId, options) });
}

// Summary: startLanMode shall start LAN mode on the Board Server of the test and return the LAN Board URLs of a Board without their tokens.
// @purity non-pure
async function startLanMode(board) {
  const started = await board.server.control("/v1/start-lan-mode", {});
  expect([started.status, started.json.isLanMode], "the start of LAN mode").toEqual([200, true]);
  const link = await board.call("/url");
  return link.lanUrls.map(addressWithoutToken);
}

// Summary: joinDialogOf shall press Join on the Page and return the dialog.
// @purity non-pure
async function joinDialogOf(person) {
  const join = person.page.locator(".wbp-join");
  await expect(join).toBeVisible();
  await join.click();
  const dialog = person.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

// Summary: shownLinksOf shall return the Board URLs that the Join dialog shows as text, without their tokens.
// @purity non-pure
function shownLinksOf(dialog) {
  return dialog.locator(".wbp-join-step").last().locator(".wbp-join-url").evaluateAll((nodes) => nodes.map((node) => node.textContent.split("#")[0]));
}

// Spec: SC-125, UC-10.OK, FR-154, FR-939, FR-576
// Why: The part of the iPad (the scan of the QR code, the Send from the iPad) stays with the owner at the UAT (V-08); this test checks
// the Page on the computer: each LAN Board URL as text and as a QR code, and no request with the link.
test("SC-125: Join from an iPad", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  const token = board.server.tokenOf("hiring");
  const lanUrls = await startLanMode(board);
  const person = await board.open();
  const requested = [];
  person.page.on("request", (request) => requested.push(request.url()));
  const dialog = await joinDialogOf(person);
  // Why: The dialog puts the recommended address first (FR-165), so the check compares the sets of addresses.
  expect((await shownLinksOf(dialog)).sort()).toEqual([...lanUrls].sort());
  // Why: The QR code of each address is a canvas that the Page draws itself (FR-587); the other addresses wait folded under
  // "Other addresses", so the check reads the size of each canvas and not its look.
  const qrSizes = await dialog.locator(".wbp-join-step").last().locator("canvas").evaluateAll((nodes) => nodes.map((node) => node.width));
  expect(qrSizes.length).toBe(lanUrls.length);
  await expect.poll(() => dialog.locator(".wbp-join-step").last().locator("canvas").evaluateAll((nodes) => nodes.every((node) => node.width > 0))).toBe(true);
  expect(requested.filter((address) => address.includes(token)).length, "requests that carry the Board Token").toBe(0);
  return undefined;
});

// Spec: FR-154, FR-044, IMPS-743, UC-10.OK
// Why: FR-154 shows Join only on the Page on the computer of the Board Server; a device of the LAN opens the Page on the LAN address with
// https, so its Page shows no Join (review N No 9).
test("given LAN mode is on, when a device of the LAN opens the Board on the LAN address, then its Page shows no Join, and the Page on the computer shows Join", async ({ scope, openOn, browser }) => {
  const [address] = boardServerFixtures.permittedLanAddresses();
  if (address === undefined) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const local = await board.open();
  await expect(local.page.locator(".wbp-join")).toBeVisible();
  const deviceContext = await newTabs(browser, { isTestCertTrusted: true });
  scope.t.after(() => deviceContext.close());
  const page = await deviceContext.newPage();
  try {
    await page.goto(`https://${address}:${board.server.lanPort}/b/hiring/#t=${board.server.tokenOf("hiring")}`, { timeout: LOAD_LIMIT_MS });
  } catch (error) {
    throw new Error(`the Page on the LAN address did not load: ${String(error.message).split("\n")[0].replace(/#t=\S+/g, "#t=...").replace(/\bhttps?:\S+/g, "the address")}`);
  }
  await expect(page.locator(".wbp-leader, .wbp-member")).toBeVisible({ timeout: LOAD_LIMIT_MS });
  expect(await page.evaluate(() => window.location.hostname)).toBe(address);
  await expect(page.locator(".wbp-conn")).toBeVisible();
  await expect(page.locator(".wbp-join")).toHaveCount(0);
  return undefined;
});

// Spec: SCN-649, UC-10.OK, FR-1234, FR-1224, IMPS-731
// Why: The Agent of the other session is a real MCP Server on the same Data Root; its open_board with isLanMode true runs the real
// setup.js --prepares-lan-mode (the CA key of 3072 bits comes from node:crypto in about a second) and POST /v1/start-lan-mode (FR-1230, FR-1231).
test("SCN-649: Join appears without a reload", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const server = await boardServerFixtures.startServer(scope.t, { flags: ["--job-timeout-ms", "40000"] });
  const control = await server.createBoard("hiring", "Hiring");
  expect((await server.control("/v1/boards", { id: "ramen-costs", title: "Ramen costs" })).status).toBe(201);
  const board = boardOf({ server, mcp: null, id: "hiring", control, scope, open: (options) => openOn(server, "hiring", options) });
  const person = await board.open();
  await person.page.evaluate(() => {
    // @purity non-pure
    window.grwbE2eLoadMark = "first load";
  });
  await expect(person.page.locator(".wbp-join")).toHaveCount(0);
  expect((await server.control("/v1/status")).json.isLanMode).toBe(false);
  const mcp = await boardServerFixtures.startMcp(scope.t, { dataRoot: server.dataRoot, port: server.port, controlPort: server.controlPort });
  const reply = await mcp.tool("open_board", { board: "ramen-costs", isLanMode: true });
  expect(reply.isError, reply.isError ? reply.text.split("\n")[0] : "ok").toBe(false);
  expect(reply.text).toMatch(/isLanMode=true/);
  await expect(person.page.locator(".wbp-join")).toBeVisible();
  expect(await person.page.evaluate(() => window.grwbE2eLoadMark), "the Page did not load again").toBe("first load");
  const dialog = await joinDialogOf(person);
  const lanPort = (await server.control("/v1/status")).json.lanPort;
  const shown = await shownLinksOf(dialog);
  expect(shown.length).toBeGreaterThan(0);
  for (const link of shown) expect(link).toMatch(new RegExp(`^https://[0-9.]+:${lanPort}/b/hiring/$`));
  // Why: The real clock reads a year before `certDeprecatedFrom`, so the dialog has no TXT-107 (FR-1220).
  await expect(dialog).not.toContainText(textOf(TEXTS, "TXT-107"));
  return undefined;
});

// Spec: SCN-640, UC-10.OK, FR-1220
test("SCN-640: The Join dialog in the deprecated years", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const person = await board.open({ hasFakeClock: true });
  await person.page.clock.setSystemTime(DEPRECATED_DAY);
  const dialog = await joinDialogOf(person);
  const caStep = dialog.locator(".wbp-join-step").first();
  const note = caStep.getByRole("note");
  await expect(note).toHaveText(textOf(TEXTS, "TXT-107"));
  const caQr = caStep.locator("canvas").first();
  await expect(caQr).toBeVisible();
  const [noteBox, qrBox] = [await note.boundingBox(), await caQr.boundingBox()];
  expect(noteBox.y + noteBox.height, "TXT-107 stands above the QR code of the CA").toBeLessThanOrEqual(qrBox.y);
  return undefined;
});

// Summary: caLinkOf shall return the address of the CA file that step 1 of the Join dialog links.
// @purity non-pure
function caLinkOf(dialog) {
  return dialog.locator(".wbp-join-step").first().locator("a").getAttribute("href");
}

// Spec: SCN-356, UC-10.OK, FR-158
test("SCN-356: The trust steps for an iPad", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const person = await board.open();
  const dialog = await joinDialogOf(person);
  expect(await caLinkOf(dialog)).toMatch(new RegExp(`^http://[0-9.]+:${board.server.caPort}/ca\\.crt$`));
  await expect(dialog.locator(".wbp-join-step").first().locator("canvas")).toHaveCount(1);
  for (const id of ["TXT-36", "TXT-37", "TXT-38"]) await expect(dialog).toContainText(textOf(TEXTS, id));
  return undefined;
});

// Spec: SCN-360, UC-10.OK, FR-167
test("SCN-360: The help for an iPad which offers no profile", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const dialog = await joinDialogOf(await board.open());
  await expect(dialog.locator(".wbp-join-step").first()).toContainText(textOf(TEXTS, "TXT-39"));
  return undefined;
});

// Spec: SCN-358, UC-10.OK, FR-164
test("SCN-358: Copy a Board URL", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const lanUrls = (await board.call("/url")).lanUrls;
  const person = await board.open();
  const requested = [];
  person.page.on("request", (request) => requested.push(request.url()));
  const dialog = await joinDialogOf(person);
  // Why: The dialog puts the recommended address first (FR-165), so the expected Board URL is the one of the first address shown.
  const [firstShown] = await shownLinksOf(dialog);
  const boardUrl = lanUrls.find((url) => addressWithoutToken(url) === firstShown);
  expect(boardUrl, "the first address of the dialog is a LAN Board URL").toBeTruthy();
  const copy = dialog.locator(".wbp-join-step").last().locator(".wbp-join-target").first().locator(".wbp-copy");
  await copy.click();
  await expect(copy).toHaveText(textOf(TEXTS, "TXT-49"));
  // Why: Outside Chromium the test cannot read the clipboard (6.1 of the spec); the words of the button still show the copy.
  if (isClipboardTestable(person.page)) {
    const isSame = await person.page.evaluate(async (expected) => (await navigator.clipboard.readText()) === expected, boardUrl);
    expect(isSame, "the clipboard holds the first Board URL").toBe(true);
  }
  expect(requested.filter((address) => address.includes(boardUrl.split("#t=")[1])).length, "requests that carry the Board URL").toBe(0);
  return undefined;
});

// Spec: SCN-359, UC-10.OK, FR-578, FR-579, FR-941
// Why: The request is POST /v1/start-lan-mode, the request that board.js start-lan-mode sends (FR-1236); another program holds the port
// of the CA.
test("SCN-359: The port of the CA is in use", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, "0.0.0.0", resolve));
  scope.t.after(() => new Promise((resolve) => blocker.close(resolve)));
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring", ["--ca-port", String(blocker.address().port)]);
  await startLanMode(board);
  const started = board.server.allEvents("LanModeStarted");
  expect(started.length).toBe(1);
  expect(Object.hasOwn(started[0], "caPort"), "LanModeStarted without caPort").toBe(false);
  expect(board.server.allEvents("CaPortFailed").length).toBe(1);
  const lanPort = (await board.server.control("/v1/status")).json.lanPort;
  const dialog = await joinDialogOf(await board.open());
  expect(await caLinkOf(dialog)).toMatch(new RegExp(`^https://[0-9.]+:${lanPort}/ca\\.crt$`));
  return undefined;
});

// Spec: SC-133, UC-10.OK, FR-576, FR-165, IMPS-206, IMPS-207
// Why: The addresses depend on the computer, so the test checks the order that FR-165 asks for with the addresses that this computer
// has: the recommended one first, and every other one folded under "Other addresses (n)".
test("SC-133: The recommended address first", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  const lanUrls = await startLanMode(board);
  const dialog = await joinDialogOf(await board.open());
  await expect(dialog.locator(".wbp-join-step").first().locator("canvas")).toHaveCount(1);
  for (const id of ["TXT-36", "TXT-37", "TXT-38"]) await expect(dialog).toContainText(textOf(TEXTS, id));
  const step = dialog.locator(".wbp-join-step").last();
  const first = step.locator(":scope > .wbp-join-target");
  await expect(first).toHaveCount(1);
  await expect(first).toHaveClass(/wbp-recommended/);
  await expect(first.locator(".wbp-join-name")).toContainText(" - recommended (");
  await expect(first.locator("canvas")).toHaveCount(1);
  await expect(first.locator(".wbp-copy")).toHaveCount(1);
  const otherCount = lanUrls.length - 1;
  if (otherCount === 0) await expect(step.locator("details")).toHaveCount(0);
  else await expect(step.locator("details > summary")).toHaveText(textOf(TEXTS, "TXT-42", { count: otherCount }));
  return undefined;
});

// Summary: recordStreams shall make the Page keep each EventSource that it opens, so a test can give a stream event to the Page.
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

// Spec: SCN-655, UC-10.OK, FR-1242, IMPS-743
test("SCN-655: Join while LAN mode is on with no offered address", async ({ scope, openOn }) => {
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring", [], []);
  expect(await startLanMode(board), "no offered LAN Board URL").toEqual([]);
  const person = await board.open();
  const dialog = await joinDialogOf(person);
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-54"));
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-110"));
  await expect(dialog.locator(".wbp-join-step")).toHaveCount(0);
  await dialog.locator(".wbp-dialog-close-footer").click();
  await expect(person.page.getByRole("dialog")).toHaveCount(0);
  await person.chain.click();
  await expect(person.page.getByRole("dialog"), "no dialog of FR-1149").toHaveCount(0);
});

// Spec: SCN-656, UC-10.OK, FR-1241, IMPS-743
// Why: The Board Server ends LAN mode when its server certificate ends (ServerCertEndTimer, at least a day away with a real certificate);
// that side runs in the integration tests of SCN-651. Here the stream of the Page gets the same `lanModeChanged` line.
test("SCN-656: Join goes away at the end of LAN mode", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const person = await board.open({ prepare: recordStreams });
  await person.page.evaluate(() => {
    // @purity non-pure
    window.grwbE2eLoadMark = "first load";
  });
  await expect(person.page.locator(".wbp-join")).toBeVisible();
  await person.page.evaluate(() => {
    // @purity non-pure
    window.openedStreams.at(-1).dispatchEvent(new MessageEvent("lanModeChanged", { data: JSON.stringify({ isLanMode: false, lanLinks: [] }) }));
  });
  await expect(person.page.locator(".wbp-join")).toHaveCount(0);
  expect(await person.page.evaluate(() => window.grwbE2eLoadMark), "the Page did not load again").toBe("first load");
  await person.chain.click();
  const dialog = person.page.getByRole("dialog");
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-55"));
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-56"));
  return undefined;
});

// Spec: SCN-361, UC-19.OK, FR-172
test("SCN-361: The order of the controls in the palette (LAN mode)", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const person = await board.open();
  await expect(person.page.locator(".wbp-join")).toBeVisible();
  const order = await person.palette.evaluate((palette) => (
    [...palette.children].map((node) => ["grip", "send", "auto", "sep", "mark", "conn", "join", "panel", "fold"].find((name) => node.classList.contains(`wbp-${name}`)))));
  expect(order).toEqual(["grip", "send", "auto", "sep", "mark", "conn", "join", "sep", "panel", "fold"]);
  return undefined;
});

// Spec: SCN-283, UC-11.OK, FR-974, IMPS-372
test("SCN-283: A key after a dialog (the Join dialog)", async ({ scope, openOn }) => {
  if (boardServerFixtures.permittedLanAddresses().length === 0) return test.skip(true, NEEDS_LAN_ADDRESS);
  const board = await lanBoardOf(scope, openOn, "hiring", "Hiring");
  await startLanMode(board);
  const person = await board.open();
  const dialog = await joinDialogOf(person);
  await dialog.locator(".wbp-dialog-close-footer").click();
  await expect(person.page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => person.hasBoardFocus(), { message: "the keys reach the Board" }).toBe(true);
  await person.page.keyboard.press("t");
  expect(await person.activeTool()).toBe("text");
  return undefined;
});

// Why: A stream event with a documentation address lets the dialog tests run on computers without an offered LAN address.
async function openJoinDialogWithExampleLink(person) {
  await person.page.evaluate(() => {
    const lanLinks = [{
      url: "https://192.0.2.1:47833/b/example/",
      lanAddress: "192.0.2.1",
      interfaceName: "Ethernet",
      networkKind: "wired",
      isRecommended: true,
    }];
    window.openedStreams.at(-1).dispatchEvent(new MessageEvent("lanModeChanged", {
      data: JSON.stringify({ isLanMode: true, lanLinks }),
    }));
  });
  return joinDialogOf(person);
}

for (const [windowSize, size] of [
  ["wide", { width: 1000, height: 600 }],
  ["narrow", { width: 390, height: 560 }],
]) {
  // Spec: SCN-700, UC-10.OK, FR-1291, FR-1292, IMPS-782
  test(`SCN-700: The Join dialog can be closed at either end in a ${windowSize} window`, async ({ board }) => {
    const person = await board.open({ size, prepare: recordStreams });
    const { page } = person;
    const dialog = await openJoinDialogWithExampleLink(person);
    await person.palette.evaluate((palette) => {
      palette.style.transform = "translateZ(0)";
    });
    expect(await dialog.evaluate((backdrop) => (
      document.elementFromPoint(1, 1) === backdrop
      && document.elementFromPoint(window.innerWidth - 2, window.innerHeight - 2) === backdrop
    ))).toBe(true);

    const cross = dialog.locator(".wbp-dialog-close-cross");
    const footerClose = dialog.locator(".wbp-dialog-close-footer");
    const closeText = textOf(TEXTS, "TXT-43");
    await expect(cross).toHaveAccessibleName(closeText);
    await expect(footerClose).toHaveAccessibleName(closeText);
    await expect.poll(() => dialog.locator("canvas").evaluateAll((canvases) => (
      canvases.length === 2 && canvases.every((canvas) => canvas.width === canvas.height)
    ))).toBe(true);
    await dialog.locator(".wbp-dialog-header strong").click();
    await expect(dialog).toBeVisible();

    const crossBox = await cross.boundingBox();
    const scrollTop = await dialog.locator(".wbp-dialog-content").evaluate((content) => {
      content.scrollTop = content.scrollHeight;
      return content.scrollTop;
    });
    expect(scrollTop).toBeGreaterThan(0);
    expect(await cross.boundingBox()).toEqual(crossBox);
    for (const closeButton of [cross, footerClose]) {
      expect(await closeButton.evaluate((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === button;
      })).toBe(true);
    }

    await cross.click();
    await expect(dialog).toHaveCount(0);
    await joinDialogOf(person);
    await page.mouse.click(1, 1);
    await expect(dialog).toHaveCount(0);
  });
}

// Spec: SCN-701, UC-10.OK, UC-11.OK, FR-1293, FR-974, IMPS-372, IMPS-783
test("SCN-701: Escape closes the Join dialog and gives the keys back to the Board", async ({ board }) => {
  const person = await board.open({ prepare: recordStreams });
  const { page } = person;
  const dialog = await openJoinDialogWithExampleLink(person);
  await page.evaluate(() => {
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") document.body.dataset.escapeReachedDocument = "true";
    }, true);
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-escape-reached-document", "true");
  await expect.poll(() => person.hasBoardFocus()).toBe(true);
  await page.keyboard.press("t");
  expect(await person.activeTool()).toBe("text");
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveAttribute("data-escape-reached-document", "true");
});

// Spec: SCN-702, UC-10.OK, FR-1241, FR-1293
test("SCN-702: One dialog stays open when LAN mode ends and starts again", async ({ board }) => {
  const person = await board.open({ prepare: recordStreams });
  const { page } = person;
  const dialog = await openJoinDialogWithExampleLink(person);
  const lanLinks = [{ url: "https://192.0.2.1:47833/b/example/", lanAddress: "192.0.2.1", interfaceName: "Ethernet", networkKind: "wired", isRecommended: true }];
  const changeLanMode = (data) => page.evaluate((text) => {
    window.openedStreams.at(-1).dispatchEvent(new MessageEvent("lanModeChanged", { data: text }));
  }, JSON.stringify(data));
  await changeLanMode({ isLanMode: false, lanLinks: [] });
  await expect(dialog).toHaveCount(0);
  await person.palette.locator(".wbp-conn").click();
  await expect(person.palette.locator("dialog")).toHaveCount(1);
  await changeLanMode({ isLanMode: true, lanLinks });
  await expect(person.palette.locator("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(person.palette.locator("dialog")).toHaveCount(0);
});

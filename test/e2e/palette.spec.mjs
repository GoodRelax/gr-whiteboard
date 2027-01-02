// Summary: Playwright tests of the palette: its place, the order of its controls, the Status mark, the help bubble, the panel button, and the dark theme.
// Why: The shared Server of the tests runs with LAN mode off, so the palette has no Join button here; lan.spec.mjs checks Join in LAN mode.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardOf, box, expect, boardServerFixtures, isClipboardTestable, settlePageTasks, test } from "./page-actions.mjs";
import { textOf, textsOf } from "../../skills/debug-board-server/page/lib/ui-text.mjs";

const UI_TEXT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "skills", "debug-board-server", "page", "ui-text.json");
const TEXTS = textsOf(JSON.parse(fs.readFileSync(UI_TEXT_FILE, "utf8")));
// Why: The day lies after `caNotAfter` of 5.1 (FR-1221).
const ENDED_DAY = new Date("2036-01-01T00:00:00Z");

// Why: The Page hides the help bubble HELP_MS (5 s, `helpBubbleMs` of 5.1, page/app.js) after it shows.
const HELP_MS = 5000;
const BLUE = "rgb(25, 113, 194)";
const SIGNAL_MARKS = Object.freeze({
  reading: { color: "rgb(232, 89, 12)", tip: "Claude: reading your text." },
  working: { color: BLUE, tip: "Claude: working on it." },
  waiting: { color: "rgb(47, 158, 68)", tip: "Claude: waiting for you." },
});
// Why: `top` is the distance of the palette from the top of the window (FR-581, FR-582).
const SIZES = Object.freeze([
  { width: 375, height: 812, top: 196 }, { width: 844, height: 390, top: 196 }, { width: 729, height: 800, top: 196 }, { width: 820, height: 1180, top: 68 },
  { width: 1024, height: 800, top: 68 }, { width: 1180, height: 820, top: 68 }, { width: 1097, height: 800, top: 68 }, { width: 1280, height: 800, top: 68 },
  { width: 1920, height: 800, top: 68 },
]);
// Why: FR-1247 puts the palette in one row in a window of at most 560 px height.
const ROW_LAYOUT_MAX_WINDOW_HEIGHT_PX = 560;
// Why: LAN mode adds Join to the row: one button of 36 px and one gap of 2 px. The shared Server runs with LAN mode off.
const JOIN_WIDTH_PX = 38;

// Summary: isBubbleShown shall return whether the tooltip of a button shows now.
// @purity non-pure
function isBubbleShown(locator) {
  return locator.evaluate((button) => getComputedStyle(button, "::after").content !== "none");
}

// Summary: luminance shall return the light of a CSS color from 0 to 255.
// @purity pure
function luminance(color) {
  const [r, g, b] = color.match(/[\d.]+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Summary: hasBoardFocus shall return whether the container of Excalidraw has the focus, so a key reaches the Board.
// @purity non-pure
function hasBoardFocus(person) {
  return person.page.evaluate(() => document.activeElement.classList.contains("excalidraw-container"));
}

// Spec: SC-136, UC-19.OK, FR-171, FR-581, FR-582, FR-1247
for (const { width, height, top } of SIZES) {
  test(`SC-136: The palette covers no Excalidraw control (${width}x${height})`, async ({ board }) => {
    const person = await board.open({ size: { width, height } });
    await expect.poll(async () => (await person.palette.boundingBox()).y).toBe(top);
    const palette = await person.palette.boundingBox();
    expect(palette.x).toBeGreaterThanOrEqual(0);
    expect(palette.x + palette.width).toBeLessThanOrEqual(width);
    expect(palette.y + palette.height).toBeLessThanOrEqual(height);
    if (height <= ROW_LAYOUT_MAX_WINDOW_HEIGHT_PX) {
      const middles = await person.palette.evaluate((node) => [...node.children].map((child) => {
        // @purity semi-pure-mutable
        const at = child.getBoundingClientRect();
        return Math.round(at.top + at.height / 2);
      }));
      expect(new Set(middles).size, "one row").toBe(1);
      expect(palette.x - JOIN_WIDTH_PX, "room for Join in LAN mode").toBeGreaterThanOrEqual(0);
    }
    const covered = await person.page.evaluate((area) => {
      // @purity semi-pure-mutable
      // Why: The bottom bar itself is a clear layer over the whole window that takes no click; its island is what a Person sees.
      const isShown = (node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      return [...document.querySelectorAll(".excalidraw button, .excalidraw label, .excalidraw .Island, .excalidraw .App-bottom-bar > *")]
        .filter((node) => !node.closest(".wbp") && isShown(node))
        .filter((node) => {
          const at = node.getBoundingClientRect();
          return at.width > 0 && at.height > 0 && at.left < area.x + area.width && at.right > area.x && at.top < area.y + area.height && at.bottom > area.y;
        })
        .map((node) => node.getAttribute("aria-label") || node.className);
    }, palette);
    expect(covered).toEqual([]);
  });
}

// Spec: SCN-361, UC-19.OK, FR-172
// Why: The palette shows no title any more (FR-202: the title shows only in the browser tab).
test("SCN-361: The order of the controls in the palette (local mode)", async ({ board }) => {
  const person = await board.open();
  const order = await person.palette.evaluate((palette) => (
    [...palette.children].map((node) => ["grip", "send", "auto", "sep", "mark", "conn", "join", "panel", "fold"].find((name) => node.classList.contains(`wbp-${name}`)))));
  expect(order).toEqual(["grip", "send", "auto", "sep", "mark", "conn", "sep", "panel", "fold"]);
  const tops = await person.palette.evaluate((palette) => [...palette.children].map((node) => node.getBoundingClientRect().top));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
});

// Spec: SC-161, UC-19.OK, FR-226, FR-227, FR-228
// Why: The rows "the Board Server stops" and "10 s without a Watcher" of SC-161 are the tests of SC-138 and SCN-305 in boards.spec.mjs.
test("SC-161: The Status mark (show_activity and a new Watcher)", async ({ board }, testInfo) => {
  const person = await board.open();
  // Why: The first Watcher of a Board with no reading or working session sets the Signal "waiting", the coffee cup (FR-227).
  await expect(person.mark).toHaveClass(/wbp-unwatched/);
  await person.mark.screenshot({ path: testInfo.outputPath("mark-unwatched.png") });
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  expect((await board.status()).signal).toBe("waiting");
  for (const [signal, { color, tip }] of Object.entries(SIGNAL_MARKS)) {
    await board.tool("show_activity", { activity: signal });
    await expect(person.mark, signal).toHaveClass(new RegExp(`wbp-${signal}`));
    await expect(person.mark, signal).toHaveCSS("color", color);
    for (const name of ["aria-label", "data-tip"]) await expect(person.mark, signal).toHaveAttribute(name, `${tip} Watching: ClaudeA.`);
    await person.mark.screenshot({ path: testInfo.outputPath(`mark-${signal}.png`) });
  }
  watch.close();
});

// Spec: SC-137, UC-19.OK, FR-173, FR-174
test("SC-137: The glyph of the Signal working", async ({ board }) => {
  const person = await board.open();
  const watch = board.watch();
  await expect(person.mark).toHaveClass(/wbp-waiting/);
  await board.tool("show_activity", { activity: "working" });
  await expect(person.mark).toHaveClass(/wbp-working/);
  const arc = person.mark.locator("svg");
  // Why: The arc and its arrowhead (R-330); the same two lines while the arc turns and while it stands still.
  const lines = arc.locator("path");
  const arrowhead = "M21 3.2 L19.8 7.5 L15.4 6.3";
  await person.page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toHaveAttribute("d", arrowhead);
  await expect(arc).toHaveCSS("animation-name", "wbp-spin");
  await expect(arc).toHaveCSS("animation-duration", "1.2s");
  await expect(arc).toHaveCSS("animation-iteration-count", "infinite");
  const angles = new Set();
  await expect.poll(async () => angles.add(await arc.evaluate((node) => getComputedStyle(node).transform)).size).toBeGreaterThan(2);
  await person.page.emulateMedia({ reducedMotion: "reduce" });
  await expect(arc).toHaveCSS("animation-name", "none");
  await expect(arc).toHaveCSS("transform", "none");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toHaveAttribute("d", arrowhead);
  watch.close();
});

// Spec: SCN-362, UC-19.OK, FR-173, FR-175, FR-583
test("SCN-362: Auto send turns Send off", async ({ board }) => {
  const person = await board.open();
  await expect(person.sendButton).toBeEnabled();
  await person.autoButton.click();
  await expect(person.autoButton).toHaveAttribute("aria-pressed", "true");
  await expect(person.autoButton).toHaveClass(/wbp-on/);
  await expect(person.sendButton).toBeDisabled();
  await expect(person.sendButton.locator("svg")).toHaveCSS("opacity", "0.35");
  await person.autoButton.click();
  await expect(person.sendButton).toBeEnabled();
});

// Summary: foldedPalette shall open a Page whose next Send has 2 lines, press Fold, and return the Person after the palette is one button.
// @purity non-pure
async function foldedPalette(board) {
  await board.seed([box("a", 100, 100, 80, 80), box("b", 100, 300, 80, 80)]);
  const person = await board.open();
  await expect(person.count).toHaveText("2");
  await person.foldButton.click();
  await expect(person.palette.locator(".wbp-btn")).toHaveCount(1);
  return person;
}

// Spec: SCN-279, UC-11.OK, FR-584
test("SCN-279: The folded palette shows the unsent count", async ({ board }) => {
  const person = await foldedPalette(board);
  await expect(person.palette.locator(".wbp-btn svg path")).toHaveAttribute("d", "M6 17 H18");
  await expect(person.count).toHaveText("2");
  await expect(person.count).toHaveCSS("background-color", "rgb(224, 49, 49)");
});

// Spec: SCN-363, UC-19.OK, FR-585
test("SCN-363: The folded palette opens again", async ({ board }) => {
  const person = await foldedPalette(board);
  await person.palette.locator(".wbp-btn").click();
  for (const button of [person.sendButton, person.autoButton, person.mark, person.chain, person.panelButton, person.foldButton]) await expect(button).toBeVisible();
});

// Spec: SCN-283, UC-11.OK, FR-974, IMPS-372
test("SCN-283: A key after a dialog (the palette)", async ({ board }) => {
  const person = await foldedPalette(board);
  await expect.poll(() => hasBoardFocus(person)).toBe(true);
  await person.page.keyboard.press("t");
  expect(await person.activeTool()).toBe("text");
});

// Spec: SCN-283, UC-11.OK, FR-974, IMPS-372
test("SCN-283: A key after a dialog (a notice)", async ({ board }) => {
  const person = await board.open();
  await person.send();
  await expect(person.notice).toBeVisible();
  await person.notice.getByRole("button").click();
  await expect(person.notice).toHaveCount(0);
  await expect.poll(() => hasBoardFocus(person)).toBe(true);
  await person.page.keyboard.press("t");
  expect(await person.activeTool()).toBe("text");
});

// Spec: SCN-280, UC-11.OK, FR-586
test("SCN-280: The grip does not move the palette", async ({ board }) => {
  const person = await board.open();
  const before = await person.palette.boundingBox();
  // Why: Firefox lays the window out in 1/60 px, so the right gap may be 1/6 px off 16 px; whole pixels count here.
  expect([before.y, 1000 - before.x - before.width].map(Math.round)).toEqual([68, 16]);
  const grip = await person.palette.locator(".wbp-grip").boundingBox();
  await person.page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await person.page.mouse.down();
  await person.page.mouse.move(grip.x - 200, grip.y, { steps: 5 });
  await person.page.mouse.up();
  expect(await person.palette.boundingBox()).toEqual(before);
});

// Summary: pageWithChosenItem shall open a Page with one rectangle and choose it, because Excalidraw makes the left properties
// panel only while an Item or a drawing tool is chosen.
// @purity non-pure
async function pageWithChosenItem(board) {
  await board.seed([box("a", 300, 300, 200, 100, { backgroundColor: "#ffec99" })]);
  const person = await board.open();
  const panel = person.page.locator(".App-menu__left");
  await person.clickAt({ x: 400, y: 350 });
  await expect(panel).toHaveCount(1);
  return { person, panel };
}

// Spec: SCN-281, UC-11.OK, FR-252, IMPS-349
test("SCN-281: The left properties panel at the start", async ({ board }) => {
  const { person, panel } = await pageWithChosenItem(board);
  await expect(panel).toBeVisible();
  await expect(person.panelButton).toHaveAttribute("aria-pressed", "true");
});

// Spec: SCN-282, UC-11.OK, FR-780
test("SCN-282: The panel button", async ({ board }) => {
  const { person, panel } = await pageWithChosenItem(board);
  await expect(panel).toBeVisible();
  await person.panelButton.click();
  await expect(panel).toBeHidden();
  await expect(person.panelButton).toHaveAttribute("aria-pressed", "false");
  await person.panelButton.click();
  await expect(panel).toBeVisible();
  await expect(person.panelButton).toHaveAttribute("aria-pressed", "true");
});

// Summary: pageWithHelpBubble shall open a Page with the fake clock and return it while the help bubble of Send shows.
// Why: The mouse stands away from the palette before the load, so no hover shows a tooltip.
// @purity non-pure
async function pageWithHelpBubble(board) {
  const person = await board.open({ hasFakeClock: true });
  await person.page.mouse.move(300, 500);
  await person.page.reload();
  await person.connected(45000);
  expect(await isBubbleShown(person.sendButton)).toBe(true);
  return person;
}

// Spec: SCN-387, UC-11.OK, FR-318
test("SCN-387: The help bubble at the load", async ({ board }) => {
  const person = await pageWithHelpBubble(board);
  await expect(person.sendButton).toHaveAttribute("data-tip", /^Write or draw on the board, then press Send/);
});

// Spec: SCN-284, UC-11.OK, FR-810
for (const [event, act] of [
  ["the Person clicks once", (person) => person.page.mouse.click(300, 500)],
  ["the Person presses a key", (person) => person.page.keyboard.press("Shift")],
  ["5 s pass with no click and no key", (person) => person.page.clock.fastForward(HELP_MS)],
]) {
  test(`SCN-284: What hides the help bubble of Send (${event})`, async ({ board }) => {
    const person = await pageWithHelpBubble(board);
    await act(person);
    await expect.poll(() => isBubbleShown(person.sendButton)).toBe(false);
  });
}

// Spec: SC-225, UC-11.OK, FR-318, FR-810
test("SC-225: The help bubble of Send", async ({ board }) => {
  const person = await pageWithHelpBubble(board);
  await person.page.mouse.click(300, 500);
  await expect.poll(() => isBubbleShown(person.sendButton)).toBe(false);
  // Why: A key and the time of the bubble pass after the click, and the bubble stays gone.
  await person.page.keyboard.press("Shift");
  await person.page.clock.fastForward(HELP_MS);
  await settlePageTasks(person.page);
  expect(await isBubbleShown(person.sendButton)).toBe(false);
  await person.page.reload();
  await person.connected(45000);
  expect(await isBubbleShown(person.sendButton)).toBe(true);
});

// Spec: SCN-364, UC-19.OK, FR-176
test("SCN-364: The dark theme", async ({ board }) => {
  const person = await board.open();
  const colors = () => person.palette.evaluate((node) => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color]);
  const [lightBack, lightText] = (await colors()).map(luminance);
  expect(lightBack).toBeGreaterThan(200);
  expect(lightText).toBeLessThan(100);
  await person.page.keyboard.press("Alt+Shift+D");
  await expect(person.page.locator(".excalidraw.theme--dark").first()).toBeVisible();
  const [darkBack, darkText] = (await colors()).map(luminance);
  expect(darkBack).toBeLessThan(80);
  expect(darkText).toBeGreaterThan(150);
});

// Summary: markLookOf shall return the frame, the background, the shadow, and the cursor of a mark of the palette.
// @purity non-pure
function markLookOf(locator) {
  return locator.evaluate((node) => {
    // @purity non-pure
    const style = getComputedStyle(node);
    return { border: `${style.borderStyle} ${style.borderWidth}`, background: style.backgroundColor, shadow: style.boxShadow, outline: style.outlineStyle, cursor: style.cursor };
  });
}

// Spec: SCN-603, UC-19.OK, UC-1.OK, FR-1147, FR-1170, FR-1148, IMPS-683
// Why: The test stops a Board Server of its own, so the shared Board Server of the worker keeps serving.
test("SCN-603: The stopped mark is a mark", async ({ scope, openOn }) => {
  const server = await boardServerFixtures.startServer(scope.t, { flags: ["--job-timeout-ms", "40000"] });
  const control = await server.createBoard("default", "Notes");
  const board = boardOf({ server, mcp: null, id: "default", control, scope, open: (options) => openOn(server, "default", options) });
  const person = await board.open();
  expect(await server.stop()).toBe(0);
  await expect(person.mark).toHaveClass(/wbp-stopped/);
  await expect(person.mark.locator("svg path").first()).toHaveAttribute("d", "M12 3 V11.5");
  await person.page.mouse.move(300, 500);
  const resting = await markLookOf(person.mark);
  await person.mark.hover();
  const hovered = await markLookOf(person.mark);
  expect(hovered, "no change on hover").toEqual(resting);
  expect(hovered).toEqual({ border: "none 0px", background: "rgba(0, 0, 0, 0)", shadow: "none", outline: "none", cursor: "default" });
  expect(await person.mark.evaluate((node) => node.tagName), "the mark is no button element").not.toBe("BUTTON");
  for (const button of [person.sendButton, person.autoButton, person.panelButton, person.foldButton]) {
    expect(await button.evaluate((node) => node.tagName), "Send, auto send, the panel button, and Fold are buttons (FR-1170)").toBe("BUTTON");
  }
  await person.mark.click();
  const note = person.mark.locator(".wbp-note");
  await expect(note).toBeVisible();
  await expect(note).toContainText(textOf(TEXTS, "TXT-109"));
  const copy = note.getByRole("button");
  await expect(copy).toHaveText(textOf(TEXTS, "TXT-48"));
  await copy.click();
  await expect(copy).toHaveText(textOf(TEXTS, "TXT-49"));
  // Why: Outside Chromium the test cannot read the clipboard (6.1 of the spec); the words of the button still show the copy.
  if (isClipboardTestable(person.page)) {
    expect(await person.page.evaluate(() => navigator.clipboard.readText())).toBe(textOf(TEXTS, "TXT-57", { title: "Notes" }));
  }
});

// Spec: SCN-604, UC-9.OK, FR-1149, IMPS-683
test("SCN-604: The chain without LAN mode", async ({ board }) => {
  const person = await board.open();
  await expect(person.page.locator(".wbp-join")).toHaveCount(0);
  await person.chain.click();
  const dialog = person.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-55"));
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-56"));
  expect(await dialog.textContent(), "the dialog says nothing of a stop of the boards").not.toMatch(/\bstop/i);
});

// Spec: SCN-645, UC-9.RJ2, FR-1221
// Why: The fake clock of the Page jumps to 2036 after the load; the dialog reads the clock of the Page when it opens (IMPS-730).
test("SCN-645: The connection after the end of LAN mode", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  await person.page.clock.setSystemTime(ENDED_DAY);
  await person.chain.click();
  const dialog = person.page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(textOf(TEXTS, "TXT-108"));
  await expect(dialog).not.toContainText(textOf(TEXTS, "TXT-55"));
  await expect(dialog).not.toContainText(textOf(TEXTS, "TXT-56"));
});

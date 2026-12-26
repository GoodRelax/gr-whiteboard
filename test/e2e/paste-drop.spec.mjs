// Summary: Playwright tests of paste and drop: what a Person brings from the clipboard or a file, what the Board refuses, and the words for it.

import fs from "node:fs";
import { CLEAR_X, box, expect, note, settlePageTasks, skipUnlessClipboardTestable, test } from "./page-actions.mjs";
import { markdownImage, overLimitScene, plainSvg, pngOf, pngUrl, sceneFile, sceneText, savedScene, svgFile, svgWithScene } from "./pictures.mjs";

const PNG = pngOf(100, 50, [47, 158, 68, 255]);
const FIGURE_LIMIT = /5,000,000/;
const SCENE_LIMIT = /64 MB/;
// Why: The Page looks at the message field once more TOAST_CHECK_MS (150 ms, page/app.js) after a notice.
const TOAST_CHECK_MS = 150;
const LIMIT_FIGURES = Object.freeze([["a text of 5,000,001 characters", () => tooLongSvg(), FIGURE_LIMIT], ["a scene above 64 MB when inflated", () => tooLargeSceneSvg(), SCENE_LIMIT]]);

const nineBoxes = () => Array.from({ length: 9 }, (_, i) => box(`old${i}`, (i % 3) * 120, Math.floor(i / 3) * 80, 60, 40));
// Why: A long comment lifts the text above the limit and leaves the scene as it is.
const tooLongSvg = () => svgWithScene(sceneText([box("new", 0, 0, 100, 50)])).replace("</svg>", `<!--${"x".repeat(5000001)}--></svg>`);
const tooLargeSceneSvg = () => svgWithScene(overLimitScene([box("new", 0, 0, 100, 50)]));

// Summary: boxWithArrow shall return the Elements of a drawing with the marks of another Board: two boxes and an arrow between them.
// @purity non-pure
function boxWithArrow() {
  const customData = { grwbKind: "claudeItem", grwbFigure: "fig-7" };
  return [
    box("left", 0, 0, 100, 60, { customData, boundElements: [{ id: "join", type: "arrow" }] }),
    box("right", 300, 0, 100, 60, { customData, boundElements: [{ id: "join", type: "arrow" }] }),
    box("join", 105, 30, 190, 0, {
      type: "arrow", customData, points: [[0, 0], [190, 0]], lastCommittedPoint: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false,
      startBinding: { elementId: "left", focus: 0, gap: 5 }, endBinding: { elementId: "right", focus: 0, gap: 5 },
    }),
  ];
}

// Summary: areaOf shall return the box around some Elements.
// @purity pure
function areaOf(elements) {
  const x = Math.min(...elements.map((element) => element.x));
  const y = Math.min(...elements.map((element) => element.y));
  return { x, y, width: Math.max(...elements.map((element) => element.x + element.width)) - x, height: Math.max(...elements.map((element) => element.y + element.height)) - y };
}

// @purity pure
function centerOf({ x, y, width, height }) {
  return { x: x + width / 2, y: y + height / 2 };
}

// Summary: expectCenter shall check that the box around all Items stands with its center at a Board Point.
// @purity non-pure
async function expectCenter(person, point) {
  const center = centerOf(areaOf(await person.elements()));
  expect(Math.abs(center.x - point.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(center.y - point.y)).toBeLessThanOrEqual(2);
}

// Summary: expectCount shall wait until the Page and the Server both hold this number of Items.
// @purity non-pure
async function expectCount(board, person, count) {
  await expect.poll(async () => (await person.elements()).length, { message: "the Items of the Page" }).toBe(count);
  await expect.poll(async () => (await board.items()).length, { message: "the Items of the Server" }).toBe(count);
}

// @purity non-pure
async function closeNotice(person) {
  await person.notice.getByRole("button").click();
  await expect(person.notice).toHaveCount(0);
  // Why: The Page gives the focus back to the Board in a timer after the close, as the test of the palette waits for too.
  await expect.poll(() => person.page.evaluate(() => document.activeElement.classList.contains("excalidraw-container"))).toBe(true);
}

// Summary: filesOf shall return the image files that the Server holds.
// @purity non-pure
async function filesOf(board) {
  const { scene } = await board.call("/excalidraw");
  // Why: Without this check, a reply in another form would look like a Board with no files.
  expect(scene.type).toBe("excalidraw");
  return Object.values(scene.files);
}

// Spec: SC-209, UC-20.OK, FR-303, FR-801
test("SC-209: A figure pasted from GRSMD", async ({ board }) => {
  const person = await board.open();
  await person.foldButton.hover();
  await person.paste(markdownImage(svgWithScene(sceneText(boxWithArrow()))));
  await expectCount(board, person, 3);
  const elements = await person.elements();
  expect(elements.some((element) => ["left", "right", "join"].includes(element.id))).toBe(false);
  const arrow = elements.find((element) => element.type === "arrow");
  const [left, right] = elements.filter((element) => element.type === "rectangle").sort((a, b) => a.x - b.x);
  expect([arrow.startBinding.elementId, arrow.endBinding.elementId]).toEqual([left.id, right.id]);
  expect(left.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
  for (const element of elements) for (const mark of ["grwbKind", "grwbFigure"]) expect(element.customData?.[mark]).toBeUndefined();
  await expectCenter(person, { x: 500, y: 350 });
  await expect(person.notice).toHaveCount(0);
});

// Spec: SC-210, UC-20.OK, FR-795, FR-796, IMPS-367
for (const [name, makeSvg, words] of LIMIT_FIGURES) {
  test(`SC-210: A paste that the Page refuses (${name})`, async ({ board }) => {
    await board.seed(nineBoxes());
    const person = await board.open();
    await person.paste(markdownImage(makeSvg()));
    await expect(person.notice).toContainText(words);
    await closeNotice(person);
    await expectCount(board, person, 9);
  });
}

// Spec: SCN-399, UC-20.OK, FR-987, FR-988, IMPS-361
for (const [name, makeSvg, words] of LIMIT_FIGURES) {
  test(`SCN-399: A dropped scene above a limit (${name})`, async ({ board }) => {
    await board.seed(nineBoxes());
    const person = await board.open();
    const svg = makeSvg();
    // Why: The paste of the same figure gives the words that the drop must repeat (SC-210).
    await person.paste(markdownImage(svg));
    await expect(person.notice).toContainText(words);
    const pasteWords = await person.notice.innerText();
    await closeNotice(person);
    await person.drop(svgFile(svg));
    await expect(person.notice).toContainText(words);
    expect(await person.notice.innerText()).toBe(pasteWords);
    await closeNotice(person);
    await expectCount(board, person, 9);
  });
}

// Spec: SCN-291, UC-20.OK, FR-973
test("SCN-291: A pasted figure without a scene", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  await person.paste(markdownImage(plainSvg()));
  await expect(person.notice).toContainText("holds no Excalidraw drawing");
  await expectCount(board, person, 9);
});

// Spec: SCN-436, UC-11.OK, FR-1008, FR-1009, IMPS-560
test("SCN-436: A plain text above the limit", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  const withoutLastBracket = `${sceneText([box("new", 0, 0, 10, 10)]).slice(0, -1)}`;
  const other = JSON.stringify({ type: "other", elements: [] }).slice(0, -1);
  const longText = "x".repeat(50001);
  for (const text of [longText, withoutLastBracket.padEnd(60000, " "), `${other.padEnd(59999, " ")}}`]) {
    await person.paste(text);
    await expect(person.notice).toContainText("50,000");
    await closeNotice(person);
    await expectCount(board, person, 9);
  }
  // Why: The nine boxes stand in the middle of the window, so this point below them is in view.
  await person.startText({ x: 100, y: 300 }, "open");
  await person.paste(longText);
  await expect(person.notice).toContainText("50,000");
  await expect(person.editor).toHaveValue("open");
  expect((await person.elements()).filter((element) => element.type !== "text").length).toBe(9);
});

// Spec: FR-974, FR-1008
// Why: The Page looks at the message field once more a moment after a notice and shows a lost one again; a closed one is not lost.
test("given a notice that the Person closed at once, when the Page looks at its notices again, then only the next notice shows", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open({ hasFakeClock: true });
  await person.paste("x".repeat(50001));
  await expect(person.notice).toContainText("50,000");
  await person.notice.getByRole("button").click();
  await expect(person.notice).toHaveCount(0);
  // Why: The fake clock runs the second look of the Page at once.
  await person.page.clock.fastForward(TOAST_CHECK_MS * 2);
  await settlePageTasks(person.page);
  expect(await person.notice.count()).toBe(0);
  await person.paste(markdownImage(plainSvg()));
  await expect(person.notice).toContainText("holds no Excalidraw drawing");
  await expect(person.notice).not.toContainText("50,000");
});

// Spec: SCN-437, UC-11.OK, FR-972, FR-1008
test("SCN-437: A plain text at the limit", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  await person.paste("word ".repeat(10000));
  await expectCount(board, person, 10);
  await expect(person.notice).toHaveCount(0);
});

// Spec: SCN-438, UC-20.OK, FR-1010
for (const type of ["excalidraw/clipboard", "excalidraw"]) {
  test(`SCN-438: An Excalidraw JSON above the limit of a plain text (${type})`, async ({ board }) => {
    await board.seed(nineBoxes());
    const person = await board.open();
    const text = sceneText(Array.from({ length: 300 }, (_, i) => box(`n${i}`, (i % 20) * 30, Math.floor(i / 20) * 30, 20, 20)), { type });
    expect(text.length).toBeLessThan(200000);
    await person.paste(`${text.slice(0, -1).padEnd(199999, " ")}}`);
    await expectCount(board, person, 309);
    await expect(person.notice).toHaveCount(0);
  });
}

// Spec: SCN-439, UC-20.OK, FR-985, FR-1011, FR-1012, FR-1013, IMPS-561
test("SCN-439: What a pasted Excalidraw JSON loses", async ({ board }) => {
  const person = await board.open();
  const dataURL = `data:image/svg+xml;base64,${Buffer.from(plainSvg()).toString("base64")}`;
  await person.paste(sceneText([
    box("linked", 0, 0, 100, 50, { link: "https://example.com/" }),
    box("marked", 200, 0, 100, 50, { customData: { grwbKind: "answer" } }),
    box("e", 0, 100, 100, 50, { type: "embeddable" }),
    box("f", 200, 100, 100, 50, { type: "iframe" }),
    box("s", 0, 200, 100, 50, { type: "spaceship" }),
    box("i", 200, 200, 100, 50, { type: "image", fileId: "svg-file-0001", status: "saved", scale: [1, 1] }),
  ], { type: "excalidraw/clipboard", files: { "svg-file-0001": { id: "svg-file-0001", mimeType: "image/svg+xml", dataURL, created: 1 } } }));
  await expectCount(board, person, 2);
  for (const { type, link, customData } of await person.elements()) expect([type, link, customData?.grwbKind]).toEqual(["rectangle", null, undefined]);
  for (const part of ["1 link", "1 embeddable", "1 iframe", "1 unknown type", "1 image"]) await expect(person.notice).toContainText(part);
  expect(await filesOf(board)).toEqual([]);
});

// Spec: SCN-523, UC-11.OK, FR-1080, FR-1081, FR-1082
for (const [name, bring] of [
  ["a dropped file", (person, text) => person.drop(sceneFile(text))],
  ["a pasted figure", (person, text) => person.paste(markdownImage(svgWithScene(text)))],
]) {
  test(`SCN-523: What a dropped file or a pasted figure loses (${name})`, async ({ board }) => {
    const person = await board.open();
    await bring(person, sceneText([
      box("linked", 0, 0, 100, 50, { link: "https://example.com/" }),
      box("area", 200, 0, 100, 50, { type: "frame", name: "Area", strokeColor: "#bbbbbb" }),
      box("e", 0, 100, 100, 50, { type: "embeddable" }),
      box("f", 200, 100, 100, 50, { type: "iframe" }),
      box("s", 0, 200, 100, 50, { type: "spaceship" }),
    ]));
    await expectCount(board, person, 2);
    const elements = await person.elements();
    expect(elements.map((element) => [element.type, element.link]).sort()).toEqual([["frame", null], ["rectangle", null]]);
    for (const part of ["1 link", "1 embeddable", "1 iframe", "1 unknown type"]) await expect(person.notice).toContainText(part);
  });
}

// Spec: SCN-440, UC-20.OK, FR-1014
test("SCN-440: An Excalidraw JSON above the body limit", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  const filler = "x".repeat(90000);
  await person.paste(sceneText(Array.from({ length: 105 }, (_, i) => box(`n${i}`, i * 10, 0, 20, 20, { customData: { filler } })), { type: "excalidraw/clipboard" }));
  await expect(person.notice).toContainText("8 MB");
  await expectCount(board, person, 9);
});

// Spec: SC-211, UC-11.OK, FR-304, FR-972
test("SC-211: A paste on a fresh Page", async ({ board }) => {
  const person = await board.open();
  await person.paste(sceneText([box("a", 0, 0, 100, 50), box("b", 200, 0, 100, 50)], { type: "excalidraw/clipboard" }));
  await expectCount(board, person, 2);
});

// Spec: SCN-290, UC-20.OK, FR-797, FR-798
test("SCN-290: A paste while a text editor is open", async ({ board }) => {
  const person = await board.open();
  await person.startText({ x: CLEAR_X, y: 100 }, "open");
  await person.paste(markdownImage(svgWithScene(sceneText([box("new", 0, 0, 100, 50)]))));
  await expect(person.notice).toContainText("finish the text first");
  await expect(person.editor).toHaveValue("open");
  await person.closeEditor();
  expect((await person.elements()).map((element) => element.type)).toEqual(["text"]);
});

// Summary: expectNineStay shall check that the Board Server still holds the nine boxes of nineBoxes.
// @purity non-pure
async function expectNineStay(board) {
  const ids = (await board.items()).map((item) => item.id);
  for (let i = 0; i < 9; i += 1) expect(ids).toContain(`old${i}`);
}

// Spec: SCN-289, UC-20.OK, FR-971
test("SCN-289: A drop of a picture without a scene", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  await person.drop({ name: "photo.png", type: "image/png", data: PNG });
  await expectCount(board, person, 10);
  await expectNineStay(board);
  expect((await person.elements()).filter((element) => element.type === "image").length).toBe(1);
});

// Spec: SC-190, UC-20.OK, FR-295, FR-791, FR-792
test("SC-190: A drop adds to the Board", async ({ board }) => {
  await board.seed(nineBoxes());
  const person = await board.open();
  const [left, right] = boxWithArrow();
  await person.drop(svgFile(svgWithScene(sceneText([left, right]))));
  await expectCount(board, person, 11);
  await expectNineStay(board);
  await person.page.getByTestId("main-menu-trigger").click();
  const menu = person.page.getByTestId("dropdown-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId("load-button")).toHaveCount(0);
  await expect(menu.getByText("Open", { exact: true })).toHaveCount(0);
});

// Spec: SCN-398, UC-20.OK, FR-984, FR-985, FR-986, IMPS-361
test("SCN-398: The Elements of a dropped scene", async ({ board }) => {
  const person = await board.open();
  const files = {
    "png-file-0001": { id: "png-file-0001", mimeType: "image/png", dataURL: pngUrl(PNG), created: 1 },
    "svg-file-0001": { id: "svg-file-0001", mimeType: "image/svg+xml", dataURL: `data:image/svg+xml;base64,${Buffer.from(plainSvg()).toString("base64")}`, created: 1 },
  };
  const image = (id, x, fileId) => box(id, x, 0, 100, 50, { type: "image", fileId, status: "saved", scale: [1, 1] });
  const elements = [box("claude", 0, 0, 100, 50, { customData: { grwbKind: "claudeItem" } }), image("good", 200, "png-file-0001"), image("bad", 2000, "svg-file-0001")];
  await person.drop(sceneFile(sceneText(elements, { files })), { x: 500, y: 400 });
  await expectCount(board, person, 2);
  await expectCenter(person, { x: 500, y: 400 });
  expect((await person.elements()).some((element) => element.customData?.grwbKind)).toBe(false);
  await expect.poll(async () => (await filesOf(board)).map((file) => file.mimeType)).toEqual(["image/png"]);
});

// Spec: SCN-395, UC-20.OK, FR-080, FR-448
test("SCN-395: The ways to put an image on the Board", async ({ board }) => {
  // Why: Without this function of the browser, the image tool uses the file dialog that Playwright can answer.
  const person = await board.open({ prepare: (page) => page.addInitScript(() => { delete window.showOpenFilePicker; }) });
  const images = async () => (await board.items()).filter((item) => item.type === "image").length;
  await expect(person.page.getByTestId("toolbar-image")).toBeAttached();
  // Why: The key 9 chooses the image tool only while the container of Excalidraw has the focus; a fresh Page gives it the
  // focus (FR-304, IMPS-371), and the test waits for that state instead of pressing into a Page that cannot take the key.
  await expect.poll(() => person.hasBoardFocus(), { message: "the focus on the container of Excalidraw before the key 9" }).toBe(true);
  const chooser = person.page.waitForEvent("filechooser", { timeout: 10000 });
  await person.page.keyboard.press("9");
  // Why: The image tool opens the file dialog when it becomes the active tool, so the check of the tool names the step that
  // broke. It ends before the wait for the dialog, and Promise.all keeps a late failure of the other promise handled.
  const [fileChooser] = await Promise.all([chooser, expect.poll(() => person.activeTool(), { message: "the image tool after the key 9", timeout: 5000 }).toBe("image")]);
  await fileChooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
  await expect.poll(async () => {
    // @purity non-pure
    // Why: Excalidraw can ask for a click at the place of the picture.
    if (await person.call((app) => app.state.pendingImageElementId ?? null)) await person.clickAt({ x: CLEAR_X, y: 200 });
    return images();
  }).toBe(1);
  skipUnlessClipboardTestable(person.page);
  await person.page.evaluate(async (base64) => {
    // @purity non-pure
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, pngOf(100, 50, [224, 49, 49, 255]).toString("base64"));
  await person.page.mouse.move(300, 400);
  await person.page.keyboard.press("Control+V");
  await expect.poll(images).toBe(2);
  await person.drop({ name: "other.png", type: "image/png", data: pngOf(100, 50, [25, 113, 194, 255]) });
  await expect.poll(images).toBe(3);
  expect((await filesOf(board)).length).toBe(3);
});

// Spec: SCN-400, UC-20.OK, FR-927
test("SCN-400: A moved image in a Send", async ({ board }) => {
  const person = await board.open();
  await person.drop({ name: "photo.png", type: "image/png", data: PNG });
  await expectCount(board, person, 1);
  await person.send();
  await board.waitForSend(1);
  const [before] = await person.elements();
  const from = centerOf(before);
  await person.drag(from, { x: from.x + 100, y: from.y });
  await person.send();
  const sent = await board.waitForSend(2);
  expect(sent.messages).toEqual([]);
  expect(sent.boardChanges.map((change) => [change.changeKind, change.id, change.changedAspects])).toEqual([["changed", before.id, ["moved"]]]);
});

// Summary: savedPicture shall save the Board with its scene through the export dialog of Excalidraw and return the file.
// Why: The Page of the test has no showOpenFilePicker, so Excalidraw saves with a download that Playwright can read.
// @purity non-pure
async function savedPicture(person, kind) {
  const { page } = person;
  await page.keyboard.press("Control+Shift+E");
  const dialog = page.locator(".ImageExportModal");
  await expect(dialog).toBeVisible();
  const embed = dialog.locator("#exportEmbedSwitch");
  if (!await embed.isChecked()) await embed.evaluate((input) => input.click());
  await expect(embed).toBeChecked();
  const download = page.waitForEvent("download", { timeout: 15000 });
  await dialog.getByRole("button", { name: `Export to ${kind}` }).click();
  const file = await download;
  const data = fs.readFileSync(await file.path());
  await file.delete();
  // Why: The dialog has no close button in Excalidraw 0.18.1; its content box closes it on Escape.
  await page.locator(".Modal__content").press("Escape");
  await expect(dialog).toHaveCount(0);
  return { name: file.suggestedFilename(), type: kind === "PNG" ? "image/png" : "image/svg+xml", data };
}

// Spec: SC-190, UC-20.OK, FR-295, FR-791, FR-789, IMPS-359
// Why: The source in the file is the part of SCN-314 that needs no LAN address.
for (const kind of ["PNG", "SVG"]) {
  test(`SC-190: A drop adds to the Board (a ${kind} file with a scene that the Page itself saved)`, async ({ board }) => {
    await board.seed([box("r1", 100, 100, 200, 100, { backgroundColor: "#ffec99" }), note("n1", "a note", 120, 300)]);
    const person = await board.open({ prepare: (page) => page.addInitScript(() => { delete window.showOpenFilePicker; }) });
    await person.page.mouse.move(300, 500);
    const file = await savedPicture(person, kind);
    expect(savedScene(file).elements.length).toBe(2);
    await person.drop(file);
    await expectCount(board, person, 4);
    const elements = await person.elements();
    expect(elements.map((element) => element.id)).toEqual(expect.arrayContaining(["r1", "n1"]));
    expect(elements.filter((element) => element.type === "text").map((element) => element.text)).toEqual(["a note", "a note"]);
    expect(elements.filter((element) => element.type === "rectangle").map(({ width, height }) => [width, height])).toEqual([[200, 100], [200, 100]]);
    const source = await person.page.evaluate(() => window.EXCALIDRAW_EXPORT_SOURCE);
    expect(source).toBe("https://github.com/GoodRelax/gr-whiteboard");
    expect(savedScene(file).source).toBe(source);
    expect(file.data.includes(`127.0.0.1:${board.server.port}`)).toBe(false);
  });
}

// Spec: FR-303, FR-972, FR-801
test("Ctrl+C on one Page and Ctrl+V on another Board bring the Items over", async ({ board, openOn, host: { server } }) => {
  await board.seed([box("r1", 100, 100, 200, 100, { backgroundColor: "#ffec99" }), note("n1", "a note", 120, 300)]);
  const otherId = `${board.id}-c`;
  const other = await server.createBoard(otherId, "Other");
  const first = await board.open();
  skipUnlessClipboardTestable(first.page);
  await first.page.keyboard.press("Control+A");
  await first.page.keyboard.press("Control+C");
  await expect.poll(() => first.page.evaluate(async () => (await navigator.clipboard.readText()).includes("excalidraw/clipboard"))).toBe(true);
  const second = await openOn(server, otherId);
  await second.page.keyboard.press("Control+V");
  await expect.poll(async () => (await second.elements()).map((element) => element.type).sort()).toEqual(["rectangle", "text"]);
  await expect.poll(async () => (await other("/board")).json.items.length).toBe(2);
  expect(await second.texts()).toEqual(["a note"]);
  expect((await first.elements()).length).toBe(2);
  expect((await other("", { isDeletionPermitted: true }, "DELETE")).status).toBe(200);
});

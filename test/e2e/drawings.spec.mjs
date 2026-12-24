// Summary: Playwright tests of the drawings of the Agent on the real Page: Mermaid, tables that grow, and changed shapes.

import { CLEAR_X, expect, integrationHelpers, test } from "./helpers.mjs";
import { countColor, readPng } from "./pictures.mjs";

const PIE = "pie\n  \"Apples\" : 50\n  \"Pears\" : 30\n  \"Plums\" : 20";
const ROWS = Object.freeze([["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]]);
const LINES_RIGHT = Object.freeze(["t1-v1", "t1-v2", "t1-v3"]);
const LINES_LEVEL = Object.freeze(["t1-h0", "t1-h1", "t1-h2", "t1-h3"]);
const FIRST_COL_PX = 100;

// Summary: drawTable shall draw a table with 3 rows and 3 columns ("t1" unless told) and return the Items of the Page by their ids.
// @purity non-pure
async function drawTable(board, person, { idPrefix = "t1", at = { x: CLEAR_X, y: 100 } } = {}) {
  await board.tool("draw_table", { rows: ROWS, idPrefix, columnWidthsPx: [FIRST_COL_PX, 100, 100], at });
  await expect.poll(async () => (await person.elements()).some((element) => element.id === `${idPrefix}-v3`)).toBe(true);
  return byId(person);
}

// @purity non-pure
async function byId(person) {
  return Object.fromEntries((await person.elements()).map((element) => [element.id, element]));
}

// Summary: rightTexts shall return the ids of the cell texts right of column 1.
// @purity pure
function rightTexts(items) {
  return Object.keys(items).filter((id) => /^t1-r\dc[23]$/.test(id));
}

// Summary: centerOfItem shall return the Board Point in the middle of an Item.
// @purity pure
function centerOfItem({ x, y, width, height }) {
  return { x: x + width / 2, y: y + height / 2 };
}

// Summary: replaceText shall open a cell, put another text into it, and leave the editor open.
// @purity non-pure
async function replaceText(person, cell, text) {
  await person.openEditorAt(centerOfItem(cell));
  await person.page.keyboard.press("Control+A");
  await person.page.keyboard.type(text);
}

// Spec: SC-142, UC-14.OK, FR-610, FR-612, IMPS-223, IMPS-224
test("SC-142: A longer cell text moves the lines", async ({ board }) => {
  const person = await board.open();
  const before = await drawTable(board, person);
  await board.tool("edit_items", { changes: [{ id: "t1-r2c1", text: "m".repeat(14) }] });
  await expect.poll(async () => (await person.element("t1-v1")).x).toBeGreaterThan(before["t1-v1"].x);
  const after = await byId(person);
  const grown = after["t1-v1"].x - before["t1-v1"].x;
  expect(after["t1-r2c1"].width).toBeGreaterThan(FIRST_COL_PX);
  expect(after["t1-r2c1"].x + after["t1-r2c1"].width).toBeLessThanOrEqual(after["t1-v1"].x);
  for (const id of [...LINES_RIGHT, ...rightTexts(before)]) expect(after[id].x - before[id].x, id).toBeCloseTo(grown, 3);
  for (const id of [...LINES_LEVEL, "t1-head"]) expect(after[id].width - before[id].width, id).toBeCloseTo(grown, 3);
  expect(rightTexts(before).length).toBe(6);
  await board.tool("undo_operation");
  await expect.poll(async () => (await person.element("t1-v1")).x).toBe(before["t1-v1"].x);
  const undone = await byId(person);
  for (const id of Object.keys(before)) expect([undone[id].x, undone[id].width, undone[id].text], id).toEqual([before[id].x, before[id].width, before[id].text]);
});

// Spec: SC-144, UC-11.OK, FR-188, FR-616
test("SC-144: A Person's longer cell text moves the lines", async ({ board }) => {
  const first = await board.open();
  const second = await board.open();
  const before = await drawTable(board, first);
  await replaceText(first, before["t1-r2c1"], "m".repeat(14));
  await first.closeEditor();
  for (const person of [first, second]) {
    for (const id of LINES_RIGHT) await expect.poll(async () => (await person.element(id)).x, { message: id }).toBeGreaterThan(before[id].x);
  }
  await first.send();
  const sent = await board.waitForSend(1);
  // Why: The Agent drew the cell, so its new text is a changed Item and no new Message.
  expect(sent.messages).toEqual([]);
  expect(sent.boardChanges.map((change) => [change.id, change.changeKind, change.text, change.oldText])).toEqual([["t1-r2c1", "edited", "m".repeat(14), "d"]]);
});

// Spec: SCN-278, UC-14.OK, FR-617
test("SCN-278: A table grows after the end of the typing", async ({ board }) => {
  const first = await board.open();
  const second = await board.open();
  const before = await drawTable(board, first);
  const other = await drawTable(board, first, { idPrefix: "t2", at: { x: CLEAR_X, y: 400 } });
  await expect.poll(async () => Boolean(await second.element("t1-r1c2"))).toBe(true);
  await replaceText(second, before["t1-r1c2"], "still typing");
  await integrationHelpers.until(async () => (await board.item("t1-r1c2")).text !== "b", "the open text on the Server");
  await replaceText(first, before["t1-r2c1"], "m".repeat(14));
  await first.closeEditor();
  await integrationHelpers.until(async () => (await board.item("t1-r2c1")).text.startsWith("mmm"), "the long text on the Server");
  // Why: The Board Server grows a table at a tick when nobody types in it. The table "t2" changes after "t1", so when "t2" has
  // grown, a tick has run after the long text of "t1", and a growth of "t1" would show in the same change.
  await replaceText(first, other["t2-r2c1"], "m".repeat(14));
  await first.closeEditor();
  await expect.poll(async () => (await first.element("t2-v1")).x, { message: "the growth of t2" }).toBeGreaterThan(other["t2-v1"].x);
  const items = await byId(first);
  expect(LINES_RIGHT.map((id) => items[id].x)).toEqual(LINES_RIGHT.map((id) => before[id].x));
  await second.closeEditor();
  for (const id of LINES_RIGHT) await expect.poll(async () => (await first.element(id)).x, { message: id }).toBeGreaterThan(before[id].x);
});

// Spec: SCN-317, UC-14.OK, FR-492, FR-493, IMPS-130, IMPS-131
test("SCN-317: A shape with a new size keeps the label and the arrow", async ({ board }) => {
  const person = await board.open();
  await board.draw([
    { id: "web", type: "rectangle", x: 0, y: 0, width: 160, height: 80 },
    { id: "db", type: "rectangle", x: 300, y: 0, width: 160, height: 80, label: { text: "DB" } },
    { id: "w2d", type: "arrow", x: 160, y: 40, width: 140, height: 0, start: { id: "web" }, end: { id: "db" } },
  ], { x: 100, y: 100 });
  await expect.poll(async () => (await person.elements()).length).toBe(4);
  const before = await byId(person);
  await board.tool("edit_items", { changes: [{ id: "db", width: 320, height: 160 }] });
  await expect.poll(async () => (await person.element("db")).width).toBe(320);
  const after = await byId(person);
  const label = Object.values(after).find((element) => element.type === "text");
  expect(label.containerId).toBe("db");
  const [labelCenter, shapeCenter] = [centerOfItem(label), centerOfItem(after.db)];
  expect(Math.abs(labelCenter.x - shapeCenter.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(labelCenter.y - shapeCenter.y)).toBeLessThanOrEqual(2);
  const endOf = (arrow) => ({ x: arrow.x + arrow.points.at(-1)[0], y: arrow.y + arrow.points.at(-1)[1] });
  const [oldEnd, newEnd] = [endOf(before.w2d), endOf(after.w2d)];
  // Why: The end keeps its place on the edge: the same gap at the left, and the same part of the height.
  expect(after.db.x - newEnd.x).toBeGreaterThanOrEqual(0);
  expect(after.db.x - newEnd.x).toBeLessThanOrEqual(20);
  expect((newEnd.y - after.db.y) / after.db.height).toBeCloseTo((oldEnd.y - before.db.y) / before.db.height, 1);
  expect(newEnd.y).toBeGreaterThan(oldEnd.y + 10);
});

// Spec: SCN-341, UC-13.OK, FR-936, IMPS-165
test("SCN-341: A pie keeps the colors", async ({ board }) => {
  // Why: The Page hands the picture of Mermaid to the browser as a data URL, so the test can read the colors that Mermaid gave.
  const person = await board.open({
    prepare: (page) => page.addInitScript(() => {
      // @purity non-pure
      window.seenSvgUrls = [];
      const { set, get } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        configurable: true, get,
        set(value) {
          if (String(value).startsWith("data:image/svg+xml")) window.seenSvgUrls.push(String(value));
          set.call(this, value);
        },
      });
    }),
  });
  await board.tool("draw_mermaid", { source: PIE });
  await expect.poll(async () => (await person.elements()).map((element) => element.type)).toEqual(["image"]);
  // Why: The colored squares of the legend have no transparency, so they show the colors of the parts as they are.
  const wanted = await person.page.evaluate(() => {
    // @purity semi-pure-mutable
    const [head, body] = window.seenSvgUrls.at(-1).split(/,(.*)/s);
    const text = head.endsWith(";base64") ? new TextDecoder().decode(Uint8Array.from(atob(body), (char) => char.charCodeAt(0))) : decodeURIComponent(body);
    const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
    document.body.append(root);
    const colors = [...root.querySelectorAll(".legend rect")].map((node) => getComputedStyle(node).fill.match(/\d+/g).slice(0, 3).map(Number));
    root.remove();
    return colors;
  });
  expect(new Set(wanted.map(String)).size).toBe(3);
  const [file] = await person.files();
  expect(file.mimeType).toBe("image/png");
  const png = readPng(Buffer.from(file.dataURL.split(",")[1], "base64"));
  for (const color of wanted) expect(countColor(png, color, { distance: 4 }), String(color)).toBeGreaterThan(20);
});

// Spec: SCN-336, UC-13.OK, FR-483, IMPS-119
test("SCN-336: A browser which cannot make the PNG of a Mermaid picture", async ({ board }) => {
  const person = await board.open({
    prepare: (page) => page.addInitScript(() => { HTMLCanvasElement.prototype.toDataURL = () => "data:,"; }),
  });
  const { status, json } = await board.control("/mermaid", { source: PIE });
  expect([status, json.errorCode]).toEqual([422, "MermaidUnsupported"]);
  expect([await person.elements(), await board.items()]).toEqual([[], []]);
});

// Spec: SCN-404, UC-13.OK, FR-264, FR-1142, IMPS-697
// Why: With drawStyle "clean" and no font, every text has the font `code`, Comic Shanns, fontFamily 8 (FR-1142, IMPS-697).
test("SCN-404: A clean Mermaid drawing", async ({ board }) => {
  const person = await board.open();
  await board.tool("draw_mermaid", { source: "graph LR\n  A[Start] --> B[End]", drawStyle: "clean" });
  await expect.poll(async () => (await person.elements()).length).toBe(5);
  for (const { type, strokeColor, roughness, fontFamily } of await person.elements()) {
    expect([strokeColor, roughness], type).toEqual(["#000000", 0]);
    if (type === "text") expect(fontFamily).toBe(8);
  }
});

// Spec: SCN-407, UC-13.OK, FR-921
test("SCN-407: The line height of tables and Mermaid drawings", async ({ board }) => {
  await board.call("/open", { lineHeight: 2 });
  const person = await board.open();
  const lineHeights = async () => (await person.elements()).filter((element) => element.type === "text").map((element) => element.lineHeight);
  await board.tool("draw_table", { rows: [["a", "b"], ["c", "d"]], idPrefix: "t1" });
  await expect.poll(lineHeights).toEqual([1.25, 1.25, 1.25, 1.25]);
  await board.tool("draw_mermaid", { source: "graph LR; A-->B" });
  await expect.poll(lineHeights).toEqual([1.25, 1.25, 1.25, 1.25, 1.25, 1.25]);
});

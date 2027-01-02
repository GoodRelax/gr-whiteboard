// Summary: Playwright tests of the drawings of the Agent on the real Page: Mermaid, tables that grow, and changed shapes.

import { CLEAR_X, expect, boardServerFixtures, note, test } from "./page-actions.mjs";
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
  await boardServerFixtures.until(async () => (await board.item("t1-r1c2")).text !== "b", "the open text on the Server");
  await replaceText(first, before["t1-r2c1"], "m".repeat(14));
  await first.closeEditor();
  await boardServerFixtures.until(async () => (await board.item("t1-r2c1")).text.startsWith("mmm"), "the long text on the Server");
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
    const colors = [...root.querySelectorAll("rect")].flatMap((rectangle) => {
      const colorChannels = getComputedStyle(rectangle).fill.match(/\d+/g)?.slice(0, 3).map(Number);
      return colorChannels?.length === 3 && new Set(colorChannels).size > 1 ? [colorChannels] : [];
    });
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

// Spec: SCN-714, FR-1260, IMPS-792
test("SCN-714: A decision and return keep their arrow and label bindings", async ({ board }) => {
  const person = await board.open();
  const source = "flowchart TD\n  A[Submit] -->|review| B{Approved?}\n  B -->|yes| C[File]\n  B -->|no| D[Revise]\n  D -->|return| A";
  await board.tool("draw_mermaid", { source });
  await expect.poll(async () => (await person.elements()).filter(({ type }) => type === "arrow").length).toBe(4);
  const elements = await person.elements();
  const nodeIds = new Set(elements.filter(({ type }) => type === "rectangle" || type === "diamond").map(({ id }) => id));
  const arrows = elements.filter(({ type }) => type === "arrow");
  for (const { id, points } of arrows) {
    const isRightAngled = points.slice(1).every(([x, y], index) => Math.min(Math.abs(x - points[index][0]), Math.abs(y - points[index][1])) < 0.5);
    expect(isRightAngled, id).toBe(true);
  }
  for (const { id, startBinding, endBinding } of arrows) {
    expect(nodeIds.has(startBinding?.elementId), id).toBe(true);
    expect(nodeIds.has(endBinding?.elementId), id).toBe(true);
  }
  const arrowIds = new Set(arrows.map(({ id }) => id));
  const labels = elements.filter(({ type, containerId }) => type === "text" && arrowIds.has(containerId));
  expect(labels).toHaveLength(4);
  const textByContainerId = new Map(elements.filter(({ type }) => type === "text").map(({ containerId, originalText }) => [containerId, originalText]));
  const triples = arrows.map(({ id, startBinding, endBinding }) => [
    textByContainerId.get(startBinding.elementId), textByContainerId.get(id), textByContainerId.get(endBinding.elementId),
  ]);
  expect(triples).toEqual(expect.arrayContaining([
    ["Submit", "review", "Approved?"], ["Approved?", "yes", "File"],
    ["Approved?", "no", "Revise"], ["Revise", "return", "Submit"],
  ]));
});

// Spec: SCN-715, FR-522, FR-1297
test("SCN-715: Line breaks keep a long Japanese condition inside a compact diamond", async ({ board }) => {
  const person = await board.open();
  const conditionLines = [
    "\u3053\u306e\u7533\u8acb\u306f\u91d1\u984d\u304c",
    "\u5341\u4e07\u5186\u3092\u8d85\u3048\u308b\u305f",
    "\u3081\u3001\u8ab2\u9577\u306e\u627f\u8a8d\u306e",
    "\u5f8c\u306b\u90e8\u9577\u306e\u627f\u8a8d\u3082",
    "\u5fc5\u8981\u306b\u306a\u308b\u5834\u5408\u304c",
    "\u3042\u308b",
  ];
  const source = `flowchart TD\n  A[Submit] --> B{"${conditionLines.join("<br>")}"}\n  B --> C[File]`;
  await board.tool("draw_mermaid", { source });
  await expect.poll(async () => (await person.elements()).filter(({ type }) => type === "diamond").length).toBe(1);
  const elements = await person.elements();
  const diamond = elements.find(({ type }) => type === "diamond");
  expect(diamond.width).toBeLessThan(600);
  const label = elements.find(({ type, containerId }) => type === "text" && containerId === diamond.id);
  expect(label?.originalText).toBe(conditionLines.join("\n"));
  const boxes = elements.filter(({ type }) => type === "rectangle");
  expect(boxes).toHaveLength(2);
  for (const [shape, other] of [[diamond, boxes[0]], [diamond, boxes[1]], boxes]) {
    const isOverlapping = shape.x < other.x + other.width && other.x < shape.x + shape.width
      && shape.y < other.y + other.height && other.y < shape.y + shape.height;
    expect(isOverlapping, other.id).toBe(false);
  }
});

// Spec: SCN-695, FR-1286, FR-1287, FR-1288
test("a Mermaid arrow keeps a manual route on the Page and follows its box", async ({ board }) => {
  // Why: Adding the move to a converted coordinate can change its last binary digits.
  const roundedOf = (place) => JSON.parse(JSON.stringify(place, (key, value) => (typeof value === "number" ? Number(value.toFixed(6)) : value)));
  const person = await board.open();
  await board.tool("draw_mermaid", { source: "flowchart LR\n  A[Start] --> B[End]" });
  await expect.poll(async () => (await person.elements()).some((element) => element.elbowed === true)).toBe(true);
  const arrow = (await person.elements()).find((element) => element.elbowed === true);
  const { id, startBinding, endBinding } = arrow;
  const [endXPx, endYPx] = arrow.points.at(-1);
  const points = [[0, 0], [0, 48], [endXPx, 48], [endXPx, endYPx]];
  const changes = [{ id, points }];
  expect(await board.tool("edit_items", { changes })).toMatch(/editedCount=1\b/);
  await expect.poll(async () => {
    const current = await person.element(id);
    return [current.points, current.elbowed, current.startBinding?.elementId, current.endBinding?.elementId];
  }).toEqual([points, false, startBinding.elementId, endBinding.elementId]);
  await board.tool("edit_items", { changes: [{ id: startBinding.elementId, deltaXPx: 20 }] });
  await expect.poll(async () => {
    const current = await person.element(id);
    return roundedOf([current.x, current.points]);
  }).toEqual(roundedOf([arrow.x + 20, [[0, 0], [0, 48], [endXPx - 20, 48], [endXPx - 20, endYPx]]]));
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

// Summary: drawnShapeOf shall draw one shape with a tool key of Excalidraw (o: ellipse, l: line) by a drag, and return its id after the
// Board Server holds it.
// Why: The shape on the Board Server shows that the Page took the drawing as a change of the Person (FR-1126 keeps only those in the
// history).
// @purity non-pure
async function drawnShapeOf(board, person, key, type, from, to) {
  const before = new Set((await person.elements()).map((element) => element.id));
  await person.page.keyboard.press(key);
  await expect.poll(() => person.activeTool()).toBe(type);
  await person.drag(from, to);
  let made;
  await expect.poll(async () => {
    // @purity non-pure
    made = (await person.elements()).find((element) => element.type === type && !before.has(element.id));
    return Boolean(made);
  }).toBe(true);
  await person.page.keyboard.press("Escape");
  await expect.poll(async () => Boolean(await board.item(made.id)), { message: "the shape on the Board Server" }).toBe(true);
  return made.id;
}

// Summary: idsOnPage shall return the ids of the Items that the Page shows now.
// @purity non-pure
async function idsOnPage(person) {
  return (await person.elements()).map((element) => element.id);
}

// Why: Each row makes one change that does not come from the Person on this Page, and returns the id of the Item that must stay.
const CHANGES_NOT_OF_THE_PERSON = Object.freeze([
  ["the Agent writes an Answer", async (board, person) => {
    await board.tool("write_answer", { text: "the answer", at: { x: CLEAR_X, y: 400 } });
    let id;
    await expect.poll(async () => {
      // @purity non-pure
      id = (await person.elements()).find((element) => element.text === "the answer")?.id;
      return Boolean(id);
    }).toBe(true);
    return id;
  }],
  ["the Agent draws a box with draw_skeletons", async (board, person) => {
    await board.tool("draw_skeletons", { elements: [{ id: "agent-box", type: "rectangle", x: 0, y: 0, width: 120, height: 60 }], at: { x: CLEAR_X, y: 400 } });
    await expect.poll(async () => (await idsOnPage(person)).includes("agent-box")).toBe(true);
    return "agent-box";
  }],
  ["a Person on another Page writes the text \"x\"", async (board, person) => {
    await board.seed([note("x-text", "x", CLEAR_X, 400)]);
    await expect.poll(async () => (await idsOnPage(person)).includes("x-text")).toBe(true);
    return "x-text";
  }],
]);

// Summary: pageOfPerson shall open the Page on which the Person works: the first Page, which is the Leader Page, or a second Page, which is
// not the Leader Page.
// Why: The Leader Page answers the Jobs of the Agent and the other Page only takes the result, so both kinds of Page must keep the
// changes of the Agent out of the history (UAT 0.8.0 second round, V-02).
// @purity non-pure
async function pageOfPerson(board, isLeader) {
  const leader = await board.open();
  if (isLeader) return leader;
  const other = await board.open();
  await expect(other.page.locator(".wbp-member")).toBeVisible();
  return other;
}

const PAGE_KINDS = Object.freeze([["the Leader Page", true], ["a Page which is not the Leader", false]]);

// Spec: SCN-584, UC-17.OK, FR-1126, IMPS-682
for (const [change, makeChange] of CHANGES_NOT_OF_THE_PERSON) for (const [pageKind, isLeader] of PAGE_KINDS) {
  test(`SCN-584: Ctrl+Z takes back only the changes of the Person (${change}, on ${pageKind})`, async ({ board }) => {
    const person = await pageOfPerson(board, isLeader);
    const circle = await drawnShapeOf(board, person, "o", "ellipse", { x: CLEAR_X, y: 100 }, { x: CLEAR_X + 120, y: 200 });
    const kept = await makeChange(board, person);
    await expect.poll(() => person.hasBoardFocus(), { message: "the keys reach the Board" }).toBe(true);
    await person.page.keyboard.press("Control+Z");
    await expect.poll(async () => (await idsOnPage(person)).includes(circle), { message: "the circle on the Page" }).toBe(false);
    expect(await idsOnPage(person)).toContain(kept);
    await expect.poll(async () => Boolean(await board.item(circle)), { message: "the circle on the Board Server" }).toBe(false);
    expect(Boolean(await board.item(kept)), "the kept Item on the Board Server").toBe(true);
  });
}

// Spec: SCN-585, UC-17.OK, FR-1126, IMPS-682
for (const [pageKind, isLeader] of PAGE_KINDS) test(`SCN-585: Ctrl+Y after a write of the Agent (on ${pageKind})`, async ({ board }) => {
  const person = await pageOfPerson(board, isLeader);
  const lines = [
    await drawnShapeOf(board, person, "l", "line", { x: CLEAR_X, y: 100 }, { x: CLEAR_X + 200, y: 100 }),
    await drawnShapeOf(board, person, "l", "line", { x: CLEAR_X, y: 200 }, { x: CLEAR_X + 200, y: 200 }),
  ];
  await person.page.keyboard.press("Control+Z");
  await person.page.keyboard.press("Control+Z");
  await expect.poll(async () => (await idsOnPage(person)).filter((id) => lines.includes(id))).toEqual([]);
  const answer = await CHANGES_NOT_OF_THE_PERSON[0][1](board, person);
  await expect.poll(() => person.hasBoardFocus(), { message: "the keys reach the Board" }).toBe(true);
  await person.page.keyboard.press("Control+Y");
  await person.page.keyboard.press("Control+Y");
  await expect.poll(async () => (await idsOnPage(person)).filter((id) => lines.includes(id)).sort()).toEqual([...lines].sort());
  expect(await idsOnPage(person)).toContain(answer);
  await expect.poll(async () => (await board.items()).filter((item) => lines.includes(item.id)).length, { message: "the lines on the Board Server" }).toBe(2);
});

// Summary: outerEdgesOf shall return which of the four outer edges of the lines of a drawing a line runs along over the whole length.
// Why: The outer edges are the smallest and largest x and y of the lines; a frame has an outer frame when a line covers each edge.
// @purity pure
function outerEdgesOf(lines) {
  const segments = lines.flatMap((line) => line.points.slice(1).map((point, index) => ({
    x1: line.x + line.points[index][0], y1: line.y + line.points[index][1], x2: line.x + point[0], y2: line.y + point[1],
  })));
  const xs = segments.flatMap(({ x1, x2 }) => [x1, x2]);
  const ys = segments.flatMap(({ y1, y2 }) => [y1, y2]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const near = (a, b) => Math.abs(a - b) <= 1;
  const covers = (low, high, from, to) => Math.min(from, to) <= low + 1 && Math.max(from, to) >= high - 1;
  return {
    top: segments.some(({ x1, y1, x2, y2 }) => near(y1, top) && near(y2, top) && covers(left, right, x1, x2)),
    bottom: segments.some(({ x1, y1, x2, y2 }) => near(y1, bottom) && near(y2, bottom) && covers(left, right, x1, x2)),
    left: segments.some(({ x1, y1, x2, y2 }) => near(x1, left) && near(x2, left) && covers(top, bottom, y1, y2)),
    right: segments.some(({ x1, y1, x2, y2 }) => near(x1, right) && near(x2, right) && covers(top, bottom, y1, y2)),
  };
}

const OUTER_FRAMES = Object.freeze([
  ["mandalart", true], ["business-model-canvas", false], ["brainwriting", false], ["decision-matrix", false], ["morphological", false],
  ["psychological-safety", false], ["raci", false],
]);

// Spec: SCN-609, UC-25.OK, FR-1166, FR-1174, FR-1167, IMPS-712
// Why: The builder of each frame has its unit test (consult-frame.test.js); this test reads the lines that the real Page shows.
for (const [framework, hasOuterFrame] of OUTER_FRAMES) {
  test(`SCN-609: Only Mandalart has an outer frame (${framework})`, async ({ board }) => {
    const person = await board.open();
    const reply = await board.tool("draw_framework", { framework, subject: "Hiring", at: { x: CLEAR_X, y: 100 } });
    expect(reply, "the reply of draw_framework").toMatch(/figure=fig-[0-9]+/);
    // Why: The title holds the subject, so the frame is on the Page when the Page shows the title.
    await expect.poll(async () => (await person.texts()).some((text) => text.includes("Hiring")), { message: "the title on the Page" }).toBe(true);
    const lines = (await person.elements()).filter((element) => element.type === "line");
    if (lines.length === 0) {
      expect(hasOuterFrame, `${framework} shows no line`).toBe(false);
      return;
    }
    const edges = outerEdgesOf(lines);
    expect(edges, `the outer edges of ${framework}`).toEqual(hasOuterFrame
      ? { top: true, bottom: true, left: true, right: true }
      : expect.not.objectContaining({ top: true, bottom: true, left: true, right: true }));
  });
}

// Summary: Playwright tests of the pictures that leave the Board: take_screenshot, export_png, and export_svg on the real Page.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { box, expect, note, test } from "./page-actions.mjs";
import { countColor, isNear, plainSvg, readPng } from "./pictures.mjs";

const RED = Object.freeze([224, 49, 49]);
const GREEN = Object.freeze([47, 158, 68]);
const BLUE = Object.freeze([25, 113, 194]);
const WHITE = Object.freeze([255, 255, 255]);
const HEX = Object.freeze({ red: "#e03131", green: "#2f9e44", blue: "#1971c2" });
const PADDING_PX = 40;
const SCENE_MARK = "vnd.excalidraw";
const ORIGINAL = plainSvg("<circle cx=\"50\" cy=\"25\" r=\"20\" fill=\"#e03131\"/>");
const SCRIPT_SVG = plainSvg("<rect width=\"100\" height=\"50\" fill=\"#2f9e44\"/><script>document.documentElement.setAttribute(\"data-ran\", \"yes\"); console.log(\"the script ran\");</script>");

const filled = (id, x, y, width, height, color) => box(id, x, y, width, height, { strokeColor: HEX[color], backgroundColor: HEX[color] });

// Summary: exported shall call an export tool with a new folder and return its reply and the one file of the folder.
// @purity non-pure
async function exported(board, tool, args = {}) {
  const folder = board.folder("out");
  const text = await board.tool(tool, { folder, ...args });
  const names = fs.readdirSync(folder);
  expect(names.length).toBe(1);
  const file = path.join(folder, names[0]);
  expect(/ path="([^"]+)"/.exec(text)[1].replace(/\\\\/g, "\\")).toBe(file);
  return { text, file, data: fs.readFileSync(file) };
}

// Summary: shotFile shall call take_screenshot for a file and return its bytes.
// @purity non-pure
async function shotFile(board, args) {
  const text = await board.tool("take_screenshot", { replyForm: "path", scale: 1, ...args });
  return fs.readFileSync(/path="?([^"\n]+)"?/.exec(text)[1].replace(/\\\\/g, "\\"));
}

// Summary: importedSvg shall place an SVG file on the Board and return the path of the file and the image Element.
// @purity non-pure
async function importedSvg(board, person, text = ORIGINAL) {
  const file = path.join(board.folder("svg"), "figure.svg");
  fs.writeFileSync(file, text);
  await board.tool("import_svg", { file, at: { x: 100, y: 100 } });
  let image;
  await expect.poll(async () => {
    // @purity non-pure
    image = (await person.elements()).find((element) => element.type === "image");
    return Boolean(image);
  }).toBe(true);
  return { file, image };
}

// Summary: changeExport shall change the SVG that the Page sends for an export Job.
// @purity non-pure
async function changeExport(person, change) {
  await person.page.route("**/api/job", (route) => {
    // @purity non-pure
    const body = route.request().postDataJSON();
    if (typeof body.svg !== "string") return route.continue();
    return route.continue({ postData: JSON.stringify({ ...body, svg: change(body.svg) }) });
  });
}

// Spec: SC-171, UC-23.OK, FR-275, FR-823, FR-824, FR-826, FR-827
test("SC-171: Export of an area in both formats", async ({ board }) => {
  await board.seed([filled("figure", 200, 200, 100, 60, "red"), filled("outside", 700, 500, 100, 60, "green")]);
  const person = await board.open();
  // Why: The drag starts at the lower right, because the left properties panel (FR-252) covers the upper left of the window.
  const id = await person.drawBox({ x: 400, y: 320 }, { x: 150, y: 150 });
  await expect.poll(async () => Boolean(await board.item(id))).toBe(true);
  const { x, y, width, height } = await person.element(id);
  const region = { x, y, width, height };
  const folder = board.folder("both");
  for (const tool of ["export_png", "export_svg"]) {
    const reply = await board.triedTool(tool, { folder, region });
    expect([reply.isError, reply.content.map((part) => part.type)], reply.text).toEqual([false, ["text"]]);
  }
  const names = fs.readdirSync(folder).sort();
  expect(names.map((name) => path.extname(name)).sort()).toEqual([".png", ".svg"]);
  const pngData = fs.readFileSync(path.join(folder, names.find((name) => name.endsWith(".png"))));
  expect([...pngData.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = readPng(pngData);
  // Why: The message tells the Region, the drawn box, and the size of the PNG, so a failure in one browser shows where the area went
  // (WebKit found no red pixel in the run of 2026-12-26; the cause is open).
  const shown = `the Region ${JSON.stringify(region)} of the box drawn from (400, 320) to (150, 150), a PNG of ${png.width} x ${png.height}`;
  expect(countColor(png, RED), shown).toBeGreaterThan(100);
  expect(countColor(png, GREEN), shown).toBe(0);
  const svg = fs.readFileSync(path.join(folder, names.find((name) => name.endsWith(".svg"))), "utf8");
  expect(svg).toMatch(/<path [^>]*d="/);
  expect(svg).toContain(HEX.red);
  expect(svg).not.toContain("<image");
});

// Spec: SC-184, UC-23.OK, FR-787, FR-275, FR-619, IMPS-357
test("SC-184: A crop is a crop", async ({ board }) => {
  await board.seed([filled("r1", 300, 100, 400, 100, "red")]);
  await board.open();
  const region = { x: 0, y: 0, width: 500, height: 300 };
  for (const data of [await shotFile(board, { region }), (await exported(board, "export_png", { region })).data]) {
    const png = readPng(data);
    expect(png.width / png.height).toBeCloseTo(5 / 3, 2);
    const scale = png.width / region.width;
    // Why: The inside reaches the last column of the picture, and the places around the rectangle stay white.
    expect(isNear(png.at(png.width - 1, 150 * scale), RED)).toBe(true);
    expect(isNear(png.at(320 * scale, 150 * scale), RED)).toBe(true);
    for (const [x, y] of [[280, 150], [400, 80], [400, 220], [5, 5]]) expect(isNear(png.at(x * scale, y * scale), WHITE), `${x},${y}`).toBe(true);
  }
});

// Spec: SCN-410, UC-23.OK, FR-994, IMPS-358
test("SCN-410: A picture without the scene", async ({ board }) => {
  await board.seed([filled("r1", 100, 100, 200, 100, "red"), note("n1", "secret plan", 900, 900)]);
  await board.open();
  const region = { x: 0, y: 0, width: 400, height: 300 };
  const pictures = {
    take_screenshot: await shotFile(board, { region }),
    export_png: (await exported(board, "export_png", { region })).data,
    export_svg: (await exported(board, "export_svg", { region })).data,
  };
  for (const [tool, data] of Object.entries(pictures)) {
    for (const words of ["secret plan", SCENE_MARK, "payload-start"]) expect(data.includes(words), `${tool}: ${words}`).toBe(false);
  }
});

// Spec: SCN-411, UC-23.OK, FR-995, IMPS-358
test("SCN-411: A picture from a Page in the dark theme", async ({ board }) => {
  await board.seed([filled("r1", 100, 100, 200, 100, "blue")]);
  const person = await board.open();
  await person.page.keyboard.press("Alt+Shift+D");
  await expect(person.page.locator(".excalidraw.theme--dark").first()).toBeVisible();
  for (const data of [await shotFile(board, {}), (await exported(board, "export_png")).data]) {
    const png = readPng(data);
    expect(isNear(png.at(png.width / 2, png.height / 2), BLUE, 2)).toBe(true);
    expect(isNear(png.at(2, 2), WHITE, 2)).toBe(true);
  }
});

// Spec: SCN-441, UC-23.OK, FR-1015, IMPS-704
test("SCN-441: An exported SVG names the font", async ({ board }) => {
  const person = await board.open();
  await board.draw([{ type: "text", x: 0, y: 0, text: "abc", fontFamily: 5 }], { x: 100, y: 100 });
  await expect.poll(() => person.texts()).toEqual(["abc"]);
  const { text, data } = await exported(board, "export_svg");
  expect(text).toMatch(/^ok /);
  const svg = data.toString("utf8");
  expect(svg).toMatch(/<text [^>]*font-family="Excalifont[^>]*>abc<\/text>/);
  expect(svg).not.toMatch(/@font-face|data:font\//);
});

// Spec: SCN-311, UC-23.OK, FR-825
test("SCN-311: An export without region and figure", async ({ board }) => {
  await board.seed([filled("r1", 0, 0, 400, 1000, "red"), filled("r2", 2600, 0, 400, 1000, "green"), filled("b1", 1200, 400, 400, 200, "blue")]);
  await board.open();
  const seen = (png) => [RED, GREEN, BLUE].map((color) => countColor(png, color, { step: 20 }) > 5);
  const whole = readPng((await exported(board, "export_png")).data);
  expect(seen(whole)).toEqual([true, true, true]);
  for (const [given, wanted] of [[whole.width, 3000 + 2 * PADDING_PX], [whole.height, 1000 + 2 * PADDING_PX]]) expect(Math.abs(given - wanted)).toBeLessThanOrEqual(4);
  expect(seen(readPng((await exported(board, "export_png", { excludedIds: ["b1"] })).data))).toEqual([true, true, false]);

  const colorsOf = (data) => Object.values(HEX).map((hex) => data.includes(hex));
  expect(colorsOf((await exported(board, "export_svg")).data)).toEqual([true, true, true]);
  expect(colorsOf((await exported(board, "export_svg", { excludedIds: ["b1"] })).data)).toEqual([true, true, false]);

  const sizeOf = (data) => [data.readUInt32BE(16), data.readUInt32BE(20)];
  const [width, height] = sizeOf((await exported(board, "export_png", { scale: 2 })).data);
  expect(Math.abs(width - 2 * whole.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(height - 2 * whole.height)).toBeLessThanOrEqual(2);
  const largest = (await exported(board, "export_png", { scale: 4 })).data;
  expect(Math.max(...sizeOf(largest))).toBeLessThanOrEqual(8000);
  expect(Math.max(...sizeOf(largest))).toBeGreaterThan(7900);
  expect(seen(readPng(largest))).toEqual([true, true, true]);
});

// Spec: SCN-266, UC-12.OK, FR-032, FR-622
test("SCN-266: A Screenshot around one Item", async ({ board }) => {
  const at = (x) => [x - 50, -50, 100, 100];
  await board.seed([filled("mid", ...at(0), "red"), filled("edge", ...at(820), "green"), filled("out", ...at(900), "blue")]);
  await board.open();
  const png = readPng(await shotFile(board, { focusId: "mid" }));
  expect([RED, GREEN, BLUE].map((color) => countColor(png, color) > 5)).toEqual([true, true, false]);
});

// Spec: SC-175, UC-23.OK, IMPS-548, FR-849, FR-284, FR-850, IMPS-410, IMPS-411, IMPS-412
test("SC-175: export_svg writes the original", async ({ board, tabs }) => {
  const person = await board.open();
  const { image } = await importedSvg(board, person);
  const { text, data } = await exported(board, "export_svg");
  expect(text).toMatch(/svgOriginalCount=1 pngKeptCount=0$/);
  const svg = data.toString("utf8");
  const symbol = new RegExp(`<symbol id="image-${image.fileId}"[^>]*>\\s*<image [^>]*href="([^"]+)"`).exec(svg);
  expect(symbol[1]).toBe(`data:image/svg+xml;base64,${Buffer.from(ORIGINAL).toString("base64")}`);
  expect(svg).not.toContain("<circle");
  expect(svg).not.toContain("data:image/png");
  // Why: The drawn picture tells the place and the size: the circle of 40 px stands in the middle of the picture of 100 x 50 px.
  const page = await tabs.newPage();
  try {
    await page.setViewportSize({ width: 400, height: 300 });
    await page.setContent(`<body style="margin:0"><img alt="" style="display:block" src="data:image/svg+xml;base64,${data.toString("base64")}">`);
    await expect.poll(() => page.evaluate(() => document.images[0].naturalWidth)).toBeGreaterThan(0);
    const png = readPng(await page.screenshot());
    const middle = { x: PADDING_PX + image.width / 2, y: PADDING_PX + image.height / 2 };
    for (const [dx, dy, isRed] of [[0, 0, true], [17, 0, true], [-17, 0, true], [0, 17, true], [24, 0, false], [-24, 0, false], [0, -23, false]]) {
      expect(isNear(png.at(middle.x + dx, middle.y + dy), RED), `${dx},${dy}`).toBe(isRed);
    }
  } finally {
    await page.close();
  }
});

// Summary: changeOriginal shall append a space to the placed SVG file, so its content differs from the picture on the Board.
// @purity non-pure
async function changeOriginal({ file }) {
  fs.appendFileSync(file, " ");
}

// Summary: expectKeptAsPng shall place an SVG file, change its state, and check that export_svg keeps the picture as PNG and names it.
// @purity non-pure
async function expectKeptAsPng(board, change) {
  const person = await board.open();
  const { file } = await importedSvg(board, person);
  await change({ file, person });
  const { text, data } = await exported(board, "export_svg");
  const [line, kept, ...more] = text.split("\n");
  expect(line).toMatch(/svgOriginalCount=0 pngKeptCount=1$/);
  expect(kept).toMatch(/^kept as PNG: "figure\.svg"/);
  expect(more).toEqual([]);
  expect(data.includes("data:image/png;base64,")).toBe(true);
  expect(data.includes("data:image/svg+xml")).toBe(false);
}

// Spec: SC-176, UC-23.OK, FR-285, FR-851, FR-852
test("SC-176: A changed original stays out", async ({ board }) => {
  await expectKeptAsPng(board, changeOriginal);
});

// Spec: SCN-320, UC-23.OK, FR-285, FR-851, FR-852
for (const [state, change] of [
  ["the SVG file is gone", async ({ file }) => fs.rmSync(file)],
  ["the content of the SVG file differs", changeOriginal],
  ["the SVG of the Page has no symbol for the picture", async ({ person }) => changeExport(person, (svg) => svg.replace(/<symbol id="image-[^"]+"/, "<symbol id=\"image-other\"").replace(/(<use [^>]*href="#image-)[^"]+"/, "$1other\""))],
]) {
  test(`SCN-320: A picture which stays PNG (${state})`, async ({ board }) => {
    await expectKeptAsPng(board, change);
  });
}

// Spec: SC-178, UC-23.OK, FR-278, FR-284
test("SC-178: A script in the original does not run", async ({ board, browser }) => {
  const person = await board.open();
  const { file } = await importedSvg(board, person, SCRIPT_SVG);
  expect(await person.page.evaluate(() => document.documentElement.hasAttribute("data-ran"))).toBe(false);
  const result = await exported(board, "export_svg");
  expect(result.text).toMatch(/svgOriginalCount=1/);
  // Summary: hasRun shall open a file in a fresh browser context and tell whether its script ran.
  const hasRun = async (name) => {
    // @purity non-pure
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const lines = [];
      page.on("console", (message) => lines.push(message.text()));
      await page.goto(pathToFileURL(name).href);
      return lines.includes("the script ran") || await page.evaluate(() => document.documentElement.hasAttribute("data-ran"));
    } finally {
      await context.close();
    }
  };
  // Why: The original alone runs its script, so the check would see a script that runs.
  expect(await hasRun(file)).toBe(true);
  expect(await hasRun(result.file)).toBe(false);
});

// Spec: SCN-321, UC-23.OK, FR-297, FR-874, FR-875, IMPS-433, IMPS-434
test("SCN-321: An export with a link outside the file", async ({ board }) => {
  await board.seed([filled("r1", 100, 100, 200, 100, "red")]);
  const person = await board.open();
  await changeExport(person, (svg) => svg.replace("</svg>", "<image href=\"https://evil.example/a.png\" width=\"10\" height=\"10\"/></svg>"));
  const folder = board.folder("out");
  const reply = await board.triedTool("export_svg", { folder });
  expect(reply.isError).toBe(true);
  expect(reply.text).toMatch(/^UnsafeExport /);
  expect(fs.readdirSync(folder)).toEqual([]);
});

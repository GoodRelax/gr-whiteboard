// Summary: Playwright tests of the pictures that the Agent brings to the Board: import_png and import_svg on the real Page.

import fs from "node:fs";
import path from "node:path";
import { box, expect, test } from "./page-actions.mjs";
import { isNear, plainSvg, pngOf, readPng } from "./pictures.mjs";

const SQUARE = "<rect width=\"50\" height=\"50\" fill=\"#e03131\"/>";
const fiveBoxes = () => Array.from({ length: 5 }, (_, i) => box(`old${i}`, i * 60, 0, 40, 40));

// Summary: fileWith shall write a file into a new folder and return its path.
// @purity non-pure
function fileWith(board, name, data) {
  const file = path.join(board.folder("pictures"), name);
  fs.writeFileSync(file, data);
  return file;
}

// Spec: SCN-392, UC-24.OK, FR-832, IMPS-390, IMPS-391
test("SCN-392: Import a PNG picture", async ({ board }) => {
  await board.seed(fiveBoxes());
  const person = await board.open();
  await board.tool("import_png", { file: fileWith(board, "scan.png", pngOf(300, 200, [47, 158, 68, 255])), at: { x: 500, y: 400 } });
  await expect.poll(async () => (await person.elements()).length).toBe(6);
  const items = await board.items();
  expect(items.length).toBe(6);
  const image = items.find((item) => item.type === "image");
  expect([image.x, image.y, image.width, image.height]).toEqual([500, 400, 300, 200]);
  await board.tool("undo_operation");
  await expect.poll(async () => (await person.elements()).map((element) => element.id).sort()).toEqual(fiveBoxes().map((element) => element.id));
  expect((await board.items()).length).toBe(5);
});

// Spec: SCN-315, UC-24.OK, FR-278, IMPS-398, IMPS-399, IMPS-400
test("SCN-315: The PNG of a large SVG", async ({ board }) => {
  const person = await board.open();
  const file = fileWith(board, "wide.svg", plainSvg("<circle cx=\"2000\" cy=\"500\" r=\"200\" fill=\"#e03131\"/>", "width=\"4000\" height=\"1000\""));
  await board.tool("import_svg", { file });
  await expect.poll(async () => (await person.elements()).map((element) => element.type)).toEqual(["image"]);
  const [image] = await person.elements();
  expect([image.width, image.height]).toEqual([4000, 1000]);
  const [picture] = await person.files();
  expect(picture.mimeType).toBe("image/png");
  const png = readPng(Buffer.from(picture.dataURL.split(",")[1], "base64"));
  expect(Math.max(png.width, png.height)).toBeLessThanOrEqual(2000);
  expect(png.width / png.height).toBeCloseTo(4, 2);
  const at = (x, y) => png.at(x * png.width, y * png.height);
  expect(isNear(at(0.5, 0.5), [224, 49, 49])).toBe(true);
  for (const [x, y] of [[0.01, 0.05], [0.4, 0.5], [0.6, 0.5], [0.5, 0.2], [0.99, 0.95]]) expect(at(x, y)[3], `${x},${y}`).toBe(0);
});

// Summary: expectSvgRefused shall call import_svg with a faulty SVG file on a Board with five Items, and check the refusal and
// that both the Page and the Board Server still hold the five Items.
// @purity non-pure
async function expectSvgRefused(board, text) {
  await board.seed(fiveBoxes());
  const person = await board.open();
  const reply = await board.triedTool("import_svg", { file: fileWith(board, "bad.svg", text) });
  expect(reply.isError).toBe(true);
  expect(reply.text).toMatch(/^ImportUnsupported /);
  expect([(await person.elements()).length, (await board.items()).length]).toEqual([5, 5]);
}

// Spec: SCN-248, UC-24.RJ2, FR-279, FR-843, IMPS-403
test("SCN-248: A picture with no width", async ({ board }) => {
  await expectSvgRefused(board, plainSvg(SQUARE, "width=\"0\" height=\"200\""));
});

// Spec: SCN-322, UC-24.RJ2, FR-279, IMPS-403
for (const [fault, text] of [
  ["width=-5 and height=200", plainSvg(SQUARE, "width=\"-5\" height=\"200\"")],
  ["width=200 and height=0", plainSvg(SQUARE, "width=\"200\" height=\"0\"")],
  ["a size, and content which the browser cannot read", "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"100\" height=\"100\"><rect width=\"50\"</svg>"],
]) {
  test(`SCN-322: An SVG which the browser cannot draw (${fault})`, async ({ board }) => {
    await expectSvgRefused(board, text);
  });
}

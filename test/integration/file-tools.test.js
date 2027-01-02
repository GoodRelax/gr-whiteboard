"use strict";

// Summary: Integration tests of the tools which read and write files of the user: mcp.js, the real Board Server, and a fake Page.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { exportFileName } = require("../../skills/debug-board-server/scripts/lib/excalidraw-file-codec");
const { TINY_PNG_BASE64, TINY_PNG_URL, element, startMcp, startServer, tempFolder, textElement, until } = require("./board-server-fixtures");

const MB = 1024 * 1024;
const SVG_TEXT = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"><rect width=\"10\" height=\"10\"/></svg>";
const SAVED_NAME = /^whiteboard-\d{8}-\d{6}\.excalidraw$/;
const PNG_FILE_ID = crypto.createHash("sha1").update(TINY_PNG_URL, "utf8").digest("hex");
const PNG_FILE = Object.freeze({ id: PNG_FILE_ID, mimeType: "image/png", dataURL: TINY_PNG_URL, created: 5 });

const fiveTexts = () => [1, 2, 3, 4, 5].map((number) => textElement(`note${number}`, `note ${number}`, { y: 60 * number }));
const sceneOf = (elements, files = {}) => ({ type: "excalidraw", version: 2, source: "test", elements, appState: {}, files });

// Summary: boardWith shall start a Server and a session whose Board "hiring" holds `elements`, with no open Page.
async function boardWith(t, elements, flags = []) {
  const server = await startServer(t, { flags });
  const board = await server.createBoard("hiring");
  const writer = await server.page("hiring");
  if (elements.length > 0) await writer.elements(elements);
  writer.close();
  const mcp = await startMcp(t, server);
  assert.equal((await mcp.tool("open_board", { board: "hiring" })).isError, false);
  return { server, board, mcp, folder: tempFolder(t, "files"), items: async () => (await board("/board")).json.items };
}

// Summary: readDebugLines shall return the lines of debug.log of the Data Root as objects, or none while the file is missing.
function readDebugLines(server) {
  if (!fs.existsSync(server.pathsOfDataRoot.debugLog)) return [];
  return fs.readFileSync(server.pathsOfDataRoot.debugLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function writeFile(folder, name, data) {
  const filePath = path.join(folder, name);
  fs.writeFileSync(filePath, data);
  return filePath;
}

// Summary: placedImport shall be the result of a Page which placed the picture of an import Job as a PNG.
function placedImport(job, id) {
  const image = element(id, { type: "image", fileId: PNG_FILE_ID, x: job.at.x, y: job.at.y, width: 300, height: 200 });
  return { isOk: true, elements: [image], files: [PNG_FILE] };
}

// Spec: SCN-244, UC-21.OK, FR-273, FR-812, FR-978, IMPS-380, FR-789
test("SCN-244: Save a Board to a file", async (t) => {
  const { mcp, folder, items } = await boardWith(t, fiveTexts());
  const saved = await mcp.tool("save_excalidraw", { folder });
  const [name, ...others] = fs.readdirSync(folder);
  assert.deepEqual(others, []);
  assert.match(name, SAVED_NAME);
  assert.equal(saved.text, `ok save path=${JSON.stringify(path.join(fs.realpathSync(folder), name))}`);
  const scene = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
  assert.deepEqual([scene.elements.length, scene.source], [5, "https://github.com/GoodRelax/gr-whiteboard"]);
  assert.equal((await items()).length, 5);
});

// Spec: SCN-245, UC-21.RJ1, FR-272
test("SCN-245: Save into a folder which is no absolute path", async (t) => {
  const { mcp } = await boardWith(t, fiveTexts());
  assert.equal((await mcp.tool("save_excalidraw", { folder: "boards" })).isError, true);
});

// Summary: loadThreeElements shall write a file of 3 Elements and load it onto the Board with load_excalidraw; it returns the reply.
async function loadThreeElements(mcp, folder) {
  const file = writeFile(folder, "three.excalidraw", JSON.stringify(sceneOf([element("a"), element("b"), element("c")])));
  return mcp.tool("load_excalidraw", { file });
}

// Spec: SC-172, UC-22.OK, FR-274, FR-815, FR-979
test("SC-172: Load keeps the Board", async (t) => {
  const { board, mcp, folder, items } = await boardWith(t, fiveTexts());
  const loaded = await loadThreeElements(mcp, folder);
  assert.match(loaded.text, /^ok opId=1 opKind=load figure=fig-1 elementCount=3 /);
  assert.equal((await items()).length, 8);
  assert.equal((await board("/status")).json.openPageCount, 0);
});

// Spec: SCN-373, UC-22.OK, FR-816
test("SCN-373: One undo takes back a load", async (t) => {
  const { mcp, folder, items } = await boardWith(t, fiveTexts());
  await loadThreeElements(mcp, folder);
  assert.equal((await mcp.tool("undo_operation")).isError, false);
  assert.deepEqual((await items()).map((item) => item.id).sort(), ["note1", "note2", "note3", "note4", "note5"]);
});

// Spec: SCN-666, UC-22.OK, FR-274
test("SCN-666: Load an unload copy", async (t) => {
  const { mcp, folder, items } = await boardWith(t, fiveTexts());
  const file = writeFile(folder, "hiring-20261226-1400.json", JSON.stringify(sceneOf([element("a"), element("b"), element("c")])));
  const loaded = await mcp.tool("load_excalidraw", { file });
  assert.match(loaded.text, /^ok opId=1 opKind=load figure=fig-1 elementCount=3 /);
  assert.equal((await items()).length, 8);
});

// Spec: SC-203, FR-185, FR-274, FR-817
test("SC-203: Save and load keep a table", async (t) => {
  const line = (id, x, y, points) => element(id, { type: "line", x, y, width: points[1][0], height: points[1][1], points });
  const table = [
    line("t1-h0", 0, 0, [[0, 0], [200, 0]]), line("t1-h1", 0, 40, [[0, 0], [200, 0]]),
    line("t1-v0", 0, 0, [[0, 0], [0, 40]]), line("t1-v1", 200, 0, [[0, 0], [0, 40]]),
  ];
  const { mcp, folder } = await boardWith(t, table);
  await mcp.tool("save_excalidraw", { folder });
  const loaded = await mcp.tool("load_excalidraw", { file: path.join(folder, fs.readdirSync(folder)[0]), at: { x: 1000, y: 1000 } });
  assert.match(loaded.text, /box=1000,1000,200,40/);
  const [, oldTable] = /table=(\S+)/.exec((await mcp.tool("find_cell_at", { x: 100, y: 20 })).text);
  const [, newTable] = /table=(\S+)/.exec((await mcp.tool("find_cell_at", { x: 1100, y: 1020 })).text);
  assert.equal(oldTable, "t1");
  assert.notEqual(newTable, "t1");
});

// Spec: SC-185, FR-994, IMPS-358
test("SC-185: A load keeps the links and drops the parts outside the rules", async (t) => {
  const { mcp, folder, items, server } = await boardWith(t, []);
  const binding = { elementId: "box", focus: 0, gap: 1 };
  const elements = [
    element("box", { boundElements: [{ id: "arrow", type: "arrow" }] }),
    element("arrow", { type: "arrow", x: 200, points: [[0, 0], [100, 0]], startBinding: binding }),
    element("frame", { type: "frame" }), element("ship", { type: "spaceship" }),
  ];
  const svgFile = { id: "svgfile00001", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+", created: 1 };
  const file = writeFile(folder, "scene.excalidraw", JSON.stringify(sceneOf(elements, { [svgFile.id]: svgFile })));
  assert.match((await mcp.tool("load_excalidraw", { file })).text, /droppedCount=3/);
  assert.deepEqual((await items()).map((item) => item.type).sort(), ["arrow", "rectangle"]);
  const opened = await (await server.page("hiring")).opened();
  const [box, arrow] = ["rectangle", "arrow"].map((type) => opened.elements.find((each) => each.type === type));
  assert.notEqual(box.id, "box");
  assert.deepEqual([arrow.startBinding.elementId, box.boundElements[0].id], [box.id, arrow.id]);
  assert.deepEqual(opened.files, []);
});

// Summary: assertRefusedAndBoardKept shall make each tool call with its file, check that each reply is an error of its kind, and check that the Board still has 5 Items.
async function assertRefusedAndBoardKept(mcp, items, calls) {
  for (const [tool, file, reply] of calls) {
    const refused = await mcp.tool(tool, { file });
    assert.equal(refused.isError, true, `${tool} ${path.basename(file)}`);
    assert.match(refused.text, reply);
  }
  assert.equal((await items()).length, 5);
}

// Summary: writeLargeFile shall write an empty file and grow it to `bytes`.
function writeLargeFile(folder, name, bytes) {
  const filePath = writeFile(folder, name, "");
  fs.truncateSync(filePath, bytes);
  return filePath;
}

// Spec: SCN-246, UC-22.RJ1, FR-272, FR-822
test("SCN-246: A file which load_excalidraw refuses", async (t) => {
  const { mcp, folder, items } = await boardWith(t, fiveTexts());
  await assertRefusedAndBoardKept(mcp, items, [
    ["load_excalidraw", "board.excalidraw", /^InvalidArguments /],
    ["load_excalidraw", writeFile(folder, "notes.txt", "notes"), /^InvalidSource /],
    ["load_excalidraw", writeLargeFile(folder, "big.excalidraw", 33 * MB), /^InvalidSource /],
    ["load_excalidraw", writeFile(folder, "other.excalidraw", JSON.stringify({ ...sceneOf([]), type: "drawing" })), /^InvalidSource /],
    ["load_excalidraw", writeFile(folder, "notes.json", JSON.stringify({ notes: ["a", "b"] })), /^InvalidSource /],
  ]);
});

// Spec: SCN-247, UC-24.RJ1, FR-272, IMPS-389
test("SCN-247: A picture file which breaks the file rule", async (t) => {
  const { mcp, folder, items } = await boardWith(t, fiveTexts());
  await assertRefusedAndBoardKept(mcp, items, [
    ["import_png", "scan.png", /^InvalidArguments /],
    ["import_png", writeLargeFile(folder, "scan.png", 3 * MB), /^InvalidSource /],
    ["import_png", writeFile(folder, "fake.png", "this is no picture at all"), /^InvalidSource /],
    ["import_svg", writeFile(folder, "scan.txt", SVG_TEXT), /^InvalidSource /],
  ]);
});

// Spec: SCN-313, UC-23.OK, FR-830, IMPS-388
test("SCN-313: An export with no Page", async (t) => {
  const { mcp, folder } = await boardWith(t, [element("box")]);
  for (const tool of ["export_png", "export_svg"]) assert.match((await mcp.tool(tool, { folder })).text, /^NoPage /, tool);
});

// Spec: SCN-374, UC-23.RJ1, FR-272
test("SCN-374: An export into a folder which is no absolute path", async (t) => {
  const { server, mcp } = await boardWith(t, [element("box")]);
  const page = await server.page("hiring");
  for (const tool of ["export_png", "export_svg"]) assert.equal((await mcp.tool(tool, { folder: "out" })).isError, true, tool);
  assert.deepEqual(page.jobs("export"), []);
});

// Spec: SCN-380, UC-23.OK, IMPS-386
test("SCN-380: A Leader Page which sends no PNG", async (t) => {
  const { server, mcp, folder } = await boardWith(t, [element("box")]);
  const page = await server.page("hiring");
  const bad = mcp.tool("export_png", { folder });
  await page.answerJob("export", () => ({ isOk: true, png: Buffer.from("no picture at all, only words").toString("base64") }));
  assert.equal((await bad).isError, true);
  assert.deepEqual(fs.readdirSync(folder), []);
});

// Spec: SC-196, UC-23.OK, FR-297, FR-874, FR-875, IMPS-407, IMPS-429, IMPS-433, IMPS-434
test("SC-196: A hostile Leader Page", async (t) => {
  const { server, mcp, folder } = await boardWith(t, [element("box")]);
  const page = await server.page("hiring");
  const svgOf = (inner, attribute = "") => `<svg xmlns="http://www.w3.org/2000/svg"${attribute}>${inner}</svg>`;
  for (const svg of [svgOf("<script>a()</script>"), svgOf("", " onload=\"a()\""), svgOf("<a href=\"javascript:a()\"><text>x</text></a>")]) {
    const exported = mcp.tool("export_svg", { folder });
    await page.answerJob("export", () => ({ isOk: true, svg }));
    assert.match((await exported).text, /^UnsafeExport /, svg);
  }
  assert.deepEqual(fs.readdirSync(folder), []);
});

// Spec: SCN-420, FR-033, FR-1001, IMPS-45
test("SCN-420: An export which no Page finishes", async (t) => {
  const { server, mcp, folder } = await boardWith(t, [element("box")], ["--job-timeout-ms", "1000"]);
  await server.page("hiring");
  const result = await mcp.tool("export_png", { folder });
  assert.equal(result.isError, true);
  assert.match(result.text, /^JobTimeout /);
  // Why: The MCP Server measures each tool call itself and writes durationMs to debug.log, so the time comes from the product (T-07).
  // The upper bound of SCN-420 (3000 ms) is a bound of speed, which this functional test leaves out.
  const reported = await until(() => readDebugLines(server).find((line) => line.tool === "export_png"), "the line of export_png in debug.log");
  assert.equal(reported.errorCode, "JobTimeout");
  assert.ok(reported.durationMs >= 2000, `${reported.durationMs} ms`);
});

// Spec: SCN-392, FR-832, IMPS-390, IMPS-391, IMPS-406
test("SCN-392: Import a PNG picture", async (t) => {
  const { server, mcp, folder, items } = await boardWith(t, fiveTexts());
  const page = await server.page("hiring");
  const file = writeFile(folder, "scan.png", Buffer.from(TINY_PNG_BASE64, "base64"));
  const imported = mcp.tool("import_png", { file, at: { x: 500, y: 400 } });
  const { job } = await page.answerJob("import", (each) => placedImport(each, "image1"));
  assert.deepEqual([job.mimeType, job.dataUrl, job.at], ["image/png", TINY_PNG_URL, { x: 500, y: 400 }]);
  assert.match((await imported).text, /^ok opId=1 opKind=import figure=fig-1 box=500,400,300,200/);
  assert.equal((await items()).filter((item) => item.type === "image").length, 1);

  const exported = mcp.tool("export_png", { folder });
  await page.answerJob("export", () => ({ isOk: true, png: TINY_PNG_BASE64 }));
  assert.match((await exported).text, /^ok export path=.* sizePx=1x1$/);
  assert.equal((await mcp.tool("undo_operation")).isError, false);
  assert.equal((await items()).length, 5);
});

const EXPORTED_PICTURE = `<svg xmlns="http://www.w3.org/2000/svg"><defs><symbol id="image-${PNG_FILE_ID}"><image href="${TINY_PNG_URL}" width="10" height="10"/></symbol></defs></svg>`;

// Summary: importSvgFromSecretPlace shall import the file original.svg from a folder named "secretplace" while a Page places it; it returns the Server, the session, the Page, the folder, the file, the Job, and the reply of the Page.
async function importSvgFromSecretPlace(t) {
  const { server, mcp } = await boardWith(t, []);
  const page = await server.page("hiring");
  const source = tempFolder(t, "secretplace");
  const file = writeFile(source, "original.svg", SVG_TEXT);
  const imported = mcp.tool("import_svg", { file });
  const { job, reply } = await page.answerJob("import", (each) => placedImport(each, "image1"));
  assert.equal((await imported).isError, false);
  return { server, mcp, page, source, file, job, reply };
}

// Summary: exportSvgNow shall call export_svg into a new folder while the Page answers with EXPORTED_PICTURE; it returns the reply text and the written SVG.
async function exportSvgNow(t, mcp, page) {
  const out = tempFolder(t, "out");
  const exported = mcp.tool("export_svg", { folder: out });
  await page.answerJob("export", () => ({ isOk: true, svg: EXPORTED_PICTURE }));
  const { text } = await exported;
  return { text, svg: fs.readFileSync(path.join(out, fs.readdirSync(out)[0]), "utf8") };
}

// Spec: SC-177, UC-24.OK, FR-281
test("SC-177: The path stays on the PC side", async (t) => {
  const { server, page, source, job, reply } = await importSvgFromSecretPlace(t);
  const second = await server.page("hiring");
  const told = JSON.stringify([page.received, second.received, job, reply.json, (await server.board("hiring")("/board")).json]);
  assert.equal(told.includes(path.basename(source)), false);
});

// Spec: UC-24.OK, IMPS-402, IMPS-548
test("given an imported SVG, when the Board Folder is read, then no file of it holds the SVG markup or the SVG in base64", async (t) => {
  const { server } = await importSvgFromSecretPlace(t);
  const boardFiles = fs.readdirSync(server.pathsOfDataRoot.boardFolder("hiring"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  for (const entry of boardFiles) {
    const text = fs.readFileSync(path.join(entry.parentPath || entry.path, entry.name), "utf8");
    assert.equal(text.includes("<rect") || text.includes(Buffer.from(SVG_TEXT).toString("base64")), false, entry.name);
  }
});

// Spec: UC-23.OK, FR-849, FR-284, FR-850, IMPS-406, IMPS-408, IMPS-410, IMPS-411, IMPS-412
test("given an imported SVG whose file is unchanged, when the Agent calls export_svg, then the exported file embeds the original in base64 and the reply says svgOriginalCount=1", async (t) => {
  const { mcp, page } = await importSvgFromSecretPlace(t);
  const whole = await exportSvgNow(t, mcp, page);
  assert.match(whole.text, /svgOriginalCount=1 pngKeptCount=0$/);
  assert.ok(whole.svg.includes(Buffer.from(SVG_TEXT).toString("base64")));
  assert.equal(whole.svg.includes("<rect"), false, "the original markup is not inlined");
});

// Spec: SC-186, UC-23.OK, FR-866, IMPS-408
// Why: This test checks the first Then (pngKeptCount=1); the record of the files which the Board Server opens is not taken here.
test("SC-186: The Board Server never opens a linked path", async (t) => {
  const { mcp, page, file } = await importSvgFromSecretPlace(t);
  fs.rmSync(file);
  const kept = await exportSvgNow(t, mcp, page);
  assert.match(kept.text, /svgOriginalCount=0 pngKeptCount=1\nkept as PNG: "original\.svg" missing$/);
  assert.equal(kept.svg, EXPORTED_PICTURE);
});

// Spec: SCN-312, FR-272
test("SCN-312: The name of the export file exists", async (t) => {
  const { server, mcp, folder } = await boardWith(t, [element("box")]);
  const page = await server.page("hiring");
  const picture = { export_png: { isOk: true, png: TINY_PNG_BASE64 }, export_svg: { isOk: true, svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" } };
  for (const [tool, ending] of [["export_png", ".png"], ["export_svg", ".svg"]]) {
    // Why: The name has the second of the export, so each name of the next seconds is taken.
    for (let second = 0; second < 20; second += 1) {
      writeFile(folder, exportFileName(new Date(Date.now() + second * 1000)).replace(".excalidraw", ending), "mine");
    }
    const count = fs.readdirSync(folder).length;
    const exported = mcp.tool(tool, { folder });
    await page.answerJob("export", () => picture[tool]);
    assert.match((await exported).text, /^FileExists /, tool);
    assert.equal(fs.readdirSync(folder).length, count);
  }
  for (const name of fs.readdirSync(folder)) assert.equal(fs.readFileSync(path.join(folder, name), "utf8"), "mine");
});

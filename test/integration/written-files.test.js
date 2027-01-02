"use strict";

// Summary: This test calls every tool of the MCP Server with an own user folder and an own temp folder, and looks at each file that appears.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const fixtures = require("./board-server-fixtures");

const TINY_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\" width=\"10\" height=\"10\"><rect x=\"0\" y=\"0\" width=\"10\" height=\"10\" fill=\"#ffffff\"></rect></svg>";
const FILE_ID = crypto.createHash("sha1").update(fixtures.TINY_PNG_URL).digest("hex");
// Why: The test ends within 3 minutes; the Page answers no longer than the test runs, so a stream that never closes cannot hang the run.
const TEST_LIMIT_MS = 170000;
const ANSWER_LIMIT_MS = 160000;

// Summary: resultOf shall return the result that a Page gives for a Job of any kind.
// @purity semi-pure-mutable
function resultOf(job) {
  const done = (elements) => ({ isOk: true, elements });
  switch (job.jobKind) {
    case "answer": return done([fixtures.answerElement(`answer-${job.jobId}`, job)]);
    case "draw": return done(job.elements.map(({ id, type, x, y, text }) => fixtures.element(id, { type, x: job.x + x, y: job.y + y, ...(text ? { text, originalText: text, containerId: null } : {}) })));
    case "mermaid": return done([fixtures.element(`mermaid-${job.jobId}`, { x: job.x, y: job.y })]);
    case "edit": return done(job.changes.map((change) => fixtures.element(change.id, { ...change, version: 2 })));
    case "import": return {
      ...done([fixtures.element(`image-${job.jobId}`, { type: "image", fileId: FILE_ID, ...job.at })]),
      files: [{ id: FILE_ID, mimeType: "image/png", dataURL: fixtures.TINY_PNG_URL, created: 1 }],
    };
    default: return { isOk: true, png: fixtures.TINY_PNG_BASE64, svg: TINY_SVG };
  }
}

// Summary: answerEveryJob shall answer each Job of the Page until the stream of the Page ends, at most ANSWER_LIMIT_MS.
// @purity non-pure
async function answerEveryJob(page) {
  let answeredCount = 0;
  const deadlineMs = Date.now() + ANSWER_LIMIT_MS;
  while (!page.isClosed() && Date.now() < deadlineMs) {
    const job = page.jobs()[answeredCount];
    if (job === undefined) {
      await fixtures.delay(10);
      continue;
    }
    answeredCount += 1;
    await page.post("/api/job", { jobId: job.jobId, ...resultOf(job) }).catch(() => undefined);
  }
}

// @purity semi-pure-mutable
function filesIn(folder) {
  return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath || entry.path, entry.name)).split(path.sep).join("/"));
}

// Spec: SCN-426, FR-554, NFR-012
test("SCN-426: The files which the Skills write", { timeout: TEST_LIMIT_MS }, async (t) => {
  const root = fixtures.tempFolder(t, "written");
  const folderOf = (name) => {
    // @purity non-pure
    const folder = path.join(root, name);
    fs.mkdirSync(folder);
    return folder;
  };
  const [user, temp, out, given] = ["user", "temp", "out", "given"].map(folderOf);
  const inputFile = (name, data) => {
    // @purity non-pure
    const file = path.join(given, name);
    fs.writeFileSync(file, data);
    return file;
  };
  const scene = { type: "excalidraw", version: 2, source: "test", elements: [fixtures.element("loaded")], appState: {}, files: {} };
  const files = {
    scene: inputFile("a.excalidraw", JSON.stringify(scene)), png: inputFile("a.png", Buffer.from(fixtures.TINY_PNG_BASE64, "base64")), svg: inputFile("a.svg", TINY_SVG),
  };
  const mcp = await fixtures.startMcp(t, {
    env: { HOME: user, USERPROFILE: user, APPDATA: user, LOCALAPPDATA: user, TEMP: temp, TMP: temp, TMPDIR: temp, npm_config_cache: path.join(root, "npm-cache") },
  });
  const calls = [
    ["create_board", { id: "default", title: "Notes" }], ["open_board", { board: "default" }], ["list_boards", {}], ["rename_board", { board: "default", title: "New" }],
    ["read_status", {}], ["write_answer", { text: "hi" }], ["show_activity", { activity: "working" }], ["draw_mermaid", { source: "graph LR; A-->B" }],
    ["draw_table", { rows: [["a", "b"]] }], ["draw_framework", { framework: "3c" }], ["draw_skeletons", { elements: [{ id: "box", type: "rectangle", x: 0, y: 0 }] }], ["edit_items", { changes: [{ id: "box", width: 50 }] }],
    ["delete_items", { ids: ["box"] }], ["undo_operation", {}], ["scroll_view", { focusId: "box" }], ["arrange_figures", { aspectRatio: "16:9" }], ["read_board", {}], ["read_messages", {}], ["find_cell_at", { x: 0, y: 0 }], ["take_screenshot", { replyForm: "path" }],
    ["save_excalidraw", { folder: out }], ["load_excalidraw", { file: files.scene }], ["export_png", { folder: out }], ["export_svg", { folder: out }],
    ["import_png", { file: files.png }], ["import_svg", { file: files.svg }],
    ["create_board", { id: "second", title: "Second" }], ["archive_board", { board: "second" }], ["unarchive_board", { board: "second" }],
    ["delete_board", { board: "second", isDeletionPermitted: true }], ["close_board", { board: "default" }],
  ];
  const { tools } = (await mcp.rpc("tools/list", {})).result;
  assert.deepEqual([...new Set(calls.map(([name]) => name))].sort(), tools.map((tool) => tool.name).sort(), "each tool is called");

  for (const [name, args] of calls) {
    const { isError, text } = await mcp.tool(name, args);
    assert.equal(isError, false, `${name}: ${text}`);
    if (name !== "create_board" || args.id !== "default") continue;
    const page = await mcp.server.page("default");
    void answerEveryJob(page);
    await page.elements([fixtures.textElement("m1", "hello", { x: 3000 })]);
    await page.send();
  }
  assert.deepEqual(filesIn(user), []);
  const strangers = filesIn(temp).filter((name) => !/^gr-whiteboard\/shot-default-\d+\.png$/.test(name));
  assert.deepEqual(strangers, []);
  assert.deepEqual(filesIn(given).sort(), ["a.excalidraw", "a.png", "a.svg"]);
  assert.deepEqual(filesIn(out).map((name) => path.extname(name)).sort(), [".excalidraw", ".png", ".svg"]);
  assert.deepEqual(fs.readdirSync(root).filter((name) => !["user", "temp", "out", "given", "npm-cache"].includes(name)), []);
});

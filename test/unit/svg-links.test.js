"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createSvgLinks, fileIdOfDataUrl, isPlacedFileId } = require("../../skills/debug-board-server/scripts/lib/svg-links");
const { boardFolderPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");

const SHA256 = "a".repeat(64);
const DATA_URL = "data:image/png;base64,iVBORw0KGgo=";

// @purity non-pure
function makePaths() {
  return boardFolderPaths(fs.mkdtempSync(path.join(os.tmpdir(), "wbs-links-")));
}

// Spec: IMPS-404, IMPS-405
test("the file id of a placed import is the SHA-1 of its dataURL text, as the Page makes it", () => {
  const expected = crypto.createHash("sha1").update(DATA_URL, "utf8").digest("hex");
  assert.equal(fileIdOfDataUrl(DATA_URL), expected);
  assert.equal(isPlacedFileId(expected, DATA_URL), true);
  assert.equal(isPlacedFileId(expected, `${DATA_URL}A`), false);
  assert.equal(isPlacedFileId(null, DATA_URL), false);
});

// Spec: IMPS-548, IMPS-537, IMPS-426
test("add stores {path, sha256, size, createdMs} with v; of gives only the asked ids, without createdMs", () => {
  const paths = makePaths();
  const links = createSvgLinks(() => paths, () => 500);
  assert.equal(fs.existsSync(paths.svgLinks), false, "no file before the first import");
  const fileId = fileIdOfDataUrl(DATA_URL);
  assert.equal(links.add(fileId, { path: "drawing.svg", sha256: SHA256, size: 10 }), true);
  assert.equal(links.add("other-file-id", { path: "b.svg", sha256: SHA256, size: 3 }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).links[fileId], {
    path: "drawing.svg", sha256: SHA256, size: 10, createdMs: 500,
  });
  assert.equal(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).v, 1);
  assert.deepEqual(links.of([fileId, "unknown-id", fileId]), [{ fileId, path: "drawing.svg", sha256: SHA256, size: 10 }]);
  assert.equal(createSvgLinks(() => paths).size(), 2, "a new store reads the file");
});

// Spec: IMPS-548
test("add refuses a link that breaks the form", () => {
  const links = createSvgLinks(((fixed) => () => fixed)(makePaths()));
  assert.equal(links.add("short", { path: "a.svg", sha256: SHA256, size: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "", sha256: SHA256, size: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "a.svg", sha256: "XYZ", size: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "a.svg", sha256: SHA256, size: -1 }), false);
  assert.equal(links.add("good-file-id", null), false);
  assert.equal(links.size(), 0);
});

// Spec: IMPS-413
test("pruneTo drops every link whose file id no Element holds", () => {
  const paths = makePaths();
  const links = createSvgLinks(() => paths);
  links.add("keep-file-id", { path: "a.svg", sha256: SHA256, size: 1 });
  links.add("drop-file-id", { path: "b.svg", sha256: SHA256, size: 1 });
  assert.equal(links.pruneTo(["keep-file-id", "keep-file-id"]), 1);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).links), ["keep-file-id"]);
  assert.equal(links.pruneTo(["keep-file-id"]), 0);
  assert.equal(createSvgLinks(((fixed) => () => fixed)(makePaths())).pruneTo([]), 0);
});

// Spec: IMPS-345, IMPS-346
test("a broken file is kept aside with a warning; a newer v stops the load and stays", () => {
  const paths = makePaths();
  fs.writeFileSync(paths.svgLinks, "{");
  const links = createSvgLinks(() => paths, () => 9);
  assert.equal(links.size(), 0);
  assert.ok(fs.existsSync(`${paths.svgLinks}.broken-9`));
  assert.equal(links.takeWarnings().length, 1);
  const newer = JSON.stringify({ v: 2, links: {} });
  fs.writeFileSync(paths.svgLinks, newer);
  assert.throws(() => createSvgLinks(() => paths), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(paths.svgLinks, "utf8"), newer);
  fs.writeFileSync(paths.svgLinks, JSON.stringify({ links: { "old-file-id": { path: "a.svg", sha256: SHA256, size: 2 } } }));
  assert.equal(createSvgLinks(() => paths).of(["old-file-id"]).length, 1, "no v reads as v 1 (R-277)");
});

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
test("given the dataURL of a placed import, when fileIdOfDataUrl makes its file id, then the id is the SHA-1 of the dataURL text, as the Page makes it", () => {
  assert.equal(fileIdOfDataUrl(DATA_URL), crypto.createHash("sha1").update(DATA_URL, "utf8").digest("hex"));
});

// Spec: IMPS-404, IMPS-405
test("given a file id and a dataURL, when isPlacedFileId checks them, then only the id of that same dataURL text is a placed file id", () => {
  const expected = crypto.createHash("sha1").update(DATA_URL, "utf8").digest("hex");
  assert.equal(isPlacedFileId(expected, DATA_URL), true);
  assert.equal(isPlacedFileId(expected, `${DATA_URL}A`), false);
  assert.equal(isPlacedFileId(null, DATA_URL), false);
});

// Summary: linksWithTwoImports shall make a store in a new Board Folder, add the links of two imports at the time 500, and return the store, the paths, and the first file id.
// @purity non-pure
function linksWithTwoImports() {
  const paths = makePaths();
  const links = createSvgLinks(() => paths, () => 500);
  const fileId = fileIdOfDataUrl(DATA_URL);
  assert.equal(links.add(fileId, { path: "drawing.svg", sha256: SHA256, sizeBytes: 10 }), true);
  assert.equal(links.add("other-file-id", { path: "b.svg", sha256: SHA256, sizeBytes: 3 }), true);
  return { links, paths, fileId };
}

// Spec: IMPS-548, IMPS-537
test("given a Board with no import, when add stores the link of an import, then the file is made with path, sha256, sizeBytes, createdMs, and formatVersion 1", () => {
  const paths = makePaths();
  const links = createSvgLinks(() => paths, () => 500);
  assert.equal(fs.existsSync(paths.svgLinks), false, "no file before the first import");
  const fileId = fileIdOfDataUrl(DATA_URL);
  assert.equal(links.add(fileId, { path: "drawing.svg", sha256: SHA256, sizeBytes: 10 }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).originalSvgFiles[fileId], {
    path: "drawing.svg", sha256: SHA256, sizeBytes: 10, createdMs: 500,
  });
  assert.equal(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).formatVersion, 1);
});

// Spec: IMPS-548, IMPS-426
test("given stored links, when linksOf asks for some ids, then it gives only the asked links that exist, once each and without createdMs", () => {
  const { links, fileId } = linksWithTwoImports();
  assert.deepEqual(links.linksOf([fileId, "unknown-id", fileId]), [{ fileId, path: "drawing.svg", sha256: SHA256, sizeBytes: 10 }]);
});

// Spec: IMPS-548
test("given a stored file of links, when a new store starts, then it reads the links of the file", () => {
  const { paths } = linksWithTwoImports();
  assert.equal(createSvgLinks(() => paths).size(), 2, "a new store reads the file");
});

// Spec: IMPS-548
test("given a link with a short id, an empty path, a bad sha256, a negative size, or no link, when add stores it, then add refuses it and stores nothing", () => {
  const links = createSvgLinks(((fixed) => () => fixed)(makePaths()));
  assert.equal(links.add("short", { path: "a.svg", sha256: SHA256, sizeBytes: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "", sha256: SHA256, sizeBytes: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "a.svg", sha256: "XYZ", sizeBytes: 1 }), false);
  assert.equal(links.add("good-file-id", { path: "a.svg", sha256: SHA256, sizeBytes: -1 }), false);
  assert.equal(links.add("good-file-id", null), false);
  assert.equal(links.size(), 0);
});

// Spec: IMPS-413
test("given links of which no Element holds one, when pruneTo runs with the ids of the Elements, then it drops that link and tells how many it dropped", () => {
  const paths = makePaths();
  const links = createSvgLinks(() => paths);
  links.add("keep-file-id", { path: "a.svg", sha256: SHA256, sizeBytes: 1 });
  links.add("drop-file-id", { path: "b.svg", sha256: SHA256, sizeBytes: 1 });
  assert.equal(links.pruneTo(["keep-file-id", "keep-file-id"]), 1);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(paths.svgLinks, "utf8")).originalSvgFiles), ["keep-file-id"]);
  assert.equal(links.pruneTo(["keep-file-id"]), 0);
  assert.equal(createSvgLinks(((fixed) => () => fixed)(makePaths())).pruneTo([]), 0);
});

// Spec: IMPS-345
test("given a broken file of links, when a store starts, then the file is kept aside with a warning and the store is empty", () => {
  const paths = makePaths();
  fs.writeFileSync(paths.svgLinks, "{");
  const links = createSvgLinks(() => paths, () => 9);
  assert.equal(links.size(), 0);
  assert.ok(fs.existsSync(`${paths.svgLinks}.broken-9`));
  assert.equal(links.takeWarnings().length, 1);
});

// Spec: IMPS-345, IMPS-346
test("given a file of links of a newer version, when a store starts, then the load stops with UnsupportedDataVersion and the file stays", () => {
  const paths = makePaths();
  const newer = JSON.stringify({ formatVersion: 2, originalSvgFiles: {} });
  fs.writeFileSync(paths.svgLinks, newer);
  assert.throws(() => createSvgLinks(() => paths), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(paths.svgLinks, "utf8"), newer);
});

// Why: Ruling R-277 of the owner: a data file with no formatVersion is of version 1.
// Spec: IMPS-542, IMPS-345
test("given a file of links with no formatVersion, when a store starts, then it reads as version 1", () => {
  const paths = makePaths();
  fs.writeFileSync(paths.svgLinks, JSON.stringify({ originalSvgFiles: { "old-file-id": { path: "a.svg", sha256: SHA256, sizeBytes: 2 } } }));
  assert.equal(createSvgLinks(() => paths).linksOf(["old-file-id"]).length, 1, "no formatVersion reads as version 1 (R-277)");
});

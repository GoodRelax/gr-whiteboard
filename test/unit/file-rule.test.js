"use strict";

// Summary: Tests of FileRule: absolute paths only, the real file behind a link, the type and size limits, and no write over a file.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { readUserFile, resolveUserFolder, writeNewFile } = require("../../skills/talk-on-board/scripts/lib/file-rule");

const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "wbm-files-"));
const MD = Object.freeze({ types: [".md"], encoding: "utf8" });

test.after(() => fs.rmSync(FOLDER, { recursive: true, force: true }));

// Spec: FR-272, FR-547, FR-546
test("given an absolute path of a known type, also with .. in it, when readUserFile reads it, then it gives the content of the real file", () => {
  const good = path.join(FOLDER, "a.md");
  fs.writeFileSync(good, "\uFEFFtext");
  assert.equal(readUserFile(good, MD).data, "text");
  assert.ok(Buffer.isBuffer(readUserFile(good, { types: [".md"] }).data));
  fs.mkdirSync(path.join(FOLDER, "x"));
  assert.equal(readUserFile(`${FOLDER}${path.sep}x${path.sep}..${path.sep}a.md`, MD).path, fs.realpathSync(good), "a path with .. counts by its real file");
});

// Spec: IMPS-184, FR-272, FR-631
test("given a relative path, a missing file, or a folder, when readUserFile reads it, then it refuses with an error that names the field and the path", () => {
  const refusals = [
    ["a.md", "InvalidArguments"], [path.join("..", "a.md"), "InvalidArguments"], [path.join(FOLDER, "none.md"), "UnknownRoute"], [FOLDER, "InvalidSource"],
  ];
  for (const [file, code] of refusals) {
    assert.throws(() => readUserFile(file, MD), (error) => error.code === code && error.detail.startsWith("field=file ")
      && error.detail.includes(`path=${JSON.stringify(file)}`), file);
  }
});

// Spec: FR-272, FR-547
test("given a file of another type or a folder with a known type, when readUserFile reads it, then it refuses with InvalidSource", () => {
  fs.writeFileSync(path.join(FOLDER, "b.txt"), "x");
  assert.throws(() => readUserFile(path.join(FOLDER, "b.txt"), MD), (error) => error.code === "InvalidSource");
  fs.mkdirSync(path.join(FOLDER, "folder.md"));
  assert.throws(() => readUserFile(path.join(FOLDER, "folder.md"), MD), (error) => error.code === "InvalidSource");
});

// Spec: FR-272, FR-547
test("given files at the size limit and one byte above it, when readUserFile reads them, then it takes the file at the limit and refuses the larger one", () => {
  const edge = path.join(FOLDER, "edge.md");
  fs.writeFileSync(edge, "x".repeat(10));
  assert.equal(readUserFile(edge, { ...MD, maxBytes: 10 }).data.length, 10);
  assert.throws(() => readUserFile(edge, { ...MD, maxBytes: 9 }), (error) => error.code === "InvalidSource");
  fs.truncateSync(edge, 2 * 1024 * 1024);
  assert.equal(readUserFile(edge, MD).data.length, 2 * 1024 * 1024, "without maxBytes, the limit is 2 MB");
  fs.truncateSync(edge, 2 * 1024 * 1024 + 1);
  assert.throws(() => readUserFile(edge, MD), (error) => error.code === "InvalidSource");
});

// Spec: FR-272, FR-546
test("given a link of a known type to a file of another type, when readUserFile reads the link, then it refuses with InvalidSource", (t) => {
  const secret = path.join(FOLDER, "secret.txt");
  fs.writeFileSync(secret, "s");
  try {
    fs.symlinkSync(secret, path.join(FOLDER, "link.md"));
  } catch (error) {
    t.skip("this account may not make links");
    return;
  }
  assert.throws(() => readUserFile(path.join(FOLDER, "link.md"), MD), (error) => error.code === "InvalidSource");
});

// Spec: FR-273, FR-275
test("given a relative folder, a missing folder, or a file, when resolveUserFolder checks it, then it refuses", () => {
  const file = path.join(FOLDER, "plain.txt");
  fs.writeFileSync(file, "x");
  assert.throws(() => resolveUserFolder("boards"), (error) => error.code === "InvalidArguments");
  assert.throws(() => resolveUserFolder(path.join(FOLDER, "nope")), (error) => error.code === "UnknownRoute");
  assert.throws(() => resolveUserFolder(file), (error) => error.code === "InvalidArguments");
});

// Spec: FR-273, FR-275, IMPS-379, IMPS-387
test("given an existing absolute folder, when writeNewFile writes a name twice, then the first write makes the file and the second refuses with FileExists and keeps the file", () => {
  const folder = resolveUserFolder(FOLDER);
  const full = writeNewFile(folder, "new.svg", "one");
  assert.equal(fs.readFileSync(full, "utf8"), "one");
  assert.throws(() => writeNewFile(folder, "new.svg", "two"), (error) => error.code === "FileExists");
  assert.equal(fs.readFileSync(full, "utf8"), "one");
});

// Spec: IMPS-379, FR-554
test("given a disk that fails during a write, when writeNewFile writes, then it throws the fault of the disk and leaves no part of the file", (t) => {
  const folder = fs.mkdtempSync(path.join(FOLDER, "full-"));
  const failingWrite = t.mock.method(fs, "writeFileSync", () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); });
  assert.throws(() => writeNewFile(folder, "half.svg", "data"), { code: "ENOSPC" });
  failingWrite.mock.restore();
  assert.deepEqual(fs.readdirSync(folder), []);
});

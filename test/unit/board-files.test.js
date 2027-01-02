"use strict";

// Summary: Tests of BoardFiles, the checks for image files.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parsedImageFile, addFiles, MAX_FILE_CHARS, MAX_TOTAL_CHARS } = require("../../skills/debug-board-server/scripts/lib/board-files");

// @purity pure
function png(id, extraChars = 0) {
  return { id, mimeType: "image/png", dataURL: "data:image/png;base64," + "A".repeat(4 + extraChars), created: 1 };
}

// Spec: FR-083
test("parsedImageFile takes a PNG or JPEG file", () => {
  assert.ok(parsedImageFile(png("abcdefgh")).file);
  assert.ok(parsedImageFile({ id: "abcdefgh", mimeType: "image/jpeg", dataURL: "data:image/jpeg;base64,AAAA" }).file);
});

// Spec: FR-083, TRM-145
test("given an SVG file, parsedImageFile refuses it with typeNotAllowed", () => {
  assert.equal(parsedImageFile({ id: "abcdefgh", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AAAA" }).reason, "typeNotAllowed");
});

// Spec: FR-083, TRM-145
test("given a data URL of another type, a bad id, or no file, parsedImageFile refuses it with broken", () => {
  assert.equal(parsedImageFile({ ...png("abcdefgh"), mimeType: "image/jpeg" }).reason, "broken");
  assert.equal(parsedImageFile(png("../../evil")).reason, "broken");
  assert.equal(parsedImageFile(png("short")).reason, "broken");
  assert.equal(parsedImageFile(null).reason, "broken");
});

// Spec: FR-083, TRM-145
test("given a file above the file limit, parsedImageFile refuses it with tooLarge", () => {
  assert.equal(parsedImageFile(png("abcdefgh", MAX_FILE_CHARS)).reason, "tooLarge");
});

// Spec: FR-083
test("parsedImageFile keeps only the known fields", () => {
  const { file } = parsedImageFile({ ...png("abcdefgh"), extra: "x" });
  assert.deepEqual(Object.keys(file).sort(), ["created", "dataURL", "id", "mimeType"]);
});

// Spec: TRM-145
test("a file with no time of making keeps no created, and no 0 in its place", () => {
  const { created, ...noTime } = png("abcdefgh");
  assert.equal("created" in parsedImageFile(noTime).file, false);
});

// Spec: FR-083
test("addFiles adds a new file once and refuses a file of another type", () => {
  const files = new Map();
  const first = addFiles(files, [png("aaaaaaaa"), png("aaaaaaaa"), { id: "bbbbbbbb", mimeType: "text/html" }]);
  assert.deepEqual(first.added.map((file) => file.id), ["aaaaaaaa"]);
  assert.deepEqual(first.rejected.map((refusal) => refusal.id), ["bbbbbbbb"]);
  assert.equal(addFiles(files, [png("aaaaaaaa")]).added.length, 0);
});

// Spec: FR-083, TRM-145
test("given a full total, addFiles refuses the next file with noRoom", () => {
  const halfFileChars = Math.floor(MAX_FILE_CHARS / 2);
  const full = new Map();
  // Why: The loop has a limit, so a store that never fills fails the test instead of hanging it.
  const maxRounds = Math.ceil(MAX_TOTAL_CHARS / halfFileChars) + 2;
  let addedCount = 0;
  let refusalReason = null;
  for (; addedCount < maxRounds; addedCount += 1) {
    const result = addFiles(full, [png(`big${String(addedCount).padStart(5, "0")}`, halfFileChars)]);
    if (result.rejected.length > 0) {
      refusalReason = result.rejected[0].reason;
      break;
    }
  }
  assert.equal(refusalReason, "noRoom");
  assert.ok(addedCount * halfFileChars <= MAX_TOTAL_CHARS);
});

// Spec: FR-083
test("given a value that is not a list, addFiles adds nothing", () => {
  assert.equal(addFiles(new Map(), "not a list").added.length, 0);
});

"use strict";

// Summary: Tests of frame.js of consult-on-board as a child process: the spec, the Slots, the nearest Slot, the Skeletons, and the refusals.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const FRAME = path.join(ROOT, "skills", "consult-on-board", "scripts", "frame.js");
const { HELP_COLOR } = require(path.join(ROOT, "skills", "talk-on-board", "scripts", "lib", "frame-builder"));

// Summary: runFrameCli shall run frame.js with `args` and return the exit code, the parsed standard output, and standard error.
// @purity non-pure
function runFrameCli(args) {
  const frameRun = spawnSync(process.execPath, [FRAME, ...args], { encoding: "utf8", windowsHide: true });
  return { status: frameRun.status, output: JSON.parse(frameRun.stdout), stderr: frameRun.stderr };
}

// Why: The rules of the Board for a drawing: unique ids, no roundness, no negative size, no empty text, finite places.
// @purity pure
function assertDrawable(elements, label) {
  const ids = new Set();
  for (const element of elements) {
    assert.ok(!ids.has(element.id), `${label}: duplicate id ${element.id}`);
    ids.add(element.id);
    assert.ok(!("roundness" in element), `${label}: roundness on ${element.id}`);
    assert.ok((element.width ?? 0) >= 0 && (element.height ?? 0) >= 0, `${label}: negative size on ${element.id}`);
    if (element.type === "text") assert.ok(element.text, `${label}: empty text ${element.id}`);
    assert.ok(Number.isFinite(element.x) && Number.isFinite(element.y), `${label}: bad place on ${element.id}`);
  }
}

// Summary: writeTempJson shall write `value` as JSON into a new temporary folder that the test removes, and return the file path.
// @purity non-pure
function writeTempJson(t, name, value) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "frame-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, name);
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}

// Summary: writeSwotSpecFile shall write the spec of swot, as frame.js --spec prints it, into a temporary file and return the file path.
// @purity non-pure
function writeSwotSpecFile(t) {
  const spec = runFrameCli(["--spec", "swot", "--subject", "Noodle shop", "--lang", "en"]);
  assert.equal(spec.status, 0, spec.stderr);
  return writeTempJson(t, "swot.json", spec.output);
}

// Spec: FR-342
test("given swot, a subject, and --lang en, when frame.js --spec runs, then it prints the spec with the title and the labels in English", () => {
  const spec = runFrameCli(["--spec", "swot", "--subject", "Noodle shop", "--lang", "en"]);
  assert.equal(spec.status, 0, spec.stderr);
  assert.deepEqual([spec.output.shape, spec.output.prefix, spec.output.title], ["cross", "swot", "SWOT Analysis  Noodle shop"]);
  assert.equal(spec.output.frameParts.quadrants[0], "S Strengths", "the labels are texts in the language of --lang");
});

// Spec: FR-345
test("given the spec file of swot, when frame.js --slots runs, then it prints the four Slots as slotNumber, x, and y", (t) => {
  const slots = runFrameCli(["--slots", writeSwotSpecFile(t)]);
  assert.equal(slots.output.length, 4);
  assert.deepEqual(Object.keys(slots.output[0]), ["slotNumber", "x", "y"]);
});

// Spec: FR-346
test("given the point of the fourth Slot of swot, when frame.js --locate runs, then it prints slotNumber 4 at distancePx 0", (t) => {
  const file = writeSwotSpecFile(t);
  const slots = runFrameCli(["--slots", file]);
  const near = runFrameCli(["--locate", file, String(slots.output[3].x), String(slots.output[3].y)]);
  assert.deepEqual([near.output.slotNumber, near.output.distancePx], [4, 0]);
});

// Spec: FR-344, FR-349
test("given swot, a prefix, and --lang ja, when frame.js --id runs, then it prints drawable Skeletons that start with the title", () => {
  const byId = runFrameCli(["--id", "swot", "--prefix", "sw1", "--lang", "ja"]);
  assert.equal(byId.status, 0, byId.stderr);
  assert.equal(byId.output[0].id, "sw1-title");
  assertDrawable(byId.output, "frame.js --id");
});

// Spec: FR-343, FR-347, FR-349, FR-1200
test("given a list of one spec of kpt with an example and at, when frame.js FILE runs, then the frame starts at at and the example is gray", (t) => {
  const spec = { ...runFrameCli(["--spec", "kpt"]).output, examples: [{ slotNumber: 2, text: "e.g. late replies" }] };
  const sheet = runFrameCli([writeTempJson(t, "kpt.json", [{ ...spec, at: { x: 500, y: 700 } }])]);
  const example = sheet.output.find((element) => element.id === "kpt-ex2");
  assert.deepEqual([example.strokeColor, example.fontSize], [HELP_COLOR, 20]);
  assert.deepEqual([sheet.output[0].x, sheet.output[0].y], [500, 700]);
});

// Spec: SCN-409, UC-25.OK, FR-282, FR-350, FR-634, FR-635
for (const [fault, spec] of [["the shape spiral", { shape: "spiral", prefix: "p" }], ["the prefix a-b", { shape: "list", prefix: "a-b", frameParts: { items: ["a"] } }],
  ["a prefix of 13 letters", { shape: "list", prefix: "abcdefghijklm", frameParts: { items: ["a"] } }]]) {
  test(`SCN-409: A spec which frame.js refuses - ${fault}`, (t) => {
    const refused = spawnSync(process.execPath, [FRAME, writeTempJson(t, "bad.json", spec)], { encoding: "utf8", windowsHide: true });
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
    assert.match(refused.stderr, /^frame\.js: [^\n]+\n$/);
  });
}

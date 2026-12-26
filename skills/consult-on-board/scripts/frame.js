#!/usr/bin/env node
"use strict";

// Summary: FrameCli (Adapter) shall print the spec, the Skeletons, the slots, or the nearest slot of a frame, built by frame-builder.js.
// Spec: FR-342, FR-343, FR-344, FR-345, FR-346, FR-347, FR-349, FR-350, FR-282, FR-634, FR-635, IMPS-711, ADR-52
// Why: The frame of a framework of the data is drawn by the MCP tool `draw_framework`; this command line uses the
// same frame builder (`frame-builder.js` of talk-on-board), so its slots match the drawn frame. Usage:
//   node frame.js --spec ID [--subject S] [--lang en|ja]       print the spec of a framework, to change and draw with a file
//   node frame.js FILE                                          print the Skeletons of a spec (or of a spec on stdin)
//   node frame.js --id ID [--subject S] [--prefix P] [--lang en|ja]   print the Skeletons of a framework of the data
//   node frame.js --slots FILE                                  print the slots of a spec as [{slotNumber, x, y}]
//   node frame.js --locate FILE X Y                             print the slot nearest to X,Y as {slotNumber, x, y, distancePx}
// Why: A spec is `{shape, prefix, title, guide, frameParts, frameLayout?, examples?}`, or a list of specs, each with
// `at {x, y}` (FR-347). Its labels are texts in one language. `examples` is `[{slotNumber, text}]`: one gray example per slot
// number. Places count from the top left corner of the frame (0,0).

const fs = require("fs");
const path = require("path");
const {
  buildFrame, exampleSkeletons, frameSpecOf, frameworkEntryOf, nearestSlotOf,
} = require("../../talk-on-board/scripts/lib/frame-builder");

const DATA_FILE = path.join(__dirname, "..", "data", "frameworks.json");

// Summary: optionOf shall return the value after the flag `name` in `args`, or undefined without the flag.
// @purity pure
function optionOf(args, name) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : undefined;
}

// Summary: defaultPrefixOf shall return the prefix of a framework without `--prefix`: the letters and digits of its id, at most 12.
// @purity pure
function defaultPrefixOf(id) {
  return String(id).replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
}

// Summary: specOfFramework shall return the spec of the framework `id` of frameworks.json, as FR-342 says.
// Spec: FR-342, FR-344
// @purity semi-pure-mutable
function specOfFramework(id, args) {
  const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  return frameSpecOf(frameworkEntryOf(data, id), {
    subject: optionOf(args, "--subject"), language: optionOf(args, "--lang"), prefix: optionOf(args, "--prefix") || defaultPrefixOf(id),
  });
}

// Summary: specOfFile shall return the spec in the file `file`, or on stdin without a file.
// Spec: FR-343
// @purity semi-pure-mutable
function specOfFile(file) {
  const text = file === undefined ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`the spec is not JSON: ${error.message}`);
  }
}

// Summary: framedSkeletons shall return the Skeletons of one spec: the frame, then its gray examples.
// Spec: FR-343, FR-349
// @purity pure
function framedSkeletons(spec) {
  const frame = buildFrame(spec);
  const examples = Array.isArray(spec.examples) ? spec.examples.map((example) => ({ slotNumber: example.slotNumber, text: example.text })) : [];
  return [...frame.elements, ...exampleSkeletons(frame.slots, examples, spec.prefix)];
}

// Summary: sheetSkeletons shall return the Skeletons of a spec, or of a list of specs each moved to its `at`.
// Spec: FR-343, FR-347
// @purity pure
function sheetSkeletons(input) {
  if (!Array.isArray(input)) return framedSkeletons(input);
  return input.flatMap((spec) => {
    // @purity pure
    const dx = (spec && spec.at && spec.at.x) || 0;
    const dy = (spec && spec.at && spec.at.y) || 0;
    return framedSkeletons(spec).map((element) => ({ ...element, x: Math.round(element.x + dx), y: Math.round(element.y + dy) }));
  });
}

// Summary: placeOf shall return a slot in the form of FR-345: `{slotNumber, x, y}`.
// Spec: FR-345
// @purity pure
function placeOf(slot) {
  return { slotNumber: slot.slotNumber, x: slot.x, y: slot.y };
}

// Summary: outputOf shall return the value that the command of `args` prints.
// Spec: FR-342, FR-343, FR-344, FR-345, FR-346
// @purity semi-pure-mutable
function outputOf(args) {
  if (args[0] === "--spec") return specOfFramework(args[1], args);
  if (args[0] === "--id") return framedSkeletons(specOfFramework(args[1], args));
  if (args[0] === "--slots") return buildFrame(specOfFile(args[1])).slots.map(placeOf);
  if (args[0] === "--locate") {
    const nearest = nearestSlotOf(buildFrame(specOfFile(args[1])).slots, Number(args[2]), Number(args[3]));
    return { ...placeOf(nearest), distancePx: nearest.distancePx };
  }
  return sheetSkeletons(specOfFile(args[0]));
}

// Summary: main shall print the output as one JSON line, or one error line `frame.js: <message>` on standard error with exit code 1.
// Spec: FR-282, FR-634, FR-635
// @purity non-pure
function main() {
  try {
    process.stdout.write(`${JSON.stringify(outputOf(process.argv.slice(2)))}\n`);
  } catch (error) {
    process.stderr.write(`frame.js: ${String(error.message).replace(/\s+/g, " ")}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { outputOf };

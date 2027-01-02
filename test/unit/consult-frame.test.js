"use strict";

// Summary: Unit tests of the frames of consult-on-board: frameworks.json version 2 and the frame builder of each shape (frame.js as a process: test/integration/frame-cli.test.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SKILL = path.join(ROOT, "skills", "consult-on-board");
const {
  BUILDERS, HELP_COLOR, buildFrameworkFrame, exampleSkeletons, frameworkEntryOf, nearestSlotOf,
} = require(path.join(ROOT, "skills", "talk-on-board", "scripts", "lib", "frame-builder"));
const DATA = JSON.parse(fs.readFileSync(path.join(SKILL, "data", "frameworks.json"), "utf8"));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "schema", "frameworks.schema.json"), "utf8"));
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const OUTER_LINE = /-(h0|v0)$/;

// Why: The part of JSON Schema 2020-12 that frameworks.schema.json uses: $ref to #/$defs, type, const, enum,
// pattern, minLength, maxLength, minimum, maximum, minItems, maxItems, uniqueItems, items, required,
// properties, additionalProperties false, not, oneOf, anyOf, allOf, if/then, and the schema false.
function schemaErrors(schema, value, where = "$") {
  if (schema === false) return [`${where}: not allowed`];
  if (schema === true || schema === undefined) return [];
  if (schema.$ref) return schemaErrors(SCHEMA.$defs[schema.$ref.replace("#/$defs/", "")], value, where);
  const isObject = value !== null && typeof value === "object" && !Array.isArray(value);
  const typeOk = {
    object: isObject,
    array: Array.isArray(value),
    string: typeof value === "string",
    integer: Number.isInteger(value),
    number: typeof value === "number",
    boolean: typeof value === "boolean",
  };
  if (schema.type && !typeOk[schema.type]) return [`${where}: not ${schema.type}`];
  const errors = [];
  if ("const" in schema && value !== schema.const) errors.push(`${where}: not ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${where}: ${value} not in enum`);
  if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${where}: pattern`);
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${where}: minLength`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${where}: maxLength`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${where}: minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${where}: maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${where}: minItems`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${where}: maxItems`);
    if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) errors.push(`${where}: uniqueItems`);
    if (schema.items) value.forEach((item, index) => errors.push(...schemaErrors(schema.items, item, `${where}[${index}]`)));
  }
  if (isObject) {
    for (const key of schema.required || []) if (!(key in value)) errors.push(`${where}: missing ${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties && key in schema.properties) errors.push(...schemaErrors(schema.properties[key], item, `${where}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${where}: extra ${key}`);
    }
  }
  if (schema.not && schemaErrors(schema.not, value, where).length === 0) errors.push(`${where}: matches not`);
  if (schema.anyOf && !schema.anyOf.some((item) => schemaErrors(item, value, where).length === 0)) errors.push(`${where}: no anyOf`);
  if (schema.oneOf && schema.oneOf.filter((item) => schemaErrors(item, value, where).length === 0).length !== 1) errors.push(`${where}: not oneOf`);
  for (const item of schema.allOf || []) errors.push(...schemaErrors(item, value, where));
  if (schema.if && schemaErrors(schema.if, value, where).length === 0) errors.push(...schemaErrors(schema.then, value, where));
  return errors;
}

// Why: The labels below a value: every object with a string `en`.
function labelsOf(value, found = []) {
  if (Array.isArray(value)) value.forEach((item) => labelsOf(item, found));
  else if (value && typeof value === "object") {
    if (typeof value.en === "string") found.push(value);
    else Object.values(value).forEach((item) => labelsOf(item, found));
  }
  return found;
}

// Why: The rules of the Board for a drawing: unique ids, no roundness, no negative size, no empty text, finite places.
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

// Spec: SCN-610, UC-25.OK, FR-1167, IMPS-712
test("SCN-610: The data of the frameworks - each of the 125 entries is valid against frameworks.schema.json", () => {
  assert.equal(DATA.frameworks.length, 125);
  assert.deepEqual(schemaErrors(SCHEMA, DATA), []);
});

// Spec: SCN-610, UC-25.OK, FR-1167, IMPS-547
test("SCN-610: The data of the frameworks - no label holds two languages in one value", () => {
  const mixed = [];
  for (const entry of DATA.frameworks) {
    for (const label of labelsOf([entry.displayName, entry.guide, entry.frameParts])) if (JAPANESE.test(label.en)) mixed.push(`${entry.id}: en ${label.en}`);
    // Why: A Japanese name may be written in Latin letters (Will Can Must), so only the labels of a frame are checked for English words.
    for (const label of labelsOf(entry.frameParts)) if (typeof label.ja === "string" && /[a-z]{2,}/.test(label.ja)) mixed.push(`${entry.id}: ja ${label.ja}`);
  }
  assert.deepEqual(mixed, []);
});

// Spec: IMPS-547
test("should give each entry of frameworks.json an id of its own", () => {
  assert.equal(new Set(DATA.frameworks.map((entry) => entry.id)).size, DATA.frameworks.length);
});

// Spec: IMPS-547
test("should take each purpose of an entry from the list purposes of frameworks.json", () => {
  for (const entry of DATA.frameworks) for (const purpose of entry.purposes) assert.ok(DATA.purposes.includes(purpose), `${entry.id}: ${purpose}`);
});

// Spec: IMPS-547, FR-1165
test("should name with skill only the three Skills five-whys, four-forms, and issue-driven, each with its SKILL.md", () => {
  const withSkill = DATA.frameworks.filter((entry) => entry.skill);
  assert.deepEqual(withSkill.map((entry) => entry.skill).sort(), ["five-whys", "four-forms", "issue-driven"]);
  for (const entry of withSkill) assert.ok(fs.existsSync(path.join(SKILL, "..", entry.skill, "SKILL.md")), entry.skill);
});

// Spec: FR-348, FR-1167
test("should have one builder for each shape name of frameworks.schema.json", () => {
  assert.deepEqual(Object.keys(BUILDERS).sort(), [...SCHEMA.$defs.shapeName.enum].sort());
});

// Spec: SCN-609, UC-25.OK, FR-1166, FR-1167, IMPS-712
test("SCN-609: Only Mandalart has an outer frame - the frame of each entry has outer lines exactly when the shape is boxGrid", () => {
  for (const entry of DATA.frameworks.filter((item) => !item.skill)) {
    for (const language of ["en", "ja"]) {
      const frame = buildFrameworkFrame(entry, { prefix: "p", language, subject: "S" });
      assertDrawable(frame.elements, `${entry.id} ${language}`);
      assert.equal(frame.elements.some((element) => OUTER_LINE.test(element.id)), entry.shape === "boxGrid", entry.id);
    }
  }
});

// Spec: SCN-609, UC-25.OK, FR-1166
test("SCN-609: Only Mandalart has an outer frame - Mandalart has every edge of every box", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "mandalart"), { prefix: "m" });
  const lines = frame.elements.filter((element) => element.type === "line").map((element) => element.id).sort();
  assert.deepEqual(lines, ["m-h0", "m-h1", "m-h2", "m-h3", "m-v0", "m-v1", "m-v2", "m-v3"]);
});

// Spec: FR-1166, FR-345
test("given Mandalart, when the frame is built, then eight empty Slots stand around the theme", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "mandalart"), { prefix: "m" });
  assert.equal(frame.slots.length, 8);
});

// Spec: FR-1256
test("given Mandalart, when the frame is built, then the center shows the subject or the localized theme heading", () => {
  const entry = frameworkEntryOf(DATA, "mandalart");
  const subject = "\u5e74\u672b\u306e\u5927\u6383\u9664";
  const withSubject = buildFrameworkFrame(entry, { prefix: "m", language: "ja", subject });
  const withHeading = buildFrameworkFrame(entry, { prefix: "m", language: "ja" });
  assert.equal(withSubject.elements.find((element) => element.id === "m-r2c2").text, subject);
  assert.equal(withHeading.elements.find((element) => element.id === "m-r2c2").text, "\u30c6\u30fc\u30de");
  assert.deepEqual(withSubject.slots, withHeading.slots);
});

// Spec: SCN-606, UC-25.OK, FR-1161, FR-1162
test("SCN-606: A framework from the tool - the frame of pros-cons has the title with the subject and the two column headings", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "pros-cons"), { prefix: "t1", subject: "Send a hand-written CV" });
  assert.equal(frame.shape, "table");
  const byId = new Map(frame.elements.map((element) => [element.id, element]));
  assert.equal(byId.get("t1-title").text, "Pros and Cons List  Send a hand-written CV");
  assert.deepEqual([byId.get("t1-r1c1").text, byId.get("t1-r1c2").text], ["Pros", "Cons"]);
});

// Spec: FR-336, FR-349
test("given a frame of pros-cons, when the frame is built, then the guide under the title is gray", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "pros-cons"), { prefix: "t1", subject: "Send a hand-written CV" });
  assert.equal(frame.elements.find((element) => element.id === "t1-guide").strokeColor, HELP_COLOR);
});

// Spec: SCN-607, UC-25.OK, FR-1163, FR-338
test("SCN-607: The language of a frame", () => {
  const entry = frameworkEntryOf(DATA, "pros-cons");
  const frame = buildFrameworkFrame(entry, { prefix: "t1", language: "ja" });
  const texts = frame.elements.filter((element) => element.type === "text").map((element) => element.text);
  for (const heading of entry.frameParts.columnHeadings) {
    assert.ok(texts.includes(heading.ja), heading.ja);
    assert.ok(!texts.includes(heading.en), heading.en);
  }
  assert.equal(texts[0], entry.displayName.ja);
});

// Spec: FR-1163, IMPS-547
test("given a label without ja, when the frame is built in ja, then the label shows its en text", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "kpi-tree"), { prefix: "k", language: "ja" });
  assert.ok(frame.elements.some((element) => element.text === "KGI"));
  const named = buildFrameworkFrame(frameworkEntryOf(DATA, "5w1h"), { prefix: "w", language: "ja" });
  assert.equal(named.elements[0].text, "5W1H");
});

// Spec: SCN-608, UC-25.OK, FR-1164, FR-1165
test("SCN-608: A framework which the tool does not draw", () => {
  assert.throws(() => frameworkEntryOf(DATA, "pain-thing"), { code: "UnknownFramework" });
  assert.throws(() => frameworkEntryOf(DATA, "5-whys"), { code: "FrameworkNeedsSkill", skill: "five-whys" });
});

// Spec: FR-348
test("given the cross of swot, when the frame is built, then it has two double-headed axes", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "swot"), { prefix: "x" });
  const axes = frame.elements.filter((element) => element.type === "arrow");
  assert.equal(axes.length, 2);
  for (const axis of axes) assert.deepEqual([axis.startArrowhead, axis.endArrowhead], ["arrow", "arrow"]);
});

// Spec: FR-348
test("given the cross of swot, when the frame is built, then the four corner labels mirror each other", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "swot"), { prefix: "x" });
  const quadrant = Object.fromEntries(frame.elements.filter((element) => /-q\d$/.test(element.id)).map((element) => [element.id.slice(-2), element]));
  assert.equal(quadrant.q1.x, quadrant.q3.x);
  assert.equal(quadrant.q1.y, quadrant.q2.y);
  assert.ok(quadrant.q2.x > quadrant.q1.x && quadrant.q3.y > quadrant.q1.y);
});

// Spec: FR-348
test("given a canvas of three areas, when the frame is built, then each shared edge is one line and no outer frame is drawn", () => {
  const entry = {
    shape: "canvas",
    name: { en: "C" },
    frameParts: { areas: [{ x: 0, y: 0, widthGridUnits: 1, heightGridUnits: 1, label: { en: "a" } }, { x: 1, y: 0, widthGridUnits: 1, heightGridUnits: 1, label: { en: "b" } }, { x: 0, y: 1, widthGridUnits: 2, heightGridUnits: 1, label: { en: "c" } }] },
  };
  const frame = buildFrameworkFrame(entry, { prefix: "c" });
  const top = frame.elements.find((element) => element.id === "c-area1").y - 12;
  const keys = frame.elements.filter((element) => element.type === "line").map((line) => `${line.x},${line.y - top},${line.points[1][0]},${line.points[1][1]}`);
  assert.deepEqual(keys.sort(), ["0,230,460,0", "230,0,0,230"]);
});

// Spec: FR-348
test("given the three-set Venn of will-can-must, when the frame is built, then the circles overlap closely", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "will-can-must"), { prefix: "v" });
  const [first, second] = frame.elements.filter((element) => element.type === "ellipse");
  assert.ok(second.x - first.x <= 0.9 * 300);
});

// Spec: FR-348, FR-345
test("given the three-set Venn of will-can-must, when the frame is built, then its seven Slots are centered", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "will-can-must"), { prefix: "v" });
  assert.equal(frame.slots.length, 7);
  assert.ok(frame.slots.every((slot) => slot.isCentered));
});

// Spec: FR-1200, FR-349, FR-345
test("given examples for the Slots 1 and 3 of kpt, when the example Skeletons are made, then each stands gray in its Slot", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "kpt"), { prefix: "k" });
  assert.deepEqual(frame.slots.map((slot) => slot.slotNumber), [1, 2, 3]);
  const examples = exampleSkeletons(frame.slots, [{ slotNumber: 1, text: "e.g. one" }, { slotNumber: 3, text: "e.g. three" }], "k");
  assert.deepEqual(examples.map((example) => example.id), ["k-ex1", "k-ex3"]);
  for (const example of examples) assert.deepEqual([example.strokeColor, example.fontSize], [HELP_COLOR, 20]);
});

// Spec: FR-1200
test("given an example for the Slot 4 of kpt, which has 3 Slots, when the example Skeletons are made, then InvalidArguments refuses it", () => {
  const frame = buildFrameworkFrame(frameworkEntryOf(DATA, "kpt"), { prefix: "k" });
  assert.throws(() => exampleSkeletons(frame.slots, [{ slotNumber: 4, text: "x" }], "k"), { code: "InvalidArguments" });
});

// Spec: FR-346
test("given a point near a Slot of pros-cons, when the nearest Slot is looked up, then it carries its slotNumber and distancePx", () => {
  const { slots } = buildFrameworkFrame(frameworkEntryOf(DATA, "pros-cons"), { prefix: "p" });
  assert.equal(nearestSlotOf(slots, slots[1].x + 30, slots[1].y + 200).slotNumber, 2);
  assert.equal(nearestSlotOf(slots, slots[0].x, slots[0].y).distancePx, 0);
});

// Spec: FR-346
test("given a point that is no number, when the nearest Slot is looked up, then InvalidArguments refuses it", () => {
  const { slots } = buildFrameworkFrame(frameworkEntryOf(DATA, "pros-cons"), { prefix: "p" });
  assert.throws(() => nearestSlotOf(slots, Number.NaN, 0), { code: "InvalidArguments" });
});

// Spec: FR-1167, FR-350
test("given an entry or options that the builder cannot draw, when the frame is built, then the builder refuses it with a reason", () => {
  assert.throws(() => buildFrameworkFrame({ shape: "nope", frameParts: {} }, { prefix: "p" }), { code: "InvalidArguments" });
  assert.throws(() => buildFrameworkFrame({ shape: "venn", name: { en: "V" }, frameParts: { sets: [{ en: "A" }] } }, { prefix: "p" }), /at least 2/);
  assert.throws(() => buildFrameworkFrame({ shape: "list", name: { en: "L" }, frameParts: { items: [] } }, { prefix: "p" }), /at least 1/);
  assert.throws(() => buildFrameworkFrame(frameworkEntryOf(DATA, "kpt"), { prefix: "bad prefix!" }), /prefix/);
  assert.throws(() => buildFrameworkFrame(frameworkEntryOf(DATA, "kpt"), { prefix: "p", language: "fr" }), /language=fr/);
});

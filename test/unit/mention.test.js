"use strict";

// Summary: Unit tests of Address: the names at the end of a Message.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseMention } = require("../../skills/debug-board-server/scripts/lib/mention");

// Spec: FR-223, IMPS-317
test("parseMention takes one name after > at the end, with any white space around the sign", () => {
  assert.deepEqual(parseMention("Please check this > wb-sales"), { to: ["wb-sales"] });
  assert.deepEqual(parseMention("Please check this>wb-sales"), { to: ["wb-sales"] });
  assert.deepEqual(parseMention("Please check this >   wb-sales  \n\n "), { to: ["wb-sales"] });
  assert.deepEqual(parseMention("text\n> bob"), { to: ["bob"] });
});

// Spec: FR-223, IMPS-317
test("parseMention takes the name after the full-width sign U+FF1E", () => {
  assert.deepEqual(parseMention("\u3053\u308c\u3092\u898b\u3066 \uff1e wb-consult"), { to: ["wb-consult"] });
  assert.deepEqual(parseMention("look \uff1e\u3000\u592a\u90ce"), { to: ["\u592a\u90ce"] });
});

// Spec: FR-223, IMPS-317
test("parseMention takes the name after a run of signs", () => {
  assert.deepEqual(parseMention("look >> bob"), { to: ["bob"] });
});

// Spec: FR-223, FR-224, IMPS-317
test("parseMention takes more Addresses in the order of the text, each name once without regard to case", () => {
  assert.deepEqual(parseMention("both of you > ann > bob"), { to: ["ann", "bob"] });
  assert.deepEqual(parseMention("both >ann>bob"), { to: ["ann", "bob"] });
  assert.deepEqual(parseMention("again > Ann > ann > bob"), { to: ["Ann", "bob"] });
});

// Spec: FR-223, IMPS-317
test("parseMention gives no names for a text with no Address at the end", () => {
  for (const text of ["hello", "a > b c", "", "   ", ">", "> ", "x > " + "n".repeat(33), null, undefined, 3]) {
    assert.deepEqual(parseMention(text), { to: [] }, String(text));
  }
});

// Spec: FR-223, FR-224
test("parseMention gives a name in split form the same form as a Watcher name", () => {
  assert.deepEqual(parseMention("look > \u304b\u3099\u304f > \u304c\u304f"), { to: ["\u304c\u304f"] });
  assert.deepEqual(parseMention(`look > ${"\u304b\u3099".repeat(32)}`), { to: ["\u304c".repeat(32)] });
});

// Spec: FR-736
test("parseMention leaves the text as written", () => {
  const text = "keep me > bob";
  parseMention(text);
  assert.equal(text, "keep me > bob");
});

// Spec: FR-736
test("parseMention returns a frozen result with a frozen list of names", () => {
  const result = parseMention("keep me > bob");
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.to), true);
});

// Spec: FR-223, IMPS-317
test("parseMention stops at the first part that is not an Address", () => {
  assert.deepEqual(parseMention("x > " + "n".repeat(33) + " > bob"), { to: ["bob"] });
});

// Spec: FR-223, IMPS-317
test("given a text that ends like a Mention, when parseMention reads it, then it takes the name", () => {
  assert.deepEqual(parseMention("a->b"), { to: ["b"] });
});

// Why: No wall clock bound here (spec 6.1); the time of the parse belongs to a performance check outside the unit tests.
// Spec: FR-223
test("given a text of a million signs, when parseMention reads it, then it returns the names of the end only", () => {
  assert.deepEqual(parseMention(">".repeat(1e6)).to, []);
  assert.deepEqual(parseMention(`${"> ".repeat(5e5)}ann`).to, ["ann"]);
  assert.deepEqual(parseMention(`> ${"x".repeat(1e6)}`).to, []);
});

// Spec: FR-223
test("given a text of a hundred thousand names, when parseMention reads it, then only the last 20 names count", () => {
  assert.equal(parseMention(Array.from({ length: 1e5 }, (_, index) => `>n${index}`).join("")).to.length, 20);
});

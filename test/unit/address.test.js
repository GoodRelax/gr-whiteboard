"use strict";

// Summary: Unit tests of Address: the names at the end of a Message.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseAddress } = require("../../skills/debug-board-server/scripts/lib/address");

// Spec: FR-223, IMPS-317
test("parseAddress takes one name after > at the end, with any white space around the sign", () => {
  assert.deepEqual(parseAddress("Please check this > wb-sales"), { to: ["wb-sales"] });
  assert.deepEqual(parseAddress("Please check this>wb-sales"), { to: ["wb-sales"] });
  assert.deepEqual(parseAddress("Please check this >   wb-sales  \n\n "), { to: ["wb-sales"] });
  assert.deepEqual(parseAddress("text\n> bob"), { to: ["bob"] });
});

// Spec: FR-223, IMPS-317
test("parseAddress takes the full-width sign U+FF1E and a run of signs", () => {
  assert.deepEqual(parseAddress("\u3053\u308c\u3092\u898b\u3066 \uff1e wb-consult"), { to: ["wb-consult"] });
  assert.deepEqual(parseAddress("look >> bob"), { to: ["bob"] });
  assert.deepEqual(parseAddress("look \uff1e\u3000\u592a\u90ce"), { to: ["\u592a\u90ce"] });
});

// Spec: FR-223, FR-224, IMPS-317
test("parseAddress takes more Addresses in the order of the text, each name once without regard to case", () => {
  assert.deepEqual(parseAddress("both of you > ann > bob"), { to: ["ann", "bob"] });
  assert.deepEqual(parseAddress("both >ann>bob"), { to: ["ann", "bob"] });
  assert.deepEqual(parseAddress("again > Ann > ann > bob"), { to: ["Ann", "bob"] });
});

// Spec: FR-223, IMPS-317
test("parseAddress gives no names for a text with no Address at the end", () => {
  for (const text of ["hello", "a > b c", "", "   ", ">", "> ", "x > " + "n".repeat(33), null, undefined, 3]) {
    assert.deepEqual(parseAddress(text), { to: [] }, String(text));
  }
});

// Spec: FR-736
test("parseAddress leaves the text as written and returns a frozen result", () => {
  const text = "keep me > bob";
  const result = parseAddress(text);
  assert.equal(text, "keep me > bob");
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.to), true);
});

// Spec: FR-223, IMPS-317
test("parseAddress stops at the first part that is not an Address", () => {
  assert.deepEqual(parseAddress("x > " + "n".repeat(33) + " > bob"), { to: ["bob"] });
  assert.deepEqual(parseAddress("a->b"), { to: ["b"] }, "a text that ends like an Address parses as one (A15)");
});

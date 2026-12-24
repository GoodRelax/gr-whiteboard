"use strict";

// Summary: Unit tests of RequestRules: the rules for `at` and `lineHeight` that more than one request takes.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isLineHeight, lineHeightOf, pointOf } = require("../../skills/debug-board-server/scripts/lib/request-rules");

// Spec: IMPS-31
test("given a request with no at, when pointOf reads it, then the point is null", () => {
  assert.equal(pointOf(undefined), null);
});

// Spec: IMPS-31
test("given an at with numbers x and y and another field, when pointOf reads it, then the point holds only x and y", () => {
  assert.deepEqual(pointOf({ x: 1, y: -2, z: 3 }), { x: 1, y: -2 });
});

// Spec: IMPS-31
test("given an at that is null, no object, or lacks a finite x or y, when pointOf reads it, then it throws InvalidAt with the status 400", () => {
  for (const bad of [null, 5, "1,2", [1, 2], { x: 1 }, { x: "1", y: 2 }, { x: Infinity, y: 0 }]) {
    assert.throws(() => pointOf(bad), { code: "InvalidAt", status: 400 }, JSON.stringify(bad));
  }
});

// Spec: FR-424
test("given no lineHeight, when lineHeightOf reads it, then the line height stays undefined", () => {
  assert.equal(lineHeightOf(undefined), undefined);
});

// Spec: FR-424
test("given a lineHeight from 1 to 3, when lineHeightOf reads it, then the number is taken", () => {
  assert.deepEqual([lineHeightOf(1), lineHeightOf(3), lineHeightOf(1.6)], [1, 3, 1.6]);
});

// Spec: FR-919
test("given a lineHeight that is null, outside 1 to 3, a text, or NaN, when lineHeightOf reads it, then it throws InvalidLineHeight with the status 400", () => {
  for (const bad of [null, 0.9, 3.1, "2", NaN]) {
    assert.throws(() => lineHeightOf(bad), { code: "InvalidLineHeight", status: 400 }, String(bad));
  }
});

// Spec: FR-424, FR-919
test("given 2 and Infinity, when isLineHeight checks them, then only 2 is a line height", () => {
  assert.deepEqual([isLineHeight(2), isLineHeight(Infinity)], [true, false]);
});

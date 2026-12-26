"use strict";

// Summary: Unit tests of FormerDataSigns (Entity): how sure the signs of 0.7.x in a folder make the Board Server, and which place of
// unclear origin stops a migration.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { MIN_FORMER_SIGNS, formerDataStateOf, isMigrationRefused, unsureOldVersionDataOf } = require(path.join(LIB, "former-data-signs"));

// Spec: FR-653, IMPS-609
test("given two signs of 0.7.x, when the state is judged, then the folder is sure, also with no board.json", () => {
  assert.equal(MIN_FORMER_SIGNS, 2);
  assert.equal(formerDataStateOf({ signCount: 2, hasBoardFile: false }), "sure");
  assert.equal(formerDataStateOf({ signCount: 6, hasBoardFile: true }), "sure");
});

// Spec: FR-653, FR-1056
test("given fewer than two signs, when the state is judged, then a folder with a board.json is unsure and one without is none", () => {
  assert.deepEqual([0, 1].map((signCount) => formerDataStateOf({ signCount, hasBoardFile: true })), ["unsure", "unsure"]);
  assert.deepEqual([0, 1].map((signCount) => formerDataStateOf({ signCount, hasBoardFile: false })), ["none", "none"]);
});

// Spec: FR-1056, FR-1067, FR-1084
test("given an unsure folder board/, when the unclear place is chosen, then board/ comes first and holds a board.json", () => {
  assert.deepEqual(unsureOldVersionDataOf({ boardFolderState: "unsure", rootState: "unsure", hasBoardFolderEntries: false }), {
    place: "the folder board with a board.json in the data folder", hasBoardFile: true,
  });
});

// Spec: FR-1056, FR-1067
test("given an unsure Data Root and a clear folder board/, when the unclear place is chosen, then it is the board.json of the Data Root", () => {
  assert.deepEqual(unsureOldVersionDataOf({ boardFolderState: "none", rootState: "unsure", hasBoardFolderEntries: true }), {
    place: "a board.json in the data folder", hasBoardFile: true,
  });
});

// Spec: FR-1084
test("given a folder board/ with entries and no sign, when the unclear place is chosen, then it is board/ with no board.json", () => {
  assert.deepEqual(unsureOldVersionDataOf({ boardFolderState: "none", rootState: "none", hasBoardFolderEntries: true }), {
    place: "the folder board in the data folder", hasBoardFile: false,
  });
  assert.equal(unsureOldVersionDataOf({ boardFolderState: "none", rootState: "none", hasBoardFolderEntries: false }), null);
  assert.equal(unsureOldVersionDataOf({ boardFolderState: "sure", rootState: "none", hasBoardFolderEntries: true }), null);
});

// Spec: FR-1056, FR-1057, FR-1084
test("given an unclear place, when the migration asks, then only a place with a board.json refuses the migration", () => {
  assert.equal(isMigrationRefused({ place: "a board.json in the data folder", hasBoardFile: true }), true);
  assert.equal(isMigrationRefused({ place: "the folder board in the data folder", hasBoardFile: false }), false);
  assert.equal(isMigrationRefused(null), false);
});

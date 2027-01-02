"use strict";

// Summary: Unit tests of ElementAuthor (page/lib/element-author.mjs), the rule of the Page that tells who made an Element.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const boardStore = require("../../skills/debug-board-server/scripts/lib/board-store");

const PAGE_LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "page", "lib");

function loadElementAuthor() {
  return import(pathToFileURL(path.join(PAGE_LIB, "element-author.mjs")).href);
}

function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, isDeleted: false, ...extra };
}

function markedOf(id, grwbKind, extra = {}) {
  return elementOf(id, { customData: { grwbKind }, ...extra });
}

// Spec: IMPS-37, IMPS-101, IMPS-711
test("should hold the same marks as the Board Server", async () => {
  const { ANSWER_MARK, CLAUDE_MARK, FRAMEWORK_MARK } = await loadElementAuthor();
  assert.deepEqual([ANSWER_MARK, CLAUDE_MARK, FRAMEWORK_MARK], [boardStore.ANSWER_MARK, boardStore.CLAUDE_MARK, boardStore.FRAMEWORK_MARK]);
});

// Spec: IMPS-37, IMPS-101, IMPS-711
test("given Elements with each mark and with none, when the Page and the Board Server tell who made them, then both agree", async () => {
  const { isAnswer, isByClaude } = await loadElementAuthor();
  const elements = [
    markedOf("answer", "answer"), markedOf("drawing", "claudeItem"), markedOf("frame", "framework"), elementOf("person"),
    markedOf("other", "somethingElse"), elementOf("empty", { customData: {} }),
  ];
  assert.deepEqual(elements.map(isByClaude), elements.map(boardStore.isByClaude));
  assert.deepEqual(elements.map(isAnswer), elements.map(boardStore.isAnswer));
});

// Spec: IMPS-711, FR-1135
test("given a text of a framework of draw_framework, when the Page looks for texts of Persons, then the framework text is no text of a Person", async () => {
  const { isByClaude, isPersonText } = await loadElementAuthor();
  const frameworkText = markedOf("slot", "framework", { type: "text", text: "Strengths" });
  assert.equal(isByClaude(frameworkText), true, "a framework Element counts as by Claude");
  assert.equal(isPersonText(frameworkText), false);
  assert.equal(isPersonText(elementOf("idea", { type: "text", text: "idea" })), true);
  assert.equal(isPersonText(elementOf("gone", { type: "text", text: "gone", isDeleted: true })), false, "a deleted text is no text on the Board");
  assert.equal(isPersonText(markedOf("answerText", "answer", { type: "text" })), false);
  assert.equal(isPersonText(markedOf("label", "claudeItem", { type: "text" })), false);
});

// Spec: FR-035, FR-107, IMPS-711
test("given new Elements from the Server with a framework of draw_framework, when the Page picks the new Items to show, then the framework is a new drawing", async () => {
  const { newElementsToShowOf } = await loadElementAuthor();
  const remote = [
    markedOf("frame", "framework"), markedOf("frameTitle", "framework", { type: "text" }), markedOf("box", "claudeItem"),
    markedOf("firstAnswer", "answer", { type: "text" }), markedOf("lastAnswer", "answer", { type: "text" }), elementOf("personBox"),
    markedOf("known", "claudeItem"), markedOf("deleted", "claudeItem", { isDeleted: true }),
  ];
  const { answerElements, drawingElements } = newElementsToShowOf(remote, new Set(["known"]));
  assert.deepEqual(drawingElements.map((element) => element.id), ["frame", "frameTitle", "box"]);
  assert.deepEqual(answerElements.map((element) => element.id), ["lastAnswer"], "only the newest new Answer");
});

// Spec: FR-035, FR-107
test("given only known or deleted Elements from the Server, when the Page picks the new Items to show, then it shows nothing", async () => {
  const { newElementsToShowOf } = await loadElementAuthor();
  const known = new Map([["a", 3], ["b", 1]]);
  const shown = newElementsToShowOf([markedOf("a", "answer"), markedOf("b", "framework"), markedOf("c", "claudeItem", { isDeleted: true })], known);
  assert.deepEqual(shown, { answerElements: [], drawingElements: [] });
});

// Spec: IMPS-101, IMPS-35
test("should put the mark of an Item of Claude with no link, and the mark of an Answer, and keep the other custom data", async () => {
  const { markedAsAnswer, markedAsClaude } = await loadElementAuthor();
  const made = elementOf("x", { link: "https://example.com", customData: { grwbFigure: "f1" } });
  assert.deepEqual(markedAsClaude(made), { ...made, link: null, customData: { grwbFigure: "f1", grwbKind: "claudeItem" } });
  assert.deepEqual(markedAsAnswer(elementOf("y")).customData, { grwbKind: "answer" });
  assert.deepEqual(made.customData, { grwbFigure: "f1" }, "the input stays as it was");
});

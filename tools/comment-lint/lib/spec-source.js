"use strict";

// Summary: Reads the spec texts into the known spec IDs, the open item list and the open item IDs that the texts mention.
// The open item list is a table whose header starts with the columns ID and Undecided point (ANMS Appendix A.3).
// A use case heading UC-n gives the mark UC-n.OK, and each rejection line RJk under the heading gives UC-n.RJk.
// Temporary: The summary has three sentences. Until: The design of comment-lint is in a specification.

const OPEN_ITEM_ID = /(?<![\w-])OPI-\d+(?![\w-])/g;
const OPEN_ITEM_HEADER = /^\|\s*ID\s*\|\s*Undecided point\s*\|/i;
const OPEN_ITEM_ROW = /^\|\s*(OPI-\d+)\s*\|/;
const FENCE = /^\s*(?:`{3,}|~{3,})/;
// Why: The template gives a stopped open item "-" in "Tests to fix on reversal", the sixth fixed column.
const STOPPED_CELL = /^(?:\u2014|-|--)$/;
const TESTS_COLUMN_INDEX = 5;
const HEADING = /^#{1,6}\s/;
const USE_CASE_HEADING = /^#{1,6}\s+(UC-\d+)(?![\w.-])/;
const REJECTION_LINE = /^\s*[-*]\s+(RJ\d+)(?![\w-])/;

// @purity pure
function tableCells(line) {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

// @purity pure
function readOpenItemList(text) {
  const items = new Map();
  let inList = false;
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (OPEN_ITEM_HEADER.test(line)) {
      inList = true;
      continue;
    }
    if (!line.trimStart().startsWith("|")) {
      inList = false;
      continue;
    }
    const row = inList ? OPEN_ITEM_ROW.exec(line) : null;
    if (row === null) continue;
    const cells = tableCells(line);
    const testsCell = cells[TESTS_COLUMN_INDEX] === undefined ? "" : cells[TESTS_COLUMN_INDEX];
    items.set(row[1], Object.freeze({ id: row[1], isStopped: STOPPED_CELL.test(testsCell) }));
  }
  return items;
}

// @purity pure
function readUseCaseMarks(text) {
  const marks = new Set();
  let useCase = null;
  for (const line of text.split(/\r?\n/)) {
    if (HEADING.test(line)) {
      const heading = USE_CASE_HEADING.exec(line);
      useCase = heading === null ? null : heading[1];
      if (useCase !== null) marks.add(`${useCase}.OK`);
      continue;
    }
    const rejection = useCase === null ? null : REJECTION_LINE.exec(line);
    if (rejection !== null) marks.add(`${useCase}.${rejection[1]}`);
  }
  return marks;
}

// @purity pure
function readSpecSource(specTexts, mentionTexts, idPattern) {
  const ids = new Set();
  const openItems = new Map();
  const openItemMentions = new Set();
  const globalPattern = new RegExp(idPattern.source, "g");
  for (const text of specTexts) {
    for (const match of text.matchAll(globalPattern)) ids.add(match[0]);
    for (const mark of readUseCaseMarks(text)) ids.add(mark);
    for (const [id, item] of readOpenItemList(text)) openItems.set(id, item);
  }
  for (const text of [...specTexts, ...mentionTexts]) {
    for (const match of text.matchAll(OPEN_ITEM_ID)) openItemMentions.add(match[0]);
  }
  return Object.freeze({ ids, openItems, openItemMentions });
}

module.exports = { OPEN_ITEM_ID, readOpenItemList, readSpecSource, readUseCaseMarks, tableCells };

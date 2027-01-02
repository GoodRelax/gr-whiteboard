"use strict";

// Summary: Reads one spec file into chain items with their parent IDs, the requirement IDs of the verification method table, the deferred IDs of Limitations, and the use case marks.
// The places for parent IDs follow ANMS v0.36 "IDs and Bidirectional Traceability": a Parent ID or traces column, a traces: line, and the tags and (traces: ...) of a scenario.
// Temporary: The summary has two sentences. Until: The design of trace-count is in a specification.

const { findIds, prefixOf } = require("./ids");

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w-]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const TABLE_LINE = /^\s*\|/;
const SEPARATOR_ROW = /^\s*\|[\s:|-]+\|\s*$/;
const PARENT_COLUMN = /^(?:traces|parent id)$/i;
const ID_COLUMN = /^id$/i;
const VERIFICATION_COLUMN = /^requirement id$/i;
const TRACES_TEXT = /traces:\s*([^|)]*)/i;
const TRACES_LINE = /^\s*traces:\s*(.*)$/i;
const SCENARIO = /^\s*Scenario(?: Outline)?:\s*(.*)$/;
const GROUP = /^\s*(Feature|Rule):/;
const TAG_LINE = /^\s*@/;
const REJECTION_LINE = /^\s*[-*]\s+(RJ\d+)(?![\w-])/;

// @purity pure
function tableCells(line) {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

// @purity pure
function leadingId(text, pattern) {
  const ids = findIds(text, pattern);
  return ids.length > 0 && text.trimStart().replace(/^[`*]+/, "").startsWith(ids[0]) ? ids[0] : null;
}

// @purity pure
function readSpecFile(text, file, options) {
  const { idPattern, limitationsHeading } = options;
  const items = [];
  const verified = [];
  const deferred = [];
  const marks = [];
  let fence = null;
  let heading = null;
  let table = null;
  let limitationsLevel = 0;
  const tags = { feature: [], rule: [], scenario: [] };

  // @purity semi-pure-mutable
  function addItem(id, name, line, parents, hasParentPlace) {
    const item = { id, name, file, line, parents: [...parents], hasParentPlace };
    items.push(item);
    return item;
  }

  // @purity semi-pure-mutable
  function attachToHeading(parents) {
    if (heading === null) return;
    if (heading.item === null) heading.item = addItem(heading.id, heading.name, heading.line, [], true);
    heading.item.parents.push(...parents);
    heading.item.hasParentPlace = true;
  }

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const lineNumber = index + 1;
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch !== null) {
      fence = fence === null ? (fenceMatch[2].toLowerCase() === "gherkin" ? "gherkin" : "other") : null;
      table = null;
      continue;
    }
    if (fence === "other") continue;
    if (fence === "gherkin") {
      if (TAG_LINE.test(line)) tags.scenario.push(...findIds(line, idPattern));
      const group = GROUP.exec(line);
      if (group !== null) {
        if (group[1] === "Feature") tags.feature = tags.scenario;
        tags.rule = group[1] === "Rule" ? tags.scenario : [];
        tags.scenario = [];
      }
      const scenario = SCENARIO.exec(line);
      if (scenario !== null) {
        const id = leadingId(scenario[1], idPattern);
        const traces = TRACES_TEXT.exec(scenario[1]);
        const parents = [...tags.feature, ...tags.rule, ...tags.scenario, ...(traces === null ? [] : findIds(traces[1], idPattern))];
        addItem(id, scenario[1].trim(), lineNumber, parents.filter((parent) => parent !== id), true);
        tags.scenario = [];
      }
      continue;
    }
    const headingMatch = HEADING.exec(line);
    if (headingMatch !== null) {
      const level = headingMatch[1].length;
      if (limitationsLevel > 0 && level <= limitationsLevel) limitationsLevel = 0;
      if (limitationsLevel === 0 && limitationsHeading.test(headingMatch[2])) limitationsLevel = level;
      const id = leadingId(headingMatch[2], idPattern);
      heading = { id, name: headingMatch[2], line: lineNumber, item: id === null ? null : addItem(id, headingMatch[2], lineNumber, [], false) };
      if (id !== null && prefixOf(id) === "UC") marks.push(`${id}.OK`);
      table = null;
      continue;
    }
    if (limitationsLevel > 0) deferred.push(...findIds(line, idPattern));
    const rejection = heading !== null && heading.id !== null && prefixOf(heading.id) === "UC" ? REJECTION_LINE.exec(line) : null;
    if (rejection !== null) marks.push(`${heading.id}.${rejection[1]}`);
    if (!TABLE_LINE.test(line)) {
      table = null;
      const tracesLine = TRACES_LINE.exec(line);
      if (tracesLine !== null) attachToHeading(findIds(tracesLine[1], idPattern));
      continue;
    }
    if (SEPARATOR_ROW.test(line)) continue;
    const cells = tableCells(line);
    if (table === null) {
      table = {
        isIdTable: ID_COLUMN.test(cells[0]),
        isVerification: VERIFICATION_COLUMN.test(cells[0]),
        parentColumn: cells.findIndex((cell) => PARENT_COLUMN.test(cell)),
      };
      continue;
    }
    if (table.isVerification) verified.push(...findIds(cells[0], idPattern));
    const rowId = table.isIdTable ? leadingId(cells[0], idPattern) : null;
    if (table.parentColumn > 0) {
      const parents = findIds(cells[table.parentColumn] === undefined ? "" : cells[table.parentColumn], idPattern);
      addItem(rowId, cells[0].replace(/`/g, ""), lineNumber, parents, true);
      continue;
    }
    if (rowId !== null) addItem(rowId, cells[0], lineNumber, [], false);
    for (const cell of cells) {
      const traces = TRACES_TEXT.exec(cell);
      if (traces !== null) attachToHeading(findIds(traces[1], idPattern));
    }
  }
  return { items, verified, deferred, marks };
}

module.exports = { readSpecFile, tableCells };

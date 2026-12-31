"use strict";

// Summary: MermaidPick (Entity) finds the Mermaid blocks, the JSON blocks, and the tables of a Markdown text, and cleans a Mermaid source.
// Spec: IMPS-177, IMPS-185, IMPS-186, FR-262

const NOT_EQUAL = String.fromCharCode(0x2260);
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
// Spec: FR-093a, IMPS-185
const STYLE_WORDS = /^(classDef|class|cssClass|style|linkStyle|click)(?=\s|$)/i;
const DIRECTIVE = /%%\{[\s\S]*?\}%%/g;
const CLASS_SHORTHAND = /:::[\p{L}\p{N}\p{M}_-]+/gu;
const BARE_CLASS_NAME = String.raw`[\p{L}\p{N}\p{M}_-]+`;
const QUOTED_CLASS_NAME = "`[^`\\r\\n]+`";
const CLASS_HEADER = String.raw`^(\s*)class\s+(${QUOTED_CLASS_NAME}|${BARE_CLASS_NAME})(?:~[^"{;\r\n]*~)?(?:\s*\["(?:\\.|[^"\\])*"\])?`;
const CLASS_BLOCK = new RegExp(String.raw`${CLASS_HEADER}\s*\{(.*)$`, "u");
const CLASS_DECLARATION = new RegExp(String.raw`${CLASS_HEADER}\s*$`, "u");
const CLASS_REFERENCES = new RegExp(`${QUOTED_CLASS_NAME}|${BARE_CLASS_NAME}`, "gu");
const STATEMENT_BOUNDARIES = /(;)/g;
const CLASS_STATEMENT_BOUNDARIES = /`[^`]*`|"(?:\\.|[^"\\])*"|([;}])/g;
const MAX_LISTED_BLOCKS = 10;

// Summary: replaceNotEqual shall replace each not-equal sign (U+2260) with "!=" and return { text, replaced }.
// Spec: IMPS-177
// @purity pure
function replaceNotEqual(text) {
  const parts = String(text).split(NOT_EQUAL);
  return { text: parts.join("!="), replaced: parts.length - 1 };
}

// Summary: scanMarkdown shall return the headings and the fenced blocks of a Markdown text, in order.
// Why: A block is { info, body, heading, headingLevel, line, headingOrder }.
// @purity pure
function scanMarkdown(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, "\n").split("\n");
  const headings = [];
  const blocks = [];
  let heading = "";
  let headingLevel = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const fence = FENCE.exec(lines[i]);
    if (fence) {
      const mark = fence[1];
      const body = [];
      let j = i + 1;
      while (j < lines.length && !new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`).test(lines[j])) {
        body.push(lines[j]);
        j += 1;
      }
      blocks.push({ info: fence[2].toLowerCase(), body: body.join("\n"), heading, headingLevel, line: i + 1, headingOrder: headings.length });
      i = j;
      continue;
    }
    const found = HEADING.exec(lines[i]);
    if (found) {
      heading = found[2];
      headingLevel = found[1].length;
      headings.push({ text: heading, level: headingLevel, line: i + 1 });
    }
  }
  return { lines, headings, blocks };
}

// Summary: blocksOf shall return the fenced blocks with the info string `info`: [{ number, heading, source, line }], numbered from 1.
// @purity pure
function blocksOf(scanned, info) {
  return scanned.blocks
    .filter((block) => block.info === info)
    .map((block, i) => ({ number: i + 1, heading: block.heading, source: block.body, line: block.line }));
}

// Summary: listBlocks shall return a short list of the blocks for an error message.
// Spec: IMPS-186
// @purity pure
function listBlocks(blocks) {
  const shown = blocks.slice(0, MAX_LISTED_BLOCKS).map((b) => `${b.number}:${JSON.stringify(b.heading.slice(0, 40))}`);
  const more = blocks.length > MAX_LISTED_BLOCKS ? ` +${blocks.length - MAX_LISTED_BLOCKS}` : "";
  return `blocks=${blocks.length}${shown.length > 0 ? ` ${shown.join(" ")}` : ""}${more}`;
}

// Summary: pickBlock shall return one fenced block with the info string `info`, by number or by heading: { source, number, heading } or { error }.
// Spec: IMPS-186, FR-262
// @purity pure
function pickBlock(markdown, info, { block, heading }) {
  const scanned = scanMarkdown(markdown);
  const blocks = blocksOf(scanned, info);
  if (block !== undefined) {
    const found = blocks[block - 1];
    if (!found) return { error: `the file has no ${info} block ${block}; ${listBlocks(blocks)}` };
    return { source: found.source, number: found.number, heading: found.heading };
  }
  const wanted = String(heading).toLowerCase();
  const index = scanned.headings.findIndex((h) => h.text.toLowerCase().includes(wanted));
  if (index >= 0) {
    const start = scanned.headings[index];
    const end = scanned.headings.slice(index + 1).find((h) => h.level <= start.level);
    const found = blocks.find((b) => b.line > start.line && (!end || b.line < end.line));
    if (found) return { source: found.source, number: found.number, heading: found.heading };
  }
  return { error: `no ${info} block under a heading with ${JSON.stringify(heading)}; ${listBlocks(blocks)}` };
}

// Summary: pickMermaid shall return one Mermaid block as `pickBlock` does.
// Spec: IMPS-186
// @purity pure
function pickMermaid(markdown, choice) {
  return pickBlock(markdown, "mermaid", choice);
}

// @purity pure
function statementBoundaryOf(line, boundaries, separator) {
  for (const boundary of line.matchAll(boundaries)) {
    if (boundary[1] === undefined) continue;
    if (boundary[1] === separator) return boundary;
  }
  return undefined;
}

// @purity pure
function classMembersOf(lines, openingLineIndex, firstMemberLine) {
  const members = [];
  let lineIndex = openingLineIndex;
  let memberLine = firstMemberLine;
  let closingBrace = statementBoundaryOf(memberLine, CLASS_STATEMENT_BOUNDARIES, "}");
  while (!closingBrace && lineIndex + 1 < lines.length) {
    if (memberLine.trim() !== "") members.push(memberLine.trim());
    lineIndex += 1;
    memberLine = lines[lineIndex];
    closingBrace = statementBoundaryOf(memberLine, CLASS_STATEMENT_BOUNDARIES, "}");
  }
  const lastMember = memberLine.slice(0, closingBrace?.index).trim();
  if (lastMember !== "") members.push(lastMember);
  const suffix = closingBrace ? memberLine.slice(closingBrace.index + 1).replace(/^\s*;/, "") : "";
  return { members, lineIndex, suffix };
}

// @purity pure
function classIdOf(name) {
  return name.startsWith("`") ? name.slice(1, -1) : name;
}

// Spec: IMPS-185, FR-138, FR-549, FR-550, FR-093a
// Why: The Board Server refuses class statements, including declarations carrying a display label.
// @purity pure
function stripStyles(source) {
  const declared = new Set();
  const normalized = String(source).replace(/\r\n?/g, "\n");
  const directiveCount = [...normalized.matchAll(DIRECTIVE)].length;
  const withoutDirectives = normalized.replace(DIRECTIVE, "");
  const shorthandCount = [...withoutDirectives.matchAll(CLASS_SHORTHAND)].length;
  const text = withoutDirectives.replace(CLASS_SHORTHAND, "");
  const isClassDiagram = /^\s*(%%[^\n]*\n\s*)*classDiagram\b/.test(text);
  let stripped = directiveCount + shorthandCount;
  const out = [];
  const lines = text.split("\n");
  const boundaries = isClassDiagram ? CLASS_STATEMENT_BOUNDARIES : STATEMENT_BOUNDARIES;
  for (let i = 0; i < lines.length; i += 1) {
    let remaining = lines[i];
    const strippedAtLineStart = stripped;
    const keptStatements = [];
    while (true) {
      const block = isClassDiagram ? CLASS_BLOCK.exec(remaining) : null;
      if (block) {
        const prefix = keptStatements.join(";");
        if (prefix.trim() !== "") out.push(prefix);
        keptStatements.length = 0;

        const [, indent, name, firstMemberLine] = block;
        const { members, lineIndex, suffix } = classMembersOf(lines, i, firstMemberLine);
        for (const member of members) out.push(`${indent}${name} : ${member}`);
        if (members.length === 0) declared.add(classIdOf(name));
        stripped += 1;
        i = lineIndex;
        if (suffix.trim() === "") break;
        remaining = suffix;
        continue;
      }

      const boundary = statementBoundaryOf(remaining, boundaries, ";");
      const statement = remaining.slice(0, boundary?.index);
      const trimmed = statement.trim();
      if (STYLE_WORDS.test(trimmed)) {
        stripped += 1;
        const declaration = isClassDiagram ? CLASS_DECLARATION.exec(trimmed) : null;
        if (declaration) declared.add(classIdOf(declaration[2]));
      } else {
        keptStatements.push(statement);
      }

      if (!boundary) {
        const keptLine = keptStatements.join(";");
        if (stripped === strippedAtLineStart || keptLine.replace(/;/g, "").trim() !== "") out.push(keptLine);
        break;
      }
      remaining = remaining.slice(boundary.index + 1);
    }
  }
  const result = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const body = result.replace(/^\s*(%%[^\n]*\n\s*)*classDiagram\b/, "");
  const referencedIds = new Set([...body.matchAll(CLASS_REFERENCES)].map(([name]) => classIdOf(name)));
  const dropped = [...declared].filter((id) => !referencedIds.has(id)).length;
  return { source: result, stripped, dropped };
}

// Summary: splitRow shall return the cells of one Markdown table row; a bar after a backslash is text.
// @purity pure
function splitRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current);
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current);
  return cells.map((c) => c.trim().replace(/`/g, "").replace(/\*\*/g, "").replace(/<br\s*\/?>/gi, "\n"));
}

// Summary: markdownTables shall return the Markdown tables of a text: [{ number, heading, rows }].
// Spec: FR-134, IMPS-181
// Why: A table is a header row, a separator row ("|---|:--:|"), and the rows after it, outside fenced blocks.
// @purity pure
function markdownTables(markdown) {
  const { lines, blocks } = scanMarkdown(markdown);
  const inFence = new Set();
  for (const block of blocks) {
    const count = block.body === "" ? 0 : block.body.split("\n").length;
    for (let k = block.line - 1; k <= block.line + count; k += 1) inFence.add(k);
  }
  const tables = [];
  let heading = "";
  for (let i = 0; i < lines.length; i += 1) {
    if (inFence.has(i)) continue;
    const found = HEADING.exec(lines[i]);
    if (found) heading = found[2];
    const isRow = (k) => k < lines.length && !inFence.has(k) && /^\s*\|.*\|\s*$/.test(lines[k]);
    const isSeparator = (k) => isRow(k) && /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(lines[k]);
    if (isRow(i) && isSeparator(i + 1)) {
      const rows = [splitRow(lines[i])];
      let k = i + 2;
      while (isRow(k)) {
        rows.push(splitRow(lines[k]));
        k += 1;
      }
      tables.push({ number: tables.length + 1, heading, rows });
      i = k - 1;
    }
  }
  return tables;
}

module.exports = {
  NOT_EQUAL, replaceNotEqual, scanMarkdown, pickBlock, pickMermaid, stripStyles, markdownTables, listBlocks,
};

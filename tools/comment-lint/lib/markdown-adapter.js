"use strict";

// Summary: Reads the HTML comments of a Markdown prompt file (example: SKILL.md) as comment records of the judge, with no parser involved.
// Comments inside fenced code blocks and inline code spans are text, not comments.
// Temporary: The summary has two sentences. Until: The design of comment-lint is in a specification.

const FENCE = /^\s*(?:`{3,}|~{3,})/;
const OPENER = "<!--";
const CLOSER = "-->";

// @purity pure
function maskCodeSpans(line) {
  return line.replace(/`[^`]*`/g, (span) => " ".repeat(span.length));
}

// @purity pure
function readHtmlComments(text) {
  const lines = text.split(/\r?\n/);
  const comments = [];
  let inFence = false;
  let open = null;
  for (const [index, rawLine] of lines.entries()) {
    const lineNumber = index + 1;
    if (open === null && FENCE.test(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = open === null ? maskCodeSpans(rawLine) : rawLine;
    let from = 0;
    while (from <= line.length) {
      if (open === null) {
        const start = line.indexOf(OPENER, from);
        if (start < 0) break;
        open = { line: lineNumber, column: start + 1, parts: [], startAt: start + OPENER.length };
        from = start + OPENER.length;
        continue;
      }
      const sliceFrom = open.line === lineNumber ? open.startAt : 0;
      const end = line.indexOf(CLOSER, Math.max(from, sliceFrom));
      if (end < 0) {
        open.parts.push(rawLine.slice(sliceFrom));
        break;
      }
      open.parts.push(rawLine.slice(sliceFrom, end));
      comments.push({
        line: open.line,
        column: open.column,
        endLine: lineNumber,
        style: "block",
        text: open.parts.join("\n"),
        isTrailing: false,
        openerLength: OPENER.length,
      });
      open = null;
      from = end + CLOSER.length;
    }
  }
  return { comments, functions: [] };
}

module.exports = { readHtmlComments };

"use strict";

// Summary: Reads the parent IDs of the Spec comments of one code file or one prompt file.
// In code a Spec unit is a comment line starting with Spec: and the following comment lines without a kind; in a prompt file it is <!-- Spec: ... -->.
// Temporary: The summary has two sentences. Until: The design of trace-count is in a specification.

const { findIds } = require("./ids");

const SPEC_LINE = /^\s*(?:\/\/+|\/\*+|\*+)\s*Spec:(.*)$/;
const COMMENT_LINE = /^\s*(?:\/\/+|\*+)\s*(.*)$/;
const KIND_START = /^(?:[A-Z][A-Za-z]*:|@)/;
const PROMPT_SPEC = /<!--\s*Spec:([\s\S]*?)-->/g;

// @purity pure
function readCodeSpecs(text, pattern) {
  const specs = [];
  let open = null;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const spec = SPEC_LINE.exec(line);
    if (spec !== null) {
      open = { line: index + 1, ids: findIds(spec[1], pattern) };
      specs.push(open);
      continue;
    }
    const comment = open === null ? null : COMMENT_LINE.exec(line);
    if (comment !== null && comment[1] !== "" && !KIND_START.test(comment[1]) && !comment[1].startsWith("/")) {
      open.ids.push(...findIds(comment[1], pattern));
      continue;
    }
    open = null;
  }
  return specs;
}

// @purity pure
function readPromptSpecs(text, pattern) {
  const specs = [];
  for (const match of text.matchAll(PROMPT_SPEC)) {
    const line = text.slice(0, match.index).split(/\r?\n/).length;
    specs.push({ line, ids: findIds(match[1], pattern) });
  }
  return specs;
}

module.exports = { readCodeSpecs, readPromptSpecs };

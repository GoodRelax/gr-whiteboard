"use strict";

// Summary: Splits a file into regions of code, regular expression, word (a string without a space, or a code span) and sentence text.
// Why: Only a region of sentence text can hold a name as a plain English word.

const acorn = require("acorn");

const JS_EXTENSIONS = Object.freeze([".js", ".cjs", ".mjs"]);
const JSON_EXTENSIONS = Object.freeze([".json", ".excalidraw"]);
const FENCE_LANGUAGES = Object.freeze({ js: ".js", javascript: ".js", mjs: ".mjs", cjs: ".cjs", json: ".json" });
// Why: A code span ends before a blank line, so one stray backtick does not swallow the rest of the file.
const CODE_SPAN = /(?<!`)(\\?)(`+)(?!`)((?:(?!\n[ \t]*\r?\n)[\s\S])*?)(?<!`)\1\2(?!`)/g;
const JSON_STRING = /"(?:[^"\\\r\n]|\\.)*"/g;

// @purity pure
function textRegions(text, start, end, hasEscapes) {
  const regions = [];
  let from = start;
  for (const match of text.slice(start, end).matchAll(CODE_SPAN)) {
    const opener = match[1].length + match[2].length;
    const spanStart = start + match.index + opener;
    regions.push({ start: from, end: spanStart, type: "text", hasEscapes });
    from = spanStart + match[3].length;
    regions.push({ start: spanStart, end: from, type: "word", hasEscapes });
  }
  regions.push({ start: from, end, type: "text", hasEscapes });
  return regions;
}

// @purity pure
function stringRegions(text, start, end) {
  return /\s/.test(text.slice(start, end)) ? textRegions(text, start, end, true) : [{ start, end, type: "word", hasEscapes: true }];
}

// @purity pure
function parseTokens(text, sourceType) {
  const comments = [];
  const tokens = [];
  acorn.parse(text, {
    ecmaVersion: "latest",
    sourceType,
    allowHashBang: true,
    allowReturnOutsideFunction: sourceType === "script",
    onComment: comments,
    onToken: tokens,
  });
  return { comments, tokens };
}

// @purity pure
function tokensOf(text, extension) {
  const sourceTypes = { ".mjs": ["module"], ".cjs": ["script"], ".js": ["script", "module"] }[extension];
  for (const sourceType of sourceTypes) {
    try {
      return parseTokens(text, sourceType);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return null;
}

// @purity pure
function codeRegions(text, extension) {
  const parsed = tokensOf(text, extension);
  // Why: A file that does not parse is read as sentence text, so an English word in the file is listed and never changed.
  if (parsed === null) return { regions: textRegions(text, 0, text.length, false), isParsed: false };
  const regions = [];
  for (const comment of parsed.comments) {
    const closer = comment.type === "Block" ? 2 : 0;
    regions.push(...textRegions(text, comment.start + 2, comment.end - closer, false).map((region) => ({ ...region, isComment: true })));
  }
  for (const token of parsed.tokens) {
    if (token.type.label === "string") regions.push(...stringRegions(text, token.start + 1, token.end - 1));
    else if (token.type.label === "regexp") regions.push({ start: token.start, end: token.end, type: "regexp", hasEscapes: true });
    else if (token.type.label === "template") {
      const found = stringRegions(text, token.start, token.end);
      found[0].isAfterExpression = text[token.start - 1] === "}";
      regions.push(...found);
    }
  }
  regions.sort((left, right) => left.start - right.start || left.end - right.end);
  return { regions: fillGaps(regions, text.length, "code"), isParsed: true };
}

// @purity pure
function fillGaps(regions, length, type) {
  const filled = [];
  let at = 0;
  for (const region of regions) {
    if (region.start > at) filled.push({ start: at, end: region.start, type, hasEscapes: false });
    filled.push(region);
    at = region.end;
  }
  if (at < length) filled.push({ start: at, end: length, type, hasEscapes: false });
  return filled;
}

// @purity pure
function jsonRegions(text) {
  const regions = [];
  for (const match of text.matchAll(JSON_STRING)) regions.push(...stringRegions(text, match.index + 1, match.index + match[0].length - 1));
  return fillGaps(regions, text.length, "text");
}

// @purity pure
function readFences(text) {
  const fences = [];
  let open = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const mark = /^[ \t>]*(`{3,}|~{3,})[ \t]*([\w-]*)([^\r]*)/.exec(line);
    if (open === null) {
      if (mark !== null && !(mark[1][0] === "`" && mark[3].includes("`"))) open = { mark: mark[1], language: mark[2].toLowerCase(), start: at + line.length + 1 };
    } else if (mark !== null && mark[1].startsWith(open.mark) && mark[2] === "" && mark[3].trim() === "") {
      fences.push({ start: Math.min(open.start, at), end: at, language: open.language });
      open = null;
    }
    at += line.length + 1;
  }
  if (open !== null && open.start < text.length) fences.push({ start: open.start, end: text.length, language: open.language });
  return fences;
}

// @purity pure
function markdownRegions(text) {
  const regions = [];
  let at = 0;
  for (const fence of readFences(text)) {
    regions.push(...textRegions(text, at, fence.start, false));
    const extension = Object.hasOwn(FENCE_LANGUAGES, fence.language) ? FENCE_LANGUAGES[fence.language] : "";
    const inner = extension === "" ? textRegions(text, fence.start, fence.end, false) : regionsOf(text.slice(fence.start, fence.end), extension).regions
      .map((region) => ({ ...region, start: region.start + fence.start, end: region.end + fence.start }));
    regions.push(...inner);
    at = fence.end;
  }
  regions.push(...textRegions(text, at, text.length, false));
  return regions;
}

// @purity pure
function regionsOf(text, extension) {
  if (JS_EXTENSIONS.includes(extension)) return codeRegions(text, extension);
  if (JSON_EXTENSIONS.includes(extension)) return { regions: jsonRegions(text), isParsed: true };
  if (extension === ".md") return { regions: markdownRegions(text), isParsed: true };
  return { regions: textRegions(text, 0, text.length, false), isParsed: true };
}

// @purity pure
function regionAt(regions, offset) {
  let low = 0;
  let high = regions.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (regions[middle].end <= offset) low = middle + 1;
    else high = middle;
  }
  return regions[low];
}

module.exports = { regionAt, regionsOf };

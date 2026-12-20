"use strict";

// Summary: Finds the places of one whole name in a file and says for each place whether the place is a name, a plain word or a file path.

const { regionAt } = require("./regions");

const FILE_EXTENSION = /^\.(?:js|cjs|mjs|ts|json|md|html|css|svg|png|ico|yml|yaml|txt|log|ps1|sh|cmd|bat|mmd|excalidraw)(?![\w-])/;
const QUOTE_PAIRS = Object.freeze({ "\"": "\"", "'": "'", "`": "`", "\u201c": "\u201d", "\u2018": "\u2019", "\u300c": "\u300d" });

// @purity pure
function backslashesBefore(text, offset, floor) {
  let count = 0;
  while (offset - count - 1 >= floor && text[offset - count - 1] === "\\") count += 1;
  return count;
}

// @purity pure
function isEscaped(text, offset, region) {
  return region.hasEscapes && backslashesBefore(text, offset, region.start) % 2 === 1;
}

// @purity pure
function isJoinedBefore(text, start, region, wordChar) {
  if (start <= region.start) return region.isAfterExpression === true;
  const before = text[start - 1];
  // Why: In the source text "\nsend" the letter n belongs to the escape and not to the name.
  if (wordChar.test(before)) return !isEscaped(text, start - 1, region);
  // Why: In code the hyphen is the minus sign; elsewhere the hyphen joins the parts of one name.
  return before === "-" && region.type !== "code";
}

// @purity pure
function isJoinedAfter(text, end, region, wordChar) {
  if (end >= text.length) return false;
  if (wordChar.test(text[end])) return true;
  return text[end] === "-" && region.type !== "code" && /^-+[\w$]/.test(text.slice(end, end + 8));
}

// @purity pure
function longerNameAt(text, start, end, region) {
  const joint = region.type === "code" ? /[\w$]/ : /[\w$-]/;
  let from = start;
  let to = end;
  while (from > region.start && joint.test(text[from - 1]) && !isEscaped(text, from - 1, region)) from -= 1;
  while (to < text.length && joint.test(text[to])) to += 1;
  return text.slice(from, to).replace(/(?<=[\w$])-+$/, "");
}

// @purity pure
function isPathPart(text, start, end, region) {
  const before = start > region.start ? text[start - 1] : "";
  const after = end < region.end ? text[end] : "";
  return before === "/" || before === "\\" || after === "/" || (after === "\\" && !region.hasEscapes) || FILE_EXTENSION.test(text.slice(end, Math.min(end + 14, region.end)));
}

// @purity pure
function isMarked(text, start, end) {
  const closer = QUOTE_PAIRS[text[start - 1]];
  const after = text[end] === "\\" ? text[end + 1] : text[end];
  if (closer !== undefined && after === closer) return true;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", end) < 0 ? text.length : text.indexOf("\n", end);
  return /\|[ \t]*$/.test(text.slice(lineStart, start)) && /^[ \t]*\|/.test(text.slice(end, lineEnd));
}

// @purity pure
function isInWordRun(text, start, end, region) {
  // Why: A code span can quote a whole message; three plain words in a row are a sentence and no call or command line.
  const before = /(?:^|\s)((?:[A-Za-z]+[,;:.]? )*)$/.exec(text.slice(Math.max(region.start, start - 60), start));
  const after = /^((?:[,;:.]? [A-Za-z]+(?![\w=(:.-]))*)[,;:.!?]?(?:\s|$)/.exec(text.slice(end, Math.min(region.end, end + 60)));
  if (before === null || after === null) return false;
  return (before[1].match(/[A-Za-z]+/g) || []).length + (after[1].match(/[A-Za-z]+/g) || []).length >= 2;
}

// @purity pure
function offsetsOf(text, name) {
  const offsets = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) offsets.push(at);
  return offsets;
}

// @purity pure
function findWholeNames(source, name, form, isWord) {
  const { text, regions } = source;
  const places = [];
  const longer = [];
  for (const start of offsetsOf(text, name)) {
    const end = start + name.length;
    const region = regionAt(regions, start);
    // Why: In a regular expression the dollar sign is the end of the text and not a letter of a name.
    const wordChar = form === "id" || region.type === "regexp" ? /\w/ : /[\w$]/;
    if (isEscaped(text, start, region) || (region.type === "code" && name.includes("-"))) continue;
    if (isJoinedBefore(text, start, region, wordChar) || isJoinedAfter(text, end, region, wordChar)) {
      longer.push(longerNameAt(text, start, end, region));
      continue;
    }
    let status = "name";
    if (form === "identifier" && (region.type === "word" || region.type === "text")) {
      if (isPathPart(text, start, end, region)) status = "path";
      else if (isWord && (region.type === "text" ? !isMarked(text, start, end) : isInWordRun(text, start, end, region))) status = "word";
    }
    places.push({ start, end, status });
  }
  return { places, longer };
}

// @purity pure
function previousCharacter(source, offset) {
  // Why: A comment can stand between the comma and the key, so the search steps over each comment.
  let at = offset - 1;
  while (at >= 0) {
    const region = regionAt(source.regions, at);
    if (region.isComment) {
      const opener = Math.max(source.text.lastIndexOf("//", region.start), source.text.lastIndexOf("/*", region.start));
      at = Math.min(region.start, opener) - 1;
    } else if (source.text.startsWith("*/", at - 1) && at >= 2 && regionAt(source.regions, at - 2).isComment) at -= 2;
    else if (/\s/.test(source.text[at])) at -= 1;
    else return { character: source.text[at], isFirstOfLine: source.text.slice(at + 1, offset).includes("\n"), type: region.type };
  }
  return { character: "", isFirstOfLine: true, type: "text" };
}

// @purity pure
function findJsonKeys(source, name) {
  const { text } = source;
  const places = [];
  for (const start of offsetsOf(text, name)) {
    const end = start + name.length;
    const quote = text[start - 1];
    if (quote !== "\"" && quote !== "'") continue;
    const slashes = backslashesBefore(text, start - 1, 0);
    const closer = "\\".repeat(slashes) + quote;
    if (!text.startsWith(closer, end) || !/^\s*:/.test(text.slice(end + closer.length, end + closer.length + 80))) continue;
    // Why: The text "send" : also stands in a case clause and in a conditional expression; a key follows a brace or a comma.
    const previous = previousCharacter(source, start - 1 - slashes);
    const isKey = previous.character === "{" || previous.character === "," || previous.character === "`" || (previous.isFirstOfLine && previous.type === "text");
    if (isKey) places.push({ start, end, status: "name" });
  }
  return { places, longer: [] };
}

// @purity pure
function findName(source, name, form, isWord) {
  return form === "jsonKey" ? findJsonKeys(source, name) : findWholeNames(source, name, form, isWord);
}

module.exports = { findName };

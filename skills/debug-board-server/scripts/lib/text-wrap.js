"use strict";

// Summary: TextWrap (Entity) chooses line breaks for shape labels and East Asian cell text.
// Spec: FR-1137, FR-1138, FR-1254

const EAST_ASIAN_TEXT = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|\p{Script=Han}/u;
const HAN_CHARACTER = /^\p{Script=Han}/u;
const KATAKANA_CHARACTER = /^\p{Script_Extensions=Katakana}/u;
const LATIN_WORD_CHARACTER = /^[\p{Script=Latin}\p{Nd}]/u;
const OPENING_PUNCTUATION = /^[\p{Ps}\p{Pi}]/u;
const CLOSING_PUNCTUATION = /^[\p{Pe}\p{Pf}.,!?:;\u3001\u3002\uff01\uff1f]/u;
const CHARACTER_SEGMENTER = new Intl.Segmenter("ja", { granularity: "grapheme" });
const WORD_SEGMENTER = new Intl.Segmenter("ja", { granularity: "word" });

const SPACE_BREAK_TAIL_SHARE = 0.3;
// Why: Excalidraw 0.18.1 fits bound text inside these shares of the shape width, with 5 px of padding on each side.
const LABEL_WIDTH_SHARES = Object.freeze({ rectangle: 1, ellipse: Math.SQRT1_2, diamond: 0.5 });
const LABEL_HORIZONTAL_PADDING_PX = 10;

// @purity pure
function hasEastAsianText(text) {
  return EAST_ASIAN_TEXT.test(text);
}

// @purity pure
function protectsBoundary(before, after) {
  return OPENING_PUNCTUATION.test(before) || CLOSING_PUNCTUATION.test(after)
    || (HAN_CHARACTER.test(before) && HAN_CHARACTER.test(after))
    || (KATAKANA_CHARACTER.test(before) && KATAKANA_CHARACTER.test(after))
    || (LATIN_WORD_CHARACTER.test(before) && LATIN_WORD_CHARACTER.test(after));
}

// Summary: wrappedEastAsianLines shall choose breaks for one source line and return its display lines.
// Why: Plans for the rest of the line let a break move earlier when filling the current line would
// leave a single character. Among plans with the same number of single-character lines, prefer fitting
// lines and keeping runs together. Word boundaries and spaces near the right edge guide the remaining breaks.
// @purity pure
function wrappedEastAsianLines(line, roomPx, measureWidthPx, expandsWidth = false) {
  if (measureWidthPx(line) <= roomPx) return [line];

  const characters = [];
  let widthPx = 0;
  for (const { segment, index } of CHARACTER_SEGMENTER.segment(line)) {
    const startWidthPx = widthPx;
    widthPx += measureWidthPx(segment);
    if (segment.trim()) characters.push({ segment, index, startWidthPx, endWidthPx: widthPx });
  }
  const characterCount = characters.length;
  if (characterCount < 2) return [line];

  const wordStarts = new Set(Array.from(WORD_SEGMENTER.segment(line), ({ index }) => index));
  const boundaries = characters.map((character, index) => {
    // @purity pure
    const endOffset = character.index + character.segment.length;
    const next = characters[index + 1];
    if (!next) return { endOffset, kind: "end" };
    if (endOffset < next.index) return { endOffset, kind: "space" };
    if (protectsBoundary(character.segment, next.segment)) return { endOffset, kind: "protected" };
    return { endOffset, kind: wordStarts.has(next.index) ? "word" : "character" };
  });

  const protectedBreakCost = 4 * characterCount + 1;
  const widthGrowthCost = protectedBreakCost ** 2;
  const plans = new Array(characterCount + 1);
  plans[characterCount] = { singleCharacterLines: 0, cost: 0 };

  for (let start = characterCount - 1; start >= 0; start -= 1) {
    const startWidthPx = characters[start].startWidthPx;
    if (characters[characterCount - 1].endWidthPx - startWidthPx <= roomPx) {
      plans[start] = { end: characterCount, singleCharacterLines: Number(start === characterCount - 1), cost: 1 };
      continue;
    }

    for (let end = start + 1; end <= characterCount; end += 1) {
      const lineWidthPx = characters[end - 1].endWidthPx - startWidthPx;
      const exceedsRoom = lineWidthPx > roomPx;
      if (exceedsRoom && end - start > (expandsWidth ? 3 : 1)) break;

      const isSingleCharacterLine = end === start + 1;
      const remainder = plans[end];
      const singleCharacterLines = remainder.singleCharacterLines + Number(isSingleCharacterLine);
      const { kind } = boundaries[end - 1];
      let cost = remainder.cost + 1;
      if (exceedsRoom) cost += widthGrowthCost;
      if (isSingleCharacterLine && end < characterCount) cost += 2 * protectedBreakCost;
      if (kind === "protected") cost += protectedBreakCost;
      if (kind === "character") cost += 2;
      if (kind === "word") cost += 1;
      if (kind === "space" && lineWidthPx < roomPx * (1 - SPACE_BREAK_TAIL_SHARE)) cost += 2;

      const chosen = plans[start];
      if (!chosen || singleCharacterLines < chosen.singleCharacterLines
        || (singleCharacterLines === chosen.singleCharacterLines && cost <= chosen.cost)) {
        plans[start] = { end, singleCharacterLines, cost };
      }
    }
  }

  const lines = [];
  for (let start = 0; start < characterCount; start = plans[start].end) {
    const { end } = plans[start];
    lines.push(line.slice(characters[start].index, boundaries[end - 1].endOffset));
  }
  return lines;
}

// Summary: wrappedSpacedLines shall return the display lines of a shape label with space-separated words.
// @purity pure
function wrappedSpacedLines(line, roomPx, measureWidthPx) {
  if (measureWidthPx(line) <= roomPx) return [line];

  const words = [...line.matchAll(/\S+/gu)];
  if (words.length < 2) return [line];

  const lines = [];
  let start = words[0].index;
  let end = start + words[0][0].length;
  for (const word of words.slice(1)) {
    const wordEnd = word.index + word[0].length;
    if (measureWidthPx(line.slice(start, wordEnd)) > roomPx) {
      lines.push(line.slice(start, end));
      start = word.index;
    }
    end = wordEnd;
  }
  lines.push(line.slice(start, end));
  return lines;
}

// Summary: wrappedShapeLabel shall return a shape Skeleton with its label wrapped to the shape's text width.
// Why: Excalidraw receives the chosen lines and enough width to keep them intact when it binds the label.
// @purity pure
function wrappedShapeLabel(skeleton, measureWidthPx) {
  const widthShare = LABEL_WIDTH_SHARES[skeleton.type];
  const roomPx = Math.max(0, Math.round(skeleton.width * widthShare) - LABEL_HORIZONTAL_PADDING_PX);
  const lines = skeleton.label.text.split(/\r\n?|\n/).flatMap((line) => (
    hasEastAsianText(line)
      ? wrappedEastAsianLines(line, roomPx, measureWidthPx, true)
      : wrappedSpacedLines(line, roomPx, measureWidthPx)
  ));
  const widestLinePx = Math.max(...lines.map(measureWidthPx));
  const width = widestLinePx > roomPx
    ? Math.max(skeleton.width, Math.ceil((widestLinePx + LABEL_HORIZONTAL_PADDING_PX) / widthShare))
    : skeleton.width;
  return { ...skeleton, width, label: { ...skeleton.label, text: lines.join("\n") } };
}

module.exports = { hasEastAsianText, wrappedEastAsianLines, wrappedShapeLabel };

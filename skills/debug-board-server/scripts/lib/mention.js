"use strict";

// Summary: Mention (Entity) reads the names at the end of a Message that say who answers it.

const { isMentionName, MAX_RAW_NAME_UNITS } = require("./board-id");

// Why: The sign is ">" or its full-width form U+FF1E; one or more of them start a Mention.
const SIGN = /[>\uff1e]/u;
const SPACE = /\s/u;
// Why: A Message names a few Watchers; the last 20 names are more than enough.
const MAX_NAMES = 20;

// @purity pure
function skipBack(text, end, pattern) {
  let at = end;
  while (at > 0 && pattern.test(text[at - 1])) at -= 1;
  return at;
}

// Summary: lastMention shall return `{name, start}` of the Mention that ends at `end`, or null.
// Why: The name gets the form NFC, as a Watcher name has.
// Why: It walks back from the end and looks at no more than one name, so the time does not grow with the square of the text.
// @purity pure
function lastMention(text, end) {
  const nameEnd = skipBack(text, end, SPACE);
  const limit = nameEnd - MAX_RAW_NAME_UNITS;
  let nameStart = nameEnd;
  while (nameStart > 0 && nameStart >= limit && !SIGN.test(text[nameStart - 1]) && !SPACE.test(text[nameStart - 1])) nameStart -= 1;
  const name = text.slice(nameStart, nameEnd).normalize("NFC");
  if (!isMentionName(name)) return null;
  const signEnd = skipBack(text, nameStart, SPACE);
  const start = skipBack(text, signEnd, SIGN);
  return start === signEnd ? null : { name, start };
}

// Spec: IMPS-317, FR-736, FR-737, FR-1025
// Why: The text stays as written; only the names come out, in the order of the text, each name once
// without regard to case (FR-224). A text with no Mention gives an empty list.
// @purity pure
function parseMention(text) {
  const names = [];
  if (typeof text === "string") {
    let found = lastMention(text, text.length);
    while (found && names.length < MAX_NAMES) {
      names.push(found.name);
      found = lastMention(text, found.start);
    }
  }
  const seen = new Set();
  const to = [];
  for (const name of names.reverse()) {
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    to.push(name);
  }
  return Object.freeze({ to: Object.freeze(to) });
}

module.exports = { parseMention };

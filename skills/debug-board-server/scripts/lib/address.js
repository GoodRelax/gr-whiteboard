"use strict";

// Summary: Address (Entity) reads the names at the end of a Message that say who answers it.

const { isWatcherName } = require("./board-id");

// Why: The sign is ">" or its full-width form U+FF1E; one or more of them start an Address.
const ADDRESS_AT_END = /[>\uff1e]+\s*([^\s>\uff1e]+)\s*$/u;

// Spec: IMPS-317, FR-736, FR-737
// Why: The text stays as written; only the names come out, in the order of the text, each name once
// without regard to case (FR-224). A text with no Address gives an empty list.
// @purity pure
function parseAddress(text) {
  const names = [];
  let rest = typeof text === "string" ? text.trimEnd() : "";
  for (;;) {
    const found = ADDRESS_AT_END.exec(rest);
    if (!found || !isWatcherName(found[1])) break;
    names.unshift(found[1]);
    rest = rest.slice(0, found.index).trimEnd();
  }
  const seen = new Set();
  const to = [];
  for (const name of names) {
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    to.push(name);
  }
  return Object.freeze({ to: Object.freeze(to) });
}

module.exports = { parseAddress };

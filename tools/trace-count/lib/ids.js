"use strict";

// Summary: Finds the chain IDs in a text; a use case mark UC-n.OK or UC-n.RJk also names its use case UC-n.
// Why: R1 Traceability matches a whole ID only, so FR-1 matches neither NFR-1 nor FR-12.

// @purity pure
function idPatternOf(prefixes) {
  const alternatives = [...prefixes].sort((left, right) => right.length - left.length).join("|");
  return new RegExp(`(?<![\\w-])((?:${alternatives})-\\d+[a-z]?)(?:\\.(OK|RJ\\d+))?(?![\\w-])`, "g");
}

// @purity pure
function findIds(text, pattern) {
  const found = [];
  for (const match of text.matchAll(pattern)) {
    found.push(match[2] === undefined ? match[1] : `${match[1]}.${match[2]}`);
  }
  return found;
}

// @purity pure
function baseIdOf(id) {
  const dot = id.indexOf(".");
  return dot < 0 ? id : id.slice(0, dot);
}

// @purity pure
function prefixOf(id) {
  return id.slice(0, id.indexOf("-"));
}

module.exports = { idPatternOf, findIds, baseIdOf, prefixOf };

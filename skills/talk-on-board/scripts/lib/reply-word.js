"use strict";

// Summary: ReplyWord (Entity) holds the rule that a value from the Board never breaks a line of a reply of a tool.
// Spec: FR-937, FR-938
// Why: The Entity SessionState and several Adapters write ids into reply lines; the rule has no I/O, so it lives in
// an Entity.

// Spec: FR-937, FR-938
// Why: An id or a type from the Board in a text line. The Board takes any 1 to 64 characters as an id, so an
// id with a line break could make a line of its own. A plain id stays as it is; any other becomes a JSON string.
// @purity pure
function safeWord(value) {
  const text = String(value);
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(text) ? text : JSON.stringify(text);
}

module.exports = { safeWord };

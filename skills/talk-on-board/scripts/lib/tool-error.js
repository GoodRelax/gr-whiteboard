"use strict";

// Summary: ToolError (Entity) is the error of a tool call: an error code, the rest of the first line, and the `next:` hint.
// Spec: IMPS-188, FR-221
// Why: Use Cases and Entities of the MCP Server throw it too, so it lives in an Entity and none of them imports the
// Adapter control-client.js for it.

// Why: `detail` is the rest of the first line of the error; `reply` is the parsed body of the Control API, or null.
class ToolError extends Error {
  // @purity pure
  constructor(code, detail = "", next = undefined, reply = null) {
    super(detail);
    this.code = code;
    this.detail = detail;
    this.next = next;
    this.reply = reply;
  }
}

module.exports = { ToolError };

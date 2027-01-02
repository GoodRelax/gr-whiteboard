"use strict";

// Summary: FrameworkTools (Adapter) shall hold the tool `draw_framework`, which draws the frame of one framework of frameworks.json.
// Spec: FR-1161, FR-1162, FR-1163, FR-1164, FR-1165, FR-1166, FR-1200, FR-1201, IMPS-711, FR-553
// Why: Group S registers the tool in mcp.js; this module holds what the tool does (R-302, group K).

const fs = require("fs");
const path = require("path");
const { drawnLine } = require("../lib/brief");
const { OPERATION_TIMEOUT_MS } = require("../lib/control-client");
const { ToolError } = require("../lib/tool-error");
const { buildFrameworkFrame, frameworkEntryOf, freeFramePrefix } = require("../lib/frame-builder");
const { FIELDS, inputOf } = require("../lib/json-schema");

// Spec: FR-553
const FRAMEWORKS_FILE = path.join(__dirname, "..", "..", "..", "consult-on-board", "data", "frameworks.json");

// Summary: readFrameworks shall return the content of frameworks.json of the consult-on-board skill.
// Spec: FR-553, IMPS-711
// @purity semi-pure-mutable
function readFrameworks() {
  return JSON.parse(fs.readFileSync(FRAMEWORKS_FILE, "utf8"));
}

// Summary: frameOrToolError shall return the frame of `args` with its gray examples, or throw the ToolError of a refused framework.
// Spec: FR-1164, FR-1165, FR-1200
// @purity pure
function frameOrToolError(frameworks, args, prefix) {
  try {
    return buildFrameworkFrame(frameworkEntryOf(frameworks, args.framework), {
      subject: args.subject, language: args.language, prefix, examples: args.examples,
    });
  } catch (error) {
    if (error.code === "UnknownFramework") throw new ToolError("UnknownFramework", error.message, "call draw_framework with an id of frameworks.json");
    if (error.code === "FrameworkNeedsSkill") throw new ToolError("FrameworkNeedsSkill", error.message, `run the skill ${error.skill}`);
    if (error.code === "InvalidArguments") throw new ToolError("InvalidArguments", error.message, "fix that argument and call again");
    throw error;
  }
}

// @purity semi-pure-mutable
function prepareFramework(args) {
  const frameworks = readFrameworks();
  const frame = frameOrToolError(frameworks, args, args.idPrefix ?? "probe");
  return { frameworks, frame };
}

// Summary: drawFramework shall draw the frame of one entry of frameworks.json as one `draw` Operation and reply as FR-1162.
// Spec: FR-1161, FR-1162, FR-1163, FR-1166, FR-1200, FR-1201, IMPS-711
// Why: Without `idPrefix`, the frame takes the first `frameN` that no Item uses (FR-1201).
// @purity non-pure
async function drawFramework(args, context, prepared) {
  let frame = prepared.frame;
  if (args.idPrefix === undefined) {
    const { json } = await context.calls.call(args, "GET", "/board");
    frame = frameOrToolError(prepared.frameworks, args, freeFramePrefix((json.items || []).map((item) => item.id)));
  }
  const prefix = frame.prefix;
  const body = { elements: frame.elements, isFramework: true };
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/draw", body, OPERATION_TIMEOUT_MS);
  return {
    text: drawnLine("draw", { elementCount: frame.elements.length, ...json }, { idPrefix: prefix, shape: frame.shape, hasIds: false }),
    count: json.elementCount,
  };
}

const TOOLS = Object.freeze([
  {
    // Spec: FR-1161, FR-1200
    name: "draw_framework",
    description: "Draw a framework of frameworks.json (consult-on-board) by id, titled with its name and subject.",
    inputSchema: inputOf({
      framework: { type: "string", pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" },
      subject: { type: "string", minLength: 1, maxLength: 200 },
      language: { enum: ["en", "ja"] },
      at: FIELDS.at,
      examples: {
        type: "array",
        items: {
          type: "object",
          properties: { slotNumber: { type: "integer", minimum: 1, maximum: 200 }, text: { type: "string", minLength: 1, maxLength: 200 } },
          required: ["slotNumber", "text"],
          additionalProperties: false,
        },
        maxItems: 200,
      },
      idPrefix: { type: "string", pattern: "^[A-Za-z0-9_]{1,12}$" },
      board: FIELDS.board,
    }, ["framework"]),
    prepare: prepareFramework,
    run: drawFramework,
  },
]);

module.exports = { TOOLS, FRAMEWORKS_FILE };

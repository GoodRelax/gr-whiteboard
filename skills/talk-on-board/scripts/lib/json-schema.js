"use strict";

// Summary: JsonSchema (Entity) checks a value against the small part of JSON Schema that the tools use, and holds the fields that several tools share.
// Spec: IMPS-189
// Why: The part is type, required, properties, additionalProperties false, const, enum, minimum, maximum, minLength,
// maxLength, minItems, maxItems, items, and pattern; `default` and `description` only tell the Agent.

// Spec: NFR-018
// Why: One constant per shared field, so `tools/list` stays small and the tools agree (6 of the architecture).
const FIELDS = Object.freeze({
  board: Object.freeze({ type: "string" }),
  at: Object.freeze({
    type: "object", properties: Object.freeze({ x: Object.freeze({ type: "number" }), y: Object.freeze({ type: "number" }) }),
    required: Object.freeze(["x", "y"]), additionalProperties: false,
  }),
  region: Object.freeze({
    type: "object",
    properties: Object.freeze({
      x: Object.freeze({ type: "number" }), y: Object.freeze({ type: "number" }),
      width: Object.freeze({ type: "number" }), height: Object.freeze({ type: "number" }),
    }),
    required: Object.freeze(["x", "y", "width", "height"]), additionalProperties: false,
  }),
  text: Object.freeze({ type: "string", minLength: 1 }),
  count: Object.freeze({ type: "integer", minimum: 1 }),
  flag: Object.freeze({ type: "boolean" }),
  ids: Object.freeze({ type: "array", items: Object.freeze({ type: "string" }) }),
});

// Spec: IMPS-716
// Why: `tools/list` leaves out these keys; the check of a call still reads them (FR-141).
const UNLISTED_KEYS = Object.freeze(["additionalProperties", "$comment"]);

// Summary: inputOf shall return the input schema of a tool: an object that takes only `properties`.
// @purity pure
function inputOf(properties, required = []) {
  const schema = { type: "object", properties };
  if (required.length > 0) schema.required = required;
  return Object.freeze({ ...schema, additionalProperties: false });
}

// Summary: listedSchemaOf shall return the input schema that `tools/list` sends: `schema` without `additionalProperties`, `$comment`,
// and a `minLength` of 1, at every depth.
// Spec: IMPS-716, NFR-018
// Why: The MCP Server checks each call against the whole schema (validate), so the shorter list changes no rule.
// @purity pure
function listedSchemaOf(schema) {
  if (Array.isArray(schema)) return schema.map(listedSchemaOf);
  if (schema === null || typeof schema !== "object") return schema;
  const listed = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!UNLISTED_KEYS.includes(key) && !(key === "minLength" && value === 1)) listed[key] = listedSchemaOf(value);
  }
  return listed;
}

// @purity pure
function isTypeMatched(type, value) {
  switch (type) {
    case "object": return value !== null && typeof value === "object" && !Array.isArray(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "integer": return Number.isInteger(value);
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "boolean": return typeof value === "boolean";
    default: return true;
  }
}

// Summary: wrongFieldOf shall return null, or { field, message } for the first field of `value` that `schema` refuses.
// @purity pure
function wrongFieldOf(schema, value, field) {
  if (schema.type && !isTypeMatched(schema.type, value)) return { field, message: `${field} must be ${schema.type === "integer" ? "an integer" : `${schema.type === "object" || schema.type === "array" ? "an" : "a"} ${schema.type}`}` };
  if (schema.enum && !schema.enum.includes(value)) return { field, message: `${field} must be one of ${schema.enum.join(", ")}` };
  // Spec: FR-1230, ADR-57
  if (schema.const !== undefined && value !== schema.const) return { field, message: `${field} must be ${JSON.stringify(schema.const)}` };
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return { field, message: `${field} must be at least ${schema.minimum}` };
    if (schema.maximum !== undefined && value > schema.maximum) return { field, message: `${field} must be at most ${schema.maximum}` };
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return { field, message: `${field} must have at least ${schema.minLength} characters` };
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return { field, message: `${field} must have at most ${schema.maxLength} characters` };
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return { field, message: `${field} must match ${schema.pattern}` };
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return { field, message: `${field} must have at least ${schema.minItems} items` };
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return { field, message: `${field} must have at most ${schema.maxItems} items` };
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        const wrong = wrongFieldOf(schema.items, value[i], `${field}[${i}]`);
        if (wrong) return wrong;
      }
    }
  }
  if (schema.type === "object" && value !== null && typeof value === "object") {
    for (const name of schema.required || []) {
      if (value[name] === undefined) return { field: field ? `${field}.${name}` : name, message: `${name} is required` };
    }
    const properties = schema.properties || {};
    for (const [name, inner] of Object.entries(value)) {
      const path = field ? `${field}.${name}` : name;
      if (!properties[name]) {
        if (schema.additionalProperties === false) return { field: path, message: `${path} is not a field of this tool` };
        continue;
      }
      const wrong = wrongFieldOf(properties[name], inner, path);
      if (wrong) return wrong;
    }
  }
  return null;
}

// Summary: validate shall return null, or { field, message } for the first wrong field.
// Spec: IMPS-189
// @purity pure
function validate(schema, value) {
  return wrongFieldOf(schema, value, "");
}

module.exports = { FIELDS, inputOf, listedSchemaOf, validate };

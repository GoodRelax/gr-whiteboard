"use strict";

// Summary: Checks the glossary JSON and the ID registry JSON against the keys of ANMS v0.36, and generates the Markdown table of each from the JSON.
// Why: ANMS makes the JSON the source of truth and the table a generated copy, so the table is never edited by hand.

// Why: The template writes an empty cell as the em dash; the code stays ASCII, so the character is built from its code.
const EMPTY_CELL = String.fromCharCode(0x2014);
const CAMEL_CASE = /^[a-z][A-Za-z0-9]*$/;
const PROJECT_KEY = /^x[A-Z][A-Za-z0-9]*$/;
const GLOSSARY_KEYS = Object.freeze(["key", "label", "definition", "avoid", "renames", "id", "checkedBasis", "provisional"]);
const RENAME_KEYS = Object.freeze(["from", "version", "reason", "basis"]);
const REGISTRY_KEYS = Object.freeze(["prefix", "standsFor", "meaning", "section"]);
const BANNED_WORDS = /\b(?:it|its|this|these|they|them|their|itself|etc)\b/i;
const NON_ASCII = /[^\x20-\x7e]/;

// @purity pure
function cellOf(value) {
  const text = value === undefined || value === null || value === "" ? EMPTY_CELL : String(value);
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

// @purity pure
function tableOf(header, rows) {
  const lines = [`| ${header.join(" | ")} |`, `| ${header.map((name) => "-".repeat(name.length)).join(" | ")} |`];
  for (const row of rows) lines.push(`| ${row.map(cellOf).join(" | ")} |`);
  return `${lines.join("\n")}\n`;
}

// @purity pure
function hasEnglish(text) {
  return text !== null && typeof text === "object" && typeof text.en === "string" && text.en !== "";
}

// @purity pure
function checkRegistry(json) {
  const problems = [];
  const prefixes = json !== null && typeof json === "object" ? json.prefixes : undefined;
  if (!Array.isArray(prefixes)) return ["the ID registry has no list prefixes"];
  const seen = new Set();
  for (const [index, row] of prefixes.entries()) {
    const where = `prefixes[${index}]${row && row.prefix ? ` (${row.prefix})` : ""}`;
    for (const key of REGISTRY_KEYS) if (typeof row[key] !== "string" || row[key] === "") problems.push(`${where} has no ${key}`);
    for (const key of Object.keys(row)) if (!REGISTRY_KEYS.includes(key)) problems.push(`${where} has the key ${key}, which ANMS does not define`);
    if (typeof row.prefix === "string" && !/^[A-Z]+$/.test(row.prefix)) problems.push(`${where} prefix is not capital letters`);
    if (seen.has(row.prefix)) problems.push(`${where} repeats the prefix`);
    seen.add(row.prefix);
  }
  return problems;
}

// @purity pure
function registryTable(json) {
  return tableOf(REGISTRY_KEYS, json.prefixes.map((row) => REGISTRY_KEYS.map((key) => row[key])));
}

// @purity pure
function renameProblems(where, renames) {
  if (!Array.isArray(renames)) return [`${where} renames is not a list`];
  const problems = [];
  for (const [index, rename] of renames.entries()) {
    for (const key of ["from", "version", "basis"]) if (typeof rename[key] !== "string" || rename[key] === "") problems.push(`${where} renames[${index}] has no ${key}`);
    if (!hasEnglish(rename.reason)) problems.push(`${where} renames[${index}] has no reason.en`);
    for (const key of Object.keys(rename)) if (!RENAME_KEYS.includes(key)) problems.push(`${where} renames[${index}] has the key ${key}, which ANMS does not define`);
  }
  return problems;
}

// @purity pure
function checkGlossary(json) {
  const terms = json !== null && typeof json === "object" ? json.terms : undefined;
  if (!Array.isArray(terms)) return ["the glossary has no list terms"];
  const problems = [];
  const keys = new Set();
  const ids = new Set();
  for (const [index, row] of terms.entries()) {
    const where = `terms[${index}]${typeof row.key === "string" ? ` (${row.key})` : ""}`;
    if (typeof row.key !== "string" || !CAMEL_CASE.test(row.key)) problems.push(`${where} key is not camelCase`);
    if (keys.has(row.key)) problems.push(`${where} repeats the key`);
    keys.add(row.key);
    if (!hasEnglish(row.label)) problems.push(`${where} has no label.en`);
    if (!hasEnglish(row.definition)) problems.push(`${where} has no definition.en`);
    if ((row.checkedBasis === undefined) === (row.provisional === undefined)) problems.push(`${where} needs exactly one of checkedBasis and provisional`);
    if (row.id !== undefined && ids.has(row.id)) problems.push(`${where} repeats the wording ID ${row.id}`);
    if (row.id !== undefined) ids.add(row.id);
    for (const key of Object.keys(row)) if (!GLOSSARY_KEYS.includes(key) && !PROJECT_KEY.test(key)) problems.push(`${where} has the key ${key}; a project key starts with x`);
    if (row.renames !== undefined) problems.push(...renameProblems(where, row.renames));
    const english = hasEnglish(row.definition) ? row.definition.en : "";
    if (BANNED_WORDS.test(english.replace(/`[^`]*`/g, ""))) problems.push(`${where} definition.en holds a pronoun or etc.`);
    if (NON_ASCII.test(english + (hasEnglish(row.label) ? row.label.en : ""))) problems.push(`${where} English text holds a character outside ASCII`);
  }
  return problems;
}

// @purity pure
function termCell(row) {
  // Why: An identifier row of this project has no Japanese label, and its term is the identifiers it combines.
  if (Array.isArray(row.xForms) && row.xForms.length > 0 && !(row.label && row.label.ja)) return row.xForms.map((form) => `\`${form}\``).join(", ");
  return hasEnglish(row.label) ? row.label.en : "";
}

// @purity pure
function glossaryTable(json) {
  const hasWordingId = json.terms.some((row) => row.id !== undefined);
  const hasProvisional = json.terms.some((row) => row.provisional !== undefined);
  const header = [
    ...(hasWordingId ? ["Wording ID"] : []),
    "Key", "Term", "Definition", "Rephrasings to Avoid", "Rename History", "Ruling Record",
    ...(hasProvisional ? ["Provisional Mark"] : []),
  ];
  const rows = json.terms.map((row) => [
    ...(hasWordingId ? [row.id] : []),
    row.key,
    termCell(row),
    hasEnglish(row.definition) ? row.definition.en : "",
    (row.avoid || []).join(", "),
    (row.renames || []).map((rename) => `${rename.from} (${rename.version})`).join(", "),
    row.checkedBasis,
    ...(hasProvisional ? [row.provisional] : []),
  ]);
  return tableOf(header, rows);
}

module.exports = { EMPTY_CELL, checkGlossary, checkRegistry, glossaryTable, registryTable };

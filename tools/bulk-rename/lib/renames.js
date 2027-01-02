"use strict";

// Summary: Reads the two inputs, the rename list and the renames[] of a glossary, into one checked list of renames.

const FORMS = Object.freeze(["identifier", "id", "jsonKey"]);
const NAME_PATTERNS = Object.freeze({
  identifier: /^-{0,2}[A-Za-z_$][\w$]*(?:-[\w$]+)*$/,
  id: /^[A-Z][A-Z0-9]*-\d+[a-z]?(?:\.[A-Z]+\d*)?$/,
  jsonKey: /^[^"'\\\r\n]+$/,
});
const ENTRY_KEYS = Object.freeze(["from", "to", "scope", "isWord"]);
const SCOPE_KEYS = Object.freeze(["files", "exclude", "form"]);

class InputError extends Error {}

// @purity pure
function isOrdinaryWord(name) {
  // Why: No word list is a dependency, so each name of letters only with no inner capital counts as an English word; a person then reads the place.
  return /^[A-Za-z]?[a-z]+$/.test(name);
}

// @purity pure
function checkKeys(value, allowed, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new InputError(`${where} is not an object`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new InputError(`${where} has the unknown key ${key}`);
}

// @purity pure
function checkGlobs(globs, where, isRequired) {
  if (globs === undefined && !isRequired) return [];
  const isList = Array.isArray(globs) && globs.every((glob) => typeof glob === "string" && glob !== "");
  if (!isList || (isRequired && globs.length === 0)) throw new InputError(`${where} is not a list of globs`);
  return [...globs];
}

// @purity pure
function checkName(name, form, where) {
  if (typeof name !== "string" || !NAME_PATTERNS[form].test(name)) throw new InputError(`${where} ${JSON.stringify(name)} is not a name of the form ${form}`);
}

// @purity pure
function makeRename({ from, to, form, files, exclude, isWord, term }, where) {
  if (!FORMS.includes(form)) throw new InputError(`${where} form is not one of ${FORMS.join(", ")}`);
  checkName(from, form, `${where} from`);
  checkName(to, form, `${where} to`);
  if (from === to) throw new InputError(`${where} renames ${from} to the same name`);
  if (isWord !== undefined && typeof isWord !== "boolean") throw new InputError(`${where} isWord is not true or false`);
  return { from, to, form, files, exclude, term, isWord: isWord === undefined ? isOrdinaryWord(from) : isWord };
}

// @purity pure
function readRenameList(json) {
  if (!Array.isArray(json)) throw new InputError("the rename list is not a JSON list");
  return json.map((entry, index) => {
    // @purity pure
    const where = `renames[${index}]`;
    checkKeys(entry, ENTRY_KEYS, where);
    checkKeys(entry.scope, SCOPE_KEYS, `${where} scope`);
    const files = checkGlobs(entry.scope.files, `${where} scope.files`, true);
    const exclude = checkGlobs(entry.scope.exclude, `${where} scope.exclude`, false);
    return makeRename({ from: entry.from, to: entry.to, form: entry.scope.form, files, exclude, isWord: entry.isWord, term: null }, where);
  });
}

// @purity pure
function readGlossaryRenames(json, { files, exclude, form, version }) {
  const terms = json !== null && typeof json === "object" ? json.terms : undefined;
  if (!Array.isArray(terms)) throw new InputError("the glossary has no list terms");
  const renames = [];
  for (const [index, row] of terms.entries()) {
    if (row === null || typeof row !== "object") throw new InputError(`terms[${index}] is not an object`);
    if (row.renames === undefined) continue;
    if (!Array.isArray(row.renames)) throw new InputError(`terms[${index}] renames is not a list`);
    for (const [position, rename] of row.renames.entries()) {
      const where = `terms[${index}] renames[${position}]`;
      if (rename === null || typeof rename !== "object") throw new InputError(`${where} is not an object`);
      if (version !== null && rename.version !== version) continue;
      // Why: Each element holds a former key of one term, so each former key goes straight to the key of today.
      renames.push(makeRename({ from: rename.from, to: row.key, form, files, exclude, term: row.key }, where));
    }
  }
  return renames;
}

module.exports = { FORMS, InputError, isOrdinaryWord, readGlossaryRenames, readRenameList };

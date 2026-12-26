"use strict";

// Summary: Checks that the texts which users see (the Skills, frameworks.json, page/ui-text.json and the other files of skills/ outside vendor-licenses/, and README.md) hold none of the Japanese rephrasings to avoid of the glossary rows flowchart, font and framework.
// Why: Code stays ASCII, so the Japanese words of this file are \u escapes; the words to avoid come from docs/data/glossary.json, the source of truth.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.join(__dirname, "..", "..");
const GLOSSARY = require("../../docs/data/glossary.json");
const FRAMEWORKS = require("../../skills/consult-on-board/data/frameworks.json");
const CHECKED_TERM_KEYS = Object.freeze(["flowchart", "font", "framework"]);
const TEXT_FILE_EXTENSIONS = new Set([".json", ".js", ".cjs", ".mjs", ".md", ".html", ".css", ".mmd", ".txt"]);
const SKIPPED_FOLDERS = new Set(["node_modules", ".git"]);
// Why: The files of vendor-licenses/ are the license texts of the libraries (APR-8, IMPS-752), not texts of the product. The copies of
// the libraries (with the locales of Excalidraw, whose Chinese words have the same letters) stay out of the repository (R-332).
const SKIPPED_FOLDER_PATHS = new Set([path.join(REPO_ROOT, "skills", "debug-board-server", "vendor-licenses")]);
const JAPANESE_LABELS = Object.freeze({
  flowchart: "\u30d5\u30ed\u30fc\u30c1\u30e3\u30fc\u30c8",
  font: "\u30d5\u30a9\u30f3\u30c8",
  framework: "\u30d5\u30ec\u30fc\u30e0\u30ef\u30fc\u30af",
});
const WORDS_TO_AVOID = Object.freeze({
  flowchart: "\u6d41\u308c\u56f3",
  font: "\u5b57\u5f62",
  framework: "\u67a0\u7d44\u307f",
});
// Why: The 0.8.0 UAT found guides that ended in "...kata." where the owner's word is the label of the row framework.
const KATA_AT_SENTENCE_END = "\u578b\u3002";

function glossaryTermOf(key) {
  const term = GLOSSARY.terms.find((candidate) => candidate.key === key);
  assert.ok(term, `the glossary has no row ${key}`);
  return term;
}

// Why: An entry with ASCII text (for example a word with "(for a framework)") limits the word to one sense, which a text search cannot judge.
function wordsToAvoidOf(key) {
  return (glossaryTermOf(key).avoid || []).filter((word) => /^[^\x00-\x7f]+$/.test(word));
}

function productTextFiles() {
  const files = [path.join(REPO_ROOT, "README.md")];
  const pending = [path.join(REPO_ROOT, "skills")];
  while (pending.length > 0) {
    const folder = pending.pop();
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const entryPath = path.join(folder, entry.name);
      if (SKIPPED_FOLDERS.has(entry.name) || SKIPPED_FOLDER_PATHS.has(entryPath)) continue;
      if (entry.isDirectory()) pending.push(entryPath);
      else if (TEXT_FILE_EXTENSIONS.has(path.extname(entry.name))) files.push(entryPath);
    }
  }
  return files.sort();
}

// Why: JSON and JavaScript may write a Japanese text as \u escapes, which the page and the Agent show as the letters.
function decodedTextOf(rawText) {
  return rawText.replace(/\\u([0-9a-fA-F]{4})/g, (escape, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function placesOfWords(rawText, words) {
  const places = [];
  decodedTextOf(rawText).split(/\r?\n/).forEach((lineText, index) => {
    for (const word of words) if (lineText.includes(word)) places.push({ line: index + 1, word });
  });
  return places;
}

// Spec: TRM-536, TRM-537, TRM-538, FR-1155, IMPS-710
test("should keep in the glossary the Japanese labels and the Japanese words to avoid of the rows flowchart, font and framework", () => {
  for (const key of CHECKED_TERM_KEYS) {
    const term = glossaryTermOf(key);
    assert.equal(term.label.ja, JAPANESE_LABELS[key], `label.ja of ${key}`);
    assert.ok(wordsToAvoidOf(key).includes(WORDS_TO_AVOID[key]), `avoid of ${key}`);
  }
});

// Spec: IMPS-710
test("given a JavaScript text with a word to avoid as a \\u escape, when the text is searched, then the place names the line of the word", () => {
  const sampleText = `const title = "x";\nconst label = "\\u6d41\\u308c\\u56f3";\n`;
  assert.deepEqual(placesOfWords(sampleText, [WORDS_TO_AVOID.flowchart]), [{ line: 2, word: WORDS_TO_AVOID.flowchart }]);
});

// Spec: UC-25.OK, GL-7, FR-1155, IMPS-710
test("SCN-611: The Japanese words", () => {
  const words = CHECKED_TERM_KEYS.flatMap(wordsToAvoidOf);
  const files = productTextFiles();
  for (const required of ["skills/consult-on-board/data/frameworks.json", "skills/debug-board-server/page/ui-text.json", "skills/talk-on-board/SKILL.md"]) {
    assert.ok(files.includes(path.join(REPO_ROOT, required)), `the search reads ${required}`);
  }
  const found = files.flatMap((file) => placesOfWords(fs.readFileSync(file, "utf8"), words)
    .map((place) => `${path.relative(REPO_ROOT, file).split(path.sep).join("/")}:${place.line} ${JSON.stringify(place.word)}`));
  assert.deepEqual(found, []);
});

// Spec: TRM-538, FR-1155, IMPS-710
test("given frameworks.json, when each guide.ja is read, then no guide ends a sentence with kata in place of the label of the row framework", () => {
  // Why: The entries with `skill` (a Skill runs them) hold only an English guide.
  const withJapaneseGuide = FRAMEWORKS.frameworks.filter((entry) => typeof entry.guide.ja === "string");
  assert.ok(withJapaneseGuide.length > 100, "frameworks.json holds the Japanese guides");
  const found = withJapaneseGuide.filter((entry) => entry.guide.ja.includes(KATA_AT_SENTENCE_END)).map((entry) => entry.id);
  assert.deepEqual(found, []);
});

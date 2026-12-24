# bulk-rename

Renames names and IDs in bulk across the spec, the code and the tests. The tool is the mechanism that
ANMS v0.36 asks for in "Renaming Steps". Without `--write` the tool only lists the places.

```bash
node tools/bulk-rename/cli.js --renames <list.json> [--write]
node tools/bulk-rename/cli.js --glossary docs/data/glossary.json --scope "skills/**" --scope "docs/**" [--write]
```

| Exit code | Meaning |
|:---|:---|
| 0 | The places are listed, or the files are written |
| 1 | The set of renames is refused; no file is written |
| 2 | A tool error: a bad argument, a bad input, a scope with no file, or a folder that is no top folder of a git repository |

## Input

A rename list is a JSON list:

```json
[
  { "from": "FR-001", "to": "IMPS-1", "scope": { "files": ["skills/**", "test/**"], "form": "id" } },
  { "from": "send", "to": "post", "scope": { "files": ["skills/**"], "exclude": ["**/vendor/**"], "form": "identifier" } }
]
```

| Form | What counts as a match |
|:---|:---|
| `identifier` | A whole identifier, also a kebab-case name or a flag such as `--board` |
| `id` | A whole ID, such as `FR-001`, `FR-009a` or `UC-1.OK`; a rename of `UC-1` also moves the marks of `UC-1` |
| `jsonKey` | A quoted JSON key (`"name":`), also in JavaScript and in Markdown; never a value, a `case` clause or a conditional expression |

`isWord` (optional, `true` or `false`) says whether `from` is an ordinary English word. Without `isWord`, each
name of letters only, with no capital after the first letter, counts as an English word.

With `--glossary`, each `renames[].from` goes to the `key` of its row. `--scope`, `--exclude` and `--form` give
the scope, and `--renamed-in <version>` takes only the elements with that `version`. The glossary holds only
the key, so another written form (PascalCase, snake_case, the label) needs an entry in a rename list.

## Guarantees

1. A name that is the start or a part of a longer name never changes the longer name: `FR-01` and `FR-012`,
   `FR-23` and `FR-23a`, `send` and `sendCount`, `board` and `board_open` or `board-open`. The report lists
   the longer names, because "Renaming Steps" asks a person to look at each one.
2. All renames apply in one pass on the original text. A swap, a cycle and a chain (`a` to `b` and `b` to
   `c`) give the same result in any order of the list.

## Places for a person

The tool lists these places and never changes them:

- **Plain word:** an English word in a sentence: Markdown text, a comment, a string with a space, or three
  plain words in a row in a code span. A word in quotes, backticks or corner brackets, or alone in a table
  cell, is a name and changes.
- **File path:** an identifier next to a slash or before a file extension (`./lib/board.js`). The tool
  renames no file, so a change would break the path.

## Refusals

- One old name has two new names in one file; the report lists the places.
- A new name already exists in the scope, and the same run does not rename that place.
- Two old names get one new name in one file, unless both are former keys of one glossary term.
- A file to change has uncommitted changes, and `--allow-dirty` is not given.

## Files

The tool reads only the regular files that git tracks, and never `node_modules`, `.git` or `temp` folders. The
input files stay unchanged, because the inputs hold the old names on purpose. Line ends, byte order marks
and the encoding (UTF-8 or UTF-16) stay; the report names each other file in the scope as not read.

After `--write` the tool reads all tracked files again and counts the old names that remain per file, in the
scope and outside the scope.

## Limits

- A short form such as `FR-001/002` and a range such as `FR-001 to FR-009` hold IDs that the tool does not see.
- One old ID that splits into several new IDs needs a person, who picks the new ID at each place.
- The tool knows no variable scope: a target name in an unrelated function also refuses the rename.
- A JavaScript file or fence that does not parse is read as sentences, and so are the languages other than
  JavaScript and JSON.
- The same swap run twice swaps the names back.

## Rules

The tests of `test/bulk-rename.test.js` name these rules in `// Spec:` (R6: each test names its parent). The
rules serve the review standard v0.36: NDD "Renaming" (MUST), NDD "Provisional Names and Bulk Replacement"
(MUST), and Appendix A.2 (the renaming steps and the requirements of a bulk replacement tool).

| Rule | The tool shall | Standard row |
|:---|:---|:---|
| BR-1 | change a name or an ID only as a whole, never a longer name that starts with it or holds it, and list the longer names (guarantee 1) | NDD Provisional Names and Bulk Replacement; A.2 |
| BR-2 | apply all renames in one pass on the original text, so that a swap, a cycle and a chain give the same result in any order of the list (guarantee 2) | NDD Provisional Names and Bulk Replacement; A.2 |
| BR-3 | match by the form of the rename: `identifier`, `id` (with the marks of a use case), or `jsonKey` (a quoted key only) | A.2 |
| BR-4 | list a plain English word in a sentence and never change it; `isWord` overrides the guess | A.2 |
| BR-5 | list a part of a file path and never change it | A.2 |
| BR-6 | read a JavaScript file that does not parse as sentences, and report the file | A.2 |
| BR-7 | refuse the whole set of renames, and write no file, for the refusals of "Refusals" | NDD Renaming; A.2 |
| BR-8 | name the entry of a bad input, and end with exit 2 for a bad argument, a bad input, a scope with no file, or a folder that is no top folder of a git repository | A.2 |
| BR-9 | write nothing without `--write`, and after `--write` count the old names that remain per file, in the scope and outside the scope | NDD Renaming (the search for the old name after a rename) |
| BR-10 | read only the regular files that git tracks, never `temp`, `node_modules` or untracked files, keep line ends, byte order marks and the encoding, and name each file in the scope that it did not read | A.2 |
| BR-11 | take the renames from the glossary, and leave the input files unchanged | NDD Renaming (the glossary keeps the rename history) |

# spec-tables

Checks the glossary JSON and the ID registry JSON against the keys of ANMS v0.36 ("Machine-Readable
Sources (JSON)"), and writes the Markdown table generated from the JSON. ANMS makes the JSON the source of
truth, so the tables of 1.11 Glossary and Appendix A.4 ID Registry are generated, never edited by hand.

```bash
node tools/spec-tables/cli.js glossary <glossary.json> [--out <table.md>]
node tools/spec-tables/cli.js registry <id-registry.json> [--out <table.md>]
```

| Exit code | Meaning |
|:---|:---|
| 0 | The table was written, and the JSON follows the checks |
| 1 | The table was written, and the JSON breaks a check (each problem on standard error) |
| 2 | A tool error: bad arguments, an unreadable JSON, or no `terms` / `prefixes` list |

## Checks

- ID registry `prefixes[]`: the keys `prefix`, `standsFor`, `meaning` and `section` and no other key, a
  prefix of capital letters, and no repeated prefix.
- Glossary `terms[]`: a unique camelCase `key`, `label.en`, `definition.en`, exactly one of
  `checkedBasis` and `provisional`, a unique wording `id`, no key outside ANMS except a project key that
  starts with `x`, `renames[]` with `from`, `version`, `reason.en` and `basis`, an English definition
  without pronouns or "etc.", and ASCII English text.

## Tables

- ID registry: `prefix | standsFor | meaning | section`.
- Glossary: `Wording ID | Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record |
  Provisional Mark`; the Wording ID column and the Provisional Mark column appear only when a row holds a
  value. The term of an identifier row (a row with the project key `xForms` and no Japanese label) is the
  list of its identifiers. An empty cell holds the em dash of the template.

The JSON files move to `docs/data/` after the answer of OPI-3 (1.7). Until then the spec keeps its tables,
and this tool writes no file under `docs/`.

## Rules

The tests of `test/spec-tables.test.js` name these rules in `// Spec:` (R6: each test names its parent). The
rules serve the review standard v0.36, NDD "Machine-Readable Sources" (MUST: the JSON is the source of truth,
and the table is generated from the JSON) and NDD "Glossary" (MUST).

| Rule | The tool shall | Standard row |
|:---|:---|:---|
| ST-1 | report each prefix of the ID registry with a missing key, a key outside ANMS, a prefix that is not capital letters, or a repeated prefix | NDD Machine-Readable Sources |
| ST-2 | report each term of the glossary that breaks a check of "Checks" (key, labels, definition, ruling or provisional mark, wording ID, project keys, renames, ASCII English) | NDD Glossary; NDD Machine-Readable Sources |
| ST-3 | write the ID registry table with the four columns of ANMS in the order of the JSON | NDD Machine-Readable Sources |
| ST-4 | write the glossary table with the optional columns only when a row holds a value, a pipe escaped, and the em dash in an empty cell | NDD Machine-Readable Sources |
| ST-5 | write the table to standard output or to `--out`, end with exit 1 and each problem on standard error when the JSON breaks a check, and end with exit 2 for a tool error | NDD Machine-Readable Sources |

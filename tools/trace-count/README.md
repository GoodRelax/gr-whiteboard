# trace-count

Counts the four gaps of R1 Traceability of the review standard GoodRelax/gr-sw-maker
`process-rules/review-standards-en.md`, tag `v0.36` (`d4ae5fd`), version `20261213T150146Z`, with the
places for parent IDs of the spec template ANMS v0.36 ("IDs and Bidirectional Traceability").

```bash
npm run trace:count
node tools/trace-count/cli.js [--json] [--list] [--fail-on-gaps] [--config <file>]
```

`npm test` runs the counter after the unit tests and prints the counts. Without `--fail-on-gaps` the
counter only reports (exit 0); with `--fail-on-gaps` any gap gives exit 1. Exit 2 is a tool error.

## The four gaps

| Gap | Counts |
|:---|:---|
| 1 | Chain items with no parent, except the top items (Purposes) |
| 2 | Items above the requirements (Issues, Challenges, Goals, UCFs, use cases) with no child |
| 3 | Leaf requirements (no child requirement) with no implementation, or with neither a test nor a row in the verification method table of 6.1; a requirement whose whole ID 1.10 Limitations names is deferred and not counted |
| 4 | Other parents (IMPS) with no implementation or no test |

The report also counts the parent IDs that name no item of the spec (for example a removed ID in a traces
column).

## What the counter reads

- **Spec files** (`spec`): the Parent ID column of Chapter 1, `traces:` at the end of the intent field of a
  use case, `traces:` under a heading (a UCF, a diagram of 4.5), the traces column of any table (the
  requirements, 4.2, 4.4, Chapter 5, the case tables of 6.x), the tags of a Gherkin scenario (also the tags
  of its Feature and Rule) and the `(traces: ...)` in the name of a scenario of the earlier template, the
  requirement ID column of the verification method table, and the body of the Limitations section. A use
  case heading `UC-n` gives the mark `UC-n.OK`, and each rejection line `- RJk` under the heading gives
  `UC-n.RJk`. A table row defines an item when the first column is `ID`; a heading or a scenario defines an
  item when the text starts with an ID. Code blocks other than Gherkin are skipped.
- **Implementation** (`implementation`): `// Spec:` in code (the IDs on the `Spec:` line and on the next
  comment lines without a kind), `/* Spec: ... */` in CSS, `<!-- Spec: ... -->` in Markdown files (prompt files and
  the README), both kinds in an HTML file (its markup, its style, and its script), and the IDs that `dataFiles` of
  the config names for a data file that holds no comment (JSON).
- **Tests** (`tests`): `// Spec:` in test code.

An ID matches as a whole: `FR-1` matches neither `NFR-1` nor `FR-12`. A mark `UC-n.OK` also counts as a
child of `UC-n`. An implementation or a test of an IMPS also counts for the requirements in the traces of
the IMPS.

## Config

`trace-count.config.json` (paths are relative to `root`, which is relative to the config file):

| Key | Meaning |
|:---|:---|
| `spec` | Spec files (names or globs) |
| `implementation`, `tests` | Globs of product code and prompt files, and of test code |
| `exclude` | Globs left out of every glob |
| `limitationsHeading` | The regular expression of the heading text of the Limitations section (default `^1\.10\b`) |
| `levels` | The prefixes of each level of the chain: `top`, `above`, `requirement`, `otherParent`, `test` |
| `dataFiles` | A list of `{file, ids}`: a data file and the parent IDs which the file implements; the file must exist, and each ID must be an ID of the levels |

The fixture repository in `fixtures/repo/` plans each gap once or more; `expected.json` holds the counts.

## Rules

The tests of `test/trace-count.test.js` name these rules in `// Spec:` (R6: each test names its parent).

| Rule | The counter shall |
|:---|:---|
| TC-1 | match an ID as a whole: `FR-1` matches neither `NFR-1` nor `FR-12`, and a mark `UC-n.OK` or `UC-n.RJk` keeps its use case |
| TC-2 | read the parents of the spec places of "What the counter reads" (Parent ID column, `traces:`, the traces column, the tags of a scenario, the verification method table, the Limitations section, the rejection lines) |
| TC-3 | count the four gaps of the table "The four gaps" |
| TC-4 | read a code Spec unit over the comment lines without a kind, and `<!-- Spec: ... -->` in a Markdown file |
| TC-5 | read in an HTML file both `<!-- Spec: ... -->` and the comment lines of its style and its script |
| TC-6 | read `/* Spec: ... */` lines in a CSS file |
| TC-7 | count each entry of `dataFiles` as an implementation of its IDs, and end with exit 2 for a missing file or an ID that no level forms |
| TC-8 | print one count line per gap in ASCII, the IDs with `--list`, exit 1 on a gap with `--fail-on-gaps`, and exit 2 for a bad argument or config |
| TC-9 | count the spec of this repository with the config of this repository |

# comment-lint

A lint for the comments of JavaScript files (`.js`, `.cjs`, `.mjs`) and of Markdown prompt files
(`SKILL.md` and the other Markdown files that an AI reads at run time). It checks the comment items that
the review standard marks as checks a machine can make.

**Standard:** GoodRelax/gr-sw-maker, tag `v0.36` (merge commit `d4ae5fd`),
`process-rules/review-standards-en.md`, version `20261213T150146Z` (R3 "Comments"; R7 "`@purity` Tag";
Appendix A.3 "Handling and Writing Open Items"; checklist rows at lines 1165 to 1170 and 1197). The spec
template is ANMS v0.36. The same version is printed on the first line of every report.

Test code is under the R3 comment rules like product code: a test cites the ID it checks with
`// Spec: <ID>`. Only the `@purity` rule exempts test code (R7, "`@purity` Tag" exemptions).

## Usage

```bash
npm run lint:comments
```

```bash
node tools/comment-lint/cli.js [--json] [--config <file>] [--no-baseline] [--update-baseline] [file or folder ...]
```

- Without a file or folder, the `paths` of the config are checked (`skills`, `test`, `tools`).
- Folders are walked for `.js`, `.cjs` and `.mjs`, and for the `.md` files that match `promptFiles`; the
  `exclude` globs of the config skip files and folders found by the walk (a file named on the command line
  is always checked).
- `.mjs` is parsed as a module, `.cjs` as a script, and `.js` as a script, then as a module if that fails.
  A `.md` file is read for its HTML comments `<!-- ... -->` outside fenced code blocks and code spans.

Output, one line per violation, then one total line:

```text
comment-lint 2.0.0 standard GoodRelax/gr-sw-maker@v0.36 (d4ae5fd) process-rules/review-standards-en.md version 20261213T150146Z
skills/x/a.js:12:4: kind [R3 Comments (Kinds)] comment does not start with a kind (...)
1 violations in 1 of 3 files (kind 1, english 0, spec-id 0, temporary 0, open-item 0, closed-open-item 0, summary 0, purity 0)
```

`--json` prints the same content as one JSON document (`standard`, `violations` with `file`, `line`,
`column`, `item`, `rule`, `level`, `message`, then `totals`, `errors` and `baseline`). All output is ASCII.

| Exit code | Meaning |
|:---|:---|
| 0 | No violation (with a baseline: no file/item count above the baseline) |
| 1 | Violations (with a baseline: some file/item count rose above the baseline) |
| 2 | A tool error: bad option, unreadable path, bad config, missing spec file, a file that does not parse |

## Items and rules

Ruling R-259 names each rule as GRSMD does: an item key, and the English name of the checklist row of the
standard (the rule ID). Several items can share one row.

| Item | Rule (checklist row) | Level | Line | Checks |
|:---|:---|:---|:---|:---|
| `kind` | R3 Comments (Kinds) | MUST | 1165 | Every comment starts with a kind |
| `english` | R3 Comments (Kinds) | MUST | 1165 | Every comment is in English (ASCII) |
| `spec-id` | R3 Comments (Spec) | MUST | 1167 | Every `Spec` ID exists in the spec |
| `temporary` | R3 Comments (Temporary) | MUST | 1168 | Every `Temporary` has a reason and `Until:` |
| `open-item` | R3 Comments (Unimplemented and Provisional) | MUST | 1169 | Every open-item mark holds exactly one ID of the open item list, of the right kind |
| `closed-open-item` | R3 Comments (Unimplemented and Provisional) | MUST | 1169 | No open-item mark holds an ID gone from the open item list |
| `summary` | R3 Comments (Summary) | SHOULD | 1170 | A `Summary` has at most 3 sentences, and 2 or 3 need a `Temporary` |
| `purity` | R7 `@purity` Tag | MUST | 1197 | One `@purity` tag with one of 4 values on each function |

### What each item judges

1. **kind.** Kinds: `Why:`, `Spec:`, `Summary:`, `Temporary:`, `Unimplemented:`, `Provisional:`, and the R7
   comments `@purity`, `Section:`, `Consistency:`, plus the extra kinds of the config. A line with no kind
   continues the unit above it (decision a); a line with no kind and no unit to continue is a violation,
   reported once per block of adjacent such lines.
2. **english.** Approximated by ASCII: a comment line with a character other than tab and `0x20`-`0x7E` is
   a violation, reported once per comment at the first such character. String literals are not comments.
3. **spec-id.** Every ID in a `Spec:` unit (pattern from the config) must appear in one of the spec files;
   a `Spec:` unit with no ID of that pattern is also a violation. A use case heading `UC-n` in the spec gives
   the mark `UC-n.OK`, and each rejection line `- RJk` under the heading gives `UC-n.RJk`. An open item ID
   is no spec ID: on an answer, the standard rewrites `Unimplemented`/`Provisional` to `Spec` with an ID of
   the body of the spec.
4. **temporary.** A `Temporary:` unit has a reason, then `Until:`, then a condition.
5. **open-item** and **closed-open-item.** An `Unimplemented:` or `Provisional:` unit holds exactly one
   open item ID (`OPI-<n>`) and nothing else but a final period; the undecided point and the handling stay
   in the open item list. The open item list is each table of a spec file whose header starts with
   `| ID | Undecided point |` (ANMS Appendix A.3). A row whose sixth column "Tests to fix on reversal" is
   a dash is a stopped open item and takes `Unimplemented`; any other row takes `Provisional`. An ID that a
   spec file or an `openItemMentionFiles` file (the changelog) mentions, but the list no longer holds, is a
   `closed-open-item` violation; an ID that no file mentions is an `open-item` violation.
6. **summary** (SHOULD). 4 or more sentences is a violation; 2 or 3 sentences without a `Temporary:` unit
   on the line right after the Summary unit is a violation.
7. **purity.** Every function and method has exactly one tag, valued `pure`, `semi-pure-immutable`,
   `semi-pure-mutable` or `non-pure`. Violations: no tag, 2 or more tags, no value, an unknown value, a
   legacy value (`semi-pure`, `semi-pure-a`, `semi-pure-b`), and a tag attached to no function.

### Decisions

- **a) Kinds and units.** A run is a set of `//` comments on adjacent lines with no code before them on
  their lines; a block comment, a JSDoc comment, a trailing comment and an HTML comment are each a run of
  their own. In a run, a line that starts with a kind starts a unit; a line without a kind joins the unit
  above it. Units of `@purity`, `Section:` and the extra kinds are one line only. In a JSDoc comment, lines
  that start with a JSDoc tag (`@param`, `@returns`, ...) are allowed, while the description needs a kind.
  Sentences are counted in the whole Summary unit, at `.`, `!` or `?` followed by a space or the end, after
  dropping code spans, double-quoted strings and the abbreviations e.g., i.e., etc., vs., cf., approx.
- **b) Extra kinds** come from `extraKinds` in the config (regular expressions on the text after the
  comment opener). This repository allows eslint directives, `@ts-` directives and
  `SPDX-License-Identifier:`. A shebang is allowed with `allowShebang`, and the first run of a file is
  skipped as a license header when it matches `licenseHeaderPattern`.
- **c) Spec files and IDs** come from `spec.files` (file names or globs) and `spec.idPattern`. Here: the
  split spec `docs/spec-ch1-2.md`, `docs/spec-ch3.md`, `docs/spec-ch4-5.md`, `docs/spec-ch6.md` and
  `docs/spec-ch7.md`, and the IDs of the body of the spec in the prefixes of the ID registry (Appendix A.4):
  `BG`, `C`, `PUR`, `AN`, `ISS`, `CH`, `GL`, `G`, `APR`, `SCP`, `CST`, `B`, `LM`, `L`, `NTN`, `UC` (with the
  marks `UC-n.OK` and `UC-n.RJk`), `UCF`, `FR`, `NFR`, `ADR`, `IMPS`, `SCN`, `SC`, `UAT`. An ID is
  `PREFIX-number` with any number of digits (new IDs `FR-373`, earlier IDs `FR-001`, `FR-009a`); a match
  covers the whole ID only, so `FR-1` matches neither `NFR-1` nor `FR-12`. The records outside the
  repository (`R`, `NG`, `H`, `GW`, `IC`, `RVF`, `CR`) and `OPI` are no spec IDs. An ID "exists" when it
  appears anywhere in a spec file. `spec.openItemMentionFiles` names the changelog files that mention
  closed open items.
- **d) @purity.** A function is a function declaration, a function expression, an arrow function or a
  method (class, object, getter, setter, constructor). Its tags are the comments between the previous token
  and its statement, plus the comments before the first statement of its body. A tag is a comment line that
  starts with `@purity`. Exclusions: test code (`purity.exclude` globs), generated and vendored code
  (`exclude` globs, skipped by every rule), and single-expression lambdas
  (`purity.exemptSingleExpressionLambdas`). Legacy values are violations even in excluded test code.
- **e) Prompt files.** `promptFiles` globs name the Markdown files that are units of implementation
  (ANMS: "a prompt file in the product which an AI reads at run time"). Their HTML comments are judged by
  the same items as code comments: `<!-- Spec: FR-12 -->`, `<!-- Unimplemented: OPI-12 -->`,
  `<!-- Provisional: OPI-12 -->`, and any other HTML comment must start with a kind.

## Config

`tools/comment-lint/comment-lint.config.json` (paths are relative to `root`, which is relative to the
config file):

| Key | Meaning |
|:---|:---|
| `root` | Base folder of all other paths and of the file names in the baseline |
| `paths` | What to check when no file or folder is given |
| `exclude` | Globs skipped by the folder walk: dependencies, generated and vendored code, fixtures |
| `promptFiles` | Globs of the Markdown prompt files (decision e) |
| `extraKinds` | `[{ "name", "pattern", "continues"? }]` more kinds; `continues` lets the next lines join the unit |
| `allowShebang` | Allow `#!` on the first line (default true) |
| `licenseHeaderPattern` | Skip the first comment run of a file when it matches |
| `spec.files`, `spec.idPattern` | Specification files (names or globs) and the ID pattern (decision c) |
| `spec.openItemMentionFiles` | Files (names or globs) whose open item IDs count as closed when the list lacks them |
| `purity.exclude` | Globs of test code, where a missing tag is not a violation |
| `purity.exemptSingleExpressionLambdas` | Exempt single-expression lambdas (default true) |
| `baseline` | The baseline file of the ratchet |

## Baseline (ratchet)

`baseline.json` holds the count of violations per file and item. A run fails (exit 1) only when a count
rises above its baseline, and prints only the violations of those file/item pairs. When a count falls,
the total line says so; run `--update-baseline` to lower the baseline. `--no-baseline` prints every
violation.

The baseline was measured at `develop` 046a253 (53 files in `skills` and `test`, before the comment fix)
and moved to the item keys of comment-lint 2.0.0 with the same counts:

| Item | Product code | Test code | Total |
|:---|---:|---:|---:|
| `kind` | 426 | 93 | 519 |
| `english` | 0 | 0 | 0 |
| `spec-id` | 1 | 0 | 1 |
| `summary` | 0 | 0 | 0 |
| `temporary` | 0 | 0 | 0 |
| `open-item`, `closed-open-item` | 0 | 0 | 0 |
| `purity` | 220 | 0 | 220 |

`purity` 220 = 191 missing tags + 28 legacy values + 1 function with two tags.

## Design (for ports)

The judging core does not depend on a parser, so it can be copied to Python or TypeScript:

| File | Role | Parser |
|:---|:---|:---|
| `lib/units.js` | Groups comments into runs and kind units | no |
| `lib/rules/kind.js`, `english.js`, `spec.js`, `summary.js`, `temporary.js`, `open-item.js`, `purity.js` | One or two items each | no |
| `lib/judge.js` | Runs all rules on one file | no |
| `lib/spec-source.js` | Reads the spec IDs, the use case marks, the open item list and the open item mentions | no |
| `lib/markdown-adapter.js` | Reads the HTML comments of a prompt file | no |
| `lib/config.js`, `lib/glob.js`, `lib/baseline.js`, `lib/format.js`, `lib/standard.js` | Config, globs, ratchet, output, standard version | no |
| `lib/acorn-adapter.js` | Reads comments and function sites from source with acorn | **yes** |
| `cli.js` | Files, arguments, exit codes | no |

The core takes, per file:

- `comments`: `[{ line, column, endLine, style, text, isTrailing, openerLength? }]`, where `style` is
  `line`, `block`, `jsdoc` or `hashbang`, `text` is the comment without its opener and closer, `line` and
  `column` are 1-based positions of the opener, and `openerLength` is the length of the opener (default 2;
  4 for `<!--`).
- `functions`: `[{ line, column, name, isSingleExpression, commentIndexes }]`, where `commentIndexes`
  are the indexes in `comments` of the comments attached to the function (decision d).

and returns `[{ item, line, column, message }]`. Only the adapter reads a syntax tree; reading comments
(`readComments`) and reading function sites (`readFunctionSites`) are separate functions.

The fixtures in `fixtures/` are a self-contained set of passing and failing files with `expected.json`;
see `fixtures/README.md`. Tests: `node --test` (from the repository root) runs
`tools/comment-lint/test/*.test.js`.

acorn is a devDependency of the root `package.json` (exact version).

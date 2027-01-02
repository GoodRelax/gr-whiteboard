# Development rules

## NDD review standard

| File | Content |
|:---|:---|
| `review-standards-ja.md` | Japanese edition |
| `review-standards-en.md` | English edition |

Both files are byte-for-byte copies of the standard published on the `main` branch of
[GoodRelax/gr-sw-maker](https://github.com/GoodRelax/gr-sw-maker) (MIT License).

- Version: `20261213T150146Z`
- Source commit: `d4ae5fd08fbd6c96a1f4a14d6db06e8c1a7e2866` (tag `v0.36`)
- Source files: `process-rules/review-standards-ja.md` and `process-rules/review-standards-en.md`

### Rules for the copy

- Do not edit the two files here, and keep them out of any bulk rename. Changes belong in gr-sw-maker.
- When `main` of gr-sw-maker publishes a new version, replace both files and update the version and
  the source commit above. Take the files from the published `main`, not from a local working tree.

### When to read it

Read it before you act:

- before you propose, change, or judge a name (UI word, tool, argument, JSON key or value, file, function);
- before you write or review a requirement, a design, code, or a test;
- before you ask the owner for a ruling (check whether the standard already decides it).

### Read by parts

Do not load the whole file (about 64,000 tokens, estimated). Read the parts for your task.
Line numbers are the same in both editions and belong to the version above. For another version,
find the headings again (search for lines that start with `## `).

| Section | Lines | Tokens (about) |
|:---|:---|---:|
| How to Use and Structure | 22-48 | 1,000 |
| NDD | 95-248 | 6,000 |
| R1 Requirements | 249-406 | 7,500 |
| R2 Design principles (Naming only: 409-458) | 407-609 | 8,500 (2,700) |
| R3 Coding | 610-707 | 3,500 |
| R4 Concurrency and state | 708-870 | 6,500 |
| R5 Performance | 871-917 | 1,000 |
| R6 Test | 918-952 | 1,500 |
| R7 Purity and structure | 953-1041 | 3,000 |
| R8 Security | 1042-1069 | 1,000 |
| Severity | 1070-1088 | 1,000 |
| Comprehensive Review Checklist | 1089-1209 | 10,500 |
| Appendix A.1 Handling review findings | 1214-1247 | 1,000 |
| Appendix A.2 Naming and renaming procedures | 1248-1285 | 2,000 |
| Appendix A.3 Open items | 1286-1325 | 1,500 |
| Appendix A.6 How to run NDD (JSON keys) | 1353-1389 | 2,000 |

The standard applies the NDD section and the A.3 perspective on behavior that the spec leaves
undecided to every artifact. Add the sections for your artifact:

| Task | Read | Tokens (about) |
|:---|:---|---:|
| Propose or judge a name | How to Use, NDD, R2 Naming (add A.6 for a JSON key, A.2 when AI decides the name) | 10,000 |
| Write requirements | How to Use, NDD, R1, A.3 | 16,000 |
| Design | How to Use, NDD, R2, R7, A.3 (add R4 for states, R5, R8 as they apply) | 20,000 |
| Code | How to Use, NDD, R2, R3, R7, A.3 (add R4, R5, R8 as they apply) | 24,000 |
| Tests | How to Use, NDD, R6, A.3 | 10,000 |
| Formal review | The sections above, Severity, A.1, and the Checklist (a verdict on every row) | +13,000 |

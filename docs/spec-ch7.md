# gr-whiteboard - Specification (Chapter 7 and Appendix)

First file: [spec-ch1-2.md](spec-ch1-2.md)

## Chapter 7. Design Principles Compliance

| Area | Principle | Planned action | Status (measured 2026-12-24, 0.8.0 work tree) |
| ---- | --------- | -------------- | ------ |
| Names | Naming | Names follow the glossary (1.11). Event names are in past tense, and Boolean names have the form of a statement, with no exception (ADR-50, R-297, R-327). The name of a component or a module follows its layer: an Entity is a noun, a Use Case a verb phrase, an Adapter a role and a means, a Framework module a noun phrase (R2 Naming, R-325). Numbers with units have the unit in the name (`settleMs`, `answerGapPx`). Each glossary row has a wording ID `TRM-n`, and each row of the UI text a wording ID `TXT-n` (5.14). | The glossary holds 0 provisional marks (R-311, R-302, R-291). The names which the review of R-325 changed are internal names which an AI chose; the blind test of A.2 by another AI is still to run (2026-12-26). |
| Dependencies | Dependency direction | Each code file names its layer in its `Summary:` line (4.2). An Entity imports only Entities; a Use Case imports only Entities and gets the stores, the logs, and the file format as ports from `server.js` (`board-server-ports.js`); no Use Case and no Entity imports `fs`, `path`, `crypto`, `http`, or another I/O module of Node.js. | Measured 2026-12-26 on the work tree of R-325 by a static scan of every `require` and `import` of the 121 files under `skills/`: 0 imports from an inner layer to an outer layer, 0 files without a layer. |
| Simple | KISS / YAGNI | Many Boards in one process, synchronous file calls with the results as events (ADR-013), no accounts, no WebSocket library, no build (1.8). | Not measured in this version. |
| Simple | DRY | The merge rule is only in `board-store.js` (the Page uses the `reconcileElements` of Excalidraw, which has the same rule). The rule whether an Element is by Claude is in one Entity on each side: `board-store.js` on the Board Server and `element-author.mjs` in the Page; the Page loads no module of the Board Server (no build, 1.8), and a unit test checks that both give the same answer for each mark. | R-325 moved the copies of the rule into the two Entities; the test is `test/unit/element-author.test.js`. |
| Separate | SRP / SoC | Each component has one job (4.2), and each module one responsibility in one sentence (the module tables of 4.2). | R-325 split `app.js` (1479 to 545 lines: `scene-sync.mjs`, `view-scroller.mjs`, `paste-drop-intake.mjs`, `stream-connection.mjs`, `board-api-client.mjs`) and the former Job and Page module of the Board Server (`sync-pages.js`, `hand-out-jobs.js`), and moved the ServerStateMachine into `server-state-machine.js`. Open: `app.js` still holds the toasts, the theme, the Send, and the run of a Job besides the wiring. |
| Coupling | CQS | `toItems` and `editingIds` only read. `newerElements` returns the newer copies and changes nothing; `putElements` changes the Board and returns nothing. | Met for the merge: read in `board-store.js` on 2026-12-26 (the name `mergeElements` of the earlier row is gone). |
| Purity | Purity tags | Every function of the product code (the Board Server, the MCP Server, the Page with `app.js` and `page/lib`, and the scripts of the Skills) has a `@purity` tag (R7). Entity functions and config reading are `pure`. | `node tools/comment-lint/cli.js --no-baseline`: 0 purity findings, 7 comment kind findings, and 7 Spec IDs which name no item (all in test code). |
| States | State transitions | The JSON of 4.4 is the source of the thirteen machines; the code holds each table as data, and a test walks each cell. | Open: the code follows the new tables of R-302 (fix groups S, P, T) and of R-308 (4.4.10, 4.4.11, 4.4.13). |
| Concurrency | Safe concurrency | Node runs one thing at a time. Jobs run one at a time (FR-027). No `await` between reading and changing the Board. A lifecycle request waits in an in-between state of 4.4.5 for the result event. One machine owns the Signal (ADR-54). | Open: the code follows ADR-013 and ADR-54 (fix group S). |
| Errors | Error handling | See 5.7. A Job promise that nobody waits for any more cannot stop the Board Server. | Open: the code review of R-302 found errors turned into "nothing" (fix group S). |
| Resources | Open and close in pairs | Timers, streams, and both HTTP servers close on stop. | Not measured in this version. |
| Security | Secrets | The Board Server removes the Board Token from Events and error messages (NFR-005). The Control API is local only (B-2). The port of LAN mode opens only on request, beside the local address, and only for the user who asks (ADR-57, R-315). Every key of LAN mode ends at `caNotAfter` (2035-12-31), before NIST IR 8547 disallows RSA; the deprecated years 2031 to 2035 are told to the user at each start of LAN mode (ADR-55, R-314). | The owner accepts the deprecated years 2031 to 2035 as the owner of the data (R-314). |

Readings of the standard (v0.36) which decide rows of the spec:

| Question | Row of the standard | Level | Reading |
|:---|:---|:---|:---|
| Does each `definition` and each `renames[].reason` of the glossary need `ja`? (review No 52) | A.6 JSON keys ("Text per language"), through NDD Machine-readable sources | MUST | No. A.6 asks every text of the glossary to carry `en`, the master, and excludes the text of the glossary only from the rule that a text shown in one language may carry only the key of the shown language. The spec shows the definitions and the reasons only in English, so `en` meets the row; a `label` shows on Japanese screens and carries `ja`. |
| Which glossary rows need a wording ID? (review No 12) | NDD IDs for names which change often | MUST | Every row: the row names "a glossary term" as an example of a name which changes often, so each row of `glossary.json` carries `id` (`TRM-n`, A.4). A place which writes a name directly (a code identifier, a data key) follows NDD Renaming. |
| Is a former name reused when a rename split one name of two things? (review No 16) | NDD Renaming ("Is the former name kept without being reused for another term?") | MUST | A rename which gives one of two meanings of a name a new name leaves the name with the other meaning, which the name held before the rename; the row forbids giving a retired name to a new term. The check found one reuse of this kind: `name` (the former name of `interfaceName`) as the name of a framework, now `displayName`; `colWidths` is gone. |

## Appendix

### A.1 References

1. gr-sw-maker, `process-rules/spec-template-en.md` and `process-rules/review-standards-en.md`.
2. Excalidraw: https://github.com/excalidraw/excalidraw, package `@excalidraw/excalidraw`.
3. esm.sh: https://esm.sh/ (a source of the libraries of the Page, APR-8)
4. node-forge: https://github.com/digitalbazaar/forge
5. Mavin, A., et al. "EARS: Easy Approach to Requirements Syntax", IEEE, 2009.
6. Cucumber, "Gherkin Reference": https://cucumber.io/docs/gherkin/reference/
7. RFC 2119, RFC 8174. HTML Living Standard, "Server-sent events".

### A.2 Licenses

| Part | License | In the repository | Notice needed |
| ---- | ------- | ------------------ | ------------- |
| gr-whiteboard | Apache-2.0 | yes | LICENSE, NOTICE |
| `@excalidraw/excalidraw` | MIT | no (fetched as in APR-8) | Credit in README ("Powered by Excalidraw (MIT)") |
| React | MIT | no (fetched as in APR-8) | the license file in `skills/debug-board-server/vendor-licenses/` |
| `@excalidraw/mermaid-to-excalidraw` with `pele` for `draw_mermaid`, and `mermaid` for Excalidraw's paste and Mermaid dialog | MIT | no (fetched as in APR-8) | Credit in README and NOTICE, with the package license files listed in the manifest |
| `qrcode-generator` | MIT | no (fetched as in APR-8) | Credit in README and NOTICE |
| The other packages of `skills/debug-board-server/vendor-manifest.json` (151 page packages with the above, among them D3, KaTeX, Cytoscape, DOMPurify, and the Node.js shims of esm.sh) | MIT, ISC, BSD-3-Clause, Apache-2.0, 0BSD, CC0-1.0, MIT AND Zlib, MPL-2.0 OR Apache-2.0. The manifest leaves the license field empty for `fuzzy` and `khroma`, whose files contain MIT terms. | no (fetched as in APR-8) | license texts or replacement notices in `skills/debug-board-server/vendor-licenses/`, with their paths in the manifest |
| node-forge | BSD-3-Clause or GPL-2.0; we use BSD-3-Clause | no (npm installs node-forge in LAN mode) | no (not shipped) |

"Excalidraw" is a registered trademark of Excalidraw s.r.o. in the US (Reg. No. 6863755). Excalidraw s.r.o. did not make or endorse gr-whiteboard, and gr-whiteboard has no connection with Excalidraw s.r.o.

### A.3 Open Items

| ID | Undecided point | Places searched | Decider | Provisional handling (first candidate and reasons) | Tests to fix on reversal |
| -- | --------------- | --------------- | ------- | ------------------------------------------------- | ------------------------ |
| OPI-6 | Whether the PostToolUse hook of IMPS-311 reaches the Agent in the CLI and in the desktop app. | The documents of Claude Code on hooks, the spikes of 0.8.0, rulings R-217 and R-244 | Owner (the test needs the plugin on the computer of the owner). Date: at the Hyper-V install test before the next release (R-328) | Version 0.8.0 ships no hook until the test: the `watch:` line with the `next:` line (IMPS-551) and `unread=N` (FR-221) stay as the 2 layers. Reason: ruling R-244 ships the hook only where the hook works. | The test of IMPS-311 and IMPS-312. |
| OPI-10 | The look of the marks of the palette, of the "new answer" button, and of the error mark `unresponsive`: marks without the look of a button, the press of the stopped mark, the place of the button (FR-1147, FR-1148, FR-1151, FR-1170, FR-1212), and the screen words `TXT-106`, `TXT-108`, `TXT-109`, and the text of `TXT-56` (5.14). | the 0.8.0 UAT, rulings R-302, R-304, R-308, FR-1147, FR-1148, FR-1151, FR-1170, FR-1212 | Owner (UI): at the second UAT, the owner chooses the final look from samples (R-304) | Built until the answer: the rows as written (R-304: build the shapes provisionally, and show samples for the final choice). First candidate: the rows as written. Reasons: a mark which looks like a button and does nothing misleads; a Page cannot start the Board Server, so the press tells the way through the chat; the error mark keeps the shape of the spinner, so the Person sees which work stopped. R-315 fixed the content of the press of the stopped mark (`TXT-109`) and of the connection (`TXT-56`); the look and the final words still wait for the samples. R-330 fixed an arrowhead at the end of the arc of `working`, one shape while the arc turns and while it stands still, so that the still arc of `working` differs from `unresponsive` (FR-173, FR-1212). The owner settled the four network labels `TXT-102` to `TXT-105` (5.14). | SCN-601, SCN-603, SCN-626, SCN-630. |
| OPI-18 | The times and the margins of the Page which no ruling set: `helpBubbleMs`, `drawingScrollMarginPx`, and `minScrollZoomPercent` (5.1; FR-317, FR-810). | 5.1, FR-317, FR-810 | Owner (UI), at the second UAT (R-312) | R-312: the owner decides the value at the second UAT, after the owner sees the value; until then the value stays as built. First candidate: the values of 5.1. Reasons: the values come from the build of 0.8.0 and no Person reported a problem in the 0.8.0 UAT. | The unit tests of `view-guard.mjs` and of the palette. |
| OPI-19 | The time of an `import` or `export` Job (5.10.3, FR-1001). | 5.10.3, FR-1001, FR-033 | Owner (schedule and use), at the second UAT (R-312) | R-312: the owner decides the value at the second UAT, after the owner sees the value; until then the value stays as built. First candidate: 2 x `jobTimeoutMs`. Reasons: the Page draws the picture at full size, and a picture of 64 MB takes longer than one Job of drawing. | The tests of FR-1001. |
| OPI-20 | The time within which a change of a Person shows on the other Pages (NFR-38). | NFR-38, NFR-013 | Owner (use of the Board), at the second UAT (R-312) | R-312: the owner decides the value at the second UAT, after the owner sees the value; until then the value stays as built. First candidate: 1000 ms on the reference computer. Reasons: the stream sends a change at once, and a Person who talks with another Person notices a delay above 1 s. | The test of NFR-38. |
| OPI-27 | Whether a release script writes the version of the plugin in each place and puts the tag (5.11.6). | 5.11.6, ADR-59, NDD "Build Versions" | Owner (the release work) | First candidate: build the script, because NDD "Build Versions" is a MUST and six places by hand can differ. Until the answer, the Agent writes the number by hand and the owner puts the tag. | None: no test reads the script |

#### Decisions on the Signal and the alive check

| ID | Point | Places searched | Decider | Decision | Tests |
| -- | ----- | --------------- | ------- | -------- | ----- |
| OPI-24 | Promotion after the reply of a read tool | R-302, FR-1113, ADR-53, 4.4.10, 4.4.12 | Owner, G-1 decision 2 | Decided. The MCP ReadHoldTimer measures 3000 ms from the reply belonging to the current post. A new read cancels the previous start. Only expiry of the current start promotes `reading` to `working`. | SCN-570, SCN-571, SCN-672 |
| OPI-25 | Classification of Board tool calls | FR-180, FR-1114, FR-1269 to FR-1271, 4.4.10 | Owner, G-1 decisions 1 and 4 | Decided. `find_cell_at` is a read. Item changes, exports, Board management and `scroll_view` show `working`, including requests from chat. `open_board` and `create_board` post on the resolved Board. `read_status` leaves the activity and its timers alone. | SCN-572, SCN-669, SCN-670, SCN-675 |
| OPI-26 | A missed reply from a session with zero open watch streams | R-308, FR-1210, FR-1277, ADR-56, 4.4.11, 4.4.13 | Owner, G-1 decision 3 | Decided. At the reply deadline use the open streams with session keys. When open streams belong to other sessions only, remove the checked session. When open streams include the checked session or are empty, retain the missed reply as `unresponsive`. A later stream of another session removes an unresponsive session that lacks an open stream. | SCN-626, SCN-629, SCN-630, SCN-676, SCN-677, SCN-685, SCN-686 |

### A.4 ID Registry

The source of the ID registry is `docs/data/id-registry.json`. A script generates the table below from the JSON.

<!-- generated:id-registry:begin -->
| prefix | standsFor | meaning | section |
| ------ | --------- | ------- | ------- |
| BG | Background | A fact of the background | 1.1 |
| C | Challenge (ANMS v0.34) | A fact of the background from the earlier template (section 1.2 Problems of the earlier spec); kept in the earlier form | 1.1 |
| PUR | Purpose | A reason for the project | 1.2 |
| AN | Analysis | An observation which derives the Issues | 1.3 |
| ISS | Issue | An essential question worth answering to achieve a Purpose | 1.4 |
| CH | Challenge | What the project takes on to solve an Issue | 1.5 |
| GL | Goal | The state after a Challenge | 1.6 |
| G | Goal (earlier template) | A Goal from the earlier template; kept in the earlier form | 1.6 |
| APR | Approach | A technology choice which affects the whole project | 1.7 |
| SCP | Scope | An item in scope or out of scope | 1.8 |
| CST | Constraint | A constraint which the project keeps | 1.9 |
| B | Boundary (earlier template) | A constraint from the earlier template (section 1.6 Rules that must not be broken of the earlier spec); kept in the earlier form | 1.9 |
| LM | Limitation | A known compromise, or a deferred MAY or SHOULD requirement | 1.10 |
| L | Limit (earlier template) | A limitation from the earlier template; kept in the earlier form | 1.10 |
| NTN | Notation | A rule of notation | 1.12 |
| UC | Use Case | A use case; marks UC-n.OK and UC-n.RJn | 2.1 |
| UCF | Use Case Flow | A series of connected use cases | 2.2 |
| FR | Functional Requirement | A functional requirement; earlier IDs keep the form FR-001 | 3.1 |
| NFR | Non-Functional Requirement | A non-functional requirement; earlier IDs keep the form NFR-001 | 3.2 |
| ADR | Architecture Decision Record | A design decision; ADR-000 is the comparison with the minimum configuration | 4.6 |
| IMPS | Implementation Specification | An implementation specification in natural language | Chapter 5 |
| SCN | Scenario | A Gherkin scenario | 6.2 |
| SC | Scenario (earlier template) | A scenario from the earlier template; kept in the earlier form | 6.2 |
| UAT | User Acceptance Test | A step of the user acceptance test of 0.4.1 and 0.5.0 | 6.3 |
| OPI | Open Item | An undecided point | A.3 |
| R | Ruling | A ruling of the owner | The design Q&A of the whiteboard team, kept by the owner outside the repository |
| NG | No Good | A failed check of the user acceptance test of 0.7.0 | The test record of the user acceptance test of 0.7.0, kept outside the repository |
| H | High | A finding of severity High of the design review of 0.8.0 | The design review record of 0.8.0, kept outside the repository |
| GW | GRSMD and Whiteboard link | A decision of the requirements of the link between GRSMD and the whiteboard | The link requirements record, kept outside the repository |
| IC | Icon (gr-scheduler) | An icon ID of the gr-scheduler project, quoted as the source of a design of the palette | The specification of gr-scheduler (another project) |
| RVF | Review Finding | A finding of a review of the spec or the code | Records of the project outside the repository, beside the rulings |
| CR | Change Request | A request to change the spec | Records of the project outside the repository, beside the rulings |
| TRM | Term | The wording ID of one row of the glossary (docs/data/glossary.json) | 1.11 |
| TXT | Text | The wording ID of one row of the UI text (page/ui-text.json) | 5.14 |
<!-- generated:id-registry:end -->

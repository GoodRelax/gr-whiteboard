# gr-whiteboard - Specification (Chapter 7 and Appendix)

First file: [spec-ch1-2.md](spec-ch1-2.md)

## Chapter 7. Design Principles Compliance

| Area | Principle | Planned action | Status |
| ---- | --------- | -------------- | ------ |
| Names | Naming | Names follow the word list (1.11). Event names are in past tense. Numbers with units have the unit in the name (`settleMs`, `answerGapPx`). | - |
| Dependencies | Dependency direction | Entity files import only Entity files. BoardHub gets the event sink and the clock from outside. | - |
| Simple | KISS / YAGNI | Many Boards in one process, one lifecycle that is synchronous (ADR-013), no accounts, no WebSocket library, no build (1.8). | - |
| Simple | DRY | The merge rule is only in `board-store.js` (the Page uses Excalidraw's own `reconcileElements`, which has the same rule). | - |
| Separate | SRP / SoC | Each component has one job (4.2). | - |
| Coupling | CQS | `toItems` and `editingIds` only read. `mergeElements` changes the Board and returns what changed. | - |
| Purity | Purity tags | Every server function has a `@purity` tag. Entity functions and config reading are `pure`. | - |
| States | State transitions | `trackMessages` decides; `emit` acts. Job states are in one place (BoardHub). | - |
| Concurrency | Safe concurrency | Node runs one thing at a time. Jobs run one at a time (FR-027). No `await` between reading and changing the Board. A Board lifecycle step runs with no `await` (ADR-013). | - |
| Errors | Error handling | See 5.7. A Job promise that nobody waits for any more cannot stop the Server. | - |
| Resources | Open and close in pairs | Timers, streams, and both HTTP servers close on stop. | - |
| Security | Secrets | The Token is removed from Events and error messages (NFR-005). The Control API is local only (B-2). | - |

## Appendix

### A.1 References

1. gr-sw-maker, `process-rules/spec-template-en.md` and `process-rules/review-standards-en.md`.
2. Excalidraw: https://github.com/excalidraw/excalidraw, package `@excalidraw/excalidraw`.
3. esm.sh: https://esm.sh/
4. node-forge: https://github.com/digitalbazaar/forge
5. Mavin, A., et al. "EARS: Easy Approach to Requirements Syntax", IEEE, 2009.
6. Cucumber, "Gherkin Reference": https://cucumber.io/docs/gherkin/reference/
7. RFC 2119, RFC 8174. HTML Living Standard, "Server-sent events".

### A.2 Licenses

| Part | License | In this repository | Notice needed |
| ---- | ------- | ------------------ | ------------- |
| This project | Apache-2.0 | yes | LICENSE, NOTICE |
| `@excalidraw/excalidraw` | MIT | no (the browser loads it from esm.sh) | Credit in README ("Powered by Excalidraw (MIT)") |
| React | MIT | no (from esm.sh) | no |
| `@excalidraw/mermaid-to-excalidraw`, `mermaid` | MIT | no (the browser loads them from esm.sh at the first Mermaid Job) | Credit in README ("Mermaid diagrams with mermaid-to-excalidraw and Mermaid (MIT)") |
| node-forge | BSD-3-Clause or GPL-2.0; we use BSD-3-Clause | no (npm installs it in LAN mode) | no (not shipped) |

"Excalidraw" is a registered trademark of Excalidraw s.r.o. in the US (Reg. No. 6863755). This project is not made by, endorsed by, or connected with Excalidraw.

### A.3 Open Items

| ID | Undecided point | Places searched | Decider | Provisional handling (first candidate and reasons) | Tests to fix on reversal |
| -- | --------------- | --------------- | ------- | ------------------------------------------------- | ------------------------ |
| OPI-1 | The wording of the facts BG-1 to BG-8, the Purposes, the Issues, the Challenges, and the Goals GL-1 to GL-7 of Chapter 1. Ruling R-274 gives the owner the AI draft to read once, to fix the words, and to add facts. | Chapter 1 of the spec of 0.7.16, the earlier draft of Chapter 1, the change set of 0.8.0, the four thinking skills, ruling R-274 | Owner | First candidate: the AI draft in Chapter 1 (two Purposes, two Issues, twelve Challenges, eleven Goals, and the facts BG-1 to BG-8). Reasons: the draft rests on the earlier background, the rulings of the owner, the change set of 0.8.0, and the thinking skills, and every Challenge has a Goal. Second candidate: one Purpose (PUR-1), with the thinking skills as a Challenge under ISS-1. | None: Chapter 1 holds no tested behavior. |
| OPI-2 | The names of the glossary (1.11): the Japanese labels and the definitions of the 39 terms, the three Event names which are not in the past tense, the 25 Boolean names, and the external identifiers. Ruling R-275 puts every name through the name gate of the owner. | 1.11, 5.1 to 5.7, 5.11, ruling R-275, ruling R-276 | Owner | First candidate: keep every current English name, and use the Japanese labels of the AI draft. Reasons: the names ship in 0.7.16, and the rename candidates of the Event names and the Boolean names need the choice of the owner. | The tests which use a renamed identifier; the search of the Renaming Steps of ANMS lists the tests. |
| OPI-3 | The estimated line count, the window size of the AI in use, and the decision on whether to keep the glossary, the ID registry, and the state transition tables in JSON or a DB (1.7). | 1.7, the product code of 0.7.16, the change set of 0.8.0, ANMS v0.36 | Owner | First candidate: JSON files under `docs/data/` (APR-7). Reasons: the product code of 0.8.0 (about 13,000 lines) and the spec (about 80,000 tokens) exceed one tenth of a window of 1,000,000 tokens; JSON keeps the product free of a build step and of new dependencies, and git shows each change as text. | — |
| OPI-4 | The place of the review findings (RVF) and of the change requests (CR) of the project (A.4). | A.4, the records of the project | Owner | First candidate: records outside the repository, beside the rulings of the owner. Reasons: the project keeps the rulings (R) outside the repository today. | None: the place of a record holds no tested behavior. |

### A.4 ID Registry

The table below is the ID registry. The project keeps the ID registry as a table until the decision of 1.7, and then moves the ID registry to `docs/data/id-registry.json` (unimplemented: OPI-3).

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
| RVF | Review Finding | A finding of a review of the spec or the code | Records of the project outside the repository (provisional: OPI-4) |
| CR | Change Request | A request to change the spec | Records of the project outside the repository (provisional: OPI-4) |


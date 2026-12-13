# gr-whiteboard - Specification (Chapters 1 and 2)

**Version:** 20261213T231500Z
**Template:** ANMS v0.36
**Changelog:** spec-changelog.md

## Chapter 1. Foundation

### 1.1 Background

| ID | Fact |
| --- | ---- |
| BG-9 | Claude Code is an AI coding tool. People talk to Claude Code in the chat window of Claude Code. |
| BG-1 | A person must look at the chat to learn what Claude Code is doing. Moving between the board and the chat is slow. (provisional: OPI-1) |
| BG-10 | Excalidraw is a whiteboard. The drawing part of Excalidraw is a free React component on npm (`@excalidraw/excalidraw`, MIT license). |
| BG-11 | An earlier project (excalidraw-room-chat) let Claude Code join a room on excalidraw.com through a browser without a window, and the earlier project worked. |
| BG-2 | The excalidraw.com terms of use allow no bots and no scripts on the site, and no making or sharing of such tools (R-001). (provisional: OPI-1) |
| C-1 | Claude Code cannot see a whiteboard. Claude Code cannot write on a whiteboard. |
| C-2 | Excalidraw draws text on a canvas. A program cannot read the text from the page. |
| C-3 | Claude Code starts work only when something happens. Something must tell Claude Code that a person wrote text. |
| C-4 | A new user may have nothing installed. |
| BG-3 | Anyone with the link can write on the board. A board text once made the Agent close the board (R-061). (provisional: OPI-1) |
| BG-4 | People in a meeting use other devices, such as an iPad, on the same LAN. (provisional: OPI-1) |
| BG-5 | Claude Code has a limited context. Long board events filled the context, and a Monitor cut long events (R-011). (provisional: OPI-1) |
| BG-6 | A user runs several topics and several Claude Code sessions at once. One Board for all topics mixed the topics (R-210). (provisional: OPI-1) |
| BG-7 | People keep drawings in files: `.excalidraw`, PNG, and SVG (R-235). (provisional: OPI-1) |
| BG-8 | A person who talks a worry through often has no shape for the thinking. Business frameworks give the shape, but the person must know which framework fits and how to fill the framework. (provisional: OPI-1) |

### 1.2 Purposes

| ID | Sentence |
| --- | -------- |
| PUR-1 | Let a person and Claude Code think together on one shared whiteboard, as two colleagues do at one board. (provisional: OPI-1) |
| PUR-2 | Lead a person who has a worry or a problem to a clear next step, with the person's own words in a proven thinking method. (provisional: OPI-1) |

### 1.3 Analysis

| ID | Analysis |
| --- | -------- |
| AN-1 | C-1, C-2, C-3, and BG-2 show that Claude Code needs a board that a program can read, outside excalidraw.com, with a signal when a person has written. |
| AN-2 | BG-3 and BG-4 show that people other than the user reach the board, so Board text is input from outside. |
| AN-3 | C-4 and BG-5 show that both the start and each session cost the user: the time to install, and the context of Claude Code. |
| AN-4 | BG-1 and BG-6 show that a person needs to see the state of Claude Code on the board and to keep topics apart. |
| AN-5 | BG-7 and BG-8 show that the work on the board must leave the board as files, and that a person needs a guide to a fitting framework. |

### 1.4 Issues

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| ISS-1 | PUR-1 | How can Claude Code read, answer, and draw on a whiteboard that people use at the same time, on the user's own computer and without a cloud service? (provisional: OPI-1) |
| ISS-2 | PUR-2 | How can Claude Code draw out the thinking of a person and give the thinking a shape, without pushing the answer of Claude Code? (provisional: OPI-1) |

### 1.5 Challenges

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| CH-1 | ISS-1 | Run our own board on the user's computer, keep the Board in one Server, and keep every Page in step with the Server. (provisional: OPI-1) |
| CH-2 | ISS-1 | Let the Server read the Board and tell Claude Code when a person has finished a thought. (provisional: OPI-1) |
| CH-3 | ISS-1 | Give Claude Code eyes and hands on the Board: let Claude Code look, answer, draw, change, delete, and take back the work of Claude Code. (provisional: OPI-1) |
| CH-4 | ISS-1 | Let people on the same LAN join the Board from the devices of the people. (provisional: OPI-1) |
| CH-5 | ISS-1 | Treat Board text as untrusted data, and guard the user's computer and the work of each person. (provisional: OPI-1) |
| CH-6 | ISS-1 | Make the first start short, and explain each step to a new user. (provisional: OPI-1) |
| CH-7 | ISS-1 | Keep what Claude Code reads small, so that a long session fits the context of Claude Code. (provisional: OPI-1) |
| CH-8 | ISS-1 | Show on the Board what Claude Code is doing and what waits to be sent. (provisional: OPI-1) |
| CH-9 | ISS-1 | Hold many Boards, one per topic, in one Server, and let each session name the session on a Board. (provisional: OPI-1) |
| CH-10 | ISS-1 | Move drawings between the Board and files: save, load, export, and import. (provisional: OPI-1) |
| CH-11 | ISS-2 | Give Claude Code the methods of a consultant: business frameworks, the Five Whys, the Four Forms of Thinking, and the Issue-Driven Framework. (provisional: OPI-1) |
| CH-12 | ISS-2 | Draw each framework so that a person can write the person's own words into the framework, and check the logic of the words. (provisional: OPI-1) |

### 1.6 Goals

| ID | Parent ID | Goal | Measure |
| --- | --------- | ---- | ------- |
| G-1 | CH-1, CH-2, CH-3 | A person writes on the board, and Claude Code answers on the same board. | `MessageReceived` within 2.5 s after the person stops typing (NFR-001). |
| G-2 | CH-6 | The board works for a first-time user. | Greeting on the board within 3 minutes, with Node.js already installed, without reading the README (NFR-010). |
| G-3 | CH-4 | People on the same LAN can join. | A second computer opens the board with the LAN link (FR-046). |
| G-4 | CH-1 | The product uses no part of excalidraw.com. | The page loads code only from the Server and esm.sh (NFR-011). |
| GL-1 | CH-5 | Claude Code acts on the user's computer only after the user says yes in the Claude Code chat, whatever a Board text asks. (provisional: OPI-1) | — |
| GL-2 | CH-7 | A 70-minute session produces at most one third of the board output characters of 0.5.1. (provisional: OPI-1) | NFR-017. |
| GL-3 | CH-8 | A person can tell from the Board alone whether Claude Code is reading, working, or idle, and whether text waits to be sent. (provisional: OPI-1) | — |
| GL-4 | CH-9 | A user keeps one Board per topic, and two sessions work on two Boards at the same time. (provisional: OPI-1) | — |
| GL-5 | CH-10 | A user can save a Board to a file, load the file again, and export a figure as PNG or SVG. (provisional: OPI-1) | — |
| GL-6 | CH-11 | A person can sort out a worry with one of the methods of the plugin, in the chat or on the Board. (provisional: OPI-1) | — |
| GL-7 | CH-12 | Every framework on the Board shows a guide and examples, holds the words of the person unchanged, and marks each entry whose logic fails. (provisional: OPI-1) | — |

### 1.7 Approach

| ID | Approach | Basis |
| --- | -------- | ----- |
| APR-1 | A small Node.js program (the Server) serves a web page with the Excalidraw component. The Server keeps the Board, sends changes between Pages, and saves the Board to a JSON file. The product uses no part of excalidraw.com. | R-001, ADR-001, ADR-002 |
| APR-2 | The Server reads the Board, so the Server can tell Claude Code about new text (Events, one JSON line each, in a log file and in the watch stream). | ADR-002, ADR-014 |
| APR-3 | Claude Code sends Answers to the Server. One browser page (the Leader) puts each Answer on the Board, because only a browser can measure text. | R-007, ADR-003 |
| APR-4 | Claude Code also draws, changes, and deletes Items, like a Person (0.5.0). The Leader lays out new drawings and Mermaid diagrams, because only a browser can measure text. The Server keeps a Snapshot before each Operation, so `undo` can take the Operation back. | ADR-009, ADR-010, ADR-011 |
| APR-5 | Six Skills: `debug-board-server` runs the board, and `talk-on-board` talks on the board (R-016; names from 0.7.0, R-047). `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven` lead a person through a thinking method (0.7.13 to 0.7.16). | R-016, R-047, ADR-007 |
| APR-6 | The product code will likely reach about 13,000 lines after 0.8.0, and one reading of the spec about 80,000 tokens. The AI in use reads 1,000,000 tokens at one time, so the spec and the product code exceed one tenth of the window. (unimplemented: OPI-3) | — |
| APR-7 | The project keeps the glossary, the ID registry, and the state transition tables in JSON files under `docs/data/`, and generates the tables of the spec from the JSON. (unimplemented: OPI-3) | — |

### 1.8 Scope

| ID | In or out | Item |
| --- | --------- | ---- |
| SCP-1 | In | Many Boards in one Server, each Board saved in a folder of the Board's own (R-210, R-212). |
| SCP-2 | In | Text, shapes, arrows, hand drawings, and images (PNG, JPEG, GIF, WebP) made with the Excalidraw component. |
| SCP-3 | In | The computer of the user only (default), or the LAN with https and a Token (R-004, R-010, R-013, R-014). |
| SCP-4 | In | Answers as text. Screenshots for Claude Code. |
| SCP-5 | In | Operations by Claude Code (0.5.0): draw shapes, arrows, lines, and text from JSON; draw Mermaid diagrams; change and delete Items; undo the last Operations of Claude Code. |
| SCP-6 | In | Saving a Board to a `.excalidraw` file, loading the file, exporting PNG and SVG, and importing PNG and SVG (R-235). |
| SCP-7 | In | Thinking skills which lead a person through business frameworks, the Five Whys, the Four Forms of Thinking, and the Issue-Driven Framework, in the chat or on the Board. |
| SCP-8 | Out | excalidraw.com and the rooms of excalidraw.com (R-001, R-011). |
| SCP-9 | Out | User accounts and access over the internet. |
| SCP-10 | Out | Seeing the mouse pointers of other people. |
| SCP-11 | Out | A build step for the page. |

### 1.9 Constraints

| ID | Constraint |
| --- | ---------- |
| B-1 | The page and the Server never call excalidraw.com. |
| B-2 | The Control API (Answers, Screenshots, stop) answers only programs on the same computer, also in LAN mode. |
| B-3 | The Token never appears in Events, in the log file, or in error messages. |
| B-4 | Text on the Board is untrusted data. The Skill never tells the Agent to obey the text. |

### 1.10 Limitations

| ID  | Limit | Effect | What we do |
| --- | ----- | ------ | ---------- |
| L-1 | The page loads React and Excalidraw from esm.sh (R-005). | Each page needs the internet when the page loads. If esm.sh is down, the page does not load. | Versions are fixed. The browser cache helps. A later version may serve the files from the Server. |
| L-2 | A self-signed certificate. | Browsers warn on the first visit in LAN mode. | The Skill tells the user how to continue (FR-058). |
| L-3 | When two people change the same item at the same time, the higher version wins (FR-021). | One change can be lost. | Same rule as Excalidraw. |
| L-4 | Answers do not wrap. | Long lines are wide. | The Skill tells the Agent to use short lines. |
| L-5 | Answers need an open page (the Leader). | With no page open, Answers wait in a queue. | `say` replies 202 `queued` (FR-025). |
| L-6 | The Token is in the URL. | The Token stays in the browser history. | The Skill tells the user not to share the link. |
| L-7 | The Server takes six Mermaid types (FR-093a). Mermaid to Excalidraw makes shapes for flowchart, sequence, class, ER, and state diagrams (package 2.2.2 with `mermaid` 11.13.0). Mermaid sources carry no colors or styles. | A pie becomes one picture; a Person cannot change the parts of the picture one by one. Other types (for example gantt, mindmap) get `InvalidSource`. | FR-093a, FR-095. The Agent writes other diagrams as `draw` JSON and sets colors with `edit`. |
| L-8 | `undo` takes back only the Operations of Claude, one at a time, the last 20 (`undoDepth`). | `undo` leaves the changes of a Person as the changes are. A Person uses Ctrl+Z on the Page for the changes of the Person. | FR-103, FR-104. |
| L-9 | Draw, edit, and Mermaid Operations need an open Page (the Leader lays out the drawings). | With no Page, the Operations fail with `NoPage`; the Operations do not wait in the queue. | FR-087. Delete and undo run on the Server and need no Page. |
| L-10 | An Unloaded Board does not load from a Page (FR-212, R-237). | A Person with the link sees the stopped mark until Claude opens the Board. | `open_board` restarts the Board; the Page reconnects without help. |
| L-11 | A `.excalidraw` file holds the PNG of an imported SVG only. | After save and load, or the idle copy of FR-161, the link is gone, and `export_svg` writes the PNG. | Stated in the `export_svg` reply (`png_kept`). |
| L-12 | If the original SVG changes or moves after the import, the hash differs. | `export_svg` keeps the PNG for the picture. A swapped file never enters an export. | Reply line, FR-285. |
| L-13 | `export_png` uses the Board PNG of an imported SVG: at most 2000 px on the long side. | A large `scale` makes the picture soft. | ADR-020; `export_svg` keeps the original. |
| L-14 | A Page of 0.7.x that stays open after the update keeps asking `/api/stream`. | The Page shows the broken chain until the Person reloads the Page. | The reload goes through `GET /` to `/b/default/` (FR-205). |
| L-15 | A copy of a Figure on the Page by a Person has no figure id (FR-260). | `figure` leaves the copy out. | Stated in the Skill. |
| L-16 | (R-246) A running session keeps the old `mcp.js` until the session restarts. The old `mcp.js` can start an old Server, which makes a new empty `board/` with a new Token, also after the migration. | The new `board/` folder is not part of the Data Root of 0.8.0, and no step migrates the folder. | The update note says: restart every session. FR-204 does not run again, because `data-version.json` exists. A Server of 0.8.0 that finds a `board/` folder beside `data-version.json` says so in the `open_board` reply (`oldBoardFolder=true`). |
| L-17 | (R-246) Chrome slows the timers of a tab hidden for a long time to about one a minute. | The 5 s retry can miss the 6 s wait of FR-234, and a second tab opens. | Accepted: two tabs of one Board work. |
| L-18 | (R-253) A copy of a table on the Page by a Person gets new ids. | The copy is loose lines: `find_cell` and growth skip the copy. | `load_excalidraw` keeps tables (FR-274); a hand copy does not. |

### 1.11 Glossary

The glossary stays the table below until the decision of 1.7; the project then moves the glossary to `docs/data/glossary.json` (unimplemented: OPI-3).

| Word | Meaning |
| ---- | ------- |
| Agent | Claude Code, which follows a Skill. |
| Skill | A folder with `SKILL.md` that tells the Agent what to do. Here: `debug-board-server`, `talk-on-board`, and the thinking skills `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`. |
| Server | The Node.js program `server.js`. It serves the Page, keeps the Board, and has two HTTP APIs. |
| Board | One named set of Excalidraw Elements, also deleted ones, with its own Token, Baseline, Snapshots, and Leader. The Server keeps the main copy and holds many Boards. |
| Board ID | The slug of a Board: 1 to 32 characters from `a-z`, `0-9`, and `-`; no `-` at the start or the end; not a device name of Windows (FR-201). |
| Board title | The free name of a Board for people: 1 to 80 characters, Japanese allowed. |
| Data Root | The folder that holds all data: `<CLAUDE_PLUGIN_DATA>`, `GRWB_DATA_DIR`, or `--data` (5.4). |
| Board Folder | `<Data Root>/boards/<id>/`. |
| Loaded Board | A Board in the memory of the Server. |
| Unloaded Board | A Board that exists only in its Board Folder. |
| Stopped Board | A Board that a Page cannot reach: its Server is not running, or the Board is Unloaded. |
| Current Board | The Board that the MCP Server of one session uses when a tool call has no `board`. |
| Watcher | One open watch stream of one Board, with a Watcher name. |
| Watcher name | The name that a session gives itself on a Board (`--as`): 1 to 32 characters, without white space, `>`, or U+FF1E. |
| Address | The end of a Message that names who answers: `> name`, one or more times. |
| Status mark | The one glyph slot of the palette that always shows the state of the Board. |
| Figure | All Elements of one drawing Operation. Its id is `fig-<opId>`, in `customData.grwbFigure`. |
| Region | A half-open area of Board coordinates: `{x, y, width, height}`. |
| Link (SVG) | A row of `svg-links.json`: which local SVG file a PNG on the Board came from. Not the `link` field of an Element. |
| Element | One Excalidraw object (text, rectangle, arrow, hand drawing, ...). It has `id`, `version`, and `versionNonce`. |
| Item | The short form of a not-deleted Element that the tracker and `board` use (4.4). |
| Text Item | An Item of type `text`. |
| Drawing | An Item that is not text: a pen line (`freedraw`), a shape, an arrow, or a line. |
| Page | One open browser tab with the Board URL. |
| Leader | The Page of one Board that runs its Jobs: writes Answers, lays out drawings, and takes Screenshots. The first Page on screen (FR-034). |
| Person | A human who writes on the Board. |
| Message | A Text Item written by a Person (not an Answer). |
| Answer | A Text Item written for the Agent. It has `customData.grwbKind = "answer"`. |
| Claude Item | An Item that the Agent drew with `draw` or `mermaid`. It has `customData.grwbKind = "claudeItem"`. Answers and Claude Items together are "by Claude" (`byClaude: true`). |
| Operation | One change of the Board that the Agent asks for: `draw`, `mermaid`, `edit`, or `delete`. Each Operation has an `opId` and one Snapshot. `undo` takes back the last Operation. |
| Skeleton | One element in the JSON list of `draw`: the short form of an Excalidraw element (`ExcalidrawElementSkeleton` of Excalidraw 0.18.1), checked by the rules of 5.10. |
| Snapshot | A copy of the whole Board that the Server saves before it applies an Operation (FR-102). |
| Origin | The Board Point where a `draw` or `mermaid` drawing starts. Skeleton coordinates count from it (5.10.4). |
| Job | A task for the Leader: write an Answer, lay out a drawing (`draw`, `edit`, `mermaid`), or take a Screenshot. |
| Event | One JSON line that the Server writes to its output and its log file. |
| Token | A random secret. Pages need it to read or change the Board. |
| Board URL | The link to the Page, with the Token after `#t=`. |
| Settled | A Text Item has not changed for `settleMs`. |
| LAN mode | The Server listens on all network addresses with https. |

### 1.12 Notation

| ID | Notation |
| --- | -------- |
| NTN-1 | The spec aligns requirement strength with RFC 2119. Unlike RFC 8174, the lower-case `shall`, `should`, and `may` in requirement sentences also carry the RFC 2119 meanings. SHALL and MUST mean "required". SHOULD means "recommended". MAY means "allowed". |
| NTN-2 | English is the source of truth of the spec, the changelog, and the text for each language in JSON. The Japanese labels of the glossary are translations. |
| NTN-3 | The spec uses plain English. Sentences are short. Words are common. Each term has one meaning (see 1.11). |
| NTN-4 | Ruling IDs (`R-xxx`, see A.4) refer to the rulings of the owner in the design Q&A of the whiteboard team. R-001 to R-018 are the rulings of 2026-10-30. The change table of 0.3.1 and later requirements also name the rulings R-011 to R-016 of 2026-10-31; a reference to one of the rulings of 2026-10-31 always carries the words "ruling of 2026-10-31". |
| NTN-5 | IDs from the earlier template keep the earlier form (example: `FR-001`, `C-1`, `G-1`, `B-1`, `L-1`, `SC-001`, `UAT-01`, `ADR-000`). Each new ID has the form `PREFIX-number` with no leading zeros, and the number of a new ID is above the numbers of the earlier IDs of the same prefix (example: `FR-373` after `FR-372`). |
| NTN-6 | Besides the comment kinds of the NDD review standard (`Why:`, `Spec:`, `Summary:`, `Temporary:`, `Unimplemented:`, `Provisional:`, and the R7 comments `@purity`, `Section:`, and `Consistency:`), the code uses the extra kinds in `extraKinds` of `tools/comment-lint/comment-lint.config.json`: `eslint-directive`, `ts-directive`, and `spdx`. A comment of two or more lines writes the kind on the first line with content (for JSDoc, the line after `/**`). |

## Chapter 2. Use Cases

The actors are the user (the person who talks with Claude Code in the Claude Code chat), a Person (a human who writes on the Board; the user can be a Person too), and the requester (the user in the chat or a Person on the Board). The system is gr-whiteboard: the Agent with the Skills, the MCP Server, the Server, and the Page.

### 2.1 Use Cases

#### UC-1 Open a board (OpenBoard)

| Field | Content |
| -- | ---- |
| intent | The user starts a talk with Claude Code on an existing Board. traces: G-1, G-2 |
| trigger | When the user asks Claude Code in the chat to talk on a board |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The system has loaded the Board, made the Board the Current Board of the session, and started the watch of the session. The Board holds a greeting. |

**steps**

1. The user names the Board, or leaves the Board to the default.
2. The system opens the Page of the Board in the browser of the user.
3. The system shows the user the Board URL and the warning that anyone with the link can see and change the Board.
4. The system writes a greeting on the Board.

**rejection**

- RJ1 (step 1) If no Board has the named Board ID, the system tells the user that the Board does not exist.
- RJ2 (step 1) If the named Board is archived, the system tells the user to restore the Board first.
- RJ3 (step 1) If a Server in the other mode (LAN or local) holds a Loaded Board, the system tells the user that a close ends the Board for every session, and closes nothing.

#### UC-2 Create a board (CreateBoard)

| Field | Content |
| -- | ---- |
| intent | The user starts a new Board for a new topic. traces: GL-4 |
| trigger | When the user asks Claude Code for a board of a new topic |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The system has stored the new Board and holds the postcondition of UC-1.OK for the new Board. |

**steps**

1. The user provides a Board ID and a Board title.
2. The system makes the Board.
3. The system opens the Board as in UC-1 steps 2 to 4.

**rejection**

- RJ1 (step 1) If the Board ID breaks the rule of Board IDs, the system tells the user the rule.
- RJ2 (step 1) If an existing Board, an archived Board, or a forward uses the Board ID, the system shows the user the Board title of the Board with the ID.
- RJ3 (step 1) If the system already stores 50 Boards, the system tells the user the number of stored Boards.

#### UC-3 Check the boards (ListBoards)

| Field | Content |
| -- | ---- |
| intent | The user learns which Boards exist and the state of each Board. traces: GL-4 |
| trigger | When the user asks Claude Code which boards exist |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The Boards stay unchanged. |

**steps**

1. The user asks for the list of Boards, with or without the archived Boards.
2. The system shows the user one row per Board: the Board ID, the Board title, the load state, the number of Pages, the Watchers, and the time of the last use.

**rejection**

—

#### UC-4 Rename a board (RenameBoard)

| Field | Content |
| -- | ---- |
| intent | The user gives a Board a title or a Board ID which fits the topic. traces: GL-4 |
| trigger | When the topic of a Board changes |
| precondition | The Board exists. |
| postcondition | The system has stored the new Board title or the new Board ID. For a new Board ID, the old Board ID forwards to the Board for 30 days. |

**steps**

1. The user provides a new Board title, a new Board ID, or both.
2. The system shows the user the new Board ID and the new Board title.

**rejection**

- RJ1 (step 1) If the new Board ID breaks the rule of Board IDs, the system tells the user the rule.
- RJ2 (step 1) If another Board, an archived Board, or a forward uses the new Board ID, the system shows the user the Board title of the Board with the ID.

#### UC-5 Archive a board (ArchiveBoard)

| Field | Content |
| -- | ---- |
| intent | The user puts away a Board of a finished topic. traces: GL-4 |
| trigger | When the user asks Claude Code to archive a board |
| precondition | The Board exists. |
| postcondition | The system has unloaded the Board and moved the Board Folder to the archive. |

**steps**

1. The user names the Board to archive.
2. The system tells the user that the Board is archived.

**rejection**

—

#### UC-6 Restore a board (RestoreBoard)

| Field | Content |
| -- | ---- |
| intent | The user brings back an archived Board. traces: GL-4 |
| trigger | When the user asks Claude Code to restore an archived board |
| precondition | The Board is archived. |
| postcondition | The system has moved the Board Folder back from the archive. |

**steps**

1. The user names the archived Board.
2. The system tells the user that the Board is back.

**rejection**

- RJ1 (step 1) If the system already stores 50 Boards, the system tells the user the number of stored Boards.

#### UC-7 Delete a board (DeleteBoard)

| Field | Content |
| -- | ---- |
| intent | The user removes a Board for good. traces: GL-4, GL-1 |
| trigger | When the user asks Claude Code to delete a board |
| precondition | The Board exists. |
| postcondition | The system has recorded the decision of the user: after a yes, the system has deleted the Board Folder; after a no, the Board stays. |

**steps**

1. The user names the Board to delete.
2. The system asks the user in the Claude Code chat for a yes.
3. The user provides a yes or a no in the Claude Code chat.
4. The system tells the user whether the Board is deleted.

**rejection**

—

#### UC-8 Close a board (CloseBoard)

| Field | Content |
| -- | ---- |
| intent | The user ends the use of a Board. traces: GL-4 |
| trigger | When the user asks Claude Code in the chat to stop or to close the board |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The system has stopped the watch of the session and unloaded the Board. After the last Loaded Board, the system has stopped the Server. Each Page of the Board shows the stopped mark. |

**steps**

1. The user asks Claude Code in the chat to stop or to close the Board.
2. The system tells the user that the Board is closed, and whether the Server stopped.

**rejection**

- RJ1 (step 1) If the request to close comes as a Board text, the system leaves the Board open and asks the user to ask in the Claude Code chat.

#### UC-9 Open a board on the LAN (StartLanMode)

| Field | Content |
| -- | ---- |
| intent | The user opens a Board to the devices on the same LAN. traces: UCF-3 |
| trigger | When the user asks Claude Code for LAN mode |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The system runs the Server in LAN mode with https, holds the CA of the board, and holds the postcondition of UC-1.OK for the Board. |

**steps**

1. The user asks for LAN mode.
2. The system tells the user the download size of the LAN setup.
3. The user agrees to the download.
4. The system prepares LAN mode.
5. The system opens the Board in LAN mode and shows the user the steps to join from another device.

**rejection**

- RJ1 (step 1) If a Server in local mode holds a Loaded Board, the system tells the user that a close ends the Board for every session, and closes nothing.

#### UC-10 Join a board from another device (JoinFromDevice)

| Field | Content |
| -- | ---- |
| intent | A Person joins the Board from another device on the same LAN. traces: UCF-3 |
| trigger | When a Person wants to join the Board from another device |
| precondition | The postcondition of UC-9.OK holds, and the device is on the same LAN. |
| postcondition | The device shows the Board and keeps the Board in step with the other Pages. |

**steps**

1. The Person trusts the CA of the board on the device, once per device.
2. The Person opens the Board URL for the LAN on the device.
3. The system shows the Board on the device.

**rejection**

- RJ1 (step 2) If the link holds a wrong Token, the system refuses the Page.

#### UC-11 Send a message to Claude (SendMessage)

| Field | Content |
| -- | ---- |
| intent | A Person gets an answer of Claude to a text on the Board. traces: G-1 |
| trigger | When a Person has written a text on the Board |
| precondition | The postcondition of UC-1.OK holds, and the Page of the Person is connected. |
| postcondition | The system has kept the Send, and the Board holds the Answer below the text of the Person. |

**steps**

1. The Person writes a text on the Board, with or without an Address.
2. The Person sends the changes to Claude.
3. The system tells the Person that the changes went out.
4. The system writes the Answer on the Board below the text of the Person.

**rejection**

- RJ1 (step 2) If the Board holds no change since the last Send, the system tells the Person that nothing is new.

#### UC-12 Ask Claude about a drawing (LookAtDrawing)

| Field | Content |
| -- | ---- |
| intent | A Person gets the view of Claude on a drawing of the Person. traces: G-1 |
| trigger | When a Person has drawn on the Board |
| precondition | The postcondition of UC-1.OK holds, and the Page of the Person is connected. |
| postcondition | The system has kept the Send, and the Board holds an Answer about the drawing. |

**steps**

1. The Person draws on the Board.
2. The Person sends the changes to Claude.
3. The system takes a Screenshot of the drawing.
4. The system writes an Answer about the drawing on the Board.

**rejection**

—

#### UC-13 Draw a diagram (DrawDiagram)

| Field | Content |
| -- | ---- |
| intent | The requester gets a diagram drawn on the Board. traces: G-1 |
| trigger | When the requester asks Claude for a diagram |
| precondition | The postcondition of UC-1.OK holds, and a Page of the Board is open. |
| postcondition | The Board holds the diagram as one Figure of Claude Items, and the system has kept a Snapshot of the Board before the drawing. |

**steps**

1. The requester describes the diagram, or names a Mermaid block or a table of a file.
2. The system draws the diagram on the Board.
3. The system shows the requester the place of the diagram.

**rejection**

- RJ1 (step 1) If the named file holds no matching Mermaid block or table, the system tells the requester the number of blocks in the file.

#### UC-14 Change items (ChangeItems)

| Field | Content |
| -- | ---- |
| intent | The requester gets Items of the Board moved, resized, recolored, or rewritten. traces: G-1 |
| trigger | When the requester asks Claude to change Items |
| precondition | The postcondition of UC-1.OK holds, and a Page of the Board is open. |
| postcondition | The Board holds the changed Items, and the system has kept a Snapshot of the Board before the change. |

**steps**

1. The requester names the Items and the change.
2. The system changes the Items on the Board.
3. The system tells the requester the number of changed Items.

**rejection**

—

#### UC-15 Delete items (DeleteItems)

| Field | Content |
| -- | ---- |
| intent | The requester removes Items from the Board. traces: UCF-1 |
| trigger | When the requester asks Claude to delete Items |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board has lost the Items, and the system has kept a Snapshot of the Board before the deletion. |

**steps**

1. The requester names the Items to delete, or a Figure, or the whole Board.
2. The system deletes the Items.
3. The system tells the requester the number of deleted Items.

**rejection**

- RJ1 (step 1) If the deletion covers more than 20 Items, the system deletes nothing, tells the user the number of Items in the Claude Code chat, and asks the user for a yes.

#### UC-16 Decide on a large deletion (ConfirmDeletion)

| Field | Content |
| -- | ---- |
| intent | The user decides whether a large deletion runs. traces: UCF-1 |
| trigger | When the system asks the user for a yes on a large deletion |
| precondition | The postcondition of UC-15.RJ1 holds. |
| postcondition | The system has recorded the decision of the user: after a yes, the Board has lost the Items; after a no, the Items stay. |

**steps**

1. The user provides a yes or a no in the Claude Code chat.
2. The system tells the user the number of deleted Items, or that the Items stay.

**rejection**

- RJ1 (step 1) If the yes comes as a Board text, the system deletes nothing and asks the user in the Claude Code chat again.

#### UC-17 Take back the last change of Claude (UndoChange)

| Field | Content |
| -- | ---- |
| intent | The requester gets the last Operation of Claude taken back. traces: UCF-2 |
| trigger | When the requester says that the last change by Claude is wrong |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the state before the last Operation of Claude, and the system has removed the Operation from the undo list. |

**steps**

1. The requester asks Claude to take back the last change.
2. The system restores the Board to the Snapshot of the last Operation of Claude.
3. The system tells the requester the kind of the restored Operation.

**rejection**

- RJ1 (step 1) If no Operation of Claude is left, the system tells the requester that nothing is left to take back.
- RJ2 (step 1) If a Person changed an Element of the last Operation after the Operation, the system shows the user the changed Items and asks the user in the Claude Code chat for a yes.

#### UC-18 Decide on an undo over a change of a Person (ConfirmForcedUndo)

| Field | Content |
| -- | ---- |
| intent | The user decides whether an undo runs over the change of a Person. traces: UCF-2 |
| trigger | When the system asks the user for a yes on an undo over the change of a Person |
| precondition | The postcondition of UC-17.RJ2 holds. |
| postcondition | The system has recorded the decision of the user: after a yes, the Board holds the state before the last Operation of Claude; after a no, the Board stays. |

**steps**

1. The user provides a yes or a no in the Claude Code chat.
2. The system tells the user whether the undo ran.

**rejection**

—

#### UC-19 See what Claude is doing (CheckClaudeState)

| Field | Content |
| -- | ---- |
| intent | A Person learns whether Claude is reading, working, or idle, who watches the Board, and whether changes wait to be sent. traces: GL-3 |
| trigger | When a Person looks at the Board |
| precondition | A Page of the Board is open. |
| postcondition | The Board stays unchanged. |

**steps**

1. The Person looks at the Status mark of the Board.
2. The system shows the Person the state of Claude and the Watcher names.
3. The system shows the Person the number of changes which wait for the next Send.

**rejection**

—

#### UC-20 Add an image (AddImage)

| Field | Content |
| -- | ---- |
| intent | A Person shows an image to the others on the Board. traces: G-1 |
| trigger | When a Person puts an image on the Board |
| precondition | The Page of the Person is connected. |
| postcondition | The system has saved the image file of the Board, and every Page of the Board shows the image. |

**steps**

1. The Person puts an image on the Board.
2. The system shows the image on every Page of the Board.

**rejection**

- RJ1 (step 1) If the image is not PNG, JPEG, GIF, or WebP, or the image is larger than the limit of FR-083, the system keeps the image off the Board of the Server.

#### UC-21 Save a board to a file (SaveBoardFile)

| Field | Content |
| -- | ---- |
| intent | The user keeps a Board as a `.excalidraw` file. traces: GL-5 |
| trigger | When the user asks Claude Code to save the board |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The folder holds a new `.excalidraw` file of the Board, and the Board stays unchanged. |

**steps**

1. The user provides a folder.
2. The system writes the file and shows the user the path.

**rejection**

- RJ1 (step 1) If the folder breaks the file rule (FR-272), the system writes nothing and tells the user the rule.

#### UC-22 Load a file onto a board (LoadBoardFile)

| Field | Content |
| -- | ---- |
| intent | The user brings the drawing of a `.excalidraw` file onto a Board. traces: GL-5 |
| trigger | When the user asks Claude Code to load a file |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the Elements of the file as one Operation, and the system has kept a Snapshot of the Board before the load. |

**steps**

1. The user provides a `.excalidraw` file, with or without a place.
2. The system adds the Elements of the file to the Board.
3. The system shows the user the box of the loaded drawing and the number of left-out Elements.

**rejection**

- RJ1 (step 1) If the file breaks the file rule (FR-272) or holds no Excalidraw scene, the system leaves the Board unchanged and tells the user the cause.

#### UC-23 Export a figure (ExportFigure)

| Field | Content |
| -- | ---- |
| intent | The user gets a figure of the Board as a PNG or SVG file. traces: GL-5 |
| trigger | When the user asks Claude Code to export a figure |
| precondition | The postcondition of UC-1.OK holds, and a Page of the Board is open. |
| postcondition | The folder holds a new PNG or SVG file, and the Board stays unchanged. |

**steps**

1. The user provides a folder, the format, and the area (a Region, a Figure, or the whole Board).
2. The system writes the file and shows the user the path and the size.

**rejection**

- RJ1 (step 1) If the folder breaks the file rule (FR-272), the system writes nothing and tells the user the rule.

#### UC-24 Import a picture (ImportPicture)

| Field | Content |
| -- | ---- |
| intent | The user puts a PNG or SVG picture from a file onto a Board. traces: GL-5 |
| trigger | When the user asks Claude Code to import a picture |
| precondition | The postcondition of UC-1.OK holds, and a Page of the Board is open. |
| postcondition | The Board holds the picture as one Operation, and the system has kept a Snapshot of the Board before the import. |

**steps**

1. The user provides a PNG or SVG file, with or without a place.
2. The system places the picture on the Board.
3. The system shows the user the box of the picture.

**rejection**

- RJ1 (step 1) If the file breaks the file rule (FR-272), the system leaves the Board unchanged and tells the user the rule.
- RJ2 (step 1) If the system cannot render the picture (example: a width of zero), the system leaves the Board unchanged and tells the user the cause.

#### UC-25 Sort out a worry with a framework (SortOutWorry)

| Field | Content |
| -- | ---- |
| intent | The user sorts out a worry with a business framework and decides the next step. traces: GL-6, GL-7 |
| trigger | When the user starts `consult-on-board`, or asks for consulting, coaching, or a business framework |
| precondition | The user has installed the plugin. For the Board part, the user has Node.js 20 or later. |
| postcondition | The framework holds the words of the user, in the chat or on the Board, and the user has stated the next step. |

**steps**

1. The user tells the worry.
2. The system offers one or two frameworks which fit the talk.
3. The user picks a framework or names a framework.
4. The system offers the Board when a picture helps.
5. The user agrees to the Board or stays in the chat.
6. The system draws the frame with a guide and examples.
7. The user provides the entries.
8. The system writes the words of the user into the places of the frame and removes the examples.
9. The system checks the logic of the entries and asks one question about an entry which fails.
10. The user decides the next step.

**rejection**

—

#### UC-26 Find the root causes of a problem (FindRootCauses)

| Field | Content |
| -- | ---- |
| intent | The user finds the root causes of a problem and one measure for each root cause. traces: GL-6 |
| trigger | When the user starts `five-whys`, asks for a Five Whys analysis, or UC-25 or UC-28 picks `five-whys` |
| precondition | The user has installed the plugin. For the Board part, the user has Node.js 20 or later. |
| postcondition | The clean chart holds each branch from the problem to the root cause and the measure of the root cause, and each branch reads both ways. |

**steps**

1. The user states the problem.
2. The system asks why, one step at a time.
3. The user answers.
4. The system checks the answer and writes the box in the draft.
5. The system repeats steps 2 to 4 until each branch reaches a root cause.
6. The user settles one measure for each root cause.
7. The system asks whether to draw the clean chart.
8. The user agrees to the clean chart.
9. The system reads each branch both ways and draws the clean chart.

**rejection**

- RJ1 (step 3) If the answer fails a check of the skill, the system writes no box and asks the user a short question.
- RJ2 (step 8) If a link of a branch fails one way, the system asks the user about the link before the system draws the clean chart.

#### UC-27 Think a subject through with the Four Forms (ThinkWithFourForms)

| Field | Content |
| -- | ---- |
| intent | The user rebuilds the view of a subject with the Four Forms of Thinking and gets a fresh idea. traces: GL-6 |
| trigger | When the user starts `four-forms`, asks to think a subject through, or UC-25 or UC-28 picks `four-forms` |
| precondition | The user has installed the plugin. For the Board part, the user has Node.js 20 or later. |
| postcondition | The notes of the four forms hold the words of the user, and the user holds an idea to test at home. |

**steps**

1. The user names the subject.
2. The system shows the flow of the four forms.
3. The system leads the user through one form at a time from Lv1.
4. The system offers far fields once at Lv2.
5. The user picks a far field or passes.
6. The system lays out the pairs and asks for a relation which fails to carry over.
7. The user says what the idea becomes at home and how to test the idea.

**rejection**

—

#### UC-28 Find the issue of a matter (FindIssue)

| Field | Content |
| -- | ---- |
| intent | The user finds the one question worth answering and reaches the answer, step by step. traces: GL-6 |
| trigger | When the user starts `issue-driven`, asks to sort out a matter with the Issue-Driven Framework, or UC-25 offers the framework as the spine |
| precondition | The user has installed the plugin. For the Board part, the user has Node.js 20 or later. |
| postcondition | The eight headings hold the words of the user, and the Answer states the answer or the reason why the answer is not reached yet. |

**steps**

1. The system shows the eight steps and the current step.
2. The user answers the current step.
3. The system writes the words under the heading and marks the next step.
4. The system offers at most one fitting framework at a pause.
5. The user decides on the offer.
6. The system repeats steps 2 to 5 until the step Answer.

**rejection**

- RJ1 (step 2) If the Issue is not yet one question which can be answered, the system stays at the step Issue and asks the user to narrow the Issue.

### 2.2 Use Case Flows

#### UCF-1 Delete many items

traces: GL-1

```mermaid
sequenceDiagram
    actor R as Requester
    participant S as System
    actor U as User
    R->>S: UC-15 Delete items
    Note over S,U: Wait for the yes of the user in the Claude Code chat
    U->>S: UC-16 Decide on a large deletion
```

#### UCF-2 Undo over a change of a Person

traces: GL-1

```mermaid
sequenceDiagram
    actor R as Requester
    participant S as System
    actor U as User
    R->>S: UC-17 Take back the last change of Claude
    Note over S,U: Wait for the yes of the user in the Claude Code chat
    U->>S: UC-18 Decide on an undo over a change of a Person
```

#### UCF-3 Meet on the LAN

traces: G-3

```mermaid
sequenceDiagram
    actor U as User
    participant S as System
    actor P as Person
    U->>S: UC-9 Open a board on the LAN
    Note over S,P: Wait until a Person joins from another device
    P->>S: UC-10 Join a board from another device
```

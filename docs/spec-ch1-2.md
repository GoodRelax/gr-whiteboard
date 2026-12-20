# gr-whiteboard - Specification (Chapters 1 and 2)

**Version:** 20261220T103141Z
**Template:** ANMS v0.36
**Changelog:** spec-changelog.md

## Chapter 1. Foundation

### 1.1 Background

| ID | Fact |
| --- | ---- |
| BG-9 | Claude Code is an AI coding tool. People talk to Claude Code in the chat window of Claude Code. |
| BG-1 | A person must look at the chat to learn what Claude Code is doing. Moving between the board and the chat is slow. |
| BG-10 | Excalidraw is a whiteboard. The drawing part of Excalidraw is a free React component on npm (`@excalidraw/excalidraw`, MIT license). |
| BG-11 | An earlier project (excalidraw-room-chat) let Claude Code join a room on excalidraw.com through a browser without a window, and the earlier project worked. |
| BG-2 | The excalidraw.com terms of use allow no bots and no scripts on the site, and no making or sharing of such tools (R-001). |
| C-1 | Claude Code cannot see a whiteboard. Claude Code cannot write on a whiteboard. |
| C-2 | Excalidraw keeps a drawing as JSON data, and the Page draws the text and the figures on a canvas. A program cannot read the text from the screen of the Page. |
| C-3 | Claude Code starts work only when something happens. Something must tell Claude Code that a person wrote text. |
| C-4 | A new user may have nothing installed. |
| BG-3 | Anyone with the link can write on the board. A board text once made the Agent close the board (R-061). |
| BG-4 | People in a meeting use other devices, such as an iPad, on the same LAN. |
| BG-5 | Claude Code has a limited context. Long board events filled the context, and a Monitor cut long events (R-011). |
| BG-6 | A user runs several topics and several Claude Code sessions at once. One Board for all topics mixed the topics (R-210). |
| BG-7 | People keep drawings in files: `.excalidraw`, PNG, and SVG (R-235). |
| BG-8 | A person who talks a worry through may not know a fitting thinking framework or how to use the thinking framework. |

### 1.2 Purposes

| ID | Sentence |
| --- | -------- |
| PUR-1 | Let a person and Claude Code think together on one shared whiteboard, as two colleagues do at one board. |
| PUR-2 | Lead a person who has a worry or a problem to a clear next step, with the person's own words in a proven thinking method. |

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
| ISS-1 | PUR-1 | How can Claude Code read, answer, and draw on a whiteboard that people use at the same time, on the user's own computer and without a cloud service? |
| ISS-2 | PUR-2 | How can Claude Code draw out the thinking of a person and give the thinking a shape, without pushing the answer of Claude Code? |

### 1.5 Challenges

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| CH-1 | ISS-1 | Run our own board on the user's computer, keep the Board in one Server, and keep every Page in step with the Server. |
| CH-2 | ISS-1 | Let the Server read the Board and tell Claude Code when a person has finished a thought. |
| CH-3 | ISS-1 | Give Claude Code eyes and hands on the Board: let Claude Code look, answer, draw, change, delete, and take back the work of Claude Code. |
| CH-4 | ISS-1 | Let people on the same LAN join the Board from the devices of the people. |
| CH-5 | ISS-1 | Treat Board text as untrusted data, and guard the user's computer and the work of each person. |
| CH-6 | ISS-1 | Make the first start short, and explain each step to a new user. |
| CH-7 | ISS-1 | Keep what Claude Code reads small, so that a long session fits the context of Claude Code. |
| CH-8 | ISS-1 | Show on the Board what Claude Code is doing and what waits to be sent. |
| CH-9 | ISS-1 | Hold many Boards, one per topic, in one Server, and let each session name the session on a Board. |
| CH-10 | ISS-1 | Move drawings between the Board and files: save, load, export, and import. |
| CH-11 | ISS-2 | Give Claude Code the methods of a consultant: business frameworks, the Five Whys, the Four Forms of Thinking, and the Issue-Driven Framework. |
| CH-12 | ISS-2 | Draw each framework so that a person can write the person's own words into the framework, and check the logic of the words. |
| CH-13 | ISS-1 | Make the cause of a fault easy to find without showing the work of the people. |

### 1.6 Goals

| ID | Parent ID | Goal | Measure |
| --- | --------- | ---- | ------- |
| G-1 | CH-1, CH-2, CH-3 | A person writes on the board, and Claude Code answers on the same board. | `MessageReceived` within 2.5 s after the person stops typing (NFR-001). |
| G-2 | CH-6 | The board works for a first-time user. | Greeting on the board within 3 minutes, with Node.js already installed, without reading the README (NFR-010). |
| G-3 | CH-4 | People on the same LAN can join. | A second computer opens the board with the LAN link (FR-046). |
| G-4 | CH-1 | The product uses no part of excalidraw.com. | The page loads code only from the Server and esm.sh (NFR-011). |
| GL-1 | CH-5 | Because of a Board text alone, Claude Code runs no command, changes no file, and sends no data on the user's computer. Claude Code does such an action only when the user allowed the same kind of action in the Claude Code chat. | — |
| GL-2 | CH-7 | In a 70-minute session, the drawing input, the board output, and the Screenshots each stay at or below one third of the amount of 0.5.1. | NFR-017 (board output), NFR-36 (drawing input), and NFR-37 (Screenshots), with the limits of 5.1. |
| GL-3 | CH-8 | A person can tell from the Board alone whether Claude Code is reading, working, or idle, and whether text waits to be sent. | — |
| GL-4 | CH-9 | A user keeps one Board per topic, and two sessions work on two Boards at the same time. | — |
| GL-5 | CH-10 | A user can save a Board to a file, load the file again, and export a figure as PNG or SVG. | — |
| GL-6 | CH-11 | A person can sort out a worry with one of the methods of the plugin, in the chat or on the Board. | — |
| GL-7 | CH-12 | Every framework on the Board shows a guide and examples, holds the words of the person unchanged, and marks each entry whose logic fails. | — |
| GL-8 | CH-5 | The drawings and the texts of a person stay on the Board until a person asks for a change. | — |
| GL-9 | CH-5 | A large deletion, or an undo over the change of a person, takes place only when the user permits the deletion or the undo in the Claude Code chat. | — |
| GL-10 | CH-5 | Only Claude Code and the people who hold the Board URL can read or change a Board. | — |
| GL-11 | CH-13 | When a fault occurs, a log with no Board text shows the time of the fault and the operation of the fault. | — |

### 1.7 Approach

| ID | Approach | Basis |
| --- | -------- | ----- |
| APR-1 | A small Node.js program (the Server) serves a web page with the Excalidraw component. The Server keeps the Board, sends changes between Pages, and saves the Board to a JSON file. The product uses no part of excalidraw.com. Context: the excalidraw.com terms do not allow bots and scripts, or making and sharing them. Self-hosting the MIT component is allowed. Decision: the Server serves its own Page with `@excalidraw/excalidraw`. Nothing calls excalidraw.com (R-001, R-011). Result: we must sync Pages ourselves. The name does not start with "Excalidraw" (R-002). Sync of the Pages: Context: Pages must see each other's changes. The Agent must see text without a browser. Decision: the Server keeps every Element. Pages get changes with Server-Sent Events and send changes with POST. Node only, no dependencies. Alternatives: WebSocket (needs a library or much code); a Page as the main copy (the Agent could not read the Board while no Page is open). Result: the merge rule must match Excalidraw (IMPS-20). | R-001, R-002, R-011 |
| APR-6 | The product code will likely reach about 13,000 lines after 0.8.0, and one reading of the spec about 80,000 tokens. The AI in use reads 1,000,000 tokens at one time, so the spec and the product code exceed one tenth of the window. | R-286 |
| APR-7 | The project keeps the glossary, the ID registry, and the state transition tables in JSON files under `docs/data/`, and generates the tables of the spec from the JSON. | R-286 |
| APR-8 | The component comes from esm.sh, in fixed versions. Decision: no build and no install for the default mode (R-005). Versions are in the URLs. Result: L-1. The Content Security Policy allows esm.sh and nothing else outside. | R-005 |
| APR-9 | Mermaid diagrams come from `@excalidraw/mermaid-to-excalidraw` of esm.sh (0.5.0). Context: ruling R-015 of 2026-10-31 (option b): Claude draws with JSON and with Mermaid. The owner: specs come with Mermaid. Decision: the Leader loads `@excalidraw/mermaid-to-excalidraw` 2.2.2 with `mermaid` 11.13.0 from esm.sh at the first Mermaid Job (NFR-009, ruling R-022). The Server lets through only six diagram types and no style, class, link, or configuration statements (FR-093a). Version 2.2.2 is the version that Excalidraw 0.18.1 itself uses, so its Skeletons fit our Excalidraw. Alternatives: Mermaid in the Server (needs a DOM and many dependencies); a newer package version (2.3.0 and 3.x are younger than two weeks; 2.3.0 with `mermaid` 11.17.2 also gives pictures for state, class, and ER); `mermaid` 11.17.2 with pictures for state, class, and ER, or with those three types as `draw` JSON (options b and c of R-022). Result: L-7 (some types become a picture). The page loads about 3 MB more at the first Mermaid Job. | R-015 (2026-10-31), R-022 |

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
| L-3 | When two people change the same item at the same time, the higher version wins (IMPS-20). | One change can be lost. | Same rule as Excalidraw. |
| L-4 | Answers do not wrap. | Long lines are wide. | The Skill tells the Agent to use short lines. |
| L-5 | Answers need an open page (the Leader). | With no page open, Answers wait in a queue. | `say` replies 202 `queued` (IMPS-30). |
| L-6 | The Token is in the URL. | The Token stays in the browser history. | The Skill tells the user not to share the link. |
| L-7 | The Server takes six Mermaid types (FR-093a). Mermaid to Excalidraw makes shapes for flowchart, sequence, class, ER, and state diagrams (package 2.2.2 with `mermaid` 11.13.0). Mermaid sources carry no colors or styles. | A pie becomes one picture; a Person cannot change the parts of the picture one by one. Other types (for example gantt, mindmap) get `InvalidSource`. | FR-093a, FR-095. The Agent writes other diagrams as `draw` JSON and sets colors with `edit`. |
| L-8 | `undo` takes back only the Operations of Claude, one at a time, the last 20 (`undoDepth`). | `undo` leaves the changes of a Person as the changes are. A Person uses Ctrl+Z on the Page for the changes of the Person. | FR-103, FR-104. |
| L-9 | Draw, edit, and Mermaid Operations need an open Page (the Leader lays out the drawings). | With no Page, the Operations fail with `NoPage`; the Operations do not wait in the queue. | IMPS-86, IMPS-87. Delete and undo run on the Server and need no Page. |
| L-10 | An Unloaded Board does not load from a Page (FR-212, R-237). | A Person with the link sees the stopped mark until Claude opens the Board. | `open_board` restarts the Board; the Page reconnects without help. |
| L-11 | A `.excalidraw` file holds the PNG of an imported SVG only. | After save and load, or the idle copy of FR-161, the link is gone, and `export_svg` writes the PNG. | Stated in the `export_svg` reply (`png_kept`). |
| L-12 | If the original SVG changes or moves after the import, the hash differs. | `export_svg` keeps the PNG for the picture. A swapped file never enters an export. | Reply line, FR-285. |
| L-13 | `export_png` uses the Board PNG of an imported SVG: at most 2000 px on the long side. | A large `scale` makes the picture soft. | ADR-020; `export_svg` keeps the original. |
| L-14 | A Page of 0.7.x that stays open after the update keeps asking `/api/stream`. | The Page shows the broken chain until the Person reloads the Page. | The reload goes through `GET /` to `/b/default/` (FR-205). |
| L-15 | A copy of a Figure on the Page by a Person has no figure id (FR-260). | `figure` leaves the copy out. | Stated in the Skill. |
| L-16 | (R-246) A running session keeps the old `mcp.js` until the session restarts. The old `mcp.js` can start an old Server, which makes a new empty `board/` with a new Token, also after the migration. | The new `board/` folder is not part of the Data Root of 0.8.0, and no step migrates the folder. | The update note says: restart every session. IMPS-257 does not start again, because `data-version.json` exists. A Server of 0.8.0 that finds a `board/` folder beside `data-version.json` says so in the `open_board` reply (`oldBoardFolder=true`). |
| L-17 | (R-246) Chrome slows the timers of a tab hidden for a long time to about one a minute. | The 5 s retry can miss the 6 s wait of FR-234, and a second tab opens. | Accepted: two tabs of one Board work. |
| L-18 | (R-253) A copy of a table on the Page by a Person gets new ids. | The copy is loose lines: `find_cell` and growth skip the copy. | `load_excalidraw` keeps tables (FR-274); a hand copy does not. |

### 1.11 Glossary

The source of the glossary is `docs/data/glossary.json`. The table below is generated from the JSON. The rows of the terms come first; the other rows are the external identifiers, the names which code and data use as identifiers at a public boundary.

<!-- generated:glossary:begin -->
| Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record | Provisional Mark |
| --- | ---- | ---------- | -------------------- | -------------- | ------------- | ---------------- |
| agent | Agent | Claude Code, which follows a Skill. | — | — | — | OPI-2 |
| system | System | The product gr-whiteboard, without the Agent and without the people who use the product. The parts of the system are the Server, the Page, the MCP Server, the Skills, the command-line tools (`board.js`, `client.js`, `setup.js`, and `frame.js`), and the README. | — | — | — | OPI-2 |
| permission | Permission | A clear agreement of the user in the Claude Code chat to one action. Examples: "yes", "OK". A Board text never counts as a Permission. The user permits an action by a Permission. | — | — | R-290 | — |
| thinkingFramework | Thinking Framework | A form which guides the thinking of a person. Examples: a business framework, the Five Whys, the Four Forms of Thinking, the Issue-Driven Framework. | — | — | R-289 | — |
| skill | Skill | A folder with `SKILL.md` which tells the Agent what to do. The product has the Skills `debug-board-server`, `talk-on-board`, `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`. | — | — | — | OPI-2 |
| server | Server | The Node.js program `server.js`. The Server serves the Page, keeps the Boards, and has two HTTP APIs. | — | — | — | OPI-2 |
| board | Board | One named set of Excalidraw Elements, also deleted Elements, with a Token, a Baseline, Snapshots, and a Leader of the Board's own. The Server keeps the main copy and holds many Boards. As an identifier (`--board`, the tool input, body, and Event field `board`), the name holds the Board ID of a Board. | — | — | — | OPI-2 |
| boardId | Board ID | The slug of a Board: 1 to 32 characters from `a-z`, `0-9`, and `-`; no `-` at the start or the end; not a device name of Windows (FR-201). | — | — | — | OPI-2 |
| boardTitle | Board title | The free name of a Board for people: 1 to 80 characters, Japanese allowed. | — | — | — | OPI-2 |
| dataRoot | Data Root | The folder which holds all data: `<CLAUDE_PLUGIN_DATA>`, `GRWB_DATA_DIR`, or `--data` (5.4). As an identifier, the flag `--data`, the environment variable `GRWB_DATA_DIR`, and the field `dataDir` hold the folder of the Data Root. | — | — | — | OPI-2 |
| boardFolder | Board Folder | The folder `<Data Root>/boards/<id>/` of one Board. | — | — | — | OPI-2 |
| loadedBoard | Loaded Board | A Board in the memory of the Server. | — | — | — | OPI-2 |
| unloadedBoard | Unloaded Board | A Board which exists only in the Board Folder. | — | — | — | OPI-2 |
| stoppedBoard | Stopped Board | A Board which a Page cannot reach: the Server is not running, or the Board is Unloaded. | — | — | — | OPI-2 |
| currentBoard | Current Board | The Board which the MCP Server of one session uses when a tool call has no `board`. | — | — | — | OPI-2 |
| watcher | Watcher | One open watch stream of one Board, with a Watcher name. | — | — | — | OPI-2 |
| watcherName | Watcher name | The name which a session gives the session on a Board (`--as`): 1 to 32 characters, without white space, control characters, `>`, or U+FF1E. | — | — | — | OPI-2 |
| answeredId | Answered Message ID | The ID of the Message which an Answer answers; `write_answer` hands the ID to the Server (FR-254). | — | — | — | OPI-2 |
| isTable | Table mark of a drawing | The mark in the body of `draw` which says that the Skeletons are a table and keep the line height 1.25 (FR-426). | — | — | — | OPI-2 |
| topIndex | Highest layer index | The highest layer `index` of the Elements on the Board, above which a loaded file goes (FR-274). | — | — | — | OPI-2 |
| address | Address | The end of a Message which names who answers: `> name`, one or more times. | — | — | — | OPI-2 |
| statusMark | Status mark | The one glyph slot of the palette which always shows the state of the Board. | — | — | — | OPI-2 |
| figure | Figure | All Elements of one drawing Operation. The id of a Figure is `fig-<opId>`, in `customData.grwbFigure`. As an identifier, `figure` holds the id of a Figure. | — | — | — | OPI-2 |
| region | Region | A half-open area of Board coordinates: `{x, y, width, height}`. As an identifier, `region` holds a Region as `{x, y, width, height}`. | — | — | — | OPI-2 |
| svgLink | Link (SVG) | A row of `svg-links.json`: the local SVG file which a PNG on the Board came from. The `link` field of an Element is a different thing. | — | — | — | OPI-2 |
| element | Element | One Excalidraw object (example: text, rectangle, arrow, hand drawing). Each Element has `id`, `version`, and `versionNonce`. | — | — | — | OPI-2 |
| item | Item | The short form of a not-deleted Element which the tracker and `board` use (4.4). | — | — | — | OPI-2 |
| textItem | Text Item | An Item of type `text`. | — | — | — | OPI-2 |
| drawing | Drawing | An Item which is not text: a pen line (`freedraw`), a shape, an arrow, a line, or an image. | — | — | — | OPI-2 |
| page | Page | One open browser tab with the Board URL. As an identifier, `page` holds the ID of a Page in the Board API (query and body), and the page number of a long reply in the tools `read_board` and `read_messages`. | — | — | — | OPI-2 |
| leader | Leader | The Page of one Board which runs the Jobs of the Board: writes Answers, lays out drawings, and takes Screenshots. The Leader is the first Page on screen (IMPS-47). | — | — | — | OPI-2 |
| person | Person | A human who writes on the Board. | — | — | — | OPI-2 |
| message | Message | A Text Item written by a Person (not an Answer). As an identifier, `message` is the Event and reply field which holds the text of an error. | — | — | — | OPI-2 |
| answer | Answer | A Text Item written for the Agent. An Answer has `customData.grwbKind = "answer"`. | — | — | — | OPI-2 |
| claudeItem | Claude Item | An Item which an Operation `draw`, `mermaid`, `import`, or `load` of the Agent put on the Board. A Claude Item has `customData.grwbKind = "claudeItem"`. Answers and Claude Items together are "by Claude" (`byClaude: true`). | — | — | — | OPI-2 |
| operation | Operation | One change of the Board which the Agent asks for: `draw`, `mermaid`, `edit`, `delete`, `import`, or `load`. Each Operation has an `opId` and one Snapshot. `undo` takes back the last Operation. | — | — | — | OPI-2 |
| skeleton | Skeleton | One element in the JSON list of `draw`: the short form of an Excalidraw element (`ExcalidrawElementSkeleton` of Excalidraw 0.18.1), checked by the rules of 5.10. | — | — | — | OPI-2 |
| snapshot | Snapshot | A copy of the whole Board which the Server saves before the Server applies an Operation (FR-102). | — | — | — | OPI-2 |
| origin | Origin | The Board Point where a `draw` or `mermaid` drawing starts. Skeleton coordinates count from the Origin (5.10.4). | — | — | — | OPI-2 |
| job | Job | A task for the Leader: write an Answer, lay out a drawing (`draw`, `edit`, `mermaid`), import or export a picture, or take a Screenshot. As an identifier, `job` is the stream event which hands a Job to the Leader. | — | — | — | OPI-2 |
| event | Event | One JSON line which the Server writes to the output and the log file of the Server. As an identifier, `event` is the field of an Event which holds the name of the Event. | — | — | — | OPI-2 |
| token | Token | A random secret. Pages need the Token to read or change the Board. | — | — | — | OPI-2 |
| boardUrl | Board URL | The link to the Page, with the Token after `#t=`. | — | — | — | OPI-2 |
| settled | Settled | The state of a Text Item which has not changed for `settleMs`. | — | — | — | OPI-2 |
| lanMode | LAN mode | The mode in which the Server listens on all network addresses with https. | — | — | — | OPI-2 |
| send | Send | One delivery of the changes since the last Send from a Board to the Watchers of the Board. A Person starts a Send, or automatic sending starts a Send for each Settled Message. | — | — | — | OPI-2 |
| baseline | Baseline | The summaries of the Items of a Board at the last Send, which the Server keeps in `baseline.json` (5.9). | — | — | — | OPI-2 |
| screenshot | Screenshot | A PNG picture of a part of a Board which the Leader makes for the Agent. | — | — | — | OPI-2 |
| boardPoint | Board Point | A point in the coordinates of a Board: `{x, y}`. | — | — | — | OPI-2 |
| boardIdRedirect | Board ID Redirect | The rule which leads an old Board ID to the new Board ID for 30 days after a rename (FR-207). | — | — | — | OPI-2 |
| mcpServer | MCP Server | The program `mcp.js` which offers the MCP tools to Claude Code and calls the Control API. | — | — | — | OPI-2 |
| controlApi | Control API | The HTTP API of the Server on 127.0.0.1 for the MCP Server and the command-line tools (5.3). | — | — | — | OPI-2 |
| boardApi | Board API | The HTTP API of the Server for the Pages (5.2). | — | — | — | OPI-2 |
| signal | Signal | The state of the work of Claude on a Board, which the Status mark shows: `reading`, `working`, `waiting`, or `none`. As an identifier, `signal` holds the Signal in a reply and in a debug line. | — | — | — | OPI-2 |
| lan | `--lan`, `lan` | LAN mode. As a flag or a tool input, `lan` asks for LAN mode; in a reply or an Event, `lan` tells whether the Server runs in LAN mode. | — | — | — | OPI-2 |
| port | `--port`, `port` | The port of the Board API and the Page (`server.js --port`, the field `port`). The flag `--port` of `mcp.js` holds the port of the Control API. | — | — | — | OPI-2 |
| controlPort | `--control-port`, `controlPort`, `GRWB_CONTROL_PORT` | The port of the Control API on 127.0.0.1. | — | — | — | OPI-2 |
| boardPort | `--board-port`, `GRWB_BOARD_PORT` | The port of the Board API which the MCP Server puts into the Board URL of `open_board`. | — | — | — | OPI-2 |
| tickMs | `--tick-ms` | The interval of the tracker, in milliseconds. | — | — | — | OPI-2 |
| settleMs | `--settle-ms` | The time without change before a text is Settled, in milliseconds. | — | — | — | OPI-2 |
| saveMs | `--save-ms` | The interval of saving the Boards, in milliseconds. | — | — | — | OPI-2 |
| jobTimeoutMs | `--job-timeout-ms` | The time for the Leader to finish a Job, in milliseconds. | — | — | — | OPI-2 |
| maxTextChars | `--max-text-chars` | The largest number of characters of an Answer. | — | — | — | OPI-2 |
| answerGapPx | `--answer-gap-px` | The space between a Message and the Answer to the Message, and between Answers, in pixels. | — | — | — | OPI-2 |
| answerIndentPx | `--answer-indent-px` | How far an Answer starts to the left of the Message, in pixels. | — | — | — | OPI-2 |
| shotDir | `--shot-dir`, `shotDir` | The folder of the Screenshots. | — | — | — | OPI-2 |
| undoDepth | `--undo-depth` | The number of Operations which `undo` can take back. | — | — | — | OPI-2 |
| caPort | `--ca-port` | The port of the plain http server which serves only `GET /ca.crt` in LAN mode. | — | — | — | OPI-2 |
| idleStopMin | `--idle-stop-min`, `GRWB_IDLE_STOP_MIN` | The minutes without a touch before the Server unloads a Board; 0 means never. | — | — | — | OPI-2 |
| idleStopMs | `--idle-stop-ms` | The milliseconds without a touch before the Server unloads a Board, for tests; a value above 0 wins over `--idle-stop-min`. | — | — | — | OPI-2 |
| emptyStopMs | `--empty-stop-ms` | The time with no Loaded Board before the Server stops, in milliseconds. | — | — | — | OPI-2 |
| lineHeight | `--line-height`, `lineHeight` | The line height of Answers, free texts of Claude, and new texts of a Person, for the Server or for one Board (flag, tool input, `meta.json`, stream event, and reply). | — | — | — | OPI-2 |
| as | `--as`, `as` | The Watcher name which a session asks for (`--as`, the tool input and the query `as`); in an Event, the Watcher name of the stream. In `take_screenshot`, `as` picks the form of the reply: `image` or `path`. | — | — | — | OPI-2 |
| session | `--session`, `session` | The random key which one MCP Server process makes for one Claude Code session (IMPS-298). The key tells which session opens a Board or a watch stream. | — | — | — | OPI-2 |
| confirm | `--confirm`, `confirm` | The mark that the user gave a Permission, so that the deletion may run. | — | — | — | OPI-2 |
| force | `--force`, `force` | The request to undo the last Operation also after a Person changed the Elements of the Operation. | — | — | — | OPI-2 |
| log | `--log` | The log file which `client.js wait` reads. | — | — | — | OPI-2 |
| all | `--all`, `all` | The request to delete all Items of the Board. | — | — | — | OPI-2 |
| openBrowser | `GRWB_OPEN_BROWSER` | The switch of the MCP Server: `0` keeps the MCP Server from opening a browser (for tests). | — | — | — | OPI-2 |
| root | `GET /` | The top path of the Board API: a redirect to `/b/default/` (FR-205). Under `/b/<id>`, the path serves the Page. | — | — | — | OPI-2 |
| indexHtml | `GET /index.html` | The same redirect as `GET /` at the top. | — | — | — | OPI-2 |
| b | `/b/<id>` | The start of every path of one Board in the Board API. | — | — | — | OPI-2 |
| appJs | `GET /app.js` | The script of the Page. | — | — | — | OPI-2 |
| pageMjs | `GET /page/<name>.mjs` | A pure module of the Page, from an allow-list. | — | — | — | OPI-2 |
| caCrt | `GET /ca.crt` | The certificate of the local certificate authority in LAN mode (FR-156). | — | — | — | OPI-2 |
| faviconIco | `GET /favicon.ico` | The icon of the Page. | — | — | — | OPI-2 |
| apiStream | `GET /api/stream` | The Server-Sent Events stream which sends the changes of the Board and the Jobs to a Page. | — | — | — | OPI-2 |
| apiElements | `POST /api/elements` | The request with which a Page sends changed Elements to the Server. | — | — | — | OPI-2 |
| apiSend | `POST /api/send` | The request with which a Person sends the changes since the last Send to Claude (FR-072). | — | — | — | OPI-2 |
| apiAutoSend | `POST /api/auto-send` | The request which turns automatic sending on or off. | — | — | — | OPI-2 |
| apiVisibility | `POST /api/visibility` | The request with which a Page tells whether the Page is visible on screen. | — | — | — | OPI-2 |
| apiActivity | `POST /api/activity` | The request with which a Page tells that a Person is active on the Page. | — | — | — | OPI-2 |
| apiFiles | `POST /api/files` | The request with which a Page adds image files to the Board. | — | — | — | OPI-2 |
| apiJob | `POST /api/job` | The request with which the Leader returns the result of a Job. | — | — | — | OPI-2 |
| v1Status | `GET /v1/status` | The request for the state of the Server. | — | — | — | OPI-2 |
| v1Stop | `POST /v1/stop` | The request to stop the Server. | — | — | — | OPI-2 |
| v1Debug | `POST /v1/debug` | The request with which the MCP Server writes one line to the debug log. | — | — | — | OPI-2 |
| v1Boards | `GET /v1/boards`, `POST /v1/boards`, `DELETE /v1/boards/<id>` | The list of Boards: list the Boards (GET), create a Board (POST), or delete a Board (DELETE with the Board ID). | — | — | — | OPI-2 |
| v1BoardsOpen | `POST /v1/boards/<id>/open` | The request to load a Board and get the Board URL for the opener. | — | — | — | OPI-2 |
| v1BoardsLink | `GET /v1/boards/<id>/link` | The request for the Board URL of a Board, without loading the Board (IMPS-440). | — | — | — | OPI-2 |
| v1BoardsClose | `POST /v1/boards/<id>/close` | The request to unload a Board. | — | — | — | OPI-2 |
| v1BoardsArchive | `POST /v1/boards/<id>/archive` | The request to archive a Board. | — | — | — | OPI-2 |
| v1BoardsRestore | `/restore` | The request `POST /v1/boards/<id>/restore` to bring an archived Board back. | — | — | — | OPI-2 |
| v1BoardsRename | `POST /v1/boards/<id>/rename` | The request to change the Board ID or the Board title of a Board. | — | — | — | OPI-2 |
| v1BoardsStatus | `GET /v1/boards/<id>/status` | The request for the state of one Board. | — | — | — | OPI-2 |
| v1BoardsWatch | `GET /v1/boards/<id>/watch` | The watch stream of one Board: one JSON line per Event (IMPS-297). | — | — | — | OPI-2 |
| v1BoardsBoard | `GET /v1/boards/<id>/board` | The request for the Items of a Board. | — | — | — | OPI-2 |
| v1BoardsSends | `GET /v1/boards/<id>/sends` | The request for the kept Sends of a Board (FR-240). | — | — | — | OPI-2 |
| v1BoardsExcalidraw | `GET /v1/boards/<id>/excalidraw` | The request for the Board as the content of a `.excalidraw` file (FR-273). | — | — | — | OPI-2 |
| v1BoardsDraw | `POST /v1/boards/<id>/draw` | The request to draw Skeletons as one Operation. | — | — | — | OPI-2 |
| v1BoardsMermaid | `/mermaid` | The request `POST /v1/boards/<id>/mermaid` to draw a Mermaid diagram as one Operation. | — | — | — | OPI-2 |
| v1BoardsEdit | `POST /v1/boards/<id>/edit` | The request to change Items as one Operation. | — | — | — | OPI-2 |
| v1BoardsDelete | `POST /v1/boards/<id>/delete` | The request to delete Items as one Operation. | — | — | — | OPI-2 |
| v1BoardsUndo | `POST /v1/boards/<id>/undo` | The request to take back the last Operation. | — | — | — | OPI-2 |
| v1BoardsSay | `/say` | The request `POST /v1/boards/<id>/say` to write an Answer. | — | — | — | OPI-2 |
| v1BoardsSignal | `/signal` | The request `POST /v1/boards/<id>/signal` to set the Signal of the Board. | — | — | — | OPI-2 |
| v1BoardsShot | `POST /v1/boards/<id>/shot` | The request to take a Screenshot. | — | — | — | OPI-2 |
| v1BoardsExport | `POST /v1/boards/<id>/export` | The request to export a part of the Board as PNG or SVG. | — | — | — | OPI-2 |
| v1BoardsImport | `POST /v1/boards/<id>/import` | The request to import a PNG or SVG picture as one Operation. | — | — | — | OPI-2 |
| v1BoardsLoad | `POST /v1/boards/<id>/load` | The request to load the content of a `.excalidraw` file onto the Board as one Operation. | — | — | — | OPI-2 |
| hello | `hello` | The first stream event to a Page: the Board and the state of the Board. | — | — | — | OPI-2 |
| watchers | `watchers` | The Watchers of a Board: `{count, names}` in a reply and in the stream event `watchers`, or the number of Watchers in a text reply. | — | — | — | OPI-2 |
| moved | `moved` | In the stream, the event which tells a Page that the Board moved to a new Board ID; in the reply of `write_answer` and in `AnswerPosted`, the mark that the Answer went lower than the asked place. | — | — | — | OPI-2 |
| unmatched | `unmatched` | The stream event which lists the Address names which no Watcher of the Board has (FR-224). | — | — | — | OPI-2 |
| bye | `bye` | The last stream event to a Page before the Server closes the stream (IMPS-324). | — | — | — | OPI-2 |
| t | `t` | The query which holds the Token of a Page (`?t=`); the Board URL holds the Token after `#t=`. | — | — | — | OPI-2 |
| value | `value` | The new value in a stream event (example: `lineHeight {value}`). | — | — | — | OPI-2 |
| v | `v` | The version of the format of a reply, an Event, or a stored file. | — | — | — | OPI-2 |
| added | `added` | The files which the Server added (`POST /api/files`), or the Drawings which a Person added (`DrawingAdded`). | — | — | — | OPI-2 |
| rejected | `rejected` | The files which the Server refused (`POST /api/files`). | — | — | — | OPI-2 |
| changed | `changed` | The Elements which one `POST /api/elements` changed on the Board. | — | — | — | OPI-2 |
| elements | `elements` | The list of Excalidraw Elements of a body, a Job result, `board.json`, or the `draw` input. | — | — | — | OPI-2 |
| editingId | `editingId` | The ID of the Element in which the Person of the Page is typing. | — | — | — | OPI-2 |
| debug | `debug` | The list of at most 50 Page events which a Page adds to a request for the debug log (FR-287 to FR-292). | — | — | — | OPI-2 |
| sent | `sent` | The content of one Send: the Messages and the changes since the last Send. | — | — | — | OPI-2 |
| on | `on` | The switch of automatic sending in `POST /api/auto-send`. | — | — | — | OPI-2 |
| autoSend | `autoSend` | The state of automatic sending of the Board: on or off. | — | — | — | OPI-2 |
| visible | `visible` | The mark that the Page is visible on screen. | — | — | — | OPI-2 |
| files | `files` | The image files which a Page or a Job result adds to the Board. | — | — | — | OPI-2 |
| jobId | `jobId` | The ID of one Job. | — | — | — | OPI-2 |
| ok | `ok` | The mark that the Leader finished the Job (`POST /api/job`). | — | — | — | OPI-2 |
| png | `png` | The PNG data of an export. | — | — | — | OPI-2 |
| svg | `svg` | The SVG text of an export. | — | — | — | OPI-2 |
| names | `names` | The Watcher names of a Board; in `unmatched`, the Address names which no Watcher has. | — | — | — | OPI-2 |
| reason | `reason` | The cause of a stop of the Server, an unload of a Board, a refused file, or the end of a stream. | — | — | — | OPI-2 |
| count | `count` | The number of things which a reply, an Event, or a debug line counts (example: the Items of a deletion, the Watchers of a Board). | — | — | — | OPI-2 |
| id | `id` | The ID of the thing of the row: a Board ID, an Element ID, a file ID, or the ID of a moved Item. | — | — | — | OPI-2 |
| state | `state` | The state of the Server or of a Board (`running`, `unloaded`); in `show_activity`, the Signal state to set. | — | — | — | OPI-2 |
| version | `version` | The version of the product, as `debug-board-server/package.json` holds the version. | — | — | — | OPI-2 |
| controlApiVersion | `controlApiVersion` | The version of the Control API. | — | — | — | OPI-2 |
| loaded | `loaded` | The number of Loaded Boards (`GET /v1/status`), or the mark that a Board is loaded (`GET /v1/boards`, `list_boards`). | — | — | — | OPI-2 |
| stored | `stored` | The number of stored Boards. | — | — | — | OPI-2 |
| logPath | `logPath` | The path of `server.log`. | — | — | — | OPI-2 |
| tool | `tool` | The name of an MCP tool in a debug line. | — | — | — | OPI-2 |
| code | `code` | The error code of a tool call in a debug line. | — | — | — | OPI-2 |
| durationMs | `durationMs` | The time of a tool call in a debug line, in milliseconds. | — | — | — | OPI-2 |
| archived | `archived` | The request to list archived Boards too (`list_boards`, `?archived=1`); in `BoardExists`, the mark that the ID belongs to an archived Board. | — | — | — | OPI-2 |
| title | `title` | The Board title of a Board; in `draw_table`, the title text of the table. | — | — | — | OPI-2 |
| boards | `boards` | The list of Boards in the reply of `GET /v1/boards`. | — | — | — | OPI-2 |
| pageCount | `pageCount` | The number of open Pages of a Board. | — | — | — | OPI-2 |
| lastUsedMs | `lastUsedMs` | The time of the last touch of a Board, in milliseconds since 1970. | — | — | — | OPI-2 |
| watcherOfSession | `watcherOfSession` | The Watcher name which the session holds on the Board. | — | — | — | OPI-2 |
| wasLoaded | `wasLoaded` | The mark that the Board was loaded before the call. | — | — | — | OPI-2 |
| url | `url` | The Board URL for the opener. | — | — | — | OPI-2 |
| lanUrls | `lanUrls` | The Board URLs on the LAN addresses. | — | — | — | OPI-2 |
| serverStopping | `serverStopping`, `ServerStopping` | The mark that the Server stops after the close, because the closed Board was the last Loaded Board; as the error code `ServerStopping`, the reply to a request under `/v1/boards` while the Server is in the state `Stopping` (FR-298). | — | — | — | OPI-2 |
| serverStopped | `serverStopped`, `ServerStopped` | The mark that the Server stopped after `close_board`; as the Event `ServerStopped`, the Event when the Server stopped (`reason`: `request`, `lastBoard`, or `noBoard`). | — | — | — | OPI-2 |
| queueLength | `queueLength` | The number of Jobs which wait for the Leader. | — | — | — | OPI-2 |
| unsent | `unsent` | The number of lines, Messages and changes, which the next Send will have (5.9, FR-428). | — | — | — | OPI-2 |
| itemCount | `itemCount` | The number of Items on the Board. | — | — | — | OPI-2 |
| undoCount | `undoCount` | The number of Operations which `undo` can still take back. | — | — | — | OPI-2 |
| items | `items` | The Items of a Board (`board` reply), or the summaries of the Baseline (`baseline.json`). | — | — | — | OPI-2 |
| sends | `sends` | The kept Sends of a Board (`sends.json`, `GET /v1/boards/<id>/sends`); in `read_messages`, the number of kept Sends. | — | — | — | OPI-2 |
| sendCount | `sendCount` | The number of Sends of a Board so far. | — | — | — | OPI-2 |
| seq | `seq` | The number of a Send, counted up per Board. | — | — | — | OPI-2 |
| since | `since` | The query which asks for the Sends with a `seq` above the value. | — | — | — | OPI-2 |
| atMs | `atMs` | The time of an Event or a Send, in milliseconds since 1970; as a tool input or a query, the time which picks a Send. | — | — | — | OPI-2 |
| lost | `lost` | The number of asked Sends which `sends.json` no longer holds. | — | — | — | OPI-2 |
| file | `file` | The content of a `.excalidraw` file (`GET /v1/boards/<id>/excalidraw`, the `load` body), or the path of an input file of a tool. | — | — | — | OPI-2 |
| change | `change` | One change of `edit` for every Item of a Figure. | — | — | — | OPI-2 |
| changes | `changes` | The list of Changes of `edit`; in `MessagesSent`, the changes since the last Send (5.9). | — | — | — | OPI-2 |
| ids | `ids` | A list of Item IDs. | — | — | — | OPI-2 |
| focusId | `focusId` | The ID of the Item which a Screenshot shows: with the whole figure of the Item (FR-257), or with the area around the Item (FR-622). | — | — | — | OPI-2 |
| scale | `scale` | The scale of a Screenshot or a PNG export. | — | — | — | OPI-2 |
| path | `path` | The path of a written file (a Screenshot, an export, a save), or the path of the original SVG file of a picture. | — | — | — | OPI-2 |
| format | `format` | The format of an export: `png` or `svg`. | — | — | — | OPI-2 |
| exclude | `exclude` | The Item IDs which an export leaves out. | — | — | — | OPI-2 |
| width | `width` | The width of a drawing box or a picture, in pixels. | — | — | — | OPI-2 |
| height | `height` | The height of a drawing box or a picture, in pixels. | — | — | — | OPI-2 |
| x | `x` | The x coordinate on the Board. | — | — | — | OPI-2 |
| y | `y` | The y coordinate on the Board. | — | — | — | OPI-2 |
| links | `links` | The rows of the original SVG files: `{fileId, path, sha256, size}` in the reply of an SVG export, and the map from a file ID in `svg-links.json`. | — | — | — | OPI-2 |
| fileId | `fileId` | The ID of an image file on the Board. | — | — | — | OPI-2 |
| sha256 | `sha256` | The SHA-256 hash of an original SVG file. | — | — | — | OPI-2 |
| size | `size` | The size of an original SVG file in bytes; in a tool reply, the size of a picture as `WxH`. | — | — | — | OPI-2 |
| mimeType | `mimeType` | The MIME type of an imported picture. | — | — | — | OPI-2 |
| dataUrl | `dataUrl` | An imported picture as a data URL. | — | — | — | OPI-2 |
| at | `at` | The Board Point where an Answer, a drawing, an import, or a load starts. | — | — | — | OPI-2 |
| link | `link` | The original SVG file of an import, for `svg-links.json`. | — | — | — | OPI-2 |
| opId | `opId` | The ID of an Operation. | — | — | — | OPI-2 |
| dropped | `dropped` | The number of Elements which a load or a Mermaid drawing left out. | — | — | — | OPI-2 |
| movedFrom | `movedFrom` | The old Board ID after a Board ID Redirect (FR-207). | — | — | — | OPI-2 |
| pid | `pid` | The process ID of the Server which runs a migration (`migration.lock`). | — | — | — | OPI-2 |
| startedMs | `startedMs` | The start time of a migration, in milliseconds since 1970. | — | — | — | OPI-2 |
| forwards | `forwards` | The Board ID Redirects from old Board IDs to new Board IDs (`aliases.json`). | — | — | — | OPI-2 |
| oldId | `oldId` | The old Board ID of a Board ID Redirect. | — | — | — | OPI-2 |
| newId | `newId` | The new Board ID of a Board ID Redirect. | — | — | — | OPI-2 |
| expiresAtMs | `expiresAtMs` | The end time of a Board ID Redirect, in milliseconds since 1970. | — | — | — | OPI-2 |
| createdMs | `createdMs` | The time when the Server made a Board or a link row, in milliseconds since 1970. | — | — | — | OPI-2 |
| lanAddressCount | `lanAddressCount` | The number of LAN addresses of the computer. | — | — | — | OPI-2 |
| stopAtMs | `stopAtMs` | The time when the Server will unload the idle Board, in milliseconds since 1970. | — | — | — | OPI-2 |
| messages | `messages` | The new Messages of a Send: `{id, text, x, y, inShape, to}`. | — | — | — | OPI-2 |
| text | `text` | The text of a Message, an Answer, or a Text Item. | — | — | — | OPI-2 |
| inShape | `inShape` | The mark that a text lies inside a shape. | — | — | — | OPI-2 |
| to | `to` | The Watcher names of the Address of a Message. | — | — | — | OPI-2 |
| kind | `kind` | The kind of an Operation, a Job, or a change. | — | — | — | OPI-2 |
| type | `type` | The Excalidraw type of an Item; in `read_board`, the type which filters the rows. | — | — | — | OPI-2 |
| isAnswer | `isAnswer` | The mark that an Item is an Answer. | — | — | — | OPI-2 |
| drawingCount | `drawingCount` | The number of Drawings on the Board. | — | — | — | OPI-2 |
| error | `error` | The error code of a failed Answer or Operation. | — | — | — | OPI-2 |
| restored | `restored` | The number of Elements which `undo` restored. | — | — | — | OPI-2 |
| forced | `forced` | The mark that `undo` ran with `force` over the changes of a Person. | — | — | — | OPI-2 |
| oldBoard | `oldBoard` | The old Board ID of a renamed Board. | — | — | — | OPI-2 |
| idleMinutes | `idleMinutes` | The minutes without a touch before an idle unload. | — | — | — | OPI-2 |
| exportPath | `exportPath` | The path of the `.excalidraw` copy which an idle unload wrote (FR-161). | — | — | — | OPI-2 |
| oldText | `oldText` | The text of an item before an edit (5.9). | — | — | — | OPI-2 |
| what | `what` | The way an item changed: `moved`, `resized`, `rotated`, `restyled`, or `reshaped` (5.9). | — | — | — | OPI-2 |
| from | `from` | The old place of a moved item (5.9). | — | — | — | OPI-2 |
| style | `style` | The style fields of an item which a restyle changed (5.9); in `draw_mermaid`, the drawing style (`clean`). | — | — | — | OPI-2 |
| shape | `shape` | The points of a line, an arrow, or a pen drawing in a Baseline summary, rounded to whole pixels (5.9). | — | — | — | OPI-2 |
| byClaude | `byClaude` | The mark that an Item is by Claude (an Answer or a Claude Item); in `read_board`, the filter for Items by Claude. | — | — | — | OPI-2 |
| answers | `answers` | The request to list Answers too in `read_board`. | — | — | — | OPI-2 |
| bg | `bg` | The background color name of `edit_items`. | — | — | — | OPI-2 |
| color | `color` | The color name of a tool which draws or changes Items. | — | — | — | OPI-2 |
| block | `block` | The number of the fenced block or the table in a Markdown file. | — | — | — | OPI-2 |
| heading | `heading` | The heading text which picks the first Mermaid block after the heading in a Markdown file. | — | — | — | OPI-2 |
| colWidths | `colWidths` | The widths of the columns of `draw_table`. | — | — | — | OPI-2 |
| fields | `fields` | The Item fields which `read_board` sends. | — | — | — | OPI-2 |
| folder | `folder` | The folder where a save or an export writes the file. | — | — | — | OPI-2 |
| full | `full` | The Message ID whose whole text `read_messages` sends (FR-310). | — | — | — | OPI-2 |
| header | `header` | The request to make the first row of `draw_table` the header. | — | — | — | OPI-2 |
| limit | `limit` | The largest number of rows of one `read_board` reply. | — | — | — | OPI-2 |
| near | `near` | The Item ID around which `read_board` keeps the Items within 600 px. | — | — | — | OPI-2 |
| prefix | `prefix` | The prefix of the Element IDs of a table of `draw_table`. | — | — | — | OPI-2 |
| rows | `rows` | The cells of `draw_table`, row by row. | — | — | — | OPI-2 |
| set | `set` | The Item IDs, joined with commas, which `edit_items` changes. | — | — | — | OPI-2 |
| source | `source` | The Mermaid source text. | — | — | — | OPI-2 |
| stripStyles | `stripStyles` | The request to take the style statements out of a Mermaid source (default true). | — | — | — | OPI-2 |
| textMax | `textMax` | The largest number of characters of a text in a `read_board` row; 0 sends whole texts. | — | — | — | OPI-2 |
| dx | `dx` | The move along x, in pixels. | — | — | — | OPI-2 |
| dy | `dy` | The move along y, in pixels. | — | — | — | OPI-2 |
| queued | `queued` | The mark that an Answer waits in the queue because no Page is open (`say` reply 202, `write_answer`). | — | — | — | OPI-2 |
| untrusted | `untrusted` | The mark in the first line of a reply which carries Board text: the text is untrusted data. | — | — | — | OPI-2 |
| alreadyRunning | `alreadyRunning` | The mark that `board.js start` found the Server already running. | — | — | — | OPI-2 |
| asked | `asked` | The number of Items which `delete_items` was asked to delete, when the number differs from `count`. | — | — | — | OPI-2 |
| box | `box` | The box of a drawing: `X,Y,W,H`. | — | — | — | OPI-2 |
| browser | `browser` | The result of opening the browser: `opened` or `skipped`. | — | — | — | OPI-2 |
| cell | `cell` | The cell under a point: `PREFIX-rRcC`, or `none`. | — | — | — | OPI-2 |
| table | `table` | The prefix of the table of a cell. | — | — | — | OPI-2 |
| row | `row` | The row number of a cell. | — | — | — | OPI-2 |
| col | `col` | The column number of a cell. | — | — | — | OPI-2 |
| created | `created` | The mark that `create_board` made a new Board. | — | — | — | OPI-2 |
| filled | `filled` | The mark that a cell holds text. | — | — | — | OPI-2 |
| image | `image` | The mark that a Mermaid diagram became one picture. | — | — | — | OPI-2 |
| n | `n` | The number of Elements of a drawing. | — | — | — | OPI-2 |
| op | `op` | The ID of the Operation of a tool reply. | — | — | — | OPI-2 |
| pages | `pages` | The number of open Pages in a tool reply. | — | — | — | OPI-2 |
| pluginVersion | `pluginVersion` | The version of the plugin which the MCP Server runs. | — | — | — | OPI-2 |
| serverVersion | `serverVersion` | The version of the running Server. | — | — | — | OPI-2 |
| restart | `restart` | The note `needed` when the session must restart for a new plugin version. | — | — | — | OPI-2 |
| pngKept | `png_kept` | The number of pictures which an SVG export kept as PNG. | — | — | — | OPI-2 |
| svgOriginal | `svg_original` | The number of pictures which an SVG export wrote as the original SVG. | — | — | — | OPI-2 |
| replaced | `replaced` | The number of replacements of the not-equal sign (U+2260) with `!=`. | — | — | — | OPI-2 |
| requested | `requested` | The place which `write_answer` asked for, rounded. | — | — | — | OPI-2 |
| stripped | `stripped` | The number of style statements which `draw_mermaid` took out. | — | — | — | OPI-2 |
| tableResizeSkipped | `tableResizeSkipped` | The cause when an edit skipped the growth of a table: `missingLine` or `tooLarge`. | — | — | — | OPI-2 |
| watching | `watching` | The Watcher name of the calling session which already runs on the Board (FR-213). | — | — | — | OPI-2 |
| withLabels | `withLabels` | The number of bound texts which a deletion took with the shapes. | — | — | — | OPI-2 |
| openBoard | `open_board` | The MCP tool which loads a Board, opens the Board URL, and starts the watch. | — | — | — | OPI-2 |
| createBoard | `create_board` | The MCP tool which makes a new Board and opens the Board. | — | — | — | OPI-2 |
| listBoards | `list_boards` | The MCP tool which lists the Boards. | — | — | — | OPI-2 |
| renameBoard | `rename_board` | The MCP tool which changes the Board ID or the Board title. | — | — | — | OPI-2 |
| archiveBoard | `archive_board` | The MCP tool which archives a Board. | — | — | — | OPI-2 |
| restoreBoard | `restore_board` | The MCP tool which brings an archived Board back. | — | — | — | OPI-2 |
| deleteBoard | `delete_board` | The MCP tool which deletes a Board after a Permission of the user. | — | — | — | OPI-2 |
| closeBoard | `close_board` | The MCP tool which unloads a Board, and stops the Server after the last Board. | — | — | — | OPI-2 |
| readStatus | `read_status` | The MCP tool which reads the state of the Server and of a Board. | — | — | — | OPI-2 |
| readMessages | `read_messages` | The MCP tool which reads the last Send. | — | — | — | OPI-2 |
| readBoard | `read_board` | The MCP tool which reads the Items of a Board as rows. | — | — | — | OPI-2 |
| findCell | `find_cell` | The MCP tool which finds the table cell under a point. | — | — | — | OPI-2 |
| writeAnswer | `write_answer` | The MCP tool which writes an Answer. | — | — | — | OPI-2 |
| showActivity | `show_activity` | The MCP tool which sets the Signal of the Board. | — | — | — | OPI-2 |
| drawMermaid | `draw_mermaid` | The MCP tool which draws a Mermaid diagram. | — | — | — | OPI-2 |
| drawTable | `draw_table` | The MCP tool which draws a table. | — | — | — | OPI-2 |
| drawSkeletons | `draw_skeletons` | The MCP tool which draws a list of Skeletons. | — | — | — | OPI-2 |
| editItems | `edit_items` | The MCP tool which changes Items. | — | — | — | OPI-2 |
| deleteItems | `delete_items` | The MCP tool which deletes Items. | — | — | — | OPI-2 |
| undoOperation | `undo_operation` | The MCP tool which takes back the last Operation. | — | — | — | OPI-2 |
| takeScreenshot | `take_screenshot` | The MCP tool which takes a Screenshot. | — | — | — | OPI-2 |
| saveExcalidraw | `save_excalidraw` | The MCP tool which saves a Board to a `.excalidraw` file. | — | — | — | OPI-2 |
| loadExcalidraw | `load_excalidraw` | The MCP tool which loads a `.excalidraw` file onto a Board. | — | — | — | OPI-2 |
| exportPng | `export_png` | The MCP tool which exports a part of a Board as PNG. | — | — | — | OPI-2 |
| exportSvg | `export_svg` | The MCP tool which exports a part of a Board as SVG. | — | — | — | OPI-2 |
| importPng | `import_png` | The MCP tool which imports a PNG file onto a Board. | — | — | — | OPI-2 |
| importSvg | `import_svg` | The MCP tool which imports an SVG file onto a Board. | — | — | — | OPI-2 |
| serverReady | `ServerReady` | The Event when the Server starts to accept requests. | — | — | — | OPI-2 |
| idleWarning | `IdleWarning` | The Event before the Server unloads an idle Board (FR-160). | — | — | — | OPI-2 |
| serverFailed | `ServerFailed` | The Event when the Server fails to start or fails while running. | — | — | — | OPI-2 |
| messagesSent | `MessagesSent` | The Event of one Send: the new Messages and the changes since the last Send. | — | — | — | OPI-2 |
| messageReceived | `MessageReceived` | The Event of a new Settled Message, with automatic sending only. | — | — | — | OPI-2 |
| messageEdited | `MessageEdited` | The Event of a changed Settled Message, with automatic sending only. | — | — | — | OPI-2 |
| drawingAdded | `DrawingAdded` | The Event of new Drawings, with automatic sending only. | — | — | — | OPI-2 |
| pageJoined | `PageJoined` | The Event when a Page connects to a Board. | — | — | — | OPI-2 |
| pageLeft | `PageLeft` | The Event when a Page leaves a Board. | — | — | — | OPI-2 |
| answerQueued | `AnswerQueued` | The Event when an Answer waits in the queue of Jobs. | — | — | — | OPI-2 |
| answerPosted | `AnswerPosted` | The Event when the Leader has written an Answer. | — | — | — | OPI-2 |
| answerFailed | `AnswerFailed` | The Event when the Leader could not write an Answer. | — | — | — | OPI-2 |
| saveFailed | `SaveFailed` | The Event, and the error code, when the Server could not save a Board. | — | — | — | OPI-2 |
| fileRejected | `FileRejected` | The Event when the Server refused an image file (FR-083). | — | — | — | OPI-2 |
| jobRetried | `JobRetried` | The Event when a Job moved to the next Leader (IMPS-54). | — | — | — | OPI-2 |
| operationApplied | `OperationApplied` | The Event when the Server applied an Operation. | — | — | — | OPI-2 |
| operationFailed | `OperationFailed` | The Event when an Operation failed. | — | — | — | OPI-2 |
| operationUndone | `OperationUndone` | The Event when `undo` took back an Operation. | — | — | — | OPI-2 |
| boardWarning | `BoardWarning` | The Event of a problem with a Board which the Server worked around (example: `board.json` could not be read, and the Board started empty under a new file name). | — | — | — | OPI-2 |
| watchStarted | `WatchStarted` | The first line of a watch stream, which the Server writes with the name that the Server gave to the Watcher (IMPS-549). | — | — | — | OPI-2 |
| boardLoaded | `BoardLoaded` | The Event when the Server loaded a Board. | — | — | — | OPI-2 |
| boardRenamed | `BoardRenamed` | The Event when a Board got a new Board ID. | — | — | — | OPI-2 |
| boardArchived | `BoardArchived` | The Event when a Board was archived; as an error code, the reply when a call needs a Board which is archived (409, `next: call restore_board`). | — | — | — | OPI-2 |
| boardDeleted | `BoardDeleted` | The Event when a Board was deleted. | — | — | — | OPI-2 |
| boardUnloaded | `BoardUnloaded` | The Event when the Server unloaded a Board (FR-162). | — | — | — | OPI-2 |
| watchLost | `WatchLost` | The line which the client prints when a watch stream broke (FR-219). | — | — | — | OPI-2 |
| watchReplaced | `WatchReplaced` | The last line of a watch stream which a new stream of the same Watcher replaced (IMPS-302). | — | — | — | OPI-2 |
| dataVersionJson | `data-version.json` | The file which holds the version of the layout of the Data Root. | — | — | — | OPI-2 |
| migrationLock | `migration.lock` | The lock file of a running migration (IMPS-257). | — | — | — | OPI-2 |
| serverLog | `server.log` | The log file of the Events, emptied at each start. | — | — | — | OPI-2 |
| debugLog | `debug.log` | The debug log, as JSON lines (FR-287 to FR-292). | — | — | — | OPI-2 |
| aliasesJson | `aliases.json` | The file of the Board ID Redirects from old Board IDs. | — | — | — | OPI-2 |
| metaJson | `meta.json` | The file of the Board ID, the Board title, and the times of one Board. | — | — | — | OPI-2 |
| tokenTxt | `token.txt` | The file of the Token of one Board. | — | — | — | OPI-2 |
| boardJson | `board.json` | The file of the Elements of one Board. | — | — | — | OPI-2 |
| baselineJson | `baseline.json` | The file of the Baseline of one Board. | — | — | — | OPI-2 |
| sendsJson | `sends.json` | The file of the last 20 Sends of one Board. | — | — | — | OPI-2 |
| svgLinksJson | `svg-links.json` | The file of the Links (SVG) of one Board. | — | — | — | OPI-2 |
| invalidJson | `InvalidJson` | The error code when the body is not a JSON object. | — | — | — | OPI-2 |
| invalidText | `InvalidText` | The error code when the text is missing, blank, or too long. | — | — | — | OPI-2 |
| invalidAt | `InvalidAt` | The error code when `at` is not two numbers. | — | — | — | OPI-2 |
| invalidSignal | `InvalidSignal` | The error code when the Signal is not `reading`, `working`, `waiting`, or `none`. | — | — | — | OPI-2 |
| invalidScale | `InvalidScale` | The error code when a `scale` is not a number above 0 and at most the upper limit. | — | — | — | OPI-2 |
| invalidFormat | `InvalidFormat` | The error code when the `format` of an export is not `png` or `svg`. | — | — | — | OPI-2 |
| invalidLineHeight | `InvalidLineHeight` | The error code when a `lineHeight` is not a number from 1.0 to 3.0. | — | — | — | OPI-2 |
| invalidWatcherName | `InvalidWatcherName` | The error code when the wished name of a Watcher breaks the rule of Watcher names. | — | — | — | OPI-2 |
| invalidTitle | `InvalidTitle` | The error code when a Board title is missing, blank, or longer than 80 characters. | — | — | — | OPI-2 |
| invalidQuery | `InvalidQuery` | The error code when a number in the query of a request is not a whole number. | — | — | — | OPI-2 |
| badPageId | `BadPageId` | The error code when the Page ID is missing or wrong. | — | — | — | OPI-2 |
| invalidElements | `InvalidElements` | The error code when a `draw` list breaks a rule of 5.10.1. | — | — | — | OPI-2 |
| invalidChanges | `InvalidChanges` | The error code when an `edit` list breaks a rule of 5.10.2. | — | — | — | OPI-2 |
| invalidIds | `InvalidIds` | The error code when `delete` has no list of 1 to 2000 IDs and no `all: true`, or has both. | — | — | — | OPI-2 |
| invalidSource | `InvalidSource` | The error code when the Mermaid source is missing, blank, too long, or holds a part which FR-093a refuses. | — | — | — | OPI-2 |
| unknownItem | `UnknownItem` | The error code when an ID of `edit` or `delete` is not an Item on the Board. | — | — | — | OPI-2 |
| duplicateId | `DuplicateId` | The error code when a Skeleton ID of `draw` is already on the Board. | — | — | — | OPI-2 |
| itemBusy | `ItemBusy` | The error code when a Person is typing in an Item of `edit` or `delete`. | — | — | — | OPI-2 |
| confirmNeeded | `ConfirmNeeded` | The error code when a deletion asks for a Permission of the user (more than 20 Items, or a whole Board). | — | — | — | OPI-2 |
| nothingToUndo | `NothingToUndo` | The error code when `undo` finds no Operation left. | — | — | — | OPI-2 |
| undoConflict | `UndoConflict` | The error code when an Element of the last Operation changed after the Operation, and `undo` came without `force`. | — | — | — | OPI-2 |
| mermaidError | `MermaidError` | The error code when mermaid cannot read the source. | — | — | — | OPI-2 |
| mermaidUnsupported | `MermaidUnsupported` | The error code when the browser could not make a PNG of a Mermaid picture (FR-095). | — | — | — | OPI-2 |
| snapshotFailed | `SnapshotFailed` | The error code when the Server could not write the Snapshot file; the Operation did not happen (FR-106). | — | — | — | OPI-2 |
| badToken | `BadToken` | The error code when the Token is missing or wrong. | — | — | — | OPI-2 |
| badOrigin | `BadOrigin` | The error code when the request comes from another web site. | — | — | — | OPI-2 |
| notLocal | `NotLocal` | The error code when a Control API request comes from a browser or with a wrong Host. | — | — | — | OPI-2 |
| notFound | `NotFound` | The error code when the path, the method, or the file is unknown. | — | — | — | OPI-2 |
| unknownJob | `UnknownJob` | The error code when a Job result names a Job which does not run on the Page. | — | — | — | OPI-2 |
| tooLarge | `TooLarge` | The error code when the body is too large. | — | — | — | OPI-2 |
| badContentType | `BadContentType` | The error code when a POST comes without `application/json`. | — | — | — | OPI-2 |
| jobFailed | `JobFailed` | The error code when the Leader could not do the Job. | — | — | — | OPI-2 |
| noPage | `NoPage` | The error code when a Screenshot, `draw`, `edit`, or `mermaid` finds no open Page. | — | — | — | OPI-2 |
| stopping | `Stopping` | The error code when the Server is stopping. | — | — | — | OPI-2 |
| jobTimeout | `JobTimeout` | The error code when the Leader did not finish in time. | — | — | — | OPI-2 |
| internal | `Internal` | The error code when any other error. | — | — | — | OPI-2 |
| boardExists | `BoardExists` | The error code when `create_board` gets an ID which an existing Board, an archived Board, or a Board ID Redirect uses. | — | — | — | OPI-2 |
| boardStopped | `BoardStopped` | The error code when a Page asks for an Unloaded Board. | — | — | — | OPI-2 |
| folderMoveFailed | `FolderMoveFailed` | The error code when the Server could not move the Board Folder (archive or restore). | — | — | — | OPI-2 |
| importUnsupported | `ImportUnsupported` | The error code when the Leader cannot render an imported picture (422). | — | — | — | OPI-2 |
| invalidBoardId | `InvalidBoardId` | The error code when a Board ID breaks the rule of FR-201. | — | — | — | OPI-2 |
| invalidRegion | `InvalidRegion` | The error code when a Region is not a valid area. | — | — | — | OPI-2 |
| renameFailed | `RenameFailed` | The error code when the rename of a Board Folder failed 5 times; the Server took the Board ID Redirect back. | — | — | — | OPI-2 |
| tooManyBoards | `TooManyBoards` | The error code when a 51st stored Board is asked for. | — | — | — | OPI-2 |
| unknownFigure | `UnknownFigure` | The error code when a `figure` has no Items on the Board. | — | — | — | OPI-2 |
| unsupportedDataVersion | `UnsupportedDataVersion` | The error code when a stored file has a `v` above what the Server knows. | — | — | — | OPI-2 |
| unsafeExport | `UnsafeExport` | The error code when an export refuses an unsafe SVG and writes nothing (FR-297). | — | — | — | OPI-2 |
| fileExists | `FileExists` | The error code when the name of the file to write exists. | — | — | — | OPI-2 |
| invalidPage | `InvalidPage` | The error code when the `page` of a reply lies past the last page. | — | — | — | OPI-2 |
| noSent | `NoSent` | The error code when no Send exists for the asked time. | — | — | — | OPI-2 |
| noSuchBoard | `NoSuchBoard` | The error code when no Board has the named Board ID, also after the 30 days of a Board ID Redirect. | — | — | — | OPI-2 |
| waitTimeout | `WaitTimeout` | The error code when `client.js wait` finds no `ServerReady` or `ServerFailed` within `--timeout-ms` (exit code 1). | — | — | — | OPI-2 |
| clientError | `ClientError` | The error code when `client.js` gets no reply of `draw`, `edit`, or `mermaid` in time. | — | — | — | OPI-2 |
| noBoard | `NoBoard` | The error code when a tool call has no `board` and the session has no Current Board. | — | — | — | OPI-2 |
| serverOutdated | `ServerOutdated` | The error code when the version of the Control API of the running Server differs from the version which the plugin needs (IMPS-344). | — | — | — | OPI-2 |
| runningInOtherMode | `RunningInOtherMode` | The error code when a Server in the other mode (LAN or local) runs with a Loaded Board. | — | — | — | OPI-2 |
| lanSetupFailed | `LanSetupFailed` | The error code when the setup of LAN mode failed. | — | — | — | OPI-2 |
| unknownTool | `UnknownTool` | The error code when the MCP Server has no tool of the name. | — | — | — | OPI-2 |
| noServer | `NoServer` | The error code when nothing listens on the port of the Control API. | — | — | — | OPI-2 |
| invalidArguments | `InvalidArguments` | The error code when a tool input breaks the schema; the reply names the first wrong field (FR-141). | — | — | — | OPI-2 |
| invalidConfig | `InvalidConfig` | The error code when a flag of `server.js` is out of range (exit code 2). | — | — | — | OPI-2 |
| certMissing | `CertMissing` | The error code when LAN mode finds no certificate (exit code 3). | — | — | — | OPI-2 |
| portInUse | `PortInUse` | The error code when another program uses a port of the Server (exit code 4). | — | — | — | OPI-2 |
| migrationFailed | `MigrationFailed` | The error code when the migration of the Data Root failed (exit code 7). | — | — | — | OPI-2 |
| overlaps | `overlaps` | The IDs of the Items which a new Item overlaps. | — | — | — | OPI-2 |
| join | `join` | In the message `hello`, the list of the LAN addresses for the dialog Join, with one Board URL per address. | — | — | — | OPI-2 |
| pageTooltips | `GET /page/tooltips.json` | The request with which a Page reads the tooltips of the Page. | — | — | — | OPI-2 |
| ca | `ca` | In the output of `setup.js --check`, the mark that the CA of LAN mode exists. | — | — | — | OPI-2 |
| madeCa | `madeCa` | In the output of `setup.js --lan`, the mark that the run made a new CA. | — | — | — | OPI-2 |
| caPath | `caPath` | In the output of `setup.js --lan`, the path of the CA certificate. | — | — | — | OPI-2 |
| namedAddresses | `namedAddresses` | In the output of `setup.js --lan`, the LAN addresses which the new certificate names. | — | — | — | OPI-2 |
<!-- generated:glossary:end -->

### 1.12 Notation

| ID | Notation |
| --- | -------- |
| NTN-1 | The spec aligns requirement strength with RFC 2119. Unlike RFC 8174, the lower-case `shall`, `should`, and `may` in requirement sentences also carry the RFC 2119 meanings. SHALL and MUST mean "required". SHOULD means "recommended". MAY means "allowed". |
| NTN-2 | English is the source of truth of the spec, the changelog, and the text for each language in JSON. The Japanese labels of the glossary are translations. |
| NTN-3 | The spec uses plain English. Sentences are short. Words are common. Each term has one meaning (see 1.11). |
| NTN-4 | Ruling IDs (`R-xxx`, see A.4) refer to the rulings of the owner in the design Q&A of the whiteboard team. R-001 to R-018 are the rulings of 2026-10-30. The change table of 0.3.1 and later requirements also name the rulings R-011 to R-016 of 2026-10-31; a reference to one of the rulings of 2026-10-31 always carries the words "ruling of 2026-10-31". |
| NTN-5 | IDs from the earlier template keep the earlier form (example: `FR-001`, `C-1`, `G-1`, `B-1`, `L-1`, `SC-001`, `UAT-01`, `ADR-000`). Each new ID has the form `PREFIX-number` with no leading zeros, and the number of a new ID is above the numbers of the earlier IDs of the same prefix (example: `IMPS-2` after `IMPS-527`). |
| NTN-6 | Besides the comment kinds of the NDD review standard (`Why:`, `Spec:`, `Summary:`, `Temporary:`, `Unimplemented:`, `Provisional:`, and the R7 comments `@purity`, `Section:`, and `Consistency:`), the code uses the extra kinds in `extraKinds` of `tools/comment-lint/comment-lint.config.json`: `eslint-directive`, `ts-directive`, and `spdx`. A comment of two or more lines writes the kind on the first line with content (for JSDoc, the line after `/**`). |
| NTN-7 | A place or a size on the Board uses the scene unit of Excalidraw. At a zoom of 100%, one scene unit shows as one CSS pixel. The spec writes `px` for the scene unit when a sentence is about a place or a size on the Board. |
| NTN-8 | The terms of the spec reside in `docs/data/glossary.json`, as the rows `terms[]` of ANMS v0.36 (earlier the first requirement on the terms file; R-251, R-286). |

## Chapter 2. Use Cases

The actors are the user (the person who talks with Claude Code in the Claude Code chat), a Person (a human who writes on the Board; the user can be a Person too), and the requester (the user in the chat or a Person on the Board). 1.11 defines the system, and the Agent is outside the system. The Agent is a supporting actor: where a step, a rejection, or a postcondition says that the system tells, asks, answers, draws, or records a decision of the user, the system tells the Agent to do the action, and the Agent does the action.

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
3. The system tells the user that anyone with the link can see and change the Board.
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
| postcondition | The system has recorded the decision of the user: after a Permission, the system has deleted the Board Folder; after a refusal, the Board stays. |

**steps**

1. The user names the Board to delete.
2. The system asks the user in the Claude Code chat for a Permission.
3. The user gives or refuses the Permission in the Claude Code chat.
4. The system tells the user whether the Board is deleted.

**rejection**

- RJ1 (step 1) If the request to delete comes as a Board text, the system keeps the Board and asks the user to ask in the Claude Code chat.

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

- RJ1 (step 1) If the deletion covers more than 20 Items, the system deletes nothing, tells the user the number of Items in the Claude Code chat, and asks the user for a Permission.

#### UC-16 Decide on a large deletion (ConfirmDeletion)

| Field | Content |
| -- | ---- |
| intent | The user decides whether a large deletion runs. traces: UCF-1 |
| trigger | When the system asks the user for a Permission for a large deletion |
| precondition | The postcondition of UC-15.RJ1 holds. |
| postcondition | The system has recorded the decision of the user: after a Permission, the Board has lost the Items; after a refusal, the Items stay. |

**steps**

1. The user gives or refuses the Permission in the Claude Code chat.
2. The system tells the user the number of deleted Items, or that the Items stay.

**rejection**

- RJ1 (step 1) If the agreement comes as a Board text, the system deletes nothing and asks the user in the Claude Code chat again.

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
- RJ2 (step 1) If a Person changed an Element of the last Operation after the Operation, the system shows the user the changed Items and asks the user in the Claude Code chat for a Permission.

#### UC-18 Decide on an undo over a change of a Person (ConfirmForcedUndo)

| Field | Content |
| -- | ---- |
| intent | The user decides whether an undo runs over the change of a Person. traces: UCF-2 |
| trigger | When the system asks the user for a Permission for an undo over the change of a Person |
| precondition | The postcondition of UC-17.RJ2 holds. |
| postcondition | The system has recorded the decision of the user: after a Permission, the Board holds the state before the last Operation of Claude; after a refusal, the Board stays. |

**steps**

1. The user gives or refuses the Permission in the Claude Code chat.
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
3. The system shows the Person the number of lines which the next Send will have.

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

traces: GL-9

```mermaid
sequenceDiagram
    actor R as Requester
    participant S as System
    actor U as User
    R->>S: UC-15 Delete items
    Note over S,U: Wait for the Permission of the user in the Claude Code chat
    U->>S: UC-16 Decide on a large deletion
```

#### UCF-2 Undo over a change of a Person

traces: GL-9

```mermaid
sequenceDiagram
    actor R as Requester
    participant S as System
    actor U as User
    R->>S: UC-17 Take back the last change of Claude
    Note over S,U: Wait for the Permission of the user in the Claude Code chat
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

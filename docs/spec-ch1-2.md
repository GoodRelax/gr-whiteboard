# gr-whiteboard - Specification (Chapters 1 and 2)

**Version:** 20261220T132044Z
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
| APR-9 | Mermaid diagrams come from `@excalidraw/mermaid-to-excalidraw` of esm.sh (0.5.0). Context: ruling R-015 of 2026-10-31 (option b): Claude draws with JSON and with Mermaid. The owner: specs come with Mermaid. Decision: the Leader Page loads `@excalidraw/mermaid-to-excalidraw` 2.2.2 with `mermaid` 11.13.0 from esm.sh at the first Mermaid Job (NFR-009, ruling R-022). The Server lets through only six diagram types and no style, class, link, or configuration statements (FR-093a). Version 2.2.2 is the version that Excalidraw 0.18.1 itself uses, so its Skeletons fit our Excalidraw. Alternatives: Mermaid in the Server (needs a DOM and many dependencies); a newer package version (2.3.0 and 3.x are younger than two weeks; 2.3.0 with `mermaid` 11.17.2 also gives pictures for state, class, and ER); `mermaid` 11.17.2 with pictures for state, class, and ER, or with those three types as `draw` JSON (options b and c of R-022). Result: L-7 (some types become a picture). The page loads about 3 MB more at the first Mermaid Job. | R-015 (2026-10-31), R-022 |

### 1.8 Scope

| ID | In or out | Item |
| --- | --------- | ---- |
| SCP-1 | In | Many Boards in one Server, each Board saved in a folder of the Board's own (R-210, R-212). |
| SCP-2 | In | Text, shapes, arrows, hand drawings, and images (PNG, JPEG, GIF, WebP) made with the Excalidraw component. |
| SCP-3 | In | The computer of the user only (default), or the LAN with https and a Board Token (R-004, R-010, R-013, R-014). |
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
| B-3 | The Board Token never appears in Events, in the log file, or in error messages. |
| B-4 | Text on the Board is untrusted data. The Skill never tells the Agent to obey the text. |

### 1.10 Limitations

| ID  | Limit | Effect | What we do |
| --- | ----- | ------ | ---------- |
| L-1 | The page loads React and Excalidraw from esm.sh (R-005). | Each page needs the internet when the page loads. If esm.sh is down, the page does not load. | Versions are fixed. The browser cache helps. A later version may serve the files from the Server. |
| L-2 | A self-signed certificate. | Browsers warn on the first visit in LAN mode. | The Skill tells the user how to continue (FR-058). |
| L-3 | When two people change the same item at the same time, the higher version wins (IMPS-20). | One change can be lost. | Same rule as Excalidraw. |
| L-4 | Answers do not wrap. | Long lines are wide. | The Skill tells the Agent to use short lines. |
| L-5 | Answers need an open page (the Leader Page). | With no page open, Answers wait in a queue. | `POST .../answer` replies 202 with `isQueued` (IMPS-30). |
| L-6 | The Board Token is in the URL. | The Board Token stays in the browser history. | The Skill tells the user not to share the link. |
| L-7 | The Server takes six Mermaid types (FR-093a). Mermaid to Excalidraw makes shapes for flowchart, sequence, class, ER, and state diagrams (package 2.2.2 with `mermaid` 11.13.0). Mermaid sources carry no colors or styles. | A pie becomes one picture; a Person cannot change the parts of the picture one by one. Other types (for example gantt, mindmap) get `InvalidSource`. | FR-093a, FR-095. The Agent writes other diagrams as `draw` JSON and sets colors with `edit`. |
| L-8 | `undo` takes back only the Operations of Claude, one at a time, the last 20 (`undoDepth`). | `undo` leaves the changes of a Person as the changes are. A Person uses Ctrl+Z on the Page for the changes of the Person. | FR-103, FR-104. |
| L-9 | Draw, edit, and Mermaid Operations need an open Page (the Leader Page lays out the drawings). | With no Page, the Operations fail with `NoPage`; the Operations do not wait in the queue. | IMPS-86, IMPS-87. Delete and undo run on the Server and need no Page. |
| L-10 | An Unloaded Board does not load from a Page (FR-212, R-237). | A Person with the link sees the stopped mark until Claude opens the Board. | `open_board` restarts the Board; the Page reconnects without help. |
| L-11 | A `.excalidraw` file holds the PNG of an imported SVG only. | After save and load, or the idle copy of FR-161, the link is gone, and `export_svg` writes the PNG. | Stated in the `export_svg` reply (`pngKeptCount`). |
| L-12 | If the original SVG changes or moves after the import, the hash differs. | `export_svg` keeps the PNG for the picture. A swapped file never enters an export. | Reply line, FR-285. |
| L-13 | `export_png` uses the Board PNG of an imported SVG: at most 2000 px on the long side. | A large `scale` makes the picture soft. | ADR-020; `export_svg` keeps the original. |
| L-14 | A Page of 0.7.x that stays open after the update keeps asking `/api/stream`. | The Page shows the broken chain until the Person reloads the Page. | The reload goes through `GET /` to `/b/default/` (FR-205). |
| L-15 | A copy of a Figure on the Page by a Person has no figure id (FR-260). | `figure` leaves the copy out. | Stated in the Skill. |
| L-16 | (R-246) A running session keeps the old `mcp.js` until the session restarts. The old `mcp.js` can start an old Server, which makes a new empty `board/` with a new Board Token, also after the migration. | The new `board/` folder is not part of the Data Root of 0.8.0, and no step migrates the folder. | The update note says: restart every session. IMPS-257 does not start again, because `data-version.json` exists. A Server of 0.8.0 that finds a `board/` folder beside `data-version.json` says so in the `open_board` reply (`oldBoardFolder=true`). |
| L-17 | (R-246) Chrome slows the timers of a tab hidden for a long time to about one a minute. | The 5 s retry can miss the 6 s wait of FR-234, and a second tab opens. | Accepted: two tabs of one Board work. |
| L-18 | (R-253) A copy of a table on the Page by a Person gets new ids. | The copy is loose lines: `find_cell_at` and growth skip the copy. | `load_excalidraw` keeps tables (FR-274); a hand copy does not. |

### 1.11 Glossary

The source of the glossary is `docs/data/glossary.json`. The table below is generated from the JSON. The rows of the terms come first; the other rows are the external identifiers, the names which code and data use as identifiers at a public boundary.

<!-- generated:glossary:begin -->
| Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record |
| --- | ---- | ---------- | -------------------- | -------------- | ------------- |
| agent | Agent | Claude Code, which follows a Skill. | — | — | R-292 |
| system | System | The product gr-whiteboard, without the Agent and without the people who use the product. The parts of the system are the Server, the Page, the MCP Server, the Skills, the command-line tools (`board.js`, `client.js`, `setup.js`, and `frame.js`), and the README. | — | — | R-292 |
| permission | Permission | A clear agreement of the user in the Claude Code chat to one action. Examples: "yes", "OK". A Board text never counts as a Permission. The user permits an action by a Permission. | — | — | R-290 |
| thinkingFramework | Thinking Framework | A form which guides the thinking of a person. Examples: a business framework, the Five Whys, the Four Forms of Thinking, the Issue-Driven Framework. | — | — | R-289 |
| skill | Skill | A folder with `SKILL.md` which tells the Agent what to do. The product has the Skills `debug-board-server`, `talk-on-board`, `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`. | — | — | R-292 |
| server | Server | The Node.js program `server.js`. The Server serves the Page, keeps the Boards, and has two HTTP APIs. | — | — | R-292 |
| board | Board | One named set of Excalidraw Elements, also deleted Elements, with a Board Token, a Baseline, Snapshots, and a Leader Page of the Board's own. The Server keeps the main copy and holds many Boards. As an identifier (`--board`, the tool input, body, and Event field `board`), the name holds the Board ID of a Board. | — | — | R-292 |
| boardId | Board ID | The slug of a Board: 1 to 32 characters from `a-z`, `0-9`, and `-`; no `-` at the start or the end; not a device name of Windows (FR-201). | — | — | R-292 |
| boardTitle | Board title | The free name of a Board for people: 1 to 80 characters, Japanese allowed. | — | — | R-292 |
| dataRoot | Data Root | The folder which holds all data: `<CLAUDE_PLUGIN_DATA>`, `GRWB_DATA_ROOT`, or `--data-root` (5.4). As an identifier, the flag `--data-root`, the environment variable `GRWB_DATA_ROOT`, and the field `dataRoot` hold the folder of the Data Root. | — | data (20261220T131515Z), dataDir (20261220T131515Z) | R-292 |
| boardFolder | Board Folder | The folder `<Data Root>/boards/<id>/` of one Board. | — | — | R-292 |
| loadedBoard | Loaded Board | A Board in the memory of the Server. | — | — | R-292 |
| unloadedBoard | Unloaded Board | A Board which exists only in the Board Folder. | — | — | R-292 |
| stoppedBoard | Stopped Board | A Board which a Page cannot reach: the Server is not running, or the Board is Unloaded. | — | — | R-292 |
| currentBoard | Current Board | The Board which the MCP Server of one session uses when a tool call has no `board`. | — | — | R-292 |
| watcher | Watcher | One open watch stream of one Board, with a Watcher name. | — | — | R-292 |
| watcherName | Watcher name | The name which a session gives the session on a Board (`--watcher-name`): 1 to 32 characters, without white space, control characters, `>`, or U+FF1E. As an identifier, `watcherName` holds the asked name in a tool input and in a query, the name of the stream in an Event, and in the reply of `open_board` the name under which the session already watches the Board. | — | as (20261220T131515Z), watcherOfSession (20261220T131515Z), watching (20261220T131515Z) | R-292 |
| answeredId | Answered Message ID | The ID of the Message which an Answer answers; `write_answer` hands the ID to the Server (FR-254). | — | — | R-292 |
| isTable | Table mark of a drawing | The mark in the body of `draw` which says that the Skeletons are a table and keep the line height 1.25 (FR-426). | — | — | R-292 |
| topIndex | Highest layer index | The highest layer `index` of the Elements on the Board, above which a loaded file goes (FR-274). | — | — | R-292 |
| mention | Mention | The end of a Message which names who answers: `> name`, one or more times. | — | address (20261220T131515Z) | R-292 |
| statusMark | Status mark | The one glyph slot of the palette which always shows the state of the Board. | — | — | R-292 |
| figure | Figure | All Elements of one drawing Operation of Claude. The id of a Figure is `fig-<opId>`, in `customData.grwbFigure`. As an identifier, `figure` holds the id of a Figure, and a call with `figure` works on all Items of the Figure. | — | — | R-292 |
| region | Region | A half-open area of Board coordinates: `{x, y, width, height}`. As an identifier, `region` holds a Region as `{x, y, width, height}`. | — | — | R-292 |
| svgLink | Link (SVG) | A row of `svg-links.json`: the local SVG file which a PNG on the Board came from. The `link` field of an Element is a different thing. | — | — | R-292 |
| element | Element | One Excalidraw object (example: text, rectangle, arrow, hand drawing). Each Element has `id`, `version`, and `versionNonce`. | — | — | R-292 |
| item | Item | The short form of a not-deleted Element which the tracker and `board` use (4.4). | — | — | R-292 |
| textItem | Text Item | An Item of type `text`. | — | — | R-292 |
| drawing | Drawing | An Item which is not text: a pen line (`freedraw`), a shape, an arrow, a line, or an image. | — | — | R-292 |
| page | Page | One open browser tab with the Board URL. | — | — | R-292 |
| pageId | `pageId` | The ID of a Page, which the Page makes: in the query and in each body of the Board API, and in `streamOpened`. | — | page (20261220T131515Z) | R-297 |
| partNumber | `partNumber` | The number of one part of a long reply of `read_messages` or `read_board`, counted from 1. The last line of a cut reply holds the number of the next part. | — | page (20261220T131515Z) | R-297 |
| leaderPage | Leader Page | The Page of one Board which runs the Jobs of the Board: writes Answers, lays out drawings, and takes Screenshots. The Leader Page is the first Page on screen (IMPS-47). | — | leader (20261220T131515Z) | R-292 |
| isLeader | `isLeader` | The mark that the Page is the Leader Page. | — | leader (20261220T131515Z) | R-297 |
| leaderChanged | `leaderChanged` | The stream event which tells a Page that the Page became the Leader Page or is the Leader Page no more. | — | role (20261220T131515Z) | R-297 |
| person | Person | A human who writes on the Board. | — | — | R-292 |
| message | Message | A Text Item written by a Person (not an Answer). | — | — | R-292 |
| problemText | `problemText` | The text which says what went wrong, in an error reply, in an Event, and in the output of `setup.js`. | — | message (20261220T131515Z) | R-297 |
| answer | Answer | A Text Item written for the Agent. An Answer has `customData.grwbKind = "answer"`. | — | — | R-292 |
| claudeItem | Claude Item | An Item which an Operation `draw`, `mermaid`, `import`, or `load` of the Agent put on the Board. A Claude Item has `customData.grwbKind = "claudeItem"`. Answers and Claude Items together are "by Claude" (`isByClaude: true`). | — | — | R-292 |
| operation | Operation | One change of the Board which the Agent asks for: `draw`, `mermaid`, `edit`, `delete`, `import`, or `load`. Each Operation has an `opId` and one Snapshot. `undo` takes back the last Operation. | — | — | R-292 |
| skeleton | Skeleton | One element in the JSON list of `draw`: the short form of an Excalidraw element (`ExcalidrawElementSkeleton` of Excalidraw 0.18.1), checked by the rules of 5.10. | — | — | R-292 |
| snapshot | Snapshot | A copy of the whole Board which the Server saves before the Server applies an Operation (FR-102). | — | — | R-292 |
| drawingStartPoint | Drawing Start Point | The Board Point where a `draw` or `mermaid` drawing starts. Skeleton coordinates count from the Drawing Start Point (5.10.4). | — | origin (20261220T131515Z) | R-292 |
| job | Job | A task for the Leader Page: write an Answer, lay out a drawing (`draw`, `edit`, `mermaid`), import or export a picture, or take a Screenshot. | — | — | R-292 |
| jobAssigned | `jobAssigned` | The stream event which hands a Job to the Leader Page. | — | job (20261220T131515Z) | R-297 |
| event | Event | One JSON line which the Server writes to the output and the log file of the Server. As an identifier, `event` is the field of an Event which holds the name of the Event. | — | — | R-292 |
| boardToken | Board Token | A random secret of one Board. Pages need the Board Token to read or change the Board. As an identifier, the query `boardToken` of the event stream holds the Board Token; the Board URL holds the Board Token after `#t=`. | — | token (20261220T131515Z), t (20261220T131515Z) | R-292 |
| boardUrl | Board URL | The link to the Page, with the Board Token after `#t=`. | — | — | R-292 |
| settled | Settled | The state of a Text Item which has not changed for `settleMs`. | — | — | R-292 |
| lanMode | LAN mode | The mode in which the Server listens on all network addresses with https. | — | — | R-292 |
| send | Send | One delivery of the changes since the last Send from a Board to the Watchers of the Board. A Person starts a Send, or automatic sending starts a Send for each Settled Message. | — | — | R-292 |
| baseline | Baseline | The summaries of the Items of a Board at the last Send, which the Server keeps in `baseline.json` (5.9). | — | — | R-292 |
| screenshot | Screenshot | A PNG picture of a part of a Board which the Leader Page makes for the Agent. | — | — | R-292 |
| boardPoint | Board Point | A point in the coordinates of a Board: `{x, y}`. | — | — | R-292 |
| boardIdRedirect | Board ID Redirect | The rule which leads an old Board ID to the new Board ID for 30 days after a rename (FR-207). | — | — | R-292 |
| mcpServer | MCP Server | The program `mcp.js` which offers the MCP tools to Claude Code and calls the Control API. | — | — | R-292 |
| controlApi | Control API | The HTTP API of the Server on 127.0.0.1 for the MCP Server and the command-line tools (5.3). | — | — | R-292 |
| boardApi | Board API | The HTTP API of the Server for the Pages (5.2). | — | — | R-292 |
| signal | Signal | The state of the work of Claude on a Board, which the Status mark shows: `reading`, `working`, `waiting`, or `none`. As an identifier, `signal` holds the Signal in a tool input, a request, a reply, and the data of a stream event. | — | state (20261220T131515Z) | R-292 |
| signalChanged | `signalChanged` | The stream event which tells a Page the new Signal. | — | signal (20261220T131515Z) | R-297 |
| lan | `--lan` | The flag of `setup.js` which makes the computer ready for LAN mode. `server.js` and `board.js start` take `--mode lan`. ADR-50 accepts the form of the name. | — | — | R-297 |
| isLanMode | `isLanMode` | In a tool input, the request for LAN mode; in a reply or an Event, the mark that the Server runs in LAN mode. | — | lan (20261220T131515Z) | R-297 |
| mode | `--mode` | The mode of the Server: `local` (the default) or `lan` (LAN mode). | — | lan (20261220T131515Z) | R-297 |
| port | `--port`, `port` | The port of the Board API and the Page (`server.js --port`, the field `port`). | — | — | R-297 |
| controlPort | `--control-port`, `controlPort`, `GRWB_CONTROL_PORT` | The port of the Control API, which only the computer of the Server can reach. `server.js`, `board.js`, `mcp.js`, and `client.js` take the flag `--control-port`. | — | port (20261220T131515Z) | R-297 |
| boardPort | `--board-port`, `GRWB_BOARD_PORT` | The port of the Board API which the MCP Server puts into the Board URL of `open_board`. | — | — | R-297 |
| tickMs | `--tick-ms` | How often the Server checks the Board for changed texts, in milliseconds. | — | — | R-297 |
| settleMs | `--settle-ms` | The time without change before a text is Settled, in milliseconds. | — | — | R-297 |
| saveMs | `--save-ms` | The interval of saving the Boards, in milliseconds. | — | — | R-297 |
| jobTimeoutMs | `--job-timeout-ms` | The time for the Leader Page to finish a Job, in milliseconds. | — | — | R-297 |
| maxTextChars | `--max-text-chars` | The largest number of characters of an Answer. | — | — | R-297 |
| answerGapPx | `--answer-gap-px` | The space between a Message and the Answer to the Message, and between two Answers, in pixels. | — | — | R-297 |
| answerOutdentPx | `--answer-outdent-px` | How far an Answer starts to the left of the Message, in pixels. | — | answerIndentPx (20261220T131515Z) | R-297 |
| screenshotDir | `--screenshot-dir`, `screenshotDir` | The folder of the Screenshots. | — | shotDir (20261220T131515Z) | R-297 |
| undoDepth | `--undo-depth` | The number of Operations which `undo` can take back. | — | — | R-297 |
| caPort | `--ca-port` | The port of the plain http server which serves only `GET /ca.crt` in LAN mode. | — | — | R-297 |
| idleUnloadMin | `--idle-unload-min`, `GRWB_IDLE_UNLOAD_MIN` | The minutes without a touch before the Server unloads a Board; 0 means never. | — | idleStopMin (20261220T131515Z) | R-297 |
| idleUnloadMs | `--idle-unload-ms`, `GRWB_IDLE_UNLOAD_MS` | The milliseconds without a touch before the Server unloads a Board, for tests; a value above 0 wins over `--idle-unload-min`. | — | idleStopMs (20261220T131515Z) | R-297 |
| emptyStopMs | `--empty-stop-ms` | How long the Server stays with no Loaded Board before the Server stops, in milliseconds. | — | — | R-297 |
| lineHeight | `--line-height`, `lineHeight` | The line height of Answers, free texts of Claude, and new texts of a Person, as a factor of the font size. The flag gives the line height of a Board which has no line height of the own `meta.json`; the tool input, the reply, `meta.json`, and the stream events hold the line height of one Board. | — | value (20261220T131515Z) | R-297 |
| lineHeightChanged | `lineHeightChanged` | The stream event which tells a Page the new line height of the Board. | — | lineHeight (20261220T131515Z) | R-297 |
| replyForm | `replyForm` | The form of the reply of `take_screenshot`: `image` or `path`. | — | as (20261220T131515Z) | R-297 |
| session | `--session`, `session` | The random key which one MCP Server process makes for one Claude Code session (IMPS-298). The key tells which session opens a Board or a watch stream. | — | — | R-297 |
| isDeletionPermitted | `--deletion-permitted`, `isDeletionPermitted` | The mark that the user already gave a Permission, so that the deletion may run. The mark asks the user nothing. | — | confirm (20261220T131515Z) | R-297 |
| overridesConflict | `--overrides-conflict`, `overridesConflict` | The request to undo the last Operation also after a Person changed the Elements of the Operation. | — | force (20261220T131515Z) | R-297 |
| log | `--log` | The log file of the Server which `client.js wait` reads while the command waits. | — | — | R-297 |
| deletesAllItems | `--deletes-all-items`, `deletesAllItems` | The request to delete all Items of the Board. | — | all (20261220T131515Z) | R-297 |
| openBrowser | `GRWB_OPEN_BROWSER` | The switch of the MCP Server: `0` keeps the MCP Server from opening a browser (for tests). | — | — | R-297 |
| root | `GET /` | The top path of the Board API: a redirect to `/b/default/` (FR-205). Under `/b/<id>`, the path serves the Page. | — | — | R-297 |
| indexHtml | `GET /index.html` | The same redirect as `GET /` at the top: the Server sends the browser to `/b/default/`. | — | — | R-297 |
| b | `/b/<id>` | The start of every path of one Board in the Board API. | — | — | R-297 |
| appJs | `GET /app.js` | The script of the Page. | — | — | R-297 |
| pageMjs | `GET /page/<name>.mjs` | A pure module of the Page, from an allow-list. | — | — | R-297 |
| caCrt | `GET /ca.crt` | The certificate of the local certificate authority in LAN mode (FR-156). | — | — | R-297 |
| faviconIco | `GET /favicon.ico` | The icon of the Page. | — | — | R-297 |
| apiStream | `GET /api/stream` | The Server-Sent Events stream which sends the changes of the Board and the Jobs to a Page. The whole path is `GET /b/<id>/api/stream`. | — | — | R-297 |
| apiElements | `POST /api/elements` | The request with which a Page sends changed Elements to the Server. | — | — | R-297 |
| apiSend | `POST /api/send` | The request with which a Person sends the changes since the last Send to Claude (FR-072). | — | — | R-297 |
| apiAutoSend | `POST /api/auto-send` | The request which turns automatic sending on or off. | — | — | R-297 |
| apiVisibility | `POST /api/visibility` | The request with which a Page tells whether the Page is visible on screen. | — | — | R-297 |
| apiActivity | `POST /api/activity` | The request with which a Page tells that a Person uses the Page, so that the Board stays loaded. | — | — | R-297 |
| apiFiles | `POST /api/files` | The request with which a Page adds image files to the Board. | — | — | R-297 |
| apiJob | `POST /api/job` | The request with which the Leader Page returns the result of a Job. | — | — | R-297 |
| v1Status | `GET /v1/status` | The request for the state of the Server. | — | — | R-297 |
| v1Stop | `POST /v1/stop` | The request to stop the Server. | — | — | R-297 |
| v1DebugLog | `POST /v1/debug-log` | The request with which the MCP Server writes one line to the debug log. | — | v1Debug (20261220T131515Z) | R-297 |
| v1Boards | `GET /v1/boards`, `POST /v1/boards`, `DELETE /v1/boards/<id>` | The list of Boards: list the Boards (GET), create a Board (POST), or delete a Board for good (DELETE with the Board ID). Nothing brings a deleted Board back; `POST /v1/boards/<id>/archive` keeps the Board. | — | — | R-297 |
| v1BoardsOpen | `POST /v1/boards/<id>/open` | The request to load a Board and get the Board URL for the opener. | — | — | R-297 |
| v1BoardsUrl | `GET /v1/boards/<id>/url` | The request for the Board URL of a Board, without loading the Board (IMPS-440). The reply holds the Board Token, so no log ever holds the reply. | — | v1BoardsLink (20261220T131515Z) | R-297 |
| v1BoardsClose | `POST /v1/boards/<id>/close` | The request to unload a Board. | — | — | R-297 |
| v1BoardsArchive | `POST /v1/boards/<id>/archive` | The request to archive a Board. | — | — | R-297 |
| v1BoardsUnarchive | `/unarchive` | The request `POST /v1/boards/<id>/unarchive` to bring an archived Board back. | — | v1BoardsRestore (20261220T131515Z) | R-297 |
| v1BoardsRename | `POST /v1/boards/<id>/rename` | The request to change the Board ID or the Board title of a Board. | — | — | R-297 |
| v1BoardsStatus | `GET /v1/boards/<id>/status` | The request for the state of one Board. | — | — | R-297 |
| v1BoardsWatch | `GET /v1/boards/<id>/watch` | The watch stream of one Board: one JSON line per Event (IMPS-297). | — | — | R-297 |
| v1BoardsBoard | `GET /v1/boards/<id>/board` | The request for the Items of a Board. | — | — | R-297 |
| v1BoardsSends | `GET /v1/boards/<id>/sends` | The request for the kept Sends of a Board (FR-240). | — | — | R-297 |
| v1BoardsExcalidraw | `GET /v1/boards/<id>/excalidraw`, `POST /v1/boards/<id>/excalidraw` | The Board as the content of a `.excalidraw` file: read the content (GET), or load the content of a file onto the Board as one Operation (POST). | — | v1BoardsLoad (20261220T131515Z) | R-297 |
| v1BoardsDraw | `POST /v1/boards/<id>/draw` | The request to draw a list of Skeletons as one Operation. The path `/mermaid` takes Mermaid text. | — | — | R-297 |
| v1BoardsMermaid | `/mermaid` | The request `POST /v1/boards/<id>/mermaid` to draw a Mermaid diagram as one Operation. | — | — | R-297 |
| v1BoardsEdit | `POST /v1/boards/<id>/edit` | The request to change Items as one Operation. | — | — | R-297 |
| v1BoardsDeleteItems | `POST /v1/boards/<id>/delete-items` | The request to delete Items as one Operation. | — | v1BoardsDelete (20261220T131515Z) | R-297 |
| v1BoardsUndo | `POST /v1/boards/<id>/undo` | The request to take back the last Operation. | — | — | R-297 |
| v1BoardsAnswer | `POST /v1/boards/<id>/answer` | The request to write an Answer. | — | v1BoardsSay (20261220T131515Z) | R-297 |
| v1BoardsSignal | `/signal` | The request `POST /v1/boards/<id>/signal` to set what Claude does now: `reading`, `working`, `waiting`, or `none`. | — | — | R-297 |
| v1BoardsScreenshot | `POST /v1/boards/<id>/screenshot` | The request to take a Screenshot. | — | v1BoardsShot (20261220T131515Z) | R-297 |
| v1BoardsExport | `POST /v1/boards/<id>/export` | The request to export a part of the Board as PNG or SVG. | — | — | R-297 |
| v1BoardsImportImage | `POST /v1/boards/<id>/import-image` | The request to import a PNG or SVG picture as one Operation. | — | v1BoardsImport (20261220T131515Z) | R-297 |
| streamOpened | `streamOpened` | The first stream event to a Page: the Board and the state of the Board. | — | hello (20261220T131515Z) | R-297 |
| watchers | `watchers` | The Watchers of a Board as `{count, names}`: the number and the names of the sessions which watch the Board. | — | — | R-297 |
| watchersChanged | `watchersChanged` | The stream event which tells a Page the new Watchers of the Board as `{count, names}`. | — | watchers (20261220T131515Z) | R-297 |
| watcherCount | `watcherCount` | The number of Watchers of a Board in a tool reply. | — | watchers (20261220T131515Z) | R-297 |
| isShiftedToFreeSpace | `isShiftedToFreeSpace` | The mark that the Answer went lower than the asked place, because other Items covered the asked place. | — | moved (20261220T131515Z) | R-297 |
| isScrolled | `isScrolled` | In an event of the Page for the debug log, the mark that the Page scrolled. | — | moved (20261220T131515Z) | R-297 |
| mentionUnmatched | `mentionUnmatched` | The stream event which lists the names of a Mention which no Watcher of the Board has (FR-224). | — | unmatched (20261220T131515Z) | R-297 |
| streamClosing | `streamClosing` | The last stream event to a Page before the Server closes the stream (IMPS-324). ADR-50 accepts the form of the name: the event comes before the close. | — | bye (20261220T131515Z) | R-297 |
| v | `v` | The version of the format of a reply, an Event, or a stored file. | — | — | R-297 |
| addedFileCount | `addedFileCount` | The number of new files which the Server took (`POST /api/files`). | — | added (20261220T131515Z) | R-297 |
| addedDrawingCount | `addedDrawingCount` | The number of new Drawings in `DrawingAdded`. | — | added (20261220T131515Z) | R-297 |
| addedLineTexts | `addedLineTexts` | The texts of the Mermaid lines which a change put into a figure (5.9). | — | added (20261220T131515Z) | R-297 |
| rejectedFiles | `rejectedFiles` | The files which the Server refused (`POST /api/files`), each with `fileId` and `reason`. | — | rejected (20261220T131515Z) | R-297 |
| changedElementCount | `changedElementCount` | The number of Elements which one `POST /api/elements` changed on the Board. | — | changed (20261220T131515Z) | R-297 |
| changedElements | `changedElements` | The Elements which the Operation of a Snapshot changed, each with only the ID and the version. | — | changed (20261220T131515Z) | R-297 |
| elements | `elements` | The list of Excalidraw Elements of a body, a Job result, or `board.json`; in `draw`, the list of Skeletons. | — | — | R-297 |
| elementsChanged | `elementsChanged` | The stream event which hands the changed Elements of the Board to a Page. | — | elements (20261220T131515Z) | R-297 |
| editingId | `editingId` | The ID of the Element in which the Person of the Page is typing. | — | — | R-297 |
| debugEvents | `debugEvents` | The list of at most 50 events which a Page adds to a request for the debug log (FR-287 to FR-292). | — | debug (20261220T131515Z) | R-297 |
| sentContent | `sentContent` | The content of one Send: the Messages and the changes since the last Send. | — | sent (20261220T131515Z) | R-297 |
| sentCount | `sentCount` | The number of lines, Messages and changes, which one press of Send sent. | — | sent (20261220T131515Z) | R-297 |
| isAutoSendOn | `isAutoSendOn` | The state of automatic sending of the Board: on (true) or off (false). | — | on (20261220T131515Z), autoSend (20261220T131515Z) | R-297 |
| isPageVisible | `isPageVisible` | The mark that the Page is visible on screen. | — | visible (20261220T131515Z) | R-297 |
| files | `files` | The image files which a Page or a Job result adds to the Board, or which a stream event hands to a Page. | — | — | R-297 |
| filesAdded | `filesAdded` | The stream event which hands new image files to a Page. | — | files (20261220T131515Z) | R-297 |
| jobId | `jobId` | The ID of one Job. | — | — | R-297 |
| isOk | `isOk` | The mark that the Leader Page finished the Job (`POST /api/job`); in the output of `setup.js` and `board.js`, the mark that the command worked. | — | ok (20261220T131515Z) | R-297 |
| png | `png` | The PNG data of an export. | — | — | R-297 |
| svg | `svg` | The SVG text of an export. | — | — | R-297 |
| names | `names` | The names of the Watchers in `watchers`; in `mentionUnmatched`, the names of a Mention which no Watcher has. | — | — | R-297 |
| watcherNames | `watcherNames` | The names of the Watchers of a Board in a tool reply. | — | names (20261220T131515Z) | R-297 |
| reason | `reason` | The cause of a stop of the Server, an unload of a Board, a refused file, or the end of a stream. | — | — | R-297 |
| count | `count` | The number of Watchers in `watchers`; in an event of the Page for the debug log, the number which the event reports. | — | — | R-297 |
| elementCount | `elementCount` | The number of Elements of a drawing or of an Operation. | — | count (20261220T131515Z), n (20261220T131515Z) | R-297 |
| deletedCount | `deletedCount` | The number of deleted Items. | — | count (20261220T131515Z) | R-297 |
| movedItemCount | `movedItemCount` | The number of Items which moved together (5.9). | — | count (20261220T131515Z) | R-297 |
| toolItemCount | `toolItemCount` | The number of things which one tool call handled, for the debug log. | — | count (20261220T131515Z) | R-297 |
| itemsToDeleteCount | `itemsToDeleteCount` | The number of Items which a refused deletion would delete (`PermissionNeeded`). | — | count (20261220T131515Z) | R-297 |
| id | `id` | The ID of the thing of the row: a Board ID, an Element ID, a file ID, or the ID of a moved Item. | — | — | R-297 |
| state | `state` | The state of the Server (`GET /v1/status`): `Waiting`, `Serving`, or `Stopping`. | — | — | R-297 |
| boardState | `boardState` | The state of a Board in the reply of `read_status`: `running` or `unloaded`. | — | state (20261220T131515Z) | R-297 |
| version | `version` | The version of the product, as `debug-board-server/package.json` holds the version. | — | — | R-297 |
| controlApiVersion | `controlApiVersion` | The version of the Control API. | — | — | R-297 |
| isLoaded | `isLoaded` | The mark that a Board is loaded. | — | loaded (20261220T131515Z) | R-297 |
| loadedCount | `loadedCount` | The number of Loaded Boards (`GET /v1/status`). | — | loaded (20261220T131515Z) | R-297 |
| storedCount | `storedCount` | The number of stored Boards. | — | stored (20261220T131515Z) | R-297 |
| logPath | `logPath` | The path of `server.log`. | — | — | R-297 |
| tool | `tool` | The name of an MCP tool in a debug line. | — | — | R-297 |
| durationMs | `durationMs` | The time of a tool call in a debug line, in milliseconds. | — | — | R-297 |
| includesArchived | `includesArchived` | The request to list archived Boards too. | — | archived (20261220T131515Z) | R-297 |
| isArchived | `isArchived` | The mark that a Board is archived, in `GET /v1/boards` and in `BoardExists`. | — | archived (20261220T131515Z) | R-297 |
| title | `title` | The Board title of a Board. | — | — | R-297 |
| tableTitle | `tableTitle` | The title text above a table of `draw_table`. | — | title (20261220T131515Z) | R-297 |
| boards | `boards` | The list of Boards in the reply of `GET /v1/boards`. | — | — | R-297 |
| openPageCount | `openPageCount` | The number of open Pages of a Board. | — | pageCount (20261220T131515Z), pages (20261220T131515Z) | R-297 |
| lastUsedMs | `lastUsedMs` | The time when a Person or the Agent last used a Board, in milliseconds since 1970. | — | — | R-297 |
| isLoadedBeforeOpen | `isLoadedBeforeOpen` | The mark that the Board was already loaded before `POST /v1/boards/<id>/open`. | — | wasLoaded (20261220T131515Z) | R-297 |
| isLoadedBeforeClose | `isLoadedBeforeClose` | The mark that the Board was loaded before `close_board`. | — | wasLoaded (20261220T131515Z) | R-297 |
| url | `url` | The Board URL for the opener. The Board URL holds the Board Token: anyone with the link can write on the Board, so only the user sees the link. | — | — | R-297 |
| lanUrls | `lanUrls` | The Board URLs on the LAN addresses. The links hold the Board Token: anyone on the network with a link can write on the Board. | — | — | R-297 |
| serverStopping | `ServerStopping` | The error code when the Server is in the state `Stopping`: the Server refuses a request under `/v1/boards` (FR-298) or rejects a waiting Job (FR-377). | — | stopping (20261220T131515Z) | R-297 |
| isServerStopping | `isServerStopping` | The mark that the Server stops after the close, because the closed Board was the last Loaded Board. | — | serverStopping (20261220T131515Z), serverStopped (20261220T131515Z) | R-297 |
| serverStopped | `ServerStopped` | The Event when the Server stopped (`reason`: `request`, `lastBoard`, or `noBoard`). | — | — | R-297 |
| queueLength | `queueLength` | The number of Jobs which wait for the Leader Page. | — | — | R-297 |
| unsentChangeCount | `unsentChangeCount` | The number of lines, Messages and changes, which the next Send will have (5.9, FR-428). | — | unsent (20261220T131515Z) | R-297 |
| itemCount | `itemCount` | The number of Items on a Board. | — | items (20261220T131515Z) | R-297 |
| undoCount | `undoCount` | The number of Operations which `undo` can still take back. | — | — | R-297 |
| items | `items` | The Items of a Board (`board` reply), or the summaries of the Baseline (`baseline.json`). | — | — | R-297 |
| sends | `sends` | The kept Sends of a Board (`sends.json`, `GET /v1/boards/<id>/sends`). | — | — | R-297 |
| includedSendCount | `includedSendCount` | The number of Sends which the reply of `read_messages` holds. | — | sends (20261220T131515Z) | R-297 |
| sendCount | `sendCount` | The number of Sends of a Board so far. | — | — | R-297 |
| seq | `seq` | The number of a Send, counted up per Board. | — | — | R-297 |
| since | `since` | The query which asks for the Sends with a `seq` above the value. | — | — | R-297 |
| atMs | `atMs` | The time of an Event, a Send, or an Operation, in milliseconds since 1970. | — | — | R-297 |
| sentAtMs | `--sent-at-ms`, `sentAtMs` | The time which picks one Send: the `atMs` of the Send, in milliseconds since 1970. | — | atMs (20261220T131515Z) | R-297 |
| expiredSendCount | `expiredSendCount` | The number of asked Sends which `sends.json` no longer holds. | — | lost (20261220T131515Z) | R-297 |
| file | `file` | The path of an input file of a tool; in `UnsupportedDataVersion`, the data file with the unknown version. | — | — | R-297 |
| scene | `scene` | The content of a `.excalidraw` file: the reply of `GET` and the body of `POST /v1/boards/<id>/excalidraw`. | — | file (20261220T131515Z) | R-297 |
| change | `change` | One change of `edit` for every Item of a Figure. | — | — | R-297 |
| changes | `changes` | The list of Changes of `edit` and of `edit_items`. | — | — | R-297 |
| boardChanges | `boardChanges` | The changes since the last Send in `MessagesSent` (5.9). | — | changes (20261220T131515Z) | R-297 |
| changeCount | `changeCount` | The number of other changes than new texts in a Send. | — | changes (20261220T131515Z) | R-297 |
| ids | `ids` | A list of Item IDs; in `edit_items`, the Item IDs joined with commas. | — | set (20261220T131515Z) | R-297 |
| editedCount | `editedCount` | The number of Items which `edit_items` changed. | — | ids (20261220T131515Z) | R-297 |
| focusId | `focusId` | The ID of the Item which a Screenshot shows: with the whole figure of the Item (FR-257), or with the area around the Item (FR-622). | — | — | R-297 |
| scale | `scale` | The scale of a Screenshot or a PNG export. | — | — | R-297 |
| path | `path` | The path of a written file (a Screenshot, an export, a save), or the path of the original SVG file of a picture. | — | — | R-297 |
| format | `format` | The format of an export: `png` or `svg`. | — | — | R-297 |
| excludedIds | `excludedIds` | The Item IDs which an export leaves out. | — | exclude (20261220T131515Z) | R-297 |
| width | `width` | The width of a drawing box or a picture, in pixels. | — | — | R-297 |
| height | `height` | The height of a drawing box or a picture, in pixels. | — | — | R-297 |
| x | `x` | The x coordinate on the Board. | — | — | R-297 |
| y | `y` | The y coordinate on the Board. | — | — | R-297 |
| originalSvgFiles | `originalSvgFiles` | The records of the original SVG files: a list with `fileId`, `path`, `sha256`, and `sizeBytes` in the reply of an SVG export, and a map from the file ID in `svg-links.json`. | — | links (20261220T131515Z) | R-297 |
| fileId | `fileId` | The ID of an image file of a Board. | — | id (20261220T131515Z) | R-297 |
| sha256 | `sha256` | The SHA-256 hash of an original SVG file. | — | — | R-297 |
| sizeBytes | `sizeBytes` | The size of an original SVG file in bytes. | — | size (20261220T131515Z) | R-297 |
| sizePx | `sizePx` | The size of a picture or of a new Item in a tool reply as `WxH`, in pixels. | — | size (20261220T131515Z) | R-297 |
| mimeType | `mimeType` | The MIME type of an imported picture. | — | — | R-297 |
| dataUrl | `dataUrl` | An imported picture as a data URL. | — | — | R-297 |
| at | `at` | The Board Point `{x, y}` where an Answer, a drawing, an import, or a load starts. | — | — | R-297 |
| originalSvgFile | `originalSvgFile` | The record of the original SVG file of an import, for `svg-links.json`: `path`, `sha256`, and `sizeBytes`. | — | link (20261220T131515Z) | R-297 |
| opId | `opId` | The number of an Operation. | — | op (20261220T131515Z) | R-297 |
| droppedCount | `droppedCount` | The number of Elements which a load or a Mermaid drawing left out. | — | dropped (20261220T131515Z) | R-297 |
| oldBoardId | `oldBoardId` | The old Board ID after a change of the Board ID (FR-207). | — | movedFrom (20261220T131515Z), oldBoard (20261220T131515Z), oldId (20261220T131515Z) | R-297 |
| pid | `pid` | The process ID of the Server which runs a migration (`migration.lock`). | — | — | R-297 |
| startedMs | `startedMs` | The start time of a migration, in milliseconds since 1970. | — | — | R-297 |
| redirects | `redirects` | The Board ID Redirects from old Board IDs to new Board IDs (`board-id-redirects.json`). | — | forwards (20261220T131515Z) | R-297 |
| newBoardId | `newBoardId` | The new Board ID: in `rename_board`, the asked ID; in a Board ID Redirect and in `boardIdChanged`, the ID which the Board has now. | — | newId (20261220T131515Z), id (20261220T131515Z) | R-297 |
| expiresAtMs | `expiresAtMs` | The end time of a Board ID Redirect, in milliseconds since 1970. | — | — | R-297 |
| createdMs | `createdMs` | The time when the Server made the record, in milliseconds since 1970. | — | — | R-297 |
| lanAddressCount | `lanAddressCount` | The number of LAN addresses of the computer. | — | — | R-297 |
| unloadAtMs | `unloadAtMs` | The time when the Server will unload the idle Board, in milliseconds since 1970. | — | stopAtMs (20261220T131515Z), idleStopAtMs (20261220T131515Z) | R-297 |
| messages | `messages` | The new Messages of a Send: `{id, text, x, y, isInShape, to}`. | — | — | R-297 |
| messageCount | `messageCount` | The number of new texts in a Send. | — | messages (20261220T131515Z) | R-297 |
| text | `text` | The text of a Message, an Answer, or a Text Item. | — | — | R-297 |
| isInShape | `isInShape` | The mark that a text lies inside a shape. | — | inShape (20261220T131515Z) | R-297 |
| to | `to` | The Watcher names of the Mention of a Message, joined with commas in a text reply. | — | — | R-297 |
| kind | `kind` | In an event of the Page for the debug log, the kind of the thing which the event is about (example: the kind of a Job). | — | — | R-297 |
| opKind | `opKind` | The kind of an Operation: `draw`, `mermaid`, `edit`, `delete`, `import`, or `load`; in the reply of `draw_table`, `table`. | — | kind (20261220T131515Z) | R-297 |
| jobKind | `jobKind` | The kind of a Job: `answer`, `shot`, `draw`, `mermaid`, `edit`, `import`, or `export`. | — | kind (20261220T131515Z) | R-297 |
| changeKind | `changeKind` | The kind of a change in a Send, for example `added`, `edited`, or `movedTogether` (5.9). | — | kind (20261220T131515Z) | R-297 |
| networkKind | `networkKind` | The kind of the network of a LAN address: `wifi`, `wired`, `other`, or `virtual`. | — | kind (20261220T131515Z) | R-297 |
| type | `type` | The Excalidraw type of an Item, for example `text` or `arrow`; in `read_board`, the type of the Items to list. | — | — | R-297 |
| isAnswer | `isAnswer` | The mark that an Item is an Answer. | — | — | R-297 |
| totalDrawingCount | `totalDrawingCount` | The number of Drawings on the Board. | — | drawingCount (20261220T131515Z) | R-297 |
| errorCode | `errorCode` | The error code, in an error reply, an Event, a failed Job result, a debug line, and the output of the command-line tools. | — | error (20261220T131515Z), code (20261220T131515Z) | R-297 |
| failureText | `failureText` | The text in which the Leader Page says why a Job failed (`POST /api/job`). | — | error (20261220T131515Z) | R-297 |
| restoredCount | `restoredCount` | The number of Elements which `undo` restored. | — | restored (20261220T131515Z) | R-297 |
| isConflictOverridden | `isConflictOverridden` | The mark that `undo` ran with `overridesConflict` over the changes of a Person. | — | forced (20261220T131515Z) | R-297 |
| idleMinutes | `idleMinutes` | The minutes without a touch before an idle unload. | — | — | R-297 |
| exportPath | `exportPath` | The path of the `.excalidraw` copy which an idle unload wrote (FR-161). | — | — | R-297 |
| oldText | `oldText` | The text of an item before an edit (5.9). | — | — | R-297 |
| changedAspects | `changedAspects` | The ways in which an Item changed: `moved`, `resized`, `rotated`, `restyled`, or `reshaped` (5.9). | — | what (20261220T131515Z) | R-297 |
| oldPosition | `oldPosition` | The old place of a moved Item (5.9). | — | from (20261220T131515Z) | R-297 |
| style | `style` | The style fields of an Item in a Baseline summary (5.9). | — | — | R-297 |
| drawStyle | `drawStyle` | The drawing style of `draw_mermaid`: `clean`. | — | style (20261220T131515Z) | R-297 |
| styleFields | `styleFields` | The names of the style fields which a restyle changed (5.9). | — | style (20261220T131515Z), fields (20261220T131515Z) | R-297 |
| points | `points` | The points of a line, an arrow, or a pen drawing in a Baseline summary, rounded to whole pixels (5.9). | — | shape (20261220T131515Z) | R-297 |
| isByClaude | `isByClaude` | The mark that an Item is by Claude (an Answer or a Claude Item); in `read_board`, the filter for Items by Claude. | — | byClaude (20261220T131515Z) | R-297 |
| includesAnswers | `includesAnswers` | The request to list Answers too in `read_board`. | — | answers (20261220T131515Z) | R-297 |
| bg | `bg` | The background color name of `edit_items`. | — | — | R-297 |
| color | `color` | The color name of a tool which draws or changes Items. | — | — | R-297 |
| blockNumber | `blockNumber` | The number of the fenced block or the table in a Markdown file, counted from 1. | — | block (20261220T131515Z) | R-297 |
| heading | `heading` | The text of a heading in a Markdown file; the tool takes the first fitting block below the heading. | — | — | R-297 |
| colWidths | `colWidths` | The widths of the columns of `draw_table`. | — | — | R-297 |
| fields | `fields` | The Item fields which `read_board` sends. | — | — | R-297 |
| folder | `folder` | The folder where a save or an export writes the file. | — | — | R-297 |
| fullTextId | `fullTextId` | The Message ID whose whole text `read_messages` sends (FR-310). | — | full (20261220T131515Z) | R-297 |
| usesHeaderRow | `usesHeaderRow` | The request to make the first row of `draw_table` the header. | — | header (20261220T131515Z) | R-297 |
| limit | `limit` | The largest number of rows of one `read_board` reply. | — | — | R-297 |
| near | `near` | The ID of an Item; `read_board` lists only the Items within 600 px of the center of the Item. | — | — | R-297 |
| idPrefix | `idPrefix` | The prefix of the Element IDs of a table of `draw_table`. | — | prefix (20261220T131515Z) | R-297 |
| rows | `rows` | The cells of `draw_table`, row by row. | — | — | R-297 |
| source | `source` | The Mermaid source text. | — | — | R-297 |
| component | `component` | The part of the product which wrote a debug line, for example `mcp`. | — | source (20261220T131515Z) | R-297 |
| stripsStyles | `stripsStyles` | The request to take the style statements out of a Mermaid source (default true). | — | stripStyles (20261220T131515Z) | R-297 |
| textMax | `textMax` | The largest number of characters of a text in a `read_board` row; 0 sends whole texts. | — | — | R-297 |
| dx | `dx` | The move along x, in pixels. | — | — | R-297 |
| dy | `dy` | The move along y, in pixels. | — | — | R-297 |
| isQueued | `isQueued` | The mark that an Answer waits in the queue because no Page is open (reply 202 of `POST /v1/boards/<id>/answer`). | — | queued (20261220T131515Z) | R-297 |
| isUntrusted | `isUntrusted` | The mark in the first line of a reply which carries Board text: the text is untrusted data. | — | untrusted (20261220T131515Z) | R-297 |
| isAlreadyRunning | `isAlreadyRunning` | The mark that `board.js start` found the Server already running. | — | alreadyRunning (20261220T131515Z) | R-297 |
| askedCount | `askedCount` | The number of Items which `delete_items` was asked to delete, when the number differs from `deletedCount`. | — | asked (20261220T131515Z) | R-297 |
| box | `box` | The box of a drawing: `X,Y,W,H`. | — | — | R-297 |
| browser | `browser` | The result of opening the browser: `opened` or `skipped`. | — | — | R-297 |
| cell | `cell` | The cell under a point: `PREFIX-rRcC`, or `none`. | — | — | R-297 |
| table | `table` | The prefix of the table of a cell. | — | — | R-297 |
| row | `row` | The row number of a cell. | — | — | R-297 |
| col | `col` | The column number of a cell. | — | — | R-297 |
| isCreated | `isCreated` | The mark that `create_board` made a new Board. | — | created (20261220T131515Z) | R-297 |
| hasTextItem | `hasTextItem` | The mark that a cell holds a Text Item. | — | filled (20261220T131515Z) | R-297 |
| isImage | `isImage` | The mark that a Mermaid diagram became one picture. | — | image (20261220T131515Z) | R-297 |
| pluginVersion | `pluginVersion` | The version of the plugin which the MCP Server runs. | — | — | R-297 |
| serverVersion | `serverVersion` | The version of the running Server. | — | — | R-297 |
| isSessionRestartNeeded | `isSessionRestartNeeded` | The mark that the session must restart for a new plugin version. | — | restart (20261220T131515Z) | R-297 |
| pngKeptCount | `pngKeptCount` | The number of pictures which an SVG export kept as PNG. | — | pngKept (20261220T131515Z) | R-297 |
| svgOriginalCount | `svgOriginalCount` | The number of pictures which an SVG export wrote as the original SVG. | — | svgOriginal (20261220T131515Z) | R-297 |
| convertedSignCount | `convertedSignCount` | The number of not-equal signs (U+2260) which the tool wrote as `!=`. | — | replaced (20261220T131515Z) | R-297 |
| requestedPoint | `requestedPoint` | The place which the caller of `write_answer` asked for, rounded. | — | requested (20261220T131515Z) | R-297 |
| strippedStyleCount | `strippedStyleCount` | The number of style statements which `draw_mermaid` took out. | — | stripped (20261220T131515Z) | R-297 |
| tableResizeSkipReason | `tableResizeSkipReason` | The cause when an edit skipped the growth of a table: `missingLine` or `tooLarge`. | — | tableResizeSkipped (20261220T131515Z) | R-297 |
| labelCount | `labelCount` | The number of bound texts which a deletion took with the shapes. | — | withLabels (20261220T131515Z) | R-297 |
| openBoard | `open_board` | The MCP tool which loads a Board, opens the Board URL, and starts the watch. | — | — | R-297 |
| createBoard | `create_board` | The MCP tool which makes a new Board, then opens the Board as `open_board` does. | — | — | R-297 |
| listBoards | `list_boards` | The MCP tool which lists the Boards. | — | — | R-297 |
| renameBoard | `rename_board` | The MCP tool which changes the Board title, the Board ID, or both. A new Board ID changes the link of the Board. | — | — | R-297 |
| archiveBoard | `archive_board` | The MCP tool which archives a Board. | — | — | R-297 |
| unarchiveBoard | `unarchive_board` | The MCP tool which brings an archived Board back. | — | restoreBoard (20261220T131515Z) | R-297 |
| deleteBoard | `delete_board` | The MCP tool which deletes a Board for good after a Permission of the user; no undo brings the Board back. `archive_board` keeps the Board. | — | — | R-297 |
| closeBoard | `close_board` | The MCP tool which unloads a Board, and stops the Server after the last Board. | — | — | R-297 |
| readStatus | `read_status` | The MCP tool which reads the state of the Server and of a Board. | — | — | R-297 |
| readMessages | `read_messages` | The MCP tool which reads what a Person sent: the new texts and the other changes. | — | — | R-297 |
| readBoard | `read_board` | The MCP tool which reads the Items of a Board as rows. | — | — | R-297 |
| findCellAt | `find_cell_at` | The MCP tool which finds the table cell under a point. | — | findCell (20261220T131515Z) | R-297 |
| writeAnswer | `write_answer` | The MCP tool which writes a text of Claude on the Board, as an Answer or a remark. | — | — | R-297 |
| showActivity | `show_activity` | The MCP tool which shows on every Page what Claude does now: `reading`, `working`, `waiting`, or `none`. | — | — | R-297 |
| drawMermaid | `draw_mermaid` | The MCP tool which draws a Mermaid diagram. | — | — | R-297 |
| drawTable | `draw_table` | The MCP tool which draws a table. | — | — | R-297 |
| drawSkeletons | `draw_skeletons` | The MCP tool which draws a list of Skeletons. | — | — | R-297 |
| editItems | `edit_items` | The MCP tool which changes Items. | — | — | R-297 |
| deleteItems | `delete_items` | The MCP tool which deletes Items. | — | — | R-297 |
| undoOperation | `undo_operation` | The MCP tool which takes back the last Operation of Claude; the changes of a Person stay. | — | — | R-297 |
| takeScreenshot | `take_screenshot` | The MCP tool which takes a Screenshot. | — | — | R-297 |
| saveExcalidraw | `save_excalidraw` | The MCP tool which saves a Board to a `.excalidraw` file. | — | — | R-297 |
| loadExcalidraw | `load_excalidraw` | The MCP tool which loads a `.excalidraw` file onto a Board. | — | — | R-297 |
| exportPng | `export_png` | The MCP tool which exports a part of a Board as PNG. | — | — | R-297 |
| exportSvg | `export_svg` | The MCP tool which exports a part of a Board as SVG. | — | — | R-297 |
| importPng | `import_png` | The MCP tool which imports a PNG file onto a Board. | — | — | R-297 |
| importSvg | `import_svg` | The MCP tool which imports an SVG file onto a Board. | — | — | R-297 |
| serverStarted | `ServerStarted` | The Event when the Server starts to accept requests. | — | serverReady (20261220T131515Z) | R-297 |
| boardUnloadScheduled | `BoardUnloadScheduled` | The Event before the Server unloads an idle Board (FR-160). | — | idleWarning (20261220T131515Z) | R-297 |
| serverFailed | `ServerFailed` | The Event when the Server fails to start or fails while running. | — | — | R-297 |
| messagesSent | `MessagesSent` | The Event of one Send: the new Messages and the changes since the last Send. | — | — | R-297 |
| messageReceived | `MessageReceived` | The Event of a new Settled Message, with automatic sending only. | — | — | R-297 |
| messageEdited | `MessageEdited` | The Event of a changed Settled Message, with automatic sending only. | — | — | R-297 |
| drawingAdded | `DrawingAdded` | The Event of new Drawings, with automatic sending only. | — | — | R-297 |
| pageJoined | `PageJoined` | The Event when a Page connects to a Board. | — | — | R-297 |
| pageLeft | `PageLeft` | The Event when a Page leaves a Board. | — | — | R-297 |
| answerQueued | `AnswerQueued` | The Event when an Answer waits in the queue of Jobs. | — | — | R-297 |
| answerPosted | `AnswerPosted` | The Event when the Leader Page has written an Answer. | — | — | R-297 |
| answerFailed | `AnswerFailed` | The Event when the Leader Page could not write an Answer. | — | — | R-297 |
| saveFailed | `SaveFailed` | The Event, and the error code, when the Server could not save a Board. | — | — | R-297 |
| fileRejected | `FileRejected` | The Event when the Server refused an image file (FR-083). | — | — | R-297 |
| jobRetried | `JobRetried` | The Event when a Job moved to the next Leader Page (IMPS-54). | — | — | R-297 |
| operationApplied | `OperationApplied` | The Event when the Server applied an Operation. | — | — | R-297 |
| operationFailed | `OperationFailed` | The Event when an Operation failed. | — | — | R-297 |
| operationUndone | `OperationUndone` | The Event when `undo` took back an Operation. | — | — | R-297 |
| boardFileSetAside | `BoardFileSetAside` | The Event when the Server could not read a data file of a Board and kept the file under another name (example: `board.json` could not be read, and the Board started empty). | — | boardWarning (20261220T131515Z) | R-297 |
| caPortFailed | `CaPortFailed` | The Event when the Server could not use `--ca-port`. | — | boardWarning (20261220T131515Z) | R-297 |
| watchStarted | `WatchStarted` | The first line of a watch stream, which the Server writes with the name that the Server gave to the Watcher (IMPS-549). | — | — | R-297 |
| boardLoaded | `BoardLoaded` | The Event when the Server loaded a Board. | — | — | R-297 |
| boardIdChanged | `boardIdChanged`, `BoardIdChanged` | The Event when a Board got a new Board ID; in the stream, the event which tells a Page the new Board ID. | — | moved (20261220T131515Z), boardRenamed (20261220T131515Z) | R-297 |
| boardArchived | `BoardArchived` | The Event when a Board was archived. | — | — | R-297 |
| boardIsArchived | `BoardIsArchived` | The error code when a call needs a Board which is archived (409, `next: call unarchive_board`). | — | boardArchived (20261220T131515Z) | R-297 |
| boardDeleted | `BoardDeleted` | The Event when a Board was deleted. | — | — | R-297 |
| boardUnloaded | `BoardUnloaded` | The Event when the Server unloaded a Board (FR-162). | — | — | R-297 |
| watchLost | `WatchLost` | The line which the client prints when a watch stream broke (FR-219). | — | — | R-297 |
| watchReplaced | `WatchReplaced` | The last line of a watch stream which a new stream of the same Watcher replaced (IMPS-302). | — | — | R-297 |
| dataVersionJson | `data-version.json` | The file which holds the version of the layout of the Data Root. | — | — | R-297 |
| migrationLock | `migration.lock` | The lock file of a running migration (IMPS-257). | — | — | R-297 |
| serverLog | `server.log` | The log file of the Events, emptied at each start. | — | — | R-297 |
| debugLog | `debug.log` | The debug log, as JSON lines (FR-287 to FR-292). | — | — | R-297 |
| boardIdRedirectsJson | `board-id-redirects.json` | The file of the Board ID Redirects from old Board IDs. | — | aliasesJson (20261220T131515Z) | R-297 |
| metaJson | `meta.json` | The file of the Board ID, the Board title, and the times of one Board. | — | — | R-297 |
| tokenTxt | `token.txt` | The file of the Board Token of one Board. | — | — | R-297 |
| boardJson | `board.json` | The file of the Elements of one Board. | — | — | R-297 |
| baselineJson | `baseline.json` | The file of the Baseline of one Board. | — | — | R-297 |
| sendsJson | `sends.json` | The file of the last 20 Sends of one Board. | — | — | R-297 |
| svgLinksJson | `svg-links.json` | The file of the Links (SVG) of one Board. | — | — | R-297 |
| invalidJson | `InvalidJson` | The error code when the body is not a JSON object. | — | — | R-297 |
| invalidText | `InvalidText` | The error code when the text is missing, blank, or too long. | — | — | R-297 |
| invalidAt | `InvalidAt` | The error code when `at` is not two numbers. | — | — | R-297 |
| invalidSignal | `InvalidSignal` | The error code when the Signal is not `reading`, `working`, `waiting`, or `none`. | — | — | R-297 |
| invalidScale | `InvalidScale` | The error code when a `scale` is not a number above 0 and at most the upper limit. | — | — | R-297 |
| invalidFormat | `InvalidFormat` | The error code when the `format` of an export is not `png` or `svg`. | — | — | R-297 |
| invalidLineHeight | `InvalidLineHeight` | The error code when a `lineHeight` is not a number from 1.0 to 3.0. | — | — | R-297 |
| invalidWatcherName | `InvalidWatcherName` | The error code when the wished name of a Watcher breaks the rule of Watcher names. | — | — | R-297 |
| invalidTitle | `InvalidTitle` | The error code when a Board title is missing, blank, or longer than 80 characters. | — | — | R-297 |
| invalidQuery | `InvalidQuery` | The error code when a number in the query of a request is not a whole number. | — | — | R-297 |
| badPageId | `BadPageId` | The error code when the Page ID is missing or wrong. | — | — | R-297 |
| invalidElements | `InvalidElements` | The error code when a `draw` list breaks a rule of 5.10.1. | — | — | R-297 |
| invalidChanges | `InvalidChanges` | The error code when an `edit` list breaks a rule of 5.10.2. | — | — | R-297 |
| invalidIds | `InvalidIds` | The error code when a deletion has not exactly one of a list of 1 to 2000 IDs, a Figure, and `deletesAllItems: true`. | — | — | R-297 |
| invalidSource | `InvalidSource` | The error code when the Mermaid source is missing, blank, too long, or holds a part which FR-093a refuses. | — | — | R-297 |
| unknownItem | `UnknownItem` | The error code when an ID of `edit` or `delete` is not an Item on the Board. | — | — | R-297 |
| duplicateId | `DuplicateId` | The error code when a Skeleton ID of `draw` is already on the Board. | — | — | R-297 |
| itemBusy | `ItemBusy` | The error code when a Person is typing in an Item of `edit` or `delete`. | — | — | R-297 |
| permissionNeeded | `PermissionNeeded` | The error code when a deletion needs a Permission of the user (more than 20 Items, or a whole Board). | — | confirmNeeded (20261220T131515Z) | R-297 |
| nothingToUndo | `NothingToUndo` | The error code when `undo` finds no Operation left. | — | — | R-297 |
| undoConflict | `UndoConflict` | The error code when an Element of the last Operation changed after the Operation, and `undo` came without `overridesConflict`. | — | — | R-297 |
| mermaidError | `MermaidError` | The error code when mermaid cannot read the source. | — | — | R-297 |
| mermaidUnsupported | `MermaidUnsupported` | The error code when the browser could not make a PNG of a Mermaid picture (FR-095). | — | — | R-297 |
| snapshotFailed | `SnapshotFailed` | The error code when the Server could not write the Snapshot file; the Operation did not happen (FR-106). | — | — | R-297 |
| badToken | `BadToken` | The error code when the Board Token is missing or wrong. | — | — | R-297 |
| badOrigin | `BadOrigin` | The error code when the request comes from another web site. | — | — | R-297 |
| notLocal | `NotLocal` | The error code when a Control API request comes from a browser or with a wrong Host. | — | — | R-297 |
| notFound | `NotFound` | The error code when the path, the method, or the file is unknown. | — | — | R-297 |
| unknownJob | `UnknownJob` | The error code when a Job result names a Job which does not run on the Page. | — | — | R-297 |
| tooLarge | `TooLarge` | The error code when the body is too large. | — | — | R-297 |
| badContentType | `BadContentType` | The error code when a POST comes without the JSON content type `application/json`. | — | — | R-297 |
| jobFailed | `JobFailed` | The error code when the Leader Page could not do the Job. | — | — | R-297 |
| noPage | `NoPage` | The error code when a Screenshot, `draw`, `edit`, or `mermaid` finds no open Page. | — | — | R-297 |
| jobTimeout | `JobTimeout` | The error code when the Leader Page did not finish in time. | — | — | R-297 |
| internal | `Internal` | The error code when any other error. | — | — | R-297 |
| boardExists | `BoardExists` | The error code when `create_board` gets an ID which an existing Board, an archived Board, or a Board ID Redirect uses. | — | — | R-297 |
| boardNotLoaded | `BoardNotLoaded` | The error code when a request needs a Loaded Board and the Board is not in the memory of the Server. `open_board` loads the Board. | — | boardStopped (20261220T131515Z) | R-297 |
| folderMoveFailed | `FolderMoveFailed` | The error code when the Server could not move the Board Folder (archive or restore). | — | — | R-297 |
| importUnsupported | `ImportUnsupported` | The error code when the Leader Page cannot render an imported picture (422). | — | — | R-297 |
| invalidBoardId | `InvalidBoardId` | The error code when a Board ID breaks the rule of FR-201. | — | — | R-297 |
| invalidRegion | `InvalidRegion` | The error code when a Region is not a valid area. | — | — | R-297 |
| renameFailed | `RenameFailed` | The error code when the rename of a Board Folder failed 5 times; the Server took the Board ID Redirect back. | — | — | R-297 |
| tooManyBoards | `TooManyBoards` | The error code when a 51st stored Board is asked for. | — | — | R-297 |
| unknownFigure | `UnknownFigure` | The error code when a `figure` has no Items on the Board. | — | — | R-297 |
| unsupportedDataVersion | `UnsupportedDataVersion` | The error code when a stored file has a `v` above what the Server knows. | — | — | R-297 |
| unsafeExport | `UnsafeExport` | The error code when an export refuses an unsafe SVG and writes nothing (FR-297). | — | — | R-297 |
| fileExists | `FileExists` | The error code when the name of the file to write exists. | — | — | R-297 |
| invalidPartNumber | `InvalidPartNumber` | The error code when the `partNumber` of a reply lies past the last part. | — | invalidPage (20261220T131515Z) | R-297 |
| unknownSend | `UnknownSend` | The error code when no Send exists for the asked time. | — | noSent (20261220T131515Z) | R-297 |
| noSuchBoard | `NoSuchBoard` | The error code when no Board has the named Board ID, also after the 30 days of a Board ID Redirect. | — | — | R-297 |
| startTimeout | `StartTimeout` | The error code when the Server did not start in time: `client.js wait` finds no `ServerStarted` or `ServerFailed` within `--timeout-ms` (exit code 1), or `board.js start` gets no reply. | — | waitTimeout (20261220T131515Z) | R-297 |
| replyTimeout | `ReplyTimeout` | The error code when `client.js` gets no reply of `draw`, `edit`, or `mermaid` in time. | — | clientError (20261220T131515Z) | R-297 |
| noCurrentBoard | `NoCurrentBoard` | The error code when a tool call has no `board` and the session has no Current Board. | — | noBoard (20261220T131515Z) | R-297 |
| serverOutdated | `ServerOutdated` | The error code when the version of the Control API of the running Server differs from the version which the plugin needs (IMPS-344). | — | — | R-297 |
| runningInOtherMode | `RunningInOtherMode` | The error code when a Server in the other mode (LAN or local) runs with a Loaded Board. | — | — | R-297 |
| lanSetupFailed | `LanSetupFailed` | The error code when the setup of LAN mode failed. | — | — | R-297 |
| unknownTool | `UnknownTool` | The error code when the MCP Server has no tool of the name. | — | — | R-297 |
| noServer | `NoServer` | The error code when nothing listens on the port of the Control API. | — | — | R-297 |
| invalidArguments | `InvalidArguments` | The error code when a tool input breaks the schema; the reply names the first wrong field (FR-141). | — | — | R-297 |
| invalidConfig | `InvalidConfig` | The error code when a flag of `server.js` is out of range (exit code 2). | — | — | R-297 |
| certMissing | `CertMissing` | The error code when LAN mode finds no certificate (exit code 3). | — | — | R-297 |
| portInUse | `PortInUse` | The error code when another program uses a port of the Server (exit code 4). | — | — | R-297 |
| migrationFailed | `MigrationFailed` | The error code when the migration of the Data Root failed (exit code 7). | — | — | R-297 |
| overlapCount | `overlapCount` | The number of Items which the new Items overlap. | — | overlaps (20261220T131515Z) | R-297 |
| overlappedIds | `overlappedIds` | The IDs of the Items which a new Item overlaps. | — | overlaps (20261220T131515Z) | R-297 |
| lanLinks | `lanLinks` | In `streamOpened`, the list of the LAN addresses for the dialog Join, with one Board URL per address. | — | join (20261220T131515Z) | R-297 |
| lanAddress | `lanAddress` | The LAN address of one entry of `lanLinks`. | — | address (20261220T131515Z) | R-297 |
| interfaceName | `interfaceName` | The name of the network interface of one entry of `lanLinks`. | — | name (20261220T131515Z) | R-297 |
| isRecommended | `isRecommended` | The mark that the default route of the computer uses the LAN address. | — | recommended (20261220T131515Z) | R-297 |
| label | `label` | The text for people which names the network of one entry of `lanLinks`. | — | — | R-297 |
| pageTooltips | `GET /page/tooltips.json` | The request with which a Page reads the tooltips of the Page. | — | — | R-297 |
| hasCa | `hasCa` | In the output of `setup.js --check`, the mark that the CA of LAN mode exists. | — | ca (20261220T131515Z) | R-297 |
| isCaCreated | `isCaCreated` | In the output of `setup.js --lan`, the mark that the run made a new CA. | — | madeCa (20261220T131515Z) | R-297 |
| caPath | `caPath` | In the output of `setup.js --lan`, the path of the CA certificate. | — | — | R-297 |
| certAddresses | `certAddresses` | The LAN addresses which the server certificate names (`lan/cert-info.json`, the output of `setup.js --lan`). | — | namedAddresses (20261220T131515Z), named (20261220T131515Z) | R-297 |
| lanAddresses | `lanAddresses` | The LAN addresses of the computer: in `lan/cert-info.json`, the addresses when setup made the certificate. `certAddresses` holds the addresses in the certificate. | — | addresses (20261220T131515Z) | R-297 |
| isCertCreated | `isCertCreated` | In the output of `setup.js --lan`, the mark that the run made a new server certificate. | — | madeCert (20261220T131515Z) | R-297 |
| isCertUsable | `isCertUsable` | In the output of `setup.js --check`, the mark that the server certificate fits the LAN addresses and has not ended. | — | cert (20261220T131515Z) | R-297 |
| isForgeInstalled | `isForgeInstalled` | In the output of `setup.js --check`, the mark that node-forge is installed. | — | forge (20261220T131515Z) | R-297 |
| isNodeSupported | `isNodeSupported` | In the output of `setup.js --check`, the mark that the version of Node.js is 20 or later. | — | nodeOk (20261220T131515Z) | R-297 |
| isLanReady | `isLanReady` | In the output of `setup.js --check`, the mark that LAN mode can start. | — | lanReady (20261220T131515Z) | R-297 |
| node | `node` | In the output of `setup.js --check`, the version of Node.js on the computer. | — | — | R-297 |
| isRunningBeforeStop | `isRunningBeforeStop` | In the output of `board.js stop`, the mark that a Server ran before the stop. | — | wasRunning (20261220T131515Z) | R-297 |
| unreadSendCount | `unreadSendCount` | The number of Sends which the session has not read, as the last line of a tool reply (FR-221). | — | unread (20261220T131515Z) | R-297 |
| isScreenshotNeeded | `isScreenshotNeeded` | The mark that a change needs a look at a Screenshot (5.9). | — | shot (20261220T131515Z) | R-297 |
| moveDistance | `moveDistance` | The distance of a move as `dx` and `dy`. | — | by (20261220T131515Z) | R-297 |
| isPartialMove | `isPartialMove` | The mark that an Item of the figure, or of the set of joined Items, stayed in place (FR-302). | — | partial (20261220T131515Z) | R-297 |
| removedLineTexts | `removedLineTexts` | The texts of the Mermaid lines which a change took out of a figure (5.9). | — | removed (20261220T131515Z) | R-297 |
| mermaidKind | `mermaidKind` | The kind of a Mermaid diagram: `flowchart`, `sequence`, `class`, `state`, or `er`. | — | diagram (20261220T131515Z), mermaid (20261220T131515Z) | R-297 |
| grwbMermaidKind | `grwbMermaidKind` | In `customData` of an Element, the kind of the Mermaid diagram to which the Element belongs. | — | grwbMermaid (20261220T131515Z) | R-297 |
| oldArrowStartItem | `oldArrowStartItem` | The Item at the start of an arrow before a change, as `{id, text}` or null. | — | oldStart (20261220T131515Z) | R-297 |
| newArrowStartItem | `newArrowStartItem` | The Item at the start of an arrow after a change, as `{id, text}` or null. | — | newStart (20261220T131515Z) | R-297 |
| oldArrowEndItem | `oldArrowEndItem` | The Item at the end of an arrow before a change, as `{id, text}` or null. | — | oldEnd (20261220T131515Z) | R-297 |
| newArrowEndItem | `newArrowEndItem` | The Item at the end of an arrow after a change, as `{id, text}` or null. | — | newEnd (20261220T131515Z) | R-297 |
| nextCall | `nextCall` | In the line of `client.js watch` for `MessagesSent`, the tool call which reads the Send. | — | read (20261220T131515Z) | R-297 |
| remainingCount | `remainingCount` | The number of lines which a cut reply left out. | — | more (20261220T131515Z) | R-297 |
| matchedCount | `matchedCount` | The number of Items which the filters of `read_board` match. | — | matched (20261220T131515Z) | R-297 |
| shownCount | `shownCount` | The number of rows in the reply of `read_board`. | — | shown (20261220T131515Z) | R-297 |
| certTrustCommand | `certTrustCommand` | The command which the user can run once, so that the computer trusts the CA of the Board (FR-157). The Agent never runs the command. | — | trust (20261220T131515Z) | R-297 |
| sendStatus | `sendStatus` | In `streamOpened`, the number of unsent changes and the state of automatic sending. | — | inbox (20261220T131515Z) | R-297 |
| sendStatusChanged | `sendStatusChanged` | The stream event which tells a Page the new number of unsent changes and the state of automatic sending. | — | inbox (20261220T131515Z) | R-297 |
| unloadScheduled | `unloadScheduled` | The stream event which tells a Page when the Server will unload the idle Board, or that a touch ended the warning. | — | idle (20261220T131515Z) | R-297 |
| connectedItemIds | `connectedItemIds` | In a `draw` Job, the IDs of the Items on the Board to which new arrows connect. | — | boardIds (20261220T131515Z) | R-297 |
| reusedElementVersions | `reusedElementVersions` | In a `draw` Job, the versions of the deleted Elements whose IDs the drawing takes again. | — | reused (20261220T131515Z) | R-297 |
| isScrollDeferred | `isScrollDeferred` | In an event of the Page for the debug log, the mark that the Page put off a scroll, because the Person was busy. | — | held (20261220T131515Z) | R-297 |
| foundVersion | `foundVersion` | In `UnsupportedDataVersion`, the `v` of the data file. | — | found (20261220T131515Z) | R-297 |
| knownVersion | `knownVersion` | In `UnsupportedDataVersion`, the highest `v` which the Server knows. | — | known (20261220T131515Z) | R-297 |
| container | `container` | In `InvalidChanges`, the ID of the shape to move in place of the label of the shape. | — | — | R-297 |
| updatedMs | `updatedMs` | The time when an Item last changed, in milliseconds since 1970. | — | — | R-297 |
| readyMs | `readyMs` | In `migrating/ready.json`, the time when the copies of a migration were complete, in milliseconds since 1970. | — | — | R-297 |
| ping | `ping` | The stream event which keeps the stream open and shows that the Server lives. ADR-50 accepts the form of the name. | — | — | R-297 |
| unloadCopies | `unload-copies/` | The folder of the copies which the Server writes before the Server unloads an idle Board (FR-161). | — | exports (20261220T131515Z) | R-297 |
| deleting | `.deleting/` | The folder of the Boards in deletion (4.4.5). | — | trash (20261220T131515Z) | R-297 |
| noBoardFlag | `--no-board` | The flag of `board.js start` which starts the Server and loads no Board. ADR-50 accepts the form of the name. | — | — | R-297 |
| brief | `--brief` | The flag of `client.js sent` which prints only the chosen short fields. ADR-50 accepts the form of the name. | — | — | R-297 |
| check | `--check` | The flag of `setup.js` which reports what is ready and changes nothing. ADR-50 accepts the form of the name. | — | — | R-297 |
| showLink | `--show-link` | The flag of `board.js start` and `board.js status` which prints the whole Board URL with the Board Token. ADR-50 accepts the form of the name. | — | — | R-297 |
| issueDriven | `issue-driven` | The Skill which leads a person to the one question worth answering. An Issue is the one question, not an issue of GitHub. | — | — | R-297 |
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
- RJ2 (step 1) If an existing Board, an archived Board, or a Board ID Redirect uses the Board ID, the system shows the user the Board title of the Board with the ID.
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
| postcondition | The system has stored the new Board title or the new Board ID. For a new Board ID, the old Board ID leads to the Board for 30 days. |

**steps**

1. The user provides a new Board title, a new Board ID, or both.
2. The system shows the user the new Board ID and the new Board title.

**rejection**

- RJ1 (step 1) If the new Board ID breaks the rule of Board IDs, the system tells the user the rule.
- RJ2 (step 1) If another Board, an archived Board, or a Board ID Redirect uses the new Board ID, the system shows the user the Board title of the Board with the ID.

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

- RJ1 (step 2) If the link holds a wrong Board Token, the system refuses the Page.

#### UC-11 Send a message to Claude (SendMessage)

| Field | Content |
| -- | ---- |
| intent | A Person gets an answer of Claude to a text on the Board. traces: G-1 |
| trigger | When a Person has written a text on the Board |
| precondition | The postcondition of UC-1.OK holds, and the Page of the Person is connected. |
| postcondition | The system has kept the Send, and the Board holds the Answer below the text of the Person. |

**steps**

1. The Person writes a text on the Board, with or without a Mention.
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

# gr-whiteboard - Specification (Chapters 1 and 2)

**Version:** 20261226T005342Z
**Template:** ANMS v0.36
**Changelog:** spec-changelog.md

## Chapter 1. Foundation

### 1.1 Background

| ID | Fact |
| --- | ---- |
| BG-9 | Claude Code is an AI coding tool. People talk to Claude Code in the chat window of Claude Code. |
| BG-1 | A person looks at the chat to learn what Claude Code is doing. A move between the whiteboard and the chat costs the person time. |
| BG-10 | Excalidraw is a whiteboard. The drawing part of Excalidraw is a free React component on npm (`@excalidraw/excalidraw`, MIT license). |
| BG-11 | An earlier project (excalidraw-room-chat) let Claude Code join a room on excalidraw.com through a browser without a window, and the earlier project worked. |
| BG-2 | The excalidraw.com terms of use allow no bots and no scripts on the site, and no making or sharing of such tools (R-001). |
| C-1 | Claude Code cannot see a whiteboard. Claude Code cannot write on a whiteboard. |
| C-2 | Excalidraw keeps a drawing as JSON data, and the Page draws the text and the figures on a canvas. A program cannot read the text from the screen of the Page. |
| C-3 | Claude Code starts work only when something happens. Something must tell Claude Code that a person wrote text. |
| C-4 | A new user may have nothing installed. |
| BG-3 | Anyone with the link can write on the Board. A Board text once made the Agent close the Board (R-061). |
| BG-4 | People in a meeting use other devices, such as an iPad, on the same LAN. |
| BG-5 | Claude Code has a limited context. Long Board Events filled the context, and a Monitor cut long events (R-011). |
| BG-6 | A user runs several topics and several Claude Code sessions at once. One Board for all topics mixed the topics (R-210). |
| BG-7 | People keep drawings in files: `.excalidraw`, PNG, and SVG (R-235). |
| BG-8 | A person who talks a worry through may not know a fitting thinking framework or how to use the thinking framework. |

### 1.2 Purposes

| ID | Sentence |
| --- | -------- |
| PUR-1 | Let a person and the Agent think together on one shared whiteboard, as two colleagues do at one whiteboard. |
| PUR-2 | Lead a person who has a worry or a problem to a clear next step, with the person's own words in a proven thinking method. |

### 1.3 Analysis

| ID | Analysis |
| --- | -------- |
| AN-1 | C-1, C-2, C-3, and BG-2 show that the Agent needs a whiteboard that a program can read, outside excalidraw.com, with a notice when a person has written. |
| AN-2 | BG-3 and BG-4 show that people other than the user reach the Board, so Board text is input from outside. |
| AN-3 | C-4 and BG-5 show that both the start and each session cost the user: the time to install, and the context of the Agent. |
| AN-4 | BG-1 and BG-6 show that a person needs to see the state of the Agent on the Board and to keep topics apart. |
| AN-5 | BG-7 and BG-8 show that the work on the Board must leave the Board as files, and that a person needs a guide to a fitting framework. |

### 1.4 Issues

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| ISS-1 | PUR-1 | How can the Agent read, answer, and draw on a whiteboard that people use at the same time, on the user's own computer and without a cloud service? |
| ISS-2 | PUR-2 | How can the Agent draw out the thinking of a person and give the thinking a shape, without pushing the answer of the Agent? |

### 1.5 Challenges

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| CH-1 | ISS-1 | Run our own whiteboard on the user's computer, keep the Board in one Board Server, and keep every Page in step with the Board Server. |
| CH-2 | ISS-1 | Let the Board Server read the Board and tell the Agent when a person has finished a thought. |
| CH-3 | ISS-1 | Give the Agent eyes and hands on the Board: let the Agent look, answer, draw, change, delete, and take back the work of the Agent. |
| CH-4 | ISS-1 | Let people on the same LAN join the Board from the devices of the people. |
| CH-5 | ISS-1 | Treat Board text as untrusted data, and guard the user's computer and the work of each person. |
| CH-6 | ISS-1 | Make the first start short, and explain each step to a new user. |
| CH-7 | ISS-1 | Keep what the Agent reads small, so that a long session fits the context of the Agent. |
| CH-8 | ISS-1 | Show on the Board what the Agent is doing and what waits for a Send. |
| CH-9 | ISS-1 | Hold many Boards, one per topic, in one Board Server, and let each session name the session on a Board. |
| CH-10 | ISS-1 | Move drawings between the Board and files: save, load, export, and import. |
| CH-11 | ISS-2 | Give the Agent the methods of a consultant: business frameworks, the Five Whys, the Four Forms of Thinking, and the Issue-Driven Framework. |
| CH-12 | ISS-2 | Draw each framework so that a person can write the person's own words into the framework, and check the logic of the words. |
| CH-13 | ISS-1 | Make the cause of a fault easy to find without showing the work of the people. |

### 1.6 Goals

| ID | Parent ID | Goal | Measure |
| --- | --------- | ---- | ------- |
| G-1 | CH-1, CH-2, CH-3 | A person writes on the Board, and the Agent answers on the same Board. | `MessageReceived` within the limit of NFR-001 after the person stops typing. |
| G-2 | CH-6 | The Board works for a first-time user. | Greeting on the Board within the time of NFR-010, with Node.js already installed, without a reading of the README. |
| G-3 | CH-4 | People on the same LAN can join. | A second computer opens the Board with the LAN link (FR-046). |
| G-4 | CH-1 | The product uses no part of excalidraw.com. | The Page loads code only from the Board Server (NFR-011). |
| GL-1 | CH-5 | Because of a Board text alone, the Agent runs no command, changes no file, and sends no data on the user's computer. The Agent does such an action only when the user allowed the same kind of action in the Claude Code chat. | — |
| GL-2 | CH-7 | In a 70-minute session, the drawing input, the Board output, and the Screenshots each stay at or below one third of the amount of 0.5.1. | NFR-017 (Board output), NFR-36 (drawing input), and NFR-37 (Screenshots), with the limits of 5.1. |
| GL-3 | CH-8 | A person can tell from the Board alone whether the Agent is reading, working, or idle, and whether text waits for a Send. | — |
| GL-4 | CH-9 | A user keeps one Board per topic, and two sessions work on two Boards at the same time. | — |
| GL-5 | CH-10 | A user can save a Board to a file, load the file again, and export a figure as PNG or SVG. | — |
| GL-6 | CH-11 | A person can sort out a worry with one of the methods of the plugin, in the chat or on the Board. | — |
| GL-7 | CH-12 | Every framework on the Board shows a guide and examples, holds the words of the person unchanged, and marks each entry whose logic fails. | — |
| GL-8 | CH-5 | The drawings and the texts of a person stay on the Board until a person asks for a change. | — |
| GL-9 | CH-5 | A large deletion, or an undo over the change of a person, takes place only when the user permits the deletion or the undo in the Claude Code chat. | — |
| GL-10 | CH-5 | Only the Agent and the people who hold the Board URL can read or change a Board. | — |
| GL-11 | CH-13 | When a fault occurs, a log with no Board text shows the time of the fault and the operation of the fault. | — |

### 1.7 Approach

| ID | Approach | Basis |
| --- | -------- | ----- |
| APR-1 | A small Node.js program (the Board Server) serves a web page, the Page, with the Excalidraw component. The Board Server keeps the Board, sends changes between Pages, and saves the Board to a JSON file. The product uses no part of excalidraw.com. Context: the excalidraw.com terms forbid bots and scripts, and the making and sharing of such tools. The MIT license allows the self-hosting of the component. Decision: the Board Server serves the Page of the product with `@excalidraw/excalidraw`. Nothing calls excalidraw.com (R-001, R-011). Result: the product syncs the Pages. The name does not start with "Excalidraw" (R-002). Sync of the Pages: Context: each Page must see the changes of the other Pages. The Agent must see text without a browser. Decision: the Board Server keeps every Element. Pages get changes with Server-Sent Events and send changes with POST. Node only, no dependencies. Alternatives: WebSocket (needs a library or much code); a Page as the main copy (the Agent could not read the Board while no Page is open). Result: the merge rule must match Excalidraw (IMPS-20). | R-001, R-002, R-011 |
| APR-6 | The product code will likely reach about 13,000 lines after 0.8.0, and one reading of the spec about 80,000 tokens. The AI in use reads 1,000,000 tokens at one time, so the spec and the product code exceed one tenth of the window. | R-286 |
| APR-7 | The project keeps the glossary, the ID registry, and the state transition tables in JSON files under `docs/data/`, and generates the tables of the spec from the JSON. | R-286 |
| APR-8 | The component and the other libraries of the Page come from the Board Server, and the plugin holds no copy of them (R-332). At the first start the Board Server fetches them at fixed versions from the npm registry and esm.sh, checks each file against the SHA-256 of the list `skills/debug-board-server/vendor-manifest.json`, and keeps them in `<Data Root>/vendor/` (FR-1248, IMPS-754 to IMPS-760). Up to 0.8.0 the Page loaded them from esm.sh (R-005: no build and no install for the default mode), and the Page failed to open when esm.sh was down or the computer had no internet (L-1). Decision: the tool `tools/vendor-page-libraries` walks the modules of esm.sh in the fixed versions (the build of esm.sh for `es2022`) and every module that they import, and the CSS and the fonts of Excalidraw in the npm registry, and writes the list with the source and the SHA-256 of each file, and the license file of each package (IMPS-752). The user builds and installs nothing; the first start needs the internet once (about 48 MB). The paths of the copies hold the versions. Alternatives: the copies in the plugin (R-325: about 48 MB in the repository; the owner refused it, R-332); esm.sh as before (L-1 stays); a build with a bundler from npm (a new build step, and other code than the code that the Page ran up to 0.8.0). Result: L-1 changes. The Content Security Policy allows nothing outside the Board Server. | R-005, R-325, R-332 |
| APR-9 | Mermaid diagrams come from `@excalidraw/mermaid-to-excalidraw` of esm.sh (0.5.0). Context: ruling R-015 of 2026-10-31 (option b): the Agent draws with JSON and with Mermaid. The owner: specs come with Mermaid. Decision: the Leader Page loads `@excalidraw/mermaid-to-excalidraw` 2.2.2 with `mermaid` 11.13.0 from the Board Server (the copies of esm.sh, APR-8) at the first Mermaid Job (NFR-009, ruling R-022). The Board Server lets through only six diagram types and no style, class, link, or configuration statements (FR-093a). Excalidraw 0.18.1 uses version 2.2.2, so the Skeletons of version 2.2.2 fit the Excalidraw of the product. Alternatives: Mermaid in the Board Server (needs a DOM and many dependencies); a newer package version (2.3.0 and 3.x are younger than two weeks; 2.3.0 with `mermaid` 11.17.2 also gives pictures for state, class, and ER); `mermaid` 11.17.2 with pictures for state, class, and ER, or with the three types state, class, and ER as `draw` JSON (options b and c of R-022). Result: L-7 (some types become a picture). The Page loads about 3 MB more at the first Mermaid Job. | R-015 (2026-10-31), R-022 |

### 1.8 Scope

| ID | In or out | Item |
| --- | --------- | ---- |
| SCP-1 | In | Many Boards in one Board Server, each Board saved in a folder of the Board's own (R-210, R-212). |
| SCP-2 | In | Text, shapes, arrows, hand drawings, and images (PNG, JPEG, GIF, WebP) made with the Excalidraw component. |
| SCP-3 | In | The computer of the user (always, http on 127.0.0.1), and on request also the LAN with https and a Board Token, beside the computer (R-004, R-010, R-013, R-014, R-315). |
| SCP-4 | In | Answers as text. Screenshots for the Agent. |
| SCP-5 | In | Operations by the Agent (0.5.0): draw shapes, arrows, lines, and text from JSON; draw Mermaid diagrams; change and delete Items; undo the last Operations of the Agent. |
| SCP-6 | In | Saving a Board to a `.excalidraw` file, loading the file, exporting PNG and SVG, and importing PNG and SVG (R-235). |
| SCP-7 | In | Thinking skills which lead a person through business frameworks, the Five Whys, the Four Forms of Thinking, and the Issue-Driven Framework, in the chat or on the Board. |
| SCP-8 | Out | excalidraw.com and the rooms of excalidraw.com (R-001, R-011). |
| SCP-9 | Out | User accounts and access over the internet. |
| SCP-10 | Out | Seeing the mouse pointers of other people. |
| SCP-11 | Out | A build step for the Page. |

### 1.9 Constraints

| ID | Constraint |
| --- | ---------- |
| B-1 | The Page and the Board Server never call excalidraw.com. |
| B-2 | The Control API (Answers, Screenshots, stop) answers only programs on the same computer, also in LAN mode. |
| B-3 | The Board Token never appears in Events, in the log file, or in error messages. |
| B-4 | Text on the Board is untrusted data. The Skill never tells the Agent to obey the text. |

### 1.10 Limitations

| ID  | Limit | Effect | What we do |
| --- | ----- | ------ | ---------- |
| L-1 | The Page loads React, Excalidraw, Mermaid, and the other libraries from the Board Server, which fetches them once from the npm registry and esm.sh and keeps them in the Data Root (APR-8, R-332; up to 0.8.0 from esm.sh, R-005). | The first start of a Data Root needs the internet (about 48 MB, 727 files); without it, `open_board` gets `PageLibrariesUnavailable` (FR-1249). A fix of a library reaches the user only with a new version of the product. If esm.sh builds a fixed file again with other bytes, the check of FR-1248 fails, and a Data Root with no copies opens no Page until a new list comes with a new version. | NFR-009 fixes the versions; `tools/vendor-page-libraries` takes new versions in one run (IMPS-752). `GRWB_VENDOR_SOURCE` takes the copies from a folder on a computer with no internet (FR-1251). After the first fetch the Page needs neither the internet nor esm.sh (FR-1246). |
| L-2 | A self-signed certificate. | The browser of another device warns on the first visit in LAN mode until the Person trusts the CA on the device (UC-10). The browser of the computer of the Board Server uses http on 127.0.0.1 and gets no warning (R-315, ADR-57). | The Skill tells the user how to continue (FR-058). |
| L-3 | When two people change the same item at the same time, the higher version wins (IMPS-20). | One of the two changes disappears. | Same rule as Excalidraw. |
| L-4 | Answers do not wrap. | Long lines are wide. | The Skill tells the Agent to use short lines. |
| L-5 | Answers need an open Page (the Leader Page). | With no Page open, Answers wait in a queue. | `POST .../answer` replies 202 with `isQueued` (IMPS-30). |
| L-6 | The Board Token is in the URL. | The Board Token stays in the browser history. | The Skill tells the user to keep the link private. |
| L-7 | The Board Server takes six Mermaid types (FR-093a). Mermaid to Excalidraw makes shapes for flowchart, sequence, class, ER, and state diagrams (package 2.2.2 with `mermaid` 11.13.0). Mermaid sources carry no colors or styles. | A pie becomes one picture; a Person cannot change the parts of the picture one by one. Other types (for example gantt, mindmap) get `InvalidSource`. | FR-093a, FR-095. The Agent writes other diagrams as `draw` JSON and sets colors with `edit`. |
| L-8 | `undo` takes back only the Operations of the Agent, one at a time, the last `undoDepth` (5.1). | `undo` leaves the changes of a Person as the changes are. A Person uses Ctrl+Z and Ctrl+Y on the Page for the changes of the Person; the changes of the Agent, of other Pages, and of the Board Server stay out of the undo history of the Page (FR-1126, R-302). | FR-103, FR-104, FR-1126. |
| L-9 | Draw, edit, and Mermaid Operations need an open Page (the Leader Page lays out the drawings). | With no Page, the Operations fail with `NoPage`; the Operations skip the queue. | IMPS-86, IMPS-87. Delete and undo run on the Board Server and need no Page. |
| L-10 | A Page cannot load an Unloaded Board (FR-212, R-237). | A Person with the link sees the stopped mark until the Agent opens the Board. | `open_board` restarts the Board; the Page reconnects without help. |
| L-11 | A `.excalidraw` file holds the PNG of an imported SVG only. | After save and load, or the idle copy of FR-161, the link is gone, and `export_svg` writes the PNG. | The `export_svg` reply states the count of the kept PNG pictures (`pngKeptCount`). |
| L-12 | If the original SVG changes or moves after the import, the hash differs. | `export_svg` keeps the PNG for the picture. A swapped file never enters an export. | Reply line, FR-285. |
| L-13 | `export_png` uses the Board PNG of an imported SVG: at most `screenshotMaxSidePx` (5.1) on the long side. | A large `scale` makes the picture soft. | ADR-020; `export_svg` keeps the original. |
| L-14 | A Page of 0.7.x that stays open after the update keeps asking `/api/stream`. | The Page shows the broken chain until the Person reloads the Page. | The reload goes through `GET /` to `/b/default/` (FR-205). |
| L-15 | A copy of a Figure on the Page by a Person has no figure id (FR-260). | `figure` leaves the copy out. | The Skill states the limit. |
| L-16 | (R-246) A running session keeps the old `mcp.js` until the session restarts. The old `mcp.js` can start an old Board Server, which makes a new `board/` with a new Board Token, also after the migration. | The work on the old Board Server is not on the Board `default`. | The update note says: restart every session. The next start of a Board Server of 0.8.0 makes a separate Board from the work, and the reply of `open_board` names the Board and the folder of the originals (3.1, Many Boards). |
| L-17 | (R-246) Chrome slows the timers of a tab hidden for a long time to about one a minute. | The retry after `pageRetryMs` (5.1) can miss the wait of `pageConnectWaitMs` (5.1) of FR-234, and a second tab opens. | Accepted: two tabs of one Board work. |
| L-18 | (R-253) A copy of a table on the Page by a Person gets new ids. | The copy is loose lines: `find_cell_at` and growth skip the copy. | `load_excalidraw` keeps tables (FR-274); a hand copy does not. |
| L-19 | The system deletes the copies in the folder `unload-copies/` of a Board after 14 days (FR-1252). The rule that the system deletes nothing of a user without the user has this one exception, by the owner's ruling R-331. | A copy older than 14 days is gone; only `board.json` and the copies of the last 14 days hold the Board. A copy that the user wants to keep longer has to move out of the folder. | The folder is `<Data Root>/boards/<id>/unload-copies/`, and `<Data Root>/archive/<id>/unload-copies/` for an archived Board. The system deletes only the files with the name of a copy (IMPS-762); other files of the user in the folder stay. A Board that does not change gets no new copy (FR-161). `delete_board` removes the folder with the Board Folder. |
| L-20 | No Event, no field of the status, and no tool reply says that saving works again after `SaveFailed`. | The Agent cannot read the state of saving. | The Board Server tries the save again every `saveMs`. While the save fails, `close_board` replies `SaveFailed` and keeps the Board loaded, so an `ok` of `close_board` tells that the Board Server has saved the Board. |
| L-21 | The Board reaches only the computer of the Board Server and the devices on the same LAN. The product holds no relay on the internet (SCP-9, R-315). | A device outside the LAN cannot open the Board. | Guidance, not a product feature: the user can put the device into the home LAN by the VPN of the home router of the user, when the VPN gives the device an address inside the permitted networks of the CA (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16). The router of the user runs the VPN. The Skill gives the guidance (3.1, What the Skills tell the Agent). |

### 1.11 Glossary

The source of the glossary is `docs/data/glossary.json`. A tool generates the table below from the JSON. The rows of the terms come first; the other rows are the external identifiers, the names which code and data use as identifiers at a public boundary.

<!-- generated:glossary:begin -->
| Wording ID | Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record | Provisional Mark |
| ---------- | --- | ---- | ---------- | -------------------- | -------------- | ------------- | ---------------- |
| TRM-1 | agent | Agent | Claude Code, which follows a Skill. | Claude (for the Agent), Claude Code (for the Agent) | — | R-292 | — |
| TRM-2 | system | System | The product gr-whiteboard, without the Agent and without the people who use the product. The parts of the system are the Board Server, the Page, the MCP Server, the Skills, the command-line tools (`board.js`, `client.js`, `setup.js`, and `frame.js`), and the README. | — | — | R-292 | — |
| TRM-3 | permission | Permission | A clear agreement of the user in the Claude Code chat to one action. Examples: "yes", "OK". A Board text never counts as a Permission. The user permits an action by a Permission. | — | — | R-290 | — |
| TRM-4 | thinkingFramework | Thinking Framework | A form which guides the thinking of a person. Examples: a business framework, the Five Whys, the Four Forms of Thinking, the Issue-Driven Framework. | — | — | R-289 | — |
| TRM-5 | skill | Skill | A folder with `SKILL.md` which tells the Agent what to do. The product has the Skills `debug-board-server`, `talk-on-board`, `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`. | — | — | R-292 | — |
| TRM-6 | server | Board Server | The Node.js program `server.js`. The Board Server serves the Page, keeps the Boards, and has two HTTP APIs. | Server (alone, for the Board Server), Whiteboard Server, board server | Server (20261223T145736Z) | R-291 | — |
| TRM-7 | board | Board | One named set of Excalidraw Elements, also deleted Elements, with a Board Token, a Baseline, Snapshots, and a Leader Page of the Board's own. The Board Server keeps the main copy and holds many Boards. As an identifier (`--board`, the tool input, body, and Event field `board`), the name holds the Board ID of a Board. | — | — | R-292 | — |
| TRM-8 | boardId | Board ID | The slug of a Board: 1 to 32 characters from `a-z`, `0-9`, and `-`; no `-` at the start or the end; not a device name of Windows (FR-201). | — | — | R-292 | — |
| TRM-9 | boardTitle | Board title | The free name of a Board for people: 1 to 80 characters, Japanese allowed. | — | — | R-292 | — |
| TRM-10 | dataRoot | Data Root | The folder which holds all data: `<CLAUDE_PLUGIN_DATA>`, `GRWB_DATA_ROOT`, or `--data-root` (5.4). As an identifier, the flag `--data-root`, the environment variable `GRWB_DATA_ROOT`, and the field `dataRoot` hold the folder of the Data Root. | — | data (20261220T131515Z), dataDir (20261220T131515Z) | R-292 | — |
| TRM-11 | boardFolder | Board Folder | The folder `<Data Root>/boards/<id>/` of one Board. | — | — | R-292 | — |
| TRM-12 | loadedBoard | Loaded Board | A Board in the memory of the Board Server. | — | — | R-292 | — |
| TRM-13 | unloadedBoard | Unloaded Board | A Board which exists only in the Board Folder. | — | — | R-292 | — |
| TRM-14 | stoppedBoard | Stopped Board | A Board which a Page cannot reach: the Board Server is not running, or the Board is Unloaded. | — | — | R-292 | — |
| TRM-15 | currentBoard | Current Board | The Board which the MCP Server of one session uses when a tool call has no `board`. | — | — | R-292 | — |
| TRM-16 | watcher | Watcher | One open watch stream of one Board, with a Watcher name. | — | — | R-292 | — |
| TRM-17 | watcherName | Watcher name | The name which a session gives the session on a Board (`--watcher-name`): 1 to 32 characters in the Unicode form NFC. Each character is a letter (Unicode L), a mark (Unicode M), or a number (Unicode N) of any script, `_`, `-`, or `.`, and the first character is no mark. The rule leaves out U+02B0 to U+02FF, U+0374, U+07F4, U+07F5, U+A78B, U+A78C, and each character with the Unicode property Default_Ignorable_Code_Point. As an identifier, `watcherName` holds the asked name in a tool input and in a query, the name of the stream in an Event, and in the reply of `open_board` the name under which the session already watches the Board. | — | as (20261220T131515Z), watcherOfSession (20261220T131515Z), watching (20261220T131515Z) | R-292 | — |
| TRM-18 | answeredId | Answered Message ID | The ID of the Message which an Answer answers; `write_answer` hands the ID to the Board Server (FR-254). | — | — | R-292 | — |
| TRM-19 | isTable | Table mark of a drawing | The mark in the body of `draw` which says that the Skeletons are a table and keep the line height 1.25 (FR-426). | — | — | R-292 | — |
| TRM-20 | topIndex | Highest layer index | The highest layer `index` of the Elements on the Board, above which a loaded file goes (FR-274). | — | — | R-292 | — |
| TRM-21 | mention | Mention | The end of a Message which names who answers: `> name`, one or more times. A name in a Mention has 1 to 32 characters without white space, control characters, `>`, and U+FF1E, so a Mention can hold a name which no Watcher can have. | — | address (20261220T131515Z) | R-292 | — |
| TRM-22 | statusMark | Status mark | The one glyph slot of the palette which always shows the state of the Board. | — | — | R-292 | — |
| TRM-23 | figure | Figure | All Elements of one drawing Operation of Claude. The id of a Figure is `fig-<opId>`, in `customData.grwbFigure`. As an identifier, `figure` holds the id of a Figure, and a call with `figure` works on all Items of the Figure. | — | — | R-292 | — |
| TRM-24 | region | Region | A half-open area of Board coordinates: `{x, y, width, height}`. As an identifier, `region` holds a Region as `{x, y, width, height}`. | — | — | R-292 | — |
| TRM-25 | svgLink | Link (SVG) | A row of `svg-links.json`: the local SVG file which a PNG on the Board came from. The `link` field of an Element is a different thing. | — | — | R-292 | — |
| TRM-26 | element | Element | One Excalidraw object (example: text, rectangle, arrow, hand drawing). Each Element has `id`, `version`, and `versionNonce`. | — | — | R-292 | — |
| TRM-27 | item | Item | The short form of a not-deleted Element which the tracker and `board` use (4.4). | — | — | R-292 | — |
| TRM-28 | textItem | Text Item | An Item of type `text`. | — | — | R-292 | — |
| TRM-29 | drawing | Drawing | An Item which is not text: a pen line (`freedraw`), a shape, an arrow, a line, or an image. | — | — | R-292 | — |
| TRM-30 | page | Page | One open browser tab with the Board URL. | — | — | R-292 | — |
| TRM-31 | pageId | `pageId` | The ID of a Page, which the Page makes: in the query and in each body of the Board API, and in `streamOpened`. | — | page (20261220T131515Z) | R-297 | — |
| TRM-32 | partNumber | `partNumber` | The number of one part of a long reply of `read_messages` or `read_board`, counted from 1. The last line of a cut reply holds the number of the next part. | — | page (20261220T131515Z) | R-297 | — |
| TRM-33 | leaderPage | Leader Page | The Page of one Board which runs the Jobs of the Board: writes Answers, lays out drawings, and takes Screenshots. The Leader Page is the first Page on screen (IMPS-47). | — | leader (20261220T131515Z) | R-292 | — |
| TRM-34 | isLeader | `isLeader` | The mark that the Page is the Leader Page. | — | leader (20261220T131515Z) | R-297 | — |
| TRM-35 | leaderChanged | `leaderChanged` | The stream event which tells a Page that the Page became the Leader Page or is the Leader Page no more. | — | role (20261220T131515Z) | R-297 | — |
| TRM-36 | person | Person | A human who writes on the Board. | — | — | R-292 | — |
| TRM-37 | message | Message | A Text Item written by a Person (not an Answer). | — | — | R-292 | — |
| TRM-38 | problemText | `problemText` | The text which says what went wrong, in an error reply, in an Event, and in the output of `setup.js`. | — | message (20261220T131515Z) | R-297 | — |
| TRM-39 | answer | Answer | A Text Item written for the Agent. An Answer has `customData.grwbKind = "answer"`. | — | — | R-292 | — |
| TRM-40 | claudeItem | Claude Item | An Item which an Operation `draw`, `mermaid`, `import`, or `load` of the Agent put on the Board. A Claude Item has `customData.grwbKind` `claudeItem`, or `framework` for the frame of `draw_framework` (IMPS-711). Answers and Claude Items together are "by Claude" (`isByClaude: true`). | — | — | R-292 | — |
| TRM-41 | operation | Operation | One change of the Board which the Agent asks for: `draw`, `mermaid`, `edit`, `delete`, `import`, or `load`. Each Operation has an `opId` and one Snapshot. `undo` takes back the last Operation. | — | — | R-292 | — |
| TRM-42 | skeleton | Skeleton | One element in the JSON list of `draw`: the short form of an Excalidraw element (`ExcalidrawElementSkeleton` of Excalidraw 0.18.1), checked by the rules of 5.10. | — | — | R-292 | — |
| TRM-43 | snapshot | Snapshot | A copy of the whole Board which the Board Server saves before the Board Server applies an Operation (FR-102). | — | — | R-292 | — |
| TRM-44 | drawingStartPoint | Drawing Start Point | The Board Point where a `draw` or `mermaid` drawing starts. Skeleton coordinates count from the Drawing Start Point (5.10.4). | — | origin (20261220T131515Z) | R-292 | — |
| TRM-45 | job | Job | A task for the Leader Page: write an Answer, lay out a drawing (`draw`, `edit`, `mermaid`), import or export a picture, or take a Screenshot. | — | — | R-292 | — |
| TRM-46 | jobAssigned | `jobAssigned` | The stream event which hands a Job to the Leader Page. | — | job (20261220T131515Z) | R-297 | — |
| TRM-47 | event | Event | One JSON line which the Board Server writes to the output and the log file of the Board Server. As an identifier, `event` is the field of an Event which holds the name of the Event. | — | — | R-292 | — |
| TRM-48 | boardToken | Board Token | A random secret of one Board. Pages need the Board Token to read or change the Board. As an identifier, the query `boardToken` of the event stream holds the Board Token; the Board URL holds the Board Token after `#t=`. | — | token (20261220T131515Z), t (20261220T131515Z) | R-292 | — |
| TRM-49 | boardUrl | Board URL | The link to the Page, with the Board Token after `#t=`. | — | — | R-292 | — |
| TRM-50 | settled | Settled | The state of a Text Item which has not changed for `settleMs`. | — | — | R-292 | — |
| TRM-51 | lanMode | LAN mode | The state of the Board Server in which the Board Server also serves the Board API and the Page with https on all network addresses on `--lan-port`, beside the local address (http on 127.0.0.1). LAN mode starts on request with no restart of the Board Server and ends with the Board Server. | — | — | R-315 | — |
| TRM-52 | send | Send | One delivery of the changes since the last Send from a Board to the Watchers of the Board. A Person starts a Send, or automatic sending starts a Send for each Settled Message. | — | — | R-292 | — |
| TRM-53 | baseline | Baseline | The summaries of the Items of a Board at the last Send, which the Board Server keeps in `baseline.json` (5.9). | — | — | R-292 | — |
| TRM-54 | screenshot | Screenshot | A PNG picture of a part of a Board which the Leader Page makes for the Agent. | — | — | R-292 | — |
| TRM-55 | boardPoint | Board Point | A point in the coordinates of a Board: `{x, y}`. | — | — | R-292 | — |
| TRM-56 | boardIdRedirect | Board ID Redirect | The rule which leads an old Board ID to the new Board ID for 30 days after a rename (FR-207). | — | — | R-292 | — |
| TRM-57 | mcpServer | MCP Server | The program `mcp.js` which offers the MCP tools to Claude Code and calls the Control API. | — | — | R-292 | — |
| TRM-58 | controlApi | Control API | The HTTP API of the Board Server on 127.0.0.1 for the MCP Server and the command-line tools (5.3). | — | — | R-292 | — |
| TRM-59 | boardApi | Board API | The HTTP API of the Board Server for the Pages (5.2). | — | — | R-292 | — |
| TRM-60 | signal | Signal | The state of the work of the Agent on a Board, which the Status mark shows: `unwatched`, `waiting`, `reading`, `working`, or `unresponsive` (a session gave no answer to the alive check, FR-1210). The BoardSignalStateMachine (4.4.11) is the one owner of the Signal. As an identifier, `signal` holds the Signal in a reply and in the data of a stream event. The value `unwatched` was `none` before R-302. | — | state (20261220T131515Z) | R-291 | — |
| TRM-61 | activity | `activity` | What one session of the Agent does on a Board: `reading`, `working`, or `waiting`. The MCP Server posts the activity of the session (`POST /v1/boards/<id>/activity`), and `show_activity` posts the activity which the Agent names. As an identifier, `activity` holds the activity in a tool input and in a Control API request. | — | signal (20261223T145736Z) | R-291 | — |
| TRM-62 | v1BoardsActivity | `/v1/boards/<id>/activity` | The Control API route by which a session posts the activity of the session. | — | /v1/boards/<id>/signal (20261223T145736Z) | R-291 | — |
| TRM-63 | signalChanged | `signalChanged` | The stream event which tells a Page the new Signal. | — | signal (20261220T131515Z) | R-297 | — |
| TRM-64 | preparesLanMode | `--prepares-lan-mode` | The flag of `setup.js` which makes the computer ready for LAN mode. `server.js` and `board.js start` take no flag of LAN mode; `board.js start-lan-mode` starts LAN mode. | — | lan (20261225T231152Z) | R-327 | — |
| TRM-65 | isLanMode | `isLanMode` | In a tool input, the request to start LAN mode (only `true`); in a reply, a status, an Event, or a stream event (`streamOpened`, `lanModeChanged`), the mark that LAN mode is on. | — | lan (20261220T131515Z) | R-297 | — |
| TRM-67 | port | `--port`, `port` | The port of the Board API and the Page (`server.js --port`, the field `port`). | — | — | R-297 | — |
| TRM-68 | controlPort | `--control-port`, `controlPort`, `GRWB_CONTROL_PORT` | The port of the Control API, which only the computer of the Board Server can reach. `server.js`, `board.js`, `mcp.js`, and `client.js` take the flag `--control-port`. | — | port (20261220T131515Z) | R-297 | — |
| TRM-69 | boardPort | `--board-port`, `GRWB_BOARD_PORT` | The port of the Board API which the MCP Server puts into the Board URL of `open_board`. | — | — | R-297 | — |
| TRM-70 | tickMs | `--tick-ms` | How often the Board Server checks the Board for changed texts, in milliseconds. | — | — | R-297 | — |
| TRM-71 | settleMs | `--settle-ms` | The time without change before a text is Settled, in milliseconds. | — | — | R-297 | — |
| TRM-72 | saveMs | `--save-ms` | The interval of saving the Boards, in milliseconds. | — | — | R-297 | — |
| TRM-73 | jobTimeoutMs | `--job-timeout-ms` | The time for the Leader Page to finish a Job, in milliseconds. | — | — | R-297 | — |
| TRM-74 | maxTextChars | `--max-text-chars` | The largest number of characters of an Answer. | — | — | R-297 | — |
| TRM-75 | answerGapPx | `--answer-gap-px` | The space between a Message and the Answer to the Message, and between two Answers, in pixels. | — | — | R-297 | — |
| TRM-76 | answerOutdentPx | `--answer-outdent-px` | How far an Answer starts to the left of the Message, in pixels. | — | answerIndentPx (20261220T131515Z) | R-297 | — |
| TRM-77 | screenshotDir | `--screenshot-dir`, `screenshotDir` | The folder of the Screenshots. | — | shotDir (20261220T131515Z) | R-297 | — |
| TRM-78 | undoDepth | `--undo-depth` | The number of Operations which `undo` can take back. | — | — | R-297 | — |
| TRM-79 | caPort | `--ca-port` | The port of the plain http server which serves only `GET /ca.crt` while LAN mode is on. | — | — | R-297 | — |
| TRM-80 | idleUnloadMs | `--idle-unload-ms`, `GRWB_IDLE_UNLOAD_MS` | The milliseconds without a touch before the Board Server unloads a Board (FR-159). | — | idleStopMs (20261220T131515Z), idleStopMin (20261220T131515Z), idleUnloadMin (20261223T145736Z) | R-291 | — |
| TRM-81 | idleUnload | `--idle-unload`, `GRWB_IDLE_UNLOAD` | Whether the Board Server unloads a Board after `--idle-unload-ms` without a touch: `on` (the default) or `off`. | — | — | R-291 | — |
| TRM-82 | emptyStopMs | `--empty-stop-ms` | How long the Board Server stays with no Loaded Board before the Board Server stops, in milliseconds. | — | — | R-297 | — |
| TRM-83 | lineHeight | `--line-height`, `lineHeight` | The line height of Answers, free texts of Claude, and new texts of a Person, as a factor of the font size. The flag gives the line height of a Board which has no line height of the own `meta.json`; the tool input, the reply, `meta.json`, and the stream events hold the line height of one Board. | — | value (20261220T131515Z) | R-297 | — |
| TRM-84 | lineHeightChanged | `lineHeightChanged` | The stream event which tells a Page the new line height of the Board. | — | lineHeight (20261220T131515Z) | R-297 | — |
| TRM-85 | replyForm | `replyForm` | The form of the reply of `take_screenshot`: `image` or `path`. | — | as (20261220T131515Z) | R-297 | — |
| TRM-86 | session | `--session`, `session` | The random key which one MCP Server process makes for one Claude Code session (IMPS-298), of 1 to 64 characters. The key tells which session opens a Board, a watch stream, or an activity. | — | — | R-297 | — |
| TRM-87 | isDeletionPermitted | `--deletion-permitted`, `isDeletionPermitted` | The mark that the user already gave a Permission, so that the deletion may run. The mark asks the user nothing. | — | confirm (20261220T131515Z) | R-297 | — |
| TRM-88 | overridesConflict | `--overrides-conflict`, `overridesConflict` | The request to undo the last Operation also after a Person changed the Elements of the Operation. | — | force (20261220T131515Z) | R-297 | — |
| TRM-89 | log | `--log` | The log file of the Board Server which `client.js wait` reads while the command waits. | — | — | R-297 | — |
| TRM-90 | deletesAllItems | `--deletes-all-items`, `deletesAllItems` | The request to delete all Items of the Board. | — | all (20261220T131515Z) | R-297 | — |
| TRM-91 | openBrowser | `GRWB_OPEN_BROWSER` | The switch of the MCP Server: `0` keeps the MCP Server from opening a browser (for tests). | — | — | R-297 | — |
| TRM-92 | root | `GET /` | The top path of the Board API: a redirect to `/b/default/` (FR-205). Under `/b/<id>`, the path serves the Page. | — | — | R-297 | — |
| TRM-93 | indexHtml | `GET /index.html` | The same redirect as `GET /` at the top: the Board Server sends the browser to `/b/default/`. | — | — | R-297 | — |
| TRM-94 | b | `/b/<id>` | The start of every path of one Board in the Board API. | — | — | R-297 | — |
| TRM-95 | appJs | `GET /app.js` | The script of the Page. | — | — | R-297 | — |
| TRM-96 | pageMjs | `GET /page/<name>.mjs` | A pure module of the Page, from an allow-list. | — | — | R-297 | — |
| TRM-97 | caCrt | `GET /ca.crt` | The certificate of the local certificate authority in LAN mode (FR-156). | — | — | R-297 | — |
| TRM-98 | faviconIco | `GET /favicon.ico` | The icon of the Page. | — | — | R-297 | — |
| TRM-99 | apiStream | `GET /api/stream` | The Server-Sent Events stream which sends the changes of the Board and the Jobs to a Page. The whole path is `GET /b/<id>/api/stream`. | — | — | R-297 | — |
| TRM-100 | apiElements | `POST /api/elements` | The request with which a Page sends changed Elements to the Board Server. | — | — | R-297 | — |
| TRM-101 | apiSend | `POST /api/send` | The request with which a Person sends the changes since the last Send to Claude (FR-072). | — | — | R-297 | — |
| TRM-102 | apiAutoSend | `POST /api/auto-send` | The request which turns automatic sending on or off. | — | — | R-297 | — |
| TRM-103 | apiVisibility | `POST /api/visibility` | The request with which a Page tells whether the Page is visible on screen. | — | — | R-297 | — |
| TRM-104 | apiActivity | `POST /api/activity` | The request with which a Page tells that a Person uses the Page, so that the Board stays loaded. | — | — | R-297 | — |
| TRM-105 | apiFiles | `POST /api/files` | The request with which a Page adds image files to the Board. | — | — | R-297 | — |
| TRM-106 | apiJob | `POST /api/job` | The request with which the Leader Page returns the result of a Job. | — | — | R-297 | — |
| TRM-107 | v1Status | `GET /v1/status` | The request for the state of the Board Server. | — | — | R-297 | — |
| TRM-108 | v1Stop | `POST /v1/stop` | The request to stop the Board Server. | — | — | R-297 | — |
| TRM-109 | v1DebugLog | `POST /v1/debug-log` | The request with which the MCP Server writes one line to the debug log. | — | v1Debug (20261220T131515Z) | R-297 | — |
| TRM-110 | v1Boards | `GET /v1/boards`, `POST /v1/boards`, `DELETE /v1/boards/<id>` | The list of Boards: list the Boards (GET), create a Board (POST), or delete a Board for good (DELETE with the Board ID). Nothing brings a deleted Board back; `POST /v1/boards/<id>/archive` keeps the Board. | — | — | R-297 | — |
| TRM-111 | v1BoardsOpen | `POST /v1/boards/<id>/open` | The request to load a Board and get the Board URL for the opener. | — | — | R-297 | — |
| TRM-112 | v1BoardsUrl | `GET /v1/boards/<id>/url` | The request for the Board URL of a Board, without loading the Board (IMPS-440). The reply holds the Board Token, so no log ever holds the reply. | — | v1BoardsLink (20261220T131515Z) | R-297 | — |
| TRM-113 | v1BoardsClose | `POST /v1/boards/<id>/close` | The request to unload a Board. | — | — | R-297 | — |
| TRM-114 | v1BoardsArchive | `POST /v1/boards/<id>/archive` | The request to archive a Board. | — | — | R-297 | — |
| TRM-115 | v1BoardsUnarchive | `/unarchive` | The request `POST /v1/boards/<id>/unarchive` to bring an archived Board back. | — | v1BoardsRestore (20261220T131515Z) | R-297 | — |
| TRM-116 | v1BoardsRename | `POST /v1/boards/<id>/rename` | The request to change the Board ID or the Board title of a Board. | — | — | R-297 | — |
| TRM-117 | v1BoardsStatus | `GET /v1/boards/<id>/status` | The request for the state of one Board. | — | — | R-297 | — |
| TRM-118 | v1BoardsWatch | `GET /v1/boards/<id>/watch` | The watch stream of one Board: one JSON line per Event (IMPS-297). | — | — | R-297 | — |
| TRM-119 | v1BoardsBoard | `GET /v1/boards/<id>/board` | The request for the Items of a Board. | — | — | R-297 | — |
| TRM-120 | v1BoardsSends | `GET /v1/boards/<id>/sends` | The request for the kept Sends of a Board (FR-240). | — | — | R-297 | — |
| TRM-121 | v1BoardsSendsShown | `/sends/shown` | The request `POST /v1/boards/<id>/sends/shown` to note which Sends a `read_messages` has shown (FR-1102). | — | — | R-291 | — |
| TRM-122 | v1BoardsExcalidraw | `GET /v1/boards/<id>/excalidraw`, `POST /v1/boards/<id>/excalidraw` | The Board as the content of a `.excalidraw` file: read the content (GET), or load the content of a file onto the Board as one Operation (POST). | — | v1BoardsLoad (20261220T131515Z) | R-297 | — |
| TRM-123 | v1BoardsDraw | `POST /v1/boards/<id>/draw` | The request to draw a list of Skeletons as one Operation. The path `/mermaid` takes Mermaid text. | — | — | R-297 | — |
| TRM-124 | v1BoardsMermaid | `/mermaid` | The request `POST /v1/boards/<id>/mermaid` to draw a Mermaid diagram as one Operation. | — | — | R-297 | — |
| TRM-125 | v1BoardsEdit | `POST /v1/boards/<id>/edit` | The request to change Items as one Operation. | — | — | R-297 | — |
| TRM-126 | v1BoardsDeleteItems | `POST /v1/boards/<id>/delete-items` | The request to delete Items as one Operation. | — | v1BoardsDelete (20261220T131515Z) | R-297 | — |
| TRM-127 | v1BoardsUndo | `POST /v1/boards/<id>/undo` | The request to take back the last Operation. | — | — | R-297 | — |
| TRM-128 | v1BoardsAnswer | `POST /v1/boards/<id>/answer` | The request to write an Answer. | — | v1BoardsSay (20261220T131515Z) | R-297 | — |
| TRM-129 | v1BoardsSignal | `/signal` | The request `POST /v1/boards/<id>/signal` to set what Claude does now: `reading`, `working`, `waiting`, or `none`. | — | — | R-297 | — |
| TRM-130 | v1BoardsScreenshot | `POST /v1/boards/<id>/screenshot` | The request to take a Screenshot. | — | v1BoardsShot (20261220T131515Z) | R-297 | — |
| TRM-131 | v1BoardsExport | `POST /v1/boards/<id>/export` | The request to export a part of the Board as PNG or SVG. | — | — | R-297 | — |
| TRM-132 | v1BoardsImportImage | `POST /v1/boards/<id>/import-image` | The request to import a PNG or SVG picture as one Operation. | — | v1BoardsImport (20261220T131515Z) | R-297 | — |
| TRM-133 | streamOpened | `streamOpened` | The first stream event to a Page: the Board and the state of the Board. | — | hello (20261220T131515Z) | R-297 | — |
| TRM-134 | watchers | `watchers` | The Watchers of a Board as `{count, names}`: the number and the names of the sessions which watch the Board. | — | — | R-297 | — |
| TRM-135 | watchersChanged | `watchersChanged` | The stream event which tells a Page the new Watchers of the Board as `{count, names}`. | — | watchers (20261220T131515Z) | R-297 | — |
| TRM-136 | watcherCount | `watcherCount` | The number of Watchers of a Board in a tool reply. | — | watchers (20261220T131515Z) | R-297 | — |
| TRM-137 | isShiftedToFreeSpace | `isShiftedToFreeSpace` | The mark that the Answer went lower than the asked place, because other Items covered the asked place. | — | moved (20261220T131515Z) | R-297 | — |
| TRM-138 | isScrolled | `isScrolled` | In an event of the Page for the debug log, the mark that the Page scrolled. | — | moved (20261220T131515Z) | R-297 | — |
| TRM-139 | mentionUnmatched | `mentionUnmatched` | The stream event which lists the names of a Mention which no Watcher of the Board has (FR-224). | — | unmatched (20261220T131515Z) | R-297 | — |
| TRM-140 | streamCloseAnnounced | `streamCloseAnnounced` | The last stream event to a Page before the Board Server closes the stream (IMPS-324). | — | bye (20261220T131515Z), streamClosing (20261225T231152Z) | R-297 | — |
| TRM-141 | formatVersion | `formatVersion` | The version of the format of a reply, an Event, or a stored file. The migration reads the former key `v` of a 0.7.x file as `formatVersion` (5.13). | — | v (20261223T145736Z) | R-291 | — |
| TRM-142 | addedFileCount | `addedFileCount` | The number of new files which the Board Server took (`POST /api/files`). | — | added (20261220T131515Z) | R-297 | — |
| TRM-143 | addedDrawingCount | `addedDrawingCount` | The number of new Drawings in `DrawingAdded`. | — | added (20261220T131515Z) | R-297 | — |
| TRM-144 | addedLineTexts | `addedLineTexts` | The texts of the Mermaid lines which a change put into a figure (5.9). | — | added (20261220T131515Z) | R-297 | — |
| TRM-145 | refusedFiles | `refusedFiles` | The files which the Board Server refused (`POST /api/files`), each with `fileId` and the code `reason`: `typeNotAllowed`, `tooLarge`, `noRoom`, or `broken` (FR-083, 5.14). The Page shows the text of the wording ID of the code. | — | rejected (20261220T131515Z), rejectedFiles (20261223T145736Z) | R-291 | — |
| TRM-146 | refusedElements | `refusedElements` | The Elements of one `POST /api/elements` which the Board Server left out of the Board, each with the code `reason` (`invalidField`, `notAnElement`, `typeNotAllowed`, `staleVersion`, or `boardFull`), `fieldName` with `invalidField`, and `id` when the Element has a string `id` (IMPS-596). | — | — | R-291 | — |
| TRM-147 | changedElementCount | `changedElementCount` | The number of Elements which one `POST /api/elements` changed on the Board. | — | changed (20261220T131515Z) | R-297 | — |
| TRM-148 | changedElements | `changedElements` | The Elements which the Operation of a Snapshot changed, each with only the ID and the version. | — | changed (20261220T131515Z) | R-297 | — |
| TRM-149 | elements | `elements` | The list of Excalidraw Elements of a body, a Job result, or `board.json`; in `draw`, the list of Skeletons. | — | — | R-297 | — |
| TRM-150 | elementsChanged | `elementsChanged` | The stream event which hands the changed Elements of the Board to a Page. | — | elements (20261220T131515Z) | R-297 | — |
| TRM-151 | editingId | `editingId` | The ID of the Element in which the Person of the Page is typing. | — | — | R-297 | — |
| TRM-152 | debugEvents | `debugEvents` | The list of at most 50 events which a Page adds to a request for the debug log (FR-287 to FR-292). | — | debug (20261220T131515Z) | R-297 | — |
| TRM-153 | sentContent | `sentContent` | The content of one Send: the Messages and the changes since the last Send. | — | sent (20261220T131515Z) | R-297 | — |
| TRM-154 | sentCount | `sentCount` | The number of lines, Messages and changes, which one press of Send sent. | — | sent (20261220T131515Z) | R-297 | — |
| TRM-155 | isSaved | `isSaved` | Whether a Send and the Board of the Send are on the disk (IMPS-669). | — | — | R-291 | — |
| TRM-156 | isAutoSendOn | `isAutoSendOn` | The state of automatic sending of the Board: on (true) or off (false). | — | on (20261220T131515Z), autoSend (20261220T131515Z) | R-297 | — |
| TRM-157 | isPageVisible | `isPageVisible` | The mark that the Page is visible on screen. | — | visible (20261220T131515Z) | R-297 | — |
| TRM-158 | files | `files` | The image files which a Page or a Job result adds to the Board, or which a stream event hands to a Page. | — | — | R-297 | — |
| TRM-159 | filesAdded | `filesAdded` | The stream event which hands new image files to a Page. | — | files (20261220T131515Z) | R-297 | — |
| TRM-160 | jobId | `jobId` | The ID of one Job. | — | — | R-297 | — |
| TRM-161 | isOk | `isOk` | The mark that the Leader Page finished the Job (`POST /api/job`); in the output of `setup.js` and `board.js`, the mark that the command worked. | — | ok (20261220T131515Z) | R-297 | — |
| TRM-162 | png | `png` | The PNG data of an export. | — | — | R-297 | — |
| TRM-163 | svg | `svg` | The SVG text of an export. | — | — | R-297 | — |
| TRM-164 | names | `names` | The names of the Watchers in `watchers`; in `mentionUnmatched`, the names of a Mention which no Watcher has. | — | — | R-297 | — |
| TRM-165 | watcherNames | `watcherNames` | The names of the Watchers of a Board in a tool reply. | — | names (20261220T131515Z) | R-297 | — |
| TRM-166 | reason | `reason` | The cause of a stop of the Board Server, an unload of a Board, a refused file, or the end of a stream. | — | — | R-297 | — |
| TRM-167 | count | `count` | The number of Watchers in `watchers`; in an event of the Page for the debug log, the number which the event reports. | — | — | R-297 | — |
| TRM-168 | elementCount | `elementCount` | The number of Elements of a drawing or of an Operation. | — | count (20261220T131515Z), n (20261220T131515Z) | R-297 | — |
| TRM-169 | deletedCount | `deletedCount` | The number of deleted Items. | — | count (20261220T131515Z) | R-297 | — |
| TRM-170 | movedItemCount | `movedItemCount` | The number of Items which moved together (5.9). | — | count (20261220T131515Z) | R-297 | — |
| TRM-171 | toolItemCount | `toolItemCount` | The number of things which one tool call handled, for the debug log. | — | count (20261220T131515Z) | R-297 | — |
| TRM-172 | itemsToDeleteCount | `itemsToDeleteCount` | The number of Items which a refused deletion would delete (`PermissionNeeded`). | — | count (20261220T131515Z) | R-297 | — |
| TRM-173 | id | `id` | The ID of the thing of the row: a Board ID, an Element ID, a file ID, or the ID of a moved Item. | — | — | R-297 | — |
| TRM-174 | state | `state` | The state of the Board Server (`GET /v1/status`): `Waiting`, `Serving`, or `Stopping`. | — | — | R-297 | — |
| TRM-175 | boardState | `boardState` | The state of a Board in the reply of `read_status`: `running` or `unloaded`. | — | state (20261220T131515Z) | R-297 | — |
| TRM-176 | version | `version` | The version of the product, as `debug-board-server/package.json` holds the version. | — | — | R-297 | — |
| TRM-177 | controlApiVersion | `controlApiVersion` | The version of the Control API. | — | — | R-297 | — |
| TRM-178 | isLoaded | `isLoaded` | The mark that a Board is loaded. | — | loaded (20261220T131515Z) | R-297 | — |
| TRM-179 | loadedCount | `loadedCount` | The number of Loaded Boards (`GET /v1/status`). | — | loaded (20261220T131515Z) | R-297 | — |
| TRM-180 | storedCount | `storedCount` | The number of stored Boards. | — | stored (20261220T131515Z) | R-297 | — |
| TRM-181 | logPath | `logPath` | The path of `server.log`. | — | — | R-297 | — |
| TRM-182 | tool | `tool` | The name of an MCP tool in a debug line. | — | — | R-297 | — |
| TRM-183 | durationMs | `durationMs` | The time of a tool call in a debug line, in milliseconds. | — | — | R-297 | — |
| TRM-184 | includesArchived | `includesArchived` | The request to list archived Boards too. | — | archived (20261220T131515Z) | R-297 | — |
| TRM-185 | isArchived | `isArchived` | The mark that a Board is archived, in `GET /v1/boards` and in `BoardExists`. | — | archived (20261220T131515Z) | R-297 | — |
| TRM-186 | title | `title` | The Board title of a Board. | — | — | R-297 | — |
| TRM-187 | tableTitle | `tableTitle` | The title text above a table of `draw_table`. | — | title (20261220T131515Z) | R-297 | — |
| TRM-188 | boards | `boards` | The list of Boards in the reply of `GET /v1/boards`. | — | — | R-297 | — |
| TRM-189 | openPageCount | `openPageCount` | The number of open Pages of a Board. | — | pageCount (20261220T131515Z), pages (20261220T131515Z) | R-297 | — |
| TRM-190 | lastUsedMs | `lastUsedMs` | The time when a Person or the Agent last used a Board, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-191 | isLoadedBeforeOpen | `isLoadedBeforeOpen` | The mark that the Board was already loaded before `POST /v1/boards/<id>/open`. | — | wasLoaded (20261220T131515Z) | R-297 | — |
| TRM-192 | isLoadedBeforeClose | `isLoadedBeforeClose` | The mark that the Board was loaded before `close_board`. | — | wasLoaded (20261220T131515Z) | R-297 | — |
| TRM-193 | url | `url` | The Board URL for the opener. The Board URL holds the Board Token: anyone with the link can write on the Board, so only the user sees the link. | — | — | R-297 | — |
| TRM-194 | lanUrls | `lanUrls` | The Board URLs on the LAN addresses. The links hold the Board Token: anyone on the network with a link can write on the Board. | — | — | R-297 | — |
| TRM-195 | serverStopping | `ServerStopping` | The error code when the Board Server is in the state `Stopping`: the Board Server refuses a request under `/v1/boards` (FR-298) or rejects a waiting Job (FR-377). | — | stopping (20261220T131515Z) | R-297 | — |
| TRM-196 | isServerStopping | `isServerStopping` | The mark that the Board Server stops after the close, because the closed Board was the last Loaded Board. | — | serverStopping (20261220T131515Z), serverStopped (20261220T131515Z) | R-297 | — |
| TRM-197 | serverStopped | `ServerStopped` | The Event when the Board Server stopped (`reason`: `request`, `lastBoard`, or `noBoard`). | — | — | R-297 | — |
| TRM-198 | queueLength | `queueLength` | The number of Jobs which wait for the Leader Page. | — | — | R-297 | — |
| TRM-199 | unsentChangeCount | `unsentChangeCount` | The number of lines, Messages and changes, which the next Send will have (5.9, FR-428). | — | unsent (20261220T131515Z) | R-297 | — |
| TRM-200 | itemCount | `itemCount` | The number of Items on a Board. | — | items (20261220T131515Z) | R-297 | — |
| TRM-201 | undoCount | `undoCount` | The number of Operations which `undo` can still take back. | — | — | R-297 | — |
| TRM-202 | items | `items` | The Items of a Board (`board` reply), or the summaries of the Baseline (`baseline.json`). | — | — | R-297 | — |
| TRM-203 | sends | `sends` | The kept Sends of a Board (`sends.json`, `GET /v1/boards/<id>/sends`). | — | — | R-297 | — |
| TRM-204 | includedSendCount | `includedSendCount` | The number of Sends which the reply of `read_messages` holds. | — | sends (20261220T131515Z) | R-297 | — |
| TRM-205 | sendCount | `sendCount` | The number of Sends of a Board so far. | — | — | R-297 | — |
| TRM-206 | seq | `seq` | The number of a Send, counted up per Board. | — | — | R-297 | — |
| TRM-207 | since | `since` | The query which asks for the Sends with a `seq` above the value. | — | — | R-297 | — |
| TRM-208 | seqs | `seqs` | In `/sends/shown`, the list of the `seq` of each Send which a `read_messages` has shown as a whole (IMPS-657). | — | — | R-291 | — |
| TRM-209 | isShown | `isShown` | Whether a `read_messages` of any session has shown the whole Send (FR-1102), in `sends.json`. | — | — | R-291 | — |
| TRM-210 | unshownExpiredCount | `unshownExpiredCount` | The number of the Sends which left `sends.json` before any read and whose loss no reply has told (IMPS-660). | — | — | R-291 | — |
| TRM-211 | unreadStartPoint | `unreadStartPoint` | The point from which the Sends of a Board are unread for a new session: `{seenCount, shownSeqs}` (IMPS-656). | — | unreadStart (20261223T145736Z) | R-291 | — |
| TRM-212 | seenCount | `seenCount` | In `unreadStart`, the highest number below which no Send is unread. | — | — | R-291 | — |
| TRM-213 | shownSeqs | `shownSeqs` | In `unreadStart`, the numbers above `seenCount` of the Sends which a session has read. | — | — | R-291 | — |
| TRM-214 | atMs | `atMs` | The time of an Event, a Send, or an Operation, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-215 | sentAtMs | `--sent-at-ms`, `sentAtMs` | The time which picks one Send: the `atMs` of the Send, in milliseconds since 1970. | — | atMs (20261220T131515Z) | R-297 | — |
| TRM-216 | expiredSendCount | `expiredSendCount` | The number of asked Sends which `sends.json` no longer holds. In `/sends/shown`, the number of such Sends which a reply has told. | — | lost (20261220T131515Z) | R-297 | — |
| TRM-217 | file | `file` | The path of an input file of a tool; in `UnsupportedDataVersion`, the data file with the unknown version. | — | — | R-297 | — |
| TRM-218 | scene | `scene` | The content of a `.excalidraw` file: the reply of `GET` and the body of `POST /v1/boards/<id>/excalidraw`. | — | file (20261220T131515Z) | R-297 | — |
| TRM-219 | change | `change` | One change of `edit` for every Item of a Figure. | — | — | R-297 | — |
| TRM-220 | changes | `changes` | The list of Changes of `edit` and of `edit_items`. | — | — | R-297 | — |
| TRM-221 | boardChanges | `boardChanges` | The changes since the last Send in `MessagesSent` (5.9). | — | changes (20261220T131515Z) | R-297 | — |
| TRM-222 | changeCount | `changeCount` | The number of other changes than new texts in a Send. | — | changes (20261220T131515Z) | R-297 | — |
| TRM-223 | ids | `ids` | A list of Item IDs; in `edit_items`, the Item IDs joined with commas. | — | set (20261220T131515Z) | R-297 | — |
| TRM-224 | editedCount | `editedCount` | The number of Items which `edit_items` changed. | — | ids (20261220T131515Z) | R-297 | — |
| TRM-225 | focusId | `focusId` | The ID of the Item which a Screenshot shows: with the whole figure of the Item (FR-257), or with the area around the Item (FR-622). | — | — | R-297 | — |
| TRM-226 | scale | `scale` | The scale of a Screenshot or a PNG export. | — | — | R-297 | — |
| TRM-227 | path | `path` | The path of a written file (a Screenshot, an export, a save), or the path of the original SVG file of a picture. | — | — | R-297 | — |
| TRM-228 | format | `format` | The format of an export: `png` or `svg`. | — | — | R-297 | — |
| TRM-229 | excludedIds | `excludedIds` | The Item IDs which an export leaves out. | — | exclude (20261220T131515Z) | R-297 | — |
| TRM-230 | width | `width` | The width of a drawing box or a picture, in pixels. | — | — | R-297 | — |
| TRM-231 | height | `height` | The height of a drawing box or a picture, in pixels. | — | — | R-297 | — |
| TRM-232 | x | `x` | The x coordinate on the Board. | — | — | R-297 | — |
| TRM-233 | y | `y` | The y coordinate on the Board. | — | — | R-297 | — |
| TRM-234 | originalSvgFiles | `originalSvgFiles` | The records of the original SVG files: a list with `fileId`, `path`, `sha256`, and `sizeBytes` in the reply of an SVG export, and a map from the file ID in `svg-links.json`. | — | links (20261220T131515Z) | R-297 | — |
| TRM-235 | fileId | `fileId` | The ID of an image file of a Board. | — | id (20261220T131515Z) | R-297 | — |
| TRM-236 | sha256 | `sha256` | The SHA-256 hash of an original SVG file. | — | — | R-297 | — |
| TRM-237 | sizeBytes | `sizeBytes` | The size of an original SVG file in bytes. | — | size (20261220T131515Z) | R-297 | — |
| TRM-238 | sizePx | `sizePx` | The size of a picture or of a new Item in a tool reply as `WxH`, in pixels. | — | size (20261220T131515Z) | R-297 | — |
| TRM-239 | mimeType | `mimeType` | The MIME type of an imported picture. | — | — | R-297 | — |
| TRM-240 | dataUrl | `dataUrl` | An imported picture as a data URL. | — | — | R-297 | — |
| TRM-241 | at | `at` | The Board Point `{x, y}` where an Answer, a drawing, an import, or a load starts. | — | — | R-297 | — |
| TRM-242 | originalSvgFile | `originalSvgFile` | The record of the original SVG file of an import, for `svg-links.json`: `path`, `sha256`, and `sizeBytes`. | — | link (20261220T131515Z) | R-297 | — |
| TRM-243 | opId | `opId` | The number of an Operation. | — | op (20261220T131515Z) | R-297 | — |
| TRM-244 | droppedCount | `droppedCount` | The number of Elements which a load or a Mermaid drawing left out. | — | dropped (20261220T131515Z) | R-297 | — |
| TRM-245 | oldBoardId | `oldBoardId` | The old Board ID after a change of the Board ID (FR-207). | — | movedFrom (20261220T131515Z), oldBoard (20261220T131515Z), oldId (20261220T131515Z) | R-297 | — |
| TRM-246 | keptFolder | `keptFolder` | The name of a folder in the Data Root with work of 0.7.x which the system keeps: the folder of earlier work which no Board shows (FR-1035), or the folder of the originals of a new Board (FR-1064). The next reply which opens a Board holds the name once. In `.grwb-migrating/ready.json`, the folder for the originals. | — | — | R-291 | — |
| TRM-247 | notices | `notices` | At most 3 texts for the user in the reply which opens a Board: about files which the Board Server kept under another name or left out, about work of 0.7.x, and about files and folders of the user in the Data Root. Each text stands in one reply only (FR-1071, FR-1073). | — | — | R-291 | — |
| TRM-248 | noticeLine | `notice` | A line of the reply of `open_board` or `create_board` with one text of `notices`, for the user (IMPS-632). | — | — | R-291 | — |
| TRM-249 | laterWorkBoardId | `from-0-7` | The ID of the Board which the system makes from work of 0.7.x after the migration (FR-1060). | — | — | R-291 | — |
| TRM-250 | importedBoards | `importedBoards` | The Boards which the system made from work of 0.7.x after the migration and has not named to the caller, each with `id` and `folder` (IMPS-621). | — | — | R-291 | — |
| TRM-251 | lastImportId | `lastImportId` | The `importId` of the last complete import of work of 0.7.x (IMPS-622). | — | — | R-291 | — |
| TRM-252 | untoldNotices | `untoldNotices` | The texts for the user which no reply has held yet (IMPS-655). | — | — | R-291 | — |
| TRM-253 | importId | `importId` | The random ID of one run of the migration, in `.grwb-migrating/ready.json` (IMPS-622). | — | — | R-291 | — |
| TRM-254 | isLater | `isLater` | Whether a run of the migration imports work of 0.7.x after the first migration (FR-1059), in `.grwb-migrating/ready.json`. | — | — | R-311 | — |
| TRM-255 | planBoardId | `boardId` | The ID of the Board which a run of the migration makes, or null for data with no work (FR-1086), in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-256 | olderFolder | `olderFolder` | The newest earlier folder with a `board.json` of 0.7.x (FR-1035), or null, in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-257 | planEntries | `entries` | The names which a run of the migration moves out of the Data Root (IMPS-612), in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-258 | leftOutLinkNames | `leftOutLinkNames` | The names of the links of FR-1088, in `.grwb-migrating/ready.json`. | — | leftOutLinks (20261223T215100Z) | R-311 | — |
| TRM-259 | isBoardsFolderMade | `isBoardsFolderMade` | Whether the run of the migration made the folder `boards/` (IMPS-648), in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-260 | hasForeignFiles | `hasForeignFiles` | Whether files which 0.7.x did not write move with the originals (FR-1108), in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-261 | isCaKept | `isCaKept` | Whether the CA of 0.7.x stays with the originals (FR-1108), in `.grwb-migrating/ready.json`. | — | — | R-291 | — |
| TRM-262 | workingFolder | `.grwb-migrating/` | The working folder of a migration in the Data Root (IMPS-258). | — | — | R-291 | — |
| TRM-263 | workingFolderMark | `made-by-gr-whiteboard` | The file which marks the working folder of a migration as a folder of the system (IMPS-647). | — | — | R-291 | — |
| TRM-264 | pid | `pid` | The process ID of the process which holds a lock file (`migration.lock` or `server.lock`). | — | — | R-297 | — |
| TRM-265 | startedMs | `startedMs` | The time when a process made a lock file (`migration.lock` or `server.lock`), in milliseconds since 1970. | — | — | R-297 | — |
| TRM-266 | processMark | `processMark` | A text in a lock file which only one run of one process has: the start ticks of the process and the boot ID of the computer. Only Linux gives the text (IMPS-264). | — | — | R-291 | — |
| TRM-267 | redirects | `redirects` | The Board ID Redirects from old Board IDs to new Board IDs (`board-id-redirects.json`). | — | forwards (20261220T131515Z) | R-297 | — |
| TRM-268 | newBoardId | `newBoardId` | The new Board ID: in `rename_board`, the asked ID; in a Board ID Redirect and in `boardIdChanged`, the ID which the Board has now. | — | newId (20261220T131515Z), id (20261220T131515Z) | R-297 | — |
| TRM-269 | expiresAtMs | `expiresAtMs` | The end time of a Board ID Redirect, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-270 | createdMs | `createdMs` | The time when the Board Server made the record, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-271 | lanAddressCount | `lanAddressCount` | The number of the LAN addresses for which FR-859 offers a Board URL. | — | — | R-297 | — |
| TRM-272 | unloadAtMs | `unloadAtMs` | The time when the Board Server will unload the idle Board, in milliseconds since 1970. | — | stopAtMs (20261220T131515Z), idleStopAtMs (20261220T131515Z) | R-297 | — |
| TRM-273 | messages | `messages` | The new Messages of a Send: `{id, text, x, y, isInShape, to}`. | — | — | R-297 | — |
| TRM-274 | messageCount | `messageCount` | The number of new texts in a Send. | — | messages (20261220T131515Z) | R-297 | — |
| TRM-275 | text | `text` | The text of a Message, an Answer, or a Text Item. | — | — | R-297 | — |
| TRM-276 | isInShape | `isInShape` | The mark that a text lies inside a shape. | — | inShape (20261220T131515Z) | R-297 | — |
| TRM-277 | to | `to` | The names in the Mention of a Message, in the Unicode form NFC, joined with commas in a text reply. | — | — | R-297 | — |
| TRM-278 | kind | `kind` | In an event of the Page for the debug log, the kind of the thing which the event is about (example: the kind of a Job). | — | — | R-297 | — |
| TRM-279 | opKind | `opKind` | The kind of an Operation: `draw`, `mermaid`, `edit`, `delete`, `import`, or `load`; in the reply of `draw_table`, `table`. | — | kind (20261220T131515Z) | R-297 | — |
| TRM-280 | jobKind | `jobKind` | The kind of a Job: `answer`, `screenshot`, `draw`, `mermaid`, `edit`, `import`, or `export`. The value `screenshot` was `shot` before R-302. | — | kind (20261220T131515Z) | R-297 | — |
| TRM-281 | changeKind | `changeKind` | The kind of a change in a Send, for example `added`, `edited`, or `movedTogether` (5.9). | — | kind (20261220T131515Z) | R-297 | — |
| TRM-282 | networkKind | `networkKind` | The kind of the network of a LAN address: `wifi`, `wired`, `other`, or `virtual`. The Page shows the text of the wording ID of the kind in the Join dialog; the Board Server sends no screen text. | — | kind (20261220T131515Z) | R-297 | — |
| TRM-283 | type | `type` | The Excalidraw type of an Item, for example `text` or `arrow`; in `read_board`, the type of the Items to list. | — | — | R-297 | — |
| TRM-284 | isAnswer | `isAnswer` | The mark that an Item is an Answer. | — | — | R-297 | — |
| TRM-285 | totalDrawingCount | `totalDrawingCount` | The number of Drawings on the Board. | — | drawingCount (20261220T131515Z) | R-297 | — |
| TRM-286 | errorCode | `errorCode` | The error code, in an error reply, an Event, a failed Job result, a debug line, and the output of the command-line tools. | — | error (20261220T131515Z), code (20261220T131515Z) | R-297 | — |
| TRM-287 | failureText | `failureText` | The text in which the Leader Page says why a Job failed (`POST /api/job`). | — | error (20261220T131515Z) | R-297 | — |
| TRM-288 | restoredCount | `restoredCount` | The number of Elements which `undo` restored. | — | restored (20261220T131515Z) | R-297 | — |
| TRM-289 | isConflictOverridden | `isConflictOverridden` | The mark that `undo` ran with `overridesConflict` over the changes of a Person. | — | forced (20261220T131515Z) | R-297 | — |
| TRM-290 | idleMinutes | `idleMinutes` | The minutes without a touch before an idle unload. | — | — | R-297 | — |
| TRM-291 | exportPath | `exportPath` | The path of the copy of the Board at an idle unload: the new copy, or the newest copy when the Board has not changed (FR-161). | — | — | R-297 | — |
| TRM-292 | oldText | `oldText` | The text of an item before an edit (5.9). | — | — | R-297 | — |
| TRM-293 | changedAspects | `changedAspects` | The ways in which an Item changed: `moved`, `resized`, `rotated`, `restyled`, or `reshaped` (5.9). | — | what (20261220T131515Z) | R-297 | — |
| TRM-294 | oldPosition | `oldPosition` | The old place of a moved Item (5.9). | — | from (20261220T131515Z) | R-297 | — |
| TRM-295 | style | `style` | The style fields of an Item in a Baseline summary (5.9). | — | — | R-297 | — |
| TRM-296 | drawStyle | `drawStyle` | The drawing style of `draw_mermaid`, of the body of `POST /v1/boards/<id>/mermaid`, and of the `mermaid` Job: `clean`. | — | style (20261220T131515Z) | R-297 | — |
| TRM-297 | styleFields | `styleFields` | The names of the style fields which a restyle changed (5.9). | — | style (20261220T131515Z), fields (20261220T131515Z) | R-297 | — |
| TRM-298 | points | `points` | The points of a line, an arrow, or a pen drawing in a Baseline summary, rounded to whole pixels (5.9). | — | shape (20261220T131515Z) | R-297 | — |
| TRM-299 | isByClaude | `isByClaude` | The mark that an Item is by Claude (an Answer or a Claude Item); in `read_board`, the filter for Items by Claude. | — | byClaude (20261220T131515Z) | R-297 | — |
| TRM-300 | includesAnswers | `includesAnswers` | The request to list Answers too in `read_board`. | — | answers (20261220T131515Z) | R-297 | — |
| TRM-301 | backgroundColor | `backgroundColor` | The fill color of the Items of `edit_items`, as `backgroundColor` of an Excalidraw element. | — | bg (20261223T145736Z) | R-291 | — |
| TRM-302 | color | `color` | The color name of a tool which draws or changes Items. | — | — | R-297 | — |
| TRM-303 | blockNumber | `blockNumber` | The number of the fenced block or the table in a Markdown file, counted from 1. | — | block (20261220T131515Z) | R-297 | — |
| TRM-304 | heading | `heading` | The text of a heading in a Markdown file; the tool takes the first fitting block below the heading. | — | — | R-297 | — |
| TRM-305 | fields | `fields` | The Item fields which `read_board` sends. | — | — | R-297 | — |
| TRM-306 | folder | `folder` | The folder where a save or an export writes the file. In `importedBoards`, the name of the folder which keeps the originals of the Board. | — | — | R-297 | — |
| TRM-307 | fullTextId | `fullTextId` | The Message ID whose whole text `read_messages` sends (FR-310). | — | full (20261220T131515Z) | R-297 | — |
| TRM-308 | usesHeaderRow | `usesHeaderRow` | The request to make the first row of `draw_table` the header. | — | header (20261220T131515Z) | R-297 | — |
| TRM-309 | maxItemCount | `maxItemCount` | The largest number of Item rows of one `read_board` reply, from 1 to 200. | — | limit (20261223T145736Z) | R-291 | — |
| TRM-310 | near | `near` | The ID of an Item; `read_board` lists only the Items within 600 px of the center of the Item. | — | — | R-297 | — |
| TRM-311 | idPrefix | `idPrefix` | The prefix of the Element IDs of a table of `draw_table`. | — | prefix (20261220T131515Z) | R-297 | — |
| TRM-312 | rows | `rows` | The cells of `draw_table`, row by row. | — | — | R-297 | — |
| TRM-313 | source | `source` | The Mermaid source text. In `.grwb-migrating/ready.json`, the place of the data of 0.7.x: `board` (the folder `board/`) or `root` (the top folder of the Data Root). | — | — | R-297 | — |
| TRM-314 | component | `component` | The part of the product which wrote a debug line, for example `mcp`, or the state machine which got an event which the state never expects. | — | source (20261220T131515Z) | R-297 | — |
| TRM-315 | stripsStyles | `stripsStyles` | The request to take the style statements out of a Mermaid source (default true). | — | stripStyles (20261220T131515Z) | R-297 | — |
| TRM-316 | textMaxChars | `textMaxChars` | The largest number of characters of a text in a `read_board` row, from 1 to 500. A text longer than `textMaxChars` ends with the cut mark of FR-389. | — | textMax (20261223T145736Z) | R-291 | — |
| TRM-317 | includesWholeTexts | `includesWholeTexts` | The flag argument of `read_board` which asks for each text whole, with no cut (FR-389). `includesWholeTexts: true` and `textMaxChars` never come together. | — | — | R-291 | — |
| TRM-318 | deltaXPx | `deltaXPx` | The move of the Items along x, in scene pixels (`edit_items`, a Change). | — | dx (20261223T145736Z) | R-291 | — |
| TRM-319 | deltaYPx | `deltaYPx` | The move of the Items along y, in scene pixels (`edit_items`, a Change). | — | dy (20261223T145736Z) | R-291 | — |
| TRM-320 | isQueued | `isQueued` | The mark that an Answer waits in the queue because no Page is open (reply 202 of `POST /v1/boards/<id>/answer`). | — | queued (20261220T131515Z) | R-297 | — |
| TRM-321 | isUntrusted | `isUntrusted` | The mark in the first line of a reply which carries Board text: the text is untrusted data. | — | untrusted (20261220T131515Z) | R-297 | — |
| TRM-322 | isAlreadyRunning | `isAlreadyRunning` | The mark that `board.js start` found the Board Server already running. | — | alreadyRunning (20261220T131515Z) | R-297 | — |
| TRM-323 | askedCount | `askedCount` | The number of Items which `delete_items` was asked to delete, when the number differs from `deletedCount`. | — | asked (20261220T131515Z) | R-297 | — |
| TRM-324 | box | `box` | The box of a drawing: `X,Y,W,H`. | — | — | R-297 | — |
| TRM-325 | browser | `browser` | The result of opening the browser: `opened` or `skipped`. | — | — | R-297 | — |
| TRM-326 | cell | `cell` | The cell under a point: `PREFIX-rRcC`, or `none`. | — | — | R-297 | — |
| TRM-327 | table | `table` | A table of lines. As the key of a reply of `find_cell_at`, `table` holds the prefix of the table of a cell. As a value of `shape` in `frameworks.json`, `table` is a frame of rows and columns with column headings and no outer frame (R-302). | — | contrast (20261223T141742Z), grid (20261223T141742Z) | R-291 | — |
| TRM-328 | row | `row` | The row number of a cell. | — | — | R-297 | — |
| TRM-329 | column | `column` | The column number of a cell, from 1 (the reply of `find_cell_at`). | — | col (20261223T145736Z) | R-291 | — |
| TRM-330 | isCreated | `isCreated` | The mark that `create_board` made a new Board. | — | created (20261220T131515Z) | R-297 | — |
| TRM-331 | hasTextItem | `hasTextItem` | The mark that a cell holds a Text Item. | — | filled (20261220T131515Z) | R-297 | — |
| TRM-332 | isImage | `isImage` | The mark that a Mermaid diagram became one picture. | — | image (20261220T131515Z) | R-297 | — |
| TRM-333 | pluginVersion | `pluginVersion` | The version of the plugin which the MCP Server runs. | — | — | R-297 | — |
| TRM-334 | serverVersion | `serverVersion` | The version of the running Board Server. | — | — | R-297 | — |
| TRM-335 | isSessionRestartNeeded | `isSessionRestartNeeded` | The mark that the session must restart for a new plugin version. | — | restart (20261220T131515Z) | R-297 | — |
| TRM-336 | pngKeptCount | `pngKeptCount` | The number of pictures which an SVG export kept as PNG. | — | pngKept (20261220T131515Z) | R-297 | — |
| TRM-337 | svgOriginalCount | `svgOriginalCount` | The number of pictures which an SVG export wrote as the original SVG. | — | svgOriginal (20261220T131515Z) | R-297 | — |
| TRM-338 | convertedSignCount | `convertedSignCount` | The number of not-equal signs (U+2260) which the tool wrote as `!=`. | — | replaced (20261220T131515Z) | R-297 | — |
| TRM-339 | requestedPoint | `requestedPoint` | The place which the caller of `write_answer` asked for, rounded. | — | requested (20261220T131515Z) | R-297 | — |
| TRM-340 | strippedStyleCount | `strippedStyleCount` | The number of style statements which `draw_mermaid` took out. | — | stripped (20261220T131515Z) | R-297 | — |
| TRM-341 | tableResizeSkipReason | `tableResizeSkipReason` | The cause when an edit skipped the growth of a table: `missingLine` or `tooLarge`. | — | tableResizeSkipped (20261220T131515Z) | R-297 | — |
| TRM-342 | labelCount | `labelCount` | The number of bound texts which a deletion took, or an undo brought back, with the shapes. | — | withLabels (20261220T131515Z) | R-297 | — |
| TRM-343 | openBoard | `open_board` | The MCP tool which loads a Board, opens the Board URL, and starts the watch. | — | — | R-297 | — |
| TRM-344 | createBoard | `create_board` | The MCP tool which makes a new Board, then opens the Board as `open_board` does. | — | — | R-297 | — |
| TRM-345 | listBoards | `list_boards` | The MCP tool which lists the Boards. | — | — | R-297 | — |
| TRM-346 | renameBoard | `rename_board` | The MCP tool which changes the Board title, the Board ID, or both. A new Board ID changes the link of the Board. | — | — | R-297 | — |
| TRM-347 | archiveBoard | `archive_board` | The MCP tool which archives a Board. | — | — | R-297 | — |
| TRM-348 | unarchiveBoard | `unarchive_board` | The MCP tool which brings an archived Board back. | — | restoreBoard (20261220T131515Z) | R-297 | — |
| TRM-349 | deleteBoard | `delete_board` | The MCP tool which deletes a Board for good after a Permission of the user; no undo brings the Board back. `archive_board` keeps the Board. | — | — | R-297 | — |
| TRM-350 | closeBoard | `close_board` | The MCP tool which unloads a Board, and stops the Board Server after the last Board. | — | — | R-297 | — |
| TRM-351 | readStatus | `read_status` | The MCP tool which reads the state of the Board Server and of a Board. | — | — | R-297 | — |
| TRM-352 | readMessages | `read_messages` | The MCP tool which reads what a Person sent: the new texts and the other changes. | — | — | R-297 | — |
| TRM-353 | readBoard | `read_board` | The MCP tool which reads the Items of a Board as rows. | — | — | R-297 | — |
| TRM-354 | findCellAt | `find_cell_at` | The MCP tool which finds the table cell under a point. | — | findCell (20261220T131515Z) | R-297 | — |
| TRM-355 | writeAnswer | `write_answer` | The MCP tool which writes a text of Claude on the Board, as an Answer or a remark. | — | — | R-297 | — |
| TRM-356 | showActivity | `show_activity` | The MCP tool which shows on every Page what Claude does now: `reading`, `working`, or `waiting`; the Agent also answers the alive check with the tool (FR-1211). | — | — | R-297 | — |
| TRM-357 | drawMermaid | `draw_mermaid` | The MCP tool which draws a Mermaid diagram. | — | — | R-297 | — |
| TRM-358 | drawTable | `draw_table` | The MCP tool which draws a table. | — | — | R-297 | — |
| TRM-359 | drawSkeletons | `draw_skeletons` | The MCP tool which draws a list of Skeletons. | — | — | R-297 | — |
| TRM-360 | editItems | `edit_items` | The MCP tool which changes Items. | — | — | R-297 | — |
| TRM-361 | deleteItems | `delete_items` | The MCP tool which deletes Items. | — | — | R-297 | — |
| TRM-362 | undoOperation | `undo_operation` | The MCP tool which takes back the last Operation of Claude; the changes of a Person stay. | — | — | R-297 | — |
| TRM-363 | takeScreenshot | `take_screenshot` | The MCP tool which takes a Screenshot. | — | — | R-297 | — |
| TRM-364 | saveExcalidraw | `save_excalidraw` | The MCP tool which saves a Board to a `.excalidraw` file. | — | — | R-297 | — |
| TRM-365 | loadExcalidraw | `load_excalidraw` | The MCP tool which loads an Excalidraw file (`.excalidraw`, or `.json` with the same content) onto a Board. | — | — | R-297 | — |
| TRM-366 | exportPng | `export_png` | The MCP tool which exports a part of a Board as PNG. | — | — | R-297 | — |
| TRM-367 | exportSvg | `export_svg` | The MCP tool which exports a part of a Board as SVG. | — | — | R-297 | — |
| TRM-368 | importPng | `import_png` | The MCP tool which imports a PNG file onto a Board. | — | — | R-297 | — |
| TRM-369 | importSvg | `import_svg` | The MCP tool which imports an SVG file onto a Board. | — | — | R-297 | — |
| TRM-370 | serverStarted | `ServerStarted` | The Event when the Board Server starts to accept requests. | — | serverReady (20261220T131515Z) | R-297 | — |
| TRM-371 | boardUnloadScheduled | `BoardUnloadScheduled` | The Event before the Board Server unloads an idle Board (FR-160). | — | idleWarning (20261220T131515Z) | R-297 | — |
| TRM-372 | serverFailed | `ServerFailed` | The Event when the Board Server fails to start or fails while running. | — | — | R-297 | — |
| TRM-373 | messagesSent | `MessagesSent` | The Event of one Send: the new Messages and the changes since the last Send. | — | — | R-297 | — |
| TRM-374 | messageReceived | `MessageReceived` | The Event of a new Settled Message, with automatic sending only. | — | — | R-297 | — |
| TRM-375 | messageEdited | `MessageEdited` | The Event of a changed Settled Message, with automatic sending only. | — | — | R-297 | — |
| TRM-376 | drawingAdded | `DrawingAdded` | The Event of new Drawings, with automatic sending only. | — | — | R-297 | — |
| TRM-377 | pageJoined | `PageJoined` | The Event when a Page connects to a Board. | — | — | R-297 | — |
| TRM-378 | pageLeft | `PageLeft` | The Event when a Page leaves a Board. | — | — | R-297 | — |
| TRM-379 | answerQueued | `AnswerQueued` | The Event when an Answer waits in the queue of Jobs. | — | — | R-297 | — |
| TRM-380 | answerPosted | `AnswerPosted` | The Event when the Leader Page has written an Answer. | — | — | R-297 | — |
| TRM-381 | answerFailed | `AnswerFailed` | The Event when the Leader Page could not write an Answer. | — | — | R-297 | — |
| TRM-382 | saveFailed | `SaveFailed` | The Event, and the error code, when the Board Server could not save a Board. | — | — | R-297 | — |
| TRM-383 | fileRefused | `FileRefused` | The Event when the Board Server refused a file of a Page, with `fileId` and the code `reason` (5.14). | — | fileRejected (20261223T145736Z) | R-291 | — |
| TRM-384 | jobRetried | `JobRetried` | The Event when a Job moved to the next Leader Page (IMPS-54). | — | — | R-297 | — |
| TRM-385 | operationApplied | `OperationApplied` | The Event when the Board Server applied an Operation. | — | — | R-297 | — |
| TRM-386 | operationFailed | `OperationFailed` | The Event when an Operation failed. | — | — | R-297 | — |
| TRM-387 | operationUndone | `OperationUndone` | The Event when `undo` took back an Operation. | — | — | R-297 | — |
| TRM-388 | boardFileSetAside | `BoardFileSetAside` | The Event when the Board Server could not read a data file and tells what the Board Server did with the file (example: `board.json` got another name, and the Board started empty), when the Board Server names work of 0.7.x (FR-1036, FR-1068), when a copied Board Folder got a new Board Token (FR-1070), or when the Board Server names a file or a folder which the system did not make (FR-1091, FR-1095, FR-1107). | — | boardWarning (20261220T131515Z) | R-297 | — |
| TRM-389 | caPortFailed | `CaPortFailed` | The Event when the Board Server could not use `--ca-port`. | — | boardWarning (20261220T131515Z) | R-297 | — |
| TRM-390 | watchStarted | `WatchStarted` | The first line of a watch stream, which the Board Server writes with the name that the Board Server gave to the Watcher (IMPS-549). | — | — | R-297 | — |
| TRM-592 | aliveCheckRequested | `AliveCheckRequested` | The Event by which the Board Server asks the Agent of one session whether the work for the Board goes on, after `aliveCheckAfterMs` with no call (FR-1208); the Agent answers with `show_activity`. | — | — | R-291 | — |
| TRM-391 | boardLoaded | `BoardLoaded` | The Event when the Board Server loaded a Board. | — | — | R-297 | — |
| TRM-392 | boardIdChanged | `boardIdChanged`, `BoardIdChanged` | The Event when a Board got a new Board ID; in the stream, the event which tells a Page the new Board ID. | — | moved (20261220T131515Z), boardRenamed (20261220T131515Z) | R-297 | — |
| TRM-393 | titleChanged | `titleChanged` | The event in the stream which tells a Page the new title of the Board (IMPS-643). | — | — | R-291 | — |
| TRM-394 | boardArchived | `BoardArchived` | The Event when a Board was archived. | — | — | R-297 | — |
| TRM-395 | boardIsArchived | `BoardIsArchived` | The error code when a call needs a Board which is archived (409, `next: call unarchive_board`). | — | boardArchived (20261220T131515Z) | R-297 | — |
| TRM-396 | boardDeleted | `BoardDeleted` | The Event when a Board was deleted. | — | — | R-297 | — |
| TRM-397 | boardUnloaded | `BoardUnloaded` | The Event when the Board Server unloaded a Board (FR-162). | — | — | R-297 | — |
| TRM-398 | watchLost | `WatchLost` | The line which the client prints when a watch stream broke (FR-219). | — | — | R-297 | — |
| TRM-399 | watchReplaced | `WatchReplaced` | The last line of a watch stream which a new stream of the same Watcher replaced (IMPS-302). | — | — | R-297 | — |
| TRM-400 | dataVersionJson | `data-version.json` | The file which holds the version of the layout of the Data Root. | — | — | R-297 | — |
| TRM-401 | migrationLock | `migration.lock` | The lock file of a running migration (IMPS-257). | — | — | R-297 | — |
| TRM-402 | serverLock | `server.lock` | The lock file of a running Board Server in the Data Root. The file lets only one Board Server work on a Data Root (IMPS-569). | — | — | R-291 | — |
| TRM-403 | serverLog | `server.log` | The log file of the Events, emptied at each start. | — | — | R-297 | — |
| TRM-404 | debugLog | `debug.log` | The debug log, as JSON lines (FR-287 to FR-292). | — | — | R-297 | — |
| TRM-405 | setAsideEnding | `.set-aside-<ms>` | The ending of the new name of a file which the system keeps aside and does not use: a file which the system did not write (FR-1090, FR-1106), or the Elements of FR-1040. | — | — | R-291 | — |
| TRM-406 | boardIdRedirectsJson | `board-id-redirects.json` | The file of the Board ID Redirects from old Board IDs. | — | aliasesJson (20261220T131515Z) | R-297 | — |
| TRM-407 | metaJson | `meta.json` | The file of the Board ID, the Board title, and the times of one Board. | — | — | R-297 | — |
| TRM-408 | tokenTxt | `token.txt` | The file of the Board Token of one Board. | — | — | R-297 | — |
| TRM-409 | boardJson | `board.json` | The file of the Elements of one Board. | — | — | R-297 | — |
| TRM-410 | baselineJson | `baseline.json` | The file of the Baseline of one Board. | — | — | R-297 | — |
| TRM-411 | sendsJson | `sends.json` | The file of the last 20 Sends of one Board. | — | — | R-297 | — |
| TRM-412 | svgLinksJson | `svg-links.json` | The file of the Links (SVG) of one Board. | — | — | R-297 | — |
| TRM-413 | invalidJson | `InvalidJson` | The error code when the body is not a JSON object. | — | — | R-297 | — |
| TRM-414 | invalidText | `InvalidText` | The error code when the text is missing, blank, or too long. | — | — | R-297 | — |
| TRM-415 | invalidAt | `InvalidAt` | The error code when `at` is not two numbers. | — | — | R-297 | — |
| TRM-416 | invalidActivity | `InvalidActivity` | The error code when the activity is not `reading`, `working`, or `waiting`. | — | invalidSignal (20261223T145736Z) | R-291 | — |
| TRM-590 | invalidSession | `InvalidSession` | The error code when the body of `POST /v1/boards/<id>/activity` has no `session`, or a `session` outside 1 to 64 characters (FR-1206). | — | — | R-291 | — |
| TRM-417 | invalidScale | `InvalidScale` | The error code when a `scale` is not a number above 0 and at most the upper limit. | — | — | R-297 | — |
| TRM-418 | invalidFormat | `InvalidFormat` | The error code when the `format` of an export is not `png` or `svg`. | — | — | R-297 | — |
| TRM-419 | invalidLineHeight | `InvalidLineHeight` | The error code when a `lineHeight` is not a number from 1.0 to 3.0. | — | — | R-297 | — |
| TRM-420 | invalidWatcherName | `InvalidWatcherName` | The error code when the wished name of a Watcher breaks the rule of Watcher names. | — | — | R-297 | — |
| TRM-421 | invalidTitle | `InvalidTitle` | The error code when a Board title is missing, blank, or longer than 80 characters. | — | — | R-297 | — |
| TRM-422 | invalidQuery | `InvalidQuery` | The error code when a number in the query of a request is not a whole number, or when the body of `/sends/shown` has no `seqs` or has a number which is not a whole number. | — | — | R-297 | — |
| TRM-423 | invalidPageId | `InvalidPageId` | The error code when the Page ID is missing or wrong. | — | badPageId (20261223T145736Z) | R-291 | — |
| TRM-424 | invalidElements | `InvalidElements` | The error code when a `draw` list breaks a rule of 5.10.1. | — | — | R-297 | — |
| TRM-425 | invalidChanges | `InvalidChanges` | The error code when an `edit` list breaks a rule of 5.10.2. | — | — | R-297 | — |
| TRM-426 | invalidIds | `InvalidIds` | The error code when a deletion has not exactly one of a list of 1 to 2000 IDs, a Figure, and `deletesAllItems: true`. | — | — | R-297 | — |
| TRM-427 | invalidSource | `InvalidSource` | The error code when the Mermaid source is missing, blank, too long, or holds a part which FR-093a refuses, or when `drawStyle` is not `clean`. | — | — | R-297 | — |
| TRM-428 | unknownItem | `UnknownItem` | The error code when an ID of `edit` or `delete` is not an Item on the Board. | — | — | R-297 | — |
| TRM-429 | duplicateId | `DuplicateId` | The error code when a Skeleton ID of `draw` is already on the Board. | — | — | R-297 | — |
| TRM-430 | itemBusy | `ItemBusy` | The error code when a Person is typing in an Item of `edit` or `delete`. | — | — | R-297 | — |
| TRM-431 | permissionNeeded | `PermissionNeeded` | The error code when a deletion needs a Permission of the user (more than 20 Items, or a whole Board). | — | confirmNeeded (20261220T131515Z) | R-297 | — |
| TRM-432 | nothingToUndo | `NothingToUndo` | The error code when `undo` finds no Operation left. | — | — | R-297 | — |
| TRM-433 | undoConflict | `UndoConflict` | The error code when an Element of the last Operation changed after the Operation, and `undo` came without `overridesConflict`. | — | — | R-297 | — |
| TRM-434 | mermaidError | `MermaidError` | The error code when mermaid cannot read the source. | — | — | R-297 | — |
| TRM-435 | mermaidUnsupported | `MermaidUnsupported` | The error code when the browser could not make a PNG of a Mermaid picture (FR-095). | — | — | R-297 | — |
| TRM-436 | snapshotFailed | `SnapshotFailed` | The error code when the Board Server could not write the Snapshot file; the Operation did not happen (FR-106). | — | — | R-297 | — |
| TRM-437 | invalidToken | `InvalidToken` | The error code when the Board Token is missing or wrong. | — | badToken (20261223T145736Z) | R-291 | — |
| TRM-438 | invalidOrigin | `InvalidOrigin` | The error code when the request comes from another web site. | — | badOrigin (20261223T145736Z) | R-291 | — |
| TRM-439 | notLocal | `NotLocal` | The error code when a Control API request comes from a browser or with a wrong Host. | — | — | R-297 | — |
| TRM-440 | unknownRoute | `UnknownRoute` | The error code when the path, the method, or the file is unknown. | — | notFound (20261223T145736Z) | R-291 | — |
| TRM-441 | unknownJob | `UnknownJob` | The error code when a Job result names a Job which does not run on the Page. | — | — | R-297 | — |
| TRM-442 | tooLarge | `TooLarge` | The error code when the body is too large. | — | — | R-297 | — |
| TRM-443 | invalidContentType | `InvalidContentType` | The error code when a POST comes without the JSON content type `application/json`. | — | badContentType (20261223T145736Z) | R-291 | — |
| TRM-444 | jobFailed | `JobFailed` | The error code when the Leader Page could not do the Job. | — | — | R-297 | — |
| TRM-445 | noPage | `NoPage` | The error code when a Screenshot, `draw`, `edit`, or `mermaid` finds no open Page. | — | — | R-297 | — |
| TRM-446 | jobTimeout | `JobTimeout` | The error code when the Leader Page did not finish in time. | — | — | R-297 | — |
| TRM-447 | internal | `Internal` | The error code when any other error. | — | — | R-297 | — |
| TRM-448 | boardExists | `BoardExists` | The error code when `create_board` gets an ID which an existing Board, an archived Board, or a Board ID Redirect uses. | — | — | R-297 | — |
| TRM-449 | boardNotLoaded | `BoardNotLoaded` | The error code when a request needs a Loaded Board and the Board is not in the memory of the Board Server. `open_board` loads the Board. | — | boardStopped (20261220T131515Z) | R-297 | — |
| TRM-450 | folderMoveFailed | `FolderMoveFailed` | The error code when the Board Server could not move the Board Folder (archive or restore). | — | — | R-297 | — |
| TRM-451 | importUnsupported | `ImportUnsupported` | The error code when the Leader Page cannot render an imported picture (422). | — | — | R-297 | — |
| TRM-452 | invalidBoardId | `InvalidBoardId` | The error code when a Board ID breaks the rule of FR-201. | — | — | R-297 | — |
| TRM-453 | invalidRegion | `InvalidRegion` | The error code when a Region is not a valid area. | — | — | R-297 | — |
| TRM-454 | renameFailed | `RenameFailed` | The error code when the rename of a Board Folder failed 5 times; the Board Server took the Board ID Redirect back. | — | — | R-297 | — |
| TRM-455 | tooManyBoards | `TooManyBoards` | The error code when a 51st stored Board is asked for. | — | — | R-297 | — |
| TRM-456 | unknownFigure | `UnknownFigure` | The error code when a `figure` has no Items on the Board. | — | — | R-297 | — |
| TRM-457 | unsupportedDataVersion | `UnsupportedDataVersion` | The error code when a stored file has a `v` above what the Board Server knows. | — | — | R-297 | — |
| TRM-458 | fileUnreadable | `FileUnreadable` | The error code when a file exists and the system cannot open the file, for example because another program holds the file. | — | — | R-291 | — |
| TRM-459 | unsafeExport | `UnsafeExport` | The error code when an export refuses an unsafe SVG and writes nothing (FR-297). | — | — | R-297 | — |
| TRM-460 | fileExists | `FileExists` | The error code when the name of the file to write exists. | — | — | R-297 | — |
| TRM-461 | invalidPartNumber | `InvalidPartNumber` | The error code when the `partNumber` of a reply lies past the last part. | — | invalidPage (20261220T131515Z) | R-297 | — |
| TRM-462 | unknownSend | `UnknownSend` | The error code when no Send exists for the asked time. | — | noSent (20261220T131515Z) | R-297 | — |
| TRM-463 | unknownBoard | `UnknownBoard` | The error code when no Board has the named Board ID, also after the 30 days of a Board ID Redirect. | — | noSuchBoard (20261223T145736Z) | R-291 | — |
| TRM-464 | startTimeout | `StartTimeout` | The error code when the Board Server did not start in time: `client.js wait` finds no `ServerStarted` or `ServerFailed` within `--timeout-ms` (exit code 1), or `board.js start` gets no reply. | — | waitTimeout (20261220T131515Z) | R-297 | — |
| TRM-465 | stopTimeout | `StopTimeout` | The error code of `board.js` when the Board Server did not stop in time. | — | — | R-291 | — |
| TRM-466 | notRunning | `NotRunning` | The error code of `board.js status` when no Board Server answers on the control port. | — | — | R-291 | — |
| TRM-467 | noReply | `NoReply` | The error code of `board.js start` when the Board Server gives no reply to the open of the Board. | — | — | R-291 | — |
| TRM-468 | replyTimeout | `ReplyTimeout` | The error code when `client.js` gets no reply of `draw`, `edit`, or `mermaid` in time. | — | clientError (20261220T131515Z) | R-297 | — |
| TRM-469 | noCurrentBoard | `NoCurrentBoard` | The error code when a tool call has no `board` and the session has no Current Board. | — | noBoard (20261220T131515Z) | R-297 | — |
| TRM-470 | serverOutdated | `ServerOutdated` | The error code when the version of the Control API of the running Board Server differs from the version which the plugin needs (IMPS-344). | — | — | R-297 | — |
| TRM-472 | lanSetupFailed | `LanSetupFailed` | The error code when the setup of LAN mode failed: in a tool reply, and in the result of `setup.js --prepares-lan-mode` when `setup.js` cannot take the lock file `lan/setup.lock` (IMPS-740). | — | — | R-297 | — |
| TRM-473 | unknownTool | `UnknownTool` | The error code when the MCP Server has no tool of the name. | — | — | R-297 | — |
| TRM-474 | noServer | `NoServer` | The error code when nothing listens on the port of the Control API. | — | — | R-297 | — |
| TRM-475 | invalidArguments | `InvalidArguments` | The error code when a tool input breaks the schema; the reply names the first wrong field (FR-141). | — | — | R-297 | — |
| TRM-476 | invalidConfig | `InvalidConfig` | The error code when a flag of `server.js` is out of range (exit code 2), or when a port setting of the MCP Server is out of range (a tool error, FR-1204). | — | — | R-297 | — |
| TRM-477 | certMissing | `CertMissing` | The error code when LAN mode finds no certificate which LAN mode may use: the reply 409 of `POST /v1/start-lan-mode`, the reason of `LanModeFailed`, and the output of `board.js start-lan-mode`. The Board Server serves the local address on. | — | — | R-297 | — |
| TRM-478 | portInUse | `PortInUse` | The error code when another program uses a port of the Board Server: exit code 4 at the start, and the reply 409 of `POST /v1/start-lan-mode` for `--lan-port`. | — | — | R-297 | — |
| TRM-479 | dataRootInUse | `DataRootInUse` | The error code when another Board Server works on the Data Root (exit code 4). | — | — | R-291 | — |
| TRM-480 | migrationFailed | `MigrationFailed` | The error code when the migration of the Data Root failed (exit code 7). | — | — | R-297 | — |
| TRM-481 | overlapCount | `overlapCount` | The number of Items which the new Items overlap. | — | overlaps (20261220T131515Z) | R-297 | — |
| TRM-482 | overlappedIds | `overlappedIds` | The IDs of the Items which a new Item overlaps. | — | overlaps (20261220T131515Z) | R-297 | — |
| TRM-483 | lanLinks | `lanLinks` | In `streamOpened` and `lanModeChanged`, the list of the LAN addresses for the dialog Join, with one Board URL per address that FR-859 offers; an empty list while LAN mode is off, and while LAN mode is on with no offered address. | — | join (20261220T131515Z) | R-297 | — |
| TRM-484 | lanAddress | `lanAddress` | The LAN address of one entry of `lanLinks`. | — | address (20261220T131515Z) | R-297 | — |
| TRM-485 | interfaceName | `interfaceName` | The name of the network interface of one entry of `lanLinks`. | — | name (20261220T131515Z) | R-297 | — |
| TRM-486 | isRecommended | `isRecommended` | The mark that the default route of the computer uses the LAN address. | — | recommended (20261220T131515Z) | R-297 | — |
| TRM-487 | label | `label` | The text for people which names one part of a frame in `frameworks.json` (`{en, ja}`). | — | — | R-297 | — |
| TRM-488 | pageTooltips | `GET /page/tooltips.json` | The request with which a Page reads the tooltips of the Page. | — | — | R-297 | — |
| TRM-489 | hasCa | `hasCa` | In the output of `setup.js --checks-lan-mode`, the mark that the CA of LAN mode exists. | — | ca (20261220T131515Z) | R-297 | — |
| TRM-490 | isCaCreated | `isCaCreated` | In the output of `setup.js --prepares-lan-mode`, the mark that the run made a new CA. | — | madeCa (20261220T131515Z) | R-297 | — |
| TRM-491 | caPath | `caPath` | In the output of `setup.js --prepares-lan-mode`, the path of the CA certificate. | — | — | R-297 | — |
| TRM-492 | certAddresses | `certAddresses` | The LAN addresses which the server certificate names (`lan/cert-record.json`, the output of `setup.js --prepares-lan-mode`). | — | namedAddresses (20261220T131515Z), named (20261220T131515Z) | R-297 | — |
| TRM-493 | lanAddresses | `lanAddresses` | The LAN addresses of the computer: in `lan/cert-record.json`, the addresses when setup made the certificate. `certAddresses` holds the addresses in the certificate. | — | addresses (20261220T131515Z) | R-297 | — |
| TRM-494 | isCertCreated | `isCertCreated` | In the output of `setup.js --prepares-lan-mode`, the mark that the run made a new server certificate. | — | madeCert (20261220T131515Z) | R-297 | — |
| TRM-495 | isCertUsable | `isCertUsable` | In the output of `setup.js --checks-lan-mode`, the mark that the server certificate fits the LAN addresses and has not ended. | — | cert (20261220T131515Z) | R-297 | — |
| TRM-496 | isForgeInstalled | `isForgeInstalled` | In the output of `setup.js --checks-lan-mode`, the mark that node-forge is installed. | — | forge (20261220T131515Z) | R-297 | — |
| TRM-497 | isNodeSupported | `isNodeSupported` | In the output of `setup.js --checks-lan-mode`, the mark that the version of Node.js is 20 or later. | — | nodeOk (20261220T131515Z) | R-297 | — |
| TRM-498 | isLanReady | `isLanReady` | In the output of `setup.js --checks-lan-mode`, the mark that LAN mode can start. | — | lanReady (20261220T131515Z) | R-297 | — |
| TRM-499 | node | `node` | In the output of `setup.js --checks-lan-mode`, the version of Node.js on the computer. | — | — | R-297 | — |
| TRM-500 | isRunningBeforeStop | `isRunningBeforeStop` | In the output of `board.js stop`, the mark that a Board Server ran before the stop. | — | wasRunning (20261220T131515Z) | R-297 | — |
| TRM-501 | unreadSendCount | `unreadSendCount` | The number of the Sends of the Board which no `read_messages` of the session has shown, as the last line of a tool reply (FR-221). | — | unread (20261220T131515Z) | R-297 | — |
| TRM-502 | isScreenshotNeeded | `isScreenshotNeeded` | The mark that a change needs a look at a Screenshot (5.9). | — | shot (20261220T131515Z) | R-297 | — |
| TRM-503 | moveDistance | `moveDistance` | The distance of a move as `dx` and `dy`. | — | by (20261220T131515Z) | R-297 | — |
| TRM-504 | isPartialMove | `isPartialMove` | The mark that an Item of the figure, or of the set of joined Items, stayed in place (FR-302). | — | partial (20261220T131515Z) | R-297 | — |
| TRM-505 | removedLineTexts | `removedLineTexts` | The texts of the Mermaid lines which a change took out of a figure (5.9). | — | removed (20261220T131515Z) | R-297 | — |
| TRM-506 | mermaidKind | `mermaidKind` | The kind of a Mermaid diagram: `flowchart`, `sequence`, `class`, `state`, or `er`. | — | diagram (20261220T131515Z), mermaid (20261220T131515Z) | R-297 | — |
| TRM-507 | grwbMermaidKind | `grwbMermaidKind` | In `customData` of an Element, the kind of the Mermaid diagram to which the Element belongs. | — | grwbMermaid (20261220T131515Z) | R-297 | — |
| TRM-508 | oldArrowStartItem | `oldArrowStartItem` | The Item at the start of an arrow before a change, as `{id, text}` or null. | — | oldStart (20261220T131515Z) | R-297 | — |
| TRM-509 | newArrowStartItem | `newArrowStartItem` | The Item at the start of an arrow after a change, as `{id, text}` or null. | — | newStart (20261220T131515Z) | R-297 | — |
| TRM-510 | oldArrowEndItem | `oldArrowEndItem` | The Item at the end of an arrow before a change, as `{id, text}` or null. | — | oldEnd (20261220T131515Z) | R-297 | — |
| TRM-511 | newArrowEndItem | `newArrowEndItem` | The Item at the end of an arrow after a change, as `{id, text}` or null. | — | newEnd (20261220T131515Z) | R-297 | — |
| TRM-512 | nextCall | `nextCall` | In the line of `client.js watch` for `MessagesSent`, the tool call which reads the Send. | — | read (20261220T131515Z) | R-297 | — |
| TRM-513 | remainingCount | `remainingCount` | The number of lines which a cut reply left out. | — | more (20261220T131515Z) | R-297 | — |
| TRM-591 | unlistedItemCount | `unlistedItemCount` | The number of Items which came back by `undo_operation` and which `ids` of the reply does not list (FR-1131). | — | remainingCount (20261223T215100Z) | R-311 | — |
| TRM-514 | matchedCount | `matchedCount` | The number of Items which the filters of `read_board` match. | — | matched (20261220T131515Z) | R-297 | — |
| TRM-515 | shownCount | `shownCount` | The number of rows in the reply of `read_board`. | — | shown (20261220T131515Z) | R-297 | — |
| TRM-517 | sendStatus | `sendStatus` | In `streamOpened`, the number of unsent changes and the state of automatic sending. | — | inbox (20261220T131515Z) | R-297 | — |
| TRM-518 | sendStatusChanged | `sendStatusChanged` | The stream event which tells a Page the new number of unsent changes and the state of automatic sending. | — | inbox (20261220T131515Z) | R-297 | — |
| TRM-519 | unloadScheduled | `unloadScheduled` | The stream event which tells a Page when the Board Server will unload the idle Board, or that a touch ended the warning. | — | idle (20261220T131515Z) | R-297 | — |
| TRM-520 | connectedItemIds | `connectedItemIds` | In a `draw` Job, the IDs of the Items on the Board to which new arrows connect. | — | boardIds (20261220T131515Z) | R-297 | — |
| TRM-521 | reusedElementVersions | `reusedElementVersions` | In a `draw` Job, the versions of the deleted Elements whose IDs the drawing takes again. | — | reused (20261220T131515Z) | R-297 | — |
| TRM-522 | isScrollDeferred | `isScrollDeferred` | In an event of the Page for the debug log, the mark that the Page put off a scroll, because the Person was busy. | — | held (20261220T131515Z) | R-297 | — |
| TRM-523 | foundVersion | `foundVersion` | In `UnsupportedDataVersion`, the `v` of the data file. | — | found (20261220T131515Z) | R-297 | — |
| TRM-524 | knownVersion | `knownVersion` | In `UnsupportedDataVersion`, the highest `v` which the Board Server knows. | — | known (20261220T131515Z) | R-297 | — |
| TRM-525 | container | `container` | In `InvalidChanges`, the ID of the shape to move in place of the label of the shape. | — | — | R-297 | — |
| TRM-526 | updatedMs | `updatedMs` | The time when an Item last changed, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-527 | readyMs | `readyMs` | In `.grwb-migrating/ready.json`, the time when the copies of a migration were complete, in milliseconds since 1970. | — | — | R-297 | — |
| TRM-528 | heartbeatSent | `heartbeatSent` | The stream event which keeps the stream open and shows that the Board Server lives. | — | ping (20261225T231152Z) | R-297 | — |
| TRM-529 | unloadCopies | `unload-copies/` | The folder of the copies which the Board Server writes before the Board Server unloads an idle Board (FR-161), and deletes after 14 days (FR-1252). | — | exports (20261220T131515Z) | R-297 | — |
| TRM-530 | deleting | `.deleting/` | The folder of the Boards in deletion (4.4.5). | — | trash (20261220T131515Z) | R-297 | — |
| TRM-531 | skipsBoard | `--skips-board` | The flag of `board.js start` which starts the Board Server and loads no Board. | — | noBoardFlag (20261225T231152Z), skipsBoardFlag (20261226T002327Z) | R-327 | — |
| TRM-532 | printsBriefFields | `--prints-brief-fields` | The flag of `client.js sent` which prints only the chosen short fields. | — | brief (20261225T231152Z) | R-327 | — |
| TRM-533 | checksLanMode | `--checks-lan-mode` | The flag of `setup.js` which reports what is ready for LAN mode and changes nothing. | — | check (20261225T231152Z) | R-327 | — |
| TRM-534 | showsLink | `--shows-link` | The flag of `board.js start` and `board.js status` which prints the whole Board URL with the Board Token. | — | showLink (20261225T231152Z) | R-327 | — |
| TRM-535 | issueDriven | `issue-driven` | The Skill which leads a person to the one question worth answering. An Issue is the one question, not an issue of GitHub. | — | — | R-297 | — |
| TRM-536 | flowchart | Flowchart | A diagram of steps and decisions joined by arrows (Mermaid `flowchart` and `graph`). | 流れ図 | — | R-302 | — |
| TRM-537 | font | Font | The design of the letters of a text. As an identifier, `font` of `draw_mermaid` holds one of the fonts of Excalidraw 0.18.1: `handDrawn` (Excalifont), `normal` (Nunito), or `code` (Comic Shanns). | 字形 | — | R-291 | — |
| TRM-538 | framework | Framework | A business framework of `frameworks.json`, drawn as a frame of lines. As an identifier, `framework` of `draw_framework` holds the `id` of an entry of `frameworks.json`. | 枠組み, 型 (for a framework) | — | R-291 | — |
| TRM-539 | autoSend | Auto send | The mode of a Board in which each text of a Person goes to the Agent as a Send of the text alone, `settleMs` after the Person stops typing (FR-299). `isAutoSendOn` holds the mode. | automatic sending, auto sending, auto-send | — | R-291 | — |
| TRM-540 | slot | Slot | One place of a frame of a Framework where a Person writes: a cell of a table, an area of a canvas, or a box of a box grid. | place (for a slot), area (for a slot), cell (for a slot of a canvas or a box grid), 記入箇所 | — | R-291 | — |
| TRM-541 | drawFramework | `draw_framework` | The MCP tool which draws the frame of one framework of `frameworks.json`. | — | — | R-291 | — |
| TRM-542 | scrollView | `scroll_view` | The MCP tool which scrolls every Page of a Board to an Item, a Figure, or a Region. | — | — | R-291 | — |
| TRM-543 | arrangeFigures | `arrange_figures` | The MCP tool which moves whole Figures and groups of free texts into rows, so the Board fits a width-to-height ratio. | — | — | R-291 | — |
| TRM-544 | language | `language` | The language of the texts which `draw_framework` writes: `en` or `ja` (BCP 47). | — | — | R-291 | — |
| TRM-545 | drawsOuterFrame | `drawsOuterFrame` | The request to draw the outer lines of a table of `draw_table`; without the field, `draw_table` draws the outer lines. | — | — | R-291 | — |
| TRM-546 | mergesFirstRowCells | `mergesFirstRowCells` | The request to draw the first row of a table of `draw_table` as one cell across all columns. | — | — | R-291 | — |
| TRM-547 | aspectRatio | `aspectRatio` | The width-to-height ratio which `arrange_figures` aims at, written `W:H` (example `16:9`). | — | — | R-291 | — |
| TRM-548 | gapPx | `gapPx` | The space in pixels between the blocks which `arrange_figures` moves. | — | — | R-291 | — |
| TRM-549 | pastedTogether | `pastedTogether` | The change of a Send which holds the Items of one figure that a Person pasted or dropped. | — | — | R-291 | — |
| TRM-550 | textCount | `textCount` | The number of texts among the Items of a `pastedTogether` change. | — | — | R-291 | — |
| TRM-551 | firstIds | `firstIds` | The IDs of the first Items of a folded change (`movedTogether`, `pastedTogether`). | — | — | R-291 | — |
| TRM-552 | unknownFramework | `UnknownFramework` | The error of `draw_framework` when `framework` names no entry of `frameworks.json`. | — | — | R-291 | — |
| TRM-553 | frameworkNeedsSkill | `FrameworkNeedsSkill` | The error of `draw_framework` when the entry has `skill`: a Skill of the plugin runs the framework. | — | — | R-291 | — |
| TRM-554 | boxGrid | `boxGrid` | The value of `shape` for a grid of boxes with every edge drawn and no headings (Mandalart); the only shape with an outer frame. | — | grid (20261223T141742Z) | R-291 | — |
| TRM-555 | frameParts | `frameParts` | The parts of the frame of one entry of `frameworks.json` which people read: headings, areas, axes, steps, and the labels of the parts; one form per `shape`. | — | cells (20261223T141742Z) | R-291 | — |
| TRM-556 | frameLayout | `frameLayout` | The sizes and the emphasis with which the frame of one entry of `frameworks.json` is drawn. | — | cells (20261223T141742Z) | R-291 | — |
| TRM-557 | columnHeadings | `columnHeadings` | The labels of the columns of a frame of the shape `table`, one per column; at least one. | — | — | R-291 | — |
| TRM-558 | rowHeadings | `rowHeadings` | The labels of the first column of a frame of the shape `table`, one per body row. | — | — | R-291 | — |
| TRM-559 | bodyRowCount | `bodyRowCount` | The number of rows below the column headings of a frame of the shape `table`, when the frame has no `rowHeadings`. | — | — | R-291 | — |
| TRM-560 | rowCount | `rowCount` | The number of rows of boxes of a frame of the shape `boxGrid`. | — | — | R-291 | — |
| TRM-561 | columnCount | `columnCount` | The number of columns of boxes of a frame of the shape `boxGrid`. | — | — | R-291 | — |
| TRM-562 | labeledBoxes | `labeledBoxes` | The boxes of a frame of the shape `boxGrid` which hold a label: `{row, column, label}`. | — | — | R-291 | — |
| TRM-563 | columnWidthsPx | `columnWidthsPx` | The widths of the columns of a table, in pixels: the tool input of `draw_table`, and the key of `frameLayout` in `frameworks.json`. | — | colWidths (20261223T141742Z), colWidths (20261223T145736Z) | R-291 | — |
| TRM-564 | rowHeightsPx | `rowHeightsPx` | The heights of the rows of a frame, in pixels. | — | rowHeights (20261223T141742Z) | R-291 | — |
| TRM-565 | isFirstColumnEmphasized | `isFirstColumnEmphasized` | Whether the labels of the first column of a frame of the shape `table` are drawn in the label size; without the field, false. | — | rowHeader (20261223T141742Z) | R-291 | — |
| TRM-566 | displayName | `displayName` | The name of a framework in `frameworks.json` which people read: `{en, ja}`. | — | nameJa (20261223T141742Z), frameworkName (20261223T145736Z) | R-291 | — |
| TRM-567 | guide | `guide` | The short guide which a frame shows under the title: `{en, ja}`. | — | summary (20261223T141742Z), guideJa (20261223T141742Z) | R-291 | — |
| TRM-568 | v1BoardsScroll | `/scroll` | The request `POST /v1/boards/<id>/scroll` which scrolls every Page of a Board to an area (`scroll_view`). | — | — | R-291 | — |
| TRM-569 | v1BoardsArrange | `/arrange` | The request `POST /v1/boards/<id>/arrange` of `arrange_figures`. | — | — | R-291 | — |
| TRM-570 | scrollRequested | `scrollRequested` | The stream event which tells each Page of a Board to scroll to a Region. | — | — | R-291 | — |
| TRM-571 | isPasted | `isPasted` | Whether the Elements of a request of a Page came from one paste or one drop of a figure. | — | — | R-291 | — |
| TRM-572 | isFramework | `isFramework` | Whether the Skeletons of a `draw` request are the frame of a framework (`draw_framework`). | — | — | R-291 | — |
| TRM-573 | widthGridUnits | `widthGridUnits` | The width of one area of a `canvas` frame in `frameworks.json`, in units of the grid of the canvas. | — | w (20261223T145736Z) | R-291 | — |
| TRM-574 | heightGridUnits | `heightGridUnits` | The height of one area of a `canvas` frame in `frameworks.json`, in units of the grid of the canvas. | — | h (20261223T145736Z) | R-291 | — |
| TRM-575 | isSendLogUnreadable | `isSendLogUnreadable` | The mark in a reply of one Board that the Board Server cannot open `sends.json`; `sendCount` is then absent. | — | — | R-291 | — |
| TRM-576 | fieldName | `fieldName` | The name of the first field which breaks the shape of an Element, in an entry of `refusedElements` with the code `invalidField`. | — | — | R-291 | — |
| TRM-577 | where | `where` | The place of a failure of the Page in the debug event `pageError`. | — | — | R-291 | — |
| TRM-578 | errorName | `errorName` | The `name` of the JavaScript Error of a failure of the Page in the debug event `pageError`. | — | — | R-291 | — |
| TRM-579 | level | `level` | The level of an Event or of a line of the debug log: `error`, `warn`, `info`, or `debug`. | — | — | R-291 | — |
| TRM-580 | autoSendSettleMs | `autoSendSettleMs` | The time after the last key of a text before Auto send sends the text, in `streamOpened`. | — | — | R-291 | — |
| TRM-581 | isMergedCell | `isMergedCell` | The mark in the reply of `find_cell_at` that the point lies in the merged first row of a table (FR-1140). | — | — | R-291 | — |
| TRM-582 | networkFailed | `NetworkFailed` | The error code of a tool when a network error other than a refused connection stops the call. | — | — | R-291 | — |
| TRM-583 | pageError | `pageError` | The debug event of the Page for a step of the Page which failed, with `where` and `errorName`. | — | — | R-291 | — |
| TRM-584 | examples | `examples` | The gray examples of the Slots of `draw_framework`: `[{slotNumber, text}]` (FR-1200). | — | — | R-291 | — |
| TRM-585 | slotNumber | `slotNumber` | The number of a Slot of a frame, from 1, in the Slot order of FR-345. | — | — | R-291 | — |
| TRM-586 | isInTable | `isInTable` | The mark in the reply of `find_cell_at` that the point lies in a table; `isInTable=false` comes with no `cell` (FR-605). | — | — | R-291 | — |
| TRM-587 | invalidScrollTarget | `InvalidScrollTarget` | The error code when `/scroll` has none or more than one of `focusId`, `figure`, and `region`. | — | — | R-291 | — |
| TRM-588 | invalidAspectRatio | `InvalidAspectRatio` | The error code when `aspectRatio` of `/arrange` is not `W:H` with two whole numbers. | — | — | R-291 | — |
| TRM-589 | originalText | `originalText` | The text of a Text Item before the line breaks of Excalidraw (the Excalidraw field `originalText`). | — | — | R-291 | — |
| TRM-593 | lanPort | `--lan-port`, `lanPort` | The port on which the Board Server serves the Board API and the Page with https on all network addresses while LAN mode is on (`server.js --lan-port`, the field `lanPort`). | — | — | R-291 | — |
| TRM-594 | v1StartLanMode | `/v1/start-lan-mode`, `start-lan-mode` | The request `POST /v1/start-lan-mode` which starts LAN mode beside the local address with no restart of the Board Server, and the command `board.js start-lan-mode` which sends the request. | — | — | R-291 | — |
| TRM-595 | lanModeChanged | `lanModeChanged` | The stream event which gives each open Page `isLanMode` and the new `lanLinks` after the start and after the end of LAN mode. | — | lanLinksChanged (20261225T003628Z) | R-291 | — |
| TRM-596 | lanModeStarted | `LanModeStarted` | The Event when the Board Server has started LAN mode. | — | — | R-291 | — |
| TRM-597 | lanModeFailed | `LanModeFailed` | The Event when the Board Server could not start LAN mode; the Board Server serves the local address on. | — | — | R-291 | — |
| TRM-598 | serverCertEnded | `ServerCertEnded` | The Event when the server certificate which LAN mode uses has ended while LAN mode is on; the Board Server has closed the ports of LAN mode and serves the local address on. | — | — | R-291 | — |
| TRM-599 | certRecordJson | `cert-record.json` | The file in `lan/` of the record of the server certificate of LAN mode which `setup.js --prepares-lan-mode` made: the LAN addresses, the addresses in the certificate, the serial number of the CA, and the times of the certificate (schema `cert-record.schema.json`). | — | certInfoJson (20261226T003108Z), certSettingsJson (20261226T003108Z) | R-325 | — |
| TRM-600 | pageLibrariesUnavailable | `PageLibrariesUnavailable` | The error code (503) when the Board Server has no checked libraries of the Page yet: the fetch of the first start found no internet, found a file that differs from the list, or runs longer than 60 s at an open (FR-1249). | — | — | — | OPI-23 (owner question 109): first candidate `PageLibrariesUnavailable` (NEIM, OKPN: what is not ready, in the form of the other error codes); other candidate `PageLibrariesNotReady` |
| TRM-601 | grwbVendorSource | `GRWB_VENDOR_SOURCE` | The environment variable of the Board Server which names a folder with the libraries of the Page in the form of `<Data Root>/vendor/<manifest ID>/`; the Board Server then takes the libraries from the folder in place of the internet and checks each file (FR-1251). | — | — | — | OPI-23 (owner question 109): first candidate `GRWB_VENDOR_COPIES_FOLDER` (the value is a folder of checked copies; "source" names `vendor-sources.json` and the source of each file; same words as the tool switch `--copies-folder`); other candidate `GRWB_VENDOR_SOURCE`; the name in place `GRWB_VENDOR_SOURCE` stays until the answer |
| TRM-602 | vendorFolder | `vendor/`, `/vendor/` | The folder of the Data Root with the checked libraries of the Page: one folder `<manifest ID>/` for the list of the plugin, and `.fetching-<manifest ID>/` while a fetch runs (FR-1248). The URL path `/vendor/` of the Board API serves the files of the folder `<manifest ID>/`. | — | — | — | OPI-23 (owner question 109): first candidate `vendor/` and `/vendor/` (the usual word for copies of third-party parts); other candidate `page-libraries/` |
| TRM-603 | vendorManifestJson | `vendor-manifest.json` | The list of the libraries of the Page in the plugin (`skills/debug-board-server/vendor-manifest.json`): the import map, the packages and the license of each package, and the path, the source, the size, and the SHA-256 of each file (schema `vendor-manifest.schema.json`). | — | — | — | OPI-23 (owner question 109): first candidate `vendor-manifest.json`; other candidate `page-libraries.json` |
| TRM-604 | manifestId | manifest ID | The first 16 hex digits of the SHA-256 of the bytes of `vendor-manifest.json`; the name of the folder of the checked libraries of one list in `<Data Root>/vendor/`. | — | — | — | OPI-23 (owner question 109): first candidate `manifest ID` (the ID of the bytes of `vendor-manifest.json`); other candidate `list ID` |
| TRM-605 | esmShAddress | `esmShAddress` | The address of esm.sh from which the fetch takes one file of `vendor-manifest.json`. | — | — | — | OPI-23 (owner question 109): first candidate `esmShAddress`; other candidate `esmShUrl` |
| TRM-606 | tarballPackage | `tarballPackage` | The package (name@version) of the entry of `tarballs` whose npm tarball holds one file of `vendor-manifest.json`. | — | — | — | OPI-23 (owner question 109): first candidate `tarballPackage` (names `package` of an entry of `tarballs`); other candidate `sourcePackage` |
| TRM-607 | tarballPath | `tarballPath` | The path of one file of `vendor-manifest.json` inside the npm tarball of the file (for example `package/dist/prod/index.css`). | — | — | — | OPI-23 (owner question 109): first candidate `pathInTarball` (the path of the file inside the tarball, not the path of the tarball); other candidate `tarballPath`; the name in place `tarballPath` stays until the answer |
| TRM-608 | tarballs | `tarballs` | The npm tarballs of `vendor-manifest.json`, each with the package, the address in the npm registry, and the `integrity` (sha512) of the tarball. | — | — | — | OPI-23 (owner question 109): first candidate `tarballs` (R2: a collection is plural); other candidate `npmTarballs` |
| TRM-609 | addressAliases | `addressAliases` | The addresses of esm.sh in `vendor-manifest.json` which stand for another address (a stub of esm.sh or a redirect), each with the address for which the address stands; the fetch writes the imports of a module through the aliases. | — | — | — | OPI-23 (owner question 109): first candidate `addressAliases`; other candidate `esmShAliases` |
| TRM-610 | servedBytes | `servedBytes` | The sum of `bytes` of the `files` of `vendor-manifest.json`: the size in bytes of the libraries of the Page that the Board Server serves. | — | — | — | OPI-23 (owner question 109): first candidate `servedByteCount` (the value is a count; a name with "bytes" reads as the bytes themselves, OKPN); other candidate `servedBytes`; the name in place `servedBytes` stays until the answer |
| TRM-611 | madeBy | `madeBy` | The tool that wrote `vendor-manifest.json` (`tools/vendor-page-libraries/cli.js`). | — | — | — | OPI-23 (owner question 109): first candidate `madeBy`; other candidate `writtenBy` |
| TRM-612 | esmTarget | `esmTarget` | The build target of esm.sh (for example `es2022`) of the modules of the libraries of the Page, in `vendor-sources.json` and in `vendor-manifest.json`. | — | — | — | OPI-23 (owner question 109): first candidate `esmTarget`; other candidate `esmBuildTarget` |
| TRM-613 | importMap | `importMap` | The import map of the Page (the Web standard): each bare module name and the address of the module. `vendor-sources.json` holds the pinned esm.sh URLs, and `vendor-manifest.json` the paths under `/vendor/`. | — | — | — | OPI-23 (owner question 109): first candidate `importMap` (the word of the Web standard); other candidate `pageImportMap` |
| TRM-614 | packagesWithLicenseNote | `packagesWithLicenseNote` | The packages of `vendor-manifest.json` (name@version) whose npm tarball holds no license file, so a note with the MIT text stands in place of the license file. | — | — | — | OPI-23 (owner question 109): first candidate `packagesWithLicenseNote` (same words as the first candidate `hasLicenseNote`); other candidate `packagesWithoutLicenseFile` |
| TRM-615 | packages | `packages` | Every npm package of the libraries of the Page in `vendor-manifest.json`, each with the name, the version, the `license`, and the `licenseFiles`. | — | — | — | OPI-23 (owner question 109): first candidate `packages`; other candidate `licensedPackages` |
| TRM-616 | bytes | `bytes` | The size in bytes of one file of `files` of `vendor-manifest.json`. | — | — | — | OPI-23 (owner question 109): first candidate `byteCount` (same form as the first candidate `servedByteCount`); other candidate `bytes`; the name in place `bytes` stays until the answer |
| TRM-617 | license | `license` | The `license` field of the package.json of one package of `vendor-manifest.json`, as text, or null when the package.json has none. | — | — | — | OPI-23 (owner question 109): first candidate `license` (the field name of npm, copied as npm names the field); other candidate `licenseField` |
| TRM-618 | licenseFiles | `licenseFiles` | The paths under `skills/debug-board-server/` (in `vendor-licenses/`) of the license files of one package of `vendor-manifest.json`. | — | — | — | OPI-23 (owner question 109): first candidate `licenseFiles`; other candidate `licenseFilePaths` |
| TRM-619 | isLicenseNote | `isLicenseNote` | The flag of one package of `vendor-manifest.json`, present and true when the license file of the package is the note of the tool with the MIT text. | — | — | — | OPI-23 (owner question 109): first candidate `hasLicenseNote` (R2 Boolean names: "the package has a license note"; "the package is license note" says another thing); other candidate `isLicenseNote`; the name in place `isLicenseNote` stays until the answer |
| TRM-620 | covers | `covers` | The text of one package of `vendor-manifest.json` that names what else the license of the package covers (the Node.js shims of esm.sh under `packages/node/`). | — | — | — | OPI-23 (owner question 109): first candidate `licenseScope` (NEIM: the value is a sentence about the scope of the license, not a verb); other candidate `covers`; the name in place `covers` stays until the answer |
| TRM-621 | integrity | `integrity` | The `dist.integrity` (sha512) of the npm registry of one entry of `tarballs`, against which the fetch checks the whole tarball. | — | — | — | OPI-23 (owner question 109): first candidate `integrity` (the field name of npm); other candidate `tarballIntegrity` |
| TRM-622 | address | `address` | The address in the npm registry of the npm tarball of one entry of `tarballs`. | — | — | — | OPI-23 (owner question 109): first candidate `address`; other candidate `tarballAddress` |
| TRM-623 | package | `package` | The package (name@version) of one entry of `tarballs`. | — | — | — | OPI-23 (owner question 109): first candidate `package`; other candidate `packageKey` |
| TRM-624 | npmFiles | `npmFiles` | The files that `tools/vendor-page-libraries/cli.js` takes from npm tarballs, in `vendor-sources.json`: each entry with the name and the version of the package, the file paths, and the target folder `to`. | — | — | — | OPI-23 (owner question 109): first candidate `npmFiles`; other candidate `tarballFiles` |
| TRM-625 | esmShLicense | `esmShLicense` | The npm package (name and version) in `vendor-sources.json` whose license file covers the Node.js shims of esm.sh under `packages/node/`. | — | — | — | OPI-23 (owner question 109): first candidate `esmShLicensePackage` (the value is a package, not the text of a license, OKPN); other candidate `esmShLicense`; the name in place `esmShLicense` stays until the answer |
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

The actors are the user (the person who talks with the Agent in the Claude Code chat), a Person (a human who writes on the Board; the user can be a Person too), and the requester (the user in the chat or a Person on the Board). 1.11 defines the system, and the Agent is outside the system. The Agent is a supporting actor: where a step, a rejection, or a postcondition says that the system tells, asks, answers, draws, or records a decision of the user, the system tells the Agent to do the action, and the Agent does the action.

### 2.1 Use Cases

#### UC-1 Open a Board (OpenBoard)

| Field | Content |
| -- | ---- |
| intent | The user starts a talk with the Agent on an existing Board. traces: G-1, G-2 |
| trigger | When the user asks the Agent in the chat to talk on a Board |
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
- RJ4 (step 1) If the request holds a line height outside the range of `--line-height` (5.1), the system opens no Board and tells the Agent the range.
- RJ5 (step 1) If the request holds a Watcher name which breaks the rule of Watcher names (1.11), the system refuses the Watcher name.

The number RJ3 stays unused: ruling R-315 removed the refusal for a Board Server in the other mode, because LAN mode starts beside the local address (ADR-57).

#### UC-2 Create a Board (CreateBoard)

| Field | Content |
| -- | ---- |
| intent | The user starts a new Board for a new topic. traces: GL-4 |
| trigger | When the user asks the Agent for a Board of a new topic |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The system has stored the new Board and holds the postcondition of UC-1.OK for the new Board. |

**steps**

1. The user provides a Board ID and a Board title.
2. The system makes the Board.
3. The system opens the Board as in UC-1 steps 2 to 4.

**rejection**

- RJ1 (step 1) If the Board ID breaks the rule of Board IDs, the system tells the user the rule.
- RJ2 (step 1) If an existing Board, an archived Board, or a Board ID Redirect uses the Board ID, the system shows the user the Board title of the Board with the ID.
- RJ3 (step 1) If the system already stores `maxStoredBoardCount` (5.1) Boards, the system tells the user the number of stored Boards.

#### UC-3 Check the Boards (ListBoards)

| Field | Content |
| -- | ---- |
| intent | The user learns which Boards exist and the state of each Board. traces: GL-4 |
| trigger | When the user asks the Agent which Boards exist |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The Boards stay unchanged. |

**steps**

1. The user asks for the list of Boards, with or without the archived Boards.
2. The system shows the user one row per Board: the Board ID, the Board title, the load state, the number of Pages, the Watchers, and the time of the last use.

**rejection**

—

#### UC-4 Rename a Board (RenameBoard)

| Field | Content |
| -- | ---- |
| intent | The user gives a Board a title or a Board ID which fits the topic. traces: GL-4 |
| trigger | When the topic of a Board changes |
| precondition | The Board exists. |
| postcondition | The system has stored the new Board title or the new Board ID. For a new Board ID, the old Board ID leads to the Board for `boardIdRedirectDays` (5.1). |

**steps**

1. The user provides a new Board title, a new Board ID, or both.
2. The system shows the user the new Board ID and the new Board title.

**rejection**

- RJ1 (step 1) If the new Board ID breaks the rule of Board IDs, the system tells the user the rule.
- RJ2 (step 1) If another Board, an archived Board, or a Board ID Redirect uses the new Board ID, the system shows the user the Board title of the Board with the ID.

#### UC-5 Archive a Board (ArchiveBoard)

| Field | Content |
| -- | ---- |
| intent | The user puts away a Board of a finished topic. traces: GL-4 |
| trigger | When the user asks the Agent to archive a Board |
| precondition | The Board exists. |
| postcondition | The system has unloaded the Board and moved the Board Folder to the archive. |

**steps**

1. The user names the Board to archive.
2. The system tells the user that the system has archived the Board.

**rejection**

—

#### UC-6 Restore a Board (RestoreBoard)

| Field | Content |
| -- | ---- |
| intent | The user brings back an archived Board. traces: GL-4 |
| trigger | When the user asks the Agent to restore an archived Board |
| precondition | The Board is archived. |
| postcondition | The system has moved the Board Folder back from the archive. |

**steps**

1. The user names the archived Board.
2. The system tells the user that the Board is back.

**rejection**

- RJ1 (step 1) If the system already stores `maxStoredBoardCount` (5.1) Boards, the system tells the user the number of stored Boards.

#### UC-7 Delete a Board (DeleteBoard)

| Field | Content |
| -- | ---- |
| intent | The user removes a Board for good. traces: GL-4, GL-1 |
| trigger | When the user asks the Agent to delete a Board |
| precondition | The Board exists. |
| postcondition | The system has recorded the decision of the user: after a Permission, the system has deleted the Board Folder; after a refusal, the Board stays. |

**steps**

1. The user names the Board to delete.
2. The system asks the user in the Claude Code chat for a Permission.
3. The user gives or refuses the Permission in the Claude Code chat.
4. The system tells the user whether the system has deleted the Board.

**rejection**

- RJ1 (step 1) If the request to delete comes as a Board text, the system keeps the Board and asks the user to ask in the Claude Code chat.

#### UC-8 Close a Board (CloseBoard)

| Field | Content |
| -- | ---- |
| intent | The user ends the use of a Board. traces: GL-4 |
| trigger | When the user asks the Agent in the chat to stop or to close the Board |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The system has stopped the watch of the session and unloaded the Board. After the last Loaded Board, the system has stopped the Board Server. Each Page of the Board shows the stopped mark. |

**steps**

1. The user asks the Agent in the chat to stop or to close the Board.
2. The system tells the user that the system has closed the Board, and whether the Board Server stopped.

**rejection**

- RJ1 (step 1) If the request to close comes as a Board text, the system leaves the Board open and asks the user to ask in the Claude Code chat.

#### UC-9 Open a Board on the LAN (StartLanMode)

| Field | Content |
| -- | ---- |
| intent | The user opens a Board to the devices on the same LAN. traces: UCF-3 |
| trigger | When the user asks the Agent for LAN mode |
| precondition | The user has installed the plugin and Node.js 20 or later. |
| postcondition | The system serves the Boards with https on the LAN beside the local address (LAN mode), holds the CA, and holds the postcondition of UC-1.OK for the Board. The other Loaded Boards run on. |

**steps**

1. The user asks for LAN mode.
2. The system tells the user the download size of the LAN setup.
3. The user agrees to the download.
4. The system prepares LAN mode.
5. The system opens the Board in LAN mode and shows the user the steps to join from another device.

**rejection**

- RJ2 (step 1) If the time lies after `caNotAfter` (5.1; the end of LAN mode, ADR-55), the system opens the Board on this computer only and tells the user that LAN mode has ended.

The number RJ1 stays unused: ruling R-315 removed the refusal for a Board Server in local mode, because LAN mode starts beside the local address with no restart (ADR-57).

#### UC-10 Join a Board from another device (JoinFromDevice)

| Field | Content |
| -- | ---- |
| intent | A Person joins the Board from another device on the same LAN. traces: UCF-3 |
| trigger | When a Person wants to join the Board from another device |
| precondition | The postcondition of UC-9.OK holds, and the device is on the same LAN. |
| postcondition | The device shows the Board and keeps the Board in step with the other Pages. |

**steps**

1. The Person trusts the CA on the device, once per device.
2. The Person opens the Board URL for the LAN on the device.
3. The system shows the Board on the device.

**rejection**

- RJ1 (step 2) If the link holds a wrong Board Token, the system refuses the Page.

#### UC-11 Send a message to the Agent (SendMessage)

| Field | Content |
| -- | ---- |
| intent | A Person gets an answer of the Agent to a text on the Board. traces: G-1 |
| trigger | When a Person has written a text on the Board |
| precondition | The postcondition of UC-1.OK holds, and the Page of the Person is connected. |
| postcondition | The system has kept the Send, and the Board holds the Answer below the text of the Person. |

**steps**

1. The Person writes a text on the Board, with or without a Mention.
2. The Person sends the changes to the Agent.
3. The system tells the Person that the changes went out.
4. The system writes the Answer on the Board below the text of the Person.

**rejection**

- RJ1 (step 2) If the Board holds no change since the last Send, the system tells the Person that nothing is new.
- RJ2 (step 4) If the Answer which the Agent writes is missing, blank, longer than `maxTextChars`, or has an `at` that is not two numbers, the system writes no Answer and tells the Agent the reason.
- RJ3 (step 2) If the Board is an Unloaded Board, the system refuses the Send.
- RJ4 (step 4) If a request to scroll the Pages names no target, more than one target, or an ID that no Item of the Board has, the system scrolls no Page and tells the Agent the reason.
- RJ5 (step 1) If the Person pastes a plain text above the Plain Text Paste Limit of 5.1, the system pastes nothing and tells the Person the limit.
- RJ6 (step 4) If the Agent asks for a Send that the Board does not keep, the system tells the Agent that the Send does not exist.

#### UC-12 Ask the Agent about a drawing (LookAtDrawing)

| Field | Content |
| -- | ---- |
| intent | A Person gets the view of the Agent on a drawing of the Person. traces: G-1 |
| trigger | When a Person has drawn on the Board |
| precondition | The postcondition of UC-1.OK holds, and the Page of the Person is connected. |
| postcondition | The system has kept the Send, and the Board holds an Answer about the drawing. |

**steps**

1. The Person draws on the Board.
2. The Person sends the changes to the Agent.
3. The system takes a Screenshot of the drawing.
4. The system writes an Answer about the drawing on the Board.

**rejection**

- RJ1 (step 3) If no Page of the Board is open, the system takes no Screenshot and tells the Agent that no Page is open.
- RJ2 (step 3) If no Item of the Board has the ID which the Screenshot names, the system takes no Screenshot and tells the Agent that the Screenshot failed.
- RJ3 (step 3) If the Screenshot request has a `scale` or a `region` outside the rules of 5.11, the system takes no Screenshot and refuses the request.

#### UC-13 Draw a diagram (DrawDiagram)

| Field | Content |
| -- | ---- |
| intent | The requester gets a diagram drawn on the Board. traces: G-1 |
| trigger | When the requester asks the Agent for a diagram |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the diagram as one Figure of Claude Items, and the system has kept a Snapshot of the Board before the drawing. |

**steps**

1. The requester describes the diagram, or names a Mermaid block or a table of a file.
2. The system draws the diagram on the Board.
3. The system shows the requester the place of the diagram.

**rejection**

- RJ1 (step 1) If the named file holds no matching Mermaid block or table, the system tells the requester the number of blocks in the file.
- RJ2 (step 2) If no Page of the Board is open, the system draws nothing and tells the requester that no Page is open.
- RJ3 (step 1) If the drawing breaks a rule of 5.10.1 (the list of Skeletons, a Skeleton ID already on the Board, or `at`), the system draws nothing and tells the requester the first error.
- RJ4 (step 1) If the Mermaid source is blank, longer than the limit of 5.10.3, holds a statement which FR-093a refuses, or holds text which Mermaid cannot read, the system draws nothing and tells the requester the reason.

#### UC-14 Change items (ChangeItems)

| Field | Content |
| -- | ---- |
| intent | The requester gets Items of the Board moved, resized, recolored, or rewritten. traces: G-1 |
| trigger | When the requester asks the Agent to change Items |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the changed Items, and the system has kept a Snapshot of the Board before the change. |

**steps**

1. The requester names the Items and the change.
2. The system changes the Items on the Board.
3. The system tells the requester the number of changed Items.

**rejection**

- RJ1 (step 2) If no Page of the Board is open, the system changes nothing and tells the requester that no Page is open.
- RJ2 (step 1) If a change breaks a rule of 5.10.2, the system changes nothing and tells the requester the index and the field of the change.
- RJ3 (step 1) If an ID or a figure which the requester names is not on the Board, the system changes nothing and tells the requester the unknown IDs or the figure.
- RJ4 (step 1) If a Person is typing in a named Item, or in a cell of the same table, the system changes nothing and tells the requester the busy Item.

#### UC-15 Delete items (DeleteItems)

| Field | Content |
| -- | ---- |
| intent | The requester removes Items from the Board. traces: UCF-1 |
| trigger | When the requester asks the Agent to delete Items |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board has lost the Items, and the system has kept a Snapshot of the Board before the deletion. |

**steps**

1. The requester names the Items to delete, or a Figure, or the whole Board.
2. The system deletes the Items.
3. The system tells the requester the number of deleted Items.

**rejection**

- RJ1 (step 1) If the deletion covers more than `largeDeletionItemCount` (5.1) Items, the system deletes nothing, tells the user the number of Items in the Claude Code chat, and asks the user for a Permission.
- RJ2 (step 1) If an ID or a figure which the requester names is not on the Board, the system deletes nothing and tells the requester the unknown IDs or the figure.
- RJ3 (step 1) If a Person is typing in a named Item, the system deletes nothing and tells the requester the busy Item.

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

#### UC-17 Take back the last change of the Agent (UndoChange)

| Field | Content |
| -- | ---- |
| intent | The requester gets the system to take back the last Operation of the Agent. traces: UCF-2 |
| trigger | When the requester says that the last change by the Agent is wrong |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the state before the last Operation of the Agent, and the system has removed the Operation from the undo list. |

**steps**

1. The requester asks the Agent to take back the last change.
2. The system restores the Board to the Snapshot of the last Operation of the Agent.
3. The system tells the requester the kind of the restored Operation.

**rejection**

- RJ1 (step 1) If the undo list holds no Operation of the Agent, the system tells the requester that nothing remains to take back.
- RJ2 (step 1) If a Person changed an Element of the last Operation after the Operation, the system shows the user the changed Items and asks the user in the Claude Code chat for a Permission.

#### UC-18 Decide on an undo over a change of a Person (ConfirmForcedUndo)

| Field | Content |
| -- | ---- |
| intent | The user decides whether an undo runs over the change of a Person. traces: UCF-2 |
| trigger | When the system asks the user for a Permission for an undo over the change of a Person |
| precondition | The postcondition of UC-17.RJ2 holds. |
| postcondition | The system has recorded the decision of the user: after a Permission, the Board holds the state before the last Operation of the Agent; after a refusal, the Board stays. |

**steps**

1. The user gives or refuses the Permission in the Claude Code chat.
2. The system tells the user whether the undo ran.

**rejection**

—

#### UC-19 See what the Agent is doing (CheckAgentState)

| Field | Content |
| -- | ---- |
| intent | A Person learns whether the Agent is reading, working, or idle, who watches the Board, and whether changes wait for a Send. traces: GL-3 |
| trigger | When a Person looks at the Board |
| precondition | A Page of the Board is open. |
| postcondition | The Board stays unchanged. |

**steps**

1. The Person looks at the Status mark of the Board.
2. The system shows the Person the state of the Agent and the Watcher names.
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

- RJ1 (step 1) If the image is not PNG, JPEG, GIF, or WebP, or the image is larger than the limit of FR-083, the system keeps the image off the Board of the Board Server.
- RJ2 (step 1) If a pasted or dropped figure is above the Figure Paste Limit or the Inflated Scene Limit of 5.1, holds no scene, or holds an Excalidraw JSON above the limit of one body of 5.2, the system keeps the figure off the Board and tells the Person the reason.

#### UC-21 Save a Board to a file (SaveBoardFile)

| Field | Content |
| -- | ---- |
| intent | The user keeps a Board as a `.excalidraw` file. traces: GL-5 |
| trigger | When the user asks the Agent to save the Board |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The folder holds a new `.excalidraw` file of the Board, and the Board stays unchanged. |

**steps**

1. The user provides a folder.
2. The system writes the file and shows the user the path.

**rejection**

- RJ1 (step 1) If the folder breaks the file rule (FR-272), the system writes nothing and tells the user the rule.
- RJ2 (step 2) If a file with the name of the new file exists in the folder, the system writes nothing and tells the user that the file exists.

#### UC-22 Load a file onto a Board (LoadBoardFile)

| Field | Content |
| -- | ---- |
| intent | The user brings the drawing of an Excalidraw file (`.excalidraw`, or `.json` such as an unload copy) onto a Board. traces: GL-5 |
| trigger | When the user asks the Agent to load a file |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The Board holds the Elements of the file as one Operation, and the system has kept a Snapshot of the Board before the load. |

**steps**

1. The user provides an Excalidraw file (`.excalidraw`, or `.json` such as an unload copy), with or without a place.
2. The system adds the Elements of the file to the Board.
3. The system shows the user the box of the loaded drawing and the number of left-out Elements.

**rejection**

- RJ1 (step 1) If the file breaks the file rule (FR-272) or holds no Excalidraw scene, the system leaves the Board unchanged and tells the user the cause.

#### UC-23 Export a figure (ExportFigure)

| Field | Content |
| -- | ---- |
| intent | The user gets a figure of the Board as a PNG or SVG file. traces: GL-5 |
| trigger | When the user asks the Agent to export a figure |
| precondition | The postcondition of UC-1.OK holds. |
| postcondition | The folder holds a new PNG or SVG file, and the Board stays unchanged. |

**steps**

1. The user provides a folder, the format, and the area (a Region, a Figure, or the whole Board).
2. The system writes the file and shows the user the path and the size.

**rejection**

- RJ1 (step 1) If the folder breaks the file rule (FR-272), the system writes nothing and tells the user the rule.
- RJ2 (step 2) If a file with the name of the new file exists in the folder, the system writes nothing and tells the user that the file exists.
- RJ3 (step 1) If no Page of the Board is open, the system writes nothing and tells the user that no Page is open.

#### UC-24 Import a picture (ImportPicture)

| Field | Content |
| -- | ---- |
| intent | The user puts a PNG or SVG picture from a file onto a Board. traces: GL-5 |
| trigger | When the user asks the Agent to import a picture |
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

- RJ1 (step 6) If the framework names no entry of `frameworks.json`, the frame spec names an unknown shape or a prefix which breaks the rule of FR-350, or an example names a Slot which the frame does not have (FR-1205), the system draws no frame and tells the reason.
- RJ2 (step 6) If the entry of the framework names a skill, the system draws no frame and tells the Agent to run the skill.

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

- RJ1 (step 2) If the Issue is not yet one question which the user can answer, the system stays at the step Issue and asks the user to narrow the Issue.

### 2.2 Use Case Flows

#### UCF-1 Delete many Items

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
    R->>S: UC-17 Take back the last change of the Agent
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
    U->>S: UC-9 Open a Board on the LAN
    Note over S,P: Wait until a Person joins from another device
    P->>S: UC-10 Join a Board from another device
```

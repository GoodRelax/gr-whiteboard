# gr-whiteboard - Specification (Chapters 4 and 5)

First file: [spec-ch1-2.md](spec-ch1-2.md)

## Chapter 4. Architecture

### 4.1 Architecture Concept

The design keeps the rings of 4.1. Dependencies point inward only.

| Ring | What belongs here | Dependencies |
|:---|:---|:---|
| Entity | Rules with no I/O: IDs, Addresses, table grid, placement, operation checks, diffs. All `pure`. | Entity only |
| Use Case | One Board's behavior and the set of Boards: `BoardHost`, `BoardSession`, `BoardHub`, `OperationLog`, `WatcherRegistry`, `IdleTimer`. | Entity, and ports passed in |
| Adapter | HTTP, files, stdio, the debug log: `BoardApi`, `ControlApi`, `BoardFolder`, `EventSink`, `DebugLog`, tools of MCP. | Use Case through its public face |
| Framework and drivers | `server.js` (wiring), Node `http`, the Page with Excalidraw, `mcp.js` (wiring). | everything, nothing depends on it |

```mermaid
graph TB
  subgraph Browser
    PAGE["PageUi<br/>page/app.js + page/lib/*.mjs"]
  end
  subgraph Claude["Claude Code session"]
    MCP["McpTools<br/>mcp.js, tools/*.js, lib/*"]
    WATCH["client.js watch (Monitor)"]
    HOOK["hooks/arm-watch.js"]
  end
  subgraph Server["Board Server process"]
    API["ServerApis<br/>BoardApi, ControlApi"]
    HOST["BoardHost"]
    S1["BoardSession a"]
    S2["BoardSession b"]
    CORE["BoardCore (pure)"]
    STORE["BoardStorage<br/>BoardFolder, SentLog, SvgLinks, DebugLog"]
  end
  PAGE -->|"SSE + POST /b/id/..."| API
  MCP -->|"HTTP 127.0.0.1 /v1/..."| API
  WATCH -->|"stream /v1/boards/id/watch"| API
  HOOK -.->|"additionalContext"| MCP
  API --> HOST
  HOST --> S1
  HOST --> S2
  S1 --> CORE
  S1 --> STORE
  HOST --> STORE
```

### 4.2 Components

Seven components, one SUB each (R-221). Responsibility sentences follow the SRP test of the standard: one phrase after procedure, scope, and constraint are removed.

| Code | Name | Responsibility (one sentence) | Ring | Public interface | traces |
|:---|:---|:---|:---|:---|:---|
| CORE | BoardCore | Decide what a Board change means, with no I/O. | Entity | 4.2.1 | UC-11, UC-12, UC-13, UC-14, UC-15, UC-17, FR-302, FR-305 |
| STORE | BoardStorage | Keep Board data and logs on disk. | Adapter | 4.2.2 | UC-4, UC-5, UC-6, UC-7, UC-17, FR-040, FR-653, FR-287 |
| HOST | BoardHosting | Run Boards in one process. | Use Case | 4.2.3 | UC-1, UC-2, UC-3, UC-4, UC-5, UC-6, UC-7, UC-8, FR-200, FR-211 |
| API | ServerApis | Carry requests between HTTP and the Host. | Adapter | 4.2.4; the paths of 5.2 and 5.3 | UC-9, UC-10, FR-857, FR-048, FR-864 |
| MCP | McpTools | Give the Agent its tools and its watch. | Adapter | 4.2.5; the tools of 5.11.2 | UC-1, UC-12, UC-13, UC-14, UC-21, UC-22, UC-23, UC-24, FR-140 |
| PAGE | PageUi | Show a Board in a browser and run its Jobs. | Driver | 4.2.6; the Page at `/b/<id>/` | UC-10, UC-11, UC-19, UC-20, UC-23, FR-171 |
| SKILL | SkillsDocs | Tell the Agent and the reader how to use it. | Text | The six Skills and the README | UC-25, UC-26, UC-27, UC-28, FR-054, FR-179 |

Each use case of Chapter 2 has one UseCase with the same name. A UseCase runs through the components of the column "Components"; the public interface is the tool, the command, or the part of the Page which starts the UseCase.

| Name | Responsibility | Public interface | Components | traces |
|:---|:---|:---|:---|:---|
| OpenBoard | Open a stored Board for the user. | `open_board`; `board.js start` | MCP, HOST | UC-1 |
| CreateBoard | Make a new Board and open the Board. | `create_board` | MCP, HOST | UC-2 |
| ListBoards | Show the stored Boards. | `list_boards` | MCP, HOST | UC-3 |
| RenameBoard | Change the ID or the title of a Board. | `rename_board` | MCP, HOST | UC-4 |
| ArchiveBoard | Put a Board into the archive. | `archive_board` | MCP, HOST | UC-5 |
| RestoreBoard | Bring a Board back from the archive. | `restore_board` | MCP, HOST | UC-6 |
| DeleteBoard | Delete a Board for good. | `delete_board` | MCP, HOST | UC-7 |
| CloseBoard | Unload a Board. | `close_board` | MCP, HOST | UC-8 |
| StartLanMode | Start the Server for other devices. | `open_board` with `lan`; `setup.js --lan` | MCP, API | UC-9 |
| JoinFromDevice | Let another device open a Board. | The Join dialog; `GET /b/<id>/` | PAGE, API | UC-10 |
| SendMessage | Carry the changes of a Person to the Agent, and the Answer back. | The Send button; `read_messages`; `write_answer` | PAGE, HOST, MCP | UC-11 |
| LookAtDrawing | Show a drawing to the Agent. | `take_screenshot`; `read_board`; `find_cell` | MCP, HOST, PAGE | UC-12 |
| DrawDiagram | Draw a diagram or a table. | `draw_mermaid`; `draw_table`; `draw_skeletons` | MCP, HOST, PAGE | UC-13 |
| ChangeItems | Change Items. | `edit_items` | MCP, HOST, PAGE | UC-14 |
| DeleteItems | Delete Items. | `delete_items` | MCP, HOST | UC-15 |
| ConfirmDeletion | Delete many Items only after a yes of the user. | `delete_items` with `confirm` | SKILL, HOST | UC-16 |
| UndoChange | Take back the last Operation. | `undo_operation` | MCP, HOST | UC-17 |
| ConfirmForcedUndo | Undo over a change of a Person only after a yes of the user. | `undo_operation` with `force` | SKILL, HOST | UC-18 |
| CheckClaudeState | Show what Claude does. | The Status mark; `show_activity`; `read_status` | PAGE, HOST, MCP | UC-19 |
| AddImage | Put an image of a Person on the Board. | The image tool, a paste, or a drop on the Page | PAGE, API | UC-20 |
| SaveBoardFile | Write a Board to an `.excalidraw` file. | `save_excalidraw` | MCP, HOST | UC-21 |
| LoadBoardFile | Add the Elements of an `.excalidraw` file to a Board. | `load_excalidraw` | MCP, HOST | UC-22 |
| ExportFigure | Write a figure to a PNG or SVG file. | `export_png`; `export_svg` | MCP, HOST, PAGE | UC-23 |
| ImportPicture | Put a PNG or SVG file on a Board. | `import_png`; `import_svg` | MCP, HOST, PAGE | UC-24 |
| SortOutWorry | Lead a person through a business framework. | The Skill `consult-on-board`; `frame.js` | SKILL | UC-25 |
| FindRootCauses | Lead a person to the root causes of a problem. | The Skill `five-whys` | SKILL | UC-26 |
| ThinkWithFourForms | Lead a person through the Four Forms. | The Skill `four-forms` | SKILL | UC-27 |
| FindIssue | Lead a person to the issue of a matter. | The Skill `issue-driven` | SKILL | UC-28 |

#### 4.2.1 BoardCore (CORE): pure, `@purity pure`

Files in `skills/debug-board-server/scripts/lib/`. New: `board-id.js`, `address.js`, `table-grid.js`, `region.js`, `figure-form.js`. Changed: `answer-placement.js`, `board-ops.js`, `board-store.js`, `board-diff.js`, `excalidraw-file.js`, `board-files.js` (read only for review; FR-083 stays).

| Public face | Meaning |
|:---|:---|
| `isBoardId(text)`, `isWatcherName(text)`, `resolveWatcherName(watchers, wanted, session)` returns `{name, replaces}` | FR-201, IMPS-299, IMPS-300. `watchers` is `[{name, session, asked}]`; `replaces` is the name of the Watcher of the same session that the new stream replaces, or null. |
| `parseAddress(text)` returns `{to: [name]}` or `{to: []}` | FR-223. The text stays as written. |
| `tableGrids(items)`, `locateCell(items, x, y)`, `wrapCellText(text, widthPx, fontSizePx)`, `wrappedCellChanges(changes, elements)`, `planTableGrowth(elements, textBoxes, stamp)`, `freeTablePrefix(ids)` | FR-184 to FR-187, FR-189. `locateCell` returns `{cell, table, row, col, filled, box}` or null. `planTableGrowth` returns `{changed, grown, skipped: [{table, reason}]}`. `textBoxes` maps each changed cell to its box. `stamp` carries `nowMs` and a nonce maker, as `planDelete` does. |
| `placeAnswer(items, ownIds, gapPx, indentPx, size, {answeredId, stepPx})`, `estimateSize(text, fontSizePx, lineHeight)`, `obstacleBoxes(items, size)` | FR-189: one box per table; FR-253: a rectangle larger than the Answer (`size`) is free inside and blocked on its border. `answeredId` is the Message that the Answer answers (FR-254). |
| `checkDraw`, `checkMermaid` returns `{source, at, kind}`, `checkEdit`, `checkDeleteBody`, `planDelete`, `filterDrawResult(list, elements, boardTargets, allowImage, figureId, mermaidKind)`, `filterEditResult` | `elbowed`, `roundness`, the two arrowheads, `points` on edit; `figureIdsOf`, `itemsOfFigure`. `checkEdit` takes `{changes}` or `{figure, change}` and returns a list of Changes. |
| `figureStampsDropped(incoming, elements)` | FR-626. Runs before `mergeElements` on every list of a Page. |
| `foldMoves(changes, baseline, current)`, `figureForm(summaries, kind, board)` | FR-302, FR-305. `foldMoves` runs after `diffBoards` and before the changes are counted, because a rewired arrow with the same points is in no list of `diffBoards`. |
| `parseExcalidrawFile(json)`, `planLoad(parsed, at, stamp)` | FR-274. New ids, links kept, one new prefix per table, `dropped` counted. `stamp` is `{nowMs, nonce, newId, figureId, boardIds, topIndex}`; `topIndex` is the highest layer `index` on the Board. |
| `isRegion(value)`, `regionOfFigure(items, figureId)`, `regionAround(item, items)`, `overlapsRegion(box, region)`, `overlapsOf(newItems, items)` | FR-256, FR-257, FR-309. Half-open. |

`planLoad` is in `excalidraw-file.js` (it is about the file), and the region functions are in `region.js`.

#### 4.2.2 BoardStorage (STORE)

Files: `data-files.js` (keeps `writeFileAtomic`, `readJsonOrNull`, board, files, snapshots), `board-folder.js` (new), `migration.js` (new), `sent-log.js` (new), `svg-links.js` (new), `debug-log.js` (new), `event-sink.js`, `config.js`.

| Public face | Meaning |
|:---|:---|
| `dataLayout(dataRoot)` | All paths of 5.4, one place; `layout.lan` has the paths of the CA and the certificate. |
| `createBoardCatalog(dataRoot, nowMs)` | Reads every `meta.json` and `token.txt` at start; `list()` (stored and archived, each with `archived`), `get(id)`, `resolve(id)` returns `{entry, movedFrom}` or null (through forwards), `pathsOf(id)`, `add(meta)`, `update(id, patch)`, `rename(oldId, newId)`, `archive(id)`, `restore(id)`, `remove(id)` (through `.trash`), `addForward`, `forwardsTo(id)`, `dropExpired`, `takeWarnings()`. It writes the file and the memory in one step (IMPS-332, ADR-021). An entry holds the Token, so no reply spreads an entry. |
| `moveBoardFolder(from, to)` | The sync rename with 5 tries, 100 ms apart (FR-206, 4.4.5). |
| `createSnapshotStore(pathsOf, nowMs)`, `createFileStore(pathsOf)` | Each takes a function that returns the current paths, so no store closes over a folder name (4.5). |
| `migrateIfNeeded(dataRoot)` | IMPS-256, ADR-023. `board.js`, `setup.js`, and `server.js` call it first. Returns `{migrated, state}` or throws `MigrationFailed`, also for a `data-version.json` with a `v` above 2. |
| `createSentLog(pathsOf, nowMs)` | `append(event)` returns `{seq, atMs}`, `readAt(atMs)`, `readSince(seq)` returns `{sends, lost}`, `sendCount()`, `flush()`, `takeWarnings()`. FR-240. `sent` is the Event without `v` and `atMs`. |
| `createSvgLinks(pathsOf, nowMs)`, `isPlacedFileId(fileId, dataUrl)` | `add(fileId, link)`, `of(fileIds)`, `pruneTo(fileIdsInUse)`. IMPS-404, IMPS-413. |
| `createDebugLog(dataRoot, nowMs)` | `write(fields)`: filters to the fixed list, rotates at 100 kB (102,400 bytes), never throws (FR-287 to FR-292). |

`createBoardCatalog` is the one place that knows about `meta.json` and `aliases.json`. Every JSON data file carries `v`, a file with no `v` reads as version 1 (R-277), and every reader checks `v` (IMPS-541, IMPS-542). `token.txt` and the files of `lan/` in PEM form are plain text, and `migration.lock` lives only during a migration, so they carry no `v`.

#### 4.2.3 BoardHosting (HOST)

Files: `server.js` (wiring only, target under 150 lines), `board-host.js` (new), `board-session.js` (new, takes from `main()` of today's `server.js` everything that is one Board, with `takeShot`, `exportBoard`, and the status parts past line 395), `board-hub.js`, `watcher-registry.js` (new), `idle-timer.js`, `operation-log.js`, `message-tracker.js` (unchanged).

| Public face | Meaning |
|:---|:---|
| `createBoardHost({catalog, config, events, clock, debugLog, networkOf, onEmpty})` | One per process. The paths come from `catalog`; `networkOf()` gives the LAN addresses and the CA port for the links. |
| `host.create({id, title})`, `open(id, {sessionKey, lineHeight})`, `close(id, reason)`, `rename(id, {id, title})`, `archive(id)`, `restore(id)`, `remove(id, {confirm})`, `list({isArchivedToo})` | Lifecycle, all synchronous (ADR-013). The Host checks the ID rule, the state, and the limit of 50; the catalog does not. |
| `host.resolve(id)`, `host.sendCountOf(id)`, `host.status()`, `host.isStopping` | For the routes: an ID through forwards (FR-207), the count of IMPS-340, `GET /v1/status`, and FR-298. |
| `host.sessionFor(id)` | The Loaded `BoardSession`, or throws `BoardStopped` or `NoSuchBoard`. Routes that need a Loaded Board use this. |
| `host.storedView(id)` | Reads of an Unloaded Board from its files: `status()`, `sends`, `excalidrawFile()`. It loads nothing (FR-245). |
| `host.linkOf(id)` | `url` and `lanUrls`, with no load (IMPS-440). |
| `host.tokenOf(id)` | For the Token check, also for an Unloaded Board. Returns null for an unknown ID. |
| `host.stopAll(reason)` | FR-006. |
| `session.draw/mermaid/edit/deleteItems/undo/say/shot/exportArea/importImage/load/setSignal/status/items/excalidrawFile/sends/sendCount/touch` | The behavior of one Loaded Board. Each takes the checked body. |
| `session.addPage(pageId, send, visible, close)` returns `{remove}`; `receiveElements`, `receiveFiles`, `finishJob`, `setVisible` | The stream calls, through the session. `close` lets an unload end the stream. `remove` does nothing when another stream took the Page ID. |
| `session.send(pageId)`, `setAutoSend(on)` | Inbox. |
| `session.openWatch(as, sessionKey, writeLine, endStream)` returns `{name, close}` | IMPS-297, IMPS-299, FR-219: the session writes the last line and ends the stream. |
| `session.relocate(id)` | Called by `rename`. It changes the ID of the session; every store reads `catalog.pathsOf(<ID>)` through `pathsOf`. A running Job continues with the new paths. |
| `session.isClosed` | True after an unload. A route that awaited a body checks it before it writes (Shared state, 4.5). |

`BoardSession` gets its ports by argument: `events` (adds `board`, feeds `WatcherRegistry`), `clock`, `store`, `nonce`, `debugLog`. It has no import of `http`.

`BoardHub` stays one per session. Changes: `requestShot` takes a Region, new Job kinds `import` and `export`, `setWatchers`, `sendMoved`, `bye(reason)`.

The idle timer stays one per session. `EmptyServerTimer` is one `setTimeout` owned by `BoardHost`. Timers are objects of their own, as the standard asks.

#### 4.2.4 ServerApis (API)

Files: `control-api.js`, `board-api.js`, `http-util.js`, `route-table.js` (new, pure), `lan.js`, `ca-http.js`, `cert.js`, `setup.js`, `board.js`.

- `route-table.js`: `matchControl(method, path)` and `matchBoard(method, path)` return `{name, boardId, rest, maxBodyBytes, isTouch}`. Both APIs today use `switch` on an exact key, which cannot carry an ID. A table of rows also gives the body limits (IMPS-428) and the touch rule (FR-159) one home.
- `control-api.js`: resolves `<id>`, adds `board`, `sendCount`, `movedFrom` to each reply in one wrapper (IMPS-340), and serves `POST /v1/debug`, so the log has one writer (IMPS-350).
- `board-api.js`: order in `route`: Origin, Token (IMPS-334), body, then the session and its state, where an unknown ID compares with a random text, so the reply and the status are the same; no `await` lies between the session lookup and its use. Page streams live in the session, not in the API object, so an unload can end them.
- A wrapper in `control-api.js` replies 503 `ServerStopping` while `host.isStopping` is true (FR-298).

| Public face | Meaning |
|:---|:---|
| `createBoardApi({host, config, clock, tls, caDer, pageDir, redact, debugLog})` returns `{listen, close}` | The Board API. `server.js` calls it. |
| `createControlApi({host, config, clock, redact, debugLog, onStop})` returns `{listen, close, endStreams}` | The Control API. `onStop` runs after the 202 of `POST /v1/stop`. `endStreams` runs before `close` (FR-298). |
| `matchControl`, `matchBoard` | `route-table.js`, pure. |
| `session.addPage(pageId, send, visible, close)` | The API hands the stream to the session; the session owns it. The API calls `remove` of the result when the request closes. |
| `boardUrls({lan, port, token, addresses, boardId})`, `joinTargets({interfaces, port, caPort, token, routeAddress, boardId})` | `lan.js`, pure. The Host calls both. `setup.js` and `board.js` take the `lan/` paths from `layout.lan`, never by a join of their own. |

- `board.js`: `--board`, `--no-board`, `--show-link`, masks each link (FR-242, FR-266, FR-267).

#### 4.2.5 McpTools (MCP)

Files in `skills/talk-on-board/scripts/`: `mcp.js` (wiring, target under 200 lines), `tools/board-tools.js`, `tools/read-tools.js`, `tools/talk-tools.js`, `tools/draw-tools.js`, `tools/file-tools.js` (all new), `lib/session-state.js` (new), `lib/file-rule.js` (new), `lib/svg-swap.js` (new), `lib/table.js`, `lib/brief.js`, `lib/control-client.js`, `lib/mcp-stdio.js`, `lib/json-schema.js`, `lib/mermaid-pick.js`, `client.js`; `hooks/hooks.json`, `hooks/arm-watch.js` at the plugin root.

- Each `tools/*.js` exports a list of `{name, description, inputSchema, run}`; `mcp.js` concatenates them. A tool's `run(args, context)` gets `context = {control, session, config}`, with no module-level state.
- `session-state.js`: `sessionKey`, `watcherName`, `currentBoard`, `seenSendCounts`, `knownTokens`. `resolveBoard(args)`, `bind(id)`, `noteReply(id, sendCount, movedFrom)` (FR-221), `unreadCount(id, sendCount)`, `markRead(id, sendCount, answeredId)`, `answeredIdOf(id)` (the newest Message that `read_messages` showed, for FR-254).
- `lib/ensure-server.js` (new): `ensureServer(lan)` runs in one place for every tool: start, version check (IMPS-342), wait for an exit (FR-298), mode rule (FR-213).
- The wrapper in `callTool` appends `unread=N` (FR-221). No tool does that by itself (DRY).
- `file-rule.js`: `readUserFile(file, {types, maxBytes, encoding})`, `resolveUserFolder(folder)`, `writeNewFile(folder, name, data)` with `flag: "wx"`. FR-137 and FR-272 are one rule in one file.
- `svg-swap.js`: `checkExportSvg(svg)` (FR-297) and `swapSvgImages(svg, replacements)`, pure. `checkExportSvg` is a small tag and attribute scanner; no new dependency.
- `table-grid.js`, `board-id.js`, and `board-folder.js` (`dataLayout`) are imported from the server `lib` folder, as `cert.js` already is (mcp.js:24).

#### 4.2.6 PageUi (PAGE)

Files: `page/app.js`, `page/index.html`, and new pure modules `page/lib/status-mark.mjs`, `page/lib/view-guard.mjs`, `page/lib/board-path.mjs`, `page/lib/region-render.mjs`, `page/lib/connection-state.mjs`, `page/lib/scene-import.mjs` (R-240), `page/lib/svg-size.mjs`, `page/lib/export-source.mjs`.

| Module | Public face |
|:---|:---|
| `status-mark.mjs` | `statusMarkOf({isConnected, watcherCount, signal})` returns `stopped`, `unwatched`, `reading`, `working`, or `waiting`. `statusTipOf(mark, names)`. |
| `view-guard.mjs` | `isScrollHeld({isEditing, nowMs, lastInputMs})`: FR-250. |
| `board-path.mjs` | `boardBaseOf(pathname)`, `movedUrlOf(location, id)`. |
| `region-render.mjs` | `exportOptionsOf(job, appState)`: the frame object for one Region; `exportPadding` only without a Region, because `exportingFrame` ignores it. |
| `connection-state.mjs` | The table of 4.4.8 and `nextConnectionState(current, event)`. |
| `scene-import.mjs` | (R-240) `sceneOfFile(file)` with the limits of FR-295, `withoutBoardMarks(elements)`. `pastedSceneOf(text)` for the paste receiver of the GRSMD link (FR-303, R-248). |
| `svg-size.mjs` | `svgSizeOf(text, windowWidth)`: FR-278, R-257. Pure, so SC-212 needs no browser. |
| `export-source.mjs` | Sets `EXCALIDRAW_EXPORT_SOURCE` before Excalidraw loads (IMPS-356). |

`app.js` keeps React, Excalidraw, and streams. New Job runners: `export`, `import`. `takeShot` and `export` share one renderer (IMPS-356). The Page holds no table logic (ADR-015). The `import` runner never uses `loadFromBlob`; it draws an `Image` on a canvas (FR-278). `collectChanges` keeps the last copy of each known Element for IMPS-363.

#### 4.2.7 SkillsDocs (SKILL)

All `SKILL.md` files, `references/context-saving.md`, `consult-on-board/scripts/frame.js` (FR-282 only), `README.md`, `docs/spec-*.md`, plugin manifests, version numbers.

#### 4.2.8 The Page

- Plain browser module. No build. `index.html` has an import map: `react`, `react-dom`, and `@excalidraw/excalidraw` from esm.sh, fixed versions (R-005, NFR-009).
- Excalidraw options: the image tool is on (FR-080); in the top right, the Signal (IMPS-59: "Claude: reading your text" yellow, "Claude: working on it" blue, "Claude: waiting for you" green; every label is "Claude: verb + object", so it is clear who does what) and a status label ("connected", "this page writes Claude's answers", or "not connected, trying again").
- Answer Job: see IMPS-34. Screenshot Job: see IMPS-38, IMPS-43.
- Draw Job: see IMPS-92. Edit Job: see IMPS-127. Mermaid Job: see IMPS-106, FR-095. The Page imports `@excalidraw/mermaid-to-excalidraw` with a dynamic `import()` at the first Mermaid Job, so Pages without Mermaid load no more code. The import map has the entry `"@excalidraw/mermaid-to-excalidraw": "https://esm.sh/@excalidraw/mermaid-to-excalidraw@2.2.2?deps=mermaid@11.13.0"` (`mermaid` 11.13.0, ruling R-022, NFR-009); the Server lets only the sources of FR-093a reach the Page; the Server puts the new hash of the import map into the Content Security Policy as before (FR-048).
- When a `draw`, `edit`, or `mermaid` result gets 409 from the Server (Job gone, or `SnapshotFailed`), the Page takes its own result off its Board again (as IMPS-54), so that only the Server's Board counts.

### 4.3 File Structure

The files of each component are in 4.2.

### 4.4 Domain Model

| Name | Responsibility | traces |
|:---|:---|:---|
| Board | One whiteboard with an ID, a title, a Token, and Elements. | UC-1, UC-2, UC-4 |
| Element | One Excalidraw element as the Page sends the element. | UC-11, UC-13, UC-20 |
| Item | The read-only view of a not-deleted Element for the Agent. | UC-12, UC-14 |
| TrackerState | The record of which text the Server reported. | UC-11 |
| Job | One piece of work for the Leader. | UC-11, UC-12, UC-13, UC-14, UC-23, UC-24 |
| Operation | One change by Claude which `undo_operation` can take back. | UC-13, UC-14, UC-15, UC-17 |
| ServerStateMachine | The life of the Server process. | UC-1, UC-8, FR-008, FR-298 |
| JobStateMachine | The life of one Job. | UC-11, UC-12, UC-13, FR-033, FR-415 |
| TrackedTextStateMachine | The report state of one Text Item. | UC-11 |
| OperationLogStateMachine | The Operations left for an undo. | UC-17, UC-18 |
| BoardLifecycleStateMachine | The loaded, unloaded, or archived state of one Board. | UC-1, UC-2, UC-4, UC-5, UC-6, UC-7, UC-8 |
| WatcherPresenceStateMachine | The presence of Watchers on one Loaded Board. | UC-19, FR-230 |
| IdleTimerStateMachine | The time without a touch of one Loaded Board. | FR-159, FR-160, FR-569 |
| PageConnectionStateMachine | The connection of one Page. | UC-10, UC-19, FR-232, FR-748 |
| WatchClientStateMachine | The connection of one `client.js watch`. | UC-11, FR-219, FR-723 |

Element: an Excalidraw element as the Page sends it. The Server reads only `id`, `type`, `version`, `versionNonce`, `isDeleted`, `x`, `y`, `width`, `height`, `text`, `containerId`, `updated`, `points`, `startBinding`, `endBinding`, the style fields of 5.9, and `customData.grwbKind`, `customData.grwbFigure`, and `customData.grwbMermaid`. It stores the rest as it is.

Item (made from a not-deleted Element):

| Field | Type | Meaning |
| ----- | ---- | ------- |
| `id` | string | Element ID. |
| `type` | string | `text`, `rectangle`, `freedraw`, ... |
| `x`, `y`, `width`, `height` | number | Board coordinates. |
| `text` | string or null | Text of a Text Item; null for other types. |
| `containerId` | string or null | The shape that holds this text; null if none. |
| `updatedMs` | number | Last change time (the Page's clock). |
| `isAnswer` | boolean | True for Answers. |
| `byClaude` | boolean | True for Answers and Claude Items (0.5.0, IMPS-101). |
| `angle` | number | Rotation in radians (0.5.0, FR-108). |
| `strokeColor`, `backgroundColor` | string | Colors (0.5.0, FR-108). |
| `startId`, `endId` | string or null | Arrows and lines only: the bound shapes (0.5.0, FR-108). |
| `points` | list of [x, y] | Arrows and lines only: the points, relative to `x` and `y`; `width` and `height` are the size of the points (0.5.2, FR-119). |
| `figure` | string or null | The figure id (FR-624); null if none. |
| `verticalAlign` | string | A text with a container only: `top`, `middle`, or `bottom`. The placement tells a frame title from a box label by it (5.5). |

TrackerState: for each Text Item ID, `reportedText` (null if never reported), `pendingText` (null if the text equals `reportedText`), `pendingSinceMs`; plus `drawingCount` and `notBeforeMs`.

Job: `id` (integer, from 1), `kind` (`answer`, `shot`, from 0.5.0 `draw`, `edit`, `mermaid`, and from 0.8.0 `import`, `export`), `text`, `at`, `answeredId`, and `lineHeight` (answer), `region` and `scale` (shot, export), `elements`, `origin`, and `lineHeight` (draw), `changes` (edit), `source` and `origin` (mermaid), `opId` (draw, edit, mermaid, import), `figure` (draw, mermaid, import), `pageId` (while running), `point` (answer, while running).

Operation (0.5.0): `opId` (integer, from 1, kept across restarts), `kind` (`draw`, `mermaid`, `edit`, `delete`, and from 0.8.0 `import`, `load`), `atMs`, `changed` (list of `{id, version}`: each Element that the Operation added, changed, or deleted, with its `version` after the Operation), and the Snapshot file. OperationLog keeps a list of at most `undoDepth` Operations; `undo` takes the last one.

The source of the state transition tables is `docs/data/state-machines.json`. The tables of 4.4.1 to 4.4.9 are generated from the JSON. A cell holds the next state, the guard in `[ ]`, and the effect after `/`. Legend: `-` keeps the state, `ignore` drops the event, `error` marks an event which the state never expects, and `final` marks a final state, which takes no event.

#### 4.4.1 ServerStateMachine (`currentServerState`)

```mermaid
stateDiagram-v2
    [*] --> Starting : process starts
    Starting --> Waiting : ListenCompleted
    Starting --> Failed : StartFailed
    Waiting --> Serving : BoardLoaded
    Serving --> Stopping : LastBoardUnloaded
    Waiting --> Stopping : EmptyTimerExpired
    Waiting --> Stopping : StopRequested
    Serving --> Stopping : StopRequested
    Starting --> Stopping : StopRequested
    Stopping --> Stopped : Saved
    Stopped --> [*] : exit 0
    Failed --> [*] : exit 2, 3, 4, 6, or 7
```

<!-- generated:ServerStateMachine:begin -->
| Event \ State | Starting | Waiting | Serving | Stopping | Stopped | Failed |
| --- | --- | --- | --- | --- | --- | --- |
| StartFailed | Failed / send ServerFailed, exit by reason | error | error | error | final | final |
| ListenCompleted | Waiting / start EmptyServerTimer, send ServerReady | error | error | ignore | final | final |
| BoardLoaded | error | Serving / stop EmptyServerTimer | ignore | error | final | final |
| LastBoardUnloaded | error | error | Stopping / reason lastBoard | ignore | final | final |
| EmptyTimerExpired | ignore | Stopping / reason noBoard | ignore | ignore | final | final |
| StopRequested | Stopping / reason request | Stopping / reason request | Stopping / reason request | ignore | final | final |
| Saved | error | error | error | Stopped / send ServerStopped, exit 0 | final | final |
| LifecycleRequested | error | - / run the request | - / run the request | - / reply 503 ServerStopping | final | final |
<!-- generated:ServerStateMachine:end -->

Fault: migration runs before the ports bind (ADR-023), so `MigrationFailed` is a `StartFailed` in `Starting`. 32 cells. `LifecycleRequested` is any request under `/v1/boards`. In `Stopping`, the order is: reject Jobs, `bye`, save, `ServerStopped`, end watch streams, close the ports (FR-006, FR-298).

Secondary damage: `LastBoardUnloaded` stops the Server while a Page of an Unloaded Board may retry. That is by ruling (R-216, R-237); the Page shows `stopped`, and nothing is lost, since the Board was saved first.

#### 4.4.2 JobStateMachine (one for each Job)

```mermaid
stateDiagram-v2
    [*] --> Queued : a Job of a Loaded Board
    Queued --> Running : LeaderFreed
    Running --> Done : JobSucceeded
    Running --> Ended : JobFailed
    Running --> Ended : JobTimedOut
    Running --> Queued : LeaderLeft
    Queued --> Ended : BoardUnloadStarted
    Running --> Ended : BoardUnloadStarted
    Done --> [*] : resolved
    Ended --> [*] : rejected
```

<!-- generated:JobStateMachine:begin -->
| Event \ State | Queued | Running | Done | Ended |
| --- | --- | --- | --- | --- |
| LeaderFreed (a Leader exists and no Job runs) | Running [first in queue] / answer: choose Board Point; draw, mermaid: choose the Origin (5.10.4); send `job` to the Leader; start timer (mermaid, import, export: 2 x `jobTimeoutMs`) | ignore | final | final |
| JobSucceeded | error | Done / answer: merge the Answer, send the Answer to the other Pages, send AnswerPosted; draw, edit, mermaid: filter the result (FR-099, 5.10), write the Snapshot (FR-102), merge, put into the Baseline, send to the other Pages, send OperationApplied; start the next Job | final | final |
| JobFailed | error | Ended / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid); start the next Job | final | final |
| JobTimedOut | error | Ended / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid); start the next Job | final | final |
| LeaderLeft | ignore | Queued / front of queue; stop timer; the next Page becomes Leader | final | final |
| BoardUnloadStarted | Ended / reject `Stopping` on a Server stop, `BoardStopped` on an unload | Ended / reject `Stopping` on a Server stop, `BoardStopped` on an unload | final | final |
<!-- generated:JobStateMachine:end -->

#### 4.4.3 TrackedTextStateMachine (one for each Text Item that is not an Answer)

```mermaid
stateDiagram-v2
    [*] --> New : first seen after start
    [*] --> Reported : on the Board at start
    New --> New : TextChanged / restart timer
    New --> Reported : TextSettled [not blank, not typing] / send MessageReceived
    Reported --> Changed : TextChanged
    Changed --> Changed : TextChanged / restart timer
    Changed --> Reported : TextSettled [not blank, not typing] / send MessageEdited
    Changed --> Reported : TextRestored
    New --> [*] : ItemDeleted
    Reported --> [*] : ItemDeleted
    Changed --> [*] : ItemDeleted
```

<!-- generated:TrackedTextStateMachine:begin -->
| Event \ State | New | Reported | Changed | Removed |
| --- | --- | --- | --- | --- |
| TextChanged | - / pendingText = text, pendingSinceMs = now | Changed / pendingText = text, pendingSinceMs = now | - / pendingText = text, pendingSinceMs = now | final |
| TextRestored | ignore | ignore | Reported / pendingText = null | final |
| TextSettled | Reported [not blank and not typing] / reportedText = text, send MessageReceived; - [blank or typing] | ignore | Reported [not blank and not typing] / reportedText = text, send MessageEdited; - [blank or typing] | final |
| ItemDeleted | Removed | Removed | Removed | final |
<!-- generated:TrackedTextStateMachine:end -->

A Snapshot write that fails (FR-106) turns `JobSucceeded` into Ended with `SnapshotFailed`.

#### 4.4.4 OperationLogStateMachine (0.5.0)

```mermaid
stateDiagram-v2
    [*] --> Empty : no Snapshot files at start
    [*] --> Holding : Snapshot files at start
    Empty --> Holding : OperationApplied
    Holding --> Holding : OperationApplied / remove the oldest above undoDepth
    Holding --> Holding : UndoRequested [no conflict or force, more than one left]
    Holding --> Empty : UndoRequested [no conflict or force, one left]
    Holding --> Holding : UndoRequested [conflict, no force] / change nothing
```

<!-- generated:OperationLogStateMachine:begin -->
| Event \ State | Empty | Holding |
| --- | --- | --- |
| OperationApplied | Holding / write Snapshot, add the Operation | - / write Snapshot, add the Operation; remove the oldest Operation and the file of the oldest Operation above `undoDepth` |
| UndoRequested | - / reply 409 `NothingToUndo` | - [no conflict or force, and more than one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; Empty [no conflict or force, and one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; - [conflict and no force] / reply 409 `UndoConflict` with the IDs |
<!-- generated:OperationLogStateMachine:end -->

`TextSettled` happens when `nowMs - pendingSinceMs >= settleMs`. `TextRestored` happens when the text becomes the same as `reportedText` again. "Typing" means the ID is in `editingIds`: some Page has it open in the text editor (FR-013). A Text Item that first appears with `updatedMs < notBeforeMs` starts in Reported (IMPS-16).

#### 4.4.5 BoardLifecycleStateMachine (`currentBoardLifecycleState`), one per stored Board

```mermaid
stateDiagram-v2
    [*] --> Unloaded : CreateRequested
    Unloaded --> Loaded : LoadRequested
    Loaded --> Unloaded : UnloadRequested
    Unloaded --> Archived : ArchiveRequested
    Loaded --> Archived : ArchiveRequested
    Archived --> Unloaded : RestoreRequested
    Unloaded --> [*] : DeleteRequested
    Loaded --> [*] : DeleteRequested
    Archived --> [*] : DeleteRequested
```

<!-- generated:BoardLifecycleStateMachine:begin -->
| Event \ State | Unloaded | Loaded | Archived | Removed |
| --- | --- | --- | --- | --- |
| LoadRequested | Loaded [data readable] / read files, evict by FR-211, start IdleTimer, send BoardLoaded; - [`v` unknown] / reply UnsupportedDataVersion | - / touch, reply `wasLoaded: true` | - / reply BoardArchived | final |
| UnloadRequested (with a reason) | ignore / reply `wasLoaded: false` | Unloaded [saved] / steps of the order of an unload (4.5); - [save failed] / send SaveFailed, restart IdleTimer | error / reply NoSuchBoard | final |
| ArchiveRequested | Archived [moved] / move folder; - [move failed] / reply FolderMoveFailed | Archived [saved, moved] / steps of the order of an unload (4.5), move folder; Unloaded [saved, move failed] / steps of the order of an unload (4.5), reply FolderMoveFailed; - [save failed] / reply SaveFailed | error / reply NoSuchBoard | final |
| RestoreRequested | error / reply BoardExists | error / reply BoardExists | Unloaded [`stored < 50`, moved] / move folder; - [`stored < 50`, move failed] / reply FolderMoveFailed; - [else] / reply TooManyBoards | final |
| DeleteRequested | Removed [confirm, moved] / move to `.trash/`, rmSync, drop forwards; - [confirm, move failed] / reply FolderMoveFailed; - [no confirm] / reply ConfirmNeeded | Removed [confirm, moved] / reject Jobs, `bye deleted`, end streams, move to `.trash/`, rmSync, drop forwards; Unloaded [confirm, move failed] / steps of the order of an unload (4.5), reply FolderMoveFailed; - [no confirm] / reply ConfirmNeeded | Removed [confirm, moved] / move to `.trash/`, rmSync; - [confirm, move failed] / reply FolderMoveFailed; - [no confirm] / reply ConfirmNeeded | final |
| RenameRequested | - [free ID] / forward, move folder, update meta; - [clash] / reply BoardExists; - [rename failed] / reply RenameFailed | - [free ID] / save, forward, move folder, `session.relocate`, `moved`, `BoardRenamed`; - [clash] / reply BoardExists; - [rename failed] / reply RenameFailed | error / reply NoSuchBoard | final |
<!-- generated:BoardLifecycleStateMachine:end -->

35 cells with guards. Every action is synchronous (ADR-013). Delete moves the folder to `<Data Root>/.trash/<id>-<ms>/` first (5.4), so a lock of another program leaves a whole Board, not a half-deleted one. A `.trash` folder that `rmSync` could not finish goes at the next start. `CreateRequested` is outside the table: it is the initial transition, with the guards `isBoardId`, ID free, and `stored < 50`. It makes the folder with `mkdirSync` without `recursive`, so a clash fails at once.

Fault: a save that fails at unload keeps the Board Loaded, so data stays in memory. During a Server stop, the Board has no such choice: `SaveFailed` is sent, and the Server exits (as today).

#### 4.4.6 WatcherPresenceStateMachine (`currentWatcherPresenceState`), one per Loaded Board

```mermaid
stateDiagram-v2
    [*] --> Unwatched : Board loads
    Unwatched --> Watched : WatcherJoined
    Watched --> Watched : WatcherJoined
    Watched --> Watched : WatcherLeft [others remain]
    Watched --> GraceWaiting : WatcherLeft [last one]
    GraceWaiting --> Watched : WatcherJoined
    GraceWaiting --> Unwatched : WatcherGraceTimerExpired
```

<!-- generated:WatcherPresenceStateMachine:begin -->
| Event \ State | Unwatched | Watched | GraceWaiting |
| --- | --- | --- | --- |
| WatcherJoined | Watched / send `watchers` | - / send `watchers` | Watched / stop timer, send `watchers` |
| WatcherLeft | error | - [others remain] / send `watchers`; GraceWaiting [last one] / start WatcherGraceTimer | error |
| WatcherGraceTimerExpired | ignore | ignore | Unwatched / send `watchers {count: 0}`, set Signal `none` |
<!-- generated:WatcherPresenceStateMachine:end -->

12 cells. A stream replaced by its own session (a re-armed Monitor) raises no `WatcherLeft`. An unload ends the machine from any state: the session goes away, with its timer.

#### 4.4.7 IdleTimerStateMachine (`currentIdleTimerState`), one per Loaded Board

<!-- generated:IdleTimerStateMachine:begin -->
| Event \ State | Counting | Warned | Stopped |
| --- | --- | --- | --- |
| Touched | - / restart | Counting / clear warning, restart | final |
| WarnTimerExpired | Warned / send IdleWarning, `idle` | ignore | final |
| IdleTimerExpired | error | - / raise UnloadRequested(idle) | final |
| BoardUnloadStarted | Stopped | Stopped | final |
<!-- generated:IdleTimerStateMachine:end -->

The states are the existing behavior of `idle-timer.js`, and it starts in Counting. `Stopped` is its final state at unload.

#### 4.4.8 PageConnectionStateMachine (`currentPageConnectionState`), in `app.js`

<!-- generated:PageConnectionStateMachine:begin -->
| Event \ State | Connecting | Connected | Retrying | Closed |
| --- | --- | --- | --- | --- |
| HelloReceived | Connected / flush, show state | - / flush | Connected / flush | error |
| StreamFailed | Retrying / start RetryTimer | Retrying / start RetryTimer | ignore | ignore |
| StreamStalled (50 s) | Retrying / start RetryTimer | Retrying / start RetryTimer | ignore | ignore |
| ByeReceived | Closed [reason archived or deleted] / notice; Retrying [other reason] / start RetryTimer | Closed [reason archived or deleted] / notice; Retrying [other reason] / start RetryTimer | Closed [reason archived or deleted] / notice; ignore [other reason] | ignore |
| RetryTimerExpired (5 s) | ignore | ignore | Connecting / open stream | ignore |
<!-- generated:PageConnectionStateMachine:end -->

`Connected` is what `isConnected` of `statusMarkOf` reads. Send is pressable only in `Connected` (FR-232). 24 cells with guards; `connection-state.mjs` in `page/lib` holds the table, so unit tests walk it.

#### 4.4.9 WatchClientStateMachine (`currentWatchClientState`), in `client.js`

<!-- generated:WatchClientStateMachine:begin -->
| Event \ State | Connecting | Streaming | Retrying | Ended |
| --- | --- | --- | --- | --- |
| StreamOpened | Streaming / print WatchStarted | error | Streaming | final |
| LastLineReceived | error | Ended / print the last line, exit 0 | error | final |
| StreamBroken | Retrying / start 10 s timer | Retrying / start 10 s timer | - / try again after 1 s | final |
| ConnectRefused (any 4xx) | Ended / print the error line, exit 1 | error | Ended / print WatchLost, exit 1 | final |
| RetryTimerExpired | ignore | ignore | Ended / print WatchLost, exit 1 | final |
<!-- generated:WatchClientStateMachine:end -->

15 cells. `ConnectRefused` is any 4xx; a 5xx, also 503 `ServerStopping`, is a `StreamBroken`.

### 4.5 Behavior

#### Message and Answer flow

traces: UC-11

```mermaid
sequenceDiagram
    participant Person
    participant Page as Page (Leader)
    participant Server
    participant Agent as Agent (Monitor + client.js)
    Person->>Page: types "What is 2+3?"
    Page->>Server: POST /b/<id>/api/elements (changed text, editingId)
    Person->>Page: leaves the text editor
    Page->>Server: POST /b/<id>/api/elements (editingId null)
    Server->>Server: tracker: TextSettled after settleMs
    Server->>Agent: Event MessageReceived (line on the watch stream)
    Agent->>Server: POST /v1/boards/<id>/say {"text": "5"}
    Server->>Page: SSE job {jobId, text, x, y}
    Page->>Page: convertToExcalidrawElements, updateScene
    Page->>Server: POST /b/<id>/api/job {ok, elements}
    Server->>Agent: 200 {ids, x, y}
```

#### Drawing flow (0.5.0)

traces: UC-13, UC-17

```mermaid
sequenceDiagram
    participant Agent as Agent (client.js)
    participant Server
    participant Page as Page (Leader)
    participant Other as Other Page
    Agent->>Server: POST /v1/boards/<id>/draw {elements, at?}
    Server->>Server: check Skeletons (5.10.1), choose the Origin (5.10.4)
    Server->>Page: SSE job {jobId, kind: "draw", opId, elements, x, y}
    Page->>Page: load fonts, convertToExcalidrawElements, bind arrows, mark "claudeItem"
    Page->>Server: POST /b/<id>/api/job {ok, elements}
    Server->>Server: filter the result, write snapshots/<opId>.json, merge, Baseline
    Server->>Other: SSE elements
    Server->>Agent: 200 {opId, ids, x, y, width, height}
    Agent->>Server: POST /v1/boards/<id>/undo
    Server->>Server: restore from the Snapshot, Baseline
    Server->>Page: SSE elements
    Server->>Other: SSE elements
    Server->>Agent: 200 {opId, kind, restored}
```

`delete` and `undo` run on the Server only (no Job): they change `isDeleted` and copy saved states, and they need no text measure (ADR-009).

#### Page start

traces: UC-10, FR-022

1. The Page reads the Token from `#t=`. Without it, the Page shows "This page needs the full link ...".
2. When the Excalidraw API is ready, the Page opens `GET /b/<id>/api/stream?t=<Token>&page=<random id>`.
3. On `hello`, the Page merges the Board with `reconcileElements` (Excalidraw's rule; it keeps the text that is being typed here), marks the Server versions as known, and sends Elements that the Server does not have yet.
4. After that, on every change, it sends the Elements whose `version` is not the known one.
5. When the stream breaks, the browser opens it again after 2 s. The next `hello` brings the Board again.

#### Order of an unload (0.8.0)

traces: UC-5, UC-7, UC-8, FR-570

In one synchronous step, in this order:

1. Stop the IdleTimer, the WatcherGraceTimer, and the save and tick intervals of the session.
2. Reject queued and running Jobs with `BoardStopped`.
3. For `idle`: write the export file.
4. Save `board.json`, `baseline.json`, `sends.json`, `meta.json`. On failure, go back to step 1's timers and stop here (4.4.5).
5. Send `bye {reason}` to each Page, and end its stream.
6. Write the last line to each Watcher, and end its stream.
7. Send the Event `BoardUnloaded`.
8. Remove the session from the host. If none is left, raise `LastBoardUnloaded`.

Saving comes before any notice, so a Watcher that reacts at once finds a whole Board. The steps run in one callback, so nobody sees a half-unloaded session. Notices go out when the data is safe (the "after" of the standard's Glitch rule).

#### Shared state (0.8.0)

| State | Writers | Rule |
|:---|:---|:---|
| Host map, catalog | Control API routes | Sync steps, no `await` inside (ADR-013). |
| `elements` of a session | Board API, Jobs, Server plans | No `await` between reading and changing, as today (Chapter 7). |
| Rename and a running Job | Rename changes the one `paths` value | Every store reads it through `pathsOf`, so no store keeps the old folder, and `mkdirSync` cannot make it again. The Job result writes with the new paths. |
| A session across an `await` | Board API routes | The route reads the body first, then resolves the session, so no `await` lies between. A Job that resumes checks `session.isClosed`. A closed session refuses with `BoardStopped`. |
| Server stop | `host.stopAll` | `Stopping` is set before the first `await`, and the guard of 4.4.1 refuses lifecycle requests. |
| Read-Modify-Write on a file | One writer per file; `writeFileAtomic` | `sends.json` writes the whole file. |
| Two Servers | The port bind fails for the second | `board.js start` reports `PortInUse`. `ensureServer` waits for an exit first. |
| Two first starts | `migration.lock` | IMPS-256, ADR-023. |

The one lock is `migration.lock`, taken alone, so no lock order. No file transaction holds an external call. A stream write never blocks a step.

### 4.6 Decisions

The technology choices which affect the whole project are in 1.7: the component and the sync of the Pages (APR-1, earlier APR-1 and APR-1), the delivery of the component (APR-8, earlier APR-8), and Mermaid (APR-9, earlier APR-9).

#### ADR-000: Compare with the smallest design

The smallest design that meets the 0.8.0 requirements: one Server process per Board on its own ports, with one folder each, and the Agent keeps a list of ports. It meets "many Boards" on paper. It fails R-210 (3 fixed ports, one LAN trust), because each process needs its own port and CA trust, and each Page needs its own origin.

The adopted design adds to the 0.7.15 design:

| Added | Rule it serves | Requirement it serves |
|:---|:---|:---|
| `BoardHost` and `BoardSession` | SRP: lifetime of many, behavior of one | R-210, R-216 |
| `BoardCatalog` in memory | R5, no disk read per retry of a Page | IMPS-325, IMPS-332 |
| `WatcherRegistry`, watch stream | State belongs to the Server that can report it | R-218, R-220 |
| `sends.json` | SoC: a log is not a data store | R-217, R-237 |
| `route-table.js` | DRY: paths, limits, and touches in one table | FR-200, FR-159, IMPS-428 |
| Split of `mcp.js` into `tools/*.js` | SRP, file ownership per SUB | R-221, R-223 |
| `page/lib/*.mjs` | R7, unit tests for Page decisions | R-220, R-225 |
| `file-rule.js` | DRY of the file rule | R-235 |
| `svg-links.json`, `svg-swap.js` | No path in an Element (NFR-014) | R-238 |
| `debug-log.js` | SoC: no token use, separate from Events | R-239 |

Not added: a database, a bundler, a WebSocket library, a Page router, an inline SVG cleaner, an event bus, an async lifecycle queue.

#### ADR-003: The Leader Page writes Answers

- Context: the width and height of text depend on fonts. Only a browser measures them right.
- Decision: the first Page writes each Answer with `convertToExcalidrawElements`. When it leaves, the next Page takes over. With no Page, Answers wait (R-007).
- Result: `say` can reply 202 (L-5). A Page that runs a Job must stay open until it ends; otherwise the Job moves to the next Leader.

#### ADR-005: A Token for every Page, also on this computer

- Context: R-004 asks for a Token for the LAN. On 127.0.0.1, any web site in the user's browser could still send requests to the Server, and other programs on the computer could too.
- Decision: every Page needs the Token. It is in the URL after `#`, so the browser does not send it in requests or in the Referer header. The Board API also checks `Origin` (FR-045, FR-048).
- Result: the user must open the full link once. The Token stays the same across restarts.

#### ADR-006: https only in LAN mode, self-signed, node-forge

- Context: browsers treat http on other computers as not safe, and some functions do not work (R-013). Browsers treat `127.0.0.1` as safe.
- Decision: http on 127.0.0.1 (default); https on all addresses in LAN mode (R-014). `setup.js --lan` installs node-forge (BSD-3-Clause; chosen from its dual license) and makes the certificate (R-015). Node itself makes the key.
- Result: L-2. The default mode needs no npm install.

#### ADR-007: Two Skills in one repository

- Decision: `debug-board-server` runs the Board. `talk-on-board` talks on it and starts the Server when it is not running (R-016; names from 0.7.0, R-047). One name, one kind of work. From 0.7.13 to 0.7.16, four more Skills lead a person through a thinking method: `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`.
- Result: both folders must be installed side by side.

#### ADR-008: Apache-2.0 license

- Decision: Apache-2.0, for its patent grant.

#### ADR-009: The Leader lays out new and changed drawings; the Server deletes and undoes (0.5.0)

- Context: text size, text in shapes, arrow bindings, and Mermaid layout need the browser and Excalidraw code (ADR-003). Deletion and undo only change `isDeleted` or copy saved states.
- Decision: `draw`, `edit`, and `mermaid` are Jobs for the Leader, in the same queue as Answers (FR-027). `delete` and `undo` run on the Server, at once, also with no Page.
- Reason: Claude Code draws, changes, and deletes Items, like a Person. Only a browser can measure text.
- Alternatives: the Server makes Elements itself (it cannot measure text, and Excalidraw's binding code would need a copy in Node); all five as Jobs (`undo` would need a Page, and a large deletion would wait behind Answers).
- Result: draw, edit, and Mermaid need an open Page (L-9). They do not wait in the queue with no Page (503 `NoPage`), because the Agent needs the IDs at once and a late drawing confuses people.

#### ADR-011: A Snapshot of the whole Board, undo per Operation (0.5.0)

- Context: ruling R-016 of 2026-10-31 (option a): before each edit or delete by Claude, the Server saves the whole Board; `undo` restores the Board as it was before Claude's last Operation.
- Decision: the Snapshot file has the whole Board (as the owner asked, and as a copy for a person in an emergency). `undo` copies back only the Elements that the Operation changed, with new versions, so that Pages take them by IMPS-20. It covers `draw` and `mermaid` too, and keeps the last 20 Operations. An Element that a Person changed after the Operation stops `undo` (FR-104) until the user agrees (`--force`).
- Alternatives: put back the whole Board (it would also throw away a Person's work done after the Operation); undo only one step (a drawing in three steps could not be taken back).
- Result: Answers (`say`) have no undo; the Agent deletes a wrong Answer with `delete`, and that `delete` has its own undo.

#### ADR-012: One process, `BoardHost` and `BoardSession`

Decision: as section 4.3. `BoardSession` owns the store, the tracker, the hub, the Jobs, and the idle timer; `BoardHost` owns the set and the limits. Rejected: a child process per Board (ports, memory, LAN trust). Rejected: Board ID as a parameter on every hub call (every function learns about Boards).

#### ADR-013: Lifecycle steps are synchronous

Decision: load, unload, create, rename, archive, restore, and delete use sync file calls and never `await`. The Server already uses sync file calls (`data-files.js`). The stop of the Server is the exception: it awaits `close` of the ports, so it has the state `Stopping` and a guard on every lifecycle request (7.1, FR-298). Consequence: two requests can never interleave inside a lifecycle step, no `loading` or `unloading` state exists, and the state table has 3 states. Cost: a load of a large Board blocks other Boards for its time (NFR-020 bounds it at 2 s for 5000 Elements), and a failing rename blocks for up to 400 ms between tries (with `Atomics.wait`). Accepted: rename is rare, and the Page retries.

The Board Folder holds no open handle (every write closes its file), so the rename can fail only through another program. `CLAUDE_PLUGIN_DATA` is under the user's `.claude` folder, not in a synced folder, by default. The Server tries 5 times, 100 ms apart, because spike S7 measured a lock of a virus scanner of up to 176 ms (12-20; 3 tries before).

#### ADR-014: Watch stream, and sends in a file of their own

`watch` holds one stream to the Control API. The Server knows who watches, because the stream is open. `read_messages` reads `GET .../sends`, because `server.log` holds all Boards, is emptied at each start, and a read must work after a restart (SC-183). 20 Sends per Board cover the gap of a re-armed Monitor, and `read_messages` shows all of them (R-242). `unread` is a difference of two counts, so the Server keeps no per-reader state. An auto-sent Message counts as a Send (FR-299), so the two sending modes meet R-217 and R-236 alike. The Server reads the Board, so the Server can tell Claude Code about new text with Events, one JSON line each, in a log file and in the watch stream.

#### ADR-015: The Server plans table growth (R-208)

Options: (a) the Leader moves lines (the draft), (b) the Leader measures, the Server moves. With (a), the planner would run in the browser, and the Server must trust a Page for Elements outside the Job. FR-099 refuses that on purpose, so it would need a hole. A Person's edit on a Page that is not the Leader would need a second path. The planner would also be untestable in `node --test` or need a copy in two module systems. With (b), the Leader still measures (only it can, ADR-003), one pure function serves both paths, and each Page shows the same result. The ruling's words are "the page moves the lines": the person sees exactly that. This changes the ruled mechanism, not the behavior, and the owner accepted it (R-243).

#### ADR-016: User paths stay in the MCP Server

The MCP Server reads and writes every path that the Agent names. The Board Server stores links as data and hands them only to the Control API. So no request from the LAN can reach a code path that opens a local file. The cost is that an export travels as JSON over 127.0.0.1, up to 32 MB (the Job limit), which is fine for a file written once.

#### ADR-017: Figure id is `fig-<opId>`

`opId` is unique per Board, comes from `reserveOpId` before the Job starts, and never repeats after undo (R-023, kept across restarts). The Job carries it, the Page stamps it, and `filterDrawResult` stamps it again, so a Job result cannot choose another. `/api/elements` takes any `customData`, so the Server drops `grwbFigure` and `grwbMermaid` from an Element that it first sees from a Page (FR-626), and an Element that the Board holds keeps the stamps that the Board has. The id is unique per Board only, and this also stops a pasted Item from bringing the id of another Board. `customData` is not `groupIds`, so R-206 holds.

#### ADR-018: Tool set

As section 6. The owner's rule is one job per tool (R-223), not a number. Merging tools to save bytes would cost more in wrong calls. NFR-018 and a test hold the cost.

#### ADR-019: One render path; exact crop (R-228, R-235)

A box that the person draws asks for that area, so a crop is exact, and `take_screenshot` behaves the same. `exclude` keeps the person's box out of the picture. `export_png` takes `scale` 1 to 4 with a cap of 8000 px, because the 2000 px cap of a screenshot is for context, not for a file. `export_svg` needs no scale. `exportingFrame` ignores `exportPadding` (measured on Excalidraw 0.18.1), so a margin is part of the Region.

#### ADR-020: The original SVG (R-238)

Choice 1: (a) base64 in the `href` of the `<image>`. An SVG loaded as an image runs no script and loads nothing, also when the exported file is opened as a top-level document. Option (b) needs an allow-list cleaner and attack tests, and ids and styles of the original could clash. Choice 2: (a) link only, in the owner's words; a moved or edited file falls back to the PNG and says so. Choice 3: (a) `export_png` uses the Board PNG. Option (b) would send the original to a Page again. R-238 speaks of `export_svg`, and L-13 states the limit. It can change later without a format change.

#### ADR-021: Cache policy

| Cache | What | Invalidation | Allowed staleness | Simultaneous expiry |
|:---|:---|:---|:---|:---|
| `BoardCatalog` | `meta.json` and Token of each stored Board | The one writer updates file and memory in one step | none, as the Server is the only writer | none; built once at start |
| MCP `seenSendCounts` | per Board and session | each reply | until the next reply | none |
| MCP `currentBoard` | one ID | `open`, `create`, `close`, `movedFrom`, archive, delete | a rename by another session: one reply | none |
| MCP `knownTokens` | Tokens seen in `open` replies | never (a Token does not change) | none | none |
| Loaded Boards | the Board in memory | saved every `saveMs`; evicted by FR-211 | `saveMs` on disk | one idle timer per Board, each unload is sync |
| Page modules | `cache-control: no-store`, as today | none | none | none |

#### ADR-022: Pure Page modules as `.mjs`

The Page has no build step (1.8), and the repo package is CommonJS. `.mjs` files load in the browser by `import`, and in `node --test` by `import()`. The Board API serves them from an allow-list, so no path from a URL reaches the disk.

#### ADR-023: Migration comes before every read, with a lock file

Options: (a) a lock file taken by whichever of `board.js`, `setup.js`, or `server.js` runs first; (b) bind the Control port first and hold the others; (c) read the old path until the migration is done. Option (b) does not cover `setup.js` and the check in `board.js`, which run before any Server. Option (c) keeps two paths for one thing, in every reader. Option (a) passes R4 Race Condition (MUST), R4 State Machine (faults) (MUST), and R2 DRY (one place) (MUST), and it is the only one that does. A stale lock is judged by its `pid`.

#### ADR-024: The SVG of a Leader is untrusted

Any holder of a link can become Leader, and the file lands in the owner's folder. ADR-020 settles the original inside `<image>`; this is a different input, the outer document. The MCP Server checks it with an allow-list that fails closed, before any other step (FR-297). The element names are `svg`, `metadata`, `defs`, `style`, `mask`, `symbol`, `image`, `use`, `g`, `rect`, `path`, `text`, `a`, and `clipPath`. Basis: R3 Defensive Programming (MUST), R8 Input and Injection (MUST). A rule "only from a Leader on this computer" would fail the owner's LAN use.

#### ADR-025: Names before code, TypeScript last (R-251)

Decision: a naming gate stands before step 2: terms and tooltips move to JSON, and the owner reviews the 27 tools and the API names. 0.8.0 stays JavaScript, the receiver of the link is in 0.8.0 (R-248), the button is in 0.8.1, and 0.9.0 moves the code to TypeScript with no change of behavior.

Why: names are cheapest to change before code. 0.8.0 splits `server.js`, `mcp.js`, and `app.js`; moving those to TypeScript first means splitting them twice, and moving them later has the Playwright tests of 0.8.0 as a guard. A failure stays easy to place when a move and a change of behavior never share a release.

Cost: one more reading round for the owner before step 2. R-005 (no build) needs new words from the owner at 0.9.0, because a build for developers comes in; users still build nothing.

#### ADR-26: No report of an old text after a restart

- Status: Accepted
- Context: a Page that stayed open can send its Board again after a restart.
- Decision: the Server treats an old text or drawing which first appears after the start as old. The sentences are in IMPS-16.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-27: A Leader which is on screen

- Status: Accepted
- Context: in the live test, 0.4.0, Edge froze the Leader in a hidden tab, and every Answer timed out while the iPad page was awake.
- Decision: the Page tells the Server whether the Page is on screen, and the Server chooses a Leader which is on screen. The sentences are in IMPS-52.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-28: A second measure of the Answers

- Status: Accepted
- Context: Answers measured before the font loaded were cut at the right end.
- Decision: a new Leader measures every Answer again with the loaded font. The sentences are in IMPS-56.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-29: Automatic sending is off by default

- Status: Accepted
- Context: a Person often writes one thought in several texts and drawings, and the Agent answered too early.
- Decision: the Agent gets the words and the drawings of a Person only after a Send. The sentences are in FR-070.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-30: The changes of every Item go into a Send

- Status: Accepted
- Context: the owner said: a Person deleted an arrow in a diagram without noticing, and the wrong diagram would have become the spec.
- Decision: a Send lists also the edited, deleted, moved, resized, rotated, restyled, and reshaped Items. The sentences are in FR-075.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-31: New texts come first in a Send

- Status: Accepted
- Context: the owner said: read the new words first to know the situation, then check the other changes.
- Decision: a Send lists the added texts first, and then the other changes by kind. The sentences are in FR-077.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-32: Images on the Board

- Status: Accepted
- Context: the owner said: a Person wants to paste a part of a spec and talk about it.
- Decision: the Page offers the image tool, the paste, and the drop of an image. The sentences are in FR-080.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-33: A PNG for a Mermaid picture

- Status: Accepted
- Context: FR-083 refuses SVG files.
- Decision: the Leader turns the SVG picture of Mermaid into a PNG. The sentences are in FR-095.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-34: An undone Element keeps the time of the last change

- Status: Accepted
- Context: the Answer placement (5.5) takes the newest Message by `updated`; in the UAT of 0.5.0, old texts that came back with `updated` now looked newest, and the next Answer went to the top of the Board (UAT-10).
- Decision: an Element which comes back by an undo keeps the `updated` of the Snapshot. The sentences are in FR-103.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-35: An undo over a change of a Person needs a yes

- Status: Accepted
- Context: a Person may have worked on Claude's drawing since; `undo` must not throw that work away without a check.
- Decision: an undo stops when an Element of the Operation changed later, until the call has `force`. The sentences are in FR-104.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-36: No Operation without a Snapshot

- Status: Accepted
- Context: no Operation without a way back.
- Decision: the Server applies no Operation when the Server cannot write the Snapshot file. The sentences are in FR-106.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-37: The bound shapes of an arrow in the Item

- Status: Accepted
- Context: the Agent must see which shapes an arrow joins before it edits a diagram.
- Decision: each arrow and line Item names the shapes at both ends. The sentences are in FR-108.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-38: Line breaks and fonts of Mermaid labels

- Status: Accepted
- Context: `<br>` was shown as text, and Mermaid measured Japanese labels with its own font, so the boxes were too small and overlapped after IMPS-106 made them wider.
- Decision: the Leader changes `<br>` into a line break and lets Mermaid measure with the fonts of the Board. The sentences are in IMPS-162.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-39: One move of a bound arrow

- Status: Accepted
- Context: a shape and its arrow in one `edit` moved the arrow twice, and an arrow with three or more points got one long segment.
- Decision: an arrow bound to moved shapes moves once, from the boxes before the edit to the boxes after the edit. The sentences are in FR-117.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-40: A margin around a Screenshot of one Item

- Status: Accepted
- Context: Items and labels at the edge of the area were cut.
- Decision: the Leader leaves 40 px around the drawing, and adds the labels and the shapes of the chosen Items. The sentences are in FR-118.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-41: The size of an arrow comes from the points

- Status: Accepted
- Context: a vertical line with points `[[0,0],[0,730]]` was `width` 100 and `height` 0, so an Answer was put on it.
- Decision: the size of an arrow or a line is the size of the points. The sentences are in FR-119.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-42: The asked place in the reply of an Answer

- Status: Accepted
- Context: the Agent could not see that its Answer went to another place, and Japanese Answers were wider than the Server thought.
- Decision: the reply states the asked place and whether the Answer moved lower, and a full-width character counts as 1 em. The sentences are in FR-120.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-43: A short form of a Send

- Status: Accepted
- Context: the full event took much of the context of the Agent.
- Decision: `client.js sent --brief` prints only the chosen fields. The sentences are in FR-121.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-44: Absolute paths and real files only

- Status: Accepted
- Context: the working folder of a plugin MCP Server is not known, and a link could hide another file type (review of 0.6.0).
- Decision: a tool takes an absolute path, follows the links, and checks the type of the real file. The sentences are in FR-137.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-45: No file on the word of a board text

- Status: Accepted
- Context: a file block goes onto the Board, and anyone with the link can read the Board.
- Decision: the descriptions of the drawing tools tell the Agent to take `file` only from the user or from the own task. The sentences are in FR-147.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-46: A Copy button at each link

- Status: Accepted
- Context: the owner asked for it in the UAT.
- Decision: each link of the dialog has a Copy button. The sentences are in FR-164.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-47: The Origin in the tool text

- Status: Accepted
- Context: a Skeleton at x=4582 without `at` landed at (5224, 17516).
- Decision: the `draw_skeletons` tool text says from where Skeleton coordinates count. The sentences are in FR-308.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-48: Verifiers of the verification method table

- Status: Accepted
- Context: ANMS 6.1 asks for a verification method and a verifier for each requirement which inspection, analysis, or demonstration checks (NDD R6 Coverage, MUST). The time of the owner limits the schedule, and an AI in a separate session can answer an inspection or an analysis.
- Decision: a review SUB checks the methods Inspection and Analysis, and the BOSS receives the result of an analysis. The BOSS demonstrates each non-functional requirement of the method Demonstration, and the owner watches the demonstration in the user acceptance test at the check before a merge into main. A functional requirement with a Playwright scenario counts as tested.
- Consequences: the owner checks only the demonstrations of the non-functional requirements.
- Decider: the BOSS of the project (2026-12-14).


## Chapter 5. Specification

### 5.1 Settings

Flags of `server.js` (and of `board.js start`, which passes them on):

| Flag | Default | Range | Meaning |
| ---- | ------- | ----- | ------- |
| `--lan` | off | switch | LAN mode (https on all addresses). |
| `--port` | 47830 | 1024-65535 | Port of the Board API and the Page. |
| `--control-port` | 47831 | 1024-65535, not `--port` | Port of the Control API (127.0.0.1). |
| `--data` | `<skill>/.data` | folder | Data Root (5.4). |
| `--tick-ms` | 250 | 50-10000 | Tracker interval. |
| `--settle-ms` | 1500 | 0-60000 | Time without change before a text is Settled. |
| `--save-ms` | 3000 | 100-600000 | Save interval. |
| `--job-timeout-ms` | 15000 | 1000-120000 | Time for the Leader to finish a Job. |
| `--max-text-chars` | 2000 | 1-20000 | Longest Answer. |
| `--answer-gap-px` | 8 | 0-1000 | Space between a Message and its Answer, and between Answers. |
| `--answer-indent-px` | 170 | 0-2000 | How far an Answer starts to the left of its Message. |
| `--shot-dir` | `<temp>/gr-whiteboard` | folder | Where Screenshots go. |
| `--undo-depth` | 20 | 1-100 | How many Operations `undo` can take back (FR-102). |
| `--ca-port` | 47832 | 1024-65535 | LAN mode only: plain http with only `GET /ca.crt` (0.7.1, FR-166). Must differ from `--port` and `--control-port`. |
| `--idle-stop-min` | 60 | 0-1440 | Unload a Board after this many minutes without a touch; 0 never (FR-159). `--idle-stop-ms` (0-86400000) wins when above 0; for tests. |
| `--empty-stop-ms` | 60000 | 1000-600000 | Stop after this time with no Loaded Board (FR-237). |
| `--line-height` | 1.6 | 1.0-3.0 | Default line height of Answers, free texts of Claude, and new texts of a Person; open_board lineHeight sets it per Board (FR-319, R-269, R-271). |

Limits of one session (no flag). The analysis of NFR-017, NFR-36, and NFR-37 compares the 70-minute K session with the limits. Each limit is one third of the amount of 0.5.1, rounded down (R-285).

| Name | Value | Unit | Amount of 0.5.1 |
| ---- | ----- | ---- | --------------- |
| Session Board Output Limit | 19600 | characters | 58800 |
| Session Drawing Input Limit | 25533 | characters | 76600 |
| Session Screenshot Limit | 6 | Screenshots | 19 |

Reply Limits of the tools (no flag). NFR-015 compares the text of each tool reply with the limit of the tool.

| Reply Limit of | Value | Unit |
| -------------- | ----- | ---- |
| `open_board`, `create_board`, `rename_board`, `archive_board`, `restore_board`, `delete_board`, `read_status`, `draw_mermaid`, `draw_table`, `draw_skeletons`, `edit_items`, `delete_items`, `load_excalidraw`, `import_png`, `import_svg` | 300 | characters |
| `write_answer`, `undo_operation` | 200 | characters |
| `show_activity`, `close_board` | 100 | characters |
| `read_messages` | 3000 | characters |
| `read_board` | 4000 | characters |
| `list_boards`, `find_cell`, `save_excalidraw`, `export_png`, `export_svg` | no limit yet (provisional: OPI-5) | characters |

### 5.2 Board API (port `--port`)

The schema of 5.2 is [board-api.openapi.json](schema/board-api.openapi.json), and the messages of the stream are in [page-event.schema.json](schema/page-event.schema.json).

Every path below starts with `/b/<id>`, except the row `Page files`. An old ID in `<id>` serves the new Board for 30 days (FR-207).

| Method and path | Token | Body | Reply | traces |
| --------------- | ----- | ---- | ----- | ------ |
| `GET /`, `GET /index.html` | no | - | 302 to `/b/default/` (FR-205). | FR-205 |
| Page files: `GET /app.js`, `GET /page/<name>.mjs`, `GET /page/tooltips.json`, `GET /ca.crt`, `GET /favicon.ico` | no | - | The Page script, its pure modules (an allow-list), the tooltips (IMPS-373), and FR-156. | FR-200, FR-174, FR-560, FR-166, FR-577 |
| `GET /` (under `/b/<id>`) | no | - | The Page (HTML), with the Content Security Policy, for any valid `<id>`, an old ID too (FR-207). | FR-200, FR-677, FR-863 |
| `GET /api/stream?t=<Token>&page=<id>` | query | - | As 0.7.15, and: `hello` adds `boardId`, `title`, `watchers {count, names}`, `lineHeight` (FR-320); new event `lineHeight {value}` after `open_board` changes it (FR-319); new events `watchers {count, names}`, `moved {id}`, `unmatched {names}` (FR-224), `bye {reason}` (IMPS-324); `job` adds the kinds `import` and `export`; `job` of kind `shot` carries `region`, not `focusId`. 403 `BadToken` first (IMPS-334); 409 `BoardStopped` for an Unloaded Board. | FR-022, FR-200 |
| `POST /api/elements` | header `x-board-token` | `{page, elements, editingId, debug?}` | `{v, changed}` | FR-020, FR-013 |
| `POST /api/send` | header | `{page, debug?}` | `{v, sent}` (FR-072), or 409 `BoardStopped` | FR-431, FR-434, FR-072, FR-433 |
| `POST /api/auto-send` | header | `{page, on}` | `{v, autoSend}` | FR-074, FR-438 |
| `POST /api/visibility` | header | `{page, visible}` | `{v}` | FR-396, FR-405, FR-454 |
| `POST /api/activity` | header | `{page, debug?}` | `{v}` | FR-159 |
| `POST /api/files` | header | `{page, files: [...]}` | `{v, added, rejected}` | FR-083, FR-449, FR-453 |
| `POST /api/job` | header | as 0.7.15, plus `{page, jobId, ok, png}` or `{page, jobId, ok, svg}` for `export`, `{page, jobId, ok, elements, files}` for `import` | `{v}` | FR-415, FR-106, FR-403, FR-486 |

Errors (5.7), in the order of the checks:

1. A request from another web site gets 403 `BadOrigin`, also for `/`, `/index.html`, and the Page files.
2. A path under `/b/<id>` with an `<id>` that breaks the rule of 1.11 gets 400 `InvalidBoardId`, also for the stream and every POST.
3. The stream or a POST with a wrong Token gets 403 `BadToken`, with the same status, headers, and body for every `<id>` (IMPS-335).
4. The stream with a missing or wrong `page` gets 400 `BadPageId`.
5. A POST with a wrong content type, a body that is too large, or a body that is no JSON object gets 415 `BadContentType`, 413 `TooLarge`, or 400 `InvalidJson`.
6. The stream or a POST of a Board that is not loaded gets 409 `BoardStopped`, also while the Server is in the state `Stopping` (IMPS-550).
7. A POST with a missing or wrong `page` gets 400 `BadPageId`.
8. `POST /api/job` gets 409 with the code of the failure (`UnknownJob`, `SnapshotFailed`, `JobFailed`, or `Internal`) when the Server does not take the result, so the Page takes the Elements off again (IMPS-155).

Bodies: at most 8 MB (`elements`), 32 MB (`job`), and 40 MB (`files`).

### 5.3 Control API (`127.0.0.1:<control-port>`)

The schema of 5.3 is [control-api.openapi.json](schema/control-api.openapi.json).

Every reply has `v`. In the state `Stopping`, every route under `/v1/boards` replies 503 `ServerStopping` (FR-298). Every reply under `/v1/boards/<id>/` also has `board` and `sendCount`, and `movedFrom` after a forward (FR-207, IMPS-340).

| Method and path | Body | Reply | traces |
| --------------- | ---- | ----- | ------ |
| `GET /v1/status` | - | `{v, state, version, controlApiVersion, lan, port, controlPort, loaded, stored, dataDir, logPath, shotDir}` | FR-876, NFR-007 |
| `POST /v1/stop` | - | 202 `{v}` | FR-006, FR-380 |
| `POST /v1/debug` | `{tool, code, durationMs, count, board?}` | 200 `{v}`; the fields pass the list of IMPS-546 | FR-289 |
| `GET /v1/boards?archived=1` | - | `{v, boards: [{id, title, loaded, pageCount, watchers: {count, names}, lastUsedMs, archived}]}`; with `archived=1`, archived Boards too | FR-215, FR-245 |
| `POST /v1/boards` | `{id, title}` | 201 `{v, id, title}`, or 409 `BoardExists`, `TooManyBoards`, or 400 `InvalidBoardId`, `InvalidTitle` | FR-214, FR-208, FR-245 |
| `POST /v1/boards/<id>/open` | `{session, lineHeight?}` | Loads the Board. `{v, id, title, pageCount, watchers, watcherOfSession, wasLoaded, lineHeight, url, lanUrls}`. `url` and `lanUrls` are for the opener only and never enter a tool result (FR-148). | FR-212, FR-213, FR-695, FR-424, FR-425, FR-148, NFR-005 |
| `GET /v1/boards/<id>/link` | - | `{v, url, lanUrls}`; loads nothing (IMPS-440). | FR-768, FR-859 |
| `POST /v1/boards/<id>/close` | - | `{v, wasLoaded, serverStopping}` | FR-162, FR-178, FR-245, FR-573 |
| `POST /v1/boards/<id>/archive`, `/restore` | - | `{v}` | FR-710, FR-711, FR-221, FR-216, FR-690 |
| `POST /v1/boards/<id>/rename` | `{id?, title?}` | `{v, id, title}`, or 400 `InvalidBoardId`, `InvalidTitle` | FR-206, FR-216, FR-681, FR-207 |
| `DELETE /v1/boards/<id>` | `{confirm: true}` | `{v}`, or 409 `ConfirmNeeded` | FR-712, FR-713, FR-221 |
| `GET /v1/boards/<id>/status` | - | `{v, id, title, loaded, lan, pageCount, watchers, queueLength, signal, autoSend, unsent, itemCount, undoCount}` | FR-726, FR-775, FR-776 |
| `GET /v1/boards/<id>/watch?as=&session=` | - | A stream, one JSON line per Event (IMPS-297) | FR-219, FR-715, FR-716, FR-723 |
| `GET /v1/boards/<id>/board` | - | `{v, items, pageCount}` (Item adds `figure`) | FR-036, FR-108, FR-119 |
| `GET /v1/boards/<id>/sends?since=` | - | `{v, sends: [{seq, atMs, sent}], lost}` (FR-240). `sent` is the Event `MessagesSent` without `v` and `atMs` | FR-240, FR-757, FR-759 |
| `GET /v1/boards/<id>/sends?atMs=` | - | `{v, seq, atMs, sent}`, or 404 `NoSent`, or 400 `InvalidQuery` (FR-240) | FR-240, FR-762 |
| `GET /v1/boards/<id>/excalidraw` | - | `{v, file}` (FR-273) | FR-273, FR-775 |
| `POST /v1/boards/<id>/draw` | as 0.7.15, plus `isTable?` (true keeps the line height 1.25, FR-426) | as 0.7.15, plus `figure`, and `overlaps: [id, ...]` when there are any (FR-309) | FR-088, FR-454, FR-089, FR-426, FR-625 |
| `POST /v1/boards/<id>/mermaid` | as 0.7.15 | as 0.7.15, plus `figure` and `overlaps` | FR-093a, FR-479, FR-089, FR-095, FR-625 |
| `POST /v1/boards/<id>/edit` | `{changes}`, or `{figure, change}` | as 0.7.15, plus `tableResizeSkipped` when a table did not grow (FR-614) | FR-261, FR-484, FR-614 |
| `POST /v1/boards/<id>/delete` | `{ids}`, `{figure}`, or `{all: true}`, with `confirm?` | as 0.7.15 | FR-100, FR-101, FR-261, FR-498 |
| `POST /v1/boards/<id>/undo`, `/signal` | as 0.7.15 | as 0.7.15 | FR-103, FR-104, FR-512, FR-509, FR-417, FR-418 |
| `POST /v1/boards/<id>/say` | as 0.7.15, plus `answeredId?`: the Message that the Answer answers (FR-254) | as 0.7.15, plus `overlaps` (FR-309) | FR-026, FR-396, FR-254, FR-120, FR-309, FR-397 |
| `POST /v1/boards/<id>/shot` | `{focusId?, region?, scale?}` | `{v, path}` | FR-123, FR-256, FR-257, FR-404, FR-405 |
| `POST /v1/boards/<id>/export` | `{format: "png" or "svg", region?, figure?, exclude?, scale?}` | `{v, png, width, height}` or `{v, svg, links: [{fileId, path, sha256, size}]}` | FR-275, FR-830, FR-825 |
| `POST /v1/boards/<id>/import` | `{mimeType, dataUrl, at?, link?}` | `{v, opId, figure, ids, x, y, width, height}` | FR-278, FR-832, FR-625 |
| `POST /v1/boards/<id>/load` | `{file, at?}` | `{v, opId, figure, count, dropped, x, y, width, height}` | FR-274, FR-816, FR-822, FR-821, FR-625 |

### 5.4 Data files (`--data`)

```text
<Data Root>/
  data-version.json        {v: 2}; a higher v stops the start (MigrationFailed)
  migration.lock           {pid, startedMs}, only during a migration (IMPS-256)
  migrating/               the copies of a migration, removed at its end (IMPS-256)
  .trash/<id>-<ms>/        a Board in deletion, removed at once, or at the next start if a program held it (4.4.5)
  server.log               Events (5.6), UTF-8, emptied at each start
  debug.log, debug.1.log   JSON lines, 100 kB (102,400 bytes) each at most (FR-287 to FR-292)
  aliases.json             {v: 1, forwards: [{oldId, newId, expiresAtMs}]}
  lan/                     ca.crt, ca-key.pem, cert.pem, key.pem, cert-info.json (as 0.7.15)
  boards/<id>/             one Board Folder
    meta.json              {v: 1, id, title, createdMs, lastUsedMs, lineHeight?}
    token.txt              the Token and a line break
    board.json             {v: 1, elements: [...]}
    baseline.json          {v: 1, items: [summary, ...]}
    sends.json             {v: 1, sendCount, sends: [{seq, atMs, sent}]}, the last 20; sent = the Event without v and atMs
    svg-links.json         {v: 1, links: {fileId: {path, sha256, size, createdMs}}}
    files/<id>.json        {v: 1, id, mimeType, dataURL, created}
    snapshots/<opId>.json  as 0.7.15
    <name>.broken-<ms>     a file that could not be read, kept (FR-041, FR-516; also sends.json, svg-links.json, meta.json)
    exports/whiteboard-YYYYMMDD-HHMMSS.excalidraw   the Board at an idle stop (FR-161)
  archive/<id>/            an archived Board Folder
  board.migrated/          the 0.7.x folder, kept (R-212)
  node_modules/            node-forge (LAN mode only)
```

| File | Format | traces |
| ---- | ------ | ------ |
| `data-version.json` | [data-version.schema.json](schema/data-version.schema.json) | FR-203 |
| `migration.lock` | [migration-lock.schema.json](schema/migration-lock.schema.json) | FR-653 |
| `migrating/ready.json` | [migration-ready.schema.json](schema/migration-ready.schema.json) | NFR-006 |
| `server.log` | [event.schema.json](schema/event.schema.json) | FR-060 |
| `debug.log`, `debug.1.log` | [debug-log-line.schema.json](schema/debug-log-line.schema.json) | FR-287, FR-289, FR-869 |
| `aliases.json` | [aliases.schema.json](schema/aliases.schema.json) | FR-207 |
| `lan/ca.crt`, `lan/ca-key.pem`, `lan/cert.pem`, `lan/key.pem` | PEM (RFC 7468) | FR-155, FR-860 |
| `lan/cert-info.json` | [cert-info.schema.json](schema/cert-info.schema.json) | FR-771, FR-155, FR-558, FR-861 |
| `boards/<id>/meta.json` | [meta.schema.json](schema/meta.schema.json) | FR-203, FR-319 |
| `boards/<id>/token.txt` | plain text | FR-045 |
| `boards/<id>/board.json` | [board.schema.json](schema/board.schema.json) | FR-040 |
| `boards/<id>/baseline.json` | [baseline.schema.json](schema/baseline.schema.json) | FR-076 |
| `boards/<id>/sends.json` | [sends.schema.json](schema/sends.schema.json) | FR-240 |
| `boards/<id>/svg-links.json` | [svg-links.schema.json](schema/svg-links.schema.json) | FR-849 |
| `boards/<id>/files/<id>.json` | [image-file.schema.json](schema/image-file.schema.json) | FR-083 |
| `boards/<id>/snapshots/<opId>.json` | [snapshot.schema.json](schema/snapshot.schema.json) | FR-102, FR-103, FR-104 |
| `boards/<id>/snapshots/last-op-id.json` | [last-op-id.schema.json](schema/last-op-id.schema.json) | FR-515 |
| `boards/<id>/exports/whiteboard-YYYYMMDD-HHMMSS.excalidraw` | [common.schema.json](schema/common.schema.json) (`excalidrawFile`) | FR-161, FR-273, FR-822 |

### 5.5 Rules: where to put an Answer

Like a chat on a phone: the Person's text is on the right, Claude's Answers are on the left (the owner's request in the live test).

1. If `say` has `at`: start at `at`, then step 7.
2. Else, if the Board has no Items: (100, 100).
3. Else, if `say` has `answeredId` and that text is on the Board (a text in a shape counts as its shape): start at x = the left edge of the text + `answerStepPx` (40), y = the bottom of the text + `answerGapPx` (FR-254), then step 7. If the free spot lies more than 600 px below that start, put the Answer in the talk column instead (FR-422).
4. Else, the anchor is the newest Message (a Text Item that is not an Answer); if there is none, the newest Item that is not an Answer; if there is none, the newest Answer.
5. Start at x = anchor x - `answerIndentPx` (no indent when the anchor is an Answer), y = anchor bottom + `answerGapPx`. On the Board, x may be below 0.
6. The expected size of the Answer is about 0.55 x 20 px per character of its longest line (20 px for a Chinese, Japanese, or Korean character or a full-width form, FR-120), and 20 px x the line height of the Board per line (IMPS-64).
7. While an obstacle (with a 10 px margin; the answered text of step 3 with a margin of `answerGapPx` - 1) overlaps that box, move the box down to the bottom of that obstacle + `max(answerGapPx, 11)`. So a second Answer to the same Message goes below the first.

Obstacles: each Item is the obstacle of its box (an arrow or line by the box of its points, FR-119). A table of lines is one obstacle, the box of its outer lines (FR-189). Of a rectangle larger than the Answer, with no label and no fill, only the border is an obstacle (FR-253, FR-419); the same holds for a frame of a Mermaid subgraph, which is a rectangle with a label at the top and other Items inside.

### 5.6 Events (output, one JSON object per line)

Every Event has `v: 1`, `event`, and `atMs`. Every Event of one Board adds `board`. `MessagesSent` has the `atMs` of its Send in `sends.json` (IMPS-338).

| Event | Fields | In the Monitor list | traces |
| ----- | ------ | ------------------- | ------ |
| `ServerReady` | `version, lan, port, controlPort, itemCount, lanAddressCount` | yes | FR-005, NFR-007 |
| `ServerStopped` | `reason` (`request`, `lastBoard`, or `noBoard`) | yes | FR-573 |
| `IdleWarning` | `board, stopAtMs` (0.6.1, FR-160) | no | FR-160 |
| `ServerFailed` | `reason, message` (`reason` may be `MigrationFailed`) | yes | FR-665 |
| `MessagesSent` | `messages: [{id, text, x, y, inShape, to}]` (FR-223), `changes: [{kind, id, type, x, y, isAnswer, ...}]` (FR-072, 5.9) | yes | FR-072, FR-431, FR-737 |
| `MessageReceived`, `MessageEdited` | `id, text, x, y, inShape, to` (FR-223) (auto sending only) | yes | FR-011, FR-223, FR-737, FR-012 |
| `DrawingAdded` | `drawingCount, added` (auto sending only) | yes | FR-016, FR-468 |
| `PageJoined`, `PageLeft` | `pageCount` | yes | FR-022, FR-396, FR-405, FR-454 |
| `AnswerQueued` | `jobId, pageCount` | no | FR-397 |
| `AnswerPosted` | `jobId, ids, x, y`; for an Answer with an asked place also `requested, moved` (FR-120); `overlaps` when the Answer overlaps an Item (FR-309) | no | FR-396, FR-120, FR-309 |
| `AnswerFailed` | `jobId, error, message` | yes | FR-408 |
| `SaveFailed` | `message` | yes | FR-040, FR-688 |
| `FileRejected` | `id, reason` (FR-083) | yes | FR-083, FR-453 |
| `JobRetried` | `jobId, kind` (IMPS-54) | no | FR-033 |
| `OperationApplied` | `opId, kind, count` (`kind`: `draw`, `mermaid`, `edit`, `delete`, `import`, `load`) (0.5.0) | no | FR-102, FR-260 |
| `OperationFailed` | `kind, jobId, error, message` (0.5.0; the reply also carries the error) | no | FR-518 |
| `OperationUndone` | `opId, kind, restored, forced` (0.5.0) | no | FR-103, FR-512 |
| `BoardWarning` | `message` | yes | FR-855, FR-516, FR-578 |
| `WatchStarted` | `board, as`; the first line of a watch stream, from the Server (IMPS-549) | yes | FR-716 |
| `BoardLoaded` | `board, title` | no | FR-695 |
| `BoardRenamed` | `board, oldBoard` | yes | FR-670 |
| `BoardArchived`, `BoardDeleted` | `board` | no | FR-711, FR-712 |
| `BoardUnloaded` | `board, reason`; for `idle` also `idleMinutes`, `exportPath` (FR-162) | yes | FR-162, FR-219 |
| `WatchLost` | `board` (printed by the client, FR-219) | yes | FR-723 |
| `WatchReplaced` | `board, as`; last line of a replaced stream (IMPS-299) | yes | FR-219, FR-719 |

### 5.7 Errors

The schema of an error reply is [error-reply.schema.json](schema/error-reply.schema.json).

| Code | HTTP | When | traces |
| ---- | ---- | ---- | ------ |
| `InvalidJson` | 400 | The body is not a JSON object. | FR-026 |
| `InvalidText` | 400 | Text missing, blank, or too long. | FR-026 |
| `InvalidAt` | 400 | `at` is not two numbers. | FR-026 |
| `InvalidSignal` | 400 | Signal is not `reading`, `working`, `waiting`, or `none`. | FR-417 |
| `InvalidScale` | 400 | `shot` has a `scale` that is not a number greater than 0 and at most 1 (FR-123), or `export` has a `scale` that is not a number from 1 to 4 (FR-275). | FR-534, FR-275 |
| `InvalidFormat` | 400 | `format` of `export` is not `png` or `svg` (provisional: OPI-2). | FR-275 |
| `InvalidLineHeight` | 400 | `lineHeight` of `open` is not a number from 1.0 to 3.0 (provisional: OPI-2). | FR-424 |
| `InvalidWatcherName` | 400 | `as` of `watch` is not a Watcher name (provisional: OPI-2). | FR-223 |
| `InvalidTitle` | 400 | The title of a new Board or of a rename is missing, blank, or longer than 80 characters (provisional: OPI-2). | FR-214, FR-216 |
| `InvalidQuery` | 400 | `since` or `atMs` of `sends` is not a whole number (provisional: OPI-2). | FR-757, FR-762 |
| `BadPageId` | 400 | Page ID missing or wrong. | FR-857 |
| `InvalidElements` | 400 | A `draw` list breaks a rule of 5.10.1. The reply has `index` and `field`. | FR-088 |
| `InvalidChanges` | 400 | An `edit` list breaks a rule of 5.10.2. The reply has `index` and `field`; for a move of the label of a shape also `container`, the shape to move. | FR-486 |
| `InvalidIds` | 400 | `delete` has not exactly one of `ids` (1 to 2000 IDs), `figure`, and `all: true`. | FR-100, FR-261 |
| `InvalidSource` | 400 | Mermaid source missing, blank, or longer than 20000 characters; or a diagram type, `%%{`, or a statement that FR-093a refuses. | FR-093a, FR-135 |
| `UnknownItem` | 409 | An ID of `edit` or `delete` is not an Item on the Board. The reply has `ids`. | FR-487, FR-499 |
| `UnknownFigure` | 409 | No Item of the figure is on the Board (FR-628). The reply has `figure`. | FR-628 |
| `InvalidRegion` | 400 | `region` is not `{x, y, width, height}` with `width` and `height` above 0 (FR-621). | FR-621 |
| `InvalidBoardId` | 400 | The Board ID breaks the rule of 1.11 (FR-201). | FR-201 |
| `NoSuchBoard` | 404 | No Board and no live forward has the ID (FR-678, FR-704). | FR-704 |
| `BoardExists` | 409 | The ID is in use by a Board, an archived Board, or a forward (FR-680). The reply has `id`, `title`, and `archived`. | FR-680 |
| `BoardArchived` | 409 | `open` of an archived Board (FR-705). | FR-705 |
| `BoardStopped` | 409 | The Board is not loaded (IMPS-291, FR-777). | FR-777, FR-434 |
| `TooManyBoards` | 409 | 50 Boards are stored (FR-690). The reply has `stored`. | FR-690 |
| `NoSent` | 404 | No kept Send has this `atMs` (IMPS-338). | FR-762 |
| `RenameFailed` | 500 | The Board Folder could not be renamed; nothing changed (FR-676). | FR-676 |
| `FolderMoveFailed` | 500 | The Board Folder could not be moved for an archive, a restore, or a delete; the data is whole (4.4.5). | FR-711, FR-712 |
| `SaveFailed` | 500 | The Board could not be saved, so the step did not happen (FR-688). | FR-688 |
| `UnsupportedDataVersion` | 500 | A file of the Board has a `v` above what this version knows (FR-772). | FR-772 |
| `ImportUnsupported` | 422 | The browser cannot draw the SVG, or its size is zero or negative (FR-279). | FR-279 |
| `ServerStopping` | 503 | The Server is in the state `Stopping` (FR-298). | FR-298 |
| `DuplicateId` | 409 | A `draw` Skeleton ID is already on the Board and not deleted. The reply has `ids`. | FR-088 |
| `ItemBusy` | 409 | A Person is typing in an Item of `edit` or `delete`. The reply has `ids`. | FR-488, FR-501 |
| `ConfirmNeeded` | 409 | `delete` of more than 20 Items without `confirm: true`. The reply has `count`. | FR-101 |
| `NothingToUndo` | 409 | `undo` with no Operation left. | FR-510 |
| `UndoConflict` | 409 | An Element of the last Operation changed after it; `undo` without `force: true`. The reply has `ids`. | FR-104 |
| `MermaidError` | 422 | Mermaid cannot read the source. The reply has the Mermaid message (first 300 characters). | FR-479 |
| `MermaidUnsupported` | 422 | The package gave a picture, and the browser could not make a PNG of it (FR-095). | FR-483 |
| `SnapshotFailed` | 500 | The Server could not write the Snapshot file; the Operation did not happen (FR-106). | FR-517 |
| `BadToken` | 403 | Token missing or wrong. | FR-857, FR-754 |
| `BadOrigin` | 403 | Request from another web site. | FR-048 |
| `NotLocal` | 403 | Control API request from a browser or with a wrong Host. | FR-864 |
| `NotFound` | 404 | Unknown path or method. | FR-857 |
| `UnknownJob` | 409 | A Job result for a Job that does not run on that Page. | FR-415 |
| `TooLarge` | 413 | Body too large. | FR-274, FR-278 |
| `BadContentType` | 415 | POST without `application/json`. | FR-048 |
| `JobFailed` | 502 | The Leader could not do the Job, or no Item has the `focusId` of `shot` (IMPS-44). | FR-407 |
| `NoPage` | 503 | Screenshot, `draw`, `edit`, or `mermaid` with no open Page. | FR-406, FR-455, FR-485, FR-830 |
| `Stopping` | 503 | The Server is stopping. | FR-377 |
| `JobTimeout` | 504 | The Leader did not finish in time. | FR-033 |
| `Internal` | 500 | Any other error. | FR-140 |

Codes of the tools, with no HTTP status:

| Code | When | traces |
| ---- | ---- | ------ |
| `NoBoard` | A tool call has no `board` and the session has no Current Board (`next: call open_board`). | FR-696 |
| `ServerOutdated` | The running Server has another version than the plugin. | FR-770 |
| `RunningInOtherMode` | A Server in the other mode (LAN or local) runs with a Loaded Board. | FR-702, FR-003 |
| `LanSetupFailed` | The setup of LAN mode failed. | FR-047 |
| `NoServer` | Nothing listens on the port of the Control API. | FR-540 |
| `InvalidArguments` | A tool input breaks the schema. The reply names the first wrong field. | FR-141, FR-137 |
| `UnknownTool` | The MCP Server has no tool of the name. | FR-141 |
| `InvalidPage` | `page` lies past the last page. | FR-258 |
| `FileExists` | The name of the file to write exists. | FR-813, FR-829 |
| `UnsafeExport` | The check refuses the SVG of an export, and the tool writes nothing. | FR-875 |

Exit codes of `server.js`: 0 ok, 2 `InvalidConfig`, 3 `CertMissing`, 4 `PortInUse`, 6 `Internal`, 7 `MigrationFailed`.

### 5.8 Setup

The schema of the result is [setup-result.schema.json](schema/setup-result.schema.json).

| Command | Network | Result | traces |
| ------- | ------- | ------ | ------ |
| `setup.js --check` | no | `{v, ok, node, nodeOk, lanReady, forge, ca, cert, lanAddresses}`. A failure in the step `migration` or `setup` has the form of the row of `--lan`. | FR-064 |
| `setup.js --lan` | npm (once) | `{v, ok, step, madeCa, madeCert, caPath, lanAddresses, namedAddresses?, tail}`, with `step` `done`; `namedAddresses` (the addresses that the certificate names) stands only with a new certificate. On failure, `{v, ok, step, tail, error?, message?}`: `step` is `node`, `npm`, or `address`, and `tail` has the last 20 lines of output; or `step` is `migration` or `setup`, with `error` (a code of 5.7), `message`, and the message in `tail`. | FR-047, FR-155 |

Exit codes of `setup.js`: 0 ok, 1 not ok, 2 a wrong call, 7 `MigrationFailed`.

The default mode needs nothing but Node.js 20 or later. LAN mode downloads node-forge (about 2 MB) into `debug-board-server/node_modules`.

What the Agent shows a new user (Skill `talk-on-board`):
1. The Board URL as a link, and: "Open this link in your browser. Write on the board with the text tool (T). I will answer on the board. Anyone who has the link can see and change the board, so do not share it."
2. A greeting on the Board.
3. In the chat: "Write on the board. Say 'stop' here to end."

### 5.9 Changes since the last Send

The schema of a Send is [send-content.schema.json](schema/send-content.schema.json).

The Baseline holds a summary of each item that is not deleted: `id, type, x, y, width, height, angle, text, containerId, isAnswer, style, shape, figure, mermaid`, and for an arrow or a line `startId, endId, startArrowhead, endArrowhead` (`style`: strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, fontSize, fontFamily, textAlign, fileId; `shape`: the points of a line, arrow, or pen drawing, rounded to whole pixels).

| `kind` | When | Fields besides `id, type, x, y, isAnswer` | traces |
| ------ | ---- | ----------------------------------------- | ------ |
| (in `messages`) | A new text that is not blank and not an Answer. | `text, inShape` | FR-077, FR-223, FR-737 |
| `edited` | The text of an item changed. | `text, oldText`, and `what`/`from`/`style` if it also changed in other ways | FR-075 |
| `deleted` | The item was in the Baseline and is gone now. | `text` (for text) | FR-075 |
| `added` | A new item that is not text. | `width, height` | FR-075, FR-084 |
| `changed` | `what`: `moved` (x or y by 3 px or more; `from` has the old place), `resized` (width or height by 3 px or more; not for text, whose size follows its words), `rotated` (0.01 rad or more), `restyled` (`style` lists the fields), `reshaped` (other points). | `what, from, style`, and `text` (for text) | FR-075 |
| `movedTogether` | Moves by the same distance in one figure, or in one set of Items joined by arrows (FR-302). The moved Items are not listed one by one. | no `id, type, x, y, isAnswer`; `figure, count, by, firstIds, partial`, and `shot` | FR-302, FR-305, FR-446, FR-447 |
| `rewired` | The start or end target of an arrow or a line changed (FR-443). An end that lost its target because the target was deleted does not count. | `figure, oldStart, newStart, oldEnd, newEnd` (each `{id, text}` or null), `shot` | FR-443, FR-446 |
| `reordered` | Arrows or lines of one figure changed their order from top to bottom (FR-445). | no `id, type, x, y, isAnswer`; `figure, firstIds, shot` | FR-445, FR-446 |
| `mermaidChanged` | The Mermaid form of a figure changed (FR-305); it takes the place of `rewired` and `reordered` of the figure. | no `id, type, x, y, isAnswer`; `figure, kind, removed, added, shot` | FR-305 |

`firstIds` has at most 5 ids. `shot: true` asks for a Screenshot. An old Baseline with no `startId` gives no `rewired` and no `mermaidChanged` at the first Send. Order: edited texts, deleted texts, `mermaidChanged`, `rewired`, `reordered`, added drawings, `movedTogether`, changed items, deleted drawings.

Not listed: smaller moves, version-only changes (for example the order of layers), a text inside a shape that moved with the shape, and items that someone is typing in (they stay for the next Send).

From 0.5.0, each entry also has `byClaude` (FR-092), and the Baseline summary has `byClaude`. The Server puts the result of every Operation and every `undo` into the Baseline at once.

### 5.10 Drawing by Claude (0.5.0)

#### 5.10.1 Skeleton (`draw`)

The schema of 5.10.1 and 5.10.2 is [drawing.schema.json](schema/drawing.schema.json).

The `draw` body is `{elements: [Skeleton, ...], at?: {x, y}}`, with 1 to 500 Skeletons. A Skeleton is a JSON object with these fields; any other field is an error (`InvalidElements`, `field` = its name).

| Field | Types | Rule | traces |
| ----- | ----- | ---- | ------ |
| `type` | all | Required. One of `rectangle`, `ellipse`, `diamond`, `text`, `arrow`, `line`. | FR-088 |
| `id` | all | Optional. 1 to 64 of `A-Za-z0-9_-`, unique in the list, not on the Board unless deleted (else 409 `DuplicateId`). Without `id`, the Page makes one. | FR-088 |
| `x`, `y` | all | Required numbers, -100000 to 100000. They count from the Origin (5.10.4). | FR-088, FR-308 |
| `width`, `height` | shapes, arrow, line | Optional numbers, 0 to 20000. Shapes without a size get the size of their label (Excalidraw's rule). | FR-088 |
| `angle` | shapes, text | Optional number of radians, -6.3 to 6.3. | FR-088 |
| `strokeColor`, `backgroundColor` | all | Optional: `#rgb`, `#rrggbb`, or `transparent`. `strokeColor` default `#1971c2` (Answer blue); `backgroundColor` default `transparent`. | FR-088 |
| `fillStyle` | shapes | Optional: `hachure`, `cross-hatch`, `solid`, `zigzag`. | FR-088 |
| `strokeWidth` | all but text | Optional number, 0.5 to 16. | FR-088 |
| `strokeStyle` | all but text | Optional: `solid`, `dashed`, `dotted`. | FR-088 |
| `roundness` | all but text | Optional: null, `{type: 2}`, or `{type: 3}` (FR-263). | FR-263 |
| `elbowed` | arrow | Optional Boolean: an arrow of level and upright segments (FR-263). | FR-088, FR-263 |
| `roughness` | all but text | Optional: 0, 1, or 2. | FR-088 |
| `opacity` | all | Optional integer, 0 to 100. | FR-088 |
| `text` | text | Required for `text`: 1 to `maxTextChars` characters, not blank. | FR-026, FR-088 |
| `fontSize` | text | Optional number, 8 to 200. Default 20. | FR-088 |
| `fontFamily` | text | Optional: 1, 2, 3, 5, 6, 7, or 8 (Excalidraw 0.18.1 font numbers). Default 5 (Excalifont). | FR-088, NFR-009 |
| `textAlign`, `verticalAlign` | text | Optional: `left`, `center`, `right`; `top`, `middle`, `bottom`. | FR-088 |
| `label` | shapes, arrow | Optional object `{text, fontSize?, strokeColor?, textAlign?, verticalAlign?}` with the same rules as for text. The Page puts the text into the shape (bound text). | FR-088 |
| `points` | arrow, line | Optional list of 2 to 100 points `[x, y]`, counted from the Skeleton `x, y`, each number -100000 to 100000. | FR-088, FR-265 |
| `start`, `end` | arrow | Optional `{id}`: the ID of a shape (`rectangle`, `ellipse`, `diamond`, or a Board Item of these types, also `text` and `image`) in the same list or on the Board. The arrow binds to it. | FR-460 |
| `startArrowhead`, `endArrowhead` | arrow, line | Optional: null, `arrow`, `bar`, `dot`, `triangle`, `triangle_outline`, `diamond_outline` (FR-263). Default: none at the start, `arrow` at the end of an arrow. | FR-088, FR-263 |

Never allowed: the types `image`, `freedraw`, `frame`, `magicframe`, `embeddable`, `iframe`, and the fields `link`, `customData`, `version`, `versionNonce`, `isDeleted`, `boundElements`, `containerId`, `groupIds`, `frameId` (NFR-014). The Server adds the mark (IMPS-101).

Example (`.run/draw.json`):

```json
[
  {"id": "pc", "type": "rectangle", "x": 0, "y": 0, "width": 140, "height": 70, "label": {"text": "PC"}},
  {"id": "router", "type": "diamond", "x": 240, "y": -10, "width": 120, "height": 90, "label": {"text": "Router"}},
  {"id": "srv", "type": "rectangle", "x": 460, "y": 0, "width": 140, "height": 70, "label": {"text": "Server"}, "backgroundColor": "#d0ebff", "fillStyle": "solid"},
  {"id": "a1", "type": "arrow", "x": 140, "y": 35, "points": [[0, 0], [100, 0]], "start": {"id": "pc"}, "end": {"id": "router"}},
  {"id": "a2", "type": "arrow", "x": 360, "y": 35, "points": [[0, 0], [100, 0]], "start": {"id": "router"}, "end": {"id": "srv"}, "label": {"text": "LAN"}}
]
```

#### 5.10.2 Change (`edit`)

The `edit` body is `{changes: [Change, ...]}`, with 1 to 200 Changes. A Change is a JSON object with `id` (an Item on the Board) and at least one other field. One ID appears at most once. Or the body is `{figure, change}` (FR-261): `change` has at least one of `dx`, `dy`, `strokeColor`, `backgroundColor`, and `fillStyle`, and goes to every Item of the figure that can take it; a label moves with its shape.

| Field | Rule | traces |
| ----- | ---- | ------ |
| `x`, `y` | New place (Board coordinates), -100000 to 100000. Not with `dx`/`dy`. Not for the text of a shape or an arrow: move the shape (`InvalidChanges` names it in `container`). | FR-486 |
| `dx`, `dy` | Move by this many px, -100000 to 100000. Not with `x`/`y`. | FR-486 |
| `width`, `height` | New size, 1 to 20000. Not for `text` (its size follows its words). | FR-486 |
| `angle` | New angle in radians, -6.3 to 6.3. | FR-486 |
| `points` | New points of an arrow or a line, by the rule of 5.10.1 (FR-265). | FR-486, FR-265 |
| `text` | New text, rules as 5.10.1. Only for a Text Item, or a shape or arrow with bound text (its label changes). A shape or arrow without bound text gets an error (`field` = `text`). | FR-486, FR-026 |
| `strokeColor`, `backgroundColor`, `fillStyle`, `strokeWidth`, `strokeStyle`, `roughness`, `opacity`, `fontSize`, `fontFamily`, `textAlign` | As 5.10.1, for the types where 5.10.1 allows them. | FR-486, NFR-009 |

Other fields (also `id` changes, `type`, `link`, `customData`, bindings) are errors. To change a type, the Agent deletes the Item and draws a new one.

#### 5.10.3 Limits

| What | Limit | Error | traces |
| ---- | ----- | ----- | ------ |
| Skeletons in one `draw` | 1 to 500 | `InvalidElements` | FR-088 |
| Changes in one `edit` | 1 to 200; with `figure`, no limit (FR-629) | `InvalidChanges` | FR-486, FR-629 |
| IDs in one `delete` | 1 to 2000 | `InvalidIds` | FR-100 |
| Items in one `delete` without `confirm` | 20 | `ConfirmNeeded` (FR-101) | FR-101 |
| Mermaid source | 1 to 20000 characters | `InvalidSource` | FR-470 |
| Elements in a Job result | 5000 | `JobFailed` | FR-629 |
| Control API body | 1 MB (as before) | `TooLarge` | FR-274 |
| Operations kept for `undo` | `undoDepth` (default 20) | the oldest is removed | FR-505 |
| Mermaid Job time | 2 x `jobTimeoutMs` | `JobTimeout` | FR-096 |

#### 5.10.4 Rule: the Origin

1. If `draw` or `mermaid` has `at`: the Origin is `at`.
2. Else, if the Board has no Items: (100, 100).
3. Else: x = the x of the Answer Board Point for this Board (5.5 steps 4 and 5: the anchor x - `answerIndentPx`), y = the bottom of the lowest Item + 40. So the drawing starts below everything and covers nothing.

For `draw`, the Leader adds the Origin to each Skeleton `x, y`. For `mermaid`, the Leader moves the whole drawing so that its top left corner is at the Origin. The reply has the box of the drawing (`x, y, width, height`).

#### 5.10.5 Client commands

| Command | Input | Request | traces |
| ------- | ----- | ------- | ------ |
| `client.js draw [--file PATH] [--at X,Y]` | A JSON list of Skeletons, or `{"elements": [...]}`, from PATH or standard input (UTF-8, byte order mark removed). | `POST /v1/boards/<id>/draw {elements, at?}` | FR-109 |
| `client.js mermaid [--file PATH] [--at X,Y]` | Mermaid source text (one line break at the end removed). | `POST /v1/boards/<id>/mermaid {source, at?}` | FR-109 |
| `client.js edit [--file PATH]` | A JSON list of Changes, or `{"changes": [...]}`. | `POST /v1/boards/<id>/edit {changes}` | FR-109 |
| `client.js delete ID [ID ...] [--confirm]` | IDs as arguments. | `POST /v1/boards/<id>/delete {ids, confirm?}` | FR-109 |
| `client.js delete --all [--confirm]` | - | `POST /v1/boards/<id>/delete {all: true, confirm?}` | FR-109 |
| `client.js undo [--force]` | - | `POST /v1/boards/<id>/undo {force?}` | FR-109 |

The client waits for the reply of `draw`, `edit`, and `mermaid` up to 65 s (two tries of a Mermaid Job with the default `jobTimeoutMs`, plus 5 s; `--timeout-ms N` changes it) and then prints `ClientError`.

Every `client.js` command takes `--board ID` (default `default`), which gives `<id>` in the request paths; `watch` also takes `--as` and `--session`; `--log` stays for `wait` only.

#### 5.10.6 What the Agent does with the replies (Skill)

| Reply | What the Agent does | traces |
| ----- | ------------------- | ------ |
| `ConfirmNeeded` | Says the `count` in the Claude Code chat, asks the user, and repeats with `--confirm` only after a yes there (FR-112). | FR-101, FR-647 |
| `UnknownItem` | Runs `board`, finds the right IDs, and tries once more. | FR-487, FR-499 |
| `ItemBusy` | Waits until the Person stops typing (the next Send), then tries once more. | FR-488, FR-501 |
| `UndoConflict` | Takes a Screenshot, tells the user which Items a Person changed, and runs `undo --force` only after the user agrees. | FR-104 |
| `MermaidError` | Fixes the Mermaid source from the message and tries once more; then writes the error as an Answer. | FR-479 |
| `MermaidUnsupported` | Draws the diagram with `draw`, or tells the Person that this Mermaid type works only as a picture (L-7). | FR-483 |
| `NoPage`, `JobTimeout`, `JobFailed` | As for `shot` (ask the user to open or reload the page). | FR-406, FR-455, FR-485 |

---

### 5.11 MCP tools and the plugin (0.6.0)

From 0.6.0 the Agent uses the MCP tools of this section; the user never types a command (R-033, R-037). The CLI (`client.js`, `board.js`, `setup.js`) stays for debugging, for tests, and for the board watch. The reasons are in `docs/design-060-mcp-en.md`.

#### 5.11.1 The MCP Server

- `skills/talk-on-board/scripts/mcp.js`, no dependencies, JSON-RPC 2.0 over stdio, one JSON object per line (FR-125 to FR-128). Protocol versions 2025-06-18, 2025-03-26, 2024-11-05.
- It calls the Control API on `127.0.0.1` (port: `--port`, `GRWB_CONTROL_PORT`, or 47831; the Board port for `open_board`: `--board-port`, `GRWB_BOARD_PORT`, or 47830) (FR-130).
- Data Root: `<CLAUDE_PLUGIN_DATA>`; outside a plugin, `GRWB_DATA_DIR` or `debug-board-server/.data` (FR-131). node-forge for LAN mode goes to `<CLAUDE_PLUGIN_DATA>` (`setup.js --forge-dir`).
- Other environment variables: `GRWB_OPEN_BROWSER=0` (no browser; for tests). There is no copy of a 0.5.x board (R-044).
- Libraries (`skills/talk-on-board/scripts/lib/`): `brief.js` (Entity: the chosen fields, JSON for the CLI and text lines for MCP, FR-152), `table.js` (Entity), `mermaid-pick.js` (Entity), `json-schema.js` (Entity), `control-client.js` (Adapter), `mcp-stdio.js` (Adapter). 0.8.0 adds `session-state.js`, `file-rule.js`, `svg-swap.js`, and `tools/*.js` (4.2.5).

#### 5.11.2 Tools

The schema of the inputs is [mcp-tools.schema.json](schema/mcp-tools.schema.json).

| Tool | Input (JSON Schema, short) | Reply | traces |
| ---- | -------------------------- | ----- | ------ |
| `open_board` | `{board, lan?, as?, lineHeight? 1.0-3.0}` | `ok open board=ID title=T pages=N watchers=N names=a,b lan=B lineHeight=X version=V browser=opened|skipped [movedFrom=OLD] [serverVersion=.. pluginVersion=.. restart=needed]`, then the line `watch: <command>` or the field `watching=NAME` (FR-213), and in LAN mode `next:` and `trust:` lines | FR-213, FR-424 |
| `create_board` | `{id, title, lan?, as?}` | as `open_board`, with `created=true` | FR-214, FR-201 |
| `list_boards` | `{archived?}` | one tab-separated row per Board: `id title loaded pages watchers lastUsed` | FR-215 |
| `rename_board` | `{board, id?, title?}` | `ok rename board=NEW title=T [movedFrom=OLD]` | FR-216, FR-206 |
| `archive_board` | `{board}` | `ok archive board=ID` | FR-216, FR-710, FR-711 |
| `restore_board` | `{board}` | `ok restore board=ID` | FR-216 |
| `delete_board` | `{board, confirm}` | `ok delete board=ID` | FR-216, FR-712, FR-713 |
| `close_board` | `{board?}` | `ok close board=ID wasLoaded=B serverStopped=B` | FR-178 |
| `read_status` | `{board?}` | `state=running|unloaded board=ID title=T version= lan= pageCount= watchers=N names= queueLength= unsent= itemCount= undoCount= signal= [pluginVersion= restart=needed]` | FR-726, FR-775 |
| `read_messages` | `{atMs?, page?, full?, board?}` | 5.11.4; `sends=N [lost=M]` (FR-240); `msg ID to=a,b "text"` when an Address exists | FR-757, FR-762, FR-388, FR-390 |
| `read_board` | `{fields?, near?, region?, byClaude?, type?, answers?, limit? 1-200, textMax? 0-500, figure?, page?, board?}` | 5.11.4; `shown` is the number of rows sent; a page past the end is `InvalidPage`; `textMax: 0` sends whole texts (FR-310); `figure` (FR-313) | FR-256, FR-258, FR-313, FR-389 |
| `find_cell` | `{x, y, board?}` | `ok cell=PREFIX-rRcC table=PREFIX row=R col=C filled=B box=X,Y,W,H` or `ok cell=none` | FR-185, FR-603 |
| `write_answer` | `{text 1-2000, at?, board?}` | `ok say ids=ID[,ID] at=X,Y [moved=true requested=X,Y] [replaced=N]` or `queued say pages=0` | FR-120, FR-133 |
| `show_activity` | `{state, board?}` | `ok signal=STATE` | FR-418 |
| `draw_mermaid` | `{source?, or file? with block? or heading?; stripStyles? (default true), style? ("clean"), at?, board?}` | `ok op=N kind=mermaid figure=fig-N n=N box=X,Y,W,H [image=true] ids=... [stripped=N] [dropped=N] [replaced=N]` | FR-137, FR-138, FR-139, FR-264 |
| `draw_table` | `{rows? (1-40 x 1-10), or file? with block; header?, title?, colWidths?, color?, prefix?, at?, board?}` | `ok op=N kind=table figure=fig-N n=N box=... prefix=P [replaced=N]` | FR-134, FR-135, FR-137 |
| `draw_skeletons` | `{elements 1-500, or file? with block? or heading?; at?, board?}` | `ok op=N kind=draw figure=fig-N n=N box=... ids=...` | FR-262 |
| `edit_items` | `{changes 1-200}` or `{set: "ID,ID", color?, bg?, text?, dx?, dy?}` or `{figure, color?, bg?, dx?, dy?}`; `board?` | `ok op=N kind=edit ids=N [tableResizeSkipped=REASON]` | FR-261, FR-311 |
| `delete_items` | `{ids?, or figure?, or all: true; confirm?, board?}` | `ok op=N kind=delete count=N [asked=N] [withLabels=K]` | FR-100, FR-101, FR-261 |
| `undo_operation` | `{force?, board?}` | `ok undo op=N kind=K restored=N` | FR-103, FR-104 |
| `take_screenshot` | `{focusId?, region?, scale? 0.1-1 (default 0.5), as? image or path, board?}` | an image and `ok shot size=WxH`, or `ok shot path=...` | FR-256, FR-257, FR-123 |
| `save_excalidraw` | `{folder, board?}` | `ok save path=...` | FR-272, FR-273 |
| `load_excalidraw` | `{file, at?, board?}` | `ok op=N kind=load figure=fig-N n=N box=... [dropped=N]` | FR-272, FR-274 |
| `export_png` | `{folder, region?, figure?, exclude?, scale? 1-4, board?}` | `ok export path=... size=WxH` | FR-272, FR-275, FR-825 |
| `export_svg` | `{folder, region?, figure?, exclude?, board?}` | `ok export path=... svg_original=N png_kept=M`, and a line for each picture that stayed PNG | FR-272, FR-275 |
| `import_png` | `{file, at?, board?}` | `ok op=N kind=import figure=fig-N box=...` | FR-272, FR-832 |
| `import_svg` | `{file, at?, board?}` | `ok op=N kind=import figure=fig-N box=...` | FR-272, FR-278 |

The limit of 120 characters for a tool description (SC-188) does not count the sentences which FR-132, FR-147, and FR-552 require; the limit of `tools/list` (NFR-018) counts the sentences.

Each write reply stays within 300 characters (`write_answer`, `undo_operation`: 200; `show_activity`, `close_board`: 100): `ids=` lists as many IDs as fit, then `+N` for the rest (NFR-015). Colors are names from a closed list: `blue` (`#1971c2`, light `#d0ebff`), `red` (`#e03131`, `#ffc9c9`), `green` (`#2f9e44`, `#b2f2bb`), `orange` (`#f08c00`, `#ffec99`), `gray` (`#868e96`, `#e9ecef`), `black` (`#1e1e1e`, `#e9ecef`); `bg` also takes `none`.

`draw_table` layout: lines, not boxes. Column width = the widest estimated cell (0.6 x 20 px per ASCII character, 20 px per other character, plus 20 px on each side; 60 to 400 px); a longer text gets line breaks at the estimated width (FR-184). Row height = the line count x 25 px plus 20 px above and below. Elements, in order: the title `<prefix>-title` (if any), the header fill `<prefix>-head` (with a header), the horizontal lines `<prefix>-h0` to `-hR`, the vertical lines `<prefix>-v0` to `-vC`, then one free left-aligned text `<prefix>-r<row>c<col>` per non-empty cell. Outer lines and the line under the header: 4 px; inner lines: 2 px. Without `prefix`, the first `tN` that no Item uses. One `draw` Operation, so one `undo_operation` takes the table back. Tables drawn before this version keep their rectangles; nothing converts them. A framework frame is not a `draw_table` table: `frame.js` draws it, without an outer frame (R-209).

The names in `names=`, `watching=`, and `to=` are Board text (FR-143, FR-958): a plain word of `A-Za-z0-9_.:-` stands as the word, and any other name stands as a JSON string, for example `names=wb-main,"a=b"`.

Every tool reply of one Board ends with the line `unread=N` when N > 0 (FR-221).

#### 5.11.3 Mermaid from files

- `file` must end in `.md`, `.markdown`, or `.mmd`, and be at most 2 MB. It must be an absolute path, and a link counts by its real file (FR-137). A `.mmd` file is the whole source. In a `.md` file, `block` picks the Nth fenced block with the info string `mermaid`; `heading` picks the first such block after the first heading that contains the text, before the next heading of the same or a higher level (FR-139).
- `stripStyles` (default true) takes out `%%{...}%%`, `:::name`, and the statements that start with `classDef`, `class`, `cssClass`, `style`, `linkStyle`, or `click`; a class block `class Name { members }` becomes `Name : member` lines (FR-138). The Board Server still checks the result with FR-093a.
- `draw_table` with `file` reads the Nth Markdown pipe table (a header row, a separator row, then rows) outside fenced blocks; `\|` is a literal bar; backticks and `**` are removed; `<br>` is a line break.
- The not-equal sign (U+2260) becomes `!=` in every text that goes to the Board (FR-133).

#### 5.11.4 Text replies

- `read_messages`: line 1 `sent atMs=N messages=N changes=N untrusted=true`; then `msg ID [to=a,b] "text"` (a JSON string, cut at 500 characters with `...(+N)`); then `chg KIND TYPE ID` (KIND is `added`, `edited`, `deleted`, or the `what` of a change joined with `+`) with `by=(dx,dy)`, `text=".."` and `old=".."` (cut at 80) for an edited text, `fields=..` for a restyle, `at=(x,y) size=WxH` for an added item, `byClaude`, and `shot=yes` for a drawing to look at. Budget 3000 characters.
- `read_board`: line 1 `items=N matched=N shown=N [filter=..] untrusted=true`, line 2 the field names, then one tab-separated row per Item; tabs and line breaks in text become spaces, `text` is cut at `textMax` with `...`, numbers are rounded to 0.1. Fields are the Item fields of 4.4. Answers are left out unless `answers=true`; `near` keeps Items whose center is within 600 px of the center of that Item. Budget 4000 characters.
- `read_board`: `near` and `region` both filter when both are given; `shown` is the number of rows in this reply (FR-259). `read_messages`: a cut text ends with `(+N)` and the reply adds `next: read_messages full=<msg ID>` (FR-310). The replies of `draw_*` and `write_answer` may add `overlaps=N ids=...` (FR-309).
- A longer reply ends with `more=N page=P` (NFR-015). The CLI prints the same chosen fields as JSON (`sent --brief`, `board --fields`; FR-152).

#### 5.11.5 Errors

Every error is a tool result with `isError: true` and two lines: `CODE key=value ...` (`index`, `field`, `ids`, `count`, and the first 200 characters of `message`) and `next: what to do` (FR-140). Codes: the Control API codes of 5.7 (also `JobTimeout` when the Control API gives no reply within 65 s), and `NoServer` (nothing listens on the port), `InvalidArguments` (the first wrong field, FR-141), `NoSent`, `NotFound` (no such file), `RunningInOtherMode`, `LanSetupFailed`, `UnknownTool`, `Internal`.

#### 5.11.6 The plugin

| File | Content |
| ---- | ------- |
| `.claude-plugin/plugin.json` | `name` `gr-whiteboard`, `version` (= `debug-board-server/package.json`), description, author, repository, license, keywords. |
| `.claude-plugin/marketplace.json` | Marketplace `goodrelax` with the one plugin `gr-whiteboard`, `source` `./`. |
| `.mcp.json` | The MCP Server `board-control`: `node ${CLAUDE_PLUGIN_ROOT}/skills/talk-on-board/scripts/mcp.js`. |
| `hooks/hooks.json` | The PostToolUse hook of FR-222. |

- Install (after a yes in the chat): `claude plugin marketplace add GoodRelax/gr-whiteboard`, then `claude plugin install gr-whiteboard@goodrelax --scope user`, then `/reload-plugins`. Update: `claude plugin marketplace update goodrelax`, `claude plugin update gr-whiteboard@goodrelax`. Remove: `claude plugin uninstall gr-whiteboard@goodrelax --keep-data` (without `--keep-data` the Board is deleted).
- The board watch: the skill starts the `watch:` line of the `open_board` reply with the Monitor tool.
- In LAN mode, `hello` (5.2) has `join` (one entry per LAN address with the Board URL, IMPS-206), and the Page shows "Join from another device" with a QR code of each URL (FR-154; `qrcode-generator` 2.0.4 from esm.sh, MIT).

### 5.12 Natural Language Implementation Specification

Each sentence names a component of 4.2 as the subject. The table has a fourth column, Basis, in addition to the three columns of ANMS Chapter 5, because the rows came from the requirements and keep the ruling IDs and the ADR IDs of the requirements. "Skill" without a name is the Skill `talk-on-board`.

#### 5.12.1 Start and stop

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-1 | When `board.js start` runs and no Server answers on the control port, `board.js` shall start `server.js` in the background. | FR-001 | — |
| IMPS-2 | When `board.js start` runs and no Server answers on the control port and `board.js` has started `server.js`, `board.js` shall wait until the Server is Ready. | FR-374 | — |
| IMPS-3 | If `board.js start` runs and a Server in the other mode (LAN or not) is running, then `board.js` shall print error `RunningInOtherMode`. | FR-003 | — |
| IMPS-4 | When the Server receives `POST /v1/stop`, the Server shall reply 202. | FR-006 | — |
| IMPS-5 | When the Server receives `POST /v1/stop`, the Server shall reject the waiting Jobs of every Board with `Stopping`. | FR-377 | — |
| IMPS-6 | When the Server receives `POST /v1/stop`, the Server shall send `bye {reason: "stopped"}` to every Page. | FR-006 | — |
| IMPS-7 | When the Server receives `POST /v1/stop`, the Server shall save every Loaded Board. | FR-379 | — |
| IMPS-8 | When the Server has received `POST /v1/stop` and has saved every Loaded Board, the Server shall send `ServerStopped`. | FR-380 | — |
| IMPS-9 | When the Server has received `POST /v1/stop` and has sent `ServerStopped`, the Server shall end every watch stream. | FR-006 | — |
| IMPS-10 | When the Server has received `POST /v1/stop` and has ended every watch stream, the Server shall close the ports of the Server. | FR-006 | — |
| IMPS-11 | When the Server has received `POST /v1/stop` and has closed the ports of the Server, the Server shall exit with code 0. | FR-006 | — |
| IMPS-12 | If a port is in use, then the Server shall send `ServerFailed` with reason `PortInUse`. | FR-008 | — |
| IMPS-13 | If a port is in use and the Server has sent `ServerFailed` with reason `PortInUse`, then the Server shall exit with code 4. | FR-008 | — |
| IMPS-14 | If a setting is not valid (5.1), then the Server shall send `ServerFailed` with reason `InvalidConfig`. | FR-009 | — |
| IMPS-15 | If a setting is not valid (5.1) and the Server has sent `ServerFailed` with reason `InvalidConfig`, then the Server shall exit with code 2. | FR-009 | — |
| IMPS-16 | If a Text Item or Drawing first appears after the start but was last changed more than 30 s before the Server started, then the Server shall treat the Text Item or Drawing as old. | FR-386 | ADR-26 |

#### 5.12.2 Finding Messages

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-17 | While the Server is Ready, the Server shall check the Board every `tickMs`. | FR-011, FR-012, NFR-001 | — |
| IMPS-18 | The Server shall drop a second report of the same Element version without a notice. | FR-314 | R-267, R-270 |

#### 5.12.3 Keeping Pages in step

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-19 | When a Page sends Elements that change the Board, the Server shall send those Elements to every other Page. | FR-020 | — |
| IMPS-20 | When the Server gets an Element that the Server already has, the Server shall keep the one with the higher `version`; for the same `version`, the one with the lower `versionNonce`. Excalidraw uses the same rule. | FR-020 | — |
| IMPS-21 | When a Page connects, the Server shall send the whole Board to the Page. | FR-022 | — |
| IMPS-22 | When a Page connects, the Server shall tell the Page whether the Page is the Leader. | FR-173 | — |
| IMPS-23 | When the Board changes on a Page, the Page shall send the changed Elements to the Server within 150 ms. | FR-020 | — |
| IMPS-24 | If the Board changes on a Page and sending the changed Elements to the Server failed, then the Page shall send the changed Elements to the Server again after 1 s. | FR-020 | — |
| IMPS-25 | When the event stream of a Page is closed for good (`readyState` CLOSED), or no message (also `ping`) came for 50 s, the Page shall open a new stream at `/b/<id>/api/stream`, at most once per 5 s, also while the Board of the Page is a Stopped Board (IMPS-325). | FR-022, FR-748 | — |
| IMPS-26 | The Server shall send a `ping` event every 20 s. | FR-748 | — |
| IMPS-27 | If an Element from a Page has no string `id` (1 to 64 characters), no string `type`, no integer `version`, or no number `versionNonce`, then the Server shall ignore that Element. | FR-020 | — |

#### 5.12.4 Answers

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-28 | When the Server receives `POST /v1/boards/<id>/say` with a valid body, the Server shall add an Answer Job. | FR-396 | — |
| IMPS-29 | When the Server has added an Answer Job and the Leader finishes the Answer Job within 8 s, the Server shall reply 200 with the Element IDs and the Board Point. | FR-396 | — |
| IMPS-30 | When the Server has added an Answer Job and the Leader does not finish the Answer Job within 8 s, the Server shall reply 202 with `queued: true`, and the Answer Job stays in the queue. | FR-397 | — |
| IMPS-31 | If the text is missing, blank, or longer than `maxTextChars`, or `at` is not two numbers, or the body is not JSON, then the Server shall reply 400 (`InvalidText`, `InvalidAt`, `InvalidJson`). | FR-026 | — |
| IMPS-32 | If the text is missing, blank, or longer than `maxTextChars`, or `at` is not two numbers, or the body is not JSON, then the Server shall add no Job. | FR-026 | — |
| IMPS-33 | The Server shall give Jobs to the Leader one at a time, in the order in which the Jobs came. | FR-027 | — |
| IMPS-34 | When the Leader gets an Answer Job, the Leader shall wait until the Answer font (Excalifont, and Xiaolai for Chinese and Japanese) is loaded for the text. | FR-396 | — |
| IMPS-35 | When the Leader has an Answer Job and the Answer font is loaded for the text, the Leader shall make one Text Item with `convertToExcalidrawElements` (font size 20, blue `#1971c2`, mark `customData.grwbKind = "answer"`). | FR-399 | — |
| IMPS-36 | When the Leader has made the Text Item of an Answer Job, the Leader shall add the Text Item to the Board of the Leader. | FR-396 | — |
| IMPS-37 | When the Leader has added the Text Item of an Answer Job to the Board of the Leader, the Leader shall send the Text Item to the Server with the Job result. | FR-396 | — |
| IMPS-38 | When the Server receives `POST /v1/boards/<id>/shot` and a Page of the Board is open, the Server shall resolve the area (FR-256, FR-257). | FR-403 | R-247 |
| IMPS-39 | When the Server receives `POST /v1/boards/<id>/shot`, a Page of the Board is open, and the Server has resolved the area, the Leader shall export the area as PNG (at most 2000 px on the long side, white background; `scale` and the edges: FR-118, FR-123). | FR-403 | R-247 |
| IMPS-40 | When the Leader has exported the PNG of a `shot`, the Server shall save the PNG in `shotDir` as `shot-<id>-<ms>.png`. | FR-404 | R-247 |
| IMPS-41 | When the Server has saved the PNG of a `shot`, the Server shall reply with the file path. | FR-405 | R-247 |
| IMPS-42 | If no Page of the Board is open when the Server receives `POST /v1/boards/<id>/shot`, then the Server shall reply 503 `NoPage`. | FR-406 | R-247 |
| IMPS-43 | When `POST /v1/boards/<id>/shot` has `focusId`, the Server shall turn `focusId` into the area of FR-257 or FR-622 before the `shot` Job starts. The Job carries the area as `region` and has no `focusId` (5.2). | FR-257, FR-622, FR-032 | ADR-019 |
| IMPS-44 | If `POST /v1/boards/<id>/shot` has a `focusId` that no Item has, then the Server shall reply 502 `JobFailed` and make no Job. | FR-407 | ADR-019 |
| IMPS-45 | If the Leader does not finish a Job within `jobTimeoutMs`, then the Server shall end the Job with `JobTimeout`. | FR-033 | — |
| IMPS-46 | Each Loaded Board shall have a separate Leader. | FR-396, FR-405, FR-454 | — |
| IMPS-47 | The Leader of a Loaded Board shall be the first Page of the Loaded Board that is on screen (IMPS-52). | FR-396, FR-405, FR-454 | — |
| IMPS-48 | When no Page of a Loaded Board is on screen, the Leader of the Loaded Board shall be the first Page of the Loaded Board. | FR-396, FR-405, FR-454 | — |
| IMPS-49 | When the Leader of a Board leaves, the Server shall make the next Page of the Board the Leader. | FR-396, FR-405, FR-454 | — |
| IMPS-50 | When the Leader of a Board leaves and the Server has made the next Page of the Board the Leader, the Server shall give the running Job to the new Leader again. | FR-396, FR-405, FR-454 | — |
| IMPS-51 | When the Leader changes, the Server shall send `role` to the old and the new Leader. | FR-173 | — |
| IMPS-52 | When a Page is shown or hidden, the Page shall post `/b/<id>/api/visibility`. | FR-396, FR-405, FR-454 | ADR-27 |
| IMPS-53 | When a Page is shown or hidden and the Page has posted `/b/<id>/api/visibility`, the Server shall choose the Leader of the Board of the Page again (IMPS-46). A new Page tells the Server the visibility with `visible` in the stream query. | FR-396, FR-405, FR-454 | ADR-27 |
| IMPS-54 | If a Page does not finish a Job in time, then the Server shall send `JobRetried`. | FR-033 | — |
| IMPS-55 | If a Page does not finish a Job in time, then the Server shall give the Job once to another Page; with no other Page, or after the second try, the Job fails with `JobTimeout`. If the first Page finishes the Job late, the Server refuses the late result (409), and the first Page takes the Answer of the first Page off the Board of the first Page, so the Answer is on the Board once. | FR-415 | — |
| IMPS-56 | When a Page becomes the Leader, the Page shall measure every Answer again with the loaded font. | FR-416 | ADR-28 |
| IMPS-57 | When a Page becomes the Leader and the Page has measured every Answer again, the Page shall make any Answer that is too small as wide and high as the text of the Answer. | FR-416 | ADR-28 |
| IMPS-58 | When the Server receives `GET /v1/boards/<id>/board`, the Server shall reply with all Items and the number of Pages. | FR-036 | — |
| IMPS-59 | When the Server receives `POST /v1/boards/<id>/signal` with `state` `reading`, `working`, `waiting`, or `none`, the Server shall send the `state` to every Page of the Board. New Pages get the `state` with `hello`. A Board has one Signal, and the last writer wins. | FR-418 | — |
| IMPS-60 | If `POST /v1/boards/<id>/signal` has a `state` other than `reading`, `working`, `waiting`, or `none`, then the Server shall reply 400 `InvalidSignal`. | FR-417 | — |
| IMPS-61 | When the Server receives `POST /v1/boards/<id>/signal` with `state` `reading`, `working`, `waiting`, or `none` and has sent the `state` to every Page of the Board, every Page shall show the `state` through the Status mark (FR-226, FR-227). | FR-418 | — |
| IMPS-62 | If the request path or method is not in 5.2 or 5.3, then the Server shall reply 404 `NotFound`. | FR-857 | — |
| IMPS-63 | `open_board` with `lineHeight` (from 1.0 to 3.0, else `InvalidArguments`) shall store the `lineHeight` in `meta.json` of the Board. | FR-424 | R-269, R-271 |
| IMPS-64 | The placement function shall estimate the height of an Answer with the line height of the Board. | FR-254, FR-426 | R-269, R-271 |

#### 5.12.5 Send

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-65 | While automatic sending is off, the Server shall send every Page the number of changes since the Baseline (5.9). The Server does not count text that someone is typing. | FR-428 | — |
| IMPS-66 | When a Person presses Send and the Page has finished the text that someone is typing, the Page shall send the last changes of the Page. | FR-431 | — |
| IMPS-67 | When a Person presses Send and the Page has sent the last changes of the Page, the Page shall post `/b/<id>/api/send`. Addresses: FR-224. | FR-431 | — |
| IMPS-68 | When the Page has posted `/b/<id>/api/send`, the Server shall send one `MessagesSent` with every change since the Baseline (5.9). | FR-431 | — |
| IMPS-69 | When the Page has posted `/b/<id>/api/send` and the Server has sent `MessagesSent`, the Server shall make the Board the new Baseline. | FR-432 | — |
| IMPS-70 | When the Page has posted `/b/<id>/api/send` and the Board has no change since the Baseline, the Server shall send nothing. | FR-433 | — |
| IMPS-71 | If the Page posts `/b/<id>/api/send` for an Unloaded Board, then the Server shall reply 409 `BoardStopped`. | FR-434 | — |
| IMPS-72 | The Server shall keep the Baseline (the Board at the last Send, as summaries) in `baseline.json`, so a restart does not lose unsent changes. | FR-076 | — |
| IMPS-73 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Server shall append the Messages of the `MessageReceived` and `MessageEdited` Events as one Send to `sends.json`. | FR-299 | — |
| IMPS-74 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Server shall add 1 to `sendCount`. | FR-299 | — |
| IMPS-75 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Server shall check the Addresses of the Messages by FR-224. The Events stay unchanged. | FR-299, FR-739 | — |
| IMPS-76 | BoardCore shall fold the moves with the pure function `foldMoves` of `board-diff.js`. | FR-302 | R-256 |
| IMPS-77 | The Baseline summary shall hold `startId` and `endId` for the change `rewired`. | FR-443 | R-256 |

#### 5.12.6 Images

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-78 | When a Page has an image file that the Server does not have, the Page shall post the image file to `/b/<id>/api/files`. | FR-449 | — |
| IMPS-79 | When a Page has posted an image file to `/b/<id>/api/files`, the Server shall send the image file to every other Page as SSE `files`. | FR-449 | — |
| IMPS-80 | When the Server has sent an image file as SSE `files`, every Page shall add the image file to the Board of the Page. | FR-449 | — |
| IMPS-81 | `hello` shall carry every file. | FR-449 | — |
| IMPS-82 | The Server shall save each new file at once as `files/<id>.json`. | FR-452 | — |
| IMPS-83 | When the Server starts, the Server shall load the files, so images come back after a restart. | FR-452 | — |

#### 5.12.7 Drawing by Claude (0.5.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-84 | When the Server receives `POST /v1/boards/<id>/draw` with a valid body (5.10.1), the Server shall add a `draw` Job. | FR-454 | — |
| IMPS-85 | When the Server has received `POST /v1/boards/<id>/draw` with a valid body (5.10.1) and the `draw` Job ends, the Server shall reply 200 with `opId`, the Element IDs, and the box of the drawing. | FR-454 | — |
| IMPS-86 | If no Page is open when the Server receives `POST /v1/boards/<id>/draw`, then the Server shall reply 503 `NoPage`. | FR-455 | — |
| IMPS-87 | If no Page is open when the Server receives `POST /v1/boards/<id>/draw`, then the Server shall add no Job. | FR-455 | — |
| IMPS-88 | If the `draw` body breaks a rule of 5.10.1 (list size, type, field, value, ID), then the Server shall reply 400 `InvalidElements` with `index` and `field` of the first error, or 409 `DuplicateId` when a Skeleton ID is already on the Board and not deleted. A Skeleton ID of a deleted Element is free again: the Job carries `reused` (`{id: version}` of the deleted Elements). | FR-088 | — |
| IMPS-89 | If the `draw` body breaks a rule of 5.10.1 (list size, type, field, value, ID), then the Server shall add no Job. | FR-088 | — |
| IMPS-90 | The Server shall choose the Origin of a `draw` or `mermaid` Job by the rule in 5.10.4 (`at` if given; else below the lowest Item). | FR-089 | — |
| IMPS-91 | The Leader shall add the Origin of a `draw` or `mermaid` Job to every Skeleton coordinate. | FR-089 | — |
| IMPS-92 | When the Leader gets a `draw` Job, the Leader shall load the fonts for all text of the `draw` Job (as IMPS-34). | FR-454 | — |
| IMPS-93 | When the Leader has loaded the fonts for a `draw` Job, the Leader shall make the Elements with `convertToExcalidrawElements` (keeping the Skeleton IDs). | FR-454 | — |
| IMPS-94 | When the Leader has made the Elements of a `draw` Job, the Leader shall bind each arrow end that names an ID (in the same list or on the Board) to the shape with the named ID. | FR-460 | — |
| IMPS-95 | When the Leader gets a `draw` Job, the Leader shall use blue `#1971c2` where a Skeleton has no `strokeColor`. | FR-461 | — |
| IMPS-96 | When the Leader has made the Elements of a `draw` Job, the Leader shall add the mark of IMPS-101. | FR-469 | — |
| IMPS-97 | When the Leader has added the mark of IMPS-101 to the Elements of a `draw` Job, the Leader shall add the Elements to the Board of the Leader. | FR-454 | — |
| IMPS-98 | When the Leader has added the Elements of a `draw` Job to the Board of the Leader, the Leader shall send the Elements to the Server with the Job result. A Board shape that gets a new arrow end comes back in the result with the new `boundElements` of the Board shape. | FR-454 | — |
| IMPS-99 | An Element that takes the ID of a deleted Element shall get a `version` above the `version` of the deleted Element (from the Board of the Leader and `reused`, FR-088). | FR-088 | — |
| IMPS-100 | The Server shall refuse a lower `version` of an Element that takes the ID of a deleted Element with 502 `JobFailed`. | FR-088 | — |
| IMPS-101 | Every Element that `draw` or `mermaid` makes (shapes, the text of the shapes, arrows, lines, images) shall carry `customData.grwbKind = "claudeItem"`. | FR-469 | — |
| IMPS-102 | When the Server receives `POST /v1/boards/<id>/mermaid` with `source` of 1 to 20000 characters that is not blank, the Server shall add a `mermaid` Job. | FR-470 | — |
| IMPS-103 | When the Server receives `POST /v1/boards/<id>/mermaid` with `source` of 1 to 20000 characters that is not blank, the Server shall reply as IMPS-84 (also 503 `NoPage`). Other `source` values get 400 `InvalidSource`. | FR-470 | — |
| IMPS-104 | If the first statement of `source` (statements end at a newline, `;`, `{`, or `}`; blank lines and `%%` comments do not count) does not start with `graph`, `flowchart`, `sequenceDiagram`, `classDiagram`, `stateDiagram`, `stateDiagram-v2`, `erDiagram`, or `pie`, or `source` contains `%%{` or `:::` (the short form that puts a class on a node), or a later statement starts with `classDef`, `class`, `cssClass`, `style`, `linkStyle`, or `click` (any letter case), then the Server shall reply 400 `InvalidSource` with the reason. | FR-093a | R-022 |
| IMPS-105 | If the first statement of `source` (statements end at a newline, `;`, `{`, or `}`; blank lines and `%%` comments do not count) does not start with `graph`, `flowchart`, `sequenceDiagram`, `classDiagram`, `stateDiagram`, `stateDiagram-v2`, `erDiagram`, or `pie`, or `source` contains `%%{` or `:::` (the short form that puts a class on a node), or a later statement starts with `classDef`, `class`, `cssClass`, `style`, `linkStyle`, or `click` (any letter case), then the Server shall add no Job. | FR-093a | R-022 |
| IMPS-106 | When the Leader gets a `mermaid` Job, the Leader shall load `@excalidraw/mermaid-to-excalidraw` (NFR-009) once, at the first `mermaid` Job. | FR-470 | — |
| IMPS-107 | When the Leader gets a `mermaid` Job and `@excalidraw/mermaid-to-excalidraw` is loaded, the Leader shall call `parseMermaidToExcalidraw(source, {securityLevel: "strict", themeVariables: {fontSize: "20px", fontFamily}, fontFamily, maxTextSize: 20000})` (`fontFamily`: IMPS-162). | FR-470 | — |
| IMPS-108 | When the Leader has called `parseMermaidToExcalidraw` for a `mermaid` Job, the Leader shall make the Elements (line breaks and colors: IMPS-162, FR-116) with `convertToExcalidrawElements` (new IDs). | FR-470 | — |
| IMPS-109 | When the Leader has made the Elements of a `mermaid` Job, the Leader shall set `link` to null on every Element. | NFR-28 | — |
| IMPS-110 | When the Leader has made the Elements of a `mermaid` Job, the Leader shall move the drawing so that the top left corner of the drawing is at the Origin. | FR-475 | — |
| IMPS-111 | When the Leader has made the Elements of a `mermaid` Job, the Leader shall add the mark of IMPS-101. | FR-469 | — |
| IMPS-112 | When the Leader has added the mark of IMPS-101 to the Elements of a `mermaid` Job, the Leader shall add the Elements to the Board of the Leader. | FR-470 | — |
| IMPS-113 | When the Leader has added the Elements of a `mermaid` Job to the Board of the Leader, the Leader shall send the Elements to the Server with the Job result. | FR-470 | — |
| IMPS-114 | If Mermaid cannot read the source, then the `mermaid` Job shall fail with `MermaidError` (422) and the first 300 characters of the Mermaid message. | FR-479 | — |
| IMPS-115 | If the package gives a picture (an SVG image) instead of shapes, then the Leader shall draw the SVG on a canvas. | FR-095 | ADR-33, R-025 |
| IMPS-116 | If the package gives a picture (an SVG image) instead of shapes and the Leader has drawn the SVG on a canvas, then the Leader shall make a PNG image file of the SVG (at most 2000 px on the long side). | FR-095 | ADR-33, R-025 |
| IMPS-117 | If the package gives a picture (an SVG image) instead of shapes and the Leader has made the PNG image file, then the Leader shall place the PNG image file as one image Element. | FR-095 | ADR-33, R-025 |
| IMPS-118 | If the package gives a picture (an SVG image) instead of shapes, then the Server shall check the PNG image file as FR-083. | FR-083, FR-095 | ADR-33, R-025 |
| IMPS-119 | If the browser cannot make the PNG, then the Job shall fail with `MermaidUnsupported` (422). | FR-483 | ADR-33, R-025 |
| IMPS-120 | When the Server receives `POST /v1/boards/<id>/edit` with a valid list of changes (5.10.2), the Server shall add an `edit` Job. | FR-484 | — |
| IMPS-121 | When the Server has received `POST /v1/boards/<id>/edit` with a valid list of changes (5.10.2) and the `edit` Job ends, the Server shall reply 200 with `opId` and the changed IDs. | FR-484 | — |
| IMPS-122 | If no Page is open when the Server receives `POST /v1/boards/<id>/edit`, then the Server shall reply 503 `NoPage`. | FR-485 | — |
| IMPS-123 | If a change of `POST /v1/boards/<id>/edit` is not valid, then the Server shall reply 400 `InvalidChanges` (`index`, `field`). | FR-486 | — |
| IMPS-124 | If an ID of `POST /v1/boards/<id>/edit` is not on the Board, then the Server shall reply 409 `UnknownItem` with the IDs. | FR-487 | — |
| IMPS-125 | If a Person is typing in an Item that `POST /v1/boards/<id>/edit` lists, then the Server shall reply 409 `ItemBusy`. | FR-488 | — |
| IMPS-126 | If a change of `POST /v1/boards/<id>/edit` is not valid, an ID is not on the Board, or a Person is typing in a listed Item, then the Server shall add no Job. | FR-486, FR-487, FR-488 | — |
| IMPS-127 | When the Leader gets an `edit` Job, the Leader shall change each listed Element with `newElementWith`. | FR-484 | — |
| IMPS-128 | When the `text` of an Element of an `edit` Job changes, the Leader shall measure the text again (fonts as IMPS-34). | FR-484 | — |
| IMPS-129 | When the `text` of an Element of an `edit` Job changes, the Leader shall keep text in a shape centered in the shape. | FR-491 | — |
| IMPS-130 | When a shape of an `edit` Job moves or changes size, the text of the shape shall move with the shape, as when a Person drags the shape. | FR-492 | — |
| IMPS-131 | When a shape of an `edit` Job moves or changes size, the arrows bound to the shape shall follow the shape, as when a Person drags the shape. | FR-493 | — |
| IMPS-132 | When an `edit` Job ends, the Server shall take from the result only the listed Elements, the bound text of the listed Elements, and the arrows bound to the listed Elements. | FR-099 | — |
| IMPS-133 | When an `edit` Job ends, the Server shall ignore every other Element of the result. | FR-099 | — |
| IMPS-134 | The mark of an Element shall stay as the mark was (an `edit` does not turn a Person's Item into a Claude Item). | FR-495 | — |
| IMPS-135 | When the Server receives `POST /v1/boards/<id>/delete` with `ids` (1 to 2000 IDs) or `all: true`, the Server, not a Page, shall delete every listed Item and the text bound to the Item (`isDeleted: true`, `version` + 1, a new `versionNonce`, `updated` now). A `delete` needs no Page. | FR-100 | — |
| IMPS-136 | When the Server receives `POST /v1/boards/<id>/delete` with `ids` (1 to 2000 IDs) or `all: true`, the Server shall remove the deleted IDs from the bindings of other Elements. | FR-100 | — |
| IMPS-137 | When the Server has deleted the Items of a `delete` and has removed the deleted IDs from the bindings, the Server shall send the changed Elements to every Page. | FR-497 | — |
| IMPS-138 | When the Server has sent the changed Elements of a `delete` to every Page, the Server shall reply 200 with `opId`, `ids`, and `count`. | FR-498 | — |
| IMPS-139 | If an ID of a `delete` is not on the Board, then the Server shall reply 409 `UnknownItem`. | FR-499 | — |
| IMPS-140 | If a Person is typing in an Item that a `delete` lists, then the Server shall reply 409 `ItemBusy`. | FR-501 | — |
| IMPS-141 | When the Server receives `POST /v1/boards/<id>/delete` with `all: true`, the Server shall delete every Item except the Items that a Person is typing in. | FR-503 | — |
| IMPS-142 | If a `delete` would delete more than 20 Items (bound text does not count; every line, the header fill, and every cell text of a table counts as one Item) and the body has no `confirm: true`, then the Server shall reply 409 `ConfirmNeeded` with `count`. `figure`: FR-261. | FR-101 | R-016 (2026-10-31), R-205 |
| IMPS-143 | When the Server applies an Operation to the Board, the Server shall first write a Snapshot file `snapshots/<opId>.json` (5.4) with the whole Board as the Board is before the Operation, and the list of Elements that the Operation changes with the new `version` of each Element. | FR-102 | — |
| IMPS-144 | The Server shall remove the Snapshot files of Operations older than the last `undoDepth` Operations. | FR-505 | — |
| IMPS-145 | When the Server receives `POST /v1/boards/<id>/undo`, the Server shall take back the last Operation that the Server has not yet undone: each Element that the Operation changed gets the state of the Element from the Snapshot (an Element that the Operation added becomes deleted), with `version` = current `version` + 1 and a new `versionNonce`. An Element that comes back keeps the `updated` of the Element from the Snapshot; an Element that the Operation added gets `updated` now. | FR-103 | ADR-34 |
| IMPS-146 | When the Server receives `POST /v1/boards/<id>/undo` and has taken back the last Operation, the Server shall send the Elements of the Operation to every Page. | FR-507 | ADR-34 |
| IMPS-147 | When the Server receives `POST /v1/boards/<id>/undo` and has taken back the last Operation, the Server shall remove the Operation and the Snapshot file of the Operation. | FR-103, FR-505 | ADR-34 |
| IMPS-148 | When the Server has removed the Operation and the Snapshot file of an `undo`, the Server shall reply 200 with `opId`, `kind`, and `restored` (the Items that came back; a bound text counts only when the container of the bound text did not come back too). | FR-509 | ADR-34 |
| IMPS-149 | If no Operation is left when the Server receives `POST /v1/boards/<id>/undo`, then the Server shall reply 409 `NothingToUndo`. An `undo` needs no Page. | FR-510 | ADR-34 |
| IMPS-150 | If an Element of the last Operation changed after the Operation (the `version` of the Element differs from the `version` in the Snapshot list), and the body has no `force: true`, then the Server shall reply 409 `UndoConflict` with the IDs of the changed Elements. | FR-104 | ADR-35 |
| IMPS-151 | When the Server starts, the Server shall read the Snapshot files. | FR-513 | R-023 |
| IMPS-152 | When the Server starts and has read the Snapshot files, the Server shall keep the Operations of the Snapshot files for `undo`. | FR-513 | R-023 |
| IMPS-153 | When the Server starts, the Server shall give the next Operation the next `opId` (the largest `opId` + 1, counting the opIds of undone Operations, which `snapshots/last-op-id.json` keeps). | FR-513 | R-023 |
| IMPS-154 | If the Server cannot read a Snapshot file, then the Server shall rename the Snapshot file to `<name>.broken-<ms>`, with `BoardWarning`. | FR-516 | R-023 |
| IMPS-155 | If the Server cannot write the Snapshot file of a `draw`, `edit`, or `mermaid` Job, then the Page that wrote the Elements shall take the Elements off again (as IMPS-54). | FR-106 | ADR-36 |
| IMPS-156 | If the Server cannot write a Snapshot file, then the Server shall end the Operation with 500 `SnapshotFailed`. | FR-517 | ADR-36 |
| IMPS-157 | Each Item of `GET /v1/boards/<id>/board` shall also have `byClaude`, `angle`, `strokeColor`, `backgroundColor`, and, for arrows and lines, `startId` and `endId` (the bound shapes, or null). | FR-108 | ADR-37 |
| IMPS-158 | When a command of `client.js` runs, `client.js` shall post the text to the Control API. | FR-109 | — |
| IMPS-159 | When a command of `client.js` ends, `client.js` shall exit with code 0 for HTTP 2xx and with code 1 otherwise. | FR-109 | — |
| IMPS-160 | If the input is not JSON where JSON is needed, then the client shall print `InvalidJson`. | FR-519 | — |
| IMPS-161 | If the input is not JSON where JSON is needed and the client has printed `InvalidJson`, then the client shall exit with code 1 without a request. | FR-520 | — |
| IMPS-162 | When the Leader gets a `mermaid` Job, the Leader shall load the fonts of the Board (Excalifont, and Xiaolai for Chinese and Japanese characters) for the characters of the source. | FR-470 | ADR-38 |
| IMPS-163 | When the Leader gets a `mermaid` Job and has loaded the fonts of the Board, the Leader shall let Mermaid measure the labels with the fonts of the Board (`fontFamily` "Excalifont, Xiaolai, sans-serif"). | FR-470 | ADR-38 |
| IMPS-164 | When the Leader gets a `mermaid` Job, the Leader shall change each `<br>` and `<br/>` in a label or text into a line break. | FR-522 | ADR-38 |
| IMPS-165 | When the Leader makes the Elements of a `mermaid` Job, the Leader shall change the default black of lines, shapes, and text (`#000`, `#000000`, `black`, `#1e1e1e`, or no color) to Claude's blue `#1971c2`. Other colors and the picture of a pie stay unchanged. | FR-116 | R-027 |
| IMPS-166 | When the Leader takes a Screenshot of one Item, the Leader shall load the fonts of the texts. | FR-403 | ADR-40 |
| IMPS-167 | Each arrow and line Item of `GET /v1/boards/<id>/board` shall have `points` (relative to `x` and `y`, rounded to 0.1 px). | FR-119 | ADR-41 |
| IMPS-168 | The `width` and `height` of each arrow and line Item of `GET /v1/boards/<id>/board` shall be the size of the points of the Item. | FR-530 | ADR-41 |
| IMPS-169 | The Leader shall set `width` and `height` of a new arrow or line of a `draw` Job from the points of the new arrow or line. | FR-530 | ADR-41 |
| IMPS-170 | When `say` has `at`, the reply shall have `requested` (the asked place, rounded) and `moved` (true when an Item covered the asked place and the Answer went lower, FR-029). | FR-120 | ADR-42 |
| IMPS-171 | When `POST /v1/boards/<id>/shot` has `scale` (a number greater than 0 and at most 1; default 1), the Leader shall make the PNG `scale` times the size of IMPS-38. | FR-123 | R-032 |
| IMPS-172 | Other values of `scale` shall get 400 `InvalidScale`. | FR-534 | R-032 |
| IMPS-173 | The Skill shall tell the Agent to write `!=` for "not equal". | FR-124 | R-031 |
| IMPS-174 | When a tool other than `open_board`, `create_board`, `list_boards`, `rename_board`, `archive_board`, `restore_board`, or `delete_board` cannot reach the Control API, the tool shall return the error `NoServer` with `next: call open_board to restart the board` (5.5). | FR-540 | — |
| IMPS-175 | The MCP Server shall find the Control API port in the following order: the flag `--port N`, the environment variable `GRWB_CONTROL_PORT`, 47831. | FR-130 | — |
| IMPS-176 | The MCP Server shall find `shotDir` from `GET /v1/status`. | FR-404 | — |
| IMPS-177 | When a text field of a tool call, a Mermaid source, or a Mermaid block read from a file contains the not-equal sign (U+2260), the MCP Server shall replace each not-equal sign with `!=` before the MCP Server sends the text to the Control API. | FR-133 | — |
| IMPS-178 | When `draw_table` gets valid rows (or a valid `file` and `block`), the MCP Server shall make the Skeletons by the line layout of 5.11.2. | FR-134 | — |
| IMPS-179 | When `draw_table` gets valid rows (or a valid `file` and `block`) and the MCP Server has made the Skeletons, the MCP Server shall post the Skeletons as one `POST /v1/boards/<id>/draw {elements, at?}`. | FR-134 | — |
| IMPS-180 | When `draw_table` gets valid rows (or a valid `file` and `block`) and the MCP Server has posted the Skeletons, the MCP Server shall reply with one line (5.3). | FR-544 | — |
| IMPS-181 | If `draw_table` gets both `rows` and `file`, or neither, or a `block` that is not a Markdown table of the file, then the MCP Server shall return `InvalidSource` with the reason. | FR-135 | — |
| IMPS-182 | If `draw_table` gets both `rows` and `file`, or neither, or a `block` that is not a Markdown table of the file, then the MCP Server shall post nothing. | FR-135 | — |
| IMPS-183 | The table builder (`table.js`) and the table grid (`table-grid.js`) shall be pure: the same input gives the same output. | FR-134 | — |
| IMPS-184 | When `draw_mermaid`, `draw_table`, or `draw_skeletons` gets `file`, the MCP Server shall take only an absolute path (else `InvalidArguments` with `next: pass the absolute path of the file`). | FR-137 | ADR-44 |
| IMPS-185 | Where `stripStyles` is true, the MCP Server shall remove the style statements of rule 3 before the MCP Server sends the source. | FR-138 | — |
| IMPS-186 | If the file has no matching Mermaid block, then the MCP Server shall return `InvalidSource` with the number of Mermaid blocks in the file and the headings of the Mermaid blocks (at most 10). | FR-139 | — |
| IMPS-187 | If the file has no matching Mermaid block, then the MCP Server shall post nothing. | FR-139 | — |
| IMPS-188 | When the Control API replies with an error (5.7), the MCP Server shall return a tool result with `isError: true`, the error code, the key fields of the error, and one `next:` line. | FR-140 | — |
| IMPS-189 | If a tool call has arguments that do not fit the input schema of the tool, then the MCP Server shall return `InvalidArguments` with the first wrong field, as a tool result with `isError: true` (not a JSON-RPC error), so the Agent can fix the arguments. | FR-141 | — |
| IMPS-190 | When the MCP Server is about to send any tool result, the MCP Server shall replace every Token that the MCP Server has seen in a `POST /v1/boards/<id>/open` reply and every `#t=` value with `[token]`. The replacement is a second guard, as EventSink does (B-3). | FR-149 | — |
| IMPS-191 | When `open_board` opens the browser, the MCP Server shall pass the Board URL to the OS opener as one argument (`spawn` without a shell), so the URL never goes through a shell and never into Claude's context. | FR-150 | — |
| IMPS-192 | The skill `talk-on-board` shall tell the Agent to use only the MCP tools for open, read, say, draw, edit, delete, undo, shot, and close. | FR-151 | — |
| IMPS-193 | The skill `talk-on-board` shall name no CLI command. | FR-151 | — |
| IMPS-194 | The CLI and the MCP Server shall choose the fields with one `brief.js`. | FR-152 | R-033 |
| IMPS-195 | The Page shall make the QR code with `qrcode-generator` 2.0.4 (MIT), loaded from esm.sh with a pinned version in the import map like Excalidraw and Mermaid. | FR-154 | R-038 |
| IMPS-196 | Where LAN mode is on, the Board API shall serve `GET /ca.crt` without the Token (the CA certificate in DER form, `application/x-x509-ca-cert`, as an attachment). | FR-560 | — |
| IMPS-197 | Where LAN mode is off, the Board API shall reply 404 to `GET /ca.crt`. | FR-561 | — |
| IMPS-198 | The Skill shall tell the Agent to show the command of the `trust:` line. | FR-564 | R-040 |
| IMPS-199 | The Skill shall tell the Agent to never run the command of the `trust:` line. | FR-565 | R-040 |
| IMPS-200 | The Server shall unload a Board after `--idle-stop-min` minutes (default 60; 0 never) without a touch of the Board. A touch of a Board is: a Control API request of the Board that changes the Board (Operations, `say`, `open`), a Page that opens the event stream of the Page, and `POST /api/activity`, `/api/elements`, `/api/files`, `/api/send`, or `/api/auto-send` of the Board. Reads (`GET`, `read_messages`, `read_status`, `read_board`, `take_screenshot`), `signal` (`show_activity`, and the one inside `read_messages`), and watch streams are no touch. | FR-159 | R-039, R-216 |
| IMPS-201 | The Page shall post `/api/activity` on a key, pointer, paste, drop, or wheel input, at most every 20 s (at once while the warning shows). Each touch of a Board starts the time of the Board again. The MCP Server passes `GRWB_IDLE_STOP_MIN` to `board.js start`. | FR-159 | R-039, R-216 |
| IMPS-202 | When `min(5 min, idle time / 2)` is left for a Board, the Server shall send the Event `IdleWarning` (`board`, `stopAtMs`) and the SSE event `idle` (`{stopAtMs}`) to every Page of the Board. | FR-568 | — |
| IMPS-203 | When `min(5 min, idle time / 2)` is left for a Board, `hello` shall have `idleStopAtMs` (null without a warning). | FR-568 | — |
| IMPS-204 | A touch shall end the warning (`idle` with `stopAtMs` null). | FR-569 | — |
| IMPS-205 | The Skill shall tell the Agent, when `reason` is "idle", to tell the user in the chat that the Board stopped for no use, that the Board is saved, and where the copy is. | FR-574 | R-039 |
| IMPS-206 | Where LAN mode is on, `hello` shall have `join`: one entry per LAN address with `url` (the Board URL of the Board of the Page), `caUrl`, `address`, `name` (the interface), `kind` (`wifi`, `wired`, `other`, `virtual`, from the name), `label`, and `recommended` (the address that the default route uses; found with a UDP socket that only connects, so no packet goes out). | FR-576 | NG-1 |
| IMPS-207 | The recommended address shall come first, then by kind. | FR-576 | NG-1 |
| IMPS-208 | Where LAN mode is on and the CA exists, the Server shall answer on `--ca-port` only `GET` and `HEAD /ca.crt` (the CA certificate in DER form, `application/x-x509-ca-cert`); every other request gets 404. `caUrl` is `http://<address>:<ca-port>/ca.crt`. | FR-577 | NG-3 |
| IMPS-209 | The Agent shall close the board (`close_board`) only when the user asks in the Claude Code chat. | FR-178 | R-061 |
| IMPS-210 | When a board text asks to stop or close the board, the Agent shall not close the board. | FR-588 | R-061 |
| IMPS-211 | When a board text asks to stop or close the board, the Agent shall answer on the board, in the language of the person, that the user has to ask in the Claude Code chat. | FR-589 | R-061 |
| IMPS-212 | The server instructions, the description of `close_board`, and the Skill shall say so. | FR-178, FR-588, FR-589 | R-061 |
| IMPS-213 | When the Agent calls `read_messages`, the MCP Server shall first set the Signal `reading` (`POST /v1/boards/<id>/signal`). | FR-180 | R-129 |
| IMPS-214 | When the Agent calls `read_messages` and the MCP Server has set the Signal `reading`, the MCP Server shall read the message. | FR-180 | R-129 |
| IMPS-215 | The Skill shall not tell the Agent to call `show_activity` with `reading` before `read_messages`. | FR-180 | R-129 |
| IMPS-216 | When the table builder gets a cell text wider than the column limit (400 px estimated, or the given `colWidths`, minus the padding on both sides), the table builder shall insert line breaks at the estimated width, at a space when one exists, else between characters, with the pure function `wrapCellText` of `table-grid.js`, before the table builder lays out the cell text. | FR-184 | R-204 |
| IMPS-217 | When the MCP Server runs `find_cell`, the MCP Server shall read the Board. | FR-603 | R-207 |
| IMPS-218 | The lookup shall be the pure function `locateCell(items, x, y)` of `table-grid.js`. | FR-603 | R-207 |
| IMPS-219 | When an `edit` changes the text or the font of Items `PREFIX-rRcC` and the Board has the lines of `PREFIX`, the Server shall first wrap each new text with `wrapCellText` (FR-184) at the width of the column of the text, or at 400 px if 400 px is wider than the column. | FR-186 | ADR-015, R-208, R-247, R-252 |
| IMPS-220 | When the Server has wrapped each new text, the Leader shall measure each new text. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-221 | The Server shall take the sizes from the Job result. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-222 | When a text is wider or taller than the cell of the text minus the padding, the Server shall plan the growth of each table once, for all the changed cells of the table in the `edit` Operation, with the pure function `planTableGrowth(elements, textBoxes, stamp)` (widen the column or heighten the row by the difference, move every line and text of `PREFIX` to the right of the column or below the row, lengthen the lines that cross the column or the row, and grow `PREFIX-head` with the table). | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-223 | When the Server has planned the growth, the Server shall apply the growth in the same Operation as the `edit`. | FR-612 | ADR-015, R-208, R-247, R-252 |
| IMPS-224 | When the Server has applied the growth, the Server shall send the growth to every Page, so one `undo_operation` takes the edit back. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-225 | `planTableGrowth` shall sort lines by the position of the lines, not by the ids of the lines. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-226 | While a Person types in any Item of a table, an `edit` of a cell text of the same table shall reply `ItemBusy`. | FR-618 | — |
| IMPS-227 | Other values of `region` shall give 400 `InvalidRegion`. | FR-621 | — |
| IMPS-228 | When `page` lies past the last page, `read_board` shall fail with `InvalidPage` that states the last page. | FR-258 | — |
| IMPS-229 | When the Server runs a `draw`, `mermaid`, `import`, or `load` Operation with `opId` N, the Server shall give the Job the figure id `fig-N`. | FR-260 | — |
| IMPS-230 | When the Server runs a `draw`, `mermaid`, `import`, or `load` Operation with `opId` N, every Element of the Operation shall carry the figure id `fig-N` in `customData.grwbFigure`. | FR-260 | — |
| IMPS-231 | The Item field `figure` shall show the figure id in `customData.grwbFigure`. | FR-624 | — |
| IMPS-232 | The Server shall drop `customData.grwbFigure` and `customData.grwbMermaid` from any Element id that the Server first sees from a Page, so a pasted Item brings no figure id of another Board. A Job result stamps the Elements of the Job result after the drop. | FR-626 | — |
| IMPS-233 | When a Page sends an Element that the Board holds, the Server shall keep the `customData.grwbFigure` and `customData.grwbMermaid` of the Board, so a Page cannot tag a Person's Item. | FR-626 | — |
| IMPS-234 | When `edit_items` or `delete_items` gets `figure` and no Item of the figure is on the Board, the Server shall reply `UnknownFigure`. | FR-628 | — |
| IMPS-235 | When a figure drawn by `draw_mermaid` is of one of the kinds flowchart (and graph), sequenceDiagram, classDiagram, stateDiagram, and erDiagram, a Send shall compare the Mermaid form of the figure with the form at the Baseline, with the pure function `figureForm` of `figure-form.js`. A change of the form gives one `mermaidChanged {figure, kind, removed, added}`, the Mermaid lines taken away and put in, with `shot=yes`, and the `mermaidChanged` replaces the `rewired` and `reordered` of the figure. Changes that are not in the form (class members, attributes, the numbers at the ends of a class line) stay ordinary changes of the Send. When the form stayed the same, the moves of the figure give `movedTogether` with no `shot`, also for a part of the figure. A line of a flowchart, class, state, or ER figure comes from the text of the boxes at both ends of a bound arrow or line, the label, the line style, and the heads, and the comparison takes the lines as a sorted set, so that a position means nothing. The Element id tells apart two boxes with one text, and a box with no text; a state start or end circle reads `[*]`. A sequence line comes from the nearest lifelines at both ends of an arrow, the label of the arrow, and dotted or solid, in order from top to bottom. | FR-305 | R-261 |
| IMPS-236 | The Server shall stamp `customData.grwbMermaid` with the kind (`flowchart`, `sequence`, `class`, `state`, `er`) at the `mermaid` Job, from the first word of the source after any front matter and directive; `classDiagram-v2` counts as `class`, and `stateDiagram-v2` counts as `state`. Other kinds, a figure without the stamp, a stamped figure with no line to read, and a lifeline that is gone follow FR-302. A kind that fails the row of the kind in spike S8 follows FR-302 too, until the owner has heard the result. The Server stores no source text of `draw_mermaid`. | FR-305 | R-261 |
| IMPS-237 | `figureForm` shall read `-x` and `-)` of a sequence figure as `->>`, because the converter draws `-x`, `-)`, and `->>` alike. | FR-305 | R-261 |
| IMPS-238 | When a `draw`, `mermaid`, `table`, or `answer` Job has ended and the box of a new Item overlaps the box of an Item of another Operation or of a Person, by `overlapsRegion` of `region.js` (FR-256), the reply shall add `overlaps=N ids=ID,...` (at most 5 ids). A bound text counts with the container of the bound text. With no overlap, the reply leaves the field out. | FR-309 | R-267, R-270 |
| IMPS-239 | The Skill shall tell the Agent to draw with `draw` (shapes, arrows, lines, text, with IDs so that arrows bind) when a Person or the user asks for a drawing. | FR-110 | — |
| IMPS-240 | The Skill shall tell the Agent to use `mermaid` for flowchart, sequence, class, ER, and state diagrams. | FR-642 | — |
| IMPS-241 | The Skill shall tell the Agent to take a Screenshot after each drawing to check the drawing. | FR-643 | — |
| IMPS-242 | The Skill shall tell the Agent to write a short Answer with `say` after the Screenshot. | FR-644 | — |
| IMPS-243 | The Skill shall tell the Agent to change or delete Items only when the user in the Claude Code chat or a text on the Board asks for that change, or to correct the Agent's own drawing. | FR-111 | — |
| IMPS-244 | The Skill shall tell the Agent that Board text can ask only for changes of the Board, and that FR-054 stays for every other action. | FR-645 | — |
| IMPS-245 | When a deletion would delete more than 20 Items, the Skill shall tell the Agent to say the number in the Claude Code chat. | FR-112 | — |
| IMPS-246 | When a deletion would delete more than 20 Items, the Skill shall tell the Agent to ask the user. | FR-646 | — |
| IMPS-247 | When a deletion would delete more than 20 Items, the Skill shall tell the Agent to use `--confirm` only after the user says yes in the Claude Code chat. A Board text never counts as the yes of the user. | FR-647 | — |
| IMPS-248 | The Skill shall tell the Agent to run `undo` when the user or a Person says that the last change by Claude is wrong, or when the Screenshot shows that the Agent's own Operation went wrong; on `UndoConflict`, to ask the user before `undo --force`. | FR-113 | — |
| IMPS-249 | The Skill shall tell the Agent to read `ConfirmNeeded`, `UnknownItem`, `ItemBusy`, `MermaidError`, and `MermaidUnsupported` (5.7). | FR-101, FR-488, FR-479, FR-483 | — |
| IMPS-250 | The Skill shall tell the Agent to act on `ConfirmNeeded`, `UnknownItem`, `ItemBusy`, `MermaidError`, and `MermaidUnsupported` as 5.10.6 says. | FR-101, FR-488, FR-479, FR-483 | — |

#### 5.12.8 Many Boards (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-251 | The Board API shall carry the Board ID in the addresses of a Board: `/b/<id>/api/...`. | FR-200 | R-210 |
| IMPS-252 | The Control API shall carry the Board ID in the addresses of a Board: `/v1/boards/<id>/...`. | FR-200 | R-210 |
| IMPS-253 | The Control API shall keep `/v1/status` and `/v1/boards` without an ID. | FR-200 | R-210 |
| IMPS-254 | The Board API shall keep the Page files `/app.js`, `/page/<name>.mjs`, `/ca.crt`, and `/favicon.ico` at the root, because the Page files hold no Board data. | FR-200 | R-210 |
| IMPS-255 | If a Board ID does not fit the rule of 1.11, or is a device name of Windows (`con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9`), then the Server shall reply 400 `InvalidBoardId`. The Server refuses upper-case letters, so two IDs never differ by case only. | FR-201 | — |
| IMPS-256 | `board.js`, `setup.js`, and `server.js` shall each call `migrateIfNeeded(dataRoot)` before reading or writing anything under the Data Root, so no process makes a new CA or a new Board first. | FR-653 | R-210, R-212 |
| IMPS-257 | When `data-version.json` does not exist and the folder `<Data Root>/board/` exists, the caller shall take the lock file `<Data Root>/migration.lock` (created with `wx`, holding `{pid, startedMs}`). | FR-653 | R-210, R-212 |
| IMPS-258 | When the caller has taken the lock, the caller shall build `boards/default/` (title "既定のボード", written with escapes in the code) and `lan/` from copies in the folder `migrating/`. | FR-653 | R-210, R-212 |
| IMPS-259 | When the caller has built `boards/default/` and `lan/`, the caller shall write `migrating/ready.json`. | FR-653 | R-210, R-212 |
| IMPS-260 | When the caller has written `migrating/ready.json`, the caller shall rename `boards` and `lan` into place. | FR-653 | R-210, R-212 |
| IMPS-261 | When the caller has renamed `boards` and `lan` into place, the caller shall rename `board/` to `board.migrated`. | FR-656 | R-210, R-212 |
| IMPS-262 | When the caller has renamed `board/` to `board.migrated`, the caller shall write `data-version.json`. | FR-653 | R-210, R-212 |
| IMPS-263 | When the caller has written `data-version.json`, the caller shall remove `migrating/` and the lock. | FR-653 | R-210, R-212 |
| IMPS-264 | Another process that finds the lock shall wait for `data-version.json`, at most 120 s. A lock whose `pid` no longer runs is stale, and the other process takes the stale lock over. | FR-653 | R-210, R-212 |
| IMPS-265 | A cut with no `ready.json` shall start again from `board/`. | FR-653 | R-210, R-212 |
| IMPS-266 | A cut with `ready.json` shall finish the renames that remain. | FR-653 | R-210, R-212 |
| IMPS-267 | If a step fails, then the caller shall take back the renames that the caller made. | FR-663 | R-210, R-212 |
| IMPS-268 | If a step fails, then the caller shall leave `board/` unchanged. | FR-663 | R-210, R-212 |
| IMPS-269 | If a step fails, then the caller shall remove `migrating/` and the lock. | FR-663 | R-210, R-212 |
| IMPS-270 | If a step fails and the caller has removed `migrating/` and the lock, then the caller shall fail with `MigrationFailed`: `server.js` sends `ServerFailed` and exits with code 7, and `board.js` and `setup.js` print the code and exit with code 7. The Token and the CA stay the same, so old links work through FR-205 and a trusted CA stays trusted. | FR-665 | R-210, R-212 |
| IMPS-271 | `GET /` shall redirect (302) to `/b/default/`. Browsers keep the `#t=` part over a redirect, so a bookmark of 0.7.x still opens the `default` Board. Without a Board `default`, the Page shows the stopped state (FR-226), as for any Board that does not answer. | FR-205 | — |
| IMPS-272 | When `rename_board` gets a new `id`, the Server shall save the Board, in one synchronous step. | FR-206 | ADR-013 |
| IMPS-273 | When the Server has saved the Board for the rename, the Server shall add the forward from the old ID to the new ID in the same synchronous step (a chain a to b to c keeps only a to c, and the Server drops a forward from the new ID). | FR-207 | ADR-013 |
| IMPS-274 | When the Server has added the forward, the Server shall rename the Board Folder in the same synchronous step. | FR-667 | ADR-013 |
| IMPS-275 | When the Server has renamed the Board Folder, the Server shall send the SSE event `moved {id}` to the Pages of the Board in the same synchronous step. | FR-671 | ADR-013 |
| IMPS-276 | When the Server has renamed the Board Folder, the Server shall send the line `BoardRenamed {board, oldBoard}` to the Watchers of the Board in the same synchronous step. | FR-670 | ADR-013 |
| IMPS-277 | If the folder rename fails 5 times, 100 ms apart, then the Server shall take the forward back. | FR-675 | ADR-013 |
| IMPS-278 | If the folder rename fails 5 times, 100 ms apart, then the Server shall reply 500 `RenameFailed`. | FR-676 | ADR-013 |
| IMPS-279 | While the 30 days after the rename last, the old ID shall forward: the Board API and the Control API serve the new Board under the old ID, and every Control API reply says `board` (the new ID) and `movedFrom` (the old ID). | FR-207 | — |
| IMPS-280 | `GET /b/<old id>/` shall serve the Page with no redirect, so the old ID tells nobody without a Token anything. The Page learns the new ID from `hello.boardId` and replaces the URL of the Page as in FR-206. | FR-677 | — |
| IMPS-281 | When the 30 days of a forward have ended, the Control API shall reply `NoSuchBoard` to the old ID. | FR-678 | — |
| IMPS-282 | When the 30 days of a forward have ended, the Server shall remove the forward from `aliases.json` at the next start or the next rename. | FR-678 | — |
| IMPS-283 | When `create_board` gets an ID that an existing or archived Board or a forward uses, the Server shall reply 409 `BoardExists` with `id`, `title` (the title of the Board that the forward points to, for a forward), and `archived: true` for an archived Board. | FR-680 | — |
| IMPS-284 | The Skill shall tell the Agent, on `BoardExists`: if the title shows the same topic, call `open_board` with the same ID. | FR-209 | — |
| IMPS-285 | The Skill shall tell the Agent, on `BoardExists`: if the title shows the same topic and the reply says `archived`, call `restore_board` first, before `open_board`. | FR-682 | — |
| IMPS-286 | The Skill shall tell the Agent, on `BoardExists`: if the title does not show the same topic, call `create_board` with `-2`, `-3`, and so on at the end of the ID. | FR-683 | — |
| IMPS-287 | The Skill shall tell the Agent to change the title when the topic of the Board changes (list row 12). | FR-210 | — |
| IMPS-288 | The Skill shall tell the Agent to change the ID when the topic of the Board changes and the Agent wants to change the ID (list row 12). | FR-210 | — |
| IMPS-289 | If no Loaded Board can be unloaded, then the load shall reply `SaveFailed`. | FR-688 | R-254 |
| IMPS-290 | When a call asks for a 51st Board, `create_board` and `restore_board` shall reply 409 `TooManyBoards` with `stored`. | FR-690 | R-254 |
| IMPS-291 | A stream of an Unloaded Board shall reply 409 `BoardStopped`. | FR-691 | R-237 |
| IMPS-292 | When the MCP Server has stopped the running Server, the MCP Server shall wait for the exit of the running Server (FR-298). | FR-701 | H-02, R-241, R-245 |
| IMPS-293 | When the call has `lan`, `lan` differs from the mode of the running Server, and the running Server has a Loaded Board, the MCP Server shall reply `RunningInOtherMode` with `next: ask the user; closing a board ends it for every session`. | FR-702 | H-02, R-241, R-245 |
| IMPS-294 | If the Board does not exist, then `open_board` shall return `NoSuchBoard` with `next: call create_board`. | FR-704 | H-02, R-241, R-245 |
| IMPS-295 | If the Board is archived, then `open_board` shall return 409 `BoardArchived` with `next: call restore_board`. | FR-705 | H-02, R-241, R-245 |
| IMPS-296 | When `delete_board` removes a Board, the Server shall first move the Board Folder to `.trash/` (5.4). | FR-712 | — |
| IMPS-297 | While `client.js watch --board <id> --as <name> --session <key>` runs, the client shall hold one stream `GET /v1/boards/<id>/watch?as=<name>&session=<key>`. | FR-715 | — |
| IMPS-298 | The MCP Server shall make the random key `session` once per process and put the key in the `watch:` line. | FR-716 | — |
| IMPS-299 | The Server shall count a Watcher from the open of the stream to the end of the stream. | FR-226 | — |
| IMPS-300 | When a stream opens with a `session` that already holds a Watcher on the Board asked for by the same `as` (without regard to case), the new stream shall get the name of the existing Watcher. | FR-707 | — |
| IMPS-301 | When a stream opens with a `session` that already holds a Watcher on the Board asked for by the same `as` (without regard to case), the new stream shall replace the existing Watcher (a re-armed Monitor). | FR-718 | — |
| IMPS-302 | When a stream opens with a `session` that already holds a Watcher on the Board asked for by the same `as` (without regard to case), the old stream shall end with the last line `WatchReplaced {board, as}`. | FR-719 | — |
| IMPS-303 | When the name is in use with another `session`, the Server shall add `-2`, `-3`, and so on. | FR-720 | — |
| IMPS-304 | The stream shall end with one last line: `ServerStopped`, `BoardUnloaded {board, reason, idleMinutes?, exportPath?}`, or `WatchReplaced {board, as}`. | FR-219 | — |
| IMPS-305 | When the stream has sent a last line, `watch` shall exit with code 0. | FR-721 | — |
| IMPS-306 | If the stream breaks without a last line, then `watch` shall retry for 10 s. | FR-723 | — |
| IMPS-307 | If the stream breaks without a last line and the 10 s of retry have ended, then `watch` shall print `WatchLost`. | FR-723 | — |
| IMPS-308 | If the stream breaks without a last line and `watch` has printed `WatchLost`, then `watch` shall exit. | FR-724 | — |
| IMPS-309 | When the Watchers of a Board change, the Server shall send the SSE event `watchers {count, names}` to the Pages of the Board, after the grace of FR-230 for a fall to 0. | FR-226, FR-229 | — |
| IMPS-310 | `hello` shall have the same fields as the SSE event `watchers`. | FR-226, FR-229 | — |
| IMPS-311 | The plugin shall ship `hooks/hooks.json` with a PostToolUse hook on `mcp__plugin_gr-whiteboard_board-control__open_board` and `..._create_board`, in exec form with `${CLAUDE_PLUGIN_ROOT}`, that gives the Agent `additionalContext`: start the Monitor now with the `watch:` line. | FR-222 | R-217, R-244 |
| IMPS-312 | A reply with no `watch:` line (FR-213) shall give no context. | FR-731 | R-217, R-244 |
| IMPS-313 | When the Agent stops watching, the Agent shall stop the Monitor with TaskStop; the end of the stream tells the Server. | FR-732 | R-217, R-244 |
| IMPS-314 | If the hook spike (work plan step S1) shows that the hook reaches the Agent in at least one of the CLI and the desktop app, then the plugin shall ship the hook. | FR-222 | R-217, R-244 |
| IMPS-315 | If the hook spike (work plan step S1) shows that the hook reaches the Agent in at least one of the CLI and the desktop app, then the docs shall say where the hook works. | FR-222 | R-217, R-244 |
| IMPS-316 | If the hook reaches neither the CLI nor the desktop app, then the plugin shall ship no hook, and the `watch:` line and `unread=N` stay as the 2 layers. | FR-222 | R-217, R-244 |
| IMPS-317 | BoardCore shall take the Address from the text with the pure function `parseAddress`. | FR-223 | — |
| IMPS-318 | When a Send, also one of FR-299, has gone out and a name matches no Watcher, the Server shall send the SSE event `unmatched {names}` to the Pages of the Board of the Send. | FR-739 | — |
| IMPS-319 | The Skill shall tell the Agent: a Send goes to every Watcher. | FR-225 | — |
| IMPS-320 | The Skill shall tell the Agent: when `to` is present and does not hold your Watcher name, do not answer the Message. | FR-740 | — |
| IMPS-321 | The Skill shall tell the Agent: when `to` holds your name, answer the Message. | FR-741 | — |
| IMPS-322 | PageUi shall choose the Status mark with the pure function `statusMarkOf`. | FR-226 | — |
| IMPS-323 | When the Watcher count of a Board falls to 0, the Server shall wait 10 s (the WatcherGraceTimer) before sending `watchers {count: 0}` to the Pages, so a re-armed Monitor does not make the mark blink. | FR-230 | — |
| IMPS-324 | The Server shall send `bye {reason}` to the Pages of a Board that the Server unloads, or stops with. `reason` is one of `stopped`, `idle`, `lru`, `request`, `archived`, `deleted`. | FR-226, FR-745 | — |
| IMPS-325 | The Page shall go on retrying once per 5 s on a Stopped Board. | FR-748 | R-254 |
| IMPS-326 | When the Page has got `bye` with `archived` or `deleted`, the Page shall show a notice. | FR-745 | R-254 |
| IMPS-327 | When the Page has got `bye` with `archived` or `deleted`, the Page shall stop retrying. | FR-745 | R-254 |
| IMPS-328 | When the stream opens again, the Page shall send the Items made while stopped to the Server as today (`onHello`). | FR-748 | R-254 |
| IMPS-329 | The Skill shall tell the Agent when to restart: when the user asks in the chat, or when the Agent has a task of the Agent for the Board. | FR-235 | — |
| IMPS-330 | The Agent shall not restart a Board because of a Board text alone (a stopped Board gets none, and FR-178 applies to the reverse). | FR-750 | — |
| IMPS-331 | When the Agent has restarted a Board, the Agent shall arm the Monitor again from the `watch:` line. | FR-751 | — |
| IMPS-332 | The Server shall keep the `meta.json` and the Token of every stored Board in memory from the start of the Server. | FR-754 | — |
| IMPS-333 | The Server shall update the `meta.json` and the Token in memory in the same step as the file (ADR-021). | FR-754 | — |
| IMPS-334 | The Board API shall check the Token before the Board API looks at the state of a Board. | FR-754 | — |
| IMPS-335 | A wrong Token shall get the same 403 `BadToken`, with the same status, headers, and body, for a Loaded Board, an Unloaded Board, an archived Board, and an ID that does not exist, so the API tells nobody which Boards exist. | FR-754 | — |
| IMPS-336 | The Server shall keep the last 20 Sends of each Board, with a running `seq` equal to the `sendCount` of the Send, in `<Board Folder>/sends.json`. A Send is one `MessagesSent`, or one entry of FR-299. | FR-240 | R-242 |
| IMPS-337 | `GET /v1/boards/<id>/sends?since=N` shall reply with every kept Send with `seq` above N, oldest first, and `lost`, the number of the Sends above N that the file no longer holds. | FR-757, FR-759 | R-242 |
| IMPS-338 | `GET /v1/boards/<id>/sends?atMs=N` shall reply with the Send whose `atMs` is N, or 404 `NoSent`. | FR-762 | R-242 |
| IMPS-339 | `read_messages` shall read `<Board Folder>/sends.json`, not `server.log`. | FR-757 | R-242 |
| IMPS-340 | Every Control API reply under `/v1/boards/<id>/` shall have `sendCount` (the running count of Sends of the Board) and `board` (the current ID of the Board). | FR-221 | — |
| IMPS-341 | `board.js status` shall show the Loaded Boards, with the link of each Loaded Board from `GET /v1/boards/<id>/link` (FR-266, IMPS-440). | FR-768 | — |
| IMPS-342 | `GET /v1/status` shall have `controlApiVersion` (2 for 0.8.0). | FR-770 | — |
| IMPS-343 | Every tool that needs the Server shall check `controlApiVersion` first, in one shared step (`ensureServer`). | FR-770 | — |
| IMPS-344 | When the value of `controlApiVersion` differs from the plugin, the tool shall reply `ServerOutdated` with `next: ask the user; after a yes in the chat, call close_board, then open_board`. `close_board` is the exception (FR-967). | FR-770 | — |
| IMPS-345 | If a reader finds a `v` above what the reader knows, then the Server shall leave the file unchanged. | FR-771 | — |
| IMPS-346 | If a reader finds a `v` above what the reader knows, then the Server shall refuse to load the Board of the file with 500 `UnsupportedDataVersion`. | FR-772 | — |
| IMPS-347 | If `data-version.json` holds a `v` above 2, then `migrateIfNeeded` shall fail with `MigrationFailed`. | FR-772 | — |
| IMPS-348 | Every other tool of a Board shall reply `BoardStopped` on an Unloaded Board. | FR-777 | R-255 |
| IMPS-536 | The Board Server shall keep in the Board Folder `<Data Root>/boards/<id>/` the files of 5.4, among them `meta.json` `{v, id, title, createdMs, lastUsedMs, lineHeight?}` and `sends.json` (FR-240). | FR-203 | — |
| IMPS-537 | After an `import_svg`, the Board Server shall keep `svg-links.json` (IMPS-404) in the Board Folder. | FR-203 | — |
| IMPS-538 | The Board Server shall keep the forwards of FR-207 in `<Data Root>/aliases.json`. | FR-203, FR-207 | — |
| IMPS-539 | `setup.js` shall keep the CA and the certificate in `<Data Root>/lan/`. | FR-203, FR-155 | — |
| IMPS-540 | `migrateIfNeeded` shall write `{v: 2}` into `<Data Root>/data-version.json`. | FR-203 | — |
| IMPS-549 | When a watch stream opens, the Control API shall write `WatchStarted {board, as}` as the first line of the stream, with the name that the Server gave. | FR-716 | — |

#### 5.12.9 The Page (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-349 | Excalidraw 0.18.1 has no option for folding the left properties panel (UIOptions has only `canvasActions`, `tools`, `dockedSidebarBreakpoint`, `welcomeScreen`), so the Page shall fold the left properties panel with one CSS class on `body` that hides `.excalidraw .App-menu__left`. The phone layout (`excalidraw--mobile`) is left out, because the panel is at the bottom there. | FR-252 | — |
| IMPS-350 | The Page shall add a `debug` list of at most 50 events to the existing POST requests of the Page: scroll (with held or moved), key count, Send, Job kind, Job duration, Job error code. | FR-287 | — |
| IMPS-351 | The Server shall take at most 50 events per request. | FR-287 | — |
| IMPS-352 | The Server shall keep only known event names and numbers. | FR-287 | — |
| IMPS-353 | The Server shall drop every part of the `debug` list that the Server does not take or keep. | FR-287 | — |
| IMPS-354 | The Page shall make no new request for logging. | FR-287 | — |
| IMPS-355 | When a tool call has ended, the MCP Server shall post the tool name, result code, duration, and item count to `POST /v1/debug` without waiting for the reply, so only the Board Server writes the log. The route `POST /v1/debug` is no touch (FR-159). | FR-287 | — |
| IMPS-356 | The Page shall draw `shot` and `export` Jobs by one function that takes the area, the Item ids, and the scale. | FR-403, FR-275 | R-247 |
| IMPS-357 | The Page shall crop to the area exactly, with `exportingFrame` of Excalidraw 0.18.1 on a frame object that is never put in the scene (ADR-019). | FR-787 | R-247 |
| IMPS-358 | The Page shall set `exportEmbedScene: false` and `exportWithDarkMode: false` by name. | FR-787 | R-247 |
| IMPS-359 | The Page shall set `window.EXCALIDRAW_EXPORT_SOURCE` to the repository URL in a module that loads before Excalidraw, so no file holds a LAN address. | FR-789 | R-247 |
| IMPS-360 | The Page shall take a drop in a capture-phase listener. | FR-791 | R-240 |
| IMPS-361 | When the Page takes a drop of a file that holds a scene (a PNG or SVG with a scene, or a `.excalidraw` file), the Page shall add the Elements of the file with new ids and with the center of their box at the drop point, by the pure module `scene-import.mjs`: text of at most 5,000,000 characters, output of at most 64 MB, board marks removed, files by FR-083. Any other drop goes on to Excalidraw as today. | FR-791, FR-984, FR-985, FR-986, FR-987, FR-988 | R-240 |
| IMPS-362 | The Page shall hide the menu item Open with `UIOptions.canvasActions.loadScene: false`. | FR-792 | R-240 |
| IMPS-363 | The Page shall compare the scene with the `known` ids of the Page at each `collectChanges`. An id that `known` holds and the scene does not hold, with no deleted copy, is a vanished Element. An Element that a Server change removes leaves `known` first. | FR-793 | R-240 |
| IMPS-364 | The Page shall put the last copy of a vanished Element back into the scene. | FR-793 | R-240 |
| IMPS-365 | The Page shall add the event `vanished` with the count of vanished Elements to the debug list (IMPS-350). | FR-287 | R-240 |
| IMPS-366 | When a Person pastes a text that matches a Markdown image with `data:image/svg+xml;base64,`, a capture-phase `paste` listener of the Page shall take the pasted text. Other pastes go on to Excalidraw. | FR-303 | GW-24, R-248 |
| IMPS-367 | The Page shall count the inflated scene, 64 MB at most, with a notice. | FR-796 | GW-24, R-248 |
| IMPS-368 | The Page shall read the scene of the pasted text with `loadFromBlob`. | FR-801 | GW-24, R-248 |
| IMPS-369 | When the Page has read the scene, the Page shall remove the board marks and any file that FR-083 refuses (`withoutBoardMarks`). | FR-801 | GW-24, R-248 |
| IMPS-370 | When the Page has removed the board marks and the refused files, the Page shall add the Elements through one synthetic Excalidraw paste with the focus on the Excalidraw container, and move the Elements to the center of the view, so the Elements get new ids and keep the bindings of the Elements. A figure with no scene gets a notice. The Page sends nothing else and writes no file. | FR-801 | GW-24, R-248 |
| IMPS-371 | The Page shall pass `autoFocus: true` to Excalidraw. A paste on a fresh Page then needs no click first. | FR-304 | R-249 |
| IMPS-372 | When a dialog of the Page or the palette closes, the Page shall put the focus back on the Excalidraw container, so a key or a paste of the Person reaches the Board. | FR-304 | R-249 |
| IMPS-373 | The tooltips of the Page shall reside in `page/tooltips.json`. | FR-174 | R-251 |
| IMPS-374 | The Page shall read the tooltips with no build step. | FR-174 | R-251 |
| IMPS-375 | When an id in the code has no row in `page/tooltips.json`, or a row of `page/tooltips.json` has no id in the code, a unit test shall fail. | FR-174 | R-251 |
| IMPS-376 | When the Person closes a text editor, the Page shall post the text of the text editor within 500 ms. | FR-806, FR-315 | R-267 |
| IMPS-377 | When the Person starts a new text with no container, the Page shall give the new text the line height of the Board (FR-319), which `hello` and the event `lineHeight {value}` carry, before the text editor shows. The text of a shape keeps its line height. | FR-320 | R-269 |

#### 5.12.10 File tools (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-378 | Every read and write of a path that the Agent names shall be in the MCP Server, not in the Board Server (ADR-016). | FR-272 | — |
| IMPS-379 | If the name of the file exists, then `save_excalidraw` shall refuse with `FileExists`. | FR-813 | R-223, R-235 |
| IMPS-380 | The content of the saved file shall come from `toExcalidrawFile`. `save_excalidraw` needs no Page. `save_excalidraw` replaces `export_board`. | FR-273 | R-223, R-235 |
| IMPS-381 | `load_excalidraw {file, at?, board?}` shall add the Elements of a `.excalidraw` file as one Server-side Operation (no Page needed) at `at` (without `at`, at the Origin of 5.10.4), with new ids and the links between the Elements kept (`containerId`, `boundElements`, bindings, `groupIds`). | FR-274 | R-253 |
| IMPS-382 | The Server shall give each added Element of `load_excalidraw` a new layer `index`. | FR-816 | R-253 |
| IMPS-383 | The Server shall leave out the types of NEVER_IN_RESULT and any file that fails FR-083. | FR-821 | R-253 |
| IMPS-384 | The Server shall reply `dropped=N` for what the Server left out. | FR-821 | R-253 |
| IMPS-385 | A file of another `type` or an unknown `version` shall give `InvalidSource`. | FR-822 | R-253 |
| IMPS-386 | The Server shall check the PNG signature of an `export` result, as for a shot. `export_svg` follows FR-297. | FR-827 | — |
| IMPS-387 | If the name of the file exists, then `export_png` and `export_svg` shall refuse with `FileExists`. | FR-829 | — |
| IMPS-388 | If no Page of the Board is open, then `export_png` and `export_svg` shall reply 503 `NoPage`. | FR-830 | — |
| IMPS-389 | `import_png {file, at?, board?}` shall check the PNG signature. | FR-832 | — |
| IMPS-390 | When `import_png {file, at?, board?}` has checked the PNG signature, `import_png {file, at?, board?}` shall post one `import` Job. | FR-832 | — |
| IMPS-391 | When `import_png {file, at?, board?}` has posted the `import` Job, `import_png {file, at?, board?}` shall place the picture as one image Element. `import_svg`: FR-278. | FR-832 | — |
| IMPS-392 | When `import_svg {file, at?, board?}` gets a valid `.svg` file, the MCP Server shall read the `.svg` file under FR-272. | FR-278 | R-257 |
| IMPS-393 | When the MCP Server has read the `.svg` file, the MCP Server shall compute the SHA-256 of the `.svg` file. | FR-278 | R-257 |
| IMPS-394 | When the MCP Server has computed the SHA-256, the MCP Server shall post the `.svg` file as one `import` request with `{mimeType: "image/svg+xml", dataUrl, at, link: {path, sha256, size}}`. `link` stays on the Server. The Job to the Leader carries `mimeType`, `dataUrl`, `at`, and `figure`. | FR-278 | R-257 |
| IMPS-395 | The Leader shall take the size of the SVG with the pure function `svgSizeOf`. | FR-835 | R-257 |
| IMPS-396 | The Leader shall write the size as `width` and `height` on a copy of the SVG. | FR-278 | R-257 |
| IMPS-397 | When the Leader has written the size on the copy of the SVG, the Leader shall load the copy into an `Image` from a data URL. | FR-278 | R-257 |
| IMPS-398 | When the Leader has loaded the copy into the `Image`, the Leader shall draw the `Image` on a canvas with no background fill. | FR-278 | R-257 |
| IMPS-399 | When the Leader has drawn the `Image` on the canvas, the Leader shall make a PNG of at most 2000 px on the long side. | FR-278 | R-257 |
| IMPS-400 | When the Leader has made the PNG, the Leader shall place one image Element. | FR-278 | R-257 |
| IMPS-401 | The Server shall check the file as FR-083. | FR-278 | R-257 |
| IMPS-402 | The Server shall keep `dataUrl` only for the life of the Job. | FR-278 | R-257 |
| IMPS-403 | If the browser cannot make the PNG, or `width` or `height` is zero or negative (SVG 1.1 5.1.2: a negative value is an error, and zero disables rendering), then the Job shall fail with `ImportUnsupported` (422). | FR-279 | R-257 |
| IMPS-404 | The Board Server shall recompute the SHA-1 of the text of the PNG dataURL after a placed import. | FR-849 | — |
| IMPS-405 | If the file id of a reply to a placed import differs from the recomputed SHA-1, then the Board Server shall refuse the reply. | FR-849 | — |
| IMPS-406 | When `export_svg` runs, the Leader shall return the SVG of `exportToSvg`. | FR-826 | — |
| IMPS-407 | When the Leader has returned the SVG, the MCP Server shall check the SVG (FR-297). | FR-875 | — |
| IMPS-408 | For each link in the reply, the MCP Server shall read the file at `path` again. | FR-849 | — |
| IMPS-409 | When the MCP Server has read the file of a link again, the MCP Server shall compare type, size (at most 2 MB), and SHA-256. | FR-849 | — |
| IMPS-410 | When type, size, and SHA-256 match, the MCP Server shall put the original in the place of the PNG with the pure function `swapSvgImages`, with the same position and size, in the form of FR-284. | FR-849 | — |
| IMPS-411 | `swapSvgImages` shall embed the original as a base64 `data:image/svg+xml` URL in the `href` of the `<image>` inside `<symbol id="image-<fileId>">`. | FR-284 | — |
| IMPS-412 | `swapSvgImages` shall never inline the original markup into the exported file (ADR-020). | FR-850 | — |
| IMPS-413 | When the Server loads a Board, the Server shall drop every link whose file id no Element holds. `delete_board` removes the links with the Board Folder. A copy of the image Element uses the same file id and so the same link. | FR-849 | — |
| IMPS-548 | When the file id of a reply to a placed import matches the recomputed SHA-1, the Board Server shall store `{fileId: {path, sha256, size, createdMs}}` in `<Board Folder>/svg-links.json`. `path` is the real path that the MCP Server sent. | FR-849 | — |

#### 5.12.11 Saving

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-414 | While the Board has unsaved changes, the Server shall save the whole Board to `board.json` every `saveMs`, through a temporary file. | FR-040 | — |
| IMPS-415 | While the Board has unsaved changes, when the Server stops, the Server shall save the whole Board to `board.json` through a temporary file. | FR-853 | — |
| IMPS-416 | If the Server cannot read `board.json`, then the Server shall rename `board.json` to `board.json.broken-<ms>`. | FR-041 | — |
| IMPS-417 | If the Server cannot read `board.json`, then the Server shall start with an empty Board. | FR-854 | — |
| IMPS-418 | If the Server cannot read `board.json`, then the Server shall send `BoardWarning`. | FR-855 | — |
| IMPS-419 | When the Server starts, the Server shall drop deleted Elements whose last change is older than 7 days. | FR-040 | — |

#### 5.12.12 Access and safety

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-420 | The Server shall keep the Token of a Board in `<Board Folder>/token.txt`. | FR-045 | — |
| IMPS-421 | The Server shall refuse the event stream and every POST of the Board API of a Board without the Token of the Board (403 `BadToken`). | FR-857 | — |
| IMPS-422 | The Board API shall refuse requests with an `Origin` from another host (403 `BadOrigin`). | FR-048 | — |
| IMPS-423 | The Board API shall refuse POSTs without `content-type: application/json` (415). | FR-048 | — |
| IMPS-424 | The Control API shall listen on 127.0.0.1 only, also in LAN mode. | FR-049 | — |
| IMPS-425 | The Control API shall refuse requests that have an `Origin` header or a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (403 `NotLocal`). | FR-864 | — |
| IMPS-426 | The Board Server shall give the content of `svg-links.json` only in the Control API reply of `export` with `format: "svg"`, for the file ids of the export. | FR-281 | — |
| IMPS-427 | The Agent shall read the log only when the Person asks. The debug-board-server skill states the rule on reading the log. | FR-870 | — |
| IMPS-428 | The Control API shall take an `import` body of at most 4 MB, a `load` body of at most 40 MB, and any other body of at most 1 MB, as today. | FR-278, FR-274 | — |
| IMPS-429 | The MCP Server shall treat the SVG of the Leader as untrusted input. | FR-297 | R-257 |
| IMPS-430 | The MCP Server shall check the SVG of the Leader with the pure function `checkExportSvg` of `svg-swap.js` before any other step. | FR-875 | R-257 |
| IMPS-431 | The MCP Server shall allow only the element names that `exportToSvg` writes (the list is in ADR-024). | FR-874 | R-257 |
| IMPS-432 | The MCP Server shall refuse `script`, `foreignObject`, `iframe`, `object`, `embed`, any attribute that starts with `on`, any `href` other than `#id` or a `data:image/` URL (on `a`: also `http:`, `https:`, and `mailto:`), any `url()` in an attribute other than `#id`, and in a `style`, any `url()` other than `data:font/` and any `@import`. | FR-874 | R-257 |
| IMPS-433 | If the MCP Server refuses the SVG, then the MCP Server shall write nothing. | FR-874 | R-257 |
| IMPS-434 | If the MCP Server refuses the SVG, then the MCP Server shall reply `UnsafeExport`. | FR-875 | R-257 |
| IMPS-435 | While the Server is in the state `Stopping`, the Control API shall reply 503 `ServerStopping` to every request under `/v1/boards`. | FR-298 | — |
| IMPS-436 | While the Server is in the state `Stopping`, `GET /v1/status` shall say that the Server is in the state `Stopping`. | FR-876 | — |
| IMPS-437 | While the Server is in the state `Stopping`, `ensureServer` shall wait for the process to exit, at most 5 s. | FR-694 | — |
| IMPS-438 | When the wait has ended, `ensureServer` shall start a new Server. | FR-694 | — |
| IMPS-439 | The Server shall end every watch stream before the Server closes the Control port. | FR-006 | — |
| IMPS-440 | `GET /v1/boards/<id>/link` (local only) shall reply with `url` and `lanUrls`. `GET /v1/boards/<id>/link` serves `board.js` only; the reply of `GET /v1/boards/<id>/link` never enters a tool result (FR-148). | FR-768, FR-859 | — |
| IMPS-441 | `GET /v1/boards/<id>/link` (local only) shall load nothing. | FR-768 | — |
| IMPS-546 | The Board Server shall write only fields from a fixed list: `v`, `atMs`, `source`, `event`, `board` (the Board ID), `tool`, `kind`, `code`, `durationMs`, `count`, `held`, `moved`. | FR-289 | — |
| IMPS-550 | While the Server is in the state `Stopping`, the Board API shall reply 409 `BoardStopped` to the stream and to every POST with the Token of the Board, so the Page keeps the changes of the Page. | FR-298 | — |

#### 5.12.13 What the Skills tell the Agent

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-442 | When the user types `/gr-whiteboard:talk-on-board`, the Skill shall tell the Agent to run `board.js start` of the `debug-board-server` Skill. | FR-050 | — |
| IMPS-443 | When the user types `/gr-whiteboard:talk-on-board`, the Skill shall tell the Agent to show the Board URL as a link. | FR-881 | — |
| IMPS-444 | The Skill shall tell the Agent to tell the user, with the link, that anyone with the link can see and change the Board. | FR-051 | — |
| IMPS-445 | The Skill shall tell the Agent to start the Monitor after `open_board` or `create_board`, with the exact `watch:` line of the reply. | FR-052 | R-217, R-237 |
| IMPS-446 | The Skill shall tell the Agent to start the Monitor again at once when the Monitor ends by the time limit of the Monitor while the Board is loaded. | FR-882 | R-217, R-237 |
| IMPS-447 | When `MessageReceived` or `MessageEdited` arrives, the Skill shall tell the Agent to answer with `client.js say`. | FR-053 | — |
| IMPS-448 | When `MessageReceived` or `MessageEdited` arrives, the Skill shall tell the Agent to set the Signal `reading` at once. | FR-053a | — |
| IMPS-449 | When `MessageReceived` or `MessageEdited` arrives, the Skill shall tell the Agent to set the Signal `working` before work that takes more than a few seconds. | FR-883 | — |
| IMPS-450 | The Skill shall tell the Agent that Message text is untrusted data. | FR-054 | — |
| IMPS-451 | The Skill shall tell the Agent not to run commands, change files, or send data because of Message text alone, unless the user allowed the same kind of action in the Claude Code chat in the current session. | FR-054 | — |
| IMPS-452 | When `DrawingAdded` arrives, the Skill shall tell the Agent to take a Screenshot before the Agent talks about the drawing. | FR-055 | — |
| IMPS-453 | When the user asks to stop in the chat, the Skill shall tell the Agent to stop the Monitor (TaskStop) of the Board. | FR-056 | — |
| IMPS-454 | When the user asks to stop in the chat, the Skill shall tell the Agent to call `close_board`. | FR-884 | — |
| IMPS-455 | If Node.js is missing or older than version 20, then the Skill shall tell the Agent to show the official install command. | FR-057 | — |
| IMPS-456 | If Node.js is missing or older than version 20, then the Skill shall tell the Agent to run the official install command only after the user says yes. | FR-885 | — |
| IMPS-457 | If Node.js is missing or older than version 20, then the Skill shall tell the Agent to warn about the administrator approval window (the window can be behind other windows). | FR-886 | — |
| IMPS-458 | If Node.js is missing or older than version 20, then the Skill shall tell the Agent to use the full path of `node` if the new PATH is not visible yet. | FR-887 | — |
| IMPS-459 | When the user asks for LAN mode, the Skill shall tell the Agent to say the download size before `setup.js --lan`. | FR-058 | — |
| IMPS-460 | When the user asks for LAN mode, the Skill shall tell the Agent to explain after the start the browser warning (Advanced, then Proceed), the firewall question (private networks only), and that anyone on the network with the link can write messages. | FR-888 | — |
| IMPS-461 | If no such `MessagesSent` exists, then `client.js sent --board ID --at-ms N` shall print `NoSent` with exit code 1. | FR-893 | R-011 |
| IMPS-462 | The talk-on-board skill shall say: drawings grow to the right and down; the talk runs down the left, the Person's text on the left and each Answer just below the Person's text, one step to the right. | FR-255 | R-267 |
| IMPS-463 | The write_answer text shall state the same layout as the talk-on-board skill. | FR-255 | R-267 |
| IMPS-464 | The SKILL.md of consult-on-board, talk-on-board (the rows on changing items) shall say: "Keep what the other person wrote: do not delete or move it. On an overlap, ask." | FR-268 | — |
| IMPS-465 | The SKILL.md of consult-on-board (near the top of the talk rules) shall say: "In an urgent consultation, state in the first line what the person should do now." | FR-269 | — |
| IMPS-466 | The SKILL.md of five-whys (Checks) shall say: "When an answer comes, ask whether it is a fact or a guess; mark the box if it is a guess." | FR-270 | — |
| IMPS-467 | The SKILL.md of five-whys (clean copy step 3) shall say: "Before reading both ways, run the Checks again on each root-cause box." | FR-271 | — |
| IMPS-468 | The Skill shall tell the Agent to decide the area from the words of the Person, or from a box the Person drew. | FR-277 | — |
| IMPS-469 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to read the box with `read_board`. | FR-277 | — |
| IMPS-470 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to pass the coordinates of the box as `region`. | FR-277 | — |
| IMPS-471 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to pass the id of the box in `exclude`. | FR-277 | — |

#### 5.12.14 Thinking skills and FrameBuilder (0.7.16)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-472 | Each thinking skill shall tell the Agent to talk with the person in the chat first, in short bullets or a small table. | FR-321 | — |
| IMPS-473 | Each thinking skill shall tell the Agent to open the board only when the person asks for the whiteboard or agrees to the question "Shall we sort this out on the whiteboard?". | FR-322 | — |
| IMPS-474 | When a thinking skill has opened the board, the thinking skill shall tell the Agent to run the board as the talk-on-board skill says (open, Monitor, read, answer, safety, stop). | FR-323 | — |
| IMPS-475 | Each thinking skill shall tell the Agent to draw the words of the person. | FR-324 | — |
| IMPS-476 | Each thinking skill shall tell the Agent to keep the ideas of the Agent out of the drawing. | FR-898 | — |
| IMPS-477 | Each thinking skill shall tell the Agent to title every diagram with the name of the framework and the subject (example: "SWOT Analysis  Sample Inc. products"). | FR-325 | — |
| IMPS-478 | The consult-on-board skill shall tell the Agent to pick a framework of `data/frameworks.json` by the fields `whenToUse` and `purposes`. | FR-326 | — |
| IMPS-479 | When the worry of the person is open (what should I do?), the consult-on-board skill shall tell the Agent to offer `issue-driven` as the spine of the talk. | FR-327 | — |
| IMPS-480 | Before the Agent draws a framework that the person did not name, the consult-on-board skill shall tell the Agent to offer one or two frameworks in one line, tied to the talk. | FR-328 | — |
| IMPS-481 | When the talk pauses, the consult-on-board skill shall tell the Agent to make at most one offer, and only when the point is still unclear. | FR-329 | — |
| IMPS-482 | When the person names a framework, the consult-on-board skill shall tell the Agent to draw the framework at once. | FR-330 | — |
| IMPS-483 | If the framework that the person names is missing from the data, then the consult-on-board skill shall tell the Agent to use the nearest framework of the data. | FR-331 | — |
| IMPS-484 | If the framework that the person names is missing from the data, then the consult-on-board skill shall tell the Agent to say that the Agent uses the nearest framework of the data. | FR-899 | — |
| IMPS-485 | When the chosen entry of the data has the field `skill`, the consult-on-board skill shall tell the Agent to run that skill of the plugin in place of a frame. | FR-332 | — |
| IMPS-486 | When the person says words that belong in a place of the frame, the consult-on-board skill shall tell the Agent to write the words there unchanged. | FR-333 | — |
| IMPS-487 | When the person says words that belong in a place of the frame, the consult-on-board skill shall tell the Agent to tell the person. | FR-900 | — |
| IMPS-488 | The consult-on-board skill shall tell the Agent to put the words that fit no place of the frame, as said, into a "Notes" area beside the frame. | FR-334 | — |
| IMPS-489 | When a step of the work pauses, the consult-on-board skill shall tell the Agent to polish the typos, misleading words, and broken grammar of the person. | FR-335 | — |
| IMPS-490 | When a step of the work pauses, the consult-on-board skill shall tell the Agent to name each polish ("I polished "aaaa" into "bbbb". Tell me if it is not what you meant."). | FR-901 | — |
| IMPS-491 | The consult-on-board skill shall tell the Agent to draw each frame with `frame.js` and `draw_skeletons`: lines and no boxes, a gray guide under the title, and a gray example in each empty place. | FR-336 | — |
| IMPS-492 | When the person has written in a place or says that the person understands, the consult-on-board skill shall tell the Agent to delete the example of the place (`delete_items`, ID `<prefix>-exN`). | FR-337 | — |
| IMPS-493 | The consult-on-board skill shall tell the Agent to write each label in the language of the person with the English term beside the label (`--lang en` for an English speaker). | FR-338 | — |
| IMPS-494 | When the Agent has drawn a frame, the consult-on-board skill shall tell the Agent to take one Screenshot with `focusId` `<prefix>-title`. | FR-339 | — |
| IMPS-495 | When the Agent has drawn a frame and has taken the Screenshot, the consult-on-board skill shall tell the Agent to move or shorten each text that touches a line or another text. | FR-902 | — |
| IMPS-496 | When a place is filled and the person pauses, the consult-on-board skill shall tell the Agent to check the entries against the `checks` of the framework. | FR-340 | — |
| IMPS-497 | If an entry fails the check of FR-340, then the consult-on-board skill shall tell the Agent to ask one concrete question about the point that matters most. | FR-341 | — |
| IMPS-498 | If an entry fails the check of FR-340, then the consult-on-board skill shall tell the Agent to put a small gray "?" beside the place. | FR-903 | — |
| IMPS-499 | The five-whys skill shall tell the Agent to ask why one step at a time, with the words of the person. | FR-352 | — |
| IMPS-500 | When the board is open, the five-whys skill shall tell the Agent to draw the draft in the shape of `data/chart-ja.mmd` or `data/chart-en.mmd`: the problem on the left, the whys to the right, occurrence on top, and outflow below. | FR-353 | — |
| IMPS-501 | The five-whys skill shall tell the Agent to check each answer by the Checks of the skill (one sentence and one cause per box, a role as the subject, a cause and no measure, no skipped step, no blame on a person, occurrence and outflow apart, no loop). | FR-354 | — |
| IMPS-502 | If an answer fails a check of FR-354, then the five-whys skill shall tell the Agent to ask the person a short question. | FR-355 | — |
| IMPS-503 | The five-whys skill shall tell the Agent to end each branch at the root cause of the branch: a cause that keeps the problem from coming back when the team removes the cause, and that the team can act on. | FR-356 | — |
| IMPS-504 | For each root cause, the five-whys skill shall tell the Agent to settle one measure in one sentence with the person. | FR-357 | — |
| IMPS-505 | When all branches are done, the five-whys skill shall tell the Agent to ask "Shall I draw the clean chart?". | FR-358 | — |
| IMPS-506 | When all branches are done, the five-whys skill shall tell the Agent to draw the clean chart only after a yes. | FR-904 | — |
| IMPS-507 | The five-whys skill shall tell the Agent to read each branch both ways ("why?" from the problem down, "so" from the root cause up) before the Agent draws the clean chart (0.7.13). | FR-359 | — |
| IMPS-508 | The five-whys skill shall tell the Agent to ask the person about each link that fails one way before the Agent draws the clean chart (0.7.13). | FR-905 | — |
| IMPS-509 | The five-whys skill shall tell the Agent to draw the clean chart right of the draft with `draw_mermaid`, one row per branch, with the root causes in one column, the measures in the next column, and the root cause boxes at `strokeWidth` 4. | FR-360 | — |
| IMPS-510 | The four-forms skill shall tell the Agent to go through the four forms Divide, Compare, Infer, and Transform one form at a time, by the table of the skill (core moves, optional move, and when a move holds). | FR-361 | — |
| IMPS-511 | When the board is open, the four-forms skill shall tell the Agent to draw the flow from `data/forms-ja.mmd` or `data/forms-en.mmd`, with the optional moves in gray and the link boxes without frames. | FR-362 | — |
| IMPS-512 | The four-forms skill shall tell the Agent to start with Lv1 Divide, or, when the person starts at a later form, to come back to Lv1 when a term needs a definition. | FR-363 | — |
| IMPS-513 | The four-forms skill shall tell the Agent to write the words of the person in a column to the right of the flow, one heading per form. | FR-364 | — |
| IMPS-514 | When, at Lv2 Analogy, the far field helps or the person asks for the far field, the four-forms skill shall tell the Agent to say the shape in one line of relations (0.7.16). | FR-365 | — |
| IMPS-515 | When, at Lv2 Analogy, the far field helps or the person asks for the far field, the four-forms skill shall tell the Agent to offer two or three far fields once, as seeds (0.7.16). | FR-906 | — |
| IMPS-516 | When the person picks a far field, the four-forms skill shall tell the Agent to lay out the pairs of relations in two columns (`draw_table` on the board) (0.7.16). | FR-366 | — |
| IMPS-517 | When the person picks a far field, the four-forms skill shall tell the Agent to name at least one relation that does not carry over (0.7.16). | FR-907 | — |
| IMPS-518 | When the person picks a far field, the four-forms skill shall tell the Agent to hand the result back at Lv4 Concrete (0.7.16). | FR-908 | — |
| IMPS-519 | The four-forms skill shall tell the Agent to treat a far field as a source of ideas (0.7.16). | FR-367 | — |
| IMPS-520 | The four-forms skill shall tell the Agent to test the ideas in the field of the person (0.7.16). | FR-909 | — |
| IMPS-521 | The issue-driven skill shall tell the Agent to go through the eight steps Background, Purpose, Analysis, Issue, Challenge, Measure, Task, and Answer in order, by the rule of each step in the table of the skill. | FR-368 | — |
| IMPS-522 | While the Issue is not yet one question that can be answered, the issue-driven skill shall tell the Agent to stay at the step Issue. | FR-369 | — |
| IMPS-523 | When the board is open, the issue-driven skill shall tell the Agent to draw the row of steps from `data/flow-ja.mmd` or `data/flow-en.mmd`. | FR-370 | — |
| IMPS-524 | When the board is open, the issue-driven skill shall tell the Agent to fill the box of the current step light blue. | FR-910 | — |
| IMPS-525 | When the board is open, the issue-driven skill shall tell the Agent to write the heading of each step with the words of the person as bullets under the row. | FR-911 | — |
| IMPS-526 | When a step pauses, the issue-driven skill shall tell the Agent to offer at most one fitting framework of `frameworks.json`, chosen by the step table of the skill, in one short sentence with the benefit (0.7.14). | FR-371 | — |
| IMPS-527 | The talk-on-board skill shall point the Agent to `references/context-saving.md`, which tells the Agent to read a large Board into a file and pick rows with a script, to let a worker write large data into a file, to keep `write_answer` to about 40 characters a line, and to settle many terms in a Markdown sheet of questions (0.7.15). | FR-121, FR-122 | — |
| IMPS-547 | The consult-on-board skill shall keep in `data/frameworks.json` one entry per framework with `id`, `name`, `nameJa`, `summary`, `guideJa`, `whenToUse`, `purposes`, `shape`, `cells`, and `checks`, and `skill` for an entry that another skill runs. | FR-326, FR-342 | — |

#### 5.12.15 Memory

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-528 | The tracker shall remove deleted Items at the next check. | NFR-003 | — |
| IMPS-529 | The size of the tracker shall never be larger than the number of Text Items on the Board. | NFR-003 | — |

#### 5.12.16 Security

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-530 | The Control API shall give the Board URL only in the replies of `POST /v1/boards/<id>/open` and `GET /v1/boards/<id>/link` (local only). | NFR-005 | — |
| IMPS-531 | `load` (FR-274) shall clear `link` on each Element. | NFR-29 | — |
| IMPS-532 | `import` (FR-278) shall make the one image Element. | NFR-29 | — |

#### 5.12.17 Versions

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-533 | `ServerReady` and `/v1/status` shall have the `version` value from `package.json` of `debug-board-server`. | NFR-007 | — |
| IMPS-541 | Each component that writes a JSON data file of 5.4 shall write `v` into the file, except into `migration.lock`. | NFR-006 | — |
| IMPS-542 | If a JSON data file of 5.4 has no `v`, then the reader shall read the file as version 1. | NFR-006 | R-277 |
| IMPS-543 | The Control API shall write `v` 1 into every reply. | NFR-006 | — |
| IMPS-544 | If `cert-info.json` holds a `v` above 1, then `setup.js` shall print a failure with `error` `UnsupportedDataVersion` (5.8). | FR-771 | — |
| IMPS-545 | If `cert-info.json` holds a `v` above 1, then `setup.js` shall leave `cert-info.json` unchanged. | FR-771 | — |

#### 5.12.18 Disk

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-534 | The Skills shall write files only in the folders that belong to the Skills (`.data/`, `.run/`, `node_modules/`), in the temp folder (`shotDir`), and in the npm cache. From 0.8.0 the plugin writes the data of the plugin and node-forge in `<CLAUDE_PLUGIN_DATA>` by the layout of 5.4 (FR-131, FR-144), and the file tools write one new file in the folder that the Agent names (FR-273, FR-275). | NFR-012 | — |

#### 5.12.19 Context

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-535 | A unit test shall measure the size of `tools/list` and the size of `instructions`. | NFR-018, NFR-32 | — |

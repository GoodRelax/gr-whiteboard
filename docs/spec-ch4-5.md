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

| Code | Component | Responsibility (one sentence) | Ring |
|:---|:---|:---|:---|
| CORE | BoardCore | Decide what a Board change means, with no I/O. | Entity |
| STORE | BoardStorage | Keep Board data and logs on disk. | Adapter |
| HOST | BoardHosting | Run Boards in one process. | Use Case |
| API | ServerApis | Carry requests between HTTP and the Host. | Adapter |
| MCP | McpTools | Give the Agent its tools and its watch. | Adapter |
| PAGE | PageUi | Show a Board in a browser and run its Jobs. | Driver |
| SKILL | SkillsDocs | Tell the Agent and the reader how to use it. | Text |

#### 4.2.1 BoardCore (CORE): pure, `@purity pure`

Files in `skills/debug-board-server/scripts/lib/`. New: `board-id.js`, `address.js`, `table-grid.js`. Changed: `answer-placement.js`, `board-ops.js`, `board-store.js`, `board-diff.js`, `excalidraw-file.js`, `board-files.js` (read only for review; FR-083 stays).

| Public face | Meaning |
|:---|:---|
| `isBoardId(text)`, `isWatcherName(text)`, `resolveWatcherName(names, wanted)` | FR-201, FR-218. |
| `parseAddress(text)` returns `{to: [name]}` or `{to: []}` | FR-223. The text stays as written. |
| `tableGrids(items)`, `locateCell(items, x, y)`, `wrapCellText(text, widthPx)`, `planTableGrowth(elements, textBoxes, stamp)` | FR-184 to FR-187, FR-189. `textBoxes` maps each changed cell to its box. `stamp` carries `nowMs` and a nonce maker, as `planDelete` does. |
| `obstacleBoxes(items)` | FR-189: one box per table; FR-253: a large empty rectangle is free inside and blocked on its border. |
| `checkDraw`, `checkEdit`, `checkDeleteBody`, `planDelete`, `filterDrawResult(list, elements, targets, allowImage, figureId)`, `filterEditResult` | Today's API; `elbowed`, `roundness`, the two arrowheads, `points` on edit; `figureIdsOf`, `itemsOfFigure`. |
| `parseExcalidrawFile(json)`, `planLoad(parsed, at, stamp)` | FR-274. New ids, links kept, one new prefix per table, `dropped` counted. |
| `regionOfFigure(items, figureId)`, `regionAround(item)`, `overlapsRegion(box, region)` | FR-256, FR-257. Half-open. |

`board-ops.js` is 559 lines and grows. `planLoad` goes into `excalidraw-file.js` (it is about the file), and the region functions go into a new `region.js`.

#### 4.2.2 BoardStorage (STORE)

Files: `data-files.js` (keeps `writeFileAtomic`, `readJsonOrNull`, board, files, snapshots), `board-folder.js` (new), `migration.js` (new), `sent-log.js` (new), `svg-links.js` (new), `debug-log.js` (new), `event-sink.js`, `config.js`.

| Public face | Meaning |
|:---|:---|
| `dataLayout(dataRoot)` | All paths of 5.4, one place. |
| `createBoardCatalog(dataRoot, clock)` | Reads every `meta.json` and `token.txt` at start; `list()`, `get(id)`, `add(meta)`, `update(id, patch)`, `remove(id)`, `resolve(id)` (through forwards), `addForward`, `dropExpired`. It writes the file and the memory in one step (FR-238, ADR-021). |
| `moveBoardFolder(from, to)` | The sync rename with 3 tries (FR-206, 4.4.5). |
| `createSnapshotStore(pathsOf)`, `createFileStore(pathsOf)` | Each takes a function that returns the current paths, so no store closes over a folder name (4.5). |
| `migrateIfNeeded(dataRoot)` | FR-204, ADR-023. `board.js`, `setup.js`, and `server.js` call it first. Returns `{migrated}` or throws `MigrationFailed`. |
| `createSentLog(pathsOf)` | `append(event)`, `readAt(atMs)`, `readSince(seq)` returns `{sends, lost}`, `sendCount()`. FR-240. |
| `createSvgLinks(path)` | `add(fileId, link)`, `of(fileIds)`, `pruneTo(fileIdsInUse)`. FR-280, FR-286. |
| `createDebugLog(dataRoot, clock)` | `write(fields)`: filters to the fixed list, rotates at 100 kB, never throws (FR-287 to FR-292). |

`createBoardCatalog` is the one place that knows about `meta.json`. Files keep their current `v` handling, and every reader checks `v` (FR-244).

#### 4.2.3 BoardHosting (HOST)

Files: `server.js` (wiring only, target under 150 lines), `board-host.js` (new), `board-session.js` (new, takes from `main()` of today's `server.js` everything that is one Board, with `takeShot`, `exportBoard`, and the status parts past line 395), `board-hub.js`, `watcher-registry.js` (new), `idle-timer.js`, `operation-log.js`, `message-tracker.js` (unchanged).

| Public face | Meaning |
|:---|:---|
| `createBoardHost({catalog, layout, config, events, clock, debugLog, onEmpty})` | One per process. |
| `host.create(id, title)`, `open(id)`, `close(id, reason)`, `rename(id, patch)`, `archive(id)`, `restore(id)`, `remove(id, confirm)`, `list(archived)` | Lifecycle, all synchronous (ADR-013). |
| `host.sessionFor(id)` | The Loaded `BoardSession`, or throws `BoardStopped` or `NoSuchBoard`. Routes that need a Loaded Board use this. |
| `host.storedView(id)` | Reads of an Unloaded Board from its files: `status()`, `sends`, `excalidrawFile()`. It loads nothing (FR-245). |
| `host.linkOf(id)` | `url` and `lanUrls`, with no load (FR-300). |
| `host.tokenOf(id)` | For the Token check, also for an Unloaded Board. Returns null for an unknown ID. |
| `host.stopAll(reason)` | FR-006. |
| `session.draw/mermaid/edit/deleteItems/undo/say/shot/export/importImage/load/setSignal/status/items/excalidrawFile/sent` | Today's handlers, per Board. |
| `session.addPage(pageId, send, visible, close)`, `removePage`, `receiveElements`, ... | Today's `hub` calls, through the session. `close` lets an unload end the stream. |
| `session.send(pageId)`, `setAutoSend(on)` | Inbox. |
| `session.openWatch(as, sessionKey, writeLine)` returns `{name, close}` | FR-217, FR-218. |
| `session.relocate(id, paths)` | Called by `rename`. It changes the one `paths` value that every store reads through `pathsOf`. A running Job continues with the new paths. |
| `session.isClosed` | True after an unload. A route that awaited a body checks it before it writes (Shared state, 4.5). |

`BoardSession` gets its ports by argument: `events` (adds `board`, feeds `WatcherRegistry`), `clock`, `store`, `nonce`, `debugLog`. It has no import of `http`.

`BoardHub` stays one per session. Changes: `requestShot` takes a Region, new Job kinds `import` and `export`, `setWatchers`, `sendMoved`, `bye(reason)`.

The idle timer stays one per session. `EmptyServerTimer` is one `setTimeout` owned by `BoardHost`. Timers are objects of their own, as the standard asks.

#### 4.2.4 ServerApis (API)

Files: `control-api.js`, `board-api.js`, `http-util.js`, `route-table.js` (new, pure), `lan.js`, `ca-http.js`, `cert.js`, `setup.js`, `board.js`.

- `route-table.js`: `matchControl(method, path)` and `matchBoard(method, path)` return `{name, boardId, rest, maxBodyBytes, isTouch}`. Both APIs today use `switch` on an exact key, which cannot carry an ID. A table of rows also gives the body limits (FR-294) and the touch rule (FR-159) one home.
- `control-api.js`: resolves `<id>`, adds `board`, `sendCount`, `movedFrom` to each reply in one wrapper (FR-241), and serves `POST /v1/debug`, so the log has one writer (FR-290).
- `board-api.js`: order in `route`: Origin, Token (FR-239), body, then the session and its state, so no `await` lies between the session lookup and its use. Page streams live in the session, not in the API object, so an unload can end them.
- A wrapper in `control-api.js` replies 503 `ServerStopping` while `host.isStopping` is true (FR-298).

| Public face | Meaning |
|:---|:---|
| `createBoardApi({host, config, debugLog})` returns `{listen, close}` | The Board API. `server.js` calls it. |
| `createControlApi({host, layout, debugLog})` returns `{listen, close, endStreams}` | The Control API. `endStreams` runs before `close` (FR-298). |
| `matchControl`, `matchBoard` | `route-table.js`, pure. |
| `session.addPage(pageId, send, visible, close)` | The API hands the stream to the session; the session owns it. |
| `lanPaths(layout)` | `cert.js` and `setup.js` take the `lan/` path from `dataLayout`, never by a join of their own. |

- `lan.js`: `boardUrls` and `joinTargets` take `boardId` and `token`. `board.js`: `--board`, `--no-board`, `--show-link`, masks each link (FR-242, FR-266, FR-267).

#### 4.2.5 McpTools (MCP)

Files in `skills/talk-on-board/scripts/`: `mcp.js` (wiring, target under 200 lines), `tools/board-tools.js`, `tools/read-tools.js`, `tools/talk-tools.js`, `tools/draw-tools.js`, `tools/file-tools.js` (all new), `lib/session-state.js` (new), `lib/file-rule.js` (new), `lib/svg-swap.js` (new), `lib/table.js`, `lib/brief.js`, `lib/control-client.js`, `lib/mcp-stdio.js`, `lib/json-schema.js`, `lib/mermaid-pick.js`, `client.js`; `hooks/hooks.json`, `hooks/arm-watch.js` at the plugin root.

- Each `tools/*.js` exports a list of `{name, description, inputSchema, run}`; `mcp.js` concatenates them. A tool's `run(args, context)` gets `context = {control, session, config}`, with no module-level state.
- `session-state.js`: `sessionKey`, `watcherName`, `currentBoard`, `seenSendCounts`, `knownTokens`. `resolveBoard(args)`, `bind(id)`, `noteReply(id, sendCount, movedFrom)` (FR-221), `unreadCount(id, sendCount)`, `markRead(id, sendCount)`.
- `lib/ensure-server.js` (new): `ensureServer(lan)` runs in one place for every tool: start, version check (FR-243), wait for an exit (FR-298), mode rule (FR-213).
- The wrapper in `callTool` appends `unread=N` (FR-221). No tool does that by itself (DRY).
- `file-rule.js`: `readUserFile(file, {types, maxBytes, encoding})`, `resolveUserFolder(folder)`, `writeNewFile(folder, name, data)` with `flag: "wx"`. FR-137 and FR-272 are one rule in one file.
- `svg-swap.js`: `checkExportSvg(svg)` (FR-297) and `swapSvgImages(svg, replacements)`, pure. `checkExportSvg` is a small tag and attribute scanner; no new dependency.
- `table-grid.js` is imported from the server `lib` folder, as `cert.js` already is (mcp.js:24).

#### 4.2.6 PageUi (PAGE)

Files: `page/app.js`, `page/index.html`, and new pure modules `page/lib/status-mark.mjs`, `page/lib/view-guard.mjs`, `page/lib/board-path.mjs`, `page/lib/region-render.mjs`, `page/lib/connection-state.mjs`, `page/lib/scene-import.mjs` (R-240), `page/lib/svg-size.mjs`, `page/lib/export-source.mjs`.

| Module | Public face |
|:---|:---|
| `status-mark.mjs` | `statusMarkOf({isConnected, watcherCount, signal})` returns `stopped`, `unwatched`, `reading`, `working`, or `waiting`. `statusTipOf(mark, names)`. |
| `view-guard.mjs` | `isScrollHeld({isEditing, nowMs, lastInputMs})`: FR-250. |
| `board-path.mjs` | `boardBaseOf(pathname)`, `movedUrlOf(location, id)`. |
| `region-render.mjs` | `exportOptionsOf(job, appState)`: the frame object and padding for one Region. |
| `connection-state.mjs` | The table of 4.4.8 and `nextConnectionState(current, event)`. |
| `scene-import.mjs` | (R-240) `sceneOfFile(file)` with the limits of FR-295, `withoutBoardMarks(elements)`. `pastedSceneOf(text)` for the paste receiver of the GRSMD link (FR-303, R-248). |
| `svg-size.mjs` | `svgSizeOf(text, windowWidth)`: FR-278, R-257. Pure, so SC-212 needs no browser. |
| `export-source.mjs` | Sets `EXCALIDRAW_EXPORT_SOURCE` before Excalidraw loads (FR-293). |

`app.js` keeps React, Excalidraw, and streams. New Job runners: `export`, `import`. `takeShot` and `export` share one renderer (FR-293). The Page holds no table logic (ADR-015). The `import` runner never uses `loadFromBlob`; it draws an `Image` on a canvas (FR-278). `collectChanges` keeps the last copy of each known Element for FR-296.

#### 4.2.7 SkillsDocs (SKILL)

All `SKILL.md` files, `references/context-saving.md`, `consult-on-board/scripts/frame.js` (FR-282 only), `README.md`, `docs/spec-*.md`, plugin manifests, version numbers.

#### 4.2.8 The Page

- Plain browser module. No build. `index.html` has an import map: `react`, `react-dom`, and `@excalidraw/excalidraw` from esm.sh, fixed versions (R-005, NFR-009).
- Excalidraw options: the image tool is on (FR-080); in the top right, the Signal (FR-038: "Claude: reading your text" yellow, "Claude: working on it" blue, "Claude: waiting for you" green; every label is "Claude: verb + object", so it is clear who does what) and a status label ("connected", "this page writes Claude's answers", or "not connected, trying again").
- Answer Job: see FR-028. Screenshot Job: see FR-031, FR-032.
- Draw Job: see FR-090. Edit Job: see FR-098. Mermaid Job: see FR-094, FR-095. The Page imports `@excalidraw/mermaid-to-excalidraw` with a dynamic `import()` at the first Mermaid Job, so Pages without Mermaid load no more code. The import map has the entry `"@excalidraw/mermaid-to-excalidraw": "https://esm.sh/@excalidraw/mermaid-to-excalidraw@2.2.2?deps=mermaid@11.13.0"` (`mermaid` 11.13.0, ruling R-022, NFR-009); the Server lets only the sources of FR-093a reach the Page; the Server puts the new hash of the import map into the Content Security Policy as before (FR-048).
- When a `draw`, `edit`, or `mermaid` result gets 409 from the Server (Job gone, or `SnapshotFailed`), the Page takes its own result off its Board again (as FR-086), so that only the Server's Board counts.

### 4.3 File Structure

The files of each component are in 4.2.

### 4.4 Domain Model

Element: an Excalidraw element as the Page sends it. The Server reads only `id`, `type`, `version`, `versionNonce`, `isDeleted`, `x`, `y`, `width`, `height`, `text`, `containerId`, `updated`, and `customData.grwbKind`. It stores the rest as it is.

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
| `byClaude` | boolean | True for Answers and Claude Items (0.5.0, FR-091). |
| `angle` | number | Rotation in radians (0.5.0, FR-108). |
| `strokeColor`, `backgroundColor` | string | Colors (0.5.0, FR-108). |
| `startId`, `endId` | string or null | Arrows and lines only: the bound shapes (0.5.0, FR-108). |
| `points` | list of [x, y] | Arrows and lines only: the points, relative to `x` and `y`; `width` and `height` are the size of the points (0.5.2, FR-119). |

TrackerState: for each Text Item ID, `reportedText` (null if never reported), `pendingText` (null if the text equals `reportedText`), `pendingSinceMs`; plus `drawingCount` and `notBeforeMs`.

Job: `id` (integer, from 1), `kind` (`answer`, `shot`, and from 0.5.0 `draw`, `edit`, `mermaid`), `text` and `at` (answer), `focusId` (shot), `elements` and `origin` (draw), `changes` (edit), `source` and `origin` (mermaid), `opId` (draw, edit, mermaid), `pageId` (while running), `point` (answer, while running).

Operation (0.5.0): `opId` (integer, from 1, kept across restarts), `kind` (`draw`, `mermaid`, `edit`, `delete`), `atMs`, `changed` (list of `{id, version}`: each Element that the Operation added, changed, or deleted, with its `version` after the Operation), and the Snapshot file. OperationLog keeps a list of at most `undoDepth` Operations; `undo` takes the last one.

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
    Queued --> Running : LeaderFree
    Running --> Done : JobOk
    Running --> Ended : JobFailed
    Running --> Ended : JobTimeout
    Running --> Queued : LeaderLeft
    Queued --> Ended : BoardUnloading
    Running --> Ended : BoardUnloading
    Done --> [*] : resolved
    Ended --> [*] : rejected
```

<!-- generated:JobStateMachine:begin -->
| Event \ State | Queued | Running | Done | Ended |
| --- | --- | --- | --- | --- |
| LeaderFree (a Leader exists and no Job runs) | Running [first in queue] / answer: choose Board Point; draw, mermaid: choose the Origin (5.10.4); send `job` to the Leader; start timer (mermaid, import, export: 2 x `jobTimeoutMs`) | ignore | final | final |
| JobOk | error | Done / answer: merge the Answer, send the Answer to the other Pages, send AnswerPosted; draw, edit, mermaid: filter the result (FR-099, 5.10), write the Snapshot (FR-102), merge, put into the Baseline, send to the other Pages, send OperationApplied; start the next Job | final | final |
| JobFailed | error | Ended / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid); start the next Job | final | final |
| JobTimeout | error | Ended / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid); start the next Job | final | final |
| LeaderLeft | ignore | Queued / front of queue; stop timer; the next Page becomes Leader | final | final |
| BoardUnloading | Ended / reject `Stopping` on a Server stop, `BoardStopped` on an unload | Ended / reject `Stopping` on a Server stop, `BoardStopped` on an unload | final | final |
<!-- generated:JobStateMachine:end -->

#### 4.4.3 TrackedTextStateMachine (one for each Text Item that is not an Answer)

```mermaid
stateDiagram-v2
    [*] --> New : first seen after start
    [*] --> Reported : on the Board at start
    New --> New : TextChanged / restart timer
    New --> Reported : Settled [not blank, not typing] / send MessageReceived
    Reported --> Changed : TextChanged
    Changed --> Changed : TextChanged / restart timer
    Changed --> Reported : Settled [not blank, not typing] / send MessageEdited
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
| Settled | Reported [not blank and not typing] / reportedText = text, send MessageReceived; - [blank or typing] | ignore | Reported [not blank and not typing] / reportedText = text, send MessageEdited; - [blank or typing] | final |
| ItemDeleted | Removed | Removed | Removed | final |
<!-- generated:TrackedTextStateMachine:end -->

A Snapshot write that fails (FR-106) turns JobOk into Ended with `SnapshotFailed`.

#### 4.4.4 OperationLogStateMachine (0.5.0)

```mermaid
stateDiagram-v2
    [*] --> Empty : no Snapshot files at start
    [*] --> Holding : Snapshot files at start
    Empty --> Holding : OperationApplied
    Holding --> Holding : OperationApplied / remove the oldest above undoDepth
    Holding --> Holding : Undo [more than one left]
    Holding --> Empty : Undo [one left]
    Holding --> Holding : UndoConflict [no force] / change nothing
```

<!-- generated:OperationLogStateMachine:begin -->
| Event \ State | Empty | Holding |
| --- | --- | --- |
| OperationApplied | Holding / write Snapshot, add the Operation | - / write Snapshot, add the Operation; remove the oldest Operation and the file of the oldest Operation above `undoDepth` |
| UndoRequested | - / reply 409 `NothingToUndo` | - [no conflict or force, and more than one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; Empty [no conflict or force, and one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; - [conflict and no force] / reply 409 `UndoConflict` with the IDs |
<!-- generated:OperationLogStateMachine:end -->

`Settled` happens when `nowMs - pendingSinceMs >= settleMs`. `TextRestored` happens when the text becomes the same as `reportedText` again. "Typing" means the ID is in `editingIds`: some Page has it open in the text editor (FR-013). A Text Item that first appears with `updatedMs < notBeforeMs` starts in Reported (FR-009a).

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
| BoardUnloading | Stopped | Stopped | final |
<!-- generated:IdleTimerStateMachine:end -->

The states are the existing behavior of `idle-timer.js`, and it starts in Counting. `Stopped` is its final state at unload.

#### 4.4.8 PageConnectionStateMachine (`currentPageConnectionState`), in `app.js`

<!-- generated:PageConnectionStateMachine:begin -->
| Event \ State | Connecting | Connected | Retrying | Closed |
| --- | --- | --- | --- | --- |
| HelloReceived | Connected / flush, show state | - / flush | Connected / flush | error |
| StreamFailed | Retrying / start RetryTimer | Retrying / start RetryTimer | ignore | ignore |
| StreamStale (50 s) | Retrying / start RetryTimer | Retrying / start RetryTimer | ignore | ignore |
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
| ConnectRefused (404, 409) | Ended / print the error line, exit 1 | error | Ended / print WatchLost, exit 1 | final |
| RetryTimerExpired | ignore | ignore | Ended / print WatchLost, exit 1 | final |
<!-- generated:WatchClientStateMachine:end -->

15 cells.

### 4.5 Behavior

#### Message and Answer flow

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
    Server->>Server: tracker: Settled after settleMs
    Server->>Agent: Event MessageReceived (line on the watch stream)
    Agent->>Server: POST /v1/boards/<id>/say {"text": "5"}
    Server->>Page: SSE job {jobId, text, x, y}
    Page->>Page: convertToExcalidrawElements, updateScene
    Page->>Server: POST /b/<id>/api/job {ok, elements}
    Server->>Agent: 200 {ids, x, y}
```

#### Drawing flow (0.5.0)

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

1. The Page reads the Token from `#t=`. Without it, the Page shows "This page needs the full link ...".
2. When the Excalidraw API is ready, the Page opens `GET /b/<id>/api/stream?t=<Token>&page=<random id>`.
3. On `hello`, the Page merges the Board with `reconcileElements` (Excalidraw's rule; it keeps the text that is being typed here), marks the Server versions as known, and sends Elements that the Server does not have yet.
4. After that, on every change, it sends the Elements whose `version` is not the known one.
5. When the stream breaks, the browser opens it again after 2 s. The next `hello` brings the Board again.

#### Order of an unload (0.8.0)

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
| Two first starts | `migration.lock` | FR-204, ADR-023. |

The one lock is `migration.lock`, taken alone, so no lock order. No file transaction holds an external call. A stream write never blocks a step.

### 4.6 Decisions

#### ADR-000: Compare with the smallest design

The smallest design that meets the 0.8.0 requirements: one Server process per Board on its own ports, with one folder each, and the Agent keeps a list of ports. It meets "many Boards" on paper. It fails R-210 (3 fixed ports, one LAN trust), because each process needs its own port and CA trust, and each Page needs its own origin.

The adopted design adds to the 0.7.15 design:

| Added | Rule it serves | Requirement it serves |
|:---|:---|:---|
| `BoardHost` and `BoardSession` | SRP: lifetime of many, behavior of one | R-210, R-216 |
| `BoardCatalog` in memory | R5, no disk read per retry of a Page | FR-233, FR-238 |
| `WatcherRegistry`, watch stream | State belongs to the Server that can report it | R-218, R-220 |
| `sends.json` | SoC: a log is not a data store | R-217, R-237 |
| `route-table.js` | DRY: paths, limits, and touches in one table | FR-200, FR-159, FR-294 |
| Split of `mcp.js` into `tools/*.js` | SRP, file ownership per SUB | R-221, R-223 |
| `page/lib/*.mjs` | R7, unit tests for Page decisions | R-220, R-225 |
| `file-rule.js` | DRY of the file rule | R-235 |
| `svg-links.json`, `svg-swap.js` | No path in an Element (NFR-014) | R-238 |
| `debug-log.js` | SoC: no token use, separate from Events | R-239 |

Not added: a database, a bundler, a WebSocket library, a Page router, an inline SVG cleaner, an event bus, an async lifecycle queue.

#### ADR-001: Own board with the Excalidraw component, no excalidraw.com

- Context: the excalidraw.com terms do not allow bots and scripts, or making and sharing them. Self-hosting the MIT component is allowed.
- Decision: the Server serves its own Page with `@excalidraw/excalidraw`. Nothing calls excalidraw.com (R-001, R-011).
- Result: we must sync Pages ourselves (ADR-002). The name does not start with "Excalidraw" (R-002).

#### ADR-002: The Server keeps the Board; Server-Sent Events and POST

- Context: Pages must see each other's changes. The Agent must see text without a browser.
- Decision: the Server keeps every Element. Pages get changes with Server-Sent Events and send changes with POST. Node only, no dependencies.
- Alternatives: WebSocket (needs a library or much code); a Page as the main copy (the Agent could not read the Board while no Page is open).
- Result: the merge rule must match Excalidraw (FR-021).

#### ADR-003: The Leader Page writes Answers

- Context: the width and height of text depend on fonts. Only a browser measures them right.
- Decision: the first Page writes each Answer with `convertToExcalidrawElements`. When it leaves, the next Page takes over. With no Page, Answers wait (R-007).
- Result: `say` can reply 202 (L-5). A Page that runs a Job must stay open until it ends; otherwise the Job moves to the next Leader.

#### ADR-004: Load the component from esm.sh, fixed versions

- Decision: no build and no install for the default mode (R-005). Versions are in the URLs.
- Result: L-1. The Content Security Policy allows esm.sh and nothing else outside.

#### ADR-005: A Token for every Page, also on this computer

- Context: R-004 asks for a Token for the LAN. On 127.0.0.1, any web site in the user's browser could still send requests to the Server, and other programs on the computer could too.
- Decision: every Page needs the Token. It is in the URL after `#`, so the browser does not send it in requests or in the Referer header. The Board API also checks `Origin` (FR-045, FR-048).
- Result: the user must open the full link once. The Token stays the same across restarts.

#### ADR-006: https only in LAN mode, self-signed, node-forge

- Context: browsers treat http on other computers as not safe, and some functions do not work (R-013). Browsers treat `127.0.0.1` as safe.
- Decision: http on 127.0.0.1 (default); https on all addresses in LAN mode (R-014). `setup.js --lan` installs node-forge (BSD-3-Clause; chosen from its dual license) and makes the certificate (R-015). Node itself makes the key.
- Result: L-2. The default mode needs no npm install.

#### ADR-007: Two Skills in one repository

- Decision: `debug-board-server` runs the Board. `talk-on-board` talks on it and starts the Server when it is not running (R-016). One name, one kind of work.
- Result: both folders must be installed side by side.

#### ADR-008: Apache-2.0 license

- Decision: Apache-2.0, for its patent grant.

#### ADR-009: The Leader lays out new and changed drawings; the Server deletes and undoes (0.5.0)

- Context: text size, text in shapes, arrow bindings, and Mermaid layout need the browser and Excalidraw code (ADR-003). Deletion and undo only change `isDeleted` or copy saved states.
- Decision: `draw`, `edit`, and `mermaid` are Jobs for the Leader, in the same queue as Answers (FR-027). `delete` and `undo` run on the Server, at once, also with no Page.
- Alternatives: the Server makes Elements itself (it cannot measure text, and Excalidraw's binding code would need a copy in Node); all five as Jobs (`undo` would need a Page, and a large deletion would wait behind Answers).
- Result: draw, edit, and Mermaid need an open Page (L-9). They do not wait in the queue with no Page (503 `NoPage`), because the Agent needs the IDs at once and a late drawing confuses people.

#### ADR-010: Mermaid with `@excalidraw/mermaid-to-excalidraw` from esm.sh (0.5.0)

- Context: ruling R-015 of 2026-10-31 (option b): Claude draws with JSON and with Mermaid. The owner: specs come with Mermaid.
- Decision: the Leader loads `@excalidraw/mermaid-to-excalidraw` 2.2.2 with `mermaid` 11.13.0 from esm.sh at the first Mermaid Job (NFR-009, ruling R-022). The Server lets through only six diagram types and no style, class, link, or configuration statements (FR-093a). Version 2.2.2 is the version that Excalidraw 0.18.1 itself uses, so its Skeletons fit our Excalidraw.
- Alternatives: Mermaid in the Server (needs a DOM and many dependencies); a newer package version (2.3.0 and 3.x are younger than two weeks; 2.3.0 with `mermaid` 11.17.2 also gives pictures for state, class, and ER); `mermaid` 11.17.2 with pictures for state, class, and ER, or with those three types as `draw` JSON (options b and c of R-022).
- Result: L-7 (some types become a picture). The page loads about 3 MB more at the first Mermaid Job.

#### ADR-011: A Snapshot of the whole Board, undo per Operation (0.5.0)

- Context: ruling R-016 of 2026-10-31 (option a): before each edit or delete by Claude, the Server saves the whole Board; `undo` restores the Board as it was before Claude's last Operation.
- Decision: the Snapshot file has the whole Board (as the owner asked, and as a copy for a person in an emergency). `undo` copies back only the Elements that the Operation changed, with new versions, so that Pages take them by FR-021. It covers `draw` and `mermaid` too, and keeps the last 20 Operations. An Element that a Person changed after the Operation stops `undo` (FR-104) until the user agrees (`--force`).
- Alternatives: put back the whole Board (it would also throw away a Person's work done after the Operation); undo only one step (a drawing in three steps could not be taken back).
- Result: Answers (`say`) have no undo; the Agent deletes a wrong Answer with `delete`, and that `delete` has its own undo.

---

#### ADR-012: One process, `BoardHost` and `BoardSession`

Decision: as section 4.3. `BoardSession` owns the store, the tracker, the hub, the Jobs, and the idle timer; `BoardHost` owns the set and the limits. Rejected: a child process per Board (ports, memory, LAN trust). Rejected: Board ID as a parameter on every hub call (every function learns about Boards).

#### ADR-013: Lifecycle steps are synchronous

Decision: load, unload, create, rename, archive, restore, and delete use sync file calls and never `await`. The Server already uses sync file calls (`data-files.js`). The stop of the Server is the exception: it awaits `close` of the ports, so it has the state `Stopping` and a guard on every lifecycle request (7.1, FR-298). Consequence: two requests can never interleave inside a lifecycle step, no `loading` or `unloading` state exists, and the state table has 3 states. Cost: a load of a large Board blocks other Boards for its time (NFR-020 bounds it at 2 s for 5000 Elements), and a failing rename blocks for up to 200 ms between tries (with `Atomics.wait`). Accepted: rename is rare, and the Page retries.

The Board Folder holds no open handle (every write closes its file), so the rename can fail only through another program. `CLAUDE_PLUGIN_DATA` is under the user's `.claude` folder, not in a synced folder, by default. Three tries are enough (A12).

#### ADR-014: Watch stream, and sends in a file of their own

`watch` holds one stream to the Control API. The Server knows who watches, because the stream is open. `read_messages` reads `GET .../sends`, because `server.log` holds all Boards, is emptied at each start, and a read must work after a restart (SC-183). 20 Sends per Board cover the gap of a re-armed Monitor, and `read_messages` shows all of them (R-242). `unread` is a difference of two counts, so the Server keeps no per-reader state. An auto-sent Message counts as a Send (FR-299), so the two sending modes meet R-217 and R-236 alike.

#### ADR-015: The Server plans table growth (R-208)

Options: (a) the Leader moves lines (the draft), (b) the Leader measures, the Server moves. With (a), the planner would run in the browser, and the Server must trust a Page for Elements outside the Job. FR-099 refuses that on purpose, so it would need a hole. A Person's edit on a Page that is not the Leader would need a second path. The planner would also be untestable in `node --test` or need a copy in two module systems. With (b), the Leader still measures (only it can, ADR-003), one pure function serves both paths, and each Page shows the same result. The ruling's words are "the page moves the lines": the person sees exactly that. This changes the ruled mechanism, not the behavior, and the owner accepted it (R-243).

#### ADR-016: User paths stay in the MCP Server

The MCP Server reads and writes every path that the Agent names. The Board Server stores links as data and hands them only to the Control API. So no request from the LAN can reach a code path that opens a local file. The cost is that an export travels as JSON over 127.0.0.1, up to 32 MB (the Job limit), which is fine for a file written once.

#### ADR-017: Figure id is `fig-<opId>`

`opId` is unique per Board, comes from `reserveOpId` before the Job starts, and never repeats after undo (R-023, kept across restarts). The Job carries it, the Page stamps it, and `filterDrawResult` stamps it again, so a Job result cannot choose another. `/api/elements` takes any `customData`, so the Server drops `grwbFigure` from an Element that it first sees from a Page (FR-260). The id is unique per Board only, and this also stops a pasted Item from bringing the id of another Board. `customData` is not `groupIds`, so R-206 holds.

#### ADR-018: Tool set

As section 6. The owner's rule is one job per tool (R-223), not a number. Merging tools to save bytes would cost more in wrong calls. NFR-018 and a test hold the cost.

#### ADR-019: One render path; exact crop (R-228, R-235)

A box that the person draws asks for that area, so a crop is exact, and `take_screenshot` behaves the same. `exclude` keeps the person's box out of the picture. `export_png` takes `scale` 1 to 4 with a cap of 8000 px, because the 2000 px cap of a screenshot is for context, not for a file. `export_svg` needs no scale.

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

Any holder of a link can become Leader, and the file lands in the owner's folder. ADR-020 settles the original inside `<image>`; this is a different input, the outer document. The MCP Server checks it with an allow-list that fails closed, before any other step (FR-297). Basis: R3 Defensive Programming (MUST), R8 Input and Injection (MUST). A rule "only from a Leader on this computer" would fail the owner's LAN use.

#### ADR-025: Names before code, TypeScript last (R-251)

Decision: a naming gate stands before step 2: terms and tooltips move to JSON, and the owner reviews the 27 tools and the API names. 0.8.0 stays JavaScript, the receiver of the link is in 0.8.0 (R-248), the button is in 0.8.1, and 0.9.0 moves the code to TypeScript with no change of behavior.

Why: names are cheapest to change before code. 0.8.0 splits `server.js`, `mcp.js`, and `app.js`; moving those to TypeScript first means splitting them twice, and moving them later has the Playwright tests of 0.8.0 as a guard. A failure stays easy to place when a move and a change of behavior never share a release.

Cost: one more reading round for the owner before step 2. R-005 (no build) needs new words from the owner at 0.9.0, because a build for developers comes in; users still build nothing.

#### ADR-26: The reason of FR-009a

- Status: Accepted
- Context: a Page that stayed open can send its Board again after a restart.
- Decision: FR-009a.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-27: The reason of FR-085

- Status: Accepted
- Context: (live test, 0.4.0): Edge froze the Leader in a hidden tab, and every Answer timed out while the iPad page was awake.
- Decision: FR-085.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-28: The reason of FR-028a

- Status: Accepted
- Context: Answers measured before the font loaded were cut at the right end.
- Decision: FR-028a.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-29: The reason of FR-070

- Status: Accepted
- Context: a Person often writes one thought in several texts and drawings, and the Agent answered too early.
- Decision: FR-070.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-30: The reason of FR-075

- Status: Accepted
- Context: (the owner): a Person deleted an arrow in a diagram without noticing, and the wrong diagram would have become the spec.
- Decision: FR-075.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-31: The reason of FR-077

- Status: Accepted
- Context: (the owner): read the new words first to know the situation, then check the other changes.
- Decision: FR-077.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-32: The reason of FR-080

- Status: Accepted
- Context: (the owner): a Person wants to paste a part of a spec and talk about it.
- Decision: FR-080.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-33: The reason of FR-095

- Status: Accepted
- Context: FR-083 refuses SVG files.
- Decision: FR-095.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-34: The reason of FR-103

- Status: Accepted
- Context: the Answer placement (5.5) takes the newest Message by `updated`; in the UAT of 0.5.0, old texts that came back with `updated` now looked newest, and the next Answer went to the top of the Board (UAT-10).
- Decision: FR-103.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-35: The reason of FR-104

- Status: Accepted
- Context: a Person may have worked on Claude's drawing since; `undo` must not throw that work away without a check.
- Decision: FR-104.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-36: The reason of FR-106

- Status: Accepted
- Context: no Operation without a way back.
- Decision: FR-106.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-37: The reason of FR-108

- Status: Accepted
- Context: the Agent must see which shapes an arrow joins before it edits a diagram.
- Decision: FR-108.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-38: The reason of FR-115

- Status: Accepted
- Context: `<br>` was shown as text, and Mermaid measured Japanese labels with its own font, so the boxes were too small and overlapped after FR-094 made them wider.
- Decision: FR-115.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-39: The reason of FR-117

- Status: Accepted
- Context: a shape and its arrow in one `edit` moved the arrow twice, and an arrow with three or more points got one long segment.
- Decision: FR-117.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-40: The reason of FR-118

- Status: Accepted
- Context: Items and labels at the edge of the area were cut.
- Decision: FR-118.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-41: The reason of FR-119

- Status: Accepted
- Context: a vertical line with points `[[0,0],[0,730]]` was `width` 100 and `height` 0, so an Answer was put on it.
- Decision: FR-119.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-42: The reason of FR-120

- Status: Accepted
- Context: the Agent could not see that its Answer went to another place, and Japanese Answers were wider than the Server thought.
- Decision: FR-120.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-43: The reason of FR-121

- Status: Accepted
- Context: the full event took much of the context of the Agent.
- Decision: FR-121.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-44: The reason of FR-137

- Status: Accepted
- Context: the working folder of a plugin MCP Server is not known, and a link could hide another file type (review of 0.6.0).
- Decision: FR-137.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-45: The reason of FR-147

- Status: Accepted
- Context: a file block goes onto the Board, and anyone with the link can read the Board.
- Decision: FR-147.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-46: The reason of FR-164

- Status: Accepted
- Context: the owner asked for it in the UAT.
- Decision: FR-164.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-47: The reason of FR-308

- Status: Accepted
- Context: a Skeleton at x=4582 without `at` landed at (5224, 17516).
- Decision: FR-308.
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
| `--answer-gap-px` | 12 | 0-1000 | Space between a Message and its Answer, and between Answers. |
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

### 5.2 Board API (port `--port`)

Every path below starts with `/b/<id>`, except the row `Page files`. An old ID in `<id>` serves the new Board for 30 days (FR-207).

| Method and path | Token | Body | Reply |
| --------------- | ----- | ---- | ----- |
| `GET /`, `GET /index.html` | no | - | 302 to `/b/default/` (FR-205). |
| Page files: `GET /app.js`, `GET /page/<name>.mjs`, `GET /ca.crt`, `GET /favicon.ico` | no | - | The Page script, its pure modules (an allow-list), and FR-156. |
| `GET /` (under `/b/<id>`) | no | - | The Page (HTML), with the Content Security Policy, for any valid `<id>`, an old ID too (FR-207). |
| `GET /api/stream?t=<Token>&page=<id>` | query | - | As 0.7.15, and: `hello` adds `boardId`, `title`, `watchers {count, names}`, `lineHeight` (FR-320); new event `lineHeight {value}` after `open_board` changes it (FR-319); new events `watchers {count, names}`, `moved {id}`, `unmatched {names}` (FR-224), `bye {reason}` (FR-231); `job` adds the kinds `import` and `export`; `job` of kind `shot` carries `region`, not `focusId`. 403 `BadToken` first (FR-239); 409 `BoardStopped` for an Unloaded Board. |
| `POST /api/elements` | header `x-board-token` | `{page, elements, editingId, debug?}` | `{v, changed}` |
| `POST /api/send` | header | `{page, debug?}` | `{v, sent}` (FR-072), or 409 `BoardStopped` |
| `POST /api/auto-send` | header | `{page, on}` | `{v, autoSend}` |
| `POST /api/visibility` | header | `{page, visible}` | `{v}` |
| `POST /api/activity` | header | `{page, debug?}` | `{v}` |
| `POST /api/files` | header | `{page, files: [...]}` | `{v, added, rejected}` |
| `POST /api/job` | header | as 0.7.15, plus `{page, jobId, ok, png}` or `{page, jobId, ok, svg}` for `export`, `{page, jobId, ok, elements, files}` for `import` | `{v}` |

Bodies: at most 8 MB (`elements`), 32 MB (`job`), and 40 MB (`files`).

### 5.3 Control API (`127.0.0.1:<control-port>`)

Every reply has `v`. In the state `Stopping`, every route under `/v1/boards` replies 503 `ServerStopping` (FR-298). Every reply under `/v1/boards/<id>/` also has `board` and `sendCount`, and `movedFrom` after a forward (FR-207, FR-241).

| Method and path | Body | Reply |
| --------------- | ---- | ----- |
| `GET /v1/status` | - | `{v, state, version, controlApiVersion, lan, port, controlPort, loaded, stored, dataDir, logPath, shotDir}` |
| `POST /v1/stop` | - | 202 `{v}` |
| `POST /v1/debug` | `{tool, code, durationMs, count, board?}` | 200 `{v}`; the fields pass the list of FR-289 |
| `GET /v1/boards?archived=1` | - | `{v, boards: [{id, title, loaded, pageCount, watchers: {count, names}, lastUsedMs}]}` |
| `POST /v1/boards` | `{id, title}` | 201 `{v, id, title}`, or 409 `BoardExists`, `TooManyBoards`, or 400 `InvalidBoardId` |
| `POST /v1/boards/<id>/open` | `{session}` | Loads the Board. `{v, id, title, pageCount, watchers, watcherOfSession, wasLoaded, url, lanUrls}`. `url` and `lanUrls` are for the opener only and never enter a tool result (FR-148). |
| `GET /v1/boards/<id>/link` | - | `{v, url, lanUrls}`; loads nothing (FR-300). |
| `POST /v1/boards/<id>/close` | - | `{v, wasLoaded, serverStopping}` |
| `POST /v1/boards/<id>/archive`, `/restore` | - | `{v}` |
| `POST /v1/boards/<id>/rename` | `{id?, title?}` | `{v, id, title}` |
| `DELETE /v1/boards/<id>` | `{confirm: true}` | `{v}`, or 409 `ConfirmNeeded` |
| `GET /v1/boards/<id>/status` | - | `{v, id, title, lan, pageCount, watchers, queueLength, signal, autoSend, unsent, itemCount, undoCount}` |
| `GET /v1/boards/<id>/watch?as=&session=` | - | A stream, one JSON line per Event (FR-217) |
| `GET /v1/boards/<id>/board` | - | `{v, items, pageCount}` (Item adds `figure`) |
| `GET /v1/boards/<id>/sends?since=` | - | `{v, sends: [{seq, atMs, sent}], lost}` (FR-240) |
| `GET /v1/boards/<id>/sends?atMs=` | - | `{v, sent}`, or 404 `NoSent` (FR-240) |
| `GET /v1/boards/<id>/excalidraw` | - | `{v, file}` (FR-273) |
| `POST /v1/boards/<id>/draw`, `/mermaid` | as 0.7.15 | as 0.7.15, plus `figure` |
| `POST /v1/boards/<id>/edit` | `{changes}`, or `{figure, change}` | as 0.7.15 |
| `POST /v1/boards/<id>/delete` | `{ids}`, `{figure}`, or `{all: true}`, with `confirm?` | as 0.7.15 |
| `POST /v1/boards/<id>/undo`, `/say`, `/signal` | as 0.7.15 | as 0.7.15 |
| `POST /v1/boards/<id>/shot` | `{focusId?, region?, scale?}` | `{v, path}` |
| `POST /v1/boards/<id>/export` | `{format: "png" or "svg", region?, figure?, exclude?, scale?}` | `{v, png, width, height}` or `{v, svg, links: [{fileId, path, sha256, size}]}` |
| `POST /v1/boards/<id>/import` | `{mimeType, dataUrl, at?, link?}` | `{v, opId, figure, ids, x, y, width, height}` |
| `POST /v1/boards/<id>/load` | `{file, at?}` | `{v, opId, figure, count, dropped, x, y, width, height}` |

### 5.4 Data files (`--data`)

```text
<Data Root>/
  data-version.json        {v: 2}
  migration.lock           {pid, startedMs}, only during a migration (FR-204)
  migrating/               the copies of a migration, removed at its end (FR-204)
  .trash/<id>-<ms>/        a Board in deletion, removed at once, or at the next start if a program held it (4.4.5)
  server.log               Events (5.6), UTF-8, emptied at each start
  debug.log, debug.1.log   JSON lines, 100 kB each at most (FR-287 to FR-292)
  aliases.json             {v: 1, forwards: [{oldId, newId, expiresAtMs}]}
  lan/                     ca.crt, ca-key.pem, cert.pem, key.pem, cert-info.json (as 0.7.15)
  boards/<id>/             one Board Folder
    meta.json              {v: 1, id, title, createdMs, lastUsedMs, lineHeight?}
    token.txt              the Token and a line break
    board.json             {v: 1, elements: [...]}
    baseline.json          {v: 1, items: [summary, ...]}
    sends.json             {v: 1, sendCount, sends: [{seq, atMs, sent}]}, the last 20
    svg-links.json         {v: 1, links: {fileId: {path, sha256, size, createdMs}}}
    files/<id>.json        {id, mimeType, dataURL, created}
    snapshots/<opId>.json  as 0.7.15
    exports/whiteboard-YYYYMMDD-HHMMSS.excalidraw   the Board at an idle stop (FR-161)
  archive/<id>/            an archived Board Folder
  board.migrated/          the 0.7.x folder, kept (R-212)
  node_modules/            node-forge (LAN mode only)
```

### 5.5 Rules: where to put an Answer

Like a chat on a phone: the Person's text is on the right, Claude's Answers are on the left (the owner's request in the live test).

1. If `say` has `at`: start at `at`.
2. Else, if the Board has no Items: (100, 100).
3. Else, the anchor is the newest Message (a Text Item that is not an Answer); if there is none, the newest Item that is not an Answer; if there is none, the newest Answer.
4. Start at x = anchor x - `answerIndentPx` (no indent when the anchor is an Answer), y = anchor bottom + `answerGapPx`. On the Board, x may be below 0.
5. The expected size of the Answer is about 0.55 x 20 px per character of its longest line (20 px for a Chinese, Japanese, or Korean character or a full-width form, FR-120), and 25 px per line.
6. While an Item (with a 10 px margin; an arrow or line by the box of its points, FR-119) overlaps that box, move the box down to the bottom of that Item + `max(answerGapPx, 11)`. So a second Answer to the same Message goes below the first.

### 5.6 Events (output, one JSON object per line)

Every Event has `v: 1`, `event`, and `atMs`. Every Event of one Board adds `board`.

| Event | Fields | In the Monitor list |
| ----- | ------ | ------------------- |
| `ServerReady` | `version, lan, port, controlPort, itemCount, lanAddressCount` | yes |
| `ServerStopped` | `reason` (`request`, `lastBoard`, or `noBoard`) | yes |
| `IdleWarning` | `board, stopAtMs` (0.6.1, FR-160) | no |
| `ServerFailed` | `reason, message` (`reason` may be `MigrationFailed`) | yes |
| `MessagesSent` | `messages: [{id, text, x, y, inShape, to}]` (FR-223), `changes: [{kind, id, type, x, y, isAnswer, ...}]` (FR-072, 5.9) | yes |
| `MessageReceived`, `MessageEdited` | `id, text, x, y, inShape, to` (FR-223) (auto sending only) | yes |
| `DrawingAdded` | `drawingCount, added` (auto sending only) | yes |
| `PageJoined`, `PageLeft` | `pageCount` | yes |
| `AnswerQueued` | `jobId, pageCount` | no |
| `AnswerPosted` | `jobId, ids, x, y` | no |
| `AnswerFailed` | `jobId, error, message` | yes |
| `SaveFailed` | `message` | yes |
| `FileRejected` | `id, reason` (FR-083) | yes |
| `JobRetried` | `jobId, kind` (FR-086) | no |
| `OperationApplied` | `opId, kind, count` (`kind`: `draw`, `mermaid`, `edit`, `delete`) (0.5.0) | no |
| `OperationFailed` | `kind, jobId, error, message` (0.5.0; the reply also carries the error) | no |
| `OperationUndone` | `opId, kind, restored, forced` (0.5.0) | no |
| `BoardWarning` | `message` | yes |
| `WatchStarted` | `board, as` (printed by the client, FR-217) | yes |
| `BoardLoaded` | `board, title` | no |
| `BoardRenamed` | `board, oldBoard` | yes |
| `BoardArchived`, `BoardDeleted` | `board` | no |
| `BoardUnloaded` | `board, reason`; for `idle` also `idleMinutes`, `exportPath` (FR-162) | yes |
| `WatchLost` | `board` (printed by the client, FR-219) | yes |
| `WatchReplaced` | `board, as`; last line of a replaced stream (FR-218) | yes |

### 5.7 Errors

| Code | HTTP | When |
| ---- | ---- | ---- |
| `InvalidJson` | 400 | The body is not a JSON object. |
| `InvalidText` | 400 | Text missing, blank, or too long. |
| `InvalidAt` | 400 | `at` is not two numbers. |
| `InvalidSignal` | 400 | Signal is not `reading`, `working`, `waiting`, or `none`. |
| `InvalidScale` | 400 | `shot` has a `scale` that is not a number greater than 0 and at most 1 (FR-123). |
| `BadPageId` | 400 | Page ID missing or wrong. |
| `InvalidElements` | 400 | A `draw` list breaks a rule of 5.10.1. The reply has `index` and `field`. |
| `InvalidChanges` | 400 | An `edit` list breaks a rule of 5.10.2. The reply has `index` and `field`. |
| `InvalidIds` | 400 | `delete` has no `ids` list of 1 to 2000 IDs and no `all: true`, or has both. |
| `InvalidSource` | 400 | Mermaid source missing, blank, or longer than 20000 characters; or a diagram type, `%%{`, or a statement that FR-093a refuses. |
| `UnknownItem` | 409 | An ID of `edit` or `delete` is not an Item on the Board. The reply has `ids`. |
| `DuplicateId` | 409 | A `draw` Skeleton ID is already on the Board and not deleted. The reply has `ids`. |
| `ItemBusy` | 409 | A Person is typing in an Item of `edit` or `delete`. The reply has `ids`. |
| `ConfirmNeeded` | 409 | `delete` of more than 20 Items without `confirm: true`. The reply has `count`. |
| `NothingToUndo` | 409 | `undo` with no Operation left. |
| `UndoConflict` | 409 | An Element of the last Operation changed after it; `undo` without `force: true`. The reply has `ids`. |
| `MermaidError` | 422 | Mermaid cannot read the source. The reply has the Mermaid message (first 300 characters). |
| `MermaidUnsupported` | 422 | The package gave a picture, and the browser could not make a PNG of it (FR-095). |
| `SnapshotFailed` | 500 | The Server could not write the Snapshot file; the Operation did not happen (FR-106). |
| `BadToken` | 403 | Token missing or wrong. |
| `BadOrigin` | 403 | Request from another web site. |
| `NotLocal` | 403 | Control API request from a browser or with a wrong Host. |
| `NotFound` | 404 | Unknown path or method. |
| `UnknownJob` | 409 | A Job result for a Job that does not run on that Page. |
| `TooLarge` | 413 | Body too large. |
| `BadContentType` | 415 | POST without `application/json`. |
| `JobFailed` | 502 | The Leader could not do the Job. |
| `NoPage` | 503 | Screenshot, `draw`, `edit`, or `mermaid` with no open Page. |
| `Stopping` | 503 | The Server is stopping. |
| `JobTimeout` | 504 | The Leader did not finish in time. |
| `Internal` | 500 | Any other error. |

MCP only, with no HTTP status: `NoBoard` (`next: call open_board`), `ServerOutdated` (FR-243), `InvalidPage` (FR-258), `FileExists` (FR-273, FR-275), `UnsafeExport` (FR-297).

Exit codes of `server.js`: 0 ok, 2 `InvalidConfig`, 3 `CertMissing`, 4 `PortInUse`, 6 `Internal`, 7 `MigrationFailed`.

### 5.8 Setup

| Command | Network | Result |
| ------- | ------- | ------ |
| `setup.js --check` | no | `{v, ok, node, nodeOk, lanReady, forge, cert, lanAddresses}` |
| `setup.js --lan` | npm (once) | `{v, ok, step, madeCert, lanAddresses, tail}`. On failure, `step` is `node`, `npm`, or `address`, and `tail` has the last 20 lines of output. |

The default mode needs nothing but Node.js 20 or later. LAN mode downloads node-forge (about 2 MB) into `debug-board-server/node_modules`.

What the Agent shows a new user (Skill `talk-on-board`):
1. The Board URL as a link, and: "Open this link in your browser. Write on the board with the text tool (T). I will answer on the board. Anyone who has the link can see and change the board, so do not share it."
2. A greeting on the Board.
3. In the chat: "Write on the board. Say 'stop' here to end."

### 5.9 Changes since the last Send

The Baseline holds a summary of each item that is not deleted: `id, type, x, y, width, height, angle, text, containerId, isAnswer, style, shape` (`style`: strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, fontSize, fontFamily, textAlign, fileId; `shape`: the points of a line, arrow, or pen drawing, rounded to whole pixels).

| `kind` | When | Fields besides `id, type, x, y, isAnswer` |
| ------ | ---- | ----------------------------------------- |
| (in `messages`) | A new text that is not blank and not an Answer. | `text, inShape` |
| `edited` | The text of an item changed. | `text, oldText`, and `what`/`from`/`style` if it also changed in other ways |
| `deleted` | The item was in the Baseline and is gone now. | `text` (for text) |
| `added` | A new item that is not text. | `width, height` |
| `changed` | `what`: `moved` (x or y by 3 px or more; `from` has the old place), `resized` (width or height by 3 px or more; not for text, whose size follows its words), `rotated` (0.01 rad or more), `restyled` (`style` lists the fields), `reshaped` (other points). | `what, from, style` |

Not listed: smaller moves, version-only changes (for example the order of layers), a text inside a shape that moved with the shape, and items that someone is typing in (they stay for the next Send).

From 0.5.0, each entry also has `byClaude` (FR-092), and the Baseline summary has `byClaude`. The Server puts the result of every Operation and every `undo` into the Baseline at once.

### 5.10 Drawing by Claude (0.5.0)

#### 5.10.1 Skeleton (`draw`)

The `draw` body is `{elements: [Skeleton, ...], at?: {x, y}}`, with 1 to 500 Skeletons. A Skeleton is a JSON object with these fields; any other field is an error (`InvalidElements`, `field` = its name).

| Field | Types | Rule |
| ----- | ----- | ---- |
| `type` | all | Required. One of `rectangle`, `ellipse`, `diamond`, `text`, `arrow`, `line`. |
| `id` | all | Optional. 1 to 64 of `A-Za-z0-9_-`, unique in the list, not on the Board unless deleted (else 409 `DuplicateId`). Without `id`, the Page makes one. |
| `x`, `y` | all | Required numbers, -100000 to 100000. They count from the Origin (5.10.4). |
| `width`, `height` | shapes, arrow, line | Optional numbers, 0 to 20000. Shapes without a size get the size of their label (Excalidraw's rule). |
| `angle` | shapes, text | Optional number of radians, -6.3 to 6.3. |
| `strokeColor`, `backgroundColor` | all | Optional: `#rgb`, `#rrggbb`, or `transparent`. `strokeColor` default `#1971c2` (Answer blue); `backgroundColor` default `transparent`. |
| `fillStyle` | shapes | Optional: `hachure`, `cross-hatch`, `solid`, `zigzag`. |
| `strokeWidth` | all but text | Optional number, 0.5 to 16. |
| `strokeStyle` | all but text | Optional: `solid`, `dashed`, `dotted`. |
| `roughness` | all but text | Optional: 0, 1, or 2. |
| `opacity` | all | Optional integer, 0 to 100. |
| `text` | text | Required for `text`: 1 to `maxTextChars` characters, not blank. |
| `fontSize` | text | Optional number, 8 to 200. Default 20. |
| `fontFamily` | text | Optional: 1, 2, 3, 5, 6, 7, or 8 (Excalidraw 0.18.1 font numbers). Default 5 (Excalifont). |
| `textAlign`, `verticalAlign` | text | Optional: `left`, `center`, `right`; `top`, `middle`, `bottom`. |
| `label` | shapes, arrow | Optional object `{text, fontSize?, strokeColor?, textAlign?, verticalAlign?}` with the same rules as for text. The Page puts the text into the shape (bound text). |
| `points` | arrow, line | Optional list of 2 to 100 points `[x, y]`, counted from the Skeleton `x, y`, each number -100000 to 100000. |
| `start`, `end` | arrow | Optional `{id}`: the ID of a shape (`rectangle`, `ellipse`, `diamond`, or a Board Item of these types, also `text` and `image`) in the same list or on the Board. The arrow binds to it. |
| `startArrowhead`, `endArrowhead` | arrow, line | Optional: null, `arrow`, `bar`, `dot`, `triangle`. Default: none at the start, `arrow` at the end of an arrow. |

Never allowed: the types `image`, `freedraw`, `frame`, `magicframe`, `embeddable`, `iframe`, and the fields `link`, `customData`, `version`, `versionNonce`, `isDeleted`, `boundElements`, `containerId`, `groupIds`, `frameId` (NFR-014). The Server adds the mark (FR-091).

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

The `edit` body is `{changes: [Change, ...]}`, with 1 to 200 Changes. A Change is a JSON object with `id` (an Item on the Board) and at least one other field. One ID appears at most once.

| Field | Rule |
| ----- | ---- |
| `x`, `y` | New place (Board coordinates), -100000 to 100000. Not with `dx`/`dy`. |
| `dx`, `dy` | Move by this many px, -100000 to 100000. Not with `x`/`y`. |
| `width`, `height` | New size, 1 to 20000. Not for `text` (its size follows its words). |
| `angle` | New angle in radians, -6.3 to 6.3. |
| `text` | New text, rules as 5.10.1. Only for a Text Item, or a shape or arrow with bound text (its label changes). A shape or arrow without bound text gets an error (`field` = `text`). |
| `strokeColor`, `backgroundColor`, `fillStyle`, `strokeWidth`, `strokeStyle`, `roughness`, `opacity`, `fontSize`, `fontFamily`, `textAlign` | As 5.10.1, for the types where 5.10.1 allows them. |

Other fields (also `id` changes, `type`, `link`, `customData`, `points`, bindings) are errors. To change a type or the points, the Agent deletes the Item and draws a new one.

#### 5.10.3 Limits

| What | Limit | Error |
| ---- | ----- | ----- |
| Skeletons in one `draw` | 1 to 500 | `InvalidElements` |
| Changes in one `edit` | 1 to 200 | `InvalidChanges` |
| IDs in one `delete` | 1 to 2000 | `InvalidIds` |
| Items in one `delete` without `confirm` | 20 | `ConfirmNeeded` (FR-101) |
| Mermaid source | 1 to 20000 characters | `InvalidSource` |
| Elements in a Job result | 5000 | `JobFailed` |
| Control API body | 1 MB (as before) | `TooLarge` |
| Operations kept for `undo` | `undoDepth` (default 20) | the oldest is removed |
| Mermaid Job time | 2 x `jobTimeoutMs` | `JobTimeout` |

#### 5.10.4 Rule: the Origin

1. If `draw` or `mermaid` has `at`: the Origin is `at`.
2. Else, if the Board has no Items: (100, 100).
3. Else: x = the x of the Answer Board Point for this Board (5.5 steps 3 and 4: the anchor x - `answerIndentPx`), y = the bottom of the lowest Item + 40. So the drawing starts below everything and covers nothing.

For `draw`, the Leader adds the Origin to each Skeleton `x, y`. For `mermaid`, the Leader moves the whole drawing so that its top left corner is at the Origin. The reply has the box of the drawing (`x, y, width, height`).

#### 5.10.5 Client commands

| Command | Input | Request |
| ------- | ----- | ------- |
| `client.js draw [--file PATH] [--at X,Y]` | A JSON list of Skeletons, or `{"elements": [...]}`, from PATH or standard input (UTF-8, byte order mark removed). | `POST /v1/boards/<id>/draw {elements, at?}` |
| `client.js mermaid [--file PATH] [--at X,Y]` | Mermaid source text (one line break at the end removed). | `POST /v1/boards/<id>/mermaid {source, at?}` |
| `client.js edit [--file PATH]` | A JSON list of Changes, or `{"changes": [...]}`. | `POST /v1/boards/<id>/edit {changes}` |
| `client.js delete ID [ID ...] [--confirm]` | IDs as arguments. | `POST /v1/boards/<id>/delete {ids, confirm?}` |
| `client.js delete --all [--confirm]` | - | `POST /v1/boards/<id>/delete {all: true, confirm?}` |
| `client.js undo [--force]` | - | `POST /v1/boards/<id>/undo {force?}` |

The client waits for the reply of `draw`, `edit`, and `mermaid` up to 65 s (two tries of a Mermaid Job with the default `jobTimeoutMs`, plus 5 s; `--timeout-ms N` changes it) and then prints `ClientError`.

Every `client.js` command takes `--board ID` (default `default`), which gives `<id>` in the request paths; `watch` also takes `--as` and `--session`; `--log` stays for `wait` only.

#### 5.10.6 What the Agent does with the replies (Skill)

| Reply | What the Agent does |
| ----- | ------------------- |
| `ConfirmNeeded` | Says the `count` in the Claude Code chat, asks the user, and repeats with `--confirm` only after a yes there (FR-112). |
| `UnknownItem` | Runs `board`, finds the right IDs, and tries once more. |
| `ItemBusy` | Waits until the Person stops typing (the next Send), then tries once more. |
| `UndoConflict` | Takes a Screenshot, tells the user which Items a Person changed, and runs `undo --force` only after the user agrees. |
| `MermaidError` | Fixes the Mermaid source from the message and tries once more; then writes the error as an Answer. |
| `MermaidUnsupported` | Draws the diagram with `draw`, or tells the Person that this Mermaid type works only as a picture (L-7). |
| `NoPage`, `JobTimeout`, `JobFailed` | As for `shot` (ask the user to open or reload the page). |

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

| Tool | Input (JSON Schema, short) | Reply |
| ---- | -------------------------- | ----- |
| `open_board` | `{board, lan?, as?, lineHeight? 1.0-3.0}` | `ok open board=ID title=T pages=N watchers=N names=a,b lan=B lineHeight=X version=V browser=opened|skipped [movedFrom=OLD] [serverVersion=.. pluginVersion=.. restart=needed]`, then the line `watch: <command>` or the field `watching=NAME` (FR-213), and in LAN mode `next:` and `trust:` lines |
| `create_board` | `{id, title, lan?, as?}` | as `open_board`, with `created=true` |
| `list_boards` | `{archived?}` | one tab-separated row per Board: `id title loaded pages watchers lastUsed` |
| `rename_board` | `{board, id?, title?}` | `ok rename board=NEW title=T [movedFrom=OLD]` |
| `archive_board` | `{board}` | `ok archive board=ID` |
| `restore_board` | `{board}` | `ok restore board=ID` |
| `delete_board` | `{board, confirm}` | `ok delete board=ID` |
| `close_board` | `{board?}` | `ok close board=ID wasLoaded=B serverStopped=B` |
| `read_status` | `{board?}` | `state=running|unloaded board=ID title=T version= lan= pageCount= watchers=N names= queueLength= unsent= itemCount= undoCount= signal= [pluginVersion= restart=needed]` |
| `read_messages` | `{atMs?, page?, full?, board?}` | 5.11.4; `sends=N [lost=M]` (FR-240); `msg ID to=a,b "text"` when an Address exists |
| `read_board` | `{fields?, near?, region?, byClaude?, type?, answers?, limit? 1-200, textMax? 0-500, figure?, page?, board?}` | 5.11.4; `shown` is the number of rows sent; a page past the end is `InvalidPage`; `textMax: 0` sends whole texts (FR-310); `figure` (FR-313) |
| `find_cell` | `{x, y, board?}` | `ok cell=PREFIX-rRcC table=PREFIX row=R col=C filled=B box=X,Y,W,H` or `ok cell=none` |
| `write_answer` | `{text 1-2000, at?, board?}` | `ok say ids=ID[,ID] at=X,Y [moved=true requested=X,Y] [replaced=N]` or `queued say pages=0` |
| `show_activity` | `{state, board?}` | `ok signal=STATE` |
| `draw_mermaid` | `{source?, or file? with block? or heading?; stripStyles? (default true), style? ("clean"), at?, board?}` | `ok op=N kind=mermaid figure=fig-N n=N box=X,Y,W,H [image=true] ids=... [stripped=N] [dropped=N] [replaced=N]` |
| `draw_table` | `{rows? (1-40 x 1-10), or file? with block; header?, title?, colWidths?, color?, prefix?, at?, board?}` | `ok op=N kind=table figure=fig-N n=N box=... prefix=P [replaced=N]` |
| `draw_skeletons` | `{elements 1-500, or file? with block? or heading?; at?, board?}` | `ok op=N kind=draw figure=fig-N n=N box=... ids=...` |
| `edit_items` | `{changes 1-200}` or `{set: "ID,ID", color?, bg?, text?, dx?, dy?}` or `{figure, color?, bg?, dx?, dy?}`; `board?` | `ok op=N kind=edit ids=N [tableResizeSkipped=REASON]` |
| `delete_items` | `{ids?, or figure?, or all: true; confirm?, board?}` | `ok op=N kind=delete count=N [asked=N] [withLabels=K]` |
| `undo_operation` | `{force?, board?}` | `ok undo op=N kind=K restored=N` |
| `take_screenshot` | `{focusId?, region?, scale? 0.1-1 (default 0.5), as? image or path, board?}` | an image and `ok shot size=WxH`, or `ok shot path=...` |
| `save_excalidraw` | `{folder, board?}` | `ok save path=...` |
| `load_excalidraw` | `{file, at?, board?}` | `ok op=N kind=load figure=fig-N n=N box=... [dropped=N]` |
| `export_png` | `{folder, region?, figure?, exclude?, scale? 1-4, board?}` | `ok export path=... size=WxH` |
| `export_svg` | `{folder, region?, figure?, exclude?, board?}` | `ok export path=... svg_original=N png_kept=M`, and a line for each picture that stayed PNG |
| `import_png` | `{file, at?, board?}` | `ok op=N kind=import figure=fig-N box=...` |
| `import_svg` | `{file, at?, board?}` | `ok op=N kind=import figure=fig-N box=...` |

Each write reply stays within 300 characters (`write_answer`, `undo_operation`: 200; `show_activity`, `close_board`: 100): `ids=` lists as many IDs as fit, then `+N` for the rest (NFR-015). Colors are names from a closed list: `blue` (`#1971c2`, light `#d0ebff`), `red` (`#e03131`, `#ffc9c9`), `green` (`#2f9e44`, `#b2f2bb`), `orange` (`#f08c00`, `#ffec99`), `gray` (`#868e96`, `#e9ecef`), `black` (`#1e1e1e`, `#e9ecef`); `bg` also takes `none`.

`draw_table` layout: lines, not boxes. Column width = the widest estimated cell (0.6 x 20 px per ASCII character, 20 px per other character, plus 20 px on each side; 60 to 400 px); a longer text gets line breaks at the estimated width (FR-184). Row height = the line count x 25 px plus 20 px above and below. Elements, in order: the title `<prefix>-title` (if any), the header fill `<prefix>-head` (with a header), the horizontal lines `<prefix>-h0` to `-hR`, the vertical lines `<prefix>-v0` to `-vC`, then one free left-aligned text `<prefix>-r<row>c<col>` per non-empty cell. Outer lines and the line under the header: 4 px; inner lines: 2 px. Without `prefix`, the first `tN` that no Item uses. One `draw` Operation, so one `undo_operation` takes the table back. Tables drawn before this version keep their rectangles; nothing converts them. A framework frame is not a `draw_table` table: `frame.js` draws it, without an outer frame (R-209).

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
| `.mcp.json` | The MCP Server `whiteboard`: `node ${CLAUDE_PLUGIN_ROOT}/skills/talk-on-board/scripts/mcp.js`. |
| `hooks/hooks.json` | The PostToolUse hook of FR-222. |

- Install (after a yes in the chat): `claude plugin marketplace add GoodRelax/gr-whiteboard`, then `claude plugin install gr-whiteboard@goodrelax --scope user`, then `/reload-plugins`. Update: `claude plugin marketplace update goodrelax`, `claude plugin update gr-whiteboard@goodrelax`. Remove: `claude plugin uninstall gr-whiteboard@goodrelax --keep-data` (without `--keep-data` the Board is deleted).
- The board watch: the skill starts the `watch:` line of the `open_board` reply with the Monitor tool.
- In LAN mode, `hello` (5.2) has `joinUrls` (the LAN Board URLs), and the Page shows "Join from another device" with a QR code of each URL (FR-154; `qrcode-generator` 2.0.4 from esm.sh, MIT).


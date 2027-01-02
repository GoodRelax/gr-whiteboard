# gr-whiteboard - Specification (Chapters 4 and 5)

First file: [spec-ch1-2.md](spec-ch1-2.md)

## Chapter 4. Architecture

### 4.1 Architecture Concept

The design keeps the rings of 4.1. Dependencies point inward only.

| Ring | What belongs here | Dependencies |
|:---|:---|:---|
| Entity | Rules with no I/O: IDs, Mentions, table grid, placement, operation checks, diffs. All `pure`. | Entity only |
| Use Case | One Board's behavior and the set of Boards, each named as a verb phrase (R2 Naming): `HostBoards`, `RunLoadedBoard`, `SyncPages`, `HandOutJobs`, `RunOperations`, `SendPersonChanges`, `ReceivePageChanges`, `ReadUnloadedBoard`, `ShowArea`, `LimitBoardSize`, `KeepBoardOnDisk`, `KeepOperationLog`, `TrackWatchers`, and in the MCP Server `EnsureServer`. | Entity, and ports passed in; no import of an Adapter or of the I/O modules of Node.js (R-325) |
| Adapter | HTTP, files, stdio, the debug log: `BoardApi`, `ControlApi`, `BoardFolder`, `EventSink`, `DebugLog`, tools of MCP. | Use Case through the public face of the Use Case |
| Framework | `server.js` and `board-server-ports.js` (wiring), `board.js`, `setup.js`, Node `http`, the Page with Excalidraw (`app.js` and the Framework modules of `page/lib`), `mcp.js` (wiring), `client.js`. | everything; nothing depends on the Framework layer |

```mermaid
graph TB
  subgraph Browser
    PAGEF["PageUi: app.js, scene-sync, view-scroller, claude-jobs (Framework)"]
    PAGEA["PageUi: board-api-client, palette-presenter (Adapter)"]
    PAGEE["PageUi: change-sync, edit-plan, element-author (Entity)"]
  end
  subgraph Claude["Claude Code session"]
    MCPF["McpTools: mcp.js, client.js watch (Framework)"]
    MCPA["McpTools: tools/*.js, control-client, brief (Adapter)"]
    MCPU["McpTools: EnsureServer (Use Case)"]
    MCPE["McpTools: SessionState, WatchClientStateMachine, SentMessages (Entity)"]
    HOOK["hooks/hooks.json"]
  end
  subgraph Server["Board Server process"]
    WIRE["BoardHosting: server.js, BoardServerPorts (Framework)"]
    API["ServerApis: BoardApi, ControlApi (Adapter)"]
    HOST["BoardHosting: HostBoards, RunLoadedBoard, SyncPages, HandOutJobs (Use Case)"]
    HOSTE["BoardHosting: ServerStateMachine, BoardLifecycle, OperationLog (Entity)"]
    CORE["BoardChangeRules (Entity)"]
    STORE["FileBoardStorage: BoardFolder, SentLog, SvgLinks, DebugLog (Adapter)"]
  end
  PAGEF -->|"SSE + POST /b/id/..."| API
  MCPA -->|"HTTP 127.0.0.1 /v1/..."| API
  MCPF -->|"stream /v1/boards/id/watch"| API
  HOOK -.->|"Stop and StopFailure: end_turn"| MCPF
  PAGEF --> PAGEA
  PAGEF --> PAGEE
  PAGEA --> PAGEE
  MCPF --> MCPA
  MCPA --> MCPU
  MCPA --> MCPE
  MCPU --> MCPE
  WIRE --> API
  WIRE --> STORE
  WIRE -->|"ports"| HOST
  API --> HOST
  HOST --> HOSTE
  HOST --> CORE
  HOSTE --> CORE
  HOST -.->|"calls the ports"| STORE
  classDef framework fill:#dbe9f6,stroke:#3b6ea5,color:#000
  classDef adapter fill:#e3f1df,stroke:#4a8a3c,color:#000
  classDef usecase fill:#fff2cc,stroke:#b8860b,color:#000
  classDef entity fill:#f8dede,stroke:#a33b3b,color:#000
  class PAGEF,MCPF,WIRE framework
  class PAGEA,MCPA,API,STORE adapter
  class MCPU,HOST usecase
  class PAGEE,MCPE,HOSTE,CORE entity
```

Legend: blue = Framework, green = Adapter, yellow = Use Case, red = Entity (the layers of the table above). A solid arrow is an import or a call in the direction of the dependency; the dotted arrow from the Use Cases to FileBoardStorage is a call through a port which `server.js` passes in, so the dependency points inward (R-325).

### 4.2 Components

Seven components, one SUB each (R-221). Responsibility sentences follow the SRP test of the standard: one phrase after the test removes procedure, scope, and constraint. A component holds modules of several layers; the column Layers counts the modules of each layer, and the module tables of 4.2.1 to 4.2.7 name the layer of each module (R-325). Each UseCase of the second table belongs to the layer Use Case.

| Code | Name | Responsibility (one sentence) | Layers (count of modules) | Public interface | traces |
|:---|:---|:---|:---|:---|:---|
| CORE | BoardChangeRules | Decide what a Board change means, with no I/O. | Entity (19) | 4.2.1 | UC-11, UC-12, UC-13, UC-14, UC-15, UC-17, FR-302, FR-305 |
| STORE | FileBoardStorage | Keep Board data and logs on disk. | Adapter (15), Entity (1) | 4.2.2 | UC-4, UC-5, UC-6, UC-7, UC-17, FR-040, FR-653, FR-287 |
| HOST | BoardHosting | Run Boards in one process. | Use Case (13), Entity (9), Framework (2) | 4.2.3 | UC-1, UC-2, UC-3, UC-4, UC-5, UC-6, UC-7, UC-8, FR-200, FR-211 |
| API | ServerApis | Carry requests between HTTP and the Host. | Adapter (6), Entity (2), Framework (2) | 4.2.4; the paths of 5.2 and 5.3 | UC-9, UC-10, FR-857, FR-048, FR-864 |
| MCP | McpTools | Give the Agent the tools and the watch of the Agent. | Entity (11), Adapter (11), Framework (2), Use Case (1) | 4.2.5; the tools of 5.11.2 | UC-1, UC-12, UC-13, UC-14, UC-21, UC-22, UC-23, UC-24, FR-140 |
| PAGE | PageUi | Show a Board in a browser and run the Jobs of the Board. | Entity (13), Framework (11), Adapter (5) | 4.2.6; the Page at `/b/<id>/` | UC-10, UC-11, UC-19, UC-20, UC-23, FR-171 |
| SKILL | SkillsDocs | Tell the Agent and the reader how to use the gr-whiteboard plugin. | text, and Adapter (1: `frame.js`) | The six Skills and the README | UC-25, UC-26, UC-27, UC-28, FR-054, FR-179 |

Each use case of Chapter 2 has one UseCase with the same name. A UseCase runs through the components of the column "Components"; the public interface is the tool, the command, or the part of the Page which starts the UseCase.

| Name | Responsibility | Public interface | Components | traces |
|:---|:---|:---|:---|:---|
| OpenBoard | Open a stored Board for the user. | `open_board`; `board.js start` | MCP, HOST | UC-1 |
| CreateBoard | Make a new Board and open the Board. | `create_board` | MCP, HOST | UC-2 |
| ListBoards | Show the stored Boards. | `list_boards` | MCP, HOST | UC-3 |
| RenameBoard | Change the ID or the title of a Board. | `rename_board` | MCP, HOST | UC-4 |
| ArchiveBoard | Put a Board into the archive. | `archive_board` | MCP, HOST | UC-5 |
| RestoreBoard | Bring a Board back from the archive. | `unarchive_board` | MCP, HOST | UC-6 |
| DeleteBoard | Delete a Board for good. | `delete_board` | MCP, HOST | UC-7 |
| CloseBoard | Unload a Board. | `close_board` | MCP, HOST | UC-8 |
| StartLanMode | Start LAN mode beside the local address for other devices, with no restart of the Board Server. | `open_board` with `isLanMode`; `setup.js --prepares-lan-mode`; `POST /v1/start-lan-mode`; `board.js start-lan-mode` | MCP, API, HOST | UC-9 |
| JoinFromDevice | Let another device open a Board. | The Join dialog; `GET /b/<id>/` | PAGE, API | UC-10 |
| SendMessage | Carry the changes of a Person to the Agent, and the Answer back. | The Send button; `read_messages`; `write_answer` | PAGE, HOST, MCP | UC-11 |
| LookAtDrawing | Show a drawing to the Agent. | `take_screenshot`; `read_board`; `find_cell_at` | MCP, HOST, PAGE | UC-12 |
| DrawDiagram | Draw a diagram or a table. | `draw_mermaid`; `draw_table`; `draw_skeletons` | MCP, HOST, PAGE | UC-13 |
| ChangeItems | Change Items. | `edit_items` | MCP, HOST, PAGE | UC-14 |
| DeleteItems | Delete Items. | `delete_items` | MCP, HOST | UC-15 |
| ConfirmDeletion | Delete many Items only after a Permission of the user. | `delete_items` with `isDeletionPermitted` | SKILL, HOST | UC-16 |
| UndoChange | Take back the last Operation. | `undo_operation` | MCP, HOST | UC-17 |
| ConfirmForcedUndo | Undo over a change of a Person only after a Permission of the user. | `undo_operation` with `overridesConflict` | SKILL, HOST | UC-18 |
| CheckAgentState | Show what the Agent does. | The Status mark; `show_activity`; `read_status` | PAGE, HOST, MCP | UC-19 |
| AddImage | Put an image of a Person on the Board. | The image tool, a paste, or a drop on the Page | PAGE, API | UC-20 |
| SaveBoardFile | Write a Board to an `.excalidraw` file. | `save_excalidraw` | MCP, HOST | UC-21 |
| LoadBoardFile | Add the Elements of an Excalidraw file (`.excalidraw`, or `.json` such as an unload copy) to a Board. | `load_excalidraw` | MCP, HOST | UC-22 |
| ExportFigure | Write a figure to a PNG or SVG file. | `export_png`; `export_svg` | MCP, HOST, PAGE | UC-23 |
| ImportPicture | Put a PNG or SVG file on a Board. | `import_png`; `import_svg` | MCP, HOST, PAGE | UC-24 |
| SortOutWorry | Lead a person through a business framework. | The Skill `consult-on-board`; `frame.js` | SKILL | UC-25 |
| FindRootCauses | Lead a person to the root causes of a problem. | The Skill `five-whys` | SKILL | UC-26 |
| ThinkWithFourForms | Lead a person through the Four Forms. | The Skill `four-forms` | SKILL | UC-27 |
| FindIssue | Lead a person to the issue of a matter. | The Skill `issue-driven` | SKILL | UC-28 |

#### 4.2.1 BoardChangeRules (CORE): pure, `@purity pure`

Files in `skills/debug-board-server/scripts/lib/`. `board-files.js` stays read only for review (FR-083).

The table lists every module of the component with its layer; the layer is the one that the `Summary:` line of the file names (R-325).

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/lib/board-id.js` | BoardId | Entity | holds the rules for a Board ID and a Watcher name. |
| `scripts/lib/mention.js` | Mention | Entity | reads the names at the end of a Message that say who answers it. |
| `scripts/lib/table-grid.js` | TableGrid | Entity | reads the tables of lines on a Board, finds their cells, and plans how a table grows. |
| `scripts/lib/region.js` | Region | Entity | turns a figure or an Item into an area of the Board and tells which boxes fall in an area. |
| `scripts/lib/figure-form.js` | FigureForm | Entity | reads the Mermaid form of a figure from the summaries of its Board Elements. |
| `scripts/lib/element-shape.js` | ElementShape | Entity | holds the shape that every Element from outside must have before it reaches a Board. |
| `scripts/lib/former-names.js` | FormerNames | Entity | holds the former names that still work (the names of 0.7.x, and the five switches of 0.8.0 until 0.9.0), and turns each one into its new name. |
| `scripts/lib/answer-placement.js` | AnswerPlacement | Entity | finds the Board Point of an Answer. |
| `scripts/lib/operation-plans.js` | OperationPlans | Entity | plans the Elements that an Operation of Claude changes on the Board (delete, undo, the Drawing Start Point, the kept part of a Job result). |
| `scripts/lib/board-store.js` | BoardStore | Entity | holds the Board, every Excalidraw element with the deleted ones, so all Pages agree on what was deleted. |
| `scripts/lib/board-diff.js` | BoardDiff | Entity | lists what changed on the Board since the Baseline, so no change gets past the Agent unseen. |
| `scripts/lib/board-files.js` | BoardFiles | Entity | checks the image files that Pages put on the Board, as pure functions. |
| `scripts/lib/excalidraw-file-load-plan.js` | ExcalidrawFileLoadPlan | Entity | plans the Elements that the load of an `.excalidraw` file adds to a Board: new ids, the links kept, one new prefix per table, and layer indexes above the Board. |
| `scripts/lib/board-id-redirect.js` | BoardIdRedirect | Entity | holds the rules of a Board ID Redirect: it lives 30 days, and a rename keeps one step from each old ID. |
| `scripts/lib/former-data-signs.js` | FormerDataSigns | Entity | decides how sure the signs in a folder make the Board Server that the folder holds the data of 0.7.x, and which place of unclear origin stops a migration. |
| `scripts/lib/app-error.js` | AppError | Entity | is an error with a code of 4.8 and the HTTP status that goes with it, and the word that names a caught error in a log line. |
| `scripts/lib/request-rules.js` | RequestRules | Entity | holds the rules for the values that more than one request of the Control API takes. |
| `scripts/lib/operation-request-rules.js` | OperationRequestRules | Entity | checks the request bodies of the Operations of Claude (draw, mermaid, edit, delete). |
| `scripts/lib/arrange-plan.js` | ArrangePlan | Entity | plans the move of `arrange_figures`: the blocks of the Board in rows that fit an aspect ratio. |

| Public face | Meaning |
|:---|:---|
| `isBoardId(text)`, `isWatcherName(text)`, `watcherNameOf(text)`, `isMentionName(text)`, `resolveWatcherName(watchers, wanted, session)` returns `{name, replaces}` | FR-201, FR-1022, FR-1023, IMPS-299, IMPS-300. `watcherNameOf` returns the name in the form NFC or null. `watchers` is `[{name, session, asked, isOn}]`; `isOn` is false in the 10 s of FR-230; `replaces` is the name of the Watcher of the same session that the new stream replaces, or null. |
| `parseMention(text)` returns `{to: [name]}` or `{to: []}` | FR-223, FR-1024, FR-1025. The text stays as written. |
| `tableGrids(items)`, `locateCell(items, x, y)`, `wrapCellText(text, widthPx, fontSizePx)`, `wrappedCellChanges(changes, elements)`, `planTableGrowth(elements, textBoxes, stamp)`, `freeTablePrefix(ids)` | FR-184 to FR-187, FR-189. `locateCell` returns `{cell, table, row, column, hasTextItem, box}` or null. `planTableGrowth` returns `{changed, grown, skipped: [{table, reason}]}`. `textBoxes` maps each changed cell to the box of the cell. `stamp` carries `nowMs` and `nonces`, a list of new nonces which the caller made before the call, so `planTableGrowth` stays `pure` (R7). |
| `placeAnswer(items, ownIds, gapPx, indentPx, size, {answeredId, stepPx})`, `estimateSize(text, fontSizePx, lineHeight)`, `obstacleBoxes(items, size)` | FR-189: one box per table; FR-253: a rectangle larger than the Answer (`size`) is free inside and blocked on the border of the rectangle. `answeredId` is the Message that the Answer answers (FR-254). |
| `parsedDrawRequest`, `parsedMermaidRequest` returns `{source, at, kind, drawStyle?}`, `parsedEditRequest`, `parsedDeleteRequest`, `planDelete`, `filterDrawResult(list, elements, boardTargets, allowImage, figureId, mermaidKind)`, `filterEditResult` | `elbowed`, `roundness`, the two arrowheads, `points` on edit; `figureIdsOf`, `itemsOfFigure`. `parsedEditRequest` takes `{changes}` or `{figure, change}` and returns a list of Changes. |
| `isElement(value)`, `elementFault(value)`, `cleanElements(list, refusedTypes, hasFile)`, `elementsFromPage(list, board, maxElements)` | IMPS-27, FR-989, FR-1045 to FR-1049. `elementFault` returns the name of the first wrong field or null. |
| `renameFormerFlags(program, argv)`, `renameFormerInputs(toolName, args)`, `renameFormerVariables(env)` | FR-1016 to FR-1018. Each returns the given value with the new names, and `renamedLines`. |
| `figureStampsDropped(incoming, elements)` | FR-626. Runs before `newerElements` and `putElements` on every list of a Page. |
| `foldMoves(changes, baseline, current)`, `figureForm(summaries, kind, board)` | FR-302, FR-305. `foldMoves` runs after `diffBoards` and before the count of the changes, because a rewired arrow with the same points is in no list of `diffBoards`. |
| `parseExcalidrawFile(json)`, `planLoad(parsed, at, stamp)` | FR-274. New ids, links kept, one new prefix per table, `droppedCount` counted. `stamp` is `{nowMs, nonces, newIds, figureId, boardIds, topIndex}`; `newIds` is a list of new Element IDs which the caller made before the call, one per Element of the file, so `planLoad` stays `pure` (R7); `boardIds` holds the IDs of every Element on the Board, and `topIndex` is the highest layer `index` on the Board. |
| `isRegion(value)`, `regionOfFigure(items, figureId)`, `regionAround(item, items)`, `overlapsRegion(box, region)`, `overlapsOf(newItems, items)` | FR-256, FR-257, FR-309. Half-open. |

`planLoad` is in `excalidraw-file-load-plan.js` (Entity; `excalidraw-file-codec.js` keeps only the file format, R-325), and the region functions are in `region.js`.

#### 4.2.2 FileBoardStorage (STORE)

`board-folder-file-store.js` keeps `writeFileAtomic`, `readJsonOrNull`, the Board, the files, and the Snapshots.

The table lists every module of the component with its layer; the layer is the one that the `Summary:` line of the file names (R-325).

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/lib/board-folder-file-store.js` | BoardFolderFileStore | Adapter | reads and writes the data files of one Board Folder. |
| `scripts/lib/board-folder.js` | BoardFolder | Adapter | keeps the paths of the Data Root, the Board Folders, the Board ID Redirects, and the catalog of stored Boards. |
| `scripts/lib/migration.js` | Migration | Adapter | moves the data of 0.7.x to the layout of 0.8.0, once, under a lock file, and brings in the work that 0.7.x did after that as a Board of its own. |
| `scripts/lib/former-data-probe.js` | FormerDataProbe | Adapter | finds the data of 0.7.x under a Data Root: it reads the signs of 0.7.x in a folder. |
| `scripts/lib/former-server.js` | FormerServer | Adapter | runs the migration only while no Server of 0.7.x works on the Data Root. |
| `scripts/lib/file-tree.js` | FileTree | Adapter | copies and removes files and folders with the plain file calls of Node.js. |
| `scripts/lib/file-lock.js` | FileLock | Adapter | is a lock file that one process holds, and that another process takes over when its holder ended. |
| `scripts/lib/server-lock.js` | ServerLock | Adapter | lets only one Board Server work on one Data Root. |
| `scripts/lib/sent-log.js` | SentLog | Adapter | keeps the last 20 Sends of one Board in `<Board Folder>/sends.json`. |
| `scripts/lib/svg-links.js` | SvgLinks | Adapter | keeps the links from image file ids to original SVG files in `<Board Folder>/svg-links.json`. |
| `scripts/lib/debug-log.js` | DebugLog | Adapter | appends one JSON line per debug event to `<Data Root>/debug.log`, always on, across restarts. |
| `scripts/lib/event-sink.js` | EventSink | Adapter | writes one Event per line, with secrets removed first. |
| `scripts/lib/output-format-version.js` | OutputFormatVersion | Entity | holds the format version of an Event and of a reply of the Board Server. |
| `scripts/lib/config.js` | Config | Adapter | reads the Server settings from command-line flags (5.1 of the spec). |
| `scripts/lib/excalidraw-file-codec.js` | ExcalidrawFileCodec | Adapter | reads and writes the `.excalidraw` file format, the format that excalidraw.com opens. |
| `scripts/lib/server-start.js` | ServerStart | Adapter | prepares the files of a start of the Board Server and of LAN mode: `server.log`, `debug.log`, and the LAN certificates. |

| Public face | Meaning |
|:---|:---|
| `dataRootPaths(dataRoot)` | All paths of 5.4, one place; the property `lan` of its result has the paths of the CA and the certificate. |
| `createBoardCatalog(dataRoot, nowMs)` | Reads every `meta.json` and `token.txt` at start; `list()` (stored and archived, each with `isArchived`), `get(id)`, `resolve(id)` returns `{entry, oldBoardId}` or null (through the Board ID Redirects), `pathsOf(id)`, `add(meta)`, `update(id, patch)`, `rename(oldBoardId, newBoardId)`, `archive(id)`, `restore(id)`, `remove(id)` (through `.deleting`), `addRedirect`, `redirectsTo(id)`, `dropExpired`, `refresh(id)` (reads an entry of FR-1037 again), `takeWarnings()`. `createBoardCatalog` writes the file and the memory in one step (IMPS-333, ADR-021). An entry holds the Board Token, so no reply spreads an entry. |
| `moveBoardFolder(from, to)` | The sync rename with 5 tries, 100 ms apart (FR-206, 4.4.5). |
| `createSnapshotStore(pathsOf, nowMs)`, `createFileStore(pathsOf)` | Each takes a function that returns the current paths, so no store closes over a folder name (4.5). |
| `migrateWithNoFormerServer(dataRoot, controlPort, {skipsLaterWork})` | FR-1032, FR-1065, IMPS-618. `board.js`, `setup.js --prepares-lan-mode`, and `server.js` call `migrateWithNoFormerServer` first. `migrateWithNoFormerServer` throws `ServerOutdated` or `PortInUse`, or calls `migrateIfNeeded`. |
| `migrateIfNeeded(dataRoot, {skipsLaterWork})` | IMPS-256, ADR-023. Returns `{migrationOutcome, problemText?}` or throws `MigrationFailed`, also for a `data-version.json` with a `formatVersion` above 2. A `data-version.json` of somebody else counts as no file (FR-1106). `migrationOutcome` is one value: `Done`, `Fresh`, `Migrated`, `DoneByOther`, `LaterWorkImported`, or `LaterWorkLeft` (one value in place of the pair of `migrated` and `state`, R4 Defining States); `problemText` holds the reason of FR-1068. `setup.js --prepares-lan-mode` passes `skipsLaterWork` (IMPS-625). |
| `rememberNotices(dataRoot, texts)` | The write of IMPS-655 for new texts. |
| `checkMigrationDue(dataRoot)`, `checkOldVersionDataBeside(dataRoot)`, `readKeptFolder(dataRoot)`, `readImportedBoards(dataRoot)`, `readKeptFolderNotices(dataRoot)`, `forgetKeptFolder(dataRoot, leftTexts)` | Whether `migrateIfNeeded` would make the Board `default` (IMPS-581, IMPS-582) or the Board of FR-1059; the folder of FR-1035 or FR-1064, or null; `{id, folder}` of each Board of FR-1064; one sentence for each folder (FR-1036); the write of IMPS-587, with the texts which remain. |
| `readFormerDataState(folder)`, `findFormerFolder(layout)`, `readFormerEntries(folder)`, `readFormerControlPorts(layout)` | IMPS-609, IMPS-612, IMPS-618. `readFormerDataState` returns `sure` (two signs), `unsure` (a `board.json` with fewer signs), or `none`. |
| `findUnsureOldVersionData(layout)` returns `{place, hasBoardFile}` or null, `checkFormerWork(folder)`, `hasForeignFiles(layout, folder)` | FR-1056, FR-1067, FR-1084; FR-1086; FR-1108. |
| `copyTree(from, to, tellLeftOut, foldersAbove)`, `removeTree(path)`, `removeFile(path)`, `removeEmptyFolder(path)`, `checkEntryExists(path)` | IMPS-610, IMPS-628. `tellLeftOut(path)` gets each link of FR-1088. |
| `takeFileLock(path, ports, {waitMs, pollMs, isDone})` returns `{release}` or null, `readLockHolder(path, ports)` | IMPS-264, IMPS-613 to IMPS-615, IMPS-649, for both lock files. |
| `takeServerLock(dataRoot)` returns `{release}`, `readServerLockHolder(dataRoot)` | IMPS-569 to IMPS-575. `takeServerLock` throws `DataRootInUse`, or `Internal` for a Data Root which takes no write; `readServerLockHolder` returns the `pid` or null. |
| `createSentLog(pathsOf, nowMs)` | `append(event)` returns `{seq, atMs}`, `markShown({seqs, expiredSendCount})` (FR-1102), `isSaved()` (IMPS-669), `readAt(atMs)`, `readSince(seq)` returns `{sends, expiredSendCount}`, `sendLogSummary()` returns `{sendCount, unreadStartPoint?}` (IMPS-656), `flush()`, `takeWarnings()`. FR-240. `storedLogOf(data)` and `unreadStartPointOf(log)` give the same values from a parsed `sends.json`, also to `read_messages` without a Board Server. `sentContent` is the Event `MessagesSent` without `formatVersion` and `atMs`. |
| `createSvgLinks(pathsOf, nowMs)`, `isPlacedFileId(fileId, dataUrl)` | `add(fileId, originalSvgFile)`, `linksOf(fileIds)`, `pruneTo(fileIdsInUse)`. IMPS-404, IMPS-413. |
| `createDebugLog(dataRoot, nowMs, {isOff})` | With `isOff`, the debug log writes nothing (FR-1111). `write(fields)`: filters to the fixed list, rotates at 100 kB (102,400 bytes), never throws (FR-287 to FR-292). |

`createBoardCatalog` is the one place that knows about `meta.json` and `board-id-redirects.json`. Every JSON data file carries `formatVersion`, a file with neither `formatVersion` nor the former key `v` reads as version 1 (R-277), and every reader checks `formatVersion` (IMPS-541, IMPS-542). `token.txt` and the files of `lan/` in PEM form are plain text, `migration.lock` lives only during a migration, and `server.lock` lives only while a Board Server runs, so `token.txt`, the PEM files, `migration.lock`, and `server.lock` carry no `formatVersion`.

#### 4.2.3 BoardHosting (HOST)

`server.js` holds the wiring only (target under 150 lines); `board-server-ports.js` assembles the ports which `server.js` passes to `createHostBoards`, and HostBoards hands each Use Case its part, so no Use Case imports an Adapter (R-325).

The table lists every module of the component with its layer; the layer is the one that the `Summary:` line of the file names (R-325).

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/server.js` | server.js | Framework | starts the Board Server: it reads the settings, migrates the Data Root, and wires the Host to the two HTTP APIs. |
| `scripts/lib/board-server-ports.js` | BoardServerPorts | Framework | assembles the ports that the Use Cases of the Board Server get: the files of the Board Folders, the `.excalidraw` file format, the line of an Event, the check of an imported file id, the random sources, and the version. |
| `scripts/lib/host-boards.js` | HostBoards | Use Case | holds the set of Boards: it loads, unloads, moves, and limits them, and tells when none is loaded. It creates the shared event dispatcher and passes it to each Loaded Board. |
| `scripts/lib/event-dispatcher.js` | Event dispatcher | Entity | drains the external and raised event queues and stages the outputs of each drain step (4.4 rules 1 to 3). |
| `scripts/lib/server-state-machine.js` | ServerStateMachine | Entity | runs the ServerStateMachine (4.4.1) of the Board Server: the table, one cell per event and state, and one generic dispatcher over the table. |
| `scripts/lib/board-lifecycle.js` | BoardLifecycle | Entity | runs the BoardLifecycleStateMachine (4.4.5) of one stored Board: one generic dispatcher over the table, with a queue of events, the deferred requests of the in-between states, and run-to-completion. |
| `scripts/lib/lan-mode.js` | LanMode | Entity | runs the LanModeStateMachine (4.4.14) of the Board Server: one generic dispatcher over the table, with a queue of events, the deferred requests of `Starting`, and run-to-completion. |
| `scripts/lib/run-loaded-board.js` | RunLoadedBoard | Use Case | runs one Loaded Board: it wires the parts of the Board and gives the public face of the session. |
| `scripts/lib/sync-pages.js` | SyncPages | Use Case | connects the open Pages of one Loaded Board and keeps the Board in step between them. |
| `scripts/lib/hand-out-jobs.js` | HandOutJobs | Use Case | keeps the queue of the Jobs of one Loaded Board and gives each Job to the Leader Page (JobStateMachine). |
| `scripts/lib/run-operations.js` | RunOperations | Use Case | runs the Operations of Claude on one Loaded Board and merges their results. |
| `scripts/lib/send-person-changes.js` | SendPersonChanges | Use Case | carries the changes of the Persons on one Loaded Board to the Agent as Sends. |
| `scripts/lib/receive-page-changes.js` | ReceivePageChanges | Use Case | takes the Elements and the image files that the Pages send into one Loaded Board. |
| `scripts/lib/read-unloaded-board.js` | ReadUnloadedBoard | Use Case | answers the reads of a Board from its files, with no load. |
| `scripts/lib/show-area.js` | ShowArea | Use Case | shows an area of one Loaded Board as a picture or in the view of the Pages. |
| `scripts/lib/limit-board-size.js` | LimitBoardSize | Use Case | keeps the Elements of one Loaded Board within the limits of a Board. |
| `scripts/lib/keep-board-on-disk.js` | KeepBoardOnDisk | Use Case | keeps the data of one Loaded Board on disk. |
| `scripts/lib/keep-operation-log.js` | KeepOperationLog | Use Case | keeps the OperationLog of one Loaded Board in step with its Snapshot files. |
| `scripts/lib/operation-log.js` | OperationLog | Entity | holds the Operations that undo can take back (the OperationLogStateMachine of 4.4: no Operation is Empty, else Holding) and decides each step of the log, with no I/O. |
| `scripts/lib/track-watchers.js` | TrackWatchers | Use Case | keeps the watch streams of one Loaded Board and tells who watches it. |
| `scripts/lib/aside-notes.js` | AsideNotes | Entity | keeps what the user has to hear about the files of a Board that the Server left out or set aside. |
| `scripts/lib/idle-timer.js` | IdleTimer | Entity | runs the BoardIdleStateMachine (4.4.7) of one Loaded Board: it warns the Pages `warnMs` before the end and asks for the unload when nobody touched the Board for `idleMs`. |
| `scripts/lib/message-tracker.js` | MessageTracker | Entity | decides which Text Items are new or changed Messages (TrackedTextStateMachine, 3.4.2). |
| `scripts/lib/board-signal.js` | BoardSignal | Entity | runs the BoardSignalStateMachine (4.4.11) of one Loaded Board, the one owner of its Signal, and the AliveCheckStateMachine (4.4.13) of each session of the Board. |
| `scripts/lib/timer-state-machine.js` | TimerStateMachine | Entity | is one timer of the Board Server: it raises the event of its owner machine once its duration has passed after its last start. |

| Public face | Meaning |
|:---|:---|
| `createHostBoards({catalog, config, events, clock, debugLog, networkOf, keptFolder, startNotices, onKeptFolderTold, onNoticesLeft, onEmpty})` | One per process. The paths come from `catalog`; `networkOf()` gives the LAN addresses and the CA port for the links. `onKeptFolderTold(leftTexts)` runs with the reply of IMPS-586 and gets the texts which no reply has held yet. `startNotices` holds the texts of the start (FR-1036, FR-1068, FR-1091, FR-1107, FR-1108, FR-1112) for the reply of IMPS-631. `onNoticesLeft(texts)` gets the texts of FR-1100 when a new text comes and at the stop. |
| `createAsideNotes(onAdded)` | `onAdded()` runs after each `add`. `add(id, text, line)`, `takeTexts(id)`, `takeLines(id)`, `takeAllTexts()`, `move(oldId, newId)`, `forget(id)`: the texts of FR-1071 and the Events of FR-1072, each once. |
| `host.create({id, title})`, `open(id, {sessionKey, lineHeight})`, `close(id, reason)`, `rename(id, {id, title})`, `archive(id)`, `restore(id)`, `remove(id, {isDeletionPermitted})`, `list({isArchivedToo})` | Lifecycle: synchronous file calls whose results come back as events of the BoardLifecycleStateMachine (ADR-013, 4.4.5). Each call returns a Promise of the reply; the Promise settles when the request leaves the in-between state, so a folder move may wait for the FolderMoveRetryTimer. With no such wait, the machine ends within the call. The Host checks the ID rule, the state, and `maxStoredBoardCount` (5.1); the catalog does not. |
| `host.lifecycleStateOf(id)` | `currentBoardLifecycleState` of the Board (4.4.5), or null for an unknown ID; for the tests and the status. |
| `host.resolve(id)`, `host.sendStateOf(id)`, `host.status()`, `host.isStopping` | For the routes: an ID through Board ID Redirects (FR-207), the `sendCount` of IMPS-340 and the `unreadStartPoint` of IMPS-656, `GET /v1/status`, and FR-298. |
| `host.sessionFor(id)` | The Loaded `RunLoadedBoard`, or throws `BoardNotLoaded` or `UnknownBoard`. Routes that need a Loaded Board use `host.sessionFor`. |
| `host.readUnloadedBoard(id)` | Reads of an Unloaded Board from the files of the Board: `status()`, `sends`, `excalidrawFile()`, and the note `markSendsShown(shown)` (IMPS-659). `host.readUnloadedBoard` loads nothing (FR-245). |
| `host.linkOf(id)` | `url` and `lanUrls`, with no load (IMPS-440). |
| `host.startLanMode()` | FR-1222: one LanModeRequested to the LanModeStateMachine of the Host (4.4.14). Returns a Promise of the reply of IMPS-732, or rejects with `CertMissing` or `PortInUse` (IMPS-733), with `Internal` (IMPS-737), or with `ServerStopping`. The Host owns the LanModeStateMachine; the Board API opens the ports. |
| `host.tokenOf(id)` | For the Board Token check, also for an Unloaded Board. Returns null for an unknown ID. |
| `host.stopAll(reason)` | FR-006. |
| `session.draw/drawMermaid/edit/deleteItems/undo/writeAnswer/takeScreenshot/exportArea/importImage/loadExcalidraw/postActivity/status/items/excalidrawFile/sends/markSendsShown/sendState/touch` | The behavior of one Loaded Board. Each takes the checked body. |
| `session.addPage(pageId, send, isPageVisible, close)` returns `{remove}`; `receiveElements`, `receiveFiles`, `finishJob`, `setVisible` | The stream calls, through the session. `close` lets an unload end the stream. `remove` does nothing when another stream took the Page ID. |
| `session.send(pageId)`, `setAutoSend(isAutoSendOn)` | The Send and the Send status. |
| `session.openWatch(watcherName, sessionKey, writeLine, endStream)` returns `{name, close}` | IMPS-297, IMPS-299, FR-219: the session writes the last line and ends the stream. |
| `session.beginUnload(reason)` returns `{detail, isSaved}`, `session.resumeAfterSaveFailed()`, `session.finishUnload(detail)` | The steps of the order of an unload (4.5): `beginUnload` runs steps 1 to 4, `resumeAfterSaveFailed` starts the WarnTimer and the IdleTimer again after `SaveFailed`, and `finishUnload` runs steps 5 to 7. |
| `session.relocate(id)` | `rename` calls `session.relocate`. `session.relocate` changes the ID of the session; every store reads `catalog.pathsOf(<ID>)` through `pathsOf`. A running Job continues with the new paths. |
| `session.isClosed` | True after an unload. A route that awaited a body checks `session.isClosed` before the route writes (Shared state, 4.5). |

`RunLoadedBoard` gets the ports by argument: `events` (adds `board`, feeds `TrackWatchers`), `clock`, `ports` (`store`, `excalidrawFormat`, `eventLine`, `isPlacedFileId`, from `board-server-ports.js`), `nonce`, `newId`, `debugLog`. No Use Case imports `http`, `fs`, `path`, `crypto`, or an Adapter (R-325).

`SyncPages` and `HandOutJobs` are one per session each (R-325: a change of the sync of the Pages and a change of the Job queue are two reasons to change). `HandOutJobs`: `requestScreenshot` takes a Region, Job kinds `import` and `export`. `SyncPages`: `setWatchers`, `sendBoardIdChanged`, `closeStreams(reason)`.

Each timer of 4.4.12 is a TimerStateMachine of the timer's own: the HostBoards owns the EmptyServerTimer, and each session owns the timers of the session (R4 Actions and Timers).

#### 4.2.4 ServerApis (API)

The table lists every module of the component with its layer; the layer is the one that the `Summary:` line of the file names (R-325).

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/lib/control-api.js` | ControlApi | Adapter | is the local API for the MCP Server, client.js, and board.js (5.3 of the spec). |
| `scripts/lib/board-api.js` | BoardApi | Adapter | serves the Page and carries the requests of the Pages to the session of their Board (5.2 of the spec). |
| `scripts/lib/http-server-transport.js` | HttpServerTransport | Adapter | holds the HTTP helpers that the Board API and the Control API share. |
| `scripts/lib/route-table.js` | RouteTable | Adapter | names every route of the Board API and the Control API, with its body limit and its touch rule. |
| `scripts/lib/page-library-fetcher.js` | PageLibraryFetcher | Adapter | fetches the libraries of the Page into the Data Root at the first start, checks each file against the list of the plugin, and finds the checked file of a path (FR-1248, IMPS-754 to IMPS-760). |
| `scripts/lib/esm-module-rules.js` | EsmModuleRules | Entity | reads the import specifiers of an esm.sh module, gives each address of esm.sh its path under `packages/`, and writes a module so that it names the copies on the Board Server (IMPS-752, IMPS-756). |
| `scripts/lib/npm-tarball.js` | NpmTarball | Adapter | checks an npm tarball against its `integrity`, and reads its files (IMPS-752, IMPS-756). |
| `scripts/lib/lan.js` | Lan | Entity | chooses the LAN addresses of this computer and makes the links of one Board. |
| `scripts/lib/cert.js` | Cert | Adapter | makes and checks the certificates of LAN mode: a small CA of this plugin signs the server certificate. |
| `scripts/lib/cert-lifetime.js` | CertLifetime | Entity | holds the end of LAN mode and the deprecated years of its keys, as rules with no I/O. |
| `scripts/lib/ca-http.js` | CaHttp | Adapter | serves the CA certificate of LAN mode, and nothing else, over plain http on its own port. |
| `scripts/setup.js` | setup.js | Framework | makes LAN mode ready (5.8 of the spec), and prints one JSON line. |
| `scripts/board.js` | board.js | Framework | starts and stops the Board Server, the same way in bash, PowerShell, and cmd, and prints one JSON line. |

- `route-table.js`: `matchControl(method, path)` and `matchBoard(method, path)` return `{name, boardId, rest, maxBodyBytes, isTouch}`. A `switch` on an exact key cannot carry an ID. A table of rows also gives the body limits (IMPS-428) and the touch rule (FR-159) one home.
- `control-api.js`: resolves `<id>`, adds `board`, `sendCount`, `unreadStartPoint`, `oldBoardId` to each reply in one wrapper (IMPS-340, IMPS-656), and serves `POST /v1/debug-log`, so the log has one writer (IMPS-355).
- `board-api.js`: order in `route`: Origin, Board Token (IMPS-334), body, then the session and the state of the session, where an unknown ID compares with a random text, so the reply and the status are the same; no `await` lies between the session lookup and the use of the session. Page streams live in the session, not in the API object, so an unload can end the Page streams.
- A wrapper in `control-api.js` replies 503 `ServerStopping` while `host.isStopping` is true (FR-298).

| Public face | Meaning |
|:---|:---|
| `createBoardApi({host, config, clock, pageDir, pageLibraryFetcher, redact, debugLog})` returns `{listen, listenLan, close}` | The Board API. `server.js` calls `createBoardApi`. `listen()` binds `--port` on 127.0.0.1 with http (FR-044). `listenLan({tls, caDer})` binds `--lan-port` on all addresses with https and, with a CA, `--ca-port` (FR-046, FR-166); the LanModeStateMachine calls `listenLan` (4.4.14). `closeLan()` closes the ports of LAN mode after a failed start (FR-1227) and at the end of the server certificate (FR-1238). `close()` closes every bound port (FR-1229). |
| `createControlApi({host, config, clock, redact, debugLog, onStop})` returns `{listen, close, endStreams}` | The Control API. `onStop` runs after the 202 of `POST /v1/stop`. `endStreams` runs before `close` (FR-298). |
| `matchControl`, `matchBoard` | `route-table.js`, pure. |
| `session.addPage(pageId, send, isPageVisible, close)` | The API hands the stream to the session; the session owns the stream. The API calls `remove` of the result when the request closes. |
| `boardUrls({isLanMode, port, lanPort, token, lanAddresses, boardId})`, `lanLinksOf({interfaces, lanPort, caPort, token, routeAddress, boardId})` | `lan.js`, pure. `url` is always `http://127.0.0.1:<port>/b/<id>/#t=...` (FR-044); `lanUrls` and `lanLinks` use `https://<LAN address>:<lan-port>` and stay empty while LAN mode is off. The Host calls both. `setup.js` and `board.js` take the `lan/` paths from `layout.lan`, never by a join in `setup.js` or `board.js`. |

- `board.js`: `--board`, `--skips-board`, `--shows-link`, masks each link (FR-242, FR-266, FR-267).

#### 4.2.5 McpTools (MCP)

Files in `skills/talk-on-board/scripts/`, with `hooks/hooks.json` at the plugin root. `mcp.js` holds the wiring (target under 200 lines).

The table lists every module of the component with its layer; the layer is the one that the `Summary:` line of the file names (R-325).

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/mcp.js` | McpServer | Framework | wires the tools of the MCP server board-control and speaks JSON-RPC over stdio. |
| `hooks/hooks.json` | Claude Code Hooks | Framework | calls the internal `end_turn` tool of the session on `Stop` and `StopFailure` (IMPS-775). |
| `scripts/client.js` | BoardClient | Framework | is the command line of the Control API: for debugging, for tests, and for the watch that the Monitor tool runs. |
| `scripts/tools/board-tools.js` | BoardTools | Adapter | holds the tools that open, list, rename, archive, and delete Boards. |
| `scripts/tools/draw-tools.js` | DrawTools | Adapter | holds the tools that draw, change, and delete Items, and take that back. |
| `scripts/tools/file-tools.js` | FileTools | Adapter | holds the six tools that read and write files of the user. |
| `scripts/tools/framework-tools.js` | FrameworkTools | Adapter | hold the tool `draw_framework`, which draws the frame of one framework of frameworks.json. |
| `scripts/tools/read-tools.js` | ReadTools | Adapter | holds the tools that read a Board: its state, its Sends, its Items, one table cell, and a picture. |
| `scripts/tools/talk-tools.js` | TalkTools | Adapter | holds the tools that answer on a Board and show what Claude does. |
| `scripts/lib/activity-sender.js` | ActivitySender | Adapter | runs one ActivitySenderStateMachine per Board instance to send the activity posts in order (4.4.16). |
| `scripts/lib/brief.js` | Brief | Adapter | chooses the few fields that the Agent needs and writes them as JSON (the CLI) or as short text lines (the MCP Server). |
| `scripts/lib/control-client.js` | ControlClient | Adapter | calls the Control API of the Board Server on 127.0.0.1 and turns its errors into tool errors. |
| `scripts/lib/ensure-server.js` | EnsureServer | Use Case | is the one step before every tool call: a running Server of the right version and state, and LAN mode when the tool asks for it. |
| `scripts/lib/file-rule.js` | FileRule | Adapter | is the one rule for every path that the Agent names: what a tool may read and where it may write. |
| `scripts/lib/frame-builder.js` | FrameBuilder | Entity | make the Skeletons of the one table builder and of the frame of each framework shape. |
| `scripts/lib/json-schema.js` | JsonSchema | Entity | checks a value against the small part of JSON Schema that the tools use, and holds the fields that several tools share. |
| `scripts/lib/mcp-stdio.js` | McpStdio | Adapter | speaks JSON-RPC 2.0 over standard input and output, one JSON object per line. |
| `scripts/lib/mermaid-pick.js` | MermaidPick | Entity | finds the Mermaid blocks, the JSON blocks, and the tables of a Markdown text, and cleans a Mermaid source. |
| `scripts/lib/reply-word.js` | ReplyWord | Entity | holds the rule that a value from the Board never breaks a line of a reply of a tool. |
| `scripts/lib/sent-messages.js` | SentMessages | Entity | reads the Messages of a kept Send and chooses the Sends that a read of the Agent shows. |
| `scripts/lib/session-state.js` | SessionState | Entity | keeps what one Claude Code session knows: the Current Board, the seen Sends, and the Tokens to hide. |
| `scripts/lib/signal-timer.js` | SignalTimer | Entity | defines the AgentActivityStateMachine table (4.4.10) and runs one instance per Board. |
| `scripts/lib/board-renames.js` | BoardRenames | Entity | leads each former Board ID that a rename or a redirect taught to the current Board ID, and forgets a deleted Board. |
| `scripts/lib/svg-swap.js` | SvgSwap | Entity | checks the SVG that a Leader made and puts original SVG files in the place of their PNG pictures. |
| `scripts/lib/table.js` | TableBuilder | Entity | make the Skeletons of a `draw_table` table with the one table builder of frame-builder.js. |
| `scripts/lib/tool-error.js` | ToolError | Entity | is the error of a tool call: an error code, the rest of the first line, and the `next:` hint. |
| `scripts/lib/watch-client-state-machine.js` | WatchClientStateMachine | Entity | holds the WatchClientStateMachine (4.4.9) of one `client.js watch` as a table, the cell of each pair of a state and an event, and the choice of the Sends that a broken stream missed. |

- Each `tools/*.js` exports a list of `{name, description, inputSchema, run}`; `mcp.js` concatenates the lists. A tool's `run(args, context)` gets `context = {control, session, config}`, with no module-level state.
- `session-state.js`: `sessionKey`, `watcherName`, `currentBoardId`, `seenSendCounts`, `readAheadSeqs`, `knownTokens`. The seen count of a Board is the highest number below which no Send is unread; `readAheadSeqs` holds the numbers above the seen count which a read with `sentAtMs`, or a read of another session before the first reply, has shown. `resolveBoard(args)`, `bind(id)`, `noteReply(id, sendCount, oldBoardId, unreadStartPoint)` (FR-221, FR-727), `unreadCount(id, sendCount)`, `markRead(id, sendCount, answeredId)` (FR-760), `markSendRead(id, seq)` (FR-763), `readAheadOf(id)` (FR-757), `noteShownPart(id, key, page)` (IMPS-671), `answeredIdOf(id)` (the newest Message that `read_messages` showed, for FR-254).
- `lib/ensure-server.js` (new): `ensureServer()` runs in one place for every tool: start, version check (IMPS-343), wait for an exit (FR-298). For `isLanMode: true`, `startLanModeIfOff()` follows: the status (IMPS-734), `setup.js --prepares-lan-mode` (FR-1231), and `POST /v1/start-lan-mode` (FR-1230); no tool stops a Board Server for a mode (R-315).
- The wrapper in `callTool` appends `unreadSendCount=N` (FR-221). No single tool appends `unreadSendCount` (DRY).
- `file-rule.js`: `readUserFile(file, {types, maxBytes, encoding})`, `resolveUserFolder(folder)`, `writeNewFile(folder, name, data)` with `flag: "wx"`. FR-137 and FR-272 are one rule in one file.
- `svg-swap.js`: `checkExportSvg(svg)` (FR-297) and `swapSvgImages(svg, replacements)`, pure. `checkExportSvg` is a small tag and attribute scanner; no new dependency.
- `mcp.js` imports `table-grid.js`, `board-id.js`, and `board-folder.js` (`dataRootPaths`) from the server `lib` folder, as `mcp.js` already imports `cert.js` (mcp.js:24).

#### 4.2.6 PageUi (PAGE)

Files: `page/app.js`, `page/index.html`, the UI text `page/ui-text.json` (IMPS-373, 5.14), the libraries of the Page from `<Data Root>/vendor/` (APR-8, IMPS-749; the plugin holds only the list, R-332), and 28 modules in `page/lib/` (R-302, R-325: `app.js` keeps the wiring, and each module holds one responsibility, R2 SRP). The column Layer comes from the `Summary:` line of each file; no Entity module imports an Adapter or a Framework module (R2 CA).

| Module | Layer | Public face |
|:---|:---|:---|
| `board-api-client.mjs` | Adapter | `createBoardApiClient({getBoardBase, boardToken, pageId})` returns `{noteDebug, noteFailure, noteKeyPress, post, abortStreamRequests}`: the requests of the Page to the Board API, with the debug record (IMPS-350, IMPS-354). |
| `excalidraw-look.mjs` | Adapter | The look of the marks of the Agent: colors, fonts, and `fontCssOf(fontFamily)`. |
| `board-path.mjs` | Entity | `boardIdOf(pathname)`, `boardBaseOf(pathname)`, `urlForBoardIdOf(location, id)`. |
| `cert-lifetime.mjs` | Entity | `isCertDeprecatedAt(nowMs)`, `isLanModeEndedAt(nowMs)`: the deprecated years and the end of LAN mode (FR-1220, FR-1221, IMPS-730). |
| `change-sync.mjs` | Entity | `batchesOf(list, maxBytes)` cuts the changes into bodies of 5.2. `vanishedOf(knownIds, sceneIds, copies)`: IMPS-363. `openPlanOf({local, server, serverVersions, unsentIds, doubtfulIds})`: IMPS-328. `refusalPlanOf(ids, copies)`, `refusedElementsText(...)`, `refusedFilesText(reasons)`: FR-1078, FR-1079. `elementChangeOf`, `isLayoutOnlyAt`, `tombstoneOf`, `isUnclean`, `cleanedFieldsOf`: the rules of a look at the scene (R-325). |
| `claude-jobs.mjs` | Framework | `createJobRunners(ports)`: the runners of the Jobs (`answer`, `draw`, `edit`, `mermaid`, `screenshot`, `export`, `import`). |
| `connection-state.mjs` | Entity | The table of 4.4.8 and `nextConnectionState(current, event)`. |
| `edit-plan.mjs` | Entity | `editPlanOf(...)`: the pure plan of an `edit` Job (moves, bound arrows, labels, free space). `freeSpacePlacementOf(job, fresh, scene, boundsOf)` and `elementAboveTombstoneOf(element, floor, versionNonce)` (FR-1135, FR-1136, FR-930), `SHAPE_TYPES`. |
| `excalidraw-asset-path.mjs` | Framework | Sets `EXCALIDRAW_ASSET_PATH` before Excalidraw loads, so Excalidraw takes its fonts from the Board Server (IMPS-751). |
| `export-source.mjs` | Framework | Sets `EXCALIDRAW_EXPORT_SOURCE` before Excalidraw loads (IMPS-359). |
| `element-author.mjs` | Entity | `ANSWER_MARK`, `CLAUDE_MARK`, `FRAMEWORK_MARK`, `isAnswer(element)`, `isByClaude(element)` (answer, claudeItem, framework), `isPersonText(element)`, `markedAsClaude(element)`, `markedAsAnswer(element)`, `newElementsToShowOf(remoteElements, knownIds)` returns `{answerElements, drawingElements}`: who made an Element (IMPS-37, IMPS-101, IMPS-711). |
| `join-dialog.mjs` | Framework | The Join dialog, the Copy button, and the modal shared by the palette dialogs (FR-576, FR-164 to FR-167, FR-1291 to FR-1293). |
| `mermaid-look.mjs` | Adapter | Frozen `MERMAID_OPTIONS` (IMPS-792), `MERMAID_MEASURE_FONT` (5, Excalifont), `mermaidFontFamilyOf({font, drawStyle})`, `mermaidLookOf(job)`, `boardSkeleton(skeleton, look)` (IMPS-793), and `mermaidElementsOf(elements)` (stroke roughness, IMPS-766). |
| `palette-presenter.mjs` | Adapter | `paletteViewOf(facts)` and `statusMarkOf({isConnected, signal})` apply FR-226, including `unresponsive`. `statusTipOf`, `sendTipOf`, `autoSendTipOf`, `connectionTipOf` take the texts of 5.14. The dates of LAN mode come from `cert-lifetime.mjs`. |
| `palette.mjs` | Framework | `createPalette(ports)`: the palette of FR-171 to FR-176. |
| `region-render.mjs` | Entity | `exportOptionsOf(job, appState)`: the frame object for one Region; `elementsOfJob(job, elements)`, `pictureSizeOf(job, width, height)`. |
| `scene-import.mjs` | Entity | (R-240, R-248) `pasteKindOf(text)` tells a figure (FR-303), an Excalidraw JSON, a plain text, and a refused text apart. `sceneOfSvg(svgText)`, `sceneOfFile(file)`, `isPossibleSceneFile(file)`, `cleanScene(scene, refusedTypes)`: FR-986, FR-1011, FR-1012, FR-1080, FR-1081. |
| `paste-drop-intake.mjs` | Framework | `createPasteDropIntake(ports)` returns `{notePlainPasteKey, noteMousePoint, onPaste, onDrop}`: takes a pasted or dropped drawing before Excalidraw (FR-303, FR-791, FR-985, FR-1010). |
| `scene-sync.mjs` | Framework | `createSceneSync(ports)`: keeps the scene of Excalidraw and the Board of the Board Server in step: changes (`collectChanges` keeps the last copy of each known Element for IMPS-363), refusals, images, Server changes, Job results (FR-020, FR-793, FR-1045, IMPS-23, IMPS-682). |
| `scroll-hold.mjs` | Entity | The ScrollHoldStateMachine table for the two scroll holds of the Page (4.4.17). |
| `size-limits.mjs` | Entity | The limits of 5.1 and 5.2 which the Page checks. |
| `stream-connection.mjs` | Framework | `createStreamConnection(ports)` returns `{isConnected, connectionState, closedReason, onConnectionEvent, openStream, checkStream, connect}`: keeps the event stream open by the PageConnectionStateMachine (FR-745, FR-748, IMPS-25). |
| `svg-size.mjs` | Entity | `svgSizeOf(text, windowWidth)`: FR-278, R-257. |
| `text-measure.mjs` | Framework | `loadFonts()`, `measureText(...)`, `measureAnswer(...)`, `layoutLabel(...)`: FR-416. |
| `toast-presenter.mjs` | Adapter | `nextToasts(...)`, `openToastsOf(toasts, nowMs)`, `toastViewOf(toasts, nowMs)`: joins the notices which are open at the same time, because Excalidraw shows one notice at a time. |
| `ui-text.mjs` | Entity | `textsOf(json)`, `textOf(texts, id, values)`: the lookup of a wording ID of 5.14. |
| `view-guard.mjs` | Entity | `isInView(box, view)`, `viewOfDrawing(box, view)`, `viewOfAnswer(answer, followed, view)`, `followedTextOf(answer, personTexts)`, and `viewOfWhole(box, view)` (FR-022, IMPS-644). `viewAfterMoveOf(view, moveTarget)` (IMPS-763). |
| `view-scroller.mjs` | Framework | `createViewScroller(ports)` returns `{hasHeldTarget, notePersonInput, showNew, onScrollRequested, showHeldItem, fitWhenSized}`. It holds or moves the view for new Items and requested Regions, and fits the whole Board at the start (FR-022, FR-107, FR-250, FR-1143, FR-1268). |

`app.js` joins React, Excalidraw, the stream (`stream-connection.mjs`), the sync (`scene-sync.mjs`), the view (`view-scroller.mjs`), paste and drop (`paste-drop-intake.mjs`), and the Jobs. New Job runners: `export`, `import`. The `screenshot` runner and the `export` runner share one renderer (IMPS-356). The Page holds no table logic (ADR-015). The `import` runner never uses `loadFromBlob`; the `import` runner draws an `Image` on a canvas (FR-278). `collectChanges` of `scene-sync.mjs` keeps the last copy of each known Element for IMPS-363.

#### 4.2.7 SkillsDocs (SKILL)

All `SKILL.md` files, `references/context-saving.md`, `consult-on-board/scripts/frame.js` (FR-282 only), `README.md`, `docs/spec-*.md`, plugin manifests, version numbers.

| File | Name | Layer | Responsibility |
|:---|:---|:---|:---|
| `scripts/frame.js` | FrameCli | Adapter | print the spec, the Skeletons, the slots, or the nearest slot of a frame, built by frame-builder.js. |

#### 4.2.8 The Page

- Plain browser module. No build. `index.html` has an import map: `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@excalidraw/excalidraw`, `@excalidraw/mermaid-to-excalidraw`, and `qrcode-generator` name the copies under `/vendor/packages/` (APR-8, NFR-009, IMPS-749); `tools/vendor-page-libraries` prints the import map.
- Excalidraw options: the image tool is on (FR-080); in the top right, the Signal (IMPS-59: "Claude: reading your text" yellow, "Claude: working on it" blue, "Claude: waiting for you" green; every label is "Claude: verb + object", so the reader sees who does what) and a status label ("connected", "this page writes Claude's answers", or "not connected, trying again").
- Answer Job: see IMPS-34. Screenshot Job: see IMPS-38, IMPS-43.
- Draw Job (IMPS-92), Edit Job (IMPS-127), Mermaid Job (IMPS-106, IMPS-107, FR-095). At the first Mermaid Job the Page dynamically imports the converter from the import-map entry for the copy of `https://esm.sh/@excalidraw/mermaid-to-excalidraw@3.6.0?target=es2022` with Pele (NFR-009). The Board Server checks the source by FR-093a and puts the import map hash into the Content Security Policy (FR-048).
- When a `draw`, `edit`, or `mermaid` result gets 409 from the Board Server (Job gone, or `SnapshotFailed`), the Page takes the Job result off the Board of the Page again (as IMPS-55), so that only the copy of the Board on the Board Server counts.

### 4.3 File Structure

The files of each component are in 4.2.

### 4.4 Domain Model

| Name | Responsibility | traces |
|:---|:---|:---|
| Board | One whiteboard with an ID, a title, a Board Token, and Elements. | UC-1, UC-2, UC-4 |
| Element | One Excalidraw element as the Page sends the element. | UC-11, UC-13, UC-20 |
| Item | The read-only view of a not-deleted Element for the Agent. | UC-12, UC-14 |
| TrackerState | The record of which text the Board Server reported. | UC-11 |
| Job | One piece of work for the Leader Page. | UC-11, UC-12, UC-13, UC-14, UC-23, UC-24 |
| Operation | One change by the Agent which `undo_operation` can take back. | UC-13, UC-14, UC-15, UC-17 |
| ServerStateMachine | The life of the Board Server process. | UC-1, UC-8, FR-008, FR-298 |
| JobStateMachine | The life of one Job. | UC-11, UC-12, UC-13, FR-033, FR-415 |
| TrackedTextStateMachine | The report state of one Text Item. | UC-11 |
| OperationLogStateMachine | The Operations left for an undo. | UC-17, UC-18 |
| BoardLifecycleStateMachine | The loaded, unloaded, or archived state of one Board. | UC-1, UC-2, UC-4, UC-5, UC-6, UC-7, UC-8 |
| WatcherPresenceStateMachine | The presence of Watchers on one Loaded Board. | UC-19, FR-230 |
| BoardIdleStateMachine | The time without a touch of one Loaded Board. | FR-159, FR-160, FR-569 |
| PageConnectionStateMachine | The connection of one Page. | UC-10, UC-19, FR-232, FR-748 |
| WatchClientStateMachine | The connection of one `client.js watch`. | UC-11, FR-219, FR-723 |
| AgentActivityStateMachine | The activity of one session of the Agent on one Board, in the MCP Server. | UC-19, FR-039, FR-180, FR-1113, FR-1114, FR-1269 to FR-1276, FR-1282 |
| BoardSignalStateMachine | The Signal of one Loaded Board, from the activities of the sessions, the alive checks, and the Watchers. | UC-19, FR-418, FR-917, FR-1210, FR-1277, FR-1278 |
| TimerStateMachine | One timer which raises one event to the owner machine. | FR-159, FR-230, FR-237, FR-415, FR-723, FR-748, FR-1113, FR-1208, FR-1210, FR-1238, FR-1272 |
| AliveCheckStateMachine | The alive check of one session on one Loaded Board, in the Board Server. | UC-19, FR-1207, FR-1208, FR-1209, FR-1210, FR-1213, FR-1277 |
| LanModeStateMachine | LAN mode of the Board Server, beside the local address. | UC-9, FR-1222, FR-1226, FR-1227, FR-1229, FR-1238 |
| ActivitySenderStateMachine | The ordered activity requests of one Board instance in the MCP Server. | FR-1276, IMPS-771 |
| ScrollHoldStateMachine | One timed hold on scrolling a Page. | FR-250, FR-1268, IMPS-772 |
| PageLibraryFetchStateMachine | The fetch of the libraries of the Page into the Data Root, in the Board Server. | UC-10, FR-1248, FR-1249, FR-1250, FR-1251 |

Element: an Excalidraw element as the Page sends the element. The Board Server reads only `id`, `type`, `version`, `versionNonce`, `isDeleted`, `x`, `y`, `width`, `height`, `text`, `containerId`, `updated`, `points`, `startBinding`, `endBinding`, the style fields of 5.9, and `customData.grwbKind`, `customData.grwbFigure`, and `customData.grwbMermaidKind`. The Board Server stores the other fields unchanged.

Item (made from a not-deleted Element):

| Field | Type | Meaning |
| ----- | ---- | ------- |
| `id` | string | Element ID. |
| `type` | string | The Excalidraw type of the Element (example: `text`, `rectangle`, `freedraw`, `image`); 5.10.1 lists the types that the Agent draws. |
| `x`, `y`, `width`, `height` | number | Board coordinates. |
| `text` | string | Text of a Text Item; the key is absent for other types. |
| `containerId` | string | The shape that holds the text; the key is absent when no shape holds the text. |
| `updatedMs` | number | Last change time (the Page's clock). |
| `isAnswer` | boolean | True for Answers. |
| `isByClaude` | boolean | True for Answers and Claude Items (0.5.0, IMPS-101). |
| `angle` | number | Rotation in radians (0.5.0, FR-108). |
| `strokeColor`, `backgroundColor` | string | Colors (0.5.0, FR-108); a key is absent when the Element has no value. |
| `startId`, `endId` | string | Arrows and lines only: the bound shapes (0.5.0, FR-108); a key is absent when the end has no bound shape. |
| `points` | list of [x, y] | Arrows and lines only: the points, relative to `x` and `y`; `width` and `height` are the size of the points (0.5.2, FR-119). |
| `figure` | string | The figure id (FR-624); the key is absent when the Item belongs to no figure. |
| `verticalAlign` | string | A text with a container only: `top`, `middle`, or `bottom`. The placement tells a frame title from a box label by `verticalAlign` (5.5). |

TrackerState: for each Text Item ID, `reportedText` (absent until the first report), `pendingText` and `pendingSinceMs` (absent while the text equals `reportedText`); plus `totalDrawingCount` and `notBeforeMs`. No key of the TrackerState holds null (R3 Null Trap, OMPV).

Job: `jobId` (integer, from 1), `jobKind` (`answer`, `screenshot`, from 0.5.0 `draw`, `edit`, `mermaid`, and from 0.8.0 `import`, `export`), `text`, `at`, `answeredId`, and `lineHeight` (answer), `region` and `scale` (screenshot, export), `elements`, `drawingStartPoint`, and `lineHeight` (draw), `changes` (edit), `source`, `drawStyle`, and `drawingStartPoint` (mermaid), `opId` (draw, edit, mermaid, import), `figure` (draw, mermaid, import), `pageId` (while running), `point` (answer, while running).

Operation (0.5.0): `opId` (integer, from 1, kept across restarts), `opKind` (`draw`, `mermaid`, `edit`, `delete`, and from 0.8.0 `import`, `load`), `atMs`, `changedElements` (list of `{id, version}`: each Element that the Operation added, changed, or deleted, with the `version` of the Element after the Operation), and the Snapshot file. OperationLog keeps a list of at most `undoDepth` Operations; `undo` takes the last one.

The source of the state transition tables and of the state diagrams is `docs/data/state-machines.json` (R-286, APR-7). The tables and the diagrams of 4.4.1 to 4.4.17 come from the JSON by one generator, so each diagram and the table beside the diagram hold the same states, events, and transitions. A cell holds the next state, the guard in `[ ]`, and the effect after `/`. Legend: `-` keeps the state, `ignore` drops the event, `error` marks an event which the state never expects (in the Board Server, the state stays, and the debug log gets one line, FR-1054), and `final` marks a final state, which takes no event. A diagram shows each transition by the trigger and the guard; the table holds the effects. A diagram shows the deferred events of a state in a note (UML deferred event): a deferred event waits in the queue of the event dispatcher until the state ends, and the event dispatcher then takes the deferred event first.

Each component has one event dispatcher (UML run-to-completion): the Board Server, each MCP Server, each Page, and each `client.js watch`. An effect which raises an event puts the event into the queue of the same event dispatcher. Each timer is a separate TimerStateMachine (4.4.12), so no effect of another machine waits for time.

For 4.4.10 to 4.4.13 and the cooperating Watcher presence, the following rules apply.

1. The Board Server shares one dispatcher from `scripts/lib/event-dispatcher.js` across its Loaded Boards. `createEventDispatcher({ reportError })` returns `dispatchExternalEvent(run)` for requests and clock callbacks and `raiseEvent(run)` for events raised by transitions. Each operation appends to its own queue, in arrival order. `dispatchExternalEvent` starts the drain at once when no drain is running. Take one external event, commit its transition synchronously, and drain every event it raises, including events raised by those events. Stage all their outputs in transition order, then run the outputs before taking the next external event. A thrown event or output goes to `reportError` and the drain continues. `dispatchRequest(dispatcher, receive)` returns the reply or throws the request error when the request runs immediately and returns a Promise when it must wait. Compute a reply that states the Signal after the request's raised events finish. A Page receives only the final `signalChanged` for a change of Signal.
2. At most `eventQueueMaxCount` external requests may wait. Refuse the next request with `Internal`, leaving the queued requests in place (IMPS-769). Clock callbacks also use the external queue and are exempt from the request limit. Each timer has at most one clock callback outstanding. The transition tables bound the raised events of a drain step.
3. Give each event one receiver and at most one transition. Every `raiseTo...` port queues delivery through `dispatcher.raiseEvent(...)`, including events to Watcher presence, BoardSignal and AliveCheck, `SessionWatchOpened`, timer expiries, and disposal via `dropAll`. A receiver runs after the transition that raised its event has finished. The callback of a timer enters through `dispatchExternalEvent`; the timer raises its expiry to its owner through `raiseEvent`. Components communicate with each other through asynchronous requests and Events. Transitions run synchronously without acquiring resource locks or performing database transactions.
4. The JSON name is the type name. The state types are `AgentActivityState`, `BoardSignalState`, `TimerState`, and `AliveCheckState`. The corresponding current values are `currentAgentActivityState`, `currentBoardSignalState`, `currentTimerState`, and `currentAliveCheckState`. A restart creates the initial states shown in the diagrams. None of these machines restores history. A self-transition runs its effects even when the visible mark stays the same.

#### 4.4.1 ServerStateMachine (`currentServerState`)

<!-- generated:ServerStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Starting
    Starting --> Failed : StartFailed
    Starting --> Waiting : ListenCompleted
    Waiting --> Serving : BoardLoaded
    Serving --> Stopping : LastBoardUnloaded
    Waiting --> Stopping : EmptyServerTimerExpired
    Starting --> Stopping : StopRequested
    Waiting --> Stopping : StopRequested
    Serving --> Stopping : StopRequested
    Stopping --> Stopped : Saved
    Waiting --> Waiting : LifecycleRequested
    Serving --> Serving : LifecycleRequested
    Stopping --> Stopping : LifecycleRequested
    Stopped --> [*]
    Failed --> [*]
```
<!-- generated:ServerStateMachineDiagram:end -->

<!-- generated:ServerStateMachine:begin -->
| Event \ State | Starting | Waiting | Serving | Stopping | Stopped | Failed |
| --- | --- | --- | --- | --- | --- | --- |
| StartFailed | Failed / send ServerFailed, exit by reason | error | error | error | final | final |
| ListenCompleted | Waiting / start the EmptyServerTimer, send ServerStarted | error | error | ignore | final | final |
| BoardLoaded | error | Serving / clear the EmptyServerTimer | ignore | error | final | final |
| LastBoardUnloaded | error | error | Stopping / reason lastBoard, raise ServerStopStarted to each BoardLifecycleStateMachine and to the LanModeStateMachine | ignore | final | final |
| EmptyServerTimerExpired | ignore | Stopping / reason noBoard, raise ServerStopStarted to each BoardLifecycleStateMachine and to the LanModeStateMachine | ignore | ignore | final | final |
| StopRequested | Stopping / reason request, raise ServerStopStarted to each BoardLifecycleStateMachine and to the LanModeStateMachine | Stopping / reason request, raise ServerStopStarted to each BoardLifecycleStateMachine and to the LanModeStateMachine | Stopping / reason request, raise ServerStopStarted to each BoardLifecycleStateMachine and to the LanModeStateMachine | ignore | final | final |
| Saved | error | error | error | Stopped / send ServerStopped, close every port (also `--lan-port` and `--ca-port` of LAN mode), exit 0 | final | final |
| LifecycleRequested | error | - / run the request | - / run the request | - / reply 503 ServerStopping | final | final |
<!-- generated:ServerStateMachine:end -->

Fault: migration runs before the ports bind (ADR-023), so a `MigrationFailed` is a `StartFailed` in `Starting`. `LifecycleRequested` is any request under `/v1/boards`. In `Stopping`, the order is: `ServerStopStarted` to each BoardLifecycleStateMachine (4.4.5), reject Jobs, `streamCloseAnnounced`, save, `ServerStopped`, end the watch streams, close the ports, also `--lan-port` and `--ca-port` while LAN mode is on (FR-006, FR-298, FR-1229). The local port and the Control API listen in every state from `Waiting` on; LAN mode is a separate machine (4.4.14), so a start of LAN mode changes no state of the ServerStateMachine (R-315).

Secondary damage: `LastBoardUnloaded` stops the Board Server while a Page of an Unloaded Board may try again. The rulings R-216 and R-237 decide the stop; the Page shows `stopped`, and the Board loses nothing, since the Board Server saved the Board first.

#### 4.4.2 JobStateMachine (one for each Job)

<!-- generated:JobStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Running : LeaderFreed [first in queue]
    Running --> Succeeded : JobSucceeded
    Running --> Failed : JobFailed
    Running --> Failed : JobTimedOut
    Running --> Queued : LeaderLeft
    Queued --> Failed : NoPageTimerExpired [no Answer Job]
    Queued --> Queued : NoPageTimerExpired [an Answer Job]
    Queued --> Failed : BoardUnloadStarted
    Running --> Failed : BoardUnloadStarted
    Succeeded --> [*]
    Failed --> [*]
```
<!-- generated:JobStateMachineDiagram:end -->

<!-- generated:JobStateMachine:begin -->
| Event \ State | Queued | Running | Succeeded | Failed |
| --- | --- | --- | --- | --- |
| LeaderFreed (a Leader Page exists and no Job runs) | Running [first in queue] / answer: choose Board Point; draw, mermaid: choose the Drawing Start Point (5.10.4); send `jobAssigned` to the Leader Page; start the JobTimer (`jobTimeoutMs`; mermaid, import, export: 2 x `jobTimeoutMs`); ignore [not first in queue] | ignore | final | final |
| JobSucceeded | error | Succeeded / answer: merge the Answer, send the Answer to the other Pages, send AnswerPosted; draw, edit, mermaid: filter the result (FR-099, 5.10), write the Snapshot (FR-102), merge, put into the Baseline, send to the other Pages, send OperationApplied; start the next Job | final | final |
| JobFailed | error | Failed / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid, import); start the next Job | final | final |
| JobTimedOut (raised by the JobTimer) | error | Failed / send AnswerFailed (answer) or OperationFailed (draw, edit, mermaid, import); start the next Job | final | final |
| LeaderLeft | ignore | Queued / front of queue; clear the JobTimer; the next Page becomes the Leader Page | final | final |
| NoPageTimerExpired (raised by the NoPageTimer, `jobTimeoutMs` after the last Page left) | Failed [no Answer Job] / reject `NoPage`, send OperationFailed (draw, edit, mermaid, import); - [an Answer Job] | ignore | final | final |
| BoardUnloadStarted | Failed / reject `ServerStopping` on a Board Server stop, `BoardNotLoaded` on an unload; send AnswerFailed (answer) | Failed / reject `ServerStopping` on a Board Server stop, `BoardNotLoaded` on an unload; send AnswerFailed (answer) | final | final |
<!-- generated:JobStateMachine:end -->

A Snapshot write that fails (FR-106) turns `JobSucceeded` into `Failed` with `SnapshotFailed`.

#### 4.4.3 TrackedTextStateMachine (one for each Text Item that is not an Answer)

<!-- generated:TrackedTextStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> New : [first seen after the start]
    [*] --> Reported : [on the Board at the start]
    New --> New : TextChanged
    Reported --> Changed : TextChanged
    Changed --> Changed : TextChanged
    Changed --> Reported : TextRestored
    New --> Reported : TextSettled [not blank and not typing]
    New --> New : TextSettled [blank or typing]
    Changed --> Reported : TextSettled [not blank and not typing]
    Changed --> Changed : TextSettled [blank or typing]
    New --> Removed : ItemDeleted
    Reported --> Removed : ItemDeleted
    Changed --> Removed : ItemDeleted
    Removed --> [*]
```
<!-- generated:TrackedTextStateMachineDiagram:end -->

<!-- generated:TrackedTextStateMachine:begin -->
| Event \ State | New | Reported | Changed | Removed |
| --- | --- | --- | --- | --- |
| TextChanged | - / pendingText = text, pendingSinceMs = now | Changed / pendingText = text, pendingSinceMs = now | - / pendingText = text, pendingSinceMs = now | final |
| TextRestored | ignore | ignore | Reported / pendingText = null | final |
| TextSettled | Reported [not blank and not typing] / reportedText = text, send MessageReceived; - [blank or typing] | ignore | Reported [not blank and not typing] / reportedText = text, send MessageEdited; - [blank or typing] | final |
| ItemDeleted | Removed | Removed | Removed | final |
<!-- generated:TrackedTextStateMachine:end -->

The tracker raises `TextSettled` when `nowMs - pendingSinceMs >= settleMs`, and `TextRestored` when the text becomes the same as `reportedText` again. "Typing" means that the ID is in `editingIds`: some Page has the Text Item open in the text editor (FR-013). A Text Item which first appears with `updatedMs < notBeforeMs` starts in `Reported` (IMPS-16).

#### 4.4.4 OperationLogStateMachine (0.5.0)

<!-- generated:OperationLogStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Empty : [no Snapshot files at the start]
    [*] --> Holding : [Snapshot files at the start]
    Empty --> Holding : OperationApplied
    Holding --> Holding : OperationApplied
    Empty --> Empty : UndoRequested
    Holding --> Holding : UndoRequested [no conflict or overridesConflict, and more than one Operation left]
    Holding --> Empty : UndoRequested [no conflict or overridesConflict, and one Operation left]
    Holding --> Holding : UndoRequested [conflict and no overridesConflict]
```
<!-- generated:OperationLogStateMachineDiagram:end -->

<!-- generated:OperationLogStateMachine:begin -->
| Event \ State | Empty | Holding |
| --- | --- | --- |
| OperationApplied | Holding / write Snapshot, add the Operation | - / write Snapshot, add the Operation; remove the oldest Operation and the file of the oldest Operation above `undoDepth` |
| UndoRequested | - / reply 409 `NothingToUndo` | - [no conflict or overridesConflict, and more than one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; Empty [no conflict or overridesConflict, and one Operation left] / restore the Elements of the last Operation (FR-103), remove the Operation and the file of the Operation, send OperationUndone; - [conflict and no overridesConflict] / reply 409 `UndoConflict` with the IDs |
<!-- generated:OperationLogStateMachine:end -->

#### 4.4.5 BoardLifecycleStateMachine (`currentBoardLifecycleState`), one per stored Board

<!-- generated:BoardLifecycleStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Unloaded : [isBoardId, ID free, and stored Boards < maxStoredBoardCount]
    Unloaded --> Loading : LoadRequested
    Unloaded --> Unloaded : UnloadRequested
    Unloaded --> Archiving : ArchiveRequested
    Unloaded --> Unloaded : RestoreRequested
    Unloaded --> Deleting : DeleteRequested [isDeletionPermitted]
    Unloaded --> Unloaded : DeleteRequested [no isDeletionPermitted]
    Unloaded --> RenamingUnloaded : RenameRequested [new ID free]
    Unloaded --> Unloaded : RenameRequested [new ID in use]
    Unloaded --> Unloaded : RenameRequested [no new ID]
    Loaded --> Loaded : LoadRequested
    Loaded --> Unloading : UnloadRequested
    Loaded --> Unloading : ArchiveRequested
    Loaded --> Loaded : RestoreRequested
    Loaded --> Unloading : DeleteRequested [isDeletionPermitted]
    Loaded --> Loaded : DeleteRequested [no isDeletionPermitted]
    Loaded --> RenamingLoaded : RenameRequested [new ID free]
    Loaded --> Loaded : RenameRequested [new ID in use]
    Loaded --> Loaded : RenameRequested [no new ID]
    Archived --> Archived : LoadRequested
    Archived --> Archived : UnloadRequested
    Archived --> Archived : ArchiveRequested
    Archived --> Restoring : RestoreRequested [stored Boards < maxStoredBoardCount]
    Archived --> Archived : RestoreRequested [stored Boards >= maxStoredBoardCount]
    Archived --> DeletingFromArchive : DeleteRequested [isDeletionPermitted]
    Archived --> Archived : DeleteRequested [no isDeletionPermitted]
    Archived --> Archived : RenameRequested
    Loading --> Loaded : BoardFilesRead
    Loading --> Unloaded : BoardFilesUnreadable
    Loading --> Unloaded : UnloadForRoomFailed
    Unloading --> Unloaded : SaveSucceeded
    Unloading --> Loaded : SaveFailed
    Archiving --> Archived : FolderMoved
    Archiving --> Archiving : FolderMoveFailed [tries < folderMoveTryCount]
    Archiving --> Unloaded : FolderMoveFailed [tries = folderMoveTryCount]
    Archiving --> Archiving : FolderMoveRetryTimerExpired
    Restoring --> Unloaded : FolderMoved
    Restoring --> Restoring : FolderMoveFailed [tries < folderMoveTryCount]
    Restoring --> Archived : FolderMoveFailed [tries = folderMoveTryCount]
    Restoring --> Restoring : FolderMoveRetryTimerExpired
    Deleting --> Removed : FolderMoved
    Deleting --> Deleting : FolderMoveFailed [tries < folderMoveTryCount]
    Deleting --> Unloaded : FolderMoveFailed [tries = folderMoveTryCount]
    Deleting --> Deleting : FolderMoveRetryTimerExpired
    DeletingFromArchive --> Removed : FolderMoved
    DeletingFromArchive --> DeletingFromArchive : FolderMoveFailed [tries < folderMoveTryCount]
    DeletingFromArchive --> Archived : FolderMoveFailed [tries = folderMoveTryCount]
    DeletingFromArchive --> DeletingFromArchive : FolderMoveRetryTimerExpired
    RenamingUnloaded --> Unloaded : FolderMoved
    RenamingUnloaded --> RenamingUnloaded : FolderMoveFailed [tries < folderMoveTryCount]
    RenamingUnloaded --> Unloaded : FolderMoveFailed [tries = folderMoveTryCount]
    RenamingUnloaded --> RenamingUnloaded : FolderMoveRetryTimerExpired
    RenamingLoaded --> Loaded : FolderMoved
    RenamingLoaded --> RenamingLoaded : FolderMoveFailed [tries < folderMoveTryCount]
    RenamingLoaded --> Loaded : FolderMoveFailed [tries = folderMoveTryCount]
    RenamingLoaded --> RenamingLoaded : FolderMoveRetryTimerExpired
    RenamingLoaded --> Loaded : SaveFailed
    Archiving --> Unloaded : ServerStopStarted
    Restoring --> Archived : ServerStopStarted
    Deleting --> Unloaded : ServerStopStarted
    DeletingFromArchive --> Archived : ServerStopStarted
    RenamingUnloaded --> Unloaded : ServerStopStarted
    RenamingLoaded --> Loaded : ServerStopStarted
    Removed --> [*]
    note right of Loading : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of Unloading : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of Archiving : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of Restoring : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of Deleting : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of DeletingFromArchive : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of RenamingUnloaded : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
    note right of RenamingLoaded : LoadRequested, UnloadRequested, ArchiveRequested, RestoreRequested, DeleteRequested, RenameRequested / defer
```
<!-- generated:BoardLifecycleStateMachineDiagram:end -->

<!-- generated:BoardLifecycleStateMachine:begin -->
| Event \ State | Unloaded | Loaded | Archived | Loading | Unloading | Archiving | Restoring | Deleting | DeletingFromArchive | RenamingUnloaded | RenamingLoaded | Removed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LoadRequested | Loading / read the Board files, choose and save the Loaded Boards to unload for room (FR-686, FR-687) | - / touch, reply `isLoadedBeforeOpen: true` | - / reply BoardIsArchived | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| UnloadRequested (with a reason) | - / reply `isLoadedBeforeClose: false` | Unloading / save the Board files | - / reply UnknownBoard | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| ArchiveRequested | Archiving / move the folder into `archive/` | Unloading / save the Board files, defer the ArchiveRequested | - / reply UnknownBoard | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| RestoreRequested | - / reply BoardExists | - / reply BoardExists | Restoring [stored Boards < `maxStoredBoardCount`] / move the folder out of `archive/`; - [stored Boards >= `maxStoredBoardCount`] / reply TooManyBoards | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| DeleteRequested | Deleting [isDeletionPermitted] / move the folder into `.deleting/`; - [no isDeletionPermitted] / reply PermissionNeeded | Unloading [isDeletionPermitted] / reject the Jobs, save the Board files, defer the DeleteRequested; - [no isDeletionPermitted] / reply PermissionNeeded | DeletingFromArchive [isDeletionPermitted] / move the folder into `.deleting/`; - [no isDeletionPermitted] / reply PermissionNeeded | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| RenameRequested | RenamingUnloaded [new ID free] / add the Board ID Redirect, move the folder; - [new ID in use] / reply BoardExists; - [no new ID] / write the title into `meta.json`, reply the result | RenamingLoaded [new ID free] / save the Board files, add the Board ID Redirect, move the folder; - [new ID in use] / reply BoardExists; - [no new ID] / write the title into `meta.json`, send `titleChanged`, reply the result | - / reply UnknownBoard | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | - / defer the request | final |
| BoardFilesRead (raised by the read of LoadRequested, with the Loaded Boards to unload for room) | error | error | error | Loaded / raise UnloadRequested (reason `lru`) to each chosen Board, start the BoardIdleStateMachine, send BoardLoaded, reply the result | error | error | error | error | error | error | error | final |
| BoardFilesUnreadable (raised by the read of LoadRequested, with the reason) | error | error | error | Unloaded / reply the reason (UnsupportedDataVersion, FileUnreadable) | error | error | error | error | error | error | error | final |
| UnloadForRoomFailed (raised by the read of LoadRequested when no Loaded Board can be saved to make room) | error | error | error | Unloaded / reply SaveFailed; the Loaded Boards stay Loaded (FR-688, FR-689) | error | error | error | error | error | error | error | final |
| SaveSucceeded (raised by the save) | error | error | error | error | Unloaded / the other steps of the order of an unload (4.5) with the reason of the request; put a deferred request back at the front of the queue | error | error | error | error | error | error | final |
| SaveFailed (raised by the save) | error | error | error | error | Loaded / send SaveFailed, start the WarnTimer and the IdleTimer again; reply SaveFailed to a deferred request and drop the deferred request | error | error | error | error | error | Loaded / drop the Board ID Redirect, reply SaveFailed | final |
| FolderMoved (raised by the folder move) | error | error | error | error | error | Archived / reply the result | Unloaded / reply the result | Removed / remove the folder, drop the Board ID Redirects, send BoardDeleted, reply the result, reply UnknownBoard to each deferred request | Removed / remove the folder, drop the Board ID Redirects, send BoardDeleted, reply the result, reply UnknownBoard to each deferred request | Unloaded / update `meta.json`, reply the result | Loaded / update `meta.json`, `session.relocate`, send `boardIdChanged` and BoardIdChanged, reply the result | final |
| FolderMoveFailed (raised by the folder move) | error | error | error | error | error | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Unloaded [tries = `folderMoveTryCount`] / reply FolderMoveFailed | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Archived [tries = `folderMoveTryCount`] / reply FolderMoveFailed | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Unloaded [tries = `folderMoveTryCount`] / reply FolderMoveFailed | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Archived [tries = `folderMoveTryCount`] / reply FolderMoveFailed | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Unloaded [tries = `folderMoveTryCount`] / drop the Board ID Redirect, reply RenameFailed | - [tries < `folderMoveTryCount`] / start the FolderMoveRetryTimer; Loaded [tries = `folderMoveTryCount`] / drop the Board ID Redirect, reply RenameFailed | final |
| FolderMoveRetryTimerExpired (raised by the FolderMoveRetryTimer, `folderMoveRetryMs`) | error | error | error | error | error | - / move the folder again | - / move the folder again | - / move the folder again | - / move the folder again | - / move the folder again | - / move the folder again | final |
| ServerStopStarted (raised by the transition of the ServerStateMachine into Stopping) | ignore | ignore | ignore | error | error | Unloaded / clear the FolderMoveRetryTimer, reply ServerStopping to the request and to each deferred request | Archived / clear the FolderMoveRetryTimer, reply ServerStopping to the request and to each deferred request | Unloaded / clear the FolderMoveRetryTimer, reply ServerStopping to the request and to each deferred request | Archived / clear the FolderMoveRetryTimer, reply ServerStopping to the request and to each deferred request | Unloaded / clear the FolderMoveRetryTimer, drop the Board ID Redirect, reply ServerStopping to the request and to each deferred request | Loaded / clear the FolderMoveRetryTimer, drop the Board ID Redirect, reply ServerStopping to the request and to each deferred request | final |
<!-- generated:BoardLifecycleStateMachine:end -->

The read of the Board files, the save, and the folder move each raise the result as an event (`BoardFilesRead`, `BoardFilesUnreadable`, `UnloadForRoomFailed`, `SaveSucceeded`, `SaveFailed`, `FolderMoved`, `FolderMoveFailed`), so no guard reads the result of an effect (R4 Glitch). The states `Loading`, `Unloading`, `Archiving`, `Restoring`, `Deleting`, `DeletingFromArchive`, `RenamingUnloaded`, and `RenamingLoaded` are the in-between states of the requests; each in-between state defers the requests of the Agent until the state ends. When the state ends in a stable state, the event dispatcher takes the deferred requests first, before any later event. A Loaded Board first saves in `Unloading` and defers an `ArchiveRequested` or a `DeleteRequested`; after `SaveSucceeded`, the Board is Unloaded, and the event dispatcher takes the deferred request in `Unloaded`. `Removed` is final, so each request that waited for a deletion gets `UnknownBoard` in the effect of `FolderMoved`. A folder move tries `folderMoveTryCount` times, `folderMoveRetryMs` apart (5.1), through the FolderMoveRetryTimer (FR-675, FR-676).

The read of `LoadRequested` reads the files first and then makes room (FR-686): the read chooses the Loaded Boards to unload in the order of FR-686, saves each chosen Board, and skips a Board whose save fails (FR-687); a Board in an in-between state is no candidate. When the files cannot be read, the read raises `BoardFilesUnreadable` and touches no other Board. When no choice of Loaded Boards makes room, the read raises `UnloadForRoomFailed`: the request gets `SaveFailed`, and every Loaded Board stays Loaded (FR-688, FR-689, IMPS-289). After `BoardFilesRead`, each chosen Board gets `UnloadRequested` with the reason `lru` and runs the order of an unload (4.5) in the machine of the chosen Board.

`RenameRequested` has three guards: `new ID free` and `new ID in use` for a `newBoardId` other than the ID of the Board, and `no new ID` for a rename with only a title (a `newBoardId` equal to the ID of the Board counts as no new ID). A rename with only a title moves no folder, but the rename takes the cell of the state like every request, so the rename waits in an in-between state and never writes `meta.json` into a folder that moves.

Board Server stop (FR-298): each transition of the ServerStateMachine into `Stopping` raises `ServerStopStarted` to each BoardLifecycleStateMachine (4.4.1). Only a state that waits for the FolderMoveRetryTimer can get `ServerStopStarted`, because the read and the save raise the result in the same step. The Board goes back to the stable state where the request started, the folder stays where it is, a rename takes the Board ID Redirect back (FR-675), and the waiting request and the deferred requests get `ServerStopping` (IMPS-435).

Delete moves the folder to `<Data Root>/.deleting/<id>-<ms>/` first (5.4), so a lock of another program leaves a whole Board, not a half-deleted Board. The Board Server removes a `.deleting` folder which the Board Server could not remove at the next start, when the folder has the name and the content of IMPS-652. The initial transition is the create request, with the guards `isBoardId`, ID free, and stored Boards < `maxStoredBoardCount`. The create makes the folder with `mkdirSync` without `recursive`, so a clash fails at once; an empty folder is no clash (IMPS-653).

Fault: a save that fails at an unload keeps the Board Loaded, so the data stays in memory. During a Board Server stop, the Board has no such choice: the Board Server sends `SaveFailed` and exits.

Fault of a step: when an effect throws an error which the table does not name (for example, the Board Server cannot write `board-id-redirects.json` for a rename), the event dispatcher puts the Board into the stable state where the request started: `Unloaded` for `Loading`, `Archiving`, `Deleting`, and `RenamingUnloaded`; `Loaded` for `Unloading` and `RenamingLoaded`; `Archived` for `Restoring` and `DeletingFromArchive`; the source state for a transition between two stable states. The dispatcher drops the events left in the queue of the Board, clears the FolderMoveRetryTimer, takes back a Board ID Redirect that the rename added, and refuses the request with the error (`Internal` for an error with no code of 5.7). An error with no code of 5.7 also writes the line of FR-1053 (IMPS-600). So no fault leaves a Board in an in-between state (R4 Faults). Secondary damage: a fault in the effect of `FolderMoved` comes after the folder moved, so the folder stands at the new place while the Board stands in the stable state of the request; the next start reads the folders again (FR-1092 to FR-1095).

#### 4.4.6 WatcherPresenceStateMachine (`currentWatcherPresenceState`), one per Loaded Board

<!-- generated:WatcherPresenceStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Unwatched
    Unwatched --> Watched : WatcherJoined
    Watched --> Watched : WatcherJoined
    GraceWaiting --> Watched : WatcherJoined
    Watched --> Watched : WatcherLeft [others remain]
    Watched --> GraceWaiting : WatcherLeft [last one]
    Watched --> Watched : WatcherGraceTimerExpired
    GraceWaiting --> GraceWaiting : WatcherGraceTimerExpired [other names remain]
    GraceWaiting --> Unwatched : WatcherGraceTimerExpired [last name]
```
<!-- generated:WatcherPresenceStateMachineDiagram:end -->

<!-- generated:WatcherPresenceStateMachine:begin -->
| Event \ State | Unwatched | Watched | GraceWaiting |
| --- | --- | --- | --- |
| WatcherJoined | Watched / send `watchersChanged`, raise BoardWatched | - / clear the WatcherGraceTimer of the Watcher name, send `watchersChanged` if the names changed | Watched / clear the WatcherGraceTimer of the Watcher name, send `watchersChanged` if the names changed |
| WatcherLeft | error | - [others remain] / start the WatcherGraceTimer of the Watcher; GraceWaiting [last one] / start the WatcherGraceTimer of the Watcher | error |
| WatcherGraceTimerExpired (raised by the WatcherGraceTimer of one Watcher name, `watcherGraceMs`) | error | - / send `watchersChanged`, raise WatcherDropped | - [other names remain] / send `watchersChanged`, raise WatcherDropped; Unwatched [last name] / send `watchersChanged {count: 0}`, raise BoardUnwatched |
<!-- generated:WatcherPresenceStateMachine:end -->

Each Watcher which has left has a WatcherGraceTimer of the Watcher's own (FR-230). "Others remain" and "last one" count the open streams; "other names remain" and "last name" count the names in the grace. A stream which the same session replaces (a re-armed Monitor) raises no `WatcherLeft`. An unload ends the machine from any state: the session goes away, with the timers of the session. The machine tells the BoardSignalStateMachine (4.4.11) about the Watchers only by the raised events `BoardWatched`, `WatcherDropped`, and `BoardUnwatched`.

#### 4.4.7 BoardIdleStateMachine (`currentBoardIdleState`), one per Loaded Board

<!-- generated:BoardIdleStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Counting
    Counting --> Counting : Touched
    Warned --> Counting : Touched
    Counting --> Warned : WarnTimerExpired
    Warned --> Warned : IdleTimerExpired
    Counting --> Stopped : BoardUnloadStarted
    Warned --> Stopped : BoardUnloadStarted
    Stopped --> [*]
```
<!-- generated:BoardIdleStateMachineDiagram:end -->

<!-- generated:BoardIdleStateMachine:begin -->
| Event \ State | Counting | Warned | Stopped |
| --- | --- | --- | --- |
| Touched | - / start the WarnTimer and the IdleTimer again | Counting / clear the warning, start the WarnTimer and the IdleTimer again | final |
| WarnTimerExpired (raised by the WarnTimer, the idle time minus the warning time of FR-160) | Warned / send BoardUnloadScheduled, `unloadScheduled` | ignore | final |
| IdleTimerExpired (raised by the IdleTimer, `--idle-unload-ms`) | error | - / raise UnloadRequested(idle) | final |
| BoardUnloadStarted | Stopped / clear the WarnTimer and the IdleTimer | Stopped / clear the WarnTimer and the IdleTimer | final |
<!-- generated:BoardIdleStateMachine:end -->

The machine starts in `Counting`; `Stopped` is the final state at an unload. Where `--idle-unload` is `off` (5.1), the Board Server makes no BoardIdleStateMachine. Start the WarnTimer and IdleTimer when the Loaded Board session starts (IMPS-773). The Host accepts an idle unload request only from the current session for that Board (IMPS-774).

#### 4.4.8 PageConnectionStateMachine (`currentPageConnectionState`), in `app.js`

<!-- generated:PageConnectionStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Connecting
    Connecting --> Connected : StreamOpenedReceived
    Connected --> Connected : StreamOpenedReceived
    Retrying --> Connected : StreamOpenedReceived
    Connecting --> Retrying : StreamFailed
    Connected --> Retrying : StreamFailed
    Connecting --> Retrying : StreamStalled
    Connected --> Retrying : StreamStalled
    Connecting --> Closed : StreamClosingReceived [reason archived or deleted]
    Connecting --> Retrying : StreamClosingReceived [other reason]
    Connected --> Closed : StreamClosingReceived [reason archived or deleted]
    Connected --> Retrying : StreamClosingReceived [other reason]
    Retrying --> Closed : StreamClosingReceived [reason archived or deleted]
    Retrying --> Connecting : RetryTimerExpired
```
<!-- generated:PageConnectionStateMachineDiagram:end -->

<!-- generated:PageConnectionStateMachine:begin -->
| Event \ State | Connecting | Connected | Retrying | Closed |
| --- | --- | --- | --- | --- |
| StreamOpenedReceived | Connected / flush, show the state, start the StallTimer | - / flush, start the StallTimer | Connected / flush, start the StallTimer | error |
| StreamFailed | Retrying / start the RetryTimer | Retrying / start the RetryTimer | ignore | ignore |
| StreamStalled (raised by the StallTimer, `streamStallMs` with no line) | Retrying / start the RetryTimer | Retrying / start the RetryTimer | ignore | ignore |
| StreamClosingReceived | Closed [reason archived or deleted] / notice; Retrying [other reason] / start the RetryTimer | Closed [reason archived or deleted] / notice; Retrying [other reason] / start the RetryTimer | Closed [reason archived or deleted] / notice; ignore [other reason] | ignore |
| RetryTimerExpired (raised by the RetryTimer, `pageRetryMs`) | ignore | ignore | Connecting / open stream | ignore |
<!-- generated:PageConnectionStateMachine:end -->

`Connected` is what `isConnected` of `statusMarkOf` reads. Send is pressable only in `Connected` (FR-232). Each line of the stream starts the StallTimer again. `connection-state.mjs` in `page/lib` holds the table, so unit tests walk the table.

#### 4.4.9 WatchClientStateMachine (`currentWatchClientState`), in `client.js`

<!-- generated:WatchClientStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Connecting
    Connecting --> Streaming : StreamOpened
    Retrying --> Streaming : StreamOpened
    Streaming --> Ended : LastLineReceived
    Connecting --> Retrying : StreamBroken
    Streaming --> Retrying : StreamBroken
    Retrying --> Retrying : StreamBroken
    Connecting --> Ended : ConnectRefused
    Retrying --> Ended : ConnectRefused
    Retrying --> Ended : WatchRetryTimerExpired
    Retrying --> Retrying : RetryDelayExpired
    Ended --> [*]
```
<!-- generated:WatchClientStateMachineDiagram:end -->

<!-- generated:WatchClientStateMachine:begin -->
| Event \ State | Connecting | Streaming | Retrying | Ended |
| --- | --- | --- | --- | --- |
| StreamOpened | Streaming / print WatchStarted | error | Streaming / clear the WatchRetryTimer | final |
| LastLineReceived | error | Ended / print the last line, exit 0 | error | final |
| StreamBroken | Retrying / start the WatchRetryTimer and the RetryDelayTimer | Retrying / start the WatchRetryTimer and the RetryDelayTimer | - / start the RetryDelayTimer | final |
| ConnectRefused (any 4xx) | Ended / print the error line, exit 1 | error | Ended / print WatchLost, exit 1 | final |
| WatchRetryTimerExpired (raised by the WatchRetryTimer, `watchRetryWindowMs`) | ignore | ignore | Ended / print WatchLost, exit 1 | final |
| RetryDelayExpired (raised by the RetryDelayTimer, `watchRetryDelayMs`) | ignore | ignore | - / open the stream again | final |
<!-- generated:WatchClientStateMachine:end -->

`ConnectRefused` is any 4xx; a 5xx, also 503 `ServerStopping`, is a `StreamBroken`.

#### 4.4.10 AgentActivityStateMachine (`currentAgentActivityState`), one per Board in each MCP Server (R-302)

<!-- generated:AgentActivityStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Waiting
    Waiting --> Reading : ReadToolCalled
    Reading --> Reading : ReadToolCalled
    Working --> Reading : ReadToolCalled
    Reading --> Reading : ReadReplySent [current post]
    Reading --> Working : ReadHoldExpired
    Waiting --> Working : WorkToolCalled
    Reading --> Working : WorkToolCalled
    Working --> Working : WorkToolCalled
    Waiting --> Waiting : AnswerAccepted [current post and work calls settled]
    Reading --> Waiting : AnswerAccepted [current post and work calls settled]
    Working --> Waiting : AnswerAccepted [current post and work calls settled]
    Waiting --> Waiting : OpenToolFinished [current post and work calls settled]
    Reading --> Waiting : OpenToolFinished [current post and work calls settled]
    Working --> Waiting : OpenToolFinished [current post and work calls settled]
    Reading --> Waiting : TurnEnded [work calls settled]
    Working --> Waiting : TurnEnded [work calls settled]
    Waiting --> Working : ShowActivityCalled [the asked activity is working]
    Waiting --> Reading : ShowActivityCalled [the asked activity is reading]
    Waiting --> Waiting : ShowActivityCalled [the asked activity is waiting]
    Reading --> Working : ShowActivityCalled [the asked activity is working]
    Reading --> Reading : ShowActivityCalled [the asked activity is reading]
    Reading --> Waiting : ShowActivityCalled [the asked activity is waiting]
    Working --> Working : ShowActivityCalled [the asked activity is working]
    Working --> Reading : ShowActivityCalled [the asked activity is reading]
    Working --> Waiting : ShowActivityCalled [the asked activity is waiting]
```
<!-- generated:AgentActivityStateMachineDiagram:end -->

<!-- generated:AgentActivityStateMachine:begin -->
| Event \ State | Waiting | Reading | Working |
| --- | --- | --- | --- |
| ReadToolCalled | Reading / post the activity `reading` | - / post the activity `reading`, clear the ReadHoldTimer | Reading / post the activity `reading` |
| ReadReplySent | ignore | - [current post] / start the ReadHoldTimer; ignore [superseded post] | ignore |
| ReadHoldExpired (raised by the ReadHoldTimer, `readingSignalHoldMs`) | ignore | Working / post the activity `working` | ignore |
| WorkToolCalled | Working / post the activity `working` | Working / clear the ReadHoldTimer, post the activity `working` | - / post the activity `working` |
| AnswerAccepted | - [current post and work calls settled] / post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] | Waiting [current post and work calls settled] / clear the ReadHoldTimer, post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] | Waiting [current post and work calls settled] / post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] |
| OpenToolFinished | - [current post and work calls settled] / post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] | Waiting [current post and work calls settled] / clear the ReadHoldTimer, post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] | Waiting [current post and work calls settled] / post the activity `waiting`; ignore [current post and work call running]; ignore [superseded post] |
| TurnEnded | ignore | Waiting [work calls settled] / clear the ReadHoldTimer, post the activity `waiting`; ignore [work call running] | Waiting [work calls settled] / post the activity `waiting`; ignore [work call running] |
| ShowActivityCalled | Working [the asked activity is `working`] / the tool posts `working`; Reading [the asked activity is `reading`] / the tool posts `reading`; - [the asked activity is `waiting`] / the tool posts `waiting` | Working [the asked activity is `working`] / clear the ReadHoldTimer, the tool posts `working`; - [the asked activity is `reading`] / clear the ReadHoldTimer, the tool posts `reading`; Waiting [the asked activity is `waiting`] / clear the ReadHoldTimer, the tool posts `waiting` | - [the asked activity is `working`] / the tool posts `working`; Reading [the asked activity is `reading`] / the tool posts `reading`; Waiting [the asked activity is `waiting`] / the tool posts `waiting` |
| StatusToolCalled | ignore | ignore | ignore |
<!-- generated:AgentActivityStateMachine:end -->

The MCP Server starts one instance in `Waiting` for each Board of its session. The Board Server owns the Signal (4.4.11). The source of a request, including a Send or the Claude Code chat, makes no difference to the following classification. Classify a known call after argument and configuration validation; the internal `end_turn` call skips the validation (IMPS-775).

| Tools | Event and point of delivery |
| --- | --- |
| `read_messages`, `read_board`, `take_screenshot`, `find_cell_at` | `ReadToolCalled` before running the tool (FR-180). Give the call the post identity of its `reading` post. Deliver `ReadReplySent` with that identity once on the reply, including an error reply. |
| `draw_mermaid`, `draw_skeletons`, `draw_table`, `draw_framework`, `edit_items`, `delete_items`, `arrange_figures`, `undo_operation`, `import_png`, `import_svg`, `load_excalidraw` | `WorkToolCalled` before running the tool (FR-1114). |
| `save_excalidraw`, `export_png`, `export_svg`, `scroll_view` | `WorkToolCalled` before running the tool (FR-1269). |
| `open_board`, `create_board` | `WorkToolCalled` once the Loaded Board resolves (FR-1270). Deliver `OpenToolFinished` once on settlement, including failure, with the identity of that call's `working` post (FR-1281). |
| `list_boards`, `rename_board`, `archive_board`, `unarchive_board`, `delete_board`, `close_board` | `WorkToolCalled` for the resolved Board (FR-1270). Use the timing below. |
| `read_status` | `StatusToolCalled` (FR-1271). The call observes the Board even when the Agent uses it to re-arm the Monitor. |
| `write_answer` | Capture the post identity at call start. Deliver `AnswerAccepted` only on a successful Board Server reply, including the queued reply of FR-397. A rejection, a timeout or a failed call supplies no completion event (FR-039, FR-1275). |
| `show_activity` | `ShowActivityCalled` with the validated activity. The tool issues the single post named by the effect and returns its own reply (IMPS-723). |
| `end_turn` (internal hook tool) | `TurnEnded` for every existing Board instance of the session, with its own work call count, before the normal tool path (FR-1282, IMPS-775). |

Resolve the Board once for the call. Use `board` when given, `id` for `create_board`, otherwise the Current Board, including for `list_boards`. A call with no resolved Board supplies no event, except `end_turn`, which acts on every existing instance. For `open_board` and `create_board`, deliver `WorkToolCalled` as soon as the successful open supplies the Loaded Board ID, before waiting for a Page. For the remaining Board management tools deliver it before the tool runs. An Unloaded Board has no Signal. A failed activity request cannot load a Board, undo a lifecycle change or prevent the tool from running.

Use the ActivitySenderStateMachine of 4.4.16 for the ordered requests of FR-1276. Assign a fresh local post identity when enqueuing each post, including an equal value. An automatic post returns control immediately. A failed automatic request uses the existing diagnostic path. The caller of `show_activity` gets the outcome of its own request. A sender failure never rolls back the local state, starts a retry of a tool or cancels a later post.

The MCP Server decides the guards from the facts of the call. A `ReadReplySent` belongs to the current post exactly when its identity is that of the latest `reading` post and that post is still current. Every other read reply belongs to a superseded post. A second read cancels the first timer at call start. Its reply starts a full new interval. A work call, an accepted Answer or turn end which posts `waiting`, or `show_activity` supersedes the read and clears its timer. `read_status` leaves the timer alone. The only promotion is `ReadHoldExpired` from the separate ReadHoldTimer of 4.4.12. The activity machine never reads the clock.

For an Answer, capture the identity of the latest post, or the fact that the instance has yet to post. A call begun before the first post remains current until the first post. A new tool post supersedes every earlier Answer capture. The automatic promotion of a read carries forward the captures for that read to the identity of its `working` post. Thus a slow `write_answer` which overlaps only the promotion can still end the work. A capture equal to the resulting current post is current. Every other capture is superseded.

Keep a set of running work calls in the MCP tool caller for each Board and session. Add the call before delivering `WorkToolCalled` and remove it exactly once on settlement, including failure. Supply the set size with `AnswerAccepted`, `OpenToolFinished`, and `TurnEnded`. Zero means work calls settled and a positive size means work call running. `TurnEnded` applies to the session and carries no post identity. An `open_board` or `create_board` keeps its `working` post during the call while that post is current. On settlement, remove the call before delivering `OpenToolFinished`. Deliver it only if the call supplied `WorkToolCalled`. Its post is current when its identity equals that of the latest post. An accepted Answer or turn end during a drawing leaves the mark alone (FR-1274, FR-1282). Finishing the drawing supplies no delayed `waiting` post. For other work calls, including failures, an eligible Answer, an eligible turn end, or a reply of `waiting` to the alive check ends the work. An explicit `show_activity` always reports the asked activity.

A successful rename moves the existing instance, sender, pending calls and timers together to the new Board ID. Follow the same move on learning `oldBoardId` from a reply. Resolve pending sends through the instance's current ID. When both IDs already have local entries, keep the instance of the renamed Board, discard the superseded destination instance and its unsent automatic posts, and settle its pending explicit requests with the existing Board error. A request already sent receives its own result. A confirmed unload or deletion disposes of the instance and its timer. A later load starts in `Waiting`. An MCP Server restart also starts fresh. A Page reload changes none of these facts.

#### 4.4.11 BoardSignalStateMachine (`currentBoardSignalState`), one per Loaded Board in the Board Server (R-302)

<!-- generated:BoardSignalStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Unwatched
    Unwatched --> Unresponsive : BoardWatched [highest priority is unresponsive]
    Unwatched --> Working : BoardWatched [highest priority is working]
    Unwatched --> Reading : BoardWatched [highest priority is reading]
    Unwatched --> Waiting : BoardWatched [highest priority is waiting]
    Unwatched --> Unwatched : ActivityPosted
    Unwatched --> Unwatched : AliveReplyMissed [current post]
    Waiting --> Unresponsive : ActivityPosted [highest priority is unresponsive]
    Waiting --> Working : ActivityPosted [highest priority is working]
    Waiting --> Reading : ActivityPosted [highest priority is reading]
    Waiting --> Waiting : ActivityPosted [highest priority is waiting]
    Waiting --> Unresponsive : WatcherDropped [highest priority is unresponsive]
    Waiting --> Working : WatcherDropped [highest priority is working]
    Waiting --> Reading : WatcherDropped [highest priority is reading]
    Waiting --> Waiting : WatcherDropped [highest priority is waiting]
    Waiting --> Unwatched : BoardUnwatched
    Reading --> Unresponsive : ActivityPosted [highest priority is unresponsive]
    Reading --> Working : ActivityPosted [highest priority is working]
    Reading --> Reading : ActivityPosted [highest priority is reading]
    Reading --> Waiting : ActivityPosted [highest priority is waiting]
    Reading --> Unresponsive : WatcherDropped [highest priority is unresponsive]
    Reading --> Working : WatcherDropped [highest priority is working]
    Reading --> Reading : WatcherDropped [highest priority is reading]
    Reading --> Waiting : WatcherDropped [highest priority is waiting]
    Reading --> Unresponsive : AliveReplyMissed [current post and highest priority is unresponsive]
    Reading --> Working : AliveReplyMissed [current post and highest priority is working]
    Reading --> Reading : AliveReplyMissed [current post and highest priority is reading]
    Reading --> Waiting : AliveReplyMissed [current post and highest priority is waiting]
    Reading --> Unwatched : BoardUnwatched
    Working --> Unresponsive : ActivityPosted [highest priority is unresponsive]
    Working --> Working : ActivityPosted [highest priority is working]
    Working --> Reading : ActivityPosted [highest priority is reading]
    Working --> Waiting : ActivityPosted [highest priority is waiting]
    Working --> Unresponsive : WatcherDropped [highest priority is unresponsive]
    Working --> Working : WatcherDropped [highest priority is working]
    Working --> Reading : WatcherDropped [highest priority is reading]
    Working --> Waiting : WatcherDropped [highest priority is waiting]
    Working --> Unresponsive : AliveReplyMissed [current post and highest priority is unresponsive]
    Working --> Working : AliveReplyMissed [current post and highest priority is working]
    Working --> Reading : AliveReplyMissed [current post and highest priority is reading]
    Working --> Waiting : AliveReplyMissed [current post and highest priority is waiting]
    Working --> Unwatched : BoardUnwatched
    Unresponsive --> Unresponsive : ActivityPosted [highest priority is unresponsive]
    Unresponsive --> Working : ActivityPosted [highest priority is working]
    Unresponsive --> Reading : ActivityPosted [highest priority is reading]
    Unresponsive --> Waiting : ActivityPosted [highest priority is waiting]
    Unresponsive --> Unresponsive : WatcherDropped [highest priority is unresponsive]
    Unresponsive --> Working : WatcherDropped [highest priority is working]
    Unresponsive --> Reading : WatcherDropped [highest priority is reading]
    Unresponsive --> Waiting : WatcherDropped [highest priority is waiting]
    Unresponsive --> Unresponsive : UnresponsiveSessionDropped [highest priority is unresponsive]
    Unresponsive --> Working : UnresponsiveSessionDropped [highest priority is working]
    Unresponsive --> Reading : UnresponsiveSessionDropped [highest priority is reading]
    Unresponsive --> Waiting : UnresponsiveSessionDropped [highest priority is waiting]
    Unresponsive --> Unresponsive : AliveReplyMissed [current post and highest priority is unresponsive]
    Unresponsive --> Working : AliveReplyMissed [current post and highest priority is working]
    Unresponsive --> Reading : AliveReplyMissed [current post and highest priority is reading]
    Unresponsive --> Waiting : AliveReplyMissed [current post and highest priority is waiting]
    Unresponsive --> Unwatched : BoardUnwatched
```
<!-- generated:BoardSignalStateMachineDiagram:end -->

<!-- generated:BoardSignalStateMachine:begin -->
| Event \ State | Unwatched | Waiting | Reading | Working | Unresponsive |
| --- | --- | --- | --- | --- | --- |
| BoardWatched (raised by the WatcherPresenceStateMachine) | Unresponsive [highest priority is unresponsive] / publish signal; Working [highest priority is working] / publish signal; Reading [highest priority is reading] / publish signal; Waiting [highest priority is waiting] / publish signal | error | error | error | error |
| ActivityPosted (`POST /v1/boards/<id>/activity`, with the session and the activity) | - / keep post | Unresponsive [highest priority is unresponsive] / keep post, publish signal; Working [highest priority is working] / keep post, publish signal; Reading [highest priority is reading] / keep post, publish signal; - [highest priority is waiting] / keep post | Unresponsive [highest priority is unresponsive] / keep post, publish signal; Working [highest priority is working] / keep post, publish signal; - [highest priority is reading] / keep post; Waiting [highest priority is waiting] / keep post, publish signal | Unresponsive [highest priority is unresponsive] / keep post, publish signal; - [highest priority is working] / keep post; Reading [highest priority is reading] / keep post, publish signal; Waiting [highest priority is waiting] / keep post, publish signal | - [highest priority is unresponsive] / keep post; Working [highest priority is working] / keep post, publish signal; Reading [highest priority is reading] / keep post, publish signal; Waiting [highest priority is waiting] / keep post, publish signal |
| AliveReplyMissed (raised by the AliveCheckStateMachine of the session, 4.4.13) | - [current post] / apply missed reply; ignore [superseded post] | ignore | Unresponsive [current post and highest priority is unresponsive] / apply missed reply, publish signal; Working [current post and highest priority is working] / apply missed reply, publish signal; - [current post and highest priority is reading] / apply missed reply; Waiting [current post and highest priority is waiting] / apply missed reply, publish signal; ignore [superseded post] | Unresponsive [current post and highest priority is unresponsive] / apply missed reply, publish signal; - [current post and highest priority is working] / apply missed reply; Reading [current post and highest priority is reading] / apply missed reply, publish signal; Waiting [current post and highest priority is waiting] / apply missed reply, publish signal; ignore [superseded post] | - [current post and highest priority is unresponsive] / apply missed reply; Working [current post and highest priority is working] / apply missed reply, publish signal; Reading [current post and highest priority is reading] / apply missed reply, publish signal; Waiting [current post and highest priority is waiting] / apply missed reply, publish signal; ignore [superseded post] |
| WatcherDropped (raised by the WatcherPresenceStateMachine, with the session of the Watcher name) | error | Unresponsive [highest priority is unresponsive] / drop session, publish signal; Working [highest priority is working] / drop session, publish signal; Reading [highest priority is reading] / drop session, publish signal; - [highest priority is waiting] / drop session | Unresponsive [highest priority is unresponsive] / drop session, publish signal; Working [highest priority is working] / drop session, publish signal; - [highest priority is reading] / drop session; Waiting [highest priority is waiting] / drop session, publish signal | Unresponsive [highest priority is unresponsive] / drop session, publish signal; - [highest priority is working] / drop session; Reading [highest priority is reading] / drop session, publish signal; Waiting [highest priority is waiting] / drop session, publish signal | - [highest priority is unresponsive] / drop session; Working [highest priority is working] / drop session, publish signal; Reading [highest priority is reading] / drop session, publish signal; Waiting [highest priority is waiting] / drop session, publish signal |
| UnresponsiveSessionDropped (raised by the AliveCheckStateMachine of the removed session) | ignore | error | error | error | - [highest priority is unresponsive] / drop session; Working [highest priority is working] / drop session, publish signal; Reading [highest priority is reading] / drop session, publish signal; Waiting [highest priority is waiting] / drop session, publish signal |
| BoardUnwatched (raised by the WatcherPresenceStateMachine) | error | Unwatched / drop all sessions, publish signal | Unwatched / drop all sessions, publish signal | Unwatched / drop all sessions, publish signal | Unwatched / drop all sessions, publish signal |
<!-- generated:BoardSignalStateMachine:end -->

The BoardSignalStateMachine owns the only Signal of a Loaded Board. It starts in `Unwatched` with an empty map keyed by session. Each entry holds the last accepted activity of that session and its local post identity, or `unresponsive` after a retained miss. An absent entry contributes nothing. A session posts only `reading`, `working` or `waiting` (FR-417).

Evaluate the guards on a candidate map which includes the effect on entries of the event being considered. Select exactly one highest priority in the order `unresponsive`, `working`, `reading`, `waiting` (FR-917). The empty map has highest priority `waiting`. The `Unwatched` state keeps its own Signal until `BoardWatched`. The current state of another machine never enters this calculation.

| Effect | Change committed by the transition |
| --- | --- |
| keep post | Replace the entry of the posting session with the accepted activity and a fresh post identity. Raise `BusyActivityPosted` with that identity for `reading` or `working`, or `WaitingActivityPosted` for `waiting`, to 4.4.13. Do this also on a self-transition. |
| apply missed reply | `AliveReplyMissed` carries the session, the post identity and the decision of 4.4.13. With `retain`, replace that session's entry with `unresponsive` and consume the identity. With `remove`, delete that session's entry. Its check has already entered `Ended`. |
| drop session | For `WatcherDropped`, delete the entry with the key of the Watcher whose grace ended and raise `SessionDropped` for that key. A keyless Watcher (IMPS-719) drops nothing. Preserve the keyed removal even if another Watcher of the session remains (R-302, round 3). For `UnresponsiveSessionDropped`, delete the entry of the session whose check ended in 4.4.13. An absent entry stays absent. |
| drop all sessions | Remove every entry and raise `SessionDropped` for each affected session. |
| publish signal | After all raised events in the dispatcher step, publish the committed Signal once via `signalChanged` to every Page if it differs from the last published Signal (FR-1278). |

For `AliveReplyMissed`, the `current post` guard means that the post identity on the event equals the identity kept for that session (TRM-631). Check the identity before computing the candidate map. A later post has a fresh identity even when its activity is equal. A retained miss consumes the checked identity, and a waiting post clears the check for the earlier identity. `Waiting` ignores `AliveReplyMissed` as shown in the table. An Answer reaches this machine through the activity post of 4.4.10.

A successful unload or stop disposes of the instance and its checks. A failed unload preserves them. A rename preserves the instance and changes the ID used for later output. A new load begins with an empty map. A Page reload reads the committed Signal in `streamOpened` and changes neither the map nor any timer. FR-226 takes precedence while the Page is disconnected or the Board is `unwatched`.

#### 4.4.12 TimerStateMachine (one for each timer)

<!-- generated:TimerStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running : TimerStarted
    Running --> Running : TimerStarted
    Running --> Idle : TimerCleared
    Running --> Idle : DurationElapsed [current start]
```
<!-- generated:TimerStateMachineDiagram:end -->

<!-- generated:TimerStateMachine:begin -->
| Event \ State | Idle | Running |
| --- | --- | --- |
| TimerStarted | Running / set the clock to the duration of the timer | - / set the clock to the duration of the timer again |
| TimerCleared | ignore | Idle / clear the clock |
| DurationElapsed (the clock of the runtime (`setTimeout`) ends) | ignore | Idle [current start] / raise the event of the timer (4.4.12) to the owner machine; ignore [superseded start] |
<!-- generated:TimerStateMachine:end -->

"Start the X" in an effect of another machine raises `TimerStarted` to the timer X, and "clear the X" raises `TimerCleared`. Each row below instantiates this table independently. Only the timer measures the duration. The owner reacts to its expiry event. There is no clock comparison, delay or polling inside an owner state.

Each instance starts in `Idle` and uses its injected clock. `createTimer` creates a dispatcher when it receives none. Each start prepares a fresh local identity and a monotonic deadline and reserves the callback before committing `Running` (IMPS-770). A failed reservation leaves the former state and start in place and reaches `reportError`. A successful reservation replaces any former timeout. The callback captures the instance and start and enters through `dispatchExternalEvent`. `current start` means the identity of the outstanding start on that instance. `superseded start` covers every other identity. Clear, expiry, replacement and disposal invalidate the former start, including callbacks already queued. Consume a current start before raising its single expiry event through `raiseEvent`. The owner handles that event in the same drain.

The clock adapter splits a duration above the runtime limit into parts of at most 2147483647 ms. Each part belongs to the same start and checks its identity before scheduling another part on the injected clock. Only the end of the full duration delivers `DurationElapsed`.

The timers:

| Timer | Owner machine | Duration (5.1) | Event to the owner machine | traces |
|:---|:---|:---|:---|:---|
| EmptyServerTimer | ServerStateMachine | `--empty-stop-ms` | `EmptyServerTimerExpired` | FR-237 |
| JobTimer (one per running Job) | JobStateMachine | `--job-timeout-ms`; 2 x `--job-timeout-ms` for `mermaid`, `import`, `export` | `JobTimedOut` | FR-033, FR-415 |
| NoPageTimer (one per Loaded Board) | JobStateMachine | `--job-timeout-ms` | `NoPageTimerExpired` | FR-415 |
| FolderMoveRetryTimer (one per stored Board) | BoardLifecycleStateMachine | `folderMoveRetryMs` | `FolderMoveRetryTimerExpired` | FR-675, FR-676 |
| WatcherGraceTimer (one per Watcher name, including during the synchronous save of an unload) | WatcherPresenceStateMachine | `watcherGraceMs` | `WatcherGraceTimerExpired` | FR-230, IMPS-323 |
| WarnTimer (one per Loaded Board) | BoardIdleStateMachine | `--idle-unload-ms` minus the warning time of FR-160 | `WarnTimerExpired` | FR-160 |
| IdleTimer (one per Loaded Board) | BoardIdleStateMachine | `--idle-unload-ms` | `IdleTimerExpired` | FR-159 |
| StallTimer (one per Page) | PageConnectionStateMachine | `streamStallMs` | `StreamStalled` | FR-748 |
| RetryTimer (one per Page) | PageConnectionStateMachine | `pageRetryMs` | `RetryTimerExpired` | FR-748 |
| ScrollHoldTimer (Person input, one per Page) | ScrollHoldStateMachine for Person input | `scrollHoldAfterInputMs` | `ScrollHoldTimerExpired` | FR-250, IMPS-772 |
| ScrollHoldTimer (`scroll_view`, one per Page) | ScrollHoldStateMachine for `scroll_view` | `scrollHoldAfterInputMs` | `ScrollHoldTimerExpired` | FR-1268, IMPS-772 |
| WatchRetryTimer (one per `client.js watch`) | WatchClientStateMachine | `watchRetryWindowMs` | `WatchRetryTimerExpired` | FR-723 |
| RetryDelayTimer (one per `client.js watch`) | WatchClientStateMachine | `watchRetryDelayMs` | `RetryDelayExpired` | FR-723 |
| ReadHoldTimer (one per Board in each MCP Server) | AgentActivityStateMachine | `readingSignalHoldMs` (3000 ms from the current read reply) | `ReadHoldExpired` | FR-1113, FR-1272, FR-1273 |
| AliveCheckTimer (one per session on each Loaded Board) | AliveCheckStateMachine | `aliveCheckAfterMs` (180000 ms from an accepted `reading` or `working` post) | `AliveCheckTimerExpired` | FR-1207, FR-1208 |
| AliveReplyTimer (one per session on each Loaded Board) | AliveCheckStateMachine | `aliveReplyTimeoutMs` (60000 ms from the check) | `AliveReplyTimerExpired` | FR-1210, FR-1277 |
| ServerCertEndTimer (one in the Board Server, while LAN mode is on) | LanModeStateMachine | the time from the entry into `On` to the end (`notAfter`) of the server certificate which LAN mode uses, never later than `caNotAfter` (FR-558, IMPS-742) | `ServerCertEndTimerExpired` | FR-1238 |
| OpenWaitTimer (one per open which waits in `Fetching`) | PageLibraryFetchStateMachine | 60 s (IMPS-759) | `OpenWaitTimerExpired` | FR-1249 |

The cells of each table count the tests of the machine (R4 State Transition Tables and Tests): the code group writes one test per cell and per guard branch from the JSON.

#### 4.4.13 AliveCheckStateMachine (`currentAliveCheckState`), one per session on each Loaded Board in the Board Server (R-308)

<!-- generated:AliveCheckStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Scheduled : BusyActivityPosted
    Scheduled --> Scheduled : BusyActivityPosted
    Asking --> Scheduled : BusyActivityPosted
    Unresponsive --> Scheduled : BusyActivityPosted
    Scheduled --> Idle : WaitingActivityPosted
    Asking --> Idle : WaitingActivityPosted
    Unresponsive --> Idle : WaitingActivityPosted
    Scheduled --> Asking : AliveCheckTimerExpired
    Asking --> Unresponsive : AliveReplyTimerExpired [open streams include the checked session or are empty]
    Asking --> Ended : AliveReplyTimerExpired [open streams belong to other sessions only]
    Asking --> Asking : SessionWatchOpened
    Unresponsive --> Unresponsive : SessionWatchOpened
    Unresponsive --> Ended : OtherSessionWatchOpened [the checked session lacks an open stream]
    Idle --> Ended : SessionDropped
    Scheduled --> Ended : SessionDropped
    Asking --> Ended : SessionDropped
    Unresponsive --> Ended : SessionDropped
    Ended --> [*]
```
<!-- generated:AliveCheckStateMachineDiagram:end -->

<!-- generated:AliveCheckStateMachine:begin -->
| Event \ State | Idle | Scheduled | Asking | Unresponsive | Ended |
| --- | --- | --- | --- | --- | --- |
| BusyActivityPosted (a post of `reading` or `working` by the session) | Scheduled / start the AliveCheckTimer | - / start the AliveCheckTimer again | Scheduled / clear the AliveReplyTimer, start the AliveCheckTimer | Scheduled / start the AliveCheckTimer | final |
| WaitingActivityPosted (a post of `waiting` by the session) | ignore | Idle / clear the AliveCheckTimer | Idle / clear the AliveReplyTimer | Idle | final |
| AliveCheckTimerExpired (raised by the AliveCheckTimer, `aliveCheckAfterMs`) | ignore | Asking / start the AliveReplyTimer, write `AliveCheckRequested` on each open watch stream of the session | ignore | ignore | final |
| AliveReplyTimerExpired (raised by the AliveReplyTimer, `aliveReplyTimeoutMs`) | ignore | ignore | Unresponsive [open streams include the checked session or are empty] / raise AliveReplyMissed with retain; Ended [open streams belong to other sessions only] / raise AliveReplyMissed with remove | ignore | final |
| SessionWatchOpened (a watch stream with the session key of the session opens on the Board) | ignore | ignore | - / write `AliveCheckRequested` on the new stream after `WatchStarted` and the lines of FR-1125 | - / write `AliveCheckRequested` on the new stream after `WatchStarted` and the lines of FR-1125 | final |
| OtherSessionWatchOpened (after a stream with another session key is registered on the Board) | ignore | ignore | ignore | Ended [the checked session lacks an open stream] / raise UnresponsiveSessionDropped; ignore [the checked session has an open stream] | final |
| SessionDropped (the `WatcherDropped` of the session, or the `BoardUnwatched` of the Board) | Ended | Ended / clear the AliveCheckTimer | Ended / clear the AliveReplyTimer | Ended | final |
<!-- generated:AliveCheckStateMachine:end -->

Create the machine in `Idle` on the first accepted activity post of the session on the Loaded Board (IMPS-722). Deliver the raised activity event immediately. `BusyActivityPosted` carries the post identity assigned by 4.4.11. Retain it on every entry into `Scheduled`, including a self-transition. `WaitingActivityPosted` releases it. Only a post creates an instance. An absent or disposed instance consumes no events. `Ended` releases both timers, the identity and the instance. A subsequent post creates a fresh instance in `Idle`.

| State | Outstanding timer and meaning |
| --- | --- |
| Idle | Both timers are idle. The session has posted `waiting`. |
| Scheduled | Only the AliveCheckTimer runs. Its start belongs to the latest accepted `reading` or `working` post. |
| Asking | Only the AliveReplyTimer runs. The Board Server has requested an answer for the retained post. |
| Unresponsive | Both timers are idle. The reply deadline passed and the session remains on the Board under FR-1210. |
| Ended | Final. The session has left the set of checks on this Loaded Board. |

On `AliveCheckTimerExpired`, start the AliveReplyTimer before delivering output, including when the session has zero open streams. Record `AliveCheckRequested` in `server.log` and write the Event only to the open watch streams of the checked session (IMPS-724). `client.js watch` prints the line for the Monitor of Claude Code (FR-715). A failed log write or stream write leaves the deadline intact and permits delivery to the other streams.

`SessionWatchOpened` in `Asking` or `Unresponsive` sends the Event only to the new matching stream after `WatchStarted` and the lines of FR-1125. The new stream leaves the existing deadline and state intact. A replacement stream counts as open only after registration. A Page connection is independent of a watch stream.

For `AliveReplyTimerExpired`, the dispatcher's input adapter attaches an immutable snapshot of the distinct session keys of open watch streams on this Loaded Board at delivery of the deadline. It derives this fact from the registered streams in the same synchronous step, before another external event can run. A closed stream, a Watcher name in grace and a keyless stream supply no session key. A session with two open streams occurs once. The guard reads only this event fact.

| Guard | Decision and raised event |
| --- | --- |
| open streams include the checked session or are empty | The set contains the checked key, or its size is zero. Enter `Unresponsive`. Raise `AliveReplyMissed` with `retain`, the session and the retained post identity (FR-1210). |
| open streams belong to other sessions only | The set has positive size and every key differs from the checked key. Enter `Ended`. Raise `AliveReplyMissed` with `remove`, the session and the retained post identity before releasing the instance (FR-1277). |

The BoardSignalStateMachine applies the deadline decision and selects the highest priority in one change. The removal branch shows the other sessions' result without an intervening error mark.

After registering a watch stream with a session key, the Board Server snapshots the open session keys and raises `OtherSessionWatchOpened` through the dispatcher to each existing check of another session on the Board. If the registration raises `BoardWatched`, that event is delivered first. An `Unresponsive` check with no open stream ends and raises `UnresponsiveSessionDropped` for its session. A check with an open stream stays `Unresponsive`. The BoardSignalStateMachine selects the Signal from the remaining entries (FR-1277, FR-917).

Any accepted post of the checked session answers the outstanding check. `reading` and `working` enter `Scheduled` with a full new check interval. `waiting` returns to `Idle`. A post of another session leaves the check intact. `SessionDropped` from 4.4.11 ends the named check. Successful unload or stop ends all its checks. A failed unload preserves their deadlines.

A `waiting` post under FR-1281 or FR-1282 clears the session's alive check and contributes `waiting` to the Signal (FR-917).

The Agent answers at the time it reads the Event, silently, for the named Board in the same session (FR-1211). It answers `waiting` while waiting for the Person's reply, after finishing in chat or after finishing on the Board. It answers `working` only while work continues. When a chat reply ends the turn, the `Stop` hook posts `waiting` for each eligible Board under FR-1282. `StopFailure` does the same when an API error ends the turn. The alive check covers a turn that the Person interrupts.

A permission prompt, `AskUserQuestion`, a long tool call or a long generation can keep the Agent from reading a Monitor line before the deadline. A false `unresponsive` mark can then hide another session's activity under FR-917. The next accepted post of the affected session recovers the mark (FR-1213). Opening a stream for the affected session leaves its check in place. A missed reply triggers no retry of a drawing, deletion or Answer and changes no Board content.

Under a running clock and dispatcher, a last accepted `reading` or `working` post at time T causes a check at T + 180000 ms and, in the absence of a further accepted post, a decision at T + 240000 ms. A new post, removal or unload ends that particular interval. The read promotion is itself a fresh `working` post. Thus silent work cannot leave a permanent turning arc.

#### 4.4.14 LanModeStateMachine (`currentLanModeState`), one in the Board Server (R-315)

<!-- generated:LanModeStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Off
    Off --> Starting : LanModeRequested
    On --> On : LanModeRequested
    Ending --> Ending : LanModeRequested
    Starting --> On : LanListenCompleted
    Starting --> Off : LanModeStartFailed
    On --> Off : ServerCertEndTimerExpired
    Off --> Ending : ServerStopStarted
    Starting --> Ending : ServerStopStarted
    On --> Ending : ServerStopStarted
    note right of Starting : LanModeRequested / defer
```
<!-- generated:LanModeStateMachineDiagram:end -->

<!-- generated:LanModeStateMachine:begin -->
| Event \ State | Off | Starting | On | Ending |
| --- | --- | --- | --- | --- |
| LanModeRequested (a request `POST /v1/start-lan-mode` (5.3)) | Starting / read the certificate files of LAN mode and listen on `--lan-port` and, with a CA, on `--ca-port` | - / defer the request | - / reply isLanMode true | - / reply 503 ServerStopping |
| LanListenCompleted (the port `--lan-port` listens; the port `--ca-port` may have failed (FR-578)) | error | On / reply isLanMode true, send LanModeStarted, send lanModeChanged to every Page, add the notice of FR-1219, start the ServerCertEndTimer | error | ignore |
| LanModeStartFailed (no certificate which LAN mode may use (FR-998, FR-1218), `--lan-port` in use (FR-1227), or any other error (`Internal`, IMPS-737)) | error | Off / close the ports of LAN mode, reply the error of the reason, send LanModeFailed | error | ignore |
| ServerCertEndTimerExpired (the server certificate which LAN mode uses has ended (4.4.12, FR-1238)) | error | error | Off / close the ports of LAN mode, send lanModeChanged to every Page, send ServerCertEnded | ignore |
| ServerStopStarted (raised by the ServerStateMachine (4.4.1)) | Ending | Ending / reply 503 ServerStopping | Ending / clear the ServerCertEndTimer | ignore |
<!-- generated:LanModeStateMachine:end -->

The Board Server starts with the machine in `Off`: the local port (`--port`, http on 127.0.0.1) and the Control API listen, and LAN mode waits for a request (FR-044, ADR-57). `LanModeRequested` is a request `POST /v1/start-lan-mode` (5.3) from the MCP Server (FR-1230) or from `board.js start-lan-mode` (FR-1235). The effect of `Off` reads the certificate files of LAN mode and binds the ports with no wait in the effect; the reads and the binds end in one event: `LanListenCompleted` when `--lan-port` listens, or `LanModeStartFailed` when the certificate is missing or ended (FR-998, FR-1218), `--lan-port` is in use (FR-1227), or any other error stops the start (`Internal`, IMPS-737). The reply of a failure carries the error of the reason: 409 `CertMissing`, 409 `PortInUse`, or 500 `Internal`. The check of the end of the certificate belongs to the reads, so no guard of the table reads the clock (R4 State Definition). A failed bind of `--ca-port` alone is no failure of LAN mode: the machine reaches `On`, and the Board Server sends `CaPortFailed` (FR-578, FR-579). A request in `Starting` waits as a deferred event and gets the reply of `On` after the start, or starts a new try after a failure. A second request in `On` changes nothing (FR-1226).

The effect of `Starting` into `On` sends `lanModeChanged` on each open stream of a Page (FR-1224, IMPS-731), sends the Event `LanModeStarted` (FR-1225), and, in the years of `certDeprecatedFrom`, adds the text of IMPS-726 to the notices (FR-1219), and starts the ServerCertEndTimer (4.4.12, IMPS-742). No Board unloads, and no stream of a Page or of a Watcher closes, at a start of LAN mode (FR-1223).

LAN mode ends in two ways. First, the server certificate which LAN mode uses ends while the Board Server runs (FR-1238): `ServerCertEndTimerExpired` moves the machine from `On` to `Off`, the effect closes `--lan-port` and `--ca-port`, sends `lanModeChanged` with `isLanMode: false` to each open stream of a Page (FR-1239, IMPS-731), and sends the Event `ServerCertEnded` (FR-1240). No Board unloads, and the local port and the streams on the local address stay open (FR-1223); a Page on another device loses the stream, because a certificate which has ended lets no device in. A later request starts LAN mode again from `Off` with the certificate files at that time: the MCP Server runs `setup.js --prepares-lan-mode` first (FR-1231), which makes a new server certificate before `caNotAfter` (FR-156), and after `caNotAfter` the request gets `CertMissing` (FR-1218). Second, LAN mode ends with the Board Server: the transition of the ServerStateMachine into `Stopping` raises `ServerStopStarted` to the LanModeStateMachine, and the machine moves to `Ending`, where a request gets 503 `ServerStopping`; the effect of `On` clears the ServerCertEndTimer. The ports of LAN mode close with the other ports at the end of `Stopping` (4.4.1, FR-1229), so a Page on another device still gets `streamCloseAnnounced` first. A bind which ends in `Ending` is ignored; the close at the end of `Stopping` closes the port. No request turns LAN mode off while the Board Server runs (ADR-57); only the end of the server certificate does (FR-1238).

Fault: a bind of `--lan-port` which fails leaves the local port and every Loaded Board as they were (FR-1227), so the user keeps the Boards on the computer. Secondary damage: none, because the start of LAN mode stops nothing.

#### 4.4.15 PageLibraryFetchStateMachine (`currentPageLibraryFetchState`), one in the Board Server (R-332)

<!-- generated:PageLibraryFetchStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Ready : [<Data Root>/vendor/<manifest ID>/ exists]
    [*] --> NotFetched : [no folder <Data Root>/vendor/<manifest ID>/]
    NotFetched --> Fetching : ListenCompleted
    NotFetched --> Fetching : OpenRequested
    Fetching --> Fetching : OpenRequested
    Ready --> Ready : OpenRequested
    Unavailable --> Fetching : OpenRequested
    Fetching --> Ready : FetchSucceeded
    Fetching --> Unavailable : FetchFailed
    Fetching --> Fetching : OpenWaitTimerExpired
```
<!-- generated:PageLibraryFetchStateMachineDiagram:end -->

<!-- generated:PageLibraryFetchStateMachine:begin -->
| Event \ State | NotFetched | Fetching | Ready | Unavailable |
| --- | --- | --- | --- | --- |
| ListenCompleted (raised by `server.js` once, after the Board API and the Control API listen (IMPS-754): the same point as `ListenCompleted` of the ServerStateMachine, so it has the same name; the machines share no event, so their order does not matter) | Fetching / start the fetch of IMPS-755 | error | ignore | error |
| OpenRequested (a request `POST /v1/boards/<id>/open` (5.3)) | Fetching / start the fetch of IMPS-755, hold the open, start its OpenWaitTimer | - / hold the open, start its OpenWaitTimer | - / go on with the open | Fetching / start a new fetch of IMPS-755, hold the open, start its OpenWaitTimer |
| FetchSucceeded (every file of the list is checked, and the folder `<manifest ID>/` is in place (IMPS-755, IMPS-757)) | error | Ready / clear each OpenWaitTimer, go on with each held open | error | error |
| FetchFailed (a request failed, a tarball failed its `integrity`, or a file differs from the list (IMPS-757)) | error | Unavailable / keep the cause, clear each OpenWaitTimer, reply 503 PageLibrariesUnavailable with the cause to each held open | error | error |
| OpenWaitTimerExpired (raised by the OpenWaitTimer of one held open, 60 s (IMPS-759)) | error | - / reply 503 PageLibrariesUnavailable (the fetch still runs) to the open of the timer | ignore | ignore |
<!-- generated:PageLibraryFetchStateMachine:end -->

The machine holds the state of the libraries of the Page for the list of the plugin (`vendor-manifest.json`, manifest ID of IMPS-754): `NotFetched` (no checked libraries, and no fetch runs yet), `Fetching` (one fetch of IMPS-755 runs), `Ready` (the folder `<Data Root>/vendor/<manifest ID>/` holds every checked file), and `Unavailable` (the last fetch failed; the machine keeps the cause). The Board Server enters `Ready` at its creation when the folder exists, and `NotFetched` otherwise; `ListenCompleted` then starts the fetch at once (FR-1248). At most one fetch runs, because only `NotFetched` and `Unavailable` start one. The fetch ends in one event, `FetchSucceeded` or `FetchFailed`, and no effect waits for the fetch (R4 Processing and Timers). An open in `Fetching` waits behind its own OpenWaitTimer (4.4.12): the fetch that ends first answers the open, and an open whose timer ends gets 503 `PageLibrariesUnavailable` while the fetch goes on (IMPS-759). An open in `Unavailable` starts a new fetch, so a computer that comes back on the internet needs no restart. The Board API reads the state for `GET /b/<id>/` and `GET /vendor/<path>` and changes nothing: `Ready` serves the checked file, `Unavailable` replies 503 `PageLibrariesUnavailable` with the kept cause, and `NotFetched` and `Fetching` reply 503 `PageLibrariesUnavailable` with the cause that the fetch still runs (IMPS-760). The cells of the table count the tests of the machine: 20.

#### 4.4.16 ActivitySenderStateMachine (`currentActivitySenderState`), one per Board instance in the MCP Server

<!-- generated:ActivitySenderStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Sending : PostQueued
    Sending --> Sending : PostQueued
    Sending --> Sending : PostSettled [a queued post remains]
    Sending --> Idle : PostSettled [the queue is empty]
    Sending --> Sending : BoardLeft
```
<!-- generated:ActivitySenderStateMachineDiagram:end -->

<!-- generated:ActivitySenderStateMachine:begin -->
| Event \ State | Idle | Sending |
| --- | --- | --- |
| PostQueued (an activity post enters the queue of the Board) | Sending / send the oldest queued post | - / drop the oldest automatic post when the queue is over its limit |
| PostSettled (the outstanding request ends with a reply, a refusal or its timeout) | error | - [a queued post remains] / send the oldest queued post; Idle [the queue is empty] |
| BoardLeft (the Board is closed or deleted) | ignore | - / reject and drop all queued posts |
<!-- generated:ActivitySenderStateMachine:end -->

The sender raises `PostQueued` when it enqueues an automatic post or the post for `show_activity`. The request adapter raises `PostSettled` when the outstanding request ends. The MCP Server raises `BoardLeft` when it disposes of the Board instance. A request already sent receives its own result. The queue limit is `activityQueueMaxCount` (100 waiting posts per instance, IMPS-771). On overflow, drop the oldest automatic post and preserve the order of the remaining posts. The table has seven cases when the two `PostSettled` guards in `Sending` count separately.

#### 4.4.17 ScrollHoldStateMachine (`currentScrollHoldState`), two per Page

<!-- generated:ScrollHoldStateMachineDiagram:begin -->
```mermaid
stateDiagram-v2
    [*] --> Following
    Following --> Holding : HoldRequested
    Holding --> Holding : HoldRequested
    Holding --> Following : ScrollHoldTimerExpired
```
<!-- generated:ScrollHoldStateMachineDiagram:end -->

<!-- generated:ScrollHoldStateMachine:begin -->
| Event \ State | Following | Holding |
| --- | --- | --- |
| HoldRequested (an input of the Person, or a `scroll_view` request, one for each instance) | Holding / start the ScrollHoldTimer | - / start the ScrollHoldTimer again |
| ScrollHoldTimerExpired (raised by the ScrollHoldTimer, `scrollHoldAfterInputMs`) | ignore | Following |
<!-- generated:ScrollHoldStateMachine:end -->

The Page raises `HoldRequested` to the Person-input instance on an input of FR-250 and to the `scroll_view` instance on receipt of `scrollRequested` (FR-1268, IMPS-700). Each ScrollHoldTimer raises `ScrollHoldTimerExpired` to its own instance. The Page checks both holds for the automatic scroll to a new Answer or drawing. For the scroll requested by `scroll_view` itself, the Page checks the Person-input hold. An open text editor still holds back scrolling under FR-250 and FR-1145. Each instance uses the same four table cells.

### 4.5 Behavior

#### Message and Answer flow

traces: UC-11

```mermaid
sequenceDiagram
    participant Person
    participant Page as Leader Page
    participant Server
    participant Agent as Agent (Monitor + client.js)
    Person->>Page: types "What is 2+3?"
    Page->>Server: POST /b/<id>/api/elements (changed text, editingId)
    Person->>Page: leaves the text editor
    Page->>Server: POST /b/<id>/api/elements (no editingId)
    Server->>Server: tracker: TextSettled after settleMs
    Server->>Agent: Event MessageReceived (line on the watch stream)
    Agent->>Server: POST /v1/boards/<id>/answer {"text": "5"}
    Server->>Page: SSE jobAssigned {jobId, jobKind: "answer", text, x, y, lineHeight}
    Page->>Page: convertToExcalidrawElements, updateScene
    Page->>Server: POST /b/<id>/api/job {pageId, jobId, isOk, elements}
    Server->>Agent: 200 {ids, x, y}
```

#### Drawing flow (0.5.0)

traces: UC-13, UC-17

```mermaid
sequenceDiagram
    participant Agent as Agent (client.js)
    participant Server
    participant Page as Leader Page
    participant Other as Other Page
    Agent->>Server: POST /v1/boards/<id>/draw {elements, at?}
    Server->>Server: check Skeletons (5.10.1), choose the Drawing Start Point (5.10.4)
    Server->>Page: SSE jobAssigned {jobId, jobKind: "draw", opId, elements, x, y}
    Page->>Page: load fonts, convertToExcalidrawElements, bind arrows, mark "claudeItem"
    Page->>Server: POST /b/<id>/api/job {pageId, jobId, isOk, elements}
    Server->>Server: filter the result, write snapshots/<opId>.json, merge, Baseline
    Server->>Other: SSE elementsChanged
    Server->>Agent: 200 {opId, ids, x, y, width, height}
    Agent->>Server: POST /v1/boards/<id>/undo
    Server->>Server: restore from the Snapshot, Baseline
    Server->>Page: SSE elementsChanged
    Server->>Other: SSE elementsChanged
    Server->>Agent: 200 {opId, opKind, restoredCount}
```

`delete` and `undo` run on the Board Server only (no Job): `delete` and `undo` change `isDeleted` and copy saved states, and need no text measure (ADR-009).

#### Page start

traces: UC-10, FR-022

1. The Page reads the Board Token from `#t=`. Without the Board Token, the Page shows "This page needs the full link ...".
2. When the Excalidraw API is ready, the Page opens `GET /b/<id>/api/stream?boardToken=<Board Token>&pageId=<random id>`.
3. On `streamOpened`, the Page merges the Board with `reconcileElements` (Excalidraw's rule; the rule keeps the text that a Person types on the Page), marks the Board Server versions as known, and sends Elements that the Board Server does not have yet.
4. After the merge, on every change, the Page sends the Elements whose `version` is not the known one.
5. When the stream breaks, the browser opens the stream again after 2 s. The next `streamOpened` brings the Board again.

#### Order of an unload (0.8.0)

traces: UC-5, UC-7, UC-8, FR-570, FR-1002

The transition into `Unloading` (4.4.5) runs steps 1 to 4 (`session.beginUnload(reason)`), and `SaveSucceeded` in `Unloading` runs steps 5 to 8 (`session.finishUnload(detail)` runs steps 5 to 7):

1. Clear the WarnTimer, the IdleTimer, and the save and tick intervals of the session.
2. Reject queued and running Jobs with `BoardNotLoaded`, and send `AnswerFailed` for each Answer Job.
3. For `idle`: delete the copies older than 14 days, and write the copy of FR-161 into `unload-copies/` (FR-1252, IMPS-761, IMPS-762).
4. Save `sends.json`, `board.json`, `baseline.json` (IMPS-661), and `meta.json` synchronously while the WatcherGraceTimers keep running (IMPS-323). The save raises `SaveSucceeded` or `SaveFailed`. On `SaveFailed`, return the Board to `Loaded` and start the WarnTimer and the IdleTimer again (4.4.5). On `SaveSucceeded`, dispose of the WatcherGraceTimers with the session during the remaining unload steps.
5. Send `streamCloseAnnounced {reason}` to each Page, and end the stream of each Page.
6. Write the last line to each Watcher, and end the stream of each Watcher.
7. Send the Event `BoardUnloaded`.
8. Remove the session from the host. The Host raises `LastBoardUnloaded` to the ServerStateMachine at the end of the outer step (the request or the timer and every event and deferred request that the step started), when no session remains, no Board stands in an in-between state, and the ServerStateMachine is `Serving`. So a deferred archive or deletion of the last Board moves the folder before the stop, also after a wait for the FolderMoveRetryTimer.

The save comes before any notice, so a Watcher which reacts at once finds a whole Board. Notices go out when the data is safe (the "after" of R4 Glitch).

#### Shared state (0.8.0)

| State | Writers | Rule |
|:---|:---|:---|
| Host map, catalog | Control API routes | Sync steps, no `await` inside (ADR-013). |
| `elements` of a session | Board API, Jobs, Board Server plans | No `await` between reading and changing (Chapter 7). |
| Rename and a running Job | Rename changes the one `paths` value | Every store reads the `paths` value through `pathsOf`, so no store keeps the old folder, and `mkdirSync` cannot make the old folder again. The Job result writes with the new paths. |
| A session across an `await` | Board API routes | The route reads the body first, then resolves the session, so no `await` lies between. A Job that resumes checks `session.isClosed`. A closed session refuses with `BoardNotLoaded`. |
| Board Server stop | `host.stopAll` | `host.stopAll` sets `Stopping` before the first `await`, and the guard of 4.4.1 refuses lifecycle requests. The transition into `Stopping` raises `ServerStopStarted` to each BoardLifecycleStateMachine and to the LanModeStateMachine (4.4.14), so a request that waits for the FolderMoveRetryTimer, and each request deferred behind the waiting request, gets `ServerStopping`, and the folder stays where the folder is (4.4.5). |
| Read-Modify-Write on a file | One writer per file; `writeFileAtomic` | `sends.json` writes the whole file. |
| Two Servers | `server.lock`; the port bind fails for the second on the same ports | `server.js` takes `server.lock` first (IMPS-569), so at most one Board Server writes a Data Root, also on other ports. `board.js start` reports `DataRootInUse` or `PortInUse`. `ensureServer` waits for an exit first. |
| Two first starts | `migration.lock` | IMPS-256, ADR-023. |

There are two locks, in one order: `server.js` takes `server.lock` and then `migration.lock`; `board.js` takes `server.lock`, gives `server.lock` back, and then takes `migration.lock`; `setup.js` takes only `migration.lock`. A process holds a claim (IMPS-614) only for the removal of one stale lock. No file transaction holds an external call. A stream write never blocks a step.

### 4.6 Decisions

The technology choices which affect the whole project are in 1.7: the component and the sync of the Pages (APR-1, earlier ADR-001 and ADR-002), the delivery of the component (APR-8, earlier ADR-004), and Mermaid (APR-9, earlier ADR-010).

#### ADR-000: Compare with the smallest design

The smallest design that meets the 0.8.0 requirements: one Board Server process per Board on separate ports, with one folder each, and the Agent keeps a list of ports. The smallest design meets "many Boards" on paper. The smallest design fails R-210 (3 fixed ports, one LAN trust), because each process needs a separate port and CA trust, and each Page needs a separate origin.

The adopted design adds to the 0.7.15 design:

| Added | Served rule | Served requirement |
|:---|:---|:---|
| `HostBoards` and `RunLoadedBoard` | SRP: lifetime of many, behavior of one | R-210, R-216 |
| `BoardCatalog` in memory | R5, no disk read per retry of a Page | IMPS-325, IMPS-332 |
| `TrackWatchers`, watch stream | State belongs to the Board Server that can report the state | R-218, R-220 |
| `sends.json` | SoC: a log is not a data store | R-217, R-237 |
| `route-table.js` | DRY: paths, limits, and touches in one table | FR-200, FR-159, IMPS-428 |
| Split of `mcp.js` into `tools/*.js` | SRP, file ownership per SUB | R-221, R-223 |
| `page/lib/*.mjs` | R7, unit tests for Page decisions | R-220, R-225 |
| `file-rule.js` | DRY of the file rule | R-235 |
| `svg-links.json`, `svg-swap.js` | No path in an Element (NFR-014) | R-238 |
| `debug-log.js` | SoC: no token use, separate from Events | R-239 |

Not added: a database, a bundler, a WebSocket library, a Page router, an inline SVG cleaner, an event bus, an async lifecycle queue.

#### ADR-003: The Leader Page writes Answers

- Context: the width and height of text depend on fonts. Only a browser measures the width and height right.
- Decision: the first Page writes each Answer with `convertToExcalidrawElements`. When the first Page leaves, the next Page takes over. With no Page, Answers wait (R-007).
- Result: `POST .../answer` can reply 202 (L-5). A Page that runs a Job must stay open until the Job ends; otherwise the Job moves to the next Leader Page.

#### ADR-005: A Board Token for every Page, also on the computer of the Board Server

- Context: R-004 asks for a Board Token for the LAN. On 127.0.0.1, any web site in the user's browser could still send requests to the Board Server, and other programs on the computer could too.
- Decision: every Page needs the Board Token. The Board Token is in the URL after `#`, so the browser does not send the Board Token in requests or in the Referer header. The Board API also checks `Origin` (FR-045, FR-048).
- Result: the user must open the full link once. The Board Token stays the same across restarts.

#### ADR-006: https only for LAN mode, self-signed, node-forge

- Context: browsers treat http on other computers as not safe, and some functions do not work (R-013). Browsers treat `127.0.0.1` as safe.
- Decision: http on 127.0.0.1, always; https on all addresses on `--lan-port` for LAN mode, beside the local address (R-014; R-315 and ADR-57 replace the switch between the two). `setup.js --prepares-lan-mode` installs node-forge (BSD-3-Clause; chosen from the dual license of node-forge) and makes the certificate (R-015). Node makes the key.
- Result: L-2. The local address needs no npm install.

#### ADR-007: Two Skills in one repository

- Decision: `debug-board-server` runs the Board Server. `talk-on-board` talks on the Board and starts the Board Server when the Board Server is not running (R-016; names from 0.7.0, R-047). One name, one kind of work. From 0.7.13 to 0.7.16, four more Skills lead a person through a thinking method: `consult-on-board`, `five-whys`, `four-forms`, and `issue-driven`.
- Result: the installation puts both folders side by side.

#### ADR-008: Apache-2.0 license

- Decision: Apache-2.0, for the patent grant of Apache-2.0.

#### ADR-009: The Leader Page lays out new and changed drawings; the Board Server deletes and undoes (0.5.0)

- Context: text size, text in shapes, arrow bindings, and Mermaid layout need the browser and Excalidraw code (ADR-003). Deletion and undo only change `isDeleted` or copy saved states.
- Decision: `draw`, `edit`, and `mermaid` are Jobs for the Leader Page, in the same queue as Answers (FR-027). `delete` and `undo` run on the Board Server, at once, also with no Page.
- Reason: the Agent draws, changes, and deletes Items, like a Person. Only a browser can measure text.
- Alternatives: the Board Server makes Elements (the Board Server cannot measure text, and Excalidraw's binding code would need a copy in Node); all five as Jobs (`undo` would need a Page, and a large deletion would wait behind Answers).
- Result: draw, edit, and Mermaid need an open Page (L-9). Draw, edit, and Mermaid requests do not wait in the queue with no Page (503 `NoPage`), because the Agent needs the IDs at once and a late drawing confuses people.

#### ADR-011: A Snapshot of the whole Board, undo per Operation (0.5.0)

- Context: ruling R-016 of 2026-10-31 (option a): before each edit or delete by the Agent, the Board Server saves the whole Board; `undo` restores the Board to the state before the last Operation of the Agent.
- Decision: the Snapshot file has the whole Board (as the owner asked, and as a copy for a person in an emergency). `undo` copies back only the Elements that the Operation changed, with new versions, so that Pages take the copied Elements by IMPS-20. `undo` covers `draw` and `mermaid` too, and keeps the last 20 Operations. An Element that a Person changed after the Operation stops `undo` (FR-104) until the user agrees (`--overrides-conflict`).
- Alternatives: put back the whole Board (the put-back would also throw away the work that a Person did after the Operation); undo only one step (the Agent could not take back a drawing in three steps).
- Result: Answers (`write_answer`) have no undo; the Agent deletes a wrong Answer with `delete`, and `undo_operation` can take back the `delete`.

#### ADR-012: One process, `HostBoards` and `RunLoadedBoard`

Decision: as section 4.3. `RunLoadedBoard` owns the store, the tracker, the sync of the Pages (`SyncPages`), the Jobs (`HandOutJobs`), and the idle timer; `HostBoards` owns the set and the limits. Rejected: a child process per Board (ports, memory, LAN trust). Rejected: Board ID as a parameter on every hub call (every function learns about Boards).

#### ADR-013: Lifecycle steps are synchronous

Status: revised by R-302 (0.8.0).

Decision: load, unload, create, rename, archive, restore, and delete use sync file calls (`board-folder-file-store.js`). Each read, save, and folder move raises the result as an event, and the BoardLifecycleStateMachine has an in-between state for each request (4.4.5), so no guard reads the result of an effect (R4 Glitch, MUST). An in-between state defers the requests which come in the state. The wait between two tries of a folder move is the FolderMoveRetryTimer (4.4.12), not a block of the process, so each lifecycle call of the Host returns a Promise of the reply (4.2.3). The stop of the Board Server awaits `close` of the ports, so the ServerStateMachine has the state `Stopping` and a guard on every lifecycle request (7.1, FR-298). Cost: a load of a large Board blocks other Boards for the time of the read (NFR-020 bounds the time). Alternatives: accept the synchronous steps with 3 states (the first form of the ADR; refused by R-302, because the guards read the results of the effects).

The Board Folder holds no open handle (every write closes the written file), so the rename can fail only through another program. `CLAUDE_PLUGIN_DATA` is under the user's `.claude` folder, not in a synced folder, by default. The Board Server tries 5 times, 100 ms apart, because spike S7 measured a lock of a virus scanner of up to 176 ms (12-20; 3 tries before).

#### ADR-014: Watch stream, and Sends in a separate file

`watch` holds one stream to the Control API. The Board Server knows who watches, because the stream is open. `read_messages` reads `GET .../sends`, because `server.log` holds all Boards, the Board Server empties `server.log` at each start, and a read must work after a restart (SC-183). 20 Sends per Board cover the gap of a re-armed Monitor, and `read_messages` shows all 20 Sends (R-242). `unreadSendCount` is the difference of two counts minus the Sends read ahead, and the MCP Server of the session keeps all three, so the Board Server keeps no per-reader state. The Board Server keeps only whether any session has read a Send (FR-1102), and a new session gets the start of the count from the note (`unreadStartPoint`). With no running Board Server, `read_messages` reads `sends.json` and nobody writes the note, so a session which starts later may hear of such a Send once more; the Board Server loses no Send. An auto-sent Message counts as a Send (FR-299), so the two sending modes meet R-217 and R-236 alike. The Board Server reads the Board, so the Board Server can tell the Agent about new text with Events, one JSON line each, in a log file and in the watch stream.

#### ADR-015: The Board Server plans table growth (R-208)

Options: (a) the Leader Page moves lines (the draft), (b) the Leader Page measures, the Board Server moves. With (a), the planner would run in the browser, and the Board Server must trust a Page for Elements outside the Job. FR-099 refuses such trust on purpose, so option (a) would need a hole. A Person's edit on a Page that is not the Leader Page would need a second path. The planner would also be untestable in `node --test` or need a copy in two module systems. With (b), the Leader Page still measures (only the Leader Page can, ADR-003), one pure function serves both paths, and each Page shows the same result. The ruling's words are "the page moves the lines": the person sees the lines move. Option (b) changes the ruled mechanism, not the behavior, and the owner accepted the change (R-243).

#### ADR-016: User paths stay in the MCP Server

The MCP Server reads and writes every path that the Agent names. The Board Server stores links as data and hands the links only to the Control API. So no request from the LAN can reach a code path that opens a local file. The cost is that an export travels as JSON over 127.0.0.1, up to 32 MB (the Job limit), which is fine for a file written once.

#### ADR-017: Figure id is `fig-<opId>`

`opId` is unique per Board, comes from `reserveOpId` before the Job starts, and never repeats after undo (R-023, kept across restarts). The Job carries the `opId`, the Page stamps the `opId`, and `filterDrawResult` stamps the `opId` again, so a Job result cannot choose another. `/api/elements` takes any `customData`, so the Board Server drops `grwbFigure` and `grwbMermaidKind` from an Element that the Board Server first sees from a Page (FR-626), and an Element that the Board holds keeps the stamps that the Board has. The id is unique per Board only, and the stamp check also stops a pasted Item from bringing the id of another Board. `customData` is not `groupIds`, so R-206 holds.

#### ADR-018: Tool set

As section 6. The owner's rule is one job per tool (R-223), not a number. Merging tools to save bytes would cost more in wrong calls. NFR-018 and a test hold the cost.

#### ADR-019: One render path; exact crop (R-228, R-235)

A box that the person draws asks for the area of the box, so a crop is exact, and `take_screenshot` behaves the same. `excludedIds` keeps the person's box out of the picture. `export_png` takes `scale` 1 to 4 with a cap of 8000 px, because the 2000 px cap of a screenshot is for context, not for a file. `export_svg` needs no scale. `exportingFrame` ignores `exportPadding` (measured on Excalidraw 0.18.1), so a margin is part of the Region.

#### ADR-020: The original SVG (R-238)

Choice 1: (a) base64 in the `href` of the `<image>`. An SVG loaded as an image runs no script and loads nothing, also when a person opens the exported file as a top-level document. Option (b) needs an allow-list cleaner and attack tests, and ids and styles of the original could clash. Choice 2: (a) link only, in the owner's words; a moved or edited file falls back to the PNG and says so. Choice 3: (a) `export_png` uses the Board PNG. Option (b) would send the original to a Page again. R-238 speaks of `export_svg`, and L-13 states the limit. Choice 3 can change later without a format change.

#### ADR-021: Cache policy

| Cache | What | Invalidation | Allowed staleness | Simultaneous expiry |
|:---|:---|:---|:---|:---|
| `BoardCatalog` | `meta.json` and Board Token of each stored Board | The one writer updates file and memory in one step | none, as the Board Server is the only writer | none; built once at start |
| MCP `seenSendCounts`, `readAheadSeqs` | per Board and session | each reply | until the next reply | none |
| MCP `currentBoard` | one ID | `open`, `create`, `close`, `oldBoardId`, archive, delete | a rename by another session: one reply | none |
| MCP `knownTokens` | Board Tokens seen in `open` replies | never (a Board Token does not change) | none | none |
| Loaded Boards | the Board in memory | saved every `saveMs`; evicted by FR-211 | `saveMs` on disk | one idle timer per Board, each unload is sync |
| Page modules | `cache-control: no-store` | none | none | none |

#### ADR-022: Pure Page modules as `.mjs`

The Page has no build step (1.8), and the repo package is CommonJS. `.mjs` files load in the browser by `import`, and in `node --test` by `import()`. The Board API serves the `.mjs` files from an allow-list, so no path from a URL reaches the disk.

#### ADR-023: Migration comes before every read, with a lock file

Options: (a) a lock file taken by whichever of `board.js`, `setup.js`, or `server.js` runs first; (b) bind the Control port first and hold the others; (c) read the old path until the migration ends. Option (b) does not cover `setup.js` and the check in `board.js`, which run before any Board Server. Option (c) keeps two paths for one thing, in every reader. Option (a) passes R4 Race Condition (MUST), R4 State Machine (faults) (MUST), and R2 DRY (one place) (MUST), and option (a) is the only option that passes all three. A process that finds a lock judges the lock stale by the `pid` in the lock and the start of the process with the same `pid` (IMPS-264).

#### ADR-024: The SVG of a Leader Page is untrusted

Any holder of a link can become the Leader Page, and the file lands in the owner's folder. ADR-020 settles the original inside `<image>`; the outer document is a different input. The MCP Server checks the outer document with an allow-list that fails closed, before any other step (FR-297). The element names are `svg`, `metadata`, `defs`, `style`, `mask`, `symbol`, `image`, `use`, `g`, `rect`, `path`, `text`, `a`, and `clipPath`. Basis: R3 Defensive Programming (MUST), R8 Input and Injection (MUST). A rule that takes the SVG only from a Leader Page on the computer of the MCP Server would fail the LAN use of the owner.

#### ADR-025: Names before code, TypeScript last (R-251)

Decision: a naming gate stands before step 2: terms and tooltips move to JSON, and the owner reviews the 27 tools and the API names. 0.8.0 stays JavaScript, the receiver of the link is in 0.8.0 (R-248), the button is in 0.8.1, and 0.9.0 moves the code to TypeScript with no change of behavior.

Why: names are cheapest to change before code. 0.8.0 splits `server.js`, `mcp.js`, and `app.js`; moving the three files to TypeScript first means splitting the three files twice, and moving the three files later has the Playwright tests of 0.8.0 as a guard. A failure stays easy to place when a move and a change of behavior never share a release.

Cost: one more reading round for the owner before step 2. R-005 (no build) needs new words from the owner at 0.9.0, because a build for developers comes in; users still build nothing.

#### ADR-26: No report of an old text after a restart

- Status: Accepted
- Context: a Page that stayed open can send the Board of the Page again after a restart.
- Decision: the Board Server treats an old text or drawing which first appears after the start as old. The sentences are in IMPS-16.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-27: A Leader Page which is on screen

- Status: Accepted
- Context: in the live test, 0.4.0, Edge froze the Leader Page in a hidden tab, and every Answer timed out while the iPad page was awake.
- Decision: the Page tells the Board Server whether the Page is on screen, and the Board Server chooses a Leader Page which is on screen. The sentences are in IMPS-52.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-28: A second measure of the Answers

- Status: Accepted
- Context: Answers that the Page measured before the font loaded lost the right end.
- Decision: a new Leader Page measures every Answer again with the loaded font. The sentences are in IMPS-56.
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
- Context: the owner said: a Person wants to paste a part of a spec and talk about the part.
- Decision: the Page offers the image tool, the paste, and the drop of an image. The sentences are in FR-080.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-33: A PNG for a Mermaid picture

- Status: Accepted
- Context: FR-083 refuses SVG files.
- Decision: the Leader Page turns the SVG picture of Mermaid into a PNG. The sentences are in FR-095.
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

#### ADR-35: An undo over a change of a Person needs a Permission

- Status: Accepted
- Context: a Person may have worked on the drawing of the Agent since; `undo` must not throw that work away without a check.
- Decision: an undo stops when an Element of the Operation changed later, until the call has `overridesConflict`. The sentences are in FR-104.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-36: No Operation without a Snapshot

- Status: Accepted
- Context: no Operation without a way back.
- Decision: the Board Server applies no Operation when the Board Server cannot write the Snapshot file. The sentences are in FR-106.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-37: The bound shapes of an arrow in the Item

- Status: Accepted
- Context: the Agent must see which shapes an arrow joins before the Agent edits a diagram.
- Decision: each arrow and line Item names the shapes at both ends. The sentences are in FR-108.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-38: Line breaks and fonts of Mermaid labels

- Status: Accepted
- Context: the Page showed `<br>` as text, and Mermaid measured Japanese labels with the font of Mermaid, so the boxes were too small and overlapped after IMPS-106 made the boxes wider.
- Decision: the Leader Page changes `<br>` into a line break and loads Excalifont before conversion. The converter measures with `Excalifont, Xiaolai, sans-serif` for every display font (FR-522, IMPS-163, IMPS-164).
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-39: One move of a bound arrow

- Status: Accepted
- Context: a shape and the arrow of the shape in one `edit` moved the arrow twice, and an arrow with three or more points got one long segment.
- Decision: an arrow bound to moved shapes moves once, from the boxes before the edit to the boxes after the edit. The sentences are in FR-117.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-40: A margin around a Screenshot of one Item

- Status: Accepted
- Context: the Screenshot cut Items and labels at the edge of the area.
- Decision: the Leader Page leaves 40 px around the drawing, and adds the labels and the shapes of the chosen Items. The sentences are in FR-118.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-41: The size of an arrow comes from the points

- Status: Accepted
- Context: a vertical line with points `[[0,0],[0,730]]` was `width` 100 and `height` 0, so the placement put an Answer on the line.
- Decision: the size of an arrow or a line is the size of the points. The sentences are in FR-119.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-42: The asked place in the reply of an Answer

- Status: Accepted
- Context: the Agent could not see that the Answer of the Agent went to another place, and Japanese Answers were wider than the Board Server thought.
- Decision: the reply states the asked place and whether the Answer moved lower, and a full-width character counts as 1 em. The sentences are in FR-120.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-43: A short form of a Send

- Status: Accepted
- Context: the full event took much of the context of the Agent.
- Decision: `client.js sent --prints-brief-fields` prints only the chosen fields. The sentences are in FR-121.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-44: Absolute paths and real files only

- Status: Accepted
- Context: the working folder of a plugin MCP Server is unknown, and a link could hide another file type (review of 0.6.0).
- Decision: a tool takes an absolute path, follows the links, and checks the type of the real file. The sentences are in FR-137.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-45: No file on the word of a Board text

- Status: Accepted
- Context: a file block goes onto the Board, and anyone with the link can read the Board.
- Decision: the instructions of the MCP Server tell the Agent to take `file` only from the user or from the own task, once for all tools (FR-147, R-302: NFR-018).
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the writer of the earlier spec (no ruling ID recorded).

#### ADR-46: A Copy button at each link

- Status: Accepted
- Context: the owner asked for a Copy button at each link in the UAT.
- Decision: each link of the dialog has a Copy button. The sentences are in FR-164.
- Alternatives: the behavior without the rule, with the harm which the context names. The earlier spec records no other alternative.
- Consequences: the requirement which the record names holds the rule, and a change of the rule starts from the context.
- Decider: the owner (the context names the request; no ruling ID recorded).

#### ADR-47: The Drawing Start Point in the tool text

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

#### ADR-49: The whole Board in the first view

- Status: Accepted
- Context: a person, the Agent, or a paste can leave an unintended object far from the other Items, at the edge of the Board. A first view of one part of the Board hides the object.
- Decision: the first view of a Page shows the whole Board, so that a person notices an unintended object at the edge. The sentence is in FR-022.
- Alternatives: a first view of the newest Items at a readable zoom. The view hides the edge of the Board, so nobody notices the object.
- Consequences: on a large Board, the texts are small in the first view, and the Person zooms in to read the texts. With an Item far away, the zoom of the first view is below 10%, the smallest zoom of Excalidraw (IMPS-644).
- Decider: the owner (R-294).

#### ADR-50: Names in the form of the naming rule, with no exception
- Status: Accepted (20261225T231152Z). Replaces the earlier decision of ADR-50, which kept seven names outside the naming rule: ruling R-297 ("change every name as recommended") keeps no name outside the rule, and ruling R-327 renamed the five switches of the command line.
- Context: NDD asks for an Event name in the past tense and for a Boolean name with the form of a statement (R2 Naming, MUST), with no exception for a name which the project gives. The review of R-325 found seven names in another form.
- Decision: the seven names take the form of the rule (table). The two stream events between the Board Server and the Page change with the Page and the Board Server together. Each of the five switches keeps its former name as a former name until version 0.9.0 (5.13, R-327).
- Alternatives: keep the seven names as the usual words of a protocol or of a command line. The rule makes no exception, and no ruling accepts one.
- Consequences: a check of the names leaves out no name. A caller of a former switch gets the line `renamed: <former> is now <new>` (FR-1017) and the same behavior until 0.9.0.
- Decider: the owner (R-297, R-327).

| Former name | New name | Rule | traces |
| ----------- | -------- | ---- | ------ |
| `streamClosing` | `streamCloseAnnounced` | An Event name is in the past tense. | IMPS-324 |
| `ping` | `heartbeatSent` | An Event name is in the past tense. | FR-748 |
| `--no-board` | `--skips-board` | A Boolean name of a flag is a statement. | FR-767 |
| `--brief` | `--prints-brief-fields` | A Boolean name of a flag is a statement. | FR-121 |
| `--lan` (`setup.js`) | `--prepares-lan-mode` | A Boolean name of a flag is a statement. `server.js` and `board.js start` take no flag of LAN mode; `board.js start-lan-mode` starts LAN mode (ADR-57). | FR-047 |
| `--check` | `--checks-lan-mode` | A Boolean name of a flag is a statement. | FR-064 |
| `--show-link` | `--shows-link` | A Boolean name of a flag is a statement. | FR-266, FR-267 |


#### ADR-51: The font subset runs in a Worker of the own origin

- Status: superseded by R-302 (the 0.8.0 UAT, 2026-12-22): an exported SVG holds no font data (FR-1015, IMPS-704); PowerPoint and Excel do not use the fonts of an SVG.

- Status: Accepted
- Context: an exported SVG holds only the glyphs which the picture uses (FR-1015). The subset chunk of Excalidraw 0.18.1 runs in a Worker, and a browser makes no Worker from a file of another origin. The chunk needs `new Function` and WebAssembly, and the Content Security Policy of the Page (FR-863) allows neither.
- Decision: the Board Server serves a Worker file, `/page/font-subset-worker.mjs`, which imports the chunk from esm.sh. Only the reply with the Worker file has a looser Content Security Policy (IMPS-641). The policy of the Page stays.
- Alternatives: whole fonts in each file (557,088 characters of SVG for 20 Japanese characters); no fonts in the file; `'unsafe-eval'` in the policy of the Page.
- Consequences: an SVG with 20 Japanese characters takes 15,700 characters, and an SVG with "Hello board" takes 2,932 characters in place of 33,940. The Worker can send no request. When esm.sh changes the address of the chunk, the file holds the whole fonts (IMPS-642).
- Decider: the BOSS (ruling R-295, spike of step 4d of 0.8.0).

#### ADR-52: One table builder; the use decides the outer frame (R-302)

- Context: the 0.8.0 UAT found two table builders (`table.js` of talk-on-board, `frame.js` of consult-on-board) and frameworks drawn as data tables with an outer frame. The owner ruled in R-302 that only Mandalart has an outer frame, and that a data table (example: a budget) has an outer frame.
- Decision: one table builder in `frame-builder.js` draws the tables of `draw_table` and the frames of `draw_framework`. The calling tool decides the outer lines: `draw_table` draws the outer lines unless `drawsOuterFrame` is false (R-202); `draw_framework` draws the outer lines only for the shape `boxGrid` (R-209). `frameworks.json` holds no value for the outer frame, because the shape decides the outer frame (OMPV, MUST).
- Alternatives: a value `hasOuterFrame` in `frameworks.json` (the outer frame is a way of drawing, not a part of the framework; refused); the shape values `tableWithOuterFrame` and `tableWithoutOuterFrame` (one value carries the form and the frame; refused by OMPV).
- Deciders: GRWB spec writer under R-302; the names passed the blind test of R-291.

#### ADR-53: The MCP Server posts the activity of each tool call (R-302, G-1)

- R-302 established the eye at read start and automatic promotion after a quiet interval following the reply. G-1 owner decision 2 changes that interval from 1 s to 3 s. The MCP Server observes the reply. Its separate ReadHoldTimer raises `ReadHoldExpired` (4.4.12). The Agent makes no extra call for the promotion.
- G-1 owner decisions 1 and 4 establish the tool classes in 4.4.10, including calls originating in chat. A work call posts `working` even from `Waiting`. `read_status` leaves the mark and the timers alone.
- The MCP Server posts activities in order through `POST /v1/boards/<id>/activity`. The BoardSignalStateMachine of the Board Server owns the Signal (ADR-54). The MCP Server suppresses a superseded Answer completion and an Answer accepted during a work call. The turn end hook covers eligible activity without a qualifying Answer (FR-1282). The next alive check covers a turn that the Person interrupts (ADR-56).
- The successful queued reply of FR-397 counts as acceptance. The Job can finish later. Its existing failure reporting remains in force. A failed request supplies no `AnswerAccepted`.
- The owner decided the visible behavior and the interval. The design places the timer with the observer of the reply and uses local identities to preserve call order without a protocol change.

#### ADR-55: The key of the CA of LAN mode and the end of LAN mode (R-302, R-314)

- Context: the CA of LAN mode of 0.7.x has an RSA key of 2048 bits and a validity of 3650 days, so a CA of 2026 stays valid until 2036. The final NIST IR 8547 (October 2026, Table 2) deprecates every quantum-vulnerable signature (RSA of any size, ECDSA, EdDSA) after 2030 and disallows every such signature after 2035 (R8 Secrets, MUST); the initial draft of November 2024, which the review of R-302 read, deprecated only the keys of 112 bits (RSA 2048) after 2030. So RSA 3072 has no later date than RSA 2048 under the final report. `node-forge` signs RSA only. The local address needs no certificate (http on 127.0.0.1, FR-044), so an ended CA ends only LAN mode. Ruling R-310 asks that the board stays usable for as long as possible when nobody maintains the product. The code review of R-302 found the key (server review No 25).
- Decision (R-314, the BOSS's reading of the free-text answer to question 90-2: recommendation a, with the yearly notice added by the owner; the owner may correct the reading at the next CGQA round): every key of LAN mode ends at `caNotAfter` (2035-12-31T23:59:59Z, the last day before IR 8547 disallows RSA). A valid CA of an earlier version stays in use (FR-1203), and no device installs a CA again. A new CA has an RSA key of `caKeyBits` (3072 bits) and ends at `caNotAfter` (FR-155). A server certificate keeps an RSA key of `serverCertKeyBits` (2048 bits) and ends no later than the CA and no later than `caNotAfter` (FR-558). From `certDeprecatedFrom` (2031-01-01) to `caNotAfter`, the keys are deprecated, and the owner accepts the risk as the owner of the data (IR 8547 4.1: "the data owner must examine this risk"); each start of LAN mode in that time tells the user, through the reply which opens a Board, that the certificate is deprecated (FR-1219, IMPS-726), and the Join dialog shows `TXT-107` (FR-1220). After `caNotAfter`, LAN mode ends: `setup.js --prepares-lan-mode` makes nothing (FR-1214, FR-1215), a request for LAN mode opens the Board on the local address and tells the user (FR-1216, FR-1217), and a request for LAN mode gets `CertMissing` while the Board Server runs on (FR-1218, FR-1227); the local address works on.
- The places of the notice (the BOSS's reading; the owner may move them): the reply of the Agent and the Join dialog of the Page. The reply comes once for each start (FR-1073, FR-1074), and the Agent says the text in the words of the user, so a Japanese user hears the sentence of the owner, "2031年以降、この証明書は非推奨となりました". The Join dialog is the one place where the Page shows the certificate (FR-158), and the Page shows English only (5.14), so `TXT-107` holds the English text. The output of `setup.js` does not carry the notice: the MCP Server reads the output only for a failure, and the user never sees the output. A notice on every Page would reach the devices of other people, who did not start the Board Server.
- Alternatives: an end at 2030-12-31 with no deprecated years (b of question 90-2; LAN mode 5 years shorter); a new CA now with a reinstall on every device (c of question 90-2; no later date under the final IR 8547); an elliptic curve key (refused: `node-forge` 1.3 signs no ECDSA certificate, and Chrome stops P-256 keys of CAs of its root store from 2027-03-15).
- Consequences: nobody installs anything again. With no maintenance, LAN mode works until the end of 2035, and the local address works with no end. A product that wants LAN mode after 2035 needs a new release with a signature that browsers accept then (for example ML-DSA, which no browser accepts for TLS today).
- Deciders: the owner (R-314, read by the BOSS of GRWB); GRWB spec writer (the places of the notice, the key sizes).

#### ADR-56: The Board Server asks the Agent whether the work goes on (R-308)

- Context: a turn of the Agent which ends without an Answer left the spinner on. R-302 put a timer into the MCP Server which set `waiting` after a time with no call (OPI-14); the owner refused the timeout and asked for the usual alive check: after 3 min with no call, ask the Agent; with no answer in 1 min, an error mode; `working` keeps the spinner, and `done` brings back the coffee cup (R-308).
- The Board Server owns one AliveCheckStateMachine per session on each Loaded Board (4.4.13). An accepted post of `reading` or `working` restarts the AliveCheckTimer (FR-1207). Its expiry starts the AliveReplyTimer and requests `AliveCheckRequested` on the matching watch streams (FR-1208). The Monitor delivers the Event to the Agent, which answers silently through `show_activity` (FR-1211).
- The owner set the intervals in R-308. G-1 owner decision 3 applies the two guards of 4.4.13 at the reply deadline. When open streams belong to other sessions only, remove the checked session (FR-1277). When open streams include the checked session or are empty, retain the missed reply as `unresponsive` (FR-1210). Retained misses have first priority under FR-917.
- The watch stream reaches the Agent after a turn ends. An MCP Server timer alone cannot ask the Agent whether the work continues. The existing `show_activity` tool carries both answers. A permission prompt or a long generation can delay the Agent's response and produce a false error mark. A later activity post recovers it.
- The look of the error mark and the words of `TXT-106` remain subject to OPI-10 and R-304.

#### ADR-54: One owner of the Signal (R-302)

- Context: three writers set the Signal of one Board: the MCP Server of each session, the Answer (FR-039), and the last Watcher who leaves. The last writer won, so the `waiting` of one session hid the `working` of another session on the same Board (R4 Multiple State Machines, R4 Race Condition, MUST).
- Decision: the BoardSignalStateMachine of the Board Server (4.4.11) owns the Signal. A session posts only the activity of the session; the WatcherPresenceStateMachine raises `BoardWatched`, `WatcherDropped`, and `BoardUnwatched`. The machine derives the Signal from the activities by one rule of priority (FR-917).
- Alternatives: keep the last writer (refused: the race stays); one Status mark per session (refused by the owner, R-309).
- Deciders: GRWB spec writer (the owner of the Signal, R4); the owner decided the look: one Status mark (R-309).

#### ADR-57: LAN mode beside the local address, with no switch (R-315)

- Context: in the design before R-315, the Board Server ran either on the local address (http on 127.0.0.1) or in LAN mode (https on all addresses), and a change of the mode restarted the Board Server, so the Boards of every session stopped for a moment, and FR-702 refused the change while a Board was loaded. The owner asked whether LAN mode alone would remove the switch (R-304, question 84-2) and whether an end-to-end encryption as in Excalidraw would remove the limit to the LAN (R-313, question 84-3). LAN mode alone needs a download and a network at the first start, opens a port on every network, shows a browser warning on the computer until the computer trusts the CA, and ends the whole Board at `caNotAfter` (ADR-55). An end-to-end encryption hides the content from a relay but builds no way to the computer, so a use outside the LAN needs a relay on the internet, which GoodRelax would run and pay for, and which stops when nobody maintains the product (R-310); SCP-9 leaves access over the internet out.
- Decision (R-315, recommendation a of question 84-3, which holds recommendation a of question 84-2): the Board Server always serves the local address with http on 127.0.0.1 on `--port` (FR-044). On request, the Board Server starts LAN mode beside the local address, with https on all addresses on `--lan-port` (FR-046, FR-1222), with no switch and no restart, so the Boards of other sessions run on (FR-1223). LAN mode ends with the Board Server (FR-1229), or earlier when the server certificate which LAN mode uses ends (FR-1238; BOSS decision under R-302, review N No 7). After `caNotAfter`, only LAN mode stays closed (FR-1216, FR-1218, ADR-55). The Status mark `stopped` asks the user to have Claude restart the whiteboard (`TXT-109`, FR-1148), and the connection tells the user, while LAN mode is off, to ask Claude for LAN mode (`TXT-56`, FR-1149); both looks stay provisional until the samples of OPI-10. The product holds no relay on the internet; a user outside the LAN can use the VPN of the home router (L-21, guidance only). SCP-9 stays.
- Decisions of the spec writer which follow from the ruling (R4, NDD; the owner may change them): the request is the Control API path `POST /v1/start-lan-mode`, and LAN mode is the LanModeStateMachine of 4.4.14 (one machine for one concern, R4). `isLanMode` takes only `true` in a tool input (OMPV, MUST): a `false` would read as "LAN mode off", which no request does, so the schema refuses `false` with `InvalidArguments`. No request turns LAN mode off while the Board Server runs: before R-315, LAN mode also ended only with a stop of the Board Server (FR-702 refused the switch while a Board was loaded), and an Agent which fills an optional flag with `false` would cut the devices of other sessions. The browser of the computer opens the Board on the local address also while LAN mode is on, so the trust command for the computer (FR-157, FR-563 to FR-565) is gone. `server.js` takes no flag of LAN mode; `--mode` and the error `RunningInOtherMode`, which no release had, are gone, and `board.js start-lan-mode` starts LAN mode from the command line.
- Alternatives: LAN mode only (b of question 84-2; refused by R-315); the switch with a restart (c of question 84-2); an end-to-end relay on the internet (b of question 84-3); the mesh VPN of the user with a wider CA (c of question 84-3: every device would install the CA again, against R-314).
- Consequences: a request for LAN mode stops no Board. The risks of LAN mode (a port on every network, the firewall question, the CA) reach only the users who ask for LAN mode. The Board Server holds two listeners for the Board API while LAN mode is on, and the Page of each origin talks to the Board Server of the origin.
- Deciders: the owner (R-315); GRWB spec writer (the path, the machine, `isLanMode` only `true`, no request to end LAN mode, the end of the trust command).

#### ADR-58: An ER diagram drawn as a class diagram (workaround for an interoperability problem)

- Status: Accepted, a workaround until the two libraries agree.
- Context: two libraries of Excalidraw do not agree on the names of the ER arrowheads. `@excalidraw/mermaid-to-excalidraw` (2.2.2 and 3.6.0) gives the ends of an `erDiagram` relation names such as `cardinality_exactly_one` and `cardinality_zero_or_many`. `@excalidraw/excalidraw` 0.18.1, the newest release on 2027-01-02, knows only `crowfoot_one`, `crowfoot_many`, and `crowfoot_one_or_many`, and draws an unknown name as a plain arrow. So the Board does not tell "one" from "many". Neither the Mermaid source nor the code of this product causes the problem.
- Decision: the Skill tells the Agent to draw an ER diagram as a `classDiagram` (FR-1299). The converter puts the numbers of a class diagram (`1`, `0..1`, `0..*`, `1..*`) as texts beside the boxes, so they need no arrowhead. The product gets no code for this.
- Alternatives: change the names in the Page after the conversion (`crowfoot_*` has no mark for "zero", so "zero or one" and "exactly one" look the same); write "1 to many" in the relation label (refused by the owner: the label does not tell which end is which); let the Agent correct the ends by hand (`edit_items` and `draw_skeletons` do not take these arrowheads).
- Consequences: an ER diagram on the Board has the look of a class diagram, and a box without columns has empty rows. `draw_mermaid` still takes an `erDiagram` and shows plain arrows. An ER diagram that a Person pastes into Excalidraw goes through the converter 2.2.2 with the same names, so the same plain arrows are expected (read from the code, not drawn).
- End of the workaround: when a fixed version of Excalidraw (NFR-009) draws the names of the converter, draw an `erDiagram` with each cardinality, check the marks by eye, and then remove FR-1299, its line in the Skill talk-on-board, and the words about `erDiagram` in the description of `draw_mermaid`.
- Decider: the owner (2027-01-02).

#### ADR-59: The version of the plugin

- Status: Accepted.
- Context: Claude Code compares the computed version of a plugin with the installed one. While `plugin.json` holds a version, new commits with the same version reach no user (Claude Code documents, "Release a new version", read 2027-01-02). The review standard asks for a version which the release mechanism sets and which leads to the source commit (NDD "Build Versions", MUST), and for the UTC time of the release as the version, with SemVer beside it for an item others depend on (NDD "Format of build versions", SHOULD).
- Decision: the version is a SemVer number in `plugin.json` (NFR-42), and it rises with each change of `main`, also of a text (NFR-43), because the plugin holds the whole repository. The tag `gr-whiteboard--v<version>` leads from the version to the commit, and its annotation holds the UTC time of the release (NFR-44). The README and the name of the GitHub release say "beta" (NFR-45). 5.11.6 holds the rule for the part that rises and the places of the number.
- Alternatives: the UTC time alone as the version (it does not show compatibility, and a version range of a plugin that depends on this one needs SemVer); `0.8.0-beta.1` (a version range does not match a pre-release version unless the range asks for it); no version, so that Claude Code takes the commit SHA (each commit of `main` reaches the users, but a SHA shows neither order nor compatibility); the version also in `marketplace.json` (Claude Code takes the one of `plugin.json`, and its documents ask not to set both).
- Consequences: a correction of one word in the README needs a new version. The release does not yet meet NDD "Build Versions": a person or the Agent writes the number by hand in six places (5.11.6). A release script closes this gap (OPI-27).
- Decider: the owner (2027-01-02).

## Chapter 5. Specification

### 5.1 Settings

Flags of `server.js` (and of `board.js start`, which passes the flags on):

| Flag | Default | Range | Meaning |
| ---- | ------- | ----- | ------- |
| `--port` | 47830 | 1024-65535 | Port of the Board API and the Page with http on 127.0.0.1, always (FR-044). |
| `--control-port` | 47831 | 1024-65535, not `--port` | Port of the Control API (127.0.0.1). |
| `--data-root` | `<skill>/.data` | folder | Data Root (5.4). |
| `--tick-ms` | 250 | 50-10000 | Tracker interval. |
| `--settle-ms` | 1500 | 0-60000 | Time without change before a text is Settled. |
| `--save-ms` | 3000 | 100-600000 | Save interval. |
| `--job-timeout-ms` | 15000 | 1000-120000 | Time for the Leader Page to finish a Job. |
| `--max-text-chars` | 2000 | 1-20000 | Longest Answer. |
| `--answer-gap-px` | 8 | 0-1000 | Space between a Message and the Answer of the Message, and between Answers. |
| `--answer-outdent-px` | 170 | 0-2000 | How far an Answer starts to the left of the Message of the Answer. |
| `--screenshot-dir` | `<temp>/gr-whiteboard` | folder | Where Screenshots go. |
| `--undo-depth` | 20 | 1-100 | How many Operations `undo` can take back (FR-102). |
| `--ca-port` | 47832 | 1024-65535 | LAN mode only: plain http with only `GET /ca.crt` (0.7.1, FR-166). Must differ from `--port`, `--control-port`, and `--lan-port`. |
| `--lan-port` | 47833 | 1024-65535 | LAN mode only: port of the Board API and the Page with https on all addresses, beside `--port` (FR-046, R-315). Must differ from `--port`, `--control-port`, and `--ca-port` (FR-580). |
| `--idle-unload` | `on` | `on` or `off` | `off` keeps every Board loaded with no idle unload (FR-159). |
| `--idle-unload-ms` | 3600000 | 1000-86400000 | Time without a touch before the Board Server unloads a Board (FR-159). |
| `--empty-stop-ms` | 60000 | 1000-600000 | The Board Server stops after the given time with no Loaded Board (FR-237). |
| `--line-height` | 1.6 | 1.0-3.0 | Default line height of Answers, free texts of the Agent, and new texts of a Person; `lineHeight` of `open_board` sets the line height of one Board (FR-319, R-269, R-271). |

Limits of one session (no flag). The analysis of NFR-017, NFR-36, and NFR-37 compares the 70-minute K session with the limits. Each limit is one third of the amount of 0.5.1, rounded down (R-285).

| Name | Value | Unit | Amount of 0.5.1 |
| ---- | ----- | ---- | --------------- |
| Session Board Output Limit | 19600 | characters | 58800 |
| Session Drawing Input Limit | 25533 | characters | 76600 |
| Session Screenshot Limit | 6 | Screenshots | 19 |

Reply Limits of the tools (no flag). NFR-015 compares the text of each tool reply with the limit of the tool.

| Reply Limit of | Value | Unit |
| -------------- | ----- | ---- |
| `open_board`, `create_board` | 450 | characters |
| `rename_board`, `archive_board`, `unarchive_board`, `delete_board`, `read_status`, `draw_mermaid`, `draw_table`, `draw_framework`, `draw_skeletons`, `edit_items`, `arrange_figures`, `delete_items`, `load_excalidraw`, `import_png`, `import_svg` | 300 | characters |
| `write_answer`, `undo_operation` | 200 | characters |
| `show_activity`, `close_board`, `scroll_view` | 100 | characters |
| `read_messages` | 3000 | characters |
| `read_board` | 4000 | characters |
| `list_boards`, `find_cell_at`, `save_excalidraw`, `export_png`, `export_svg` | none | characters |

The Reply Limits do not count the lines of IMPS-564 and the lines of IMPS-632. The five tools of the row `none` have no Reply Limit, and NFR-015 does not check them: the form of each reply bounds its length (`list_boards` one row for each of at most `maxStoredBoardCount` Boards, `find_cell_at` one line, `save_excalidraw`, `export_png`, and `export_svg` one line with the path which the user chose); a cut would cut the path or a Board row which the Agent needs (decided by the BOSS under R-325 by NDD A.3; the limit of a reply to the Agent is no screen word, no external promise, and no schedule).

Limits of one Board (no flag):

| Name | Value | Unit | What the limit counts | traces |
| ---- | ----- | ---- | --------------------- | ------ |
| Board Element Limit | 50000 | Items | The Items of the Board, without the deleted Elements | FR-1049 |
| Board Size Limit | 67108864 | characters | The JSON text of all Items of the Board, without the deleted Elements | FR-1050 |
| Deleted Element Limit | 50000 | Elements | The deleted Elements which the Board keeps | FR-1077 |
| Deleted Size Limit | 67108864 | characters | The JSON text of all deleted Elements which the Board keeps | FR-1077 |

Limits of a paste and of a drop on the Page (no flag):

| Name | Value | Unit | What the limit counts | traces |
| ---- | ----- | ---- | --------------------- | ------ |
| Plain Text Paste Limit | 50000 | characters | One paste of a plain text (R-296) | FR-1008 |
| Figure Paste Limit | 5000000 | characters | One paste of a Markdown image of FR-303, or the text of one dropped file | FR-795, FR-987 |
| Inflated Scene Limit | 64 | MB | The scene of FR-303 or of a dropped file after the Page inflated the scene | FR-796, FR-988 |

Event and activity queue limits (fixed values, no flag):

| Name | Value | Unit | What the limit counts | traces |
| ---- | ----- | ---- | --------------------- | ------ |
| `eventQueueMaxCount` | 10000 | requests | External requests waiting in one event dispatcher (4.4 rule 2) | IMPS-769 |
| `activityQueueMaxCount` | 100 | posts | Activity posts waiting to be sent for one Board instance in the MCP Server (4.4.16) | IMPS-771 |

Times of the Signal (fixed values of the MCP Server, no flag; 4.4.10):

| Name | Value | Unit | What the time counts | traces |
| ---- | ----- | ---- | -------------------- | ------ |
| `readingSignalHoldMs` | 3000 | ms | The duration of the independent ReadHoldTimer from the current read reply to `ReadHoldExpired` (R-302, G-1 owner decision 2) | FR-1113, FR-1272, FR-1273 |

Times of the alive check (fixed values of the Board Server, no flag; 4.4.13):

| Name | Value | Unit | What the time counts | traces |
| ---- | ----- | ---- | -------------------- | ------ |
| `aliveCheckAfterMs` | 180000 | ms | The time from the last activity post of a session which is `reading` or `working` to the alive check `AliveCheckRequested` (R-308) | FR-1208 |
| `aliveReplyTimeoutMs` | 60000 | ms | The interval from the check to the decision to retain or remove a session which missed the reply (R-308, G-1 owner decision 3) | FR-1210, FR-1277 |

Fixed values (no flag; R1a How requirements are written: a requirement sentence, a use case, and a state transition table point to the key, and only the table holds the value):

| Key | Value | Unit | What the value counts | traces |
| --- | ----- | ---- | --------------------- | ------ |
| `staleTextAgeMs` | 30000 | ms | The age at the start of the Board Server above which a new Text Item or Drawing counts as reported (ADR-26) | FR-386 |
| `answerReplyWaitMs` | 8000 | ms | The time for which `write_answer` waits for the Leader Page before the reply says that the Answer is queued | FR-396, FR-397, FR-914 |
| `folderMoveTryCount` | 5 | tries | The tries of one folder move (4.4.5) | FR-675, FR-676 |
| `folderMoveRetryMs` | 100 | ms | The time between two tries of one folder move (4.4.12) | FR-675, FR-676 |
| `maxLoadedBoardCount` | 8 | Boards | The Loaded Boards above which a load first unloads one Board | FR-686 |
| `loadedImageTextLimitMb` | 400 | MB | The image text of all Loaded Boards | FR-686, FR-1044 |
| `maxStoredBoardCount` | 50 | Boards | The stored Boards, without the archived Boards | UC-2.RJ3, FR-214 |
| `largeDeletionItemCount` | 20 | Items | The Items of one deletion above which the deletion needs a Permission | UC-15.RJ1 |
| `watcherGraceMs` | 10000 | ms | The time for which the Board Server keeps the name of a Watcher who has left (4.4.12) | FR-230 |
| `unloadWarningMaxMs` | 300000 | ms | The longest time before an idle unload at which the Board Server warns | FR-160 |
| `streamStallMs` | 50000 | ms | The time with no line on the stream of a Page after which the Page opens the stream again (4.4.8) | FR-748 |
| `pageRetryMs` | 5000 | ms | The time between a broken stream of a Page and the next try (4.4.8) | FR-748 |
| `watchRetryWindowMs` | 10000 | ms | The time for which `client.js watch` tries to open a broken stream again (4.4.9) | FR-723 |
| `watchRetryDelayMs` | 1000 | ms | The time between two tries of `client.js watch` (4.4.9) | FR-723 |
| `spaceBreakTailPercent` | 30 | % | The last part of the text width in which a space takes precedence over a comparable break between characters | FR-1137, FR-1254 |
| `scrollMarginPx` | 40 | px | The margin around a figure for `scroll_view` | FR-1143 |
| `undoReplyMaxIdCount` | 10 | IDs | The IDs of the Items which came back that the reply of `undo_operation` lists | FR-1131 |
| `answerClearMarginPx` | 10 | px | The margin around another Item which the Board Point of an Answer keeps clear (5.5 step 7) | FR-029 |
| `emptyBoardStartPx` | 100 | px | The x and the y of the Board Point of an Answer, and of the Drawing Start Point, on an empty Board | FR-402 |
| `answerStepPx` | 40 | px | How far an Answer without `at` starts to the left of the text that the Answer answers (R-303) | FR-254 |
| `maxAnswerDropPx` | 600 | px | The distance below the wanted spot beyond which an Answer without `at` goes to the talk column (R-303) | FR-422 |
| `screenshotMaxSidePx` | 2000 | px | The long side of the PNG of a Screenshot, and of the PNG of a Mermaid picture | FR-403, FR-095 |
| `screenshotMarginPx` | 40 | px | The space around the drawing in a Screenshot of one Item | FR-529 |
| `focusAreaMarginPx` | 40 | px | The margin around the box of a figure for `focusId` | FR-257 |
| `focusAreaWidthPx` | 1600 | px | The width of the area around an Item with no figure id for `focusId` | FR-622 |
| `focusAreaHeightPx` | 1000 | px | The height of the area around an Item with no figure id for `focusId` | FR-622 |
| `drawingScrollMarginPx` | 40 | px | The margin around a new figure when the Page scrolls to the figure (provisional: OPI-18) | FR-317 |
| `minScrollZoomPercent` | 50 | % | The smallest zoom to which the Page zooms out to show a new figure (provisional: OPI-18) | FR-317 |
| `scrollHoldAfterInputMs` | 5000 | ms | The time the Page holds back automatic scrolls after a Person's key, click, wheel scroll, hand-tool pan, or zoom, or after receiving a `scroll_view` request | FR-250, FR-1268 |
| `helpBubbleMs` | 5000 | ms | The time after which the help bubble of the Send button hides without a click or a key (provisional: OPI-18) | FR-810 |
| `pageConnectWaitMs` | 6000 | ms | The time for which `open_board` waits for a Page to connect before the system opens the browser | FR-234 |
| `waitEventMaxAgeMs` | 5000 | ms | The age before the start of `client.js wait` up to which an Event of the log counts | FR-061, FR-890 |
| `imageTextLimitMb` | 8 | MiB | The encoded `dataURL` text of one image file, counted as 8,388,608 ASCII characters | FR-083 |
| `boardImageTextLimitMb` | 200 | MiB | The encoded `dataURL` text of all image files of one Board, counted as 209,715,200 ASCII characters, including images kept for deleted Elements | FR-083 |
| `fileReadLimitMb` | 2 | MiB | The size of a file which a file tool or the `file` input of a drawing tool reads (not `load_excalidraw`) | FR-272, FR-547 |
| `excalidrawReadLimitMb` | 32 | MiB | The input size limit of `load_excalidraw`, including for saved boards and unload copies | FR-272 |
| `exportMaxSidePx` | 8000 | px | The long side of the picture of `export_png` and `export_svg` | FR-825 |
| `svgDefaultSidePx` | 1600 | px | The largest side of the default square of an SVG with no size | FR-835 |
| `mermaidErrorQuoteChars` | 300 | characters | The characters of the Mermaid message which a refusal of a Mermaid source quotes | FR-479 |
| `fileHeadingMaxCount` | 10 | headings | The headings of the Mermaid blocks which a refusal for a missing block lists | FR-139 |
| `overlapIdMaxCount` | 5 | IDs | The IDs which `overlapCount=N ids=` lists | FR-309 |
| `drawReplyMaxIdCount` | 10 | IDs | The IDs which the reply of `draw_mermaid` lists before `remainingCount=N` | FR-641 |
| `arrangeGapDefaultPx` | 80 | px | The default of `gapPx` of `arrange_figures` (R-306) | FR-1127 |
| `tableColumnLimitPx` | 400 | px | The estimated width of a column of `draw_table` without `columnWidthsPx`, at which the system wraps a cell text | FR-184, FR-186 |
| `leftOutLinkNameMaxCount` | 3 | links | The names of left-out links which the text of FR-1089 lists | FR-1089 |
| `boardIdRedirectDays` | 30 | days | The time for which a Board ID Redirect leads the old Board ID to the Board | FR-207, FR-678, FR-956 |
| `mentionMaxNameCount` | 20 | names | The names of one Mention which `to` keeps (the last names) | FR-1025 |
| `keptSendCount` | 20 | Sends | The Sends which the system keeps for each Board | FR-240 |
| `deletedElementKeepDays` | 7 | days | The age of the last change of a deleted Element after which the start of the Board Server drops the Element | FR-991, FR-1077 |
| `debugLogRotateBytes` | 102400 | bytes | The size of `debug.log` above which the next write first renames `debug.log` to `debug.1.log` | FR-288 |
| `caKeyBits` | 3072 | bits | The size of the RSA key of a new CA of LAN mode (ADR-55, R-314) | FR-155 |
| `caNotAfter` | 2035-12-31T23:59:59Z | UTC time | The end of the validity of a new CA of LAN mode, the latest end of a server certificate, and the end of LAN mode (ADR-55, R-314) | FR-155, FR-558, FR-1214 to FR-1218, FR-1221 |
| `certDeprecatedFrom` | 2031-01-01T00:00:00Z | UTC time | The start of the time in which the keys of LAN mode are deprecated (NIST IR 8547), and the system tells the user so (ADR-55, R-314) | FR-1219, FR-1220 |
| `serverCertValidityDays` | 397 | days | The time for which a server certificate of LAN mode is valid | FR-558 |
| `serverCertRenewDays` | 7 | days | The time before the end of a server certificate within which the system makes a new server certificate | FR-156, FR-861 |
| `serverCertKeyBits` | 2048 | bits | The size of the RSA key of a server certificate of LAN mode (ADR-55) | FR-558 |
| `setupLockWaitMs` | 120000 | ms | The longest time for which `setup.js --prepares-lan-mode` waits for the lock file `lan/setup.lock` which another run of `setup.js --prepares-lan-mode` holds (IMPS-739) | FR-1243 |
| Mermaid stroke roughness | 0 | Excalidraw roughness | The roughness of lines and shapes in a Mermaid drawing | FR-264, FR-1259 |

An Excalidraw JSON is a text which parses as JSON with the `type` `excalidraw/clipboard` or `excalidraw`. A plain text is a pasted text which is neither an Excalidraw JSON nor a Markdown image of FR-303. An Excalidraw JSON has no limit of characters; the limits of 5.2 and of FR-083 hold.

### 5.2 Board API (port `--port`, and `--lan-port` while LAN mode is on)

The schema of 5.2 is [board-api.openapi.json](schema/board-api.openapi.json), and the messages of the stream are in [page-event.schema.json](schema/page-event.schema.json).

Every path below starts with `/b/<id>`, except the row `Page files`. An old ID in `<id>` serves the new Board for 30 days (FR-207). In 5.2 to 5.4, "as 0.7.15" stands for the fields which version 0.7.15 already had; the schema of each section lists every field.

| Method and path | Board Token | Body | Reply | traces |
| --------------- | ----- | ---- | ----- | ------ |
| `GET /`, `GET /index.html` | no | - | 302 to `/b/default/` (FR-205). | FR-205 |
| Page files: `GET /app.js`, `GET /page/<name>.mjs`, `GET /page/ui-text.json`, `GET /vendor/<path>`, `GET /ca.crt`, `GET /favicon.ico` | no | - | The Page script, the pure modules of the Page (an allow-list), the UI text (IMPS-373), the copies of the libraries (the allow-list `skills/debug-board-server/vendor-manifest.json`, IMPS-749; 503 `PageLibrariesUnavailable` while the copies are not ready, IMPS-760), and the CA certificate (FR-560). | FR-200, FR-174, FR-560, FR-166, FR-577, FR-1246, FR-1249 |
| `GET /` (under `/b/<id>`) | no | - | The Page (HTML), with the Content Security Policy, for any valid `<id>`, an old ID too (FR-207); 503 `PageLibrariesUnavailable` while the copies of the libraries are not ready (IMPS-760). | FR-200, FR-677, FR-863, FR-1249 |
| `GET /api/stream?boardToken=<Board Token>&pageId=<id>&isPageVisible=<0 or 1>` | query | - | The stream events `streamOpened` (with `isLeader`, `boardId`, `title`, `watchers {count, names}`, `lineHeight`, `sendStatus`, `isLanMode`, `lanLinks`, `unloadAtMs`; FR-320, IMPS-206), `elementsChanged`, `filesAdded`, `leaderChanged {isLeader}`, `sendStatusChanged {unsentChangeCount, isAutoSendOn}`, `signalChanged {signal}`, `unloadScheduled {unloadAtMs}`, `lineHeightChanged {lineHeight}` after `open_board` changes the line height (FR-319), `watchersChanged {count, names}`, `boardIdChanged {newBoardId}`, `titleChanged {title}`, `mentionUnmatched {names}` (FR-224), `heartbeatSent`, `streamCloseAnnounced {reason}` (IMPS-324), `lanModeChanged {isLanMode, lanLinks}` when LAN mode starts or ends (FR-1224, FR-1239, IMPS-731), and `jobAssigned` (with `jobId` and `jobKind`). `jobAssigned` of the kind `shot` carries `region`, not `focusId`. 403 `InvalidToken` first (IMPS-334); 409 `BoardNotLoaded` for an Unloaded Board. | FR-022, FR-200 |
| `POST /api/elements` | header `x-board-token` | `{pageId, elements, editingId?, isPasted?, debugEvents?}`; `editingId` is absent when no Text Item is open in the text editor; `isPasted: true` marks the Elements of one paste or one drop of a figure (IMPS-688) | `{formatVersion, changedElementCount, refusedElements?}`; `refusedElements: [{id?, reason, fieldName?}]` stands when the Board Server left out an Element (IMPS-596) | FR-020, FR-013, FR-1045, FR-1048, FR-1049, FR-1050 |
| `POST /api/send` | header | `{pageId, debugEvents?}` | `{formatVersion, sentCount, isSaved}` (FR-072, IMPS-669), or 409 `BoardNotLoaded` | FR-431, FR-434, FR-072, FR-433, FR-1109 |
| `POST /api/auto-send` | header | `{pageId, isAutoSendOn}` | `{formatVersion, isAutoSendOn}` | FR-074, FR-438 |
| `POST /api/visibility` | header | `{pageId, isPageVisible}` | `{formatVersion}` | FR-396, FR-405, FR-454 |
| `POST /api/activity` | header | `{pageId, debugEvents?}` | `{formatVersion}` | FR-159 |
| `POST /api/files` | header | `{pageId, files: [...]}` | `{formatVersion, addedFileCount, refusedFiles: [{fileId, reason}]}` | FR-083, FR-449, FR-453 |
| `POST /api/job` | header | `{pageId, jobId, isOk, elements, files}` for `answer`, `draw`, `edit`, `mermaid`, and `import`; `{pageId, jobId, isOk, png}` for `screenshot` and `export`; `{pageId, jobId, isOk, svg}` for `export`; `{pageId, jobId, isOk: false, failureText, errorCode?}` for a failure | `{formatVersion}` | FR-415, FR-106, FR-403, FR-486 |

Errors (5.7), in the order of the checks:

1. A request from another web site gets 403 `InvalidOrigin`, also for `/`, `/index.html`, and the Page files.
2. A path under `/b/<id>` with an `<id>` that breaks the rule of 1.11 gets 400 `InvalidBoardId`, also for the stream and every POST.
3. The stream or a POST with a wrong Board Token gets 403 `InvalidToken`, with the same status, headers, and body for every `<id>` (IMPS-335).
4. The stream with a missing or wrong `pageId` gets 400 `InvalidPageId`.
5. A POST with a wrong content type, a body that is too large, or a body that is no JSON object gets 415 `InvalidContentType`, 413 `TooLarge`, or 400 `InvalidJson`.
6. The stream or a POST of an Unloaded Board gets 409 `BoardNotLoaded`, also while the Board Server is in the state `Stopping` (IMPS-550).
7. A POST with a missing or wrong `pageId` gets 400 `InvalidPageId`.
8. `POST /api/job` gets 409 with the code of the failure (`UnknownJob`, `SnapshotFailed`, `JobFailed`, or `Internal`) when the Board Server does not take the result, so the Page takes the Elements off again (IMPS-155).

Bodies: at most 8 MB (`elements`), 32 MB (`job`), and 40 MB (`files`).

### 5.3 Control API (`127.0.0.1:<control-port>`)

The schema of 5.3 is [control-api.openapi.json](schema/control-api.openapi.json).

Every reply has `formatVersion`. In the state `Stopping`, every route under `/v1/boards` replies 503 `ServerStopping` (FR-298). Every reply under `/v1/boards/<id>/` also has `board` and `sendCount`, `unreadStartPoint` `{seenCount, shownSeqs}` while a Send is unread by every session (IMPS-656), and `oldBoardId` after a Board ID Redirect (FR-207, IMPS-340). The reply of an Operation which changed nothing has no `opId`, and the reply of `POST /v1/boards/<id>/excalidraw` with no Element left has no `opId` and no `figure` (R3 Null Trap).

| Method and path | Body | Reply | traces |
| --------------- | ---- | ----- | ------ |
| `GET /v1/status` | - | `{formatVersion, state, version, controlApiVersion, isLanMode, port, lanPort?, controlPort, loadedCount, storedCount, dataRoot, logPath, screenshotDir}`; `lanPort` stands while LAN mode is on | FR-876, NFR-007, FR-1226 |
| `POST /v1/start-lan-mode` | `{}` | `{formatVersion, isLanMode: true, lanPort, caPort?, lanAddressCount}` (IMPS-732); `caPort` stands while `--ca-port` serves; 409 `CertMissing` or `PortInUse` (IMPS-733); 500 `Internal` (IMPS-737); 503 `ServerStopping` (4.4.14) | FR-1222, FR-1226, FR-1227, FR-998, FR-1218 |
| `POST /v1/stop` | - | 202 `{formatVersion}` | FR-006, FR-380 |
| `POST /v1/debug-log` | `{tool, errorCode, durationMs, toolItemCount, board?}` | 200 `{formatVersion}`; the fields pass the list of IMPS-546 | FR-289 |
| `GET /v1/boards?includesArchived=1` | - | `{formatVersion, boards: [{id, title, isLoaded, openPageCount, watchers: {count, names}, lastUsedMs, isArchived}]}`; with `includesArchived=1`, archived Boards too | FR-215, FR-245 |
| `POST /v1/boards` | `{id, title}` | 201 `{formatVersion, id, title}`, or 409 `BoardExists`, `TooManyBoards`, or 400 `InvalidBoardId`, `InvalidTitle` | FR-214, FR-208, FR-245 |
| `POST /v1/boards/<id>/open` | `{session, lineHeight?}` | Loads the Board. `{formatVersion, id, title, openPageCount, watchers, watcherName, isLoadedBeforeOpen, lineHeight, url, lanUrls, keptFolder?, notices?}`; `keptFolder` in the cases of FR-1035 and FR-1064, `notices` (texts) in the cases of FR-1071 and FR-1073. `url` and `lanUrls` are for the opener only and never enter a tool result (FR-148). 503 `PageLibrariesUnavailable` when the copies of the libraries of the Page are not ready within 60 s (IMPS-759). | FR-212, FR-213, FR-695, FR-424, FR-425, FR-148, NFR-005, FR-1035, FR-1064, FR-1071, FR-1073, FR-1249 |
| `GET /v1/boards/<id>/url` | - | `{formatVersion, url, lanUrls}`; loads nothing (IMPS-440). | FR-768, FR-859 |
| `POST /v1/boards/<id>/close` | - | `{formatVersion, isLoadedBeforeClose, isServerStopping}` | FR-162, FR-178, FR-245, FR-573 |
| `POST /v1/boards/<id>/archive`, `/unarchive` | - | `{formatVersion}` | FR-710, FR-711, FR-221, FR-216, FR-690 |
| `POST /v1/boards/<id>/rename` | `{newBoardId?, title?}` | `{formatVersion, id, title}`, or 400 `InvalidBoardId`, `InvalidTitle` | FR-206, FR-216, FR-681, FR-207 |
| `DELETE /v1/boards/<id>` | `{isDeletionPermitted: true}` | `{formatVersion}`, or 409 `PermissionNeeded` | FR-712, FR-713, FR-221 |
| `GET /v1/boards/<id>/status` | - | `{formatVersion, id, title, isLoaded, isLanMode, openPageCount, watchers, queueLength, signal, isAutoSendOn, unsentChangeCount, itemCount, undoCount}` | FR-726, FR-775, FR-776 |
| `GET /v1/boards/<id>/watch?watcherName=&session=` | - | A stream, one JSON line per Event (IMPS-297) | FR-219, FR-715, FR-716, FR-723 |
| `GET /v1/boards/<id>/board` | - | `{formatVersion, items, openPageCount}` (Item adds `figure`) | FR-036, FR-108, FR-119 |
| `GET /v1/boards/<id>/sends?since=` | - | `{formatVersion, sends: [{seq, atMs, sentContent}], expiredSendCount}` (FR-240). `sentContent` is the Event `MessagesSent` without `formatVersion` and `atMs` | FR-240, FR-757, FR-759 |
| `GET /v1/boards/<id>/sends?sentAtMs=` | - | `{formatVersion, seq, atMs, sentContent}`, or 404 `UnknownSend`, or 400 `InvalidQuery` (FR-240) | FR-240, FR-762 |
| `POST /v1/boards/<id>/sends/shown` | `{seqs, expiredSendCount?, session?}` | `{formatVersion}`, or 400 `InvalidQuery` or `InvalidSession` (IMPS-658). Notes each whole Send shown and the told loss. The note applies to the watch gap of the supplied `session`, or to all watch gaps when `session` is omitted. | FR-1102, FR-1103, FR-1125, FR-236 |
| `GET /v1/boards/<id>/excalidraw` | - | `{formatVersion, scene}` (FR-273) | FR-273, FR-775 |
| `POST /v1/boards/<id>/draw` | `{elements, at?, isTable?, isFramework?}` (`isTable` true keeps the line height 1.25, FR-426; `isFramework` true stamps `customData.grwbKind` `framework`, IMPS-711) | `{formatVersion, opId, jobId, figure, ids, elementCount, x, y, width, height, overlappedIds?, requestedPoint?, isShiftedToFreeSpace?}` (FR-1136); `overlappedIds` stands when there are any (FR-309) | FR-088, FR-454, FR-089, FR-426, FR-625 |
| `POST /v1/boards/<id>/mermaid` | `{source, at?, drawStyle?, font?}`. `drawStyle` is `clean` when supplied and uses FR-1259 when omitted. The Page keeps the converted geometry in both cases (FR-1260). | `{formatVersion, opId, jobId, figure, ids, elementCount, x, y, width, height, isImage, overlappedIds?}` | FR-093a, FR-479, FR-089, FR-095, FR-264, FR-625, FR-1141, FR-1142, FR-1259, FR-1260 |
| `POST /v1/boards/<id>/edit` | `{changes}`, `{figure, change}`, or the short form `{ids, color?, backgroundColor?, text?, deltaXPx?, deltaYPx?}` (FR-1129, FR-1130) | `{formatVersion, opId, jobId, ids, tableResizeSkipReason?}`; `tableResizeSkipReason` stands when a table did not grow (FR-614) | FR-261, FR-484, FR-614 |
| `POST /v1/boards/<id>/delete-items` | `{ids}`, `{figure}`, or `{deletesAllItems: true}`, with `{isDeletionPermitted?}` | `{formatVersion, opId, ids, deletedCount}` | FR-100, FR-101, FR-261, FR-498 |
| `POST /v1/boards/<id>/undo` | `{overridesConflict?}` | `{formatVersion, opId, opKind, restoredCount, ids, unlistedItemCount?, labelCount}` (FR-1131, FR-1132) | FR-103, FR-104, FR-512, FR-509 |
| `POST /v1/boards/<id>/scroll` | `{focusId?, figure?, region?}`, exactly one | `{formatVersion, openPageCount}`; every Page gets the stream event `scrollRequested {region}`; 400 `InvalidScrollTarget` when the body has none or more than one; 409 `UnknownItem` or `UnknownFigure` | FR-1143, FR-1144, FR-1145 |
| `POST /v1/boards/<id>/arrange` | `{aspectRatio, figures?, gapPx?}` (R-306) | `{formatVersion, opId, jobId, ids}` as `edit`; 400 `InvalidAspectRatio`; 409 `UnknownFigure` | FR-1127, FR-1128 |
| `POST /v1/boards/<id>/activity` | `{session, activity}`; `activity` is `reading`, `working`, or `waiting` | `{formatVersion, signal}`: the Signal of the Board after the post (4.4.11); 400 `InvalidActivity`, or 400 `InvalidSession` for a missing `session` or a `session` outside 1 to 64 characters (IMPS-719) | FR-417, FR-418, FR-917, FR-1206 |
| `POST /v1/boards/<id>/answer` | `{text, at?, answeredId?}`; `answeredId` is the Message that the Answer answers (FR-254) | `{formatVersion, jobId, ids, x, y, requestedPoint?, isShiftedToFreeSpace?, overlappedIds?}` (FR-120, FR-309), or 202 with `isQueued`, `jobId`, and `openPageCount` | FR-026, FR-396, FR-254, FR-120, FR-309, FR-397 |
| `POST /v1/boards/<id>/screenshot` | `{focusId?, region?, scale?}` | `{formatVersion, path}` | FR-123, FR-256, FR-257, FR-404, FR-405 |
| `POST /v1/boards/<id>/export` | `{format: "png" or "svg", region?, figure?, excludedIds?, scale?}` | `{formatVersion, png, width, height}` or `{formatVersion, svg, originalSvgFiles: [{fileId, path, sha256, sizeBytes}]}` | FR-275, FR-830, FR-825 |
| `POST /v1/boards/<id>/import-image` | `{mimeType, dataUrl, at?, originalSvgFile?}` | `{formatVersion, opId, figure, ids, x, y, width, height}` | FR-278, FR-832, FR-625 |
| `POST /v1/boards/<id>/excalidraw` | `{scene, at?}` | `{formatVersion, opId, figure, elementCount, droppedCount, x, y, width, height}` | FR-274, FR-816, FR-822, FR-821, FR-625 |

### 5.4 Data files (`--data-root`)

```text
<Data Root>/
  data-version.json        {formatVersion: 2, keptFolder?, importedBoards?: [{id, folder}], lastImportId?, untoldNotices?}; a higher formatVersion stops the start (MigrationFailed); IMPS-585, IMPS-587, IMPS-621, IMPS-655
  data-version.json.set-aside-<ms>   a data-version.json which no version of the whiteboard wrote, kept (IMPS-665)
  server.lock              {pid, startedMs, processMark?}, only while a Server runs (IMPS-569)
  migration.lock           {pid, startedMs, processMark?}, only during a migration (IMPS-257)
  .grwb-migrating/         the copies of a migration, removed at its end (IMPS-258, IMPS-645)
    made-by-gr-whiteboard  the mark of the system, made first and removed last (IMPS-647)
    ready.json             {formatVersion: 1, readyMs, isLater?, importId?, source?, boardId?, keptFolder?, olderFolder?, entries?, leftOutLinkNames?, isBoardsFolderMade?, hasForeignFiles?, isCaKept?}, the plan of the run (IMPS-259, IMPS-667)
    boards/, lan/          the copies
  .deleting/<id>-<ms>/        a Board in deletion, removed at once, or at the next start if a program held it (4.4.5)
  server.log               Events (5.6), UTF-8, emptied at each start
  server.log.set-aside-<ms>   a server.log which no Server wrote, kept (IMPS-651)
  debug.log, debug.1.log   JSON lines, 100 kB (102,400 bytes) each at most (FR-287 to FR-292)
  debug.log.set-aside-<ms>, debug.1.log.set-aside-<ms>   a file which no Server wrote, kept (IMPS-651)
  board-id-redirects.json  {formatVersion: 1, redirects: [{oldBoardId, newBoardId, expiresAtMs}]}
  lan/                     ca.crt, ca-key.pem, cert.pem, key.pem, cert-record.json {formatVersion: 2, lanAddresses, certAddresses, caSerial, createdMs, notAfterMs}; a `cert-info.json` of a build of 0.8.0 before the rename counts as `cert-record.json` (IMPS-745, IMPS-746)
  boards/<id>/             one Board Folder
    meta.json              {formatVersion: 1, id, title, createdMs, lastUsedMs, lineHeight?}
    token.txt              the Board Token and a line break
    board.json             {formatVersion: 1, elements: [...]}
    baseline.json          {formatVersion: 2, items: [summary, ...]}
    sends.json             {formatVersion: 1, sendCount, unshownExpiredCount?, sends: [{seq, atMs, sentContent, isShown?}]}, the last 20; sentContent = the Event without formatVersion and atMs; no isShown counts as true (FR-1105)
    svg-links.json         {formatVersion: 1, originalSvgFiles: {fileId: {path, sha256, sizeBytes, createdMs}}}
    files/<id>.json        {formatVersion: 1, id, mimeType, dataURL, created}
    snapshots/<opId>.json  {formatVersion: 2, opId, opKind, atMs, elements, changedElements: [{id, version}]}
    <name>.broken-<ms>     a file whose content broke the format, kept (FR-041, FR-516; also baseline.json, sends.json, svg-links.json, meta.json, files/<id>.json)
    board.json.set-aside-<ms>   {formatVersion: 1, elements: [...]}, the Elements of FR-1040
    unload-copies/<id>-YYYYMMDD-HHMM.json   the Board at an idle stop (FR-161), `-2`, `-3` for more in one minute (IMPS-761), deleted after 14 days (FR-1252); a copy of the former name whiteboard-YYYYMMDD-HHMMSS.excalidraw follows the same rule
  archive/<id>/            an archived Board Folder
  board.migrated/          the data of 0.7.x, kept (R-212)
  board.migrated-<n>/      the data of 0.7.x of a later migration or import, n from 2, kept (FR-1058, FR-1062)
  node_modules/            node-forge (LAN mode only)
  vendor/<manifest ID>/    the checked libraries of the Page, at the paths of `files` of `skills/debug-board-server/vendor-manifest.json` (packages/...); the manifest ID is the first 16 hex digits of the SHA-256 of the bytes of the list with each CRLF changed to LF (IMPS-754, IMPS-755)
  vendor/.fetching-<manifest ID>/   a fetch which has not ended; the next fetch removes it (IMPS-755)
```

| File | Format | traces |
| ---- | ------ | ------ |
| `data-version.json` | [data-version.schema.json](schema/data-version.schema.json) | FR-203, FR-1035, FR-1064, FR-1100 |
| `migration.lock` | [migration-lock.schema.json](schema/migration-lock.schema.json) | FR-653 |
| `server.lock` | [migration-lock.schema.json](schema/migration-lock.schema.json) | FR-1020 |
| `.grwb-migrating/ready.json` | [migration-ready.schema.json](schema/migration-ready.schema.json) | NFR-006 |
| `server.log` | [event.schema.json](schema/event.schema.json) | FR-060 |
| `debug.log`, `debug.1.log` | [debug-log-line.schema.json](schema/debug-log-line.schema.json) | FR-287, FR-289, FR-869 |
| `board-id-redirects.json` | [board-id-redirects.schema.json](schema/board-id-redirects.schema.json) | FR-207 |
| `lan/ca.crt`, `lan/ca-key.pem`, `lan/cert.pem`, `lan/key.pem` | PEM (RFC 7468) | FR-155, FR-860 |
| `lan/cert-record.json` | [cert-record.schema.json](schema/cert-record.schema.json) | FR-771, FR-155, FR-558, FR-861 |
| `boards/<id>/meta.json` | [meta.schema.json](schema/meta.schema.json) | FR-203, FR-319 |
| `boards/<id>/token.txt` | plain text | FR-045 |
| `boards/<id>/board.json` | [board.schema.json](schema/board.schema.json) | FR-040 |
| `boards/<id>/board.json.set-aside-<ms>` | JSON `{formatVersion: 1, elements}`; each Element has the form which `board.json` held | FR-1040 |
| `boards/<id>/baseline.json` | [baseline.schema.json](schema/baseline.schema.json) | FR-076 |
| `boards/<id>/sends.json` | [sends.schema.json](schema/sends.schema.json) | FR-240 |
| `boards/<id>/svg-links.json` | [svg-links.schema.json](schema/svg-links.schema.json) | FR-849 |
| `boards/<id>/files/<id>.json` | [image-file.schema.json](schema/image-file.schema.json) | FR-083 |
| `boards/<id>/snapshots/<opId>.json` | [snapshot.schema.json](schema/snapshot.schema.json) | FR-102, FR-103, FR-104 |
| `boards/<id>/snapshots/last-op-id.json` | [last-op-id.schema.json](schema/last-op-id.schema.json) | FR-515 |
| `boards/<id>/unload-copies/<id>-YYYYMMDD-HHMM.json` | [board-types.schema.json](schema/board-types.schema.json) (`excalidrawFile`) | FR-161, FR-273, FR-822, FR-1252 |
| `vendor/<manifest ID>/packages/...` | the bytes whose size and SHA-256 [vendor-manifest.schema.json](schema/vendor-manifest.schema.json) (`files`) gives: JavaScript modules (ECMAScript 2022), CSS, and WOFF2 fonts | FR-1248, FR-1250 |

The formats with `v: 2` are the formats which a 0.7.x release wrote and whose keys 0.8.0 renames. 5.13 says how the migration reads the former keys.

### 5.5 Rules: where to put an Answer

The talk runs down the Board like a chat on a phone: the text of the Person stands on the right, and an Answer stands just below the text of the Person which the Answer answers, one step to the left of the left edge of the text (FR-254, R-188, R-302, R-303). The steps below give the exact place.

1. If the request has `at`: start at `at`, then step 7.
2. Else, if the Board has no Items: (100, 100).
3. Else, if the request has `answeredId` (FR-1117) and the text of `answeredId` is on the Board (a text in a shape counts as the shape around the text): if the text lies inside the box of a framework frame (Elements with `customData.grwbKind` `framework`), start at the x of the last Answer of the Board and below the last Answer (FR-1116); else start at x = the left edge of the text - `answerStepPx` (40), y = the bottom of the text + `answerGapPx` (FR-254). Then step 7. If the free spot lies more than 600 px below the start, put the Answer in the talk column instead (FR-422). An `answeredId` that no text of the Board has goes on to step 4 (FR-1118).
4. Else, the anchor is the newest Message (a Text Item that is not an Answer); if there is none, the newest Item that is not an Answer; if there is none, the newest Answer.
5. Start at x = anchor x - `answerOutdentPx` (no indent when the anchor is an Answer), y = anchor bottom + `answerGapPx`. On the Board, x may be below 0.
6. The expected size of the Answer is about 0.55 x 20 px per character of the longest line of the Answer (20 px for a Chinese, Japanese, or Korean character or a full-width form, FR-533), and 20 px x the line height of the Board per line (IMPS-64).
7. While an obstacle (with a 10 px margin; the answered text of step 3 with a margin of `answerGapPx` - 1) overlaps the box, move the box down to the bottom of the obstacle + `max(answerGapPx, 11)`. So a second Answer to the same Message goes below the first.

Obstacles: the box of each Item is an obstacle (for an arrow or a line, the box of the points, FR-119). A table of lines is one obstacle, the box of the outer lines of the table (FR-189). Of a rectangle larger than the Answer, with no label and no fill, only the border is an obstacle (FR-253, FR-419); the same holds for a frame of a Mermaid subgraph, which is a rectangle with a label at the top and other Items inside.

### 5.6 Events (output, one JSON object per line)

Every Event has `formatVersion: 2`, `event`, `atMs`, and `level` (R3 Logging: `error`, `warn`, `info`, or `debug`; the column Level gives the level of each Event, and each line of `debug.log` carries `level` too). Every Event of one Board adds `board`. `MessagesSent` has the `atMs` of the Send of the Event in `sends.json` (IMPS-338).

| Event | Fields | In the Monitor list | Level | traces |
| ----- | ------ | ------------------- | ----- | ------ |
| `ServerStarted` | `version, port, controlPort` | yes | info | FR-005, NFR-007 |
| `LanModeStarted` | `lanPort, caPort?, lanAddressCount`; `caPort` stands while `--ca-port` serves | no | info | FR-1225 |
| `LanModeFailed` | `reason, problemText` (`reason` is `CertMissing`, `PortInUse`, or `Internal`, IMPS-737); the Board Server could not start LAN mode and serves the local address on | no | warn | FR-1228 |
| `ServerCertEnded` | none beyond the common fields; the server certificate which LAN mode uses has ended, and the Board Server has closed the ports of LAN mode and serves the local address on (FR-1238) | no | warn | FR-1240 |
| `ServerStopped` | `reason` (`request`, `lastBoard`, or `noBoard`) | yes | info | FR-573 |
| `BoardUnloadScheduled` | `board, unloadAtMs` (0.6.1, FR-160) | no | info | FR-160 |
| `ServerFailed` | `reason, problemText` (`reason` is `InvalidConfig`, `PortInUse`, `DataRootInUse`, `MigrationFailed`, or `Internal`) | yes | error | FR-665, FR-1021 |
| `MessagesSent` | `messages: [{id, text, x, y, isInShape, to}]` (FR-223), `boardChanges: [{changeKind, id, type, x, y, isAnswer, ...}]` (FR-072, 5.9) | yes | info | FR-072, FR-431, FR-737 |
| `MessageReceived`, `MessageEdited` | `id, text, x, y, isInShape, to` (FR-223) (auto sending only) | yes | info | FR-011, FR-223, FR-737, FR-012 |
| `DrawingAdded` | `totalDrawingCount, addedDrawingCount` (auto sending only) | yes | info | FR-016, FR-468 |
| `PageJoined`, `PageLeft` | `openPageCount` | yes | info | FR-022, FR-396, FR-405, FR-454 |
| `AnswerQueued` | `jobId, openPageCount` | no | info | FR-397 |
| `AnswerPosted` | `jobId, ids, x, y`; for an Answer with an asked place also `requestedPoint, isShiftedToFreeSpace` (FR-120); `overlappedIds` when the Answer overlaps an Item (FR-309) | no | info | FR-396, FR-120, FR-309 |
| `AnswerFailed` | `jobId, errorCode, problemText` | yes | warn | FR-408 |
| `SaveFailed` | `problemText`; once for each error code until a later save has written every change, and again when a stop loses changes | yes | error | FR-040, FR-688, FR-1075, FR-1076 |
| `FileRefused` | `fileId, reason` (the codes of 5.14, FR-083) | yes | warn | FR-083, FR-453 |
| `JobRetried` | `jobId, jobKind` (IMPS-54) | no | warn | FR-915 |
| `OperationApplied` | `opId, opKind, elementCount` (`opKind`: `draw`, `mermaid`, `edit`, `delete`, `import`, `load`) (0.5.0) | no | info | FR-102, FR-260 |
| `OperationFailed` | `opKind, jobId, errorCode, problemText` (0.5.0; the reply also carries the error) | no | warn | FR-518 |
| `OperationUndone` | `opId, opKind, restoredCount, isConflictOverridden` (0.5.0) | no | info | FR-103, FR-512 |
| `BoardFileSetAside` | `problemText`; the Board Server could not read a data file and tells what the Board Server did with the file, or the Board Server names a folder with work of 0.7.x (FR-1036), work of 0.7.x which stays in place (FR-1068), a copied Board Folder (FR-1070), a `server.log` which no Board Server wrote (FR-1091), or a folder which is no Board Folder (FR-1095) | yes | warn | FR-855, FR-516, FR-1036, FR-1068, FR-1070, FR-1091, FR-1095 |
| `CaPortFailed` | `problemText`; the Board Server could not use `--ca-port` | yes | warn | FR-578 |
| `WatchStarted` | `board, watcherName`; the first line of a watch stream, from the Board Server (IMPS-549) | yes | info | FR-716 |
| `BoardLoaded` | `board, title` | no | info | FR-695 |
| `BoardIdChanged` | `board, oldBoardId` | yes | info | FR-670 |
| `BoardArchived`, `BoardDeleted` | `board` | no | info | FR-711, FR-712 |
| `BoardUnloaded` | `board, reason`; for `idle` also `idleMinutes`, `exportPath` (FR-162) | yes | info | FR-162, FR-219 |
| `WatchLost` | `board` (printed by the client, FR-219) | yes | warn | FR-723 |
| `WatchReplaced` | `board, watcherName`; last line of a replaced stream (IMPS-302) | yes | info | FR-219, FR-719 |
| `AliveCheckRequested` | `board`; only on the watch streams of the session whose alive check ran out (IMPS-724), and in `server.log` | yes | info | FR-1208, FR-1209 |

### 5.7 Errors

The schema of an error reply is [error-reply.schema.json](schema/error-reply.schema.json).

| Code | HTTP | When | traces |
| ---- | ---- | ---- | ------ |
| `InvalidJson` | 400 | The body is not a JSON object. | FR-026 |
| `InvalidText` | 400 | Text missing, blank, or too long. | FR-026 |
| `InvalidAt` | 400 | `at` is not two numbers. | FR-026, FR-1005 |
| `InvalidActivity` | 400 | The activity is not `reading`, `working`, or `waiting`. | FR-417 |
| `InvalidSession` | 400 | `activity` has no `session`, or `activity` or `sends/shown` supplies a `session` other than a string of 1 to 64 characters. | FR-1206, IMPS-658 |
| `InvalidScale` | 400 | `screenshot` has a `scale` that is not a number greater than 0 and at most 1 (FR-123), or `export` has a `scale` that is not a number from 1 to 4 (FR-275). | FR-534, FR-275 |
| `InvalidFormat` | 400 | `format` of `export` is not `png` or `svg`. | FR-275 |
| `InvalidLineHeight` | 400 | `lineHeight` of `open` is not a number from 1.0 to 3.0. | FR-424 |
| `InvalidWatcherName` | 400 | `watcherName` of `watch` is not a Watcher name. | FR-223 |
| `InvalidTitle` | 400 | The title of a new Board or of a rename is missing, blank, or longer than 80 characters. | FR-214, FR-216 |
| `InvalidQuery` | 400 | `since` or `sentAtMs` of `sends` is not a whole number, or a number in the body of `sends/shown` is not a whole number, or `seqs` is missing (IMPS-658). | FR-757, FR-762, FR-1102 |
| `InvalidPageId` | 400 | Page ID missing or wrong. | FR-857 |
| `InvalidElements` | 400 | A `draw` list breaks a rule of 5.10.1. The reply has `index` and `field`. | FR-088 |
| `InvalidScrollTarget` | 400 | `/scroll` has none or more than one of `focusId`, `figure`, and `region`. | FR-1144 |
| `InvalidAspectRatio` | 400 | `aspectRatio` of `/arrange` is not `W:H` with two whole numbers from 1 to 9999. | FR-1127 |
| `InvalidChanges` | 400 | An `edit` list breaks a rule of 5.10.2. The reply has `index` and `field`; for a move of the label of a shape also `container`, the shape to move. | FR-486 |
| `InvalidIds` | 400 | `delete-items` has not exactly one of `ids` (1 to 2000 IDs), `figure`, and `deletesAllItems: true`. | FR-100, FR-261 |
| `InvalidSource` | 400 | Mermaid source missing, blank, or longer than 20000 characters; or a diagram type, `%%{`, or a statement that FR-093a refuses; or a `drawStyle` other than `clean`. | FR-093a, FR-135, FR-264 |
| `UnknownItem` | 409 | An ID of `edit` or `delete` is not an Item on the Board. The reply has `ids`. | FR-487, FR-499 |
| `UnknownFigure` | 409 | No Item of the figure is on the Board (FR-628). The reply has `figure`. | FR-628 |
| `InvalidRegion` | 400 | `region` is not `{x, y, width, height}` with `width` and `height` above 0 (FR-621). | FR-621 |
| `InvalidBoardId` | 400 | The Board ID breaks the rule of 1.11 (FR-201). | FR-201 |
| `UnknownBoard` | 404 | No Board and no live Board ID Redirect has the ID (FR-678, FR-704), or the Board was deleted while the request waited (4.4.5). | FR-704 |
| `BoardExists` | 409 | The ID is in use by a Board, an archived Board, or a Board ID Redirect (FR-680). The reply has `id`, `title`, and `isArchived`. | FR-680 |
| `BoardIsArchived` | 409 | `open` of an archived Board (FR-705). | FR-705 |
| `BoardNotLoaded` | 409 | The Board is not in the memory of the Board Server (IMPS-291, FR-777). | FR-777, FR-434 |
| `TooManyBoards` | 409 | The Board Server stores 50 Boards (FR-690). The reply has `storedCount`. | FR-690 |
| `UnknownSend` | 404 | No kept Send has the `atMs` of `sentAtMs` (IMPS-338). | FR-762 |
| `RenameFailed` | 500 | The Board Server could not rename the Board Folder; nothing changed (FR-676). | FR-676 |
| `FolderMoveFailed` | 500 | The Board Server could not move the Board Folder for an archive, an unarchive, or a delete; the data is whole (4.4.5). | FR-711, FR-712, FR-1003, FR-1004 |
| `SaveFailed` | 500 | The Board Server could not save the Board, so the step did not happen, or could save no Loaded Board to make room for a load (`UnloadForRoomFailed`, FR-688). | FR-688 |
| `UnsupportedDataVersion` | 500 | A file of the Board has a `formatVersion` above the highest version that the running Board Server knows (FR-772). | FR-772 |
| `FileUnreadable` | 500 | A data file of the Board exists, and the Board Server cannot open the file; nothing changed. The reply may have `file`, the name of the file. | FR-1037 |
| `CertMissing` | 409 | `POST /v1/start-lan-mode` found no certificate which LAN mode may use (FR-998), also after `caNotAfter` (FR-1218). | FR-998, FR-1218 |
| `PortInUse` | 409 | `POST /v1/start-lan-mode` could not listen on `--lan-port` (FR-1227). | FR-1227 |
| `ImportUnsupported` | 422 | The browser cannot draw the SVG, or the size of the SVG is zero or negative (FR-279). | FR-279 |
| `ServerStopping` | 503 | The Board Server is in the state `Stopping` and refuses a request under `/v1/boards` (FR-298), refused a lifecycle request which waited for a folder move (`ServerStopStarted`, 4.4.5), or rejected a waiting Job (IMPS-5). | FR-298, FR-377 |
| `PageLibrariesUnavailable` | 503 | The Board Server has no checked libraries of the Page yet (IMPS-759, IMPS-760): the fetch of FR-1248 found no internet or no reply of esm.sh or the npm registry, found a file that differs from the list, or runs longer than 60 s at an open. The message names the cause. | FR-1249 |
| `DuplicateId` | 409 | A `draw` Skeleton ID is already on the Board and not deleted. The reply has `ids`. | FR-088 |
| `ItemBusy` | 409 | A Person is typing in an Item of `edit` or `delete`. The reply has `ids`. | FR-488, FR-501 |
| `PermissionNeeded` | 409 | `delete-items` of more than 20 Items, or a deletion of a Board, without `isDeletionPermitted: true`. For Items, the reply has `itemsToDeleteCount`. | FR-101 |
| `NothingToUndo` | 409 | `undo` with no Operation left. | FR-510 |
| `UndoConflict` | 409 | An Element of the last Operation changed after the Operation; `undo` without `overridesConflict: true`. The reply has `ids`. | FR-104 |
| `MermaidError` | 422 | Mermaid cannot read the source. The reply has the Mermaid message (first 300 characters). | FR-479 |
| `MermaidUnsupported` | 422 | The package gave a picture, and the browser could not make a PNG of the picture (FR-095). | FR-483 |
| `SnapshotFailed` | 500 | The Board Server could not write the Snapshot file; the Operation did not happen (FR-106). | FR-517 |
| `InvalidToken` | 403 | Board Token missing or wrong. | FR-857, FR-754 |
| `InvalidOrigin` | 403 | Request from another web site. | FR-048 |
| `NotLocal` | 403 | Control API request from a browser or with a wrong Host. | FR-864 |
| `UnknownRoute` | 404 | Unknown path or method. | FR-990 |
| `UnknownJob` | 409 | A Job result for a Job that does not run on the Page that sent the result. | FR-415 |
| `TooLarge` | 413 | The body is above the limit of 5.2 (Board API) or of IMPS-428 (Control API). | FR-274, FR-278, FR-997 |
| `InvalidContentType` | 415 | POST without `application/json`. | FR-048 |
| `JobFailed` | 502 | The Leader Page could not do the Job, or no Item has the `focusId` of `screenshot` (IMPS-44). | FR-407 |
| `NoPage` | 503 | Screenshot, `draw`, `edit`, `mermaid`, `export`, or `import-image` with no open Page, also when no Page came back within `jobTimeoutMs` (FR-1051). | FR-406, FR-455, FR-485, FR-830, FR-1051 |
| `JobTimeout` | 504 | The Leader Page did not finish in time. | FR-033 |
| `Internal` | 500 | Any other error. | FR-140 |

Codes of the tools, with no HTTP status:

| Code | When | traces |
| ---- | ---- | ------ |
| `NoCurrentBoard` | A tool call has no `board` and the session has no Current Board (`next: call open_board`). | FR-696 |
| `ServerOutdated` | The version of the Control API of the running Board Server differs from the version which the plugin needs. | FR-770 |
| `LanSetupFailed` | The setup of LAN mode failed: `setup.js --prepares-lan-mode` ended with `isOk: false` (the reply of a tool names the step), or `setup.js --prepares-lan-mode` could not take the lock file `lan/setup.lock` (the `errorCode` of the step `setup`, IMPS-740). | FR-047, FR-1243 |
| `NoServer` | Nothing listens on the port of the Control API. | FR-540 |
| `InvalidArguments` | A tool input breaks the schema. The reply names the first wrong field. | FR-141, FR-137 |
| `UnknownTool` | The MCP Server has no tool of the name. | FR-141 |
| `InvalidPartNumber` | `partNumber` lies past the last part. | FR-258 |
| `FileExists` | The name of the file to write exists. | FR-813, FR-829 |
| `UnsafeExport` | The check refuses the SVG of an export, and the tool writes nothing. | FR-875 |

Codes which only the output of `board.js` has (exit code 1):

- `NotRunning`: `board.js status` found no Board Server on the control port (FR-768).
- `StopTimeout`: the Board Server did not stop within 10 s after `board.js stop`, or before a new start (FR-001, FR-006).
- `NoReply`: the Board Server gave no reply to the open of the Board of `board.js start` within 15 s (FR-766).

Exit codes of `server.js`: 0 ok, 2 `InvalidConfig`, 4 `PortInUse`, 5 `DataRootInUse`, 6 `Internal`, 7 `MigrationFailed` (one code for one reason, OMPV). The code 3 (`CertMissing` before R-315) stays unused, because a missing certificate ends no start of the Board Server (FR-1227).

### 5.8 Setup

The schema of the result is [setup-result.schema.json](schema/setup-result.schema.json).

| Command | Network | Result | traces |
| ------- | ------- | ------ | ------ |
| `setup.js --checks-lan-mode` | no | `{formatVersion, isOk, node, isNodeSupported, isLanReady, isForgeInstalled, hasCa, isCertUsable, lanAddresses}`. A failure in the step `migration` or `setup` has the form of the row of `--lan`. | FR-064, FR-1031 |
| `setup.js --prepares-lan-mode` | npm (once) | `{formatVersion, isOk, step, isCaCreated, isCertCreated, caPath, lanAddresses, certAddresses?, tail}`, with `step` `done`; `certAddresses` (the addresses that the certificate names) stands only with a new certificate. On failure, `{formatVersion, isOk, step, tail, errorCode?, problemText?}`: `step` is `node`, `npm`, `address`, or `ca` (after `caNotAfter`, FR-1215, with the text of IMPS-728 in `tail`), and `tail` has the last 20 lines of output; or `step` is `migration` or `setup`, with `errorCode` (a code of 5.7; `ServerOutdated` and `PortInUse` only in the step `migration`, `LanSetupFailed` only in the step `setup` when the lock file `lan/setup.lock` cannot be taken, IMPS-740), `problemText`, and the same text in `tail`. | FR-047, FR-155, FR-1033, FR-1043, FR-1215 |

`setup.js` takes `--data-root DIR`, `--forge-dir DIR` (the folder of node-forge), and `--control-port N` (default 47831), where `--prepares-lan-mode` looks for a running Board Server (FR-1032, IMPS-618).

Exit codes of `setup.js`: 0 ok, 1 not ok, 2 a wrong call, 7 `MigrationFailed`.

The local address needs nothing but Node.js 20 or later. LAN mode downloads node-forge (about 2 MB) into `node_modules/` of the folder of `--forge-dir`: in the plugin, the MCP Server passes the Data Root (5.11.1), so an update of the plugin keeps the files. Without `--forge-dir`, the folder is `debug-board-server/node_modules`.

What the Agent shows a new user (Skill `talk-on-board`):
1. The Page in the browser of the user (FR-697; the reply of `open_board` has no link, FR-150), and: "Write on the board with the text tool (T). I will answer on the board. Anyone who has the link can see and change the board, so do not share it."
2. A greeting on the Board.
3. In the chat: "Write on the board. Say 'stop' here to end."

### 5.9 Changes since the last Send

The schema of a Send is [send-content.schema.json](schema/send-content.schema.json).

The Baseline holds a summary of each item that is not deleted: `id, type, x, y, width, height, angle, text, containerId, isAnswer, isByClaude, style, points, figure, mermaidKind`, and for an arrow or a line `startId, endId, startArrowhead, endArrowhead` (`style`: strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, fontSize, fontFamily, textAlign, fileId; `points`: the points of a line, arrow, or pen drawing, rounded to whole pixels).

| `changeKind` | When | Fields besides `id, type, x, y, isAnswer` | traces |
| ------ | ---- | ----------------------------------------- | ------ |
| (in `messages`) | A new text that is not blank and not an Answer. | `text, isInShape` | FR-077, FR-223, FR-737 |
| `edited` | The text of an item changed. | `text, oldText`, and `changedAspects`/`oldPosition`/`styleFields` if the item also changed in other ways | FR-075 |
| `deleted` | The item was in the Baseline and is gone now. | `text` (for text) | FR-075 |
| `added` | A new item that is not text. | `width, height` | FR-075, FR-084 |
| `changed` | `changedAspects`: `moved` (x or y by 3 px or more; `oldPosition` has the old place), `resized` (width or height by 3 px or more; not for text, because the size of a text follows the words of the text), `rotated` (0.01 rad or more), `restyled` (`styleFields` lists the fields), `reshaped` (other points). | `changedAspects, oldPosition, styleFields`, and `text` (for text) | FR-075 |
| `movedTogether` | Moves by the same distance in one figure, also a figure of one Item, or in one set of Items joined by arrows (FR-302). One entry stands for all the moved Items. | no `id, type, x, y, isAnswer`; `figure` (absent for a set with no figure ID), `movedItemCount, moveDistance, firstIds, isPartialMove`, and `isScreenshotNeeded` | FR-302, FR-305, FR-446, FR-447 |
| `rewired` | The start or end target of an arrow or a line changed (FR-443). An end that lost the target because someone deleted the target does not count. | `figure` (absent when the arrow or the line belongs to no figure), `oldArrowStartItem, newArrowStartItem, oldArrowEndItem, newArrowEndItem` (each `{id, text}`; a key is absent when the end has no Item), `isScreenshotNeeded` | FR-443, FR-446 |
| `reordered` | Arrows or lines of one figure changed the order from top to bottom (FR-445). | no `id, type, x, y, isAnswer`; `figure, firstIds, isScreenshotNeeded` | FR-445, FR-446 |
| `mermaidChanged` | The Mermaid form of a figure changed (FR-305); `mermaidChanged` takes the place of `rewired` and `reordered` of the figure. | no `id, type, x, y, isAnswer`; `figure, mermaidKind, removedLineTexts, addedLineTexts, isScreenshotNeeded` (`mermaidKind` is the kind of the Mermaid diagram) | FR-305 |

A line of a Send is one entry of `messages` or one entry of `boardChanges`. A fold of 10 moves into one `movedTogether` is one line. The number on the Send button (FR-428), `unsentChangeCount` of the status, and `sentCount` of the reply to `POST /api/send` count the lines.

`firstIds` has at most 5 ids. `isScreenshotNeeded: true` asks for a Screenshot. An old Baseline with no `startId` gives no `rewired` and no `mermaidChanged` at the first Send. Order: edited texts, deleted texts, `mermaidChanged`, `rewired`, `reordered`, added drawings, `movedTogether`, changed items, deleted drawings.

Not listed: smaller moves, version-only changes (for example the order of layers), a text inside a shape that moved with the shape, and items that someone is typing in (such items stay for the next Send).

From 0.5.0, each entry also has `isByClaude` (FR-092), and the Baseline summary has `isByClaude`. The Board Server puts the result of every Operation and every `undo` into the Baseline at once.

### 5.10 Drawing by Claude (0.5.0)

#### 5.10.1 Skeleton (`draw`)

The schema of 5.10.1 and 5.10.2 is [drawing.schema.json](schema/drawing.schema.json).

The `draw` body is `{elements: [Skeleton, ...], at?: {x, y}}`, with 1 to 500 Skeletons. A Skeleton is a JSON object with the fields below; any other field is an error (`InvalidElements`, `field` = the name of the field).

| Field | Types | Rule | traces |
| ----- | ----- | ---- | ------ |
| `type` | all | Required. One of `rectangle`, `ellipse`, `diamond`, `text`, `arrow`, `line`. | FR-088 |
| `id` | all | Optional. 1 to 64 of `A-Za-z0-9_-`, unique in the list, not on the Board unless deleted (else 409 `DuplicateId`). Without `id`, the Page makes one. | FR-088 |
| `x`, `y` | all | Required numbers, -100000 to 100000. `x` and `y` count from the Drawing Start Point (5.10.4). | FR-088, FR-308 |
| `width`, `height` | shapes, arrow, line | Optional numbers, 0 to 20000. Shapes without a size get the size of the label of the shape (Excalidraw's rule). | FR-088 |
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
| `start`, `end` | arrow | Optional `{id}`: the ID of a shape (`rectangle`, `ellipse`, `diamond`, or a Board Item of the three types, also `text` and `image`) in the same list or on the Board. The arrow binds to the shape. | FR-460 |
| `startArrowhead`, `endArrowhead` | arrow, line | Optional: null, `arrow`, `bar`, `dot`, `triangle`, `triangle_outline`, `diamond` (filled), `diamond_outline` (FR-263). Default: none at the start, `arrow` at the end of an arrow. | FR-088, FR-263 |

Never allowed: the types `image`, `freedraw`, `frame`, `magicframe`, `embeddable`, `iframe`, and the fields `link`, `customData`, `version`, `versionNonce`, `isDeleted`, `boundElements`, `containerId`, `groupIds`, `frameId` (NFR-014). The Board Server adds the mark (IMPS-101).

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

The `edit` body is `{changes: [Change, ...]}`, with 1 to 200 Changes. A Change is a JSON object with `id` (an Item on the Board) and at least one other field. One ID appears at most once. Or the body is `{figure, change}` (FR-261): `change` has at least one of `deltaXPx`, `deltaYPx`, `strokeColor`, `backgroundColor`, and `fillStyle`, and goes to every Item of the figure that can take the change; a label moves with the shape of the label.

| Field | Rule | traces |
| ----- | ---- | ------ |
| `x`, `y` | New place (Board coordinates), -100000 to 100000. Not with `deltaXPx`/`deltaYPx`. Not for the text of a shape or an arrow alone: move the shape (`InvalidChanges` names the shape in `container`). The same `edit` may list the text with the same `deltaXPx` and `deltaYPx` as the shape; the text then moves once, with the shape (FR-1129). | FR-486, FR-1129 |
| `deltaXPx`, `deltaYPx` | Move by the given number of px, -100000 to 100000. Not with `x`/`y`. | FR-486 |
| `width`, `height` | New size, 1 to 20000. Not for `text` (the size of a text follows the words of the text). | FR-486 |
| `angle` | New angle in radians, -6.3 to 6.3. | FR-486 |
| `points` | New points of an arrow or a line, by the rule of 5.10.1 (FR-265). With manual routing, these points give the width and height. A route edit also checks each existing binding against the final target box when the result is an unrotated non-elbow arrow. | FR-486, FR-265, FR-1286, FR-1287 |
| `elbowed` | Optional Boolean for an arrow with `points`. `true` uses automatic elbow routing. With no `true`, explicit points convert an existing elbow arrow to a manually routed arrow. | FR-486, FR-1286 |
| `text` | New text, rules as 5.10.1. Only for a Text Item, or a shape or arrow with bound text (the label changes). A shape or arrow without bound text gets an error (`field` = `text`). | FR-486, FR-026 |
| `strokeColor`, `backgroundColor`, `fillStyle`, `strokeWidth`, `strokeStyle`, `roughness`, `opacity`, `fontSize`, `fontFamily`, `textAlign` | As 5.10.1, for the types where 5.10.1 allows the fields. | FR-486, NFR-009 |

Other fields (also `id` changes, `type`, `link`, `customData`, bindings) are errors. To change a type, the Agent deletes the Item and draws a new one.

#### 5.10.3 Limits

| What | Limit | Error | traces |
| ---- | ----- | ----- | ------ |
| Skeletons in one `draw` | 1 to 500 | `InvalidElements` | FR-088 |
| Changes in one `edit` | 1 to 200; with `figure`, no limit (FR-629); IDs of the short form with `ids`: 1 to 2000 (R-306) | `InvalidChanges` | FR-486, FR-629, FR-1130 |
| IDs in one `delete` | 1 to 2000 | `InvalidIds` | FR-100 |
| Items in one `delete` without `isDeletionPermitted` | 20 | `PermissionNeeded` (FR-101) | FR-101 |
| Mermaid source | 1 to 20000 characters | `InvalidSource` | FR-470 |
| Elements in a Job result | 5000 | `JobFailed` | FR-629 |
| Control API body | 1 MB (as before) | `TooLarge` | FR-274 |
| Operations kept for `undo` | `undoDepth` (default 20) | the Board Server removes the oldest | FR-505 |
| Mermaid Job time | 2 x `jobTimeoutMs` | `JobTimeout` | FR-096 |
| Time of an `import` or `export` Job | 2 x `jobTimeoutMs` (provisional: OPI-19) | `JobTimeout` | FR-1001 |

#### 5.10.4 Rule: the Drawing Start Point

1. If `draw` or `mermaid` has `at`: the Drawing Start Point is `at`.
2. Else, if the Board has no Items: (100, 100).
3. Else: x = the x of the Answer Board Point for the Board (5.5 steps 4 and 5: the anchor x - `answerOutdentPx`), y = the bottom of the lowest Item + 40. So the drawing starts below everything and covers nothing.

For `draw`, the Leader Page adds the Drawing Start Point to each Skeleton `x, y`. For `mermaid`, the Leader Page moves the whole drawing so that the top left corner of the drawing is at the Drawing Start Point. The reply has the box of the drawing (`x, y, width, height`).

#### 5.10.5 Client commands

| Command | Input | Request | traces |
| ------- | ----- | ------- | ------ |
| `client.js draw [--file PATH] [--at X,Y]` | A JSON list of Skeletons, or `{"elements": [...]}`, from PATH or standard input (UTF-8, byte order mark removed). | `POST /v1/boards/<id>/draw {elements, at?}` | FR-109 |
| `client.js mermaid [--file PATH] [--at X,Y]` | Mermaid source text (one line break at the end removed). | `POST /v1/boards/<id>/mermaid {source, at?}` | FR-109 |
| `client.js edit [--file PATH]` | A JSON list of Changes, or `{"changes": [...]}`. | `POST /v1/boards/<id>/edit {changes}` | FR-109 |
| `client.js delete ID [ID ...] [--deletion-permitted]` | IDs as arguments. | `POST /v1/boards/<id>/delete-items {ids, isDeletionPermitted?}` | FR-109 |
| `client.js delete --deletes-all-items [--deletion-permitted]` | - | `POST /v1/boards/<id>/delete-items {deletesAllItems: true, isDeletionPermitted?}` | FR-109 |
| `client.js shot [ID] [--scale S]` | The ID of the Item to show, or no ID for the whole Board; S above 0 and at most 1 (default 1). | `POST /v1/boards/<id>/screenshot {focusId?, scale?}` | FR-535 |
| `client.js undo [--overrides-conflict]` | - | `POST /v1/boards/<id>/undo {overridesConflict?}` | FR-109 |
| `client.js post-activity ACTIVITY --session KEY` | ACTIVITY is `reading`, `working`, or `waiting`. For debugging and tests of the Signal (4.4.11); the former subcommand `signal` is gone with no former name (OKPN: the subcommand posts an activity, not the Signal). | `POST /v1/boards/<id>/activity {session, activity}` | FR-418 |

The client waits for the reply of `draw`, `edit`, and `mermaid` up to 65 s (two tries of a Mermaid Job with the default `jobTimeoutMs`, plus 5 s; `--timeout-ms N` changes the wait) and then prints `ReplyTimeout`.

Every `client.js` command takes `--board ID` (default `default`), which gives `<id>` in the request paths; `watch` also takes `--watcher-name` and `--session`, and `post-activity` takes `--session`; `--log` stays for `wait` only.

#### 5.10.6 What the Agent does with the replies (Skill)

| Reply | What the Agent does | traces |
| ----- | ------------------- | ------ |
| `PermissionNeeded` | Says the `itemsToDeleteCount` in the Claude Code chat, asks the user, and repeats with `--deletion-permitted` only after a Permission of the user (FR-647). | FR-101, FR-647 |
| `UnknownItem` | Runs `board`, finds the right IDs, and tries once more. | FR-487, FR-499 |
| `ItemBusy` | Waits until the Person stops typing (the next Send), then tries once more. | FR-488, FR-501 |
| `UndoConflict` | Takes a Screenshot, tells the user which Items a Person changed, and runs `undo --overrides-conflict` only after a Permission of the user (FR-951). | FR-104 |
| `MermaidError` | Fixes the Mermaid source from the message and tries once more; then writes the error as an Answer. | FR-479 |
| `MermaidUnsupported` | Draws the diagram with `draw`, or tells the Person that the Mermaid type works only as a picture (L-7). | FR-483 |
| `NoPage`, `JobTimeout`, `JobFailed` | As for `take_screenshot` (ask the user to open or reload the page). | FR-406, FR-455, FR-485 |

---

### 5.11 MCP tools and the plugin (0.6.0)

From 0.6.0 the Agent uses the MCP tools of the present section; the user never types a command (R-033, R-037). The CLI (`client.js`, `board.js`, `setup.js`) stays for debugging, for tests, and for the Board watch. The reasons are in `docs/design-060-mcp-en.md`.

#### 5.11.1 The MCP Server

- `skills/talk-on-board/scripts/mcp.js`, no dependencies, JSON-RPC 2.0 over stdio, one JSON object per line (FR-125 to FR-128). Protocol versions 2025-06-18, 2025-03-26, 2024-11-05.
- The MCP Server calls the Control API on `127.0.0.1` (port: `--control-port`, `GRWB_CONTROL_PORT`, or 47831; the Board port for `open_board`: `--board-port`, `GRWB_BOARD_PORT`, or 47830; each from 1024 to 65535, and a wrong value gives `InvalidConfig` at each tool call, FR-1204, IMPS-721) (FR-130).
- Data Root: `<CLAUDE_PLUGIN_DATA>`; outside a plugin, `GRWB_DATA_ROOT` or `debug-board-server/.data` (FR-131). node-forge for LAN mode goes to `<CLAUDE_PLUGIN_DATA>` (`setup.js --forge-dir`).
- Other environment variables: `GRWB_OPEN_BROWSER=0` (no browser; for tests). There is no copy of a 0.5.x Board (R-044).
- Libraries (`skills/talk-on-board/scripts/lib/`): `brief.js` (Entity: the chosen fields, JSON for the CLI and text lines for MCP, FR-152), `table.js` (Entity), `mermaid-pick.js` (Entity), `json-schema.js` (Entity), `frame-builder.js` (Entity: the frame builder of the frameworks and the one table builder, shared with `frame.js`, ADR-52), `signal-timer.js` (Entity: the table of 4.4.10), `board-renames.js` (Entity: the current ID of each former Board ID), `control-client.js` (Adapter), `mcp-stdio.js` (Adapter). 0.8.0 adds `session-state.js`, `file-rule.js`, `svg-swap.js`, and `tools/*.js` (4.2.5).

#### 5.11.2 Tools

The schema of the inputs is [mcp-tools.schema.json](schema/mcp-tools.schema.json).

| Tool | Input (JSON Schema, short) | Reply | traces |
| ---- | -------------------------- | ----- | ------ |
| `open_board` | `{board, isLanMode?, watcherName?, lineHeight? 1.0-3.0}` | `ok open board=ID title=T openPageCount=N watcherCount=N watcherNames=a,b isLanMode=B lineHeight=X version=V browser=opened\|skipped [oldBoardId=OLD] [keptFolder=FOLDER] [serverVersion=.. pluginVersion=.. isSessionRestartNeeded=true]`, then the line `watch: <command>` and the line "next: Monitor ends within 30 min: rerun the watch line" (IMPS-551), or the field `watcherName=NAME` (FR-213), and at the end the `notice:` lines of IMPS-632. `isLanMode` takes only `true` (FR-1230); a refusal of LAN mode replies the code of FR-1232 | FR-213, FR-424, FR-882, FR-1071, FR-1073, FR-1230 |
| `create_board` | `{id, title, isLanMode?, watcherName?}` | as `open_board`, with `isCreated=true` | FR-214, FR-201, FR-882 |
| `list_boards` | `{includesArchived?}` | one tab-separated row per Board: `id title isLoaded openPageCount watcherCount lastUsed` | FR-215 |
| `rename_board` | `{board, newBoardId?, title?}` | `ok rename board=NEW title=T [oldBoardId=OLD]` | FR-216, FR-206 |
| `archive_board` | `{board}` | `ok archive board=ID` | FR-216, FR-710, FR-711 |
| `unarchive_board` | `{board}` | `ok unarchive board=ID` | FR-216 |
| `delete_board` | `{board, isDeletionPermitted}` | `ok delete board=ID` | FR-216, FR-712, FR-713 |
| `close_board` | `{board?}` | `ok close board=ID isLoadedBeforeClose=B isServerStopping=B` | FR-178 |
| `read_status` | `{board?}` | `boardState=running\|unloaded board=ID title=T version= isLanMode= openPageCount= watcherCount=N watcherNames= queueLength= unsentChangeCount= itemCount= undoCount= signal= [pluginVersion= isSessionRestartNeeded=true]` | FR-726, FR-775 |
| `read_messages` | `{sentAtMs?, partNumber?, fullTextId?, board?}` | 5.11.4; `includedSendCount=N [expiredSendCount=M]` (FR-240); `msg ID to=a,b "text"` when a Mention exists | FR-757, FR-762, FR-388, FR-390 |
| `read_board` | `{fields?, near?, region?, isByClaude?, type?, includesAnswers?, maxItemCount? 1-200, textMaxChars? 1-500, includesWholeTexts?, figure?, partNumber?, board?}` | 5.11.4; `shownCount` is the number of rows sent; a part past the last part is `InvalidPartNumber`; `includesWholeTexts: true` sends whole texts and refuses `textMaxChars` with `InvalidArguments` (FR-389); `figure` (FR-313) | FR-256, FR-258, FR-313, FR-389 |
| `find_cell_at` | `{x, y, board?}` | `ok cell=PREFIX-rRcC table=PREFIX row=R column=C hasTextItem=B box=X,Y,W,H`; `ok cell=PREFIX-r1 row=1 isMergedCell=true ...` in a merged first row (FR-1140); or `ok isInTable=false` | FR-185, FR-603, FR-605, FR-1140 |
| `write_answer` | `{text 1-2000, at?, answeredId? (1-64 characters), board?}` | `ok answer ids=ID[,ID] at=X,Y [isShiftedToFreeSpace=true requestedPoint=X,Y] [convertedSignCount=N]` or `queued answer openPageCount=0` | FR-120, FR-133, FR-1117, FR-1118 |
| `show_activity` | `{activity, board?}`; `activity` is `reading`, `working`, or `waiting` | `ok activity=ACTIVITY signal=SIGNAL` | FR-418, FR-1211 |
| `draw_mermaid` | `{source?, or file? with blockNumber? or heading?; stripsStyles? (default true), drawStyle? ("clean"), font? (`handDrawn`, `normal`, `code`), at?, board?}`. Strokes are steady. The Page keeps the converted layout, including overlaps and right-angled routing in flowcharts and state diagrams. | `ok opId=N opKind=mermaid figure=fig-N elementCount=N box=X,Y,W,H [isShiftedToFreeSpace=true requestedPoint=X,Y] [isImage=true] ids=... [strippedStyleCount=N] [droppedCount=N] [convertedSignCount=N]` | FR-137, FR-138, FR-139, FR-264, FR-1141, FR-1142, FR-1136, FR-1259, FR-1260 |
| `draw_table` | `{rows? (1-40 x 1-10), or file? with blockNumber; usesHeaderRow?, tableTitle?, columnWidthsPx?, drawsOuterFrame? (default true), mergesFirstRowCells?, color?, idPrefix?, at?, board?}` | `ok opId=N opKind=table figure=fig-N elementCount=N box=... idPrefix=P [isShiftedToFreeSpace=true requestedPoint=X,Y] [convertedSignCount=N]` | FR-134, FR-135, FR-137, FR-1133, FR-1139, FR-1136 |
| `draw_framework` | `{framework, subject? (1-200 characters), language? (`en` or `ja`, default `en`), at?, examples? ([{slotNumber, text}], FR-1200), idPrefix? (default `frameN`, FR-1201), board?}` | `ok opId=N opKind=draw figure=fig-N elementCount=N box=... idPrefix=P shape=S [isShiftedToFreeSpace=true requestedPoint=X,Y]` | FR-1161 to FR-1166 |
| `draw_skeletons` | `{elements 1-500, or file? with blockNumber? or heading?; at?, board?}` | `ok opId=N opKind=draw figure=fig-N elementCount=N box=... ids=... [isShiftedToFreeSpace=true requestedPoint=X,Y]` | FR-262, FR-1135, FR-1136 |
| `edit_items` | `{changes 1-200}` or `{ids: "ID,ID" (1-2000 IDs), color?, backgroundColor?, text?, deltaXPx?, deltaYPx?}` or `{figure, color?, backgroundColor?, deltaXPx?, deltaYPx?}`; `board?` | `ok opId=N opKind=edit editedCount=N [tableResizeSkipReason=REASON]` | FR-261, FR-311, FR-1129, FR-1130, FR-1286 to FR-1288 |
| `arrange_figures` | `{aspectRatio ("W:H", example "16:9"), figures? (figure ids), gapPx? (0-2000, default 80), board?}` (R-306) | `ok opId=N opKind=edit editedCount=N box=X,Y,W,H` | FR-1127, FR-1128 |
| `scroll_view` | `{focusId?, or figure?, or region?; board?}` (exactly one of the three) | `ok scroll openPageCount=N` | FR-1143 to FR-1145 |
| `delete_items` | `{ids?, or figure?, or deletesAllItems: true; isDeletionPermitted?, board?}` | `ok opId=N opKind=delete deletedCount=N [askedCount=N] [labelCount=K]` | FR-100, FR-101, FR-261 |
| `undo_operation` | `{overridesConflict?, board?}` | `ok undo opId=N opKind=K restoredCount=N ids=ID,... [unlistedItemCount=N] [labelCount=K]` | FR-103, FR-104, FR-1131, FR-1132 |
| `take_screenshot` | `{focusId?, region?, scale? 0.1-1 (default 0.5), replyForm? image or path, board?}` | an image and `ok shot sizePx=WxH`, or `ok shot path=...` | FR-256, FR-257, FR-123 |
| `save_excalidraw` | `{folder, board?}` | `ok save path=...` | FR-272, FR-273 |
| `load_excalidraw` | `{file, at?, board?}` | `ok opId=N opKind=load figure=fig-N elementCount=N box=... [droppedCount=N]` | FR-272, FR-274 |
| `export_png` | `{folder, region?, figure?, excludedIds?, scale? 1-4, board?}` | `ok export path=... sizePx=WxH` | FR-272, FR-275, FR-825 |
| `export_svg` | `{folder, region?, figure?, excludedIds?, board?}` | `ok export path=... svgOriginalCount=N pngKeptCount=M`, and a line for each picture that stayed PNG | FR-272, FR-275 |
| `import_png` | `{file, at?, board?}` | `ok opId=N opKind=import figure=fig-N box=...` | FR-272, FR-832 |
| `import_svg` | `{file, at?, board?}` | `ok opId=N opKind=import figure=fig-N box=...` | FR-272, FR-278 |

The sentences of FR-132, FR-147, and FR-552 stand once in the instructions of the MCP Server, not in each tool description, so `tools/list` holds each rule zero times and the instructions hold each rule once (R-302: NFR-018 keeps 13000 bytes for GL-2). `tools/list` sends each input schema without `additionalProperties`, without a `minLength` of 1, without `$comment`, and without a top-level `oneOf`, `anyOf`, `allOf`, or `not` (the Claude API takes no such key at the top of an input schema; IMPS-717 checks those rules in the run of the tool); the MCP Server checks the arguments against the whole schema of `mcp-tools.schema.json` (FR-141), so the shorter list changes no rule (IMPS-716).

Each write reply stays within 300 characters (`open_board`, `create_board`: 450, because the replies carry the watch command and the line that tells the Agent to start the Monitor again; only the title gets shorter, IMPS-555; `write_answer`, `undo_operation`: 200; `show_activity`, `close_board`, `scroll_view`: 100): `ids=` lists as many IDs as fit, then `+N` for the rest (NFR-015). Colors are names from a closed list: `blue` (`#1971c2`, light `#d0ebff`), `red` (`#e03131`, `#ffc9c9`), `green` (`#2f9e44`, `#b2f2bb`), `orange` (`#f08c00`, `#ffec99`), `gray` (`#868e96`, `#e9ecef`), `black` (`#1e1e1e`, `#e9ecef`); `backgroundColor` also takes `transparent`.

`draw_table` layout: lines, not boxes. Column width = the widest estimated cell (0.6 x 20 px per ASCII character, 20 px per other character, plus 20 px on each side; 60 to 400 px); a longer text gets line breaks at the estimated width (FR-184). Row height = the line count x 25 px plus 20 px above and below. Elements, in order: the title `<idPrefix>-title` (if any), the header fill `<idPrefix>-head` (with a header), the horizontal lines `<idPrefix>-h0` to `-hR`, the vertical lines `<idPrefix>-v0` to `-vC`, then one free left-aligned text `<idPrefix>-r<row>c<column>` per non-empty cell. Outer lines and the line under the header: 4 px; inner lines: 2 px. Without `idPrefix`, the first `tN` that no Item uses. One `draw` Operation, so one `undo_operation` takes the table back. Tables from before the present version keep the rectangles; nothing converts the rectangles. With `drawsOuterFrame: false`, `draw_table` leaves out the lines `h0`, `hR`, `v0`, and `vC` (FR-1133); with `mergesFirstRowCells: true`, the inner vertical lines start at `h1` (FR-1139). A cell text with a Chinese, Japanese, or Korean character breaks between characters (FR-1137, FR-1138). `draw_framework` draws a framework frame with the same table builder (ADR-52), without an outer frame except the shape `boxGrid` (R-209, FR-1166).

The names in `watcherNames=`, `watcherName=`, and `to=` are Board text (FR-143, FR-958): a plain word of `A-Za-z0-9_.:-` stands as the word, and any other name stands as a JSON string, for example `watcherNames=wb-main,"a=b"`.

Every tool reply of one Board ends with the line `unreadSendCount=N` when N > 0 (FR-221).

#### 5.11.3 Mermaid from files

- `file` must end in `.md`, `.markdown`, or `.mmd`, and be at most 2 MB. `file` must be an absolute path, and a link counts by the real file of the link (FR-137). A `.mmd` file is the whole source. In a `.md` file, `blockNumber` picks the Nth fenced block with the info string `mermaid`; `heading` picks the first such block after the first heading that contains the text, before the next heading of the same or a higher level (FR-139).
- `stripsStyles` (default true) takes out `%%{...}%%`, `:::name`, and the statements that start with `classDef`, `class`, `cssClass`, `style`, `linkStyle`, or `click`. In a class diagram, a member block becomes `Name : member` lines. Class names can contain Unicode letters, marks, and digits, underscores, or hyphens, or be enclosed in backquotes. A generic suffix such as `~T~` is omitted from the member lines. A display label such as `["text"]` is removed with the declaration, with or without a block, because FR-093a refuses `class` statements. Classes that disappear after removing their declarations count toward `droppedCount` (FR-138, FR-550).
- `draw_table` with `file` reads the Nth Markdown pipe table (a header row, a separator row, then rows) outside fenced blocks; `\|` is a literal bar; the tool removes backticks and `**`; `<br>` is a line break.
- The not-equal sign (U+2260) becomes `!=` in every text that goes to the Board (FR-133).

#### 5.11.4 Text replies

- `read_messages`: line 1 `sent atMs=N messageCount=N changeCount=N isUntrusted=true`; then `msg ID [to=a,b] "text"` (a JSON string, cut at 500 characters with `...(+N)`); then `chg KIND TYPE ID` (KIND is `added`, `edited`, `deleted`, or the `changedAspects` of a change joined with `+`) with `moveDistance=(deltaXPx,deltaYPx)`, `text=".."` and `oldText=".."` (cut at 80) for an edited text, `styleFields=..` for a restyle, `at=(x,y) sizePx=WxH` for an added item, `isByClaude`, and `isScreenshotNeeded=true` for a drawing to look at. A change of a whole figure has `isPartialMove`, `figure=ID`, `mermaidKind=KIND`, `movedItemCount=COUNT`, `moveDistance=(deltaXPx,deltaYPx)`, and `first=ID,...` in place of TYPE and ID; `rewired` has `start=OLD->NEW end=OLD->NEW`; `mermaidChanged` adds one line `- "LINE"` per Mermaid line taken away and one line `+ "LINE"` per Mermaid line put in. A pasted or dropped figure is one line `chg pastedTogether itemCount=N textCount=N first=ID,...` (FR-1122). The text of a `msg` line and of `text=` is the `originalText` of the Text Item (FR-1119). Budget 3000 characters.
- `read_board`: line 1 `itemCount=N matchedCount=N shownCount=N [filter=..] isUntrusted=true`, line 2 the field names, then one tab-separated row per Item; tabs and line breaks in text become spaces, the reply cuts `text` at `textMaxChars` with `...`, and the reply rounds numbers to 0.1. Fields are the Item fields of 4.4. The reply leaves out Answers unless `includesAnswers=true`; `near` keeps Items whose center is within 600 px of the center of the `near` Item. Budget 4000 characters.
- `read_board` applies both `near` and `region` when the call gives both, and `shownCount` gives the number of rows in the reply (FR-259). A cut text in `read_messages` ends with `(+N)` and the reply adds `next: read_messages fullTextId=<msg ID>` (FR-310). The replies of `draw_*` and `write_answer` may add `overlapCount=N ids=...` (FR-309). A drawing shifted to a clear place reports `overlapCount=0` (FR-1136).
- A longer reply ends with `remainingCount=N partNumber=P` (NFR-015). The CLI prints the same chosen fields as JSON (`sent --prints-brief-fields`, `board --fields`; FR-152).

#### 5.11.5 Errors

Every error is a tool result with `isError: true` and two lines: `CODE key=value ...` (`index`, `field`, `ids`, `itemsToDeleteCount`, and the first 200 characters of `problemText`) and `next: what to do` (FR-140). Codes: the Control API codes of 5.7 (also `JobTimeout` when the Control API gives no reply within 65 s), and `NoServer` (nothing listens on the port: the connection is refused), `NetworkFailed` (any other network error; `next:` try once more, then tell the user), `InvalidArguments` (the first wrong field, FR-141), `InvalidConfig` (a port setting of the MCP Server is not an integer from 1024 to 65535; `field=` names the flag or the variable; `next:` tell the user to fix the setting and to start the session again; FR-1204, IMPS-721), `UnknownSend`, `UnknownRoute` (no such file), `UnknownFramework` (FR-1164), `FrameworkNeedsSkill` (FR-1165), `LanSetupFailed`, `UnknownTool`, `Internal`.

#### 5.11.6 The plugin

| File | Content |
| ---- | ------- |
| `.claude-plugin/plugin.json` | `name` `gr-whiteboard`, `displayName` `GoodRelax Whiteboard`, `version` (= `debug-board-server/package.json`), description, author, repository, license, keywords. |
| `.claude-plugin/marketplace.json` | Marketplace `goodrelax` with the one plugin `gr-whiteboard`, `displayName` `GoodRelax Whiteboard`, `source` `./`. No `version`: Claude Code takes the version of `plugin.json`. |
| `.mcp.json` | The MCP Server `board-control`: `node ${CLAUDE_PLUGIN_ROOT}/skills/talk-on-board/scripts/mcp.js`. |
| `hooks/hooks.json` | `Stop` and `StopFailure` hooks that call `end_turn` in the same session (IMPS-775). The PostToolUse hook of IMPS-311 is planned. |

- After Permission, install with `claude plugin marketplace add GoodRelax/gr-whiteboard`, then `claude plugin install gr-whiteboard@goodrelax --scope user`. Use `/reload-plugins` if the prerequisites were already installed. Follow FR-592 after installing a prerequisite. To update, use `claude plugin marketplace update goodrelax` and `claude plugin update gr-whiteboard@goodrelax`. Before removal, close all Boards. Use `claude plugin uninstall gr-whiteboard@goodrelax --keep-data` to keep the plugin data folder, including Boards and LAN private keys. Certificate trust on joining devices, browser history, exports, and file Screenshots require separate cleanup.
- The Board watch: the skill starts the `watch:` line of the `open_board` reply with the Monitor tool.
- On `AliveCheckRequested`, silently call `show_activity` in the same session for the Board of the Event. Answer `working` while work for that Board continues. Answer `waiting` while you wait for the Person's reply or when work has ended, including after a reply in the Claude Code chat. Report the work at answer time (FR-1211).
- Read tools show `reading` automatically. After the current read reply, 3 seconds with no further read or superseding activity bring `working`. The work tools of 4.4.10 show `working` automatically. An eligible accepted Answer, a finished `open_board` or `create_board` under FR-1281, or an eligible turn end under FR-1282 posts `waiting`. Use `show_activity` to answer the check. The Agent makes no extra tool call for the automatic changes.
- In LAN mode, `streamOpened` (5.2) has `lanLinks` (one entry per LAN address with the Board URL, IMPS-206), a start and an end of LAN mode send `lanModeChanged` to the open Pages (IMPS-731), and the Page on the computer shows "Join from another device" with a QR code of each URL (FR-154; `qrcode-generator` 2.0.4 from the Board Server, MIT).

##### Versions of the plugin

NFR-42 to NFR-45 and ADR-59 hold the requirements and the reasons.

| Change since the version of `main` | Part that rises | Example |
| ---------------------------------- | --------------- | ------- |
| A correction, or a change of texts only | `PATCH` | 0.8.0 to 0.8.1 |
| A new function, or the end of a former name (5.13) | `MINOR` | 0.8.1 to 0.9.0 |
| The names and the tools are fixed | `MAJOR` | 0.9.0 to 1.0.0 |

| Place of the number | Reader |
| ------------------- | ------ |
| `version` of `.claude-plugin/plugin.json` | Claude Code; the only place that decides whether an update reaches a user |
| `version` of `skills/debug-board-server/package.json` | The Board Server (NFR-007); a unit test compares it with `plugin.json` |
| `version` of `package.json` | npm in the development |
| `info.version` of `docs/schema/board-api.openapi.json` and of `docs/schema/control-api.openapi.json` | A reader of the API definition |
| The first lines of `README.md` | A person |

Steps of a release:

1. On `develop`, write the new number in each place of the table.
2. Merge `develop` into `main` with a pull request.
3. Put the annotated tag `gr-whiteboard--v<version>` on the merge commit. `claude plugin tag` builds the name of the tag from `plugin.json`; `-m` sets the annotation.
4. Publish the GitHub release on the tag. While the release is a beta, mark it as a pre-release.

Gap: step 1 and step 3 are work by hand, and no test compares the last three rows of the table with `plugin.json`. NDD "Build Versions" (MUST) asks for a release script. The script takes the new number, writes it in each place, and, after the merge, puts the tag with the UTC time. Nobody has built the script; OPI-27 holds the question.

### 5.12 Natural Language Implementation Specification

Each sentence names a component of 4.2 as the subject. The table has a fourth column, Basis, in addition to the three columns of ANMS Chapter 5, because the rows came from the requirements and keep the ruling IDs and the ADR IDs of the requirements. "Skill" without a name is the Skill `talk-on-board`. A row says only what the parent in Chapter 3 does not say: the component, the function, the file, the status, the error code, or the exit code. "shall meet FR-x" means that the component carries the whole requirement, and "In the case of FR-x" stands for the condition of the requirement; the condition, the numbers, and the words stand in Chapter 3 only.

#### 5.12.1 Start and stop

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-1 | In the case of FR-001, `board.js` shall start `server.js`. | FR-001 | — |
| IMPS-2 | When `board.js start` runs and no Board Server answers on the control port and `board.js` has started `server.js`, `board.js` shall wait until the Board Server is Ready. | FR-374 | — |
| IMPS-736 | `board.js start-lan-mode` shall post `POST /v1/start-lan-mode` after the Board Server is Ready (IMPS-2), and print the result of `board.js start` with `isLanMode` and the LAN Board URLs (FR-859), or the error of FR-1236. | FR-1235, FR-1236 | R-315 |
| IMPS-4 | When the Board Server receives `POST /v1/stop`, the Board Server shall reply 202. | FR-006 | — |
| IMPS-5 | When the Board Server stops (FR-006, FR-007, FR-572, or FR-752), the Board Server shall reject the waiting Jobs of every Board with `ServerStopping`. | FR-377 | — |
| IMPS-6 | When the Board Server stops (FR-006, FR-007, FR-572, or FR-752), the Board Server shall send `streamCloseAnnounced {reason: "stopped"}` to every Page. | FR-006 | — |
| IMPS-7 | The Board Server shall meet FR-379. | FR-379 | — |
| IMPS-8 | The Board Server shall meet FR-380. | FR-380 | — |
| IMPS-9 | When the Board Server stops (FR-006, FR-007, FR-572, or FR-752) and has sent `ServerStopped`, the Board Server shall end every watch stream. | FR-006 | — |
| IMPS-10 | When the Board Server stops (FR-006, FR-007, FR-572, or FR-752) and has ended every watch stream, the Board Server shall close the ports of the Board Server. | FR-006 | — |
| IMPS-11 | When the Board Server stops (FR-006, FR-007, FR-572, or FR-752) and has closed the ports of the Board Server, the Board Server shall exit with code 0. | FR-006 | — |
| IMPS-12 | In the case of FR-008, the Board Server shall send `ServerFailed` with reason `PortInUse`. | FR-008 | — |
| IMPS-13 | When the Board Server has sent `ServerFailed` with reason `PortInUse`, the Board Server shall exit with code 4. | FR-008 | — |
| IMPS-14 | In the case of FR-009, the Board Server shall send `ServerFailed` with reason `InvalidConfig`. | FR-009 | — |
| IMPS-15 | When the Board Server has sent `ServerFailed` with reason `InvalidConfig`, the Board Server shall exit with code 2. | FR-009 | — |
| IMPS-569 | When `server.js` starts, `server.js` shall make the lock file `<Data Root>/server.lock` (holding `{pid, startedMs, processMark?}`, IMPS-613) before `server.js` reads or writes another file under the Data Root. | FR-1020 | — |
| IMPS-570 | If a running process holds `server.lock`, then `server.js` and `board.js start` shall each try again every 100 ms, for at most 3 s. | FR-1020 | — |
| IMPS-571 | In the case of FR-1021, `server.js` shall write `ServerFailed` with reason `DataRootInUse` to the output, and not to `server.log`. | FR-1021 | — |
| IMPS-572 | When `server.js` has written `ServerFailed` with reason `DataRootInUse`, `server.js` shall exit with code 5. | FR-1021 | R-302 |
| IMPS-573 | In the case of FR-1021, when no Board Server answers on the control port, `board.js start` shall print the error `DataRootInUse` without a start of `server.js`. | FR-1021 | — |
| IMPS-664 | If the Data Root is in use at `board.js start`, then `board.js start` shall ask for the status on the control port once more before the error of IMPS-573. When a Board Server answers, `board.js start` goes on as with a Board Server which runs already (FR-375). | FR-1021, FR-002 | — |
| IMPS-616 | Before the migration, `board.js start` shall take `server.lock` once and give `server.lock` back, so a second start still waits for a long migration (IMPS-264). | FR-1020, FR-1021 | — |
| IMPS-617 | If `server.js` ends before the Board Server answers and `server.log` has no new `ServerFailed`, then `board.js start` shall print at once the error of the exit code: `InvalidConfig` for 2, `PortInUse` for 4, `DataRootInUse` for 5, `MigrationFailed` for 7, and `Internal` for every other code. | FR-001, FR-1021 | R-302, R-315 |
| IMPS-574 | When `server.js` exits, `server.js` shall remove the `server.lock` which `server.js` made at the start. | FR-1020 | — |
| IMPS-575 | If `server.lock` is stale by the rule of IMPS-264, then `server.js` shall take `server.lock` over. | FR-1020 | — |
| IMPS-676 | A process shall count `server.lock` or `migration.lock` as held, with no question about the start time of the holder, while the holder runs and the lock is younger than 2 s by `startedMs`. A `startedMs` before the start of the computer gets no such count. | FR-1020, FR-653 | — |
| IMPS-677 | Before the refusal at the end of the wait of IMPS-570, `server.js` and `board.js start` shall look at `server.lock` once more when the last look is older than one poll (100 ms). A slow question about the holder then refuses no start whose holder ended meanwhile. | FR-1020, FR-1021 | — |
| IMPS-16 | The Board Server shall treat a Text Item or Drawing of FR-386 as old. | FR-386 | ADR-26 |

#### 5.12.2 Finding Messages

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-17 | While the Board Server is Ready, the Board Server shall check the Board every `tickMs`. | FR-011, FR-012, NFR-001 | — |
| IMPS-18 | The Board Server shall drop a second report of the same Element version without a notice. | FR-314 | R-267, R-270 |

#### 5.12.3 Keeping Pages in step

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-19 | When a Page sends Elements that change the Board, the Board Server shall send the changed Elements to every other Page. | FR-020 | — |
| IMPS-20 | When the Board Server gets an Element that the Board Server already has, the Board Server shall keep the one with the higher `version`; for the same `version`, the one with the lower `versionNonce`. Excalidraw uses the same rule. | FR-020 | — |
| IMPS-21 | When a Page connects, the Board Server shall send the whole Board to the Page. | FR-022 | — |
| IMPS-644 | When the whole Board does not fit into the first view at a zoom of 10%, the Page shall use a lower zoom, down to 1%. | FR-022 | — |
| IMPS-22 | When a Page connects, the Board Server shall tell the Page whether the Page is the Leader Page. | FR-173 | — |
| IMPS-23 | When the Board changes on a Page, the Page shall send the changed Elements to the Board Server within 150 ms. | FR-020, NFR-38 | — |
| IMPS-24 | If the Board changes on a Page and sending the changed Elements to the Board Server failed, then the Page shall send the changed Elements to the Board Server again after 1 s. | FR-020 | — |
| IMPS-25 | When the event stream of a Page is closed for good (`readyState` CLOSED), or no message (also `heartbeatSent`) came for 50 s, the Page shall open a new stream at `/b/<id>/api/stream`, at most once per 5 s, also while the Board of the Page is a Stopped Board (IMPS-325). | FR-022, FR-748 | — |
| IMPS-26 | The Board Server shall send a `heartbeatSent` event every 20 s. | FR-748 | — |
| IMPS-597 | When more than 64 Mi characters wait in the event stream of a Page after the first event, the Board Server shall close the stream. The Page connects again and gets the whole Board (IMPS-21). | FR-020, FR-022 | — |
| IMPS-598 | When the Board Server has ended the event stream of a Page and the Page has not taken the last data within 10 s, the Board Server shall close the connection. | FR-020 | — |
| IMPS-27 | If an Element from a Page breaks the shape, then the Board Server shall leave the Element out. The shape: `id` is a string of 1 to 64 characters, `type` is a string, `version` is an integer from 0 to 10^12, and `versionNonce` is a number. Each coordinate and each size lies between -10^9 and 10^9, and `points` holds at most 50,000 points. Every other field which the Board Server reads has the type of the field in Excalidraw, is null, or is missing. | FR-020 | — |
| IMPS-629 | If the `version` of an Element from a Page is above 10^11, and the Board does not hold the Element with a `version` at most 1000 lower, then the Board Server shall leave the Element out, with the reason `version`. | FR-020, GL-1 | — |
| IMPS-596 | When the Board Server has left out Elements of a Page, the reply of `POST /api/elements` shall have `refusedElements` with `{id?, reason, fieldName?}` for at most 50 of the Elements. `reason` is one code: `invalidField` (with `fieldName`, the first field which breaks the shape), `notAnElement`, `typeNotAllowed`, `staleVersion` (also for IMPS-629), or `boardFull`; `id` is absent for an Element with no string `id` (OKPN, OMPV). | FR-1045, FR-1048, FR-1049, FR-1050 | R-302 |

#### 5.12.4 Answers

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-28 | When the Board Server receives `POST /v1/boards/<id>/answer` with a valid body, the Board Server shall add an Answer Job. | FR-396 | — |
| IMPS-29 | When the Leader Page finishes an Answer Job in the time of FR-396, the Board Server shall reply 200 with the values of FR-396. | FR-396 | — |
| IMPS-30 | When the Leader Page does not finish an Answer Job in the time of FR-397, the Board Server shall reply 202 with `isQueued: true`. | FR-397, FR-914 | — |
| IMPS-31 | If FR-026 refuses an Answer, or the body is not JSON, then the Board Server shall reply 400 (`InvalidText`, `InvalidAt`, `InvalidJson`). | FR-026 | — |
| IMPS-32 | If FR-026 refuses an Answer, or the body is not JSON, then the Board Server shall add no Job. | FR-026 | — |
| IMPS-33 | The Board Server shall give Jobs to the Leader Page one at a time, in the order in which the Jobs came. | FR-027 | — |
| IMPS-34 | When the Leader Page gets an Answer Job, the Leader Page shall wait until the Answer font (Excalifont, and Xiaolai for Chinese and Japanese) is loaded for the text. | FR-396 | — |
| IMPS-35 | When the Leader Page has an Answer Job and the Answer font is loaded for the text, the Leader Page shall make the Text Item of FR-399 with `convertToExcalidrawElements` and the mark `customData.grwbKind = "answer"`. | FR-399 | — |
| IMPS-36 | When the Leader Page has made the Text Item of an Answer Job, the Leader Page shall add the Text Item to the Board of the Leader Page. | FR-396 | — |
| IMPS-37 | When the Leader Page has added the Text Item of an Answer Job to the Board of the Leader Page, the Leader Page shall send the Text Item to the Board Server with the Job result. | FR-396 | — |
| IMPS-38 | When the Board Server receives `POST /v1/boards/<id>/screenshot` and a Page of the Board is open, the Board Server shall resolve the area (FR-256, FR-257). | FR-403 | R-247 |
| IMPS-39 | When the Board Server has resolved the area of a Screenshot, the Leader Page shall export the area as the PNG of FR-403. | FR-403 | R-247 |
| IMPS-40 | The Board Server shall meet FR-404. | FR-404 | R-247 |
| IMPS-41 | The Board Server shall reply to `POST /v1/boards/<id>/screenshot` with the `path` of the saved PNG. | FR-405 | R-247 |
| IMPS-42 | In the case of FR-406, the Board Server shall reply 503 `NoPage`. | FR-406 | R-247 |
| IMPS-43 | When `POST /v1/boards/<id>/screenshot` has `focusId`, the Board Server shall turn `focusId` into the area of FR-257 or FR-622 before the `screenshot` Job starts. The Job carries the area as `region` and has no `focusId` (5.2). | FR-257, FR-622, FR-032 | ADR-019 |
| IMPS-44 | If `POST /v1/boards/<id>/screenshot` has a `focusId` that no Item has, then the Board Server shall reply 502 `JobFailed` and make no Job. | FR-407 | ADR-019 |
| IMPS-45 | In the case of FR-033, the Board Server shall end the Job with `JobTimeout`. | FR-033 | — |
| IMPS-46 | Each Loaded Board shall have a separate Leader Page. | FR-396, FR-405, FR-454 | — |
| IMPS-47 | The Leader Page of a Loaded Board shall be the first Page of the Loaded Board that is on screen (IMPS-53). | FR-396, FR-405, FR-454 | — |
| IMPS-48 | When no Page of a Loaded Board is on screen, the Leader Page of the Loaded Board shall be the first Page of the Loaded Board. | FR-396, FR-405, FR-454 | — |
| IMPS-49 | When the Leader Page of a Board leaves, the Board Server shall make the next Page of the Board the Leader Page. | FR-396, FR-405, FR-454 | — |
| IMPS-50 | When the Leader Page of a Board leaves and the Board Server has made the next Page of the Board the Leader Page, the Board Server shall give the running Job to the new Leader Page again. | FR-396, FR-405, FR-454 | — |
| IMPS-51 | When the Leader Page changes, the Board Server shall send `leaderChanged` to the old and the new Leader Page. | FR-173 | — |
| IMPS-52 | When a Page becomes visible or hidden, the Page shall post `/b/<id>/api/visibility`. | FR-396, FR-405, FR-454 | ADR-27 |
| IMPS-53 | When a Page becomes visible or hidden and the Page has posted `/b/<id>/api/visibility`, the Board Server shall choose the Leader Page of the Board of the Page again (IMPS-47). A new Page tells the Board Server the visibility with `isPageVisible` in the stream query. | FR-396, FR-405, FR-454 | ADR-27 |
| IMPS-54 | When the Board Server gives a Job to another Page (FR-915), the Board Server shall send `JobRetried`. | FR-915 | — |
| IMPS-55 | The Board Server shall choose for the second try of FR-915 a Page which has not tried the Job. With no such Page, or after the second try, FR-033 ends the Job. If the first Page finishes the Job late, the Board Server refuses the late result (409), and the first Page takes the Answer of the first Page off the Board of the first Page. | FR-415, FR-915, FR-033 | — |
| IMPS-56 | When a Page becomes the Leader Page, the Page shall measure every Answer again with the loaded font. | FR-416 | ADR-28 |
| IMPS-57 | When the Page has measured every Answer again (IMPS-56), the Page shall meet FR-416. | FR-416 | ADR-28 |
| IMPS-58 | When the Board Server receives `GET /v1/boards/<id>/board`, the Board Server shall reply with all Items and the number of Pages. | FR-036 | — |
| IMPS-59 | When the BoardSignalStateMachine of a Board runs `publish signal` (4.4.11), the Board Server shall send `signalChanged {signal}` with the committed Signal to every Page of the Board. A new Page gets the committed `signal` with `streamOpened`. | FR-418, FR-916, FR-917, FR-1278 | ADR-54 |
| IMPS-60 | In the case of FR-417, the Board Server shall reply 400 `InvalidActivity`. | FR-417 | — |
| IMPS-61 | Every Page shall show the `signal` of IMPS-59 as FR-418 says. | FR-418 | — |
| IMPS-62 | In the case of FR-990, the Board Server shall reply 404 `UnknownRoute`. | FR-990 | — |
| IMPS-63 | The Board Server shall store the `lineHeight` of FR-424 in `meta.json` of the Board. In the case of FR-919, `open_board` replies `InvalidArguments`. | FR-424, FR-919 | R-269, R-271 |
| IMPS-64 | The placement function shall estimate the height of an Answer with the line height of the Board. | FR-254, FR-426 | R-269, R-271 |
| IMPS-678 | The MCP Server shall run one AgentActivityStateMachine (4.4.10) and one ReadHoldTimer on its injected clock (4.4.12) for each Board of its session, using the ordered sender of 4.4.10 for `POST /v1/boards/<id>/activity`. | FR-039, FR-180, FR-1113, FR-1114, FR-1269 to FR-1276 | ADR-53 |
| IMPS-775 | The plugin shall register one `mcp_tool` hook in `hooks/hooks.json` for each of `Stop` and `StopFailure`, with server `plugin:gr-whiteboard:board-control`, tool `end_turn`, empty input and a five-second timeout. The MCP Server shall accept `end_turn` before ordinary tool dispatch, deliver `TurnEnded` to every existing activity instance, and return `{"content":[]}` even with an invalid setting. The tool has no entry in `tools/list` or the Agent's tool documentation, creates no activity instance, starts no Board Server, and does not wait for a post. | FR-1282 | Owner decision |
| IMPS-722 | The Board Server shall run one AliveCheckStateMachine (4.4.13) with two independent timers on its injected clock (4.4.12) for each session on a Loaded Board from its first accepted activity post and again from the next accepted post after disposal. | FR-1207, FR-1208, FR-1210, FR-1213, FR-1277 | ADR-56 |
| IMPS-723 | When the Agent calls `show_activity`, the MCP Server shall post the asked activity and move the AgentActivityStateMachine of the Board to the state of the asked activity (4.4.10). | FR-418, FR-1207, FR-1211 | ADR-56 |
| IMPS-724 | The Board Server shall write `AliveCheckRequested` only on the watch streams whose session key (IMPS-297) is the key of the checked session, and into `server.log`; the watch streams of other sessions get no line. | FR-1208, FR-1209 | ADR-56 |
| IMPS-725 | The talk-on-board Skill shall hold the silent check rule of FR-1211 in `SKILL.md`, including the instruction to answer `waiting` while waiting for the Person's reply. | FR-1211 | ADR-56 |
| IMPS-679 | The MCP Server shall enqueue the activity of FR-180 before running the read tool and send the reply of the tool without waiting for the activity request. | NFR-39, FR-1276 | ADR-53 |
| IMPS-680 | The MCP Server shall pass `answeredId` of `write_answer` to the Board Server in the body of `POST /v1/boards/<id>/answer` (`answeredId`, 1 to 64 characters). | FR-1117, FR-1118 | R-302 |
| IMPS-681 | The placement function shall take the box of a framework frame from the Elements of one figure with `customData.grwbKind` `framework`, which the Board Server stamps on the Elements of a `draw` with `isFramework: true` (IMPS-711). | FR-1116 | R-188, R-302 |
| IMPS-768 | The Board Server shall share one dispatcher from `event-dispatcher.js` across its Loaded Boards for the event ordering of 4.4 rules 1 to 3. | FR-1207 to FR-1210, FR-1277, FR-1278 | G-1 Board Signal decisions |
| IMPS-769 | When `eventQueueMaxCount` external requests are waiting, the dispatcher shall refuse the next external request with `Internal` as specified in 4.4 rule 2. | FR-1278 | Task decision |
| IMPS-770 | The TimerStateMachine shall reserve its clock callback before committing `Running` and report a failed reservation as specified in 4.4.12. | FR-230, FR-250, FR-1208, FR-1268, FR-1272 | Task decision |
| IMPS-771 | The MCP Server shall use one ActivitySenderStateMachine per Board instance and bound its waiting queue as specified in 4.4.16. | FR-1276 | Task decision |

#### 5.12.5 Send

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-65 | While automatic sending is off, the Board Server shall send every Page the number of lines of FR-428, without the text of FR-923. One function makes the number and the content of a Send. | FR-428, FR-923 | — |
| IMPS-66 | When a Person presses Send and the Page has finished the text that someone is typing, the Page shall send the last changes of the Page. | FR-431 | — |
| IMPS-67 | When a Person presses Send and the Page has sent the last changes of the Page, the Page shall post `/b/<id>/api/send`. Mentions: FR-224. | FR-431 | — |
| IMPS-68 | When the Page has posted `/b/<id>/api/send`, the Board Server shall send the `MessagesSent` of FR-431. | FR-431 | — |
| IMPS-69 | The Board Server shall meet FR-432. | FR-432 | — |
| IMPS-70 | The Board Server shall meet FR-433. | FR-433 | — |
| IMPS-71 | In the case of FR-434, the Board Server shall reply 409 `BoardNotLoaded`. | FR-434 | — |
| IMPS-72 | The Board Server shall keep the Baseline (the Board at the last Send, as summaries) in `baseline.json`, so a restart does not lose unsent changes. The first save of a Board writes `baseline.json` too. | FR-076 | — |
| IMPS-661 | The Board Server shall write `baseline.json` only after a successful write of `board.json`. While the write of `board.json` fails, `baseline.json` stays unchanged. | FR-040, GL-8 | — |
| IMPS-662 | When a Person presses Send, the Board Server shall save the Board and the Baseline before the reply of `/b/<id>/api/send`. | FR-011, FR-040 | — |
| IMPS-669 | The reply of `POST /b/<id>/api/send` shall have `isSaved`: false while `sends.json` or `board.json` waits for a write, and otherwise true. A press of Send with nothing new gives the same field. No stream event tells of a later save. | FR-1109 | — |
| IMPS-670 | When the reply of `POST /b/<id>/api/send` has no field `isSaved`, the Page shall count the Send as saved. | FR-1110 | — |
| IMPS-663 | When work of the Agent has changed the Board, the Board Server shall save the Board and the Baseline at once, `board.json` first. While the Board Server cannot write `board.json`, `baseline.json` waits (IMPS-661). | FR-076, FR-040 | — |
| IMPS-591 | If the content of `baseline.json` breaks the format, then the Board Server shall count only the Elements of the Agent as sent. | FR-076 | — |
| IMPS-73 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Board Server shall append the Messages of the `MessageReceived` and `MessageEdited` Events as one Send to `sends.json`. | FR-299 | — |
| IMPS-74 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Board Server shall add 1 to `sendCount`. | FR-299 | — |
| IMPS-75 | While auto send is on, when `tick` emits `MessageReceived` or `MessageEdited`, the Board Server shall check the Mentions of the Messages by FR-224. The Events stay unchanged. | FR-299, FR-739 | — |
| IMPS-76 | BoardChangeRules shall fold the moves with the pure function `foldMoves` of `board-diff.js`. | FR-302 | R-256 |
| IMPS-77 | The Baseline summary shall hold `startId` and `endId` for the change `rewired`. | FR-443 | R-256 |
| IMPS-686 | The fold of the moves (`foldMoves`) shall compute `moveDistance` from the Element at the Baseline and the Element at the Send, not from the last step of the move. | FR-1120 | R-302 |
| IMPS-687 | The reader of the Mermaid form shall read the ends of each arrow from `startBinding.elementId` and `endBinding.elementId` of the arrow at the Send, and the label of each end from the bound text of the end shape at the Send. | FR-1121 | R-302 |
| IMPS-688 | The Page shall send the Elements of a pasted or dropped figure in one request of 5.2 with `isPasted: true`; the Board Server shall keep the ids of the request as one paste until the next Send, and track the texts of the paste as reported (FR-004). | FR-1122, FR-1123 | R-302 |
| IMPS-689 | The Leader Page shall send the new size of an Answer of FR-416 in the same way as the label fit of FR-312, so the Board Server puts the change into the Baseline. | FR-1124 | R-302 |
| IMPS-690 | The Board Server shall keep the `sendCount` at the end of the last open watch stream of each session on each Board. After `WatchStarted`, the next stream of that session starts with one line of FR-078 for each kept Send with a higher `seq` which the session has not read, in sequence order, including a Send in the same millisecond as the end of the stream. | FR-1125, FR-236 | R-302 |
| IMPS-691 | `brief.js` shall take the text of a Text Item from `originalText`, and from `text` only when `originalText` is missing. | FR-1119 | R-302 |

#### 5.12.6 Images

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-78 | When a Page has an image file that the Board Server does not have, the Page shall post the image file to `/b/<id>/api/files`. | FR-449 | — |
| IMPS-79 | When a Page has posted an image file to `/b/<id>/api/files`, the Board Server shall send the image file to every other Page as SSE `filesAdded`. | FR-449 | — |
| IMPS-80 | When the Board Server has sent an image file as SSE `filesAdded`, every Page shall add the image file to the Board of the Page. | FR-449 | — |
| IMPS-81 | `streamOpened` shall carry every file. | FR-449 | — |
| IMPS-82 | The Board Server shall save each new file at once as `files/<id>.json`. | FR-452 | — |
| IMPS-83 | When the Board Server starts, the Board Server shall load the files, so images come back after a restart. | FR-452 | — |

#### 5.12.7 Drawing by Claude (0.5.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-84 | When the Board Server receives `POST /v1/boards/<id>/draw` with a valid body (5.10.1), the Board Server shall add a `draw` Job. | FR-454 | — |
| IMPS-85 | When a `draw` Job ends, the Board Server shall reply 200 with the values of FR-454. | FR-454 | — |
| IMPS-86 | In the case of FR-455, the Board Server shall reply 503 `NoPage`. | FR-455 | — |
| IMPS-87 | In the case of FR-455, the Board Server shall add no Job. | FR-455 | — |
| IMPS-599 | In the case of FR-1051, the Board Server shall reply 503 `NoPage`. | FR-1051 | — |
| IMPS-88 | In the case of FR-088, the Board Server shall reply 400 `InvalidElements` with `index` and `field` of the first error. In the case of FR-929, the Board Server replies 409 `DuplicateId`. For FR-930, the Job carries `reusedElementVersions` (`{id: version}` of the deleted Elements). | FR-088, FR-929, FR-930 | — |
| IMPS-89 | In the case of FR-088, FR-929, or FR-1005, the Board Server shall add no Job. | FR-088, FR-929, FR-1005 | — |
| IMPS-557 | In the case of FR-1005, the Board Server shall reply 400 `InvalidAt`. | FR-1005 | — |
| IMPS-90 | The Board Server shall meet FR-089. | FR-089 | — |
| IMPS-91 | The Leader Page shall add the Drawing Start Point of a `draw` or `mermaid` Job to every Skeleton coordinate. | FR-089 | — |
| IMPS-92 | When the Leader Page gets a `draw` Job, the Leader Page shall load the fonts for all text of the `draw` Job (as IMPS-34). | FR-454 | — |
| IMPS-93 | When the Leader Page has loaded the fonts for a `draw` Job, the Leader Page shall make the Elements with `convertToExcalidrawElements` (keeping the Skeleton IDs). | FR-454 | — |
| IMPS-94 | When the Leader Page has made the Elements of a `draw` Job, the Leader Page shall meet FR-460. | FR-460 | — |
| IMPS-95 | The Leader Page shall meet FR-461. | FR-461 | — |
| IMPS-96 | When the Leader Page has made the Elements of a `draw` Job, the Leader Page shall add the mark of IMPS-101. | FR-469 | — |
| IMPS-97 | When the Leader Page has added the mark of IMPS-101 to the Elements of a `draw` Job, the Leader Page shall add the Elements to the Board of the Leader Page. | FR-454 | — |
| IMPS-98 | When the Leader Page has added the Elements of a `draw` Job to the Board of the Leader Page, the Leader Page shall send the Elements to the Board Server with the Job result. A Board shape that gets a new arrow end comes back in the result with the new `boundElements` of the Board shape. | FR-454 | — |
| IMPS-99 | An Element that takes the ID of a deleted Element shall get a `version` above the `version` of the deleted Element (from the Board of the Leader Page and `reusedElementVersions`, FR-088). | FR-930 | — |
| IMPS-100 | The Board Server shall refuse a lower `version` of an Element that takes the ID of a deleted Element with 502 `JobFailed`. | FR-930 | — |
| IMPS-101 | Every Element that `draw` or `mermaid` makes (shapes, the text of the shapes, arrows, lines, images) shall carry `customData.grwbKind = "claudeItem"`. | FR-469 | — |
| IMPS-102 | When the Board Server receives `POST /v1/boards/<id>/mermaid` with a source of FR-470, the Board Server shall add a `mermaid` Job. | FR-470 | — |
| IMPS-103 | When a `mermaid` Job ends, the Board Server shall reply as IMPS-85. With no open Page, the Board Server replies as IMPS-86 and IMPS-87 say. In the case of FR-931, the Board Server replies 400 `InvalidSource`. | FR-470, FR-931, FR-455 | — |
| IMPS-605 | In the case of FR-264, the MCP Server shall send `drawStyle` `clean` in the body of `POST /v1/boards/<id>/mermaid`. | FR-264 | — |
| IMPS-606 | When the body of `POST /v1/boards/<id>/mermaid` has `drawStyle`, the Board Server shall give `drawStyle` to the Leader Page in the `mermaid` Job. | FR-264 | — |
| IMPS-607 | If `drawStyle` of `POST /v1/boards/<id>/mermaid` is not `clean`, then the Board Server shall reply 400 `InvalidSource`. | FR-264 | — |
| IMPS-104 | In the case of FR-093a, the Board Server shall reply 400 `InvalidSource` with the reason. | FR-093a | R-022 |
| IMPS-105 | In the case of FR-093a, the Board Server shall add no Job. | FR-093a | R-022 |
| IMPS-106 | When the Leader Page gets a `mermaid` Job, the Leader Page shall load `@excalidraw/mermaid-to-excalidraw` (NFR-009) once, at the first `mermaid` Job. | FR-470 | — |
| IMPS-107 | When the Leader Page has loaded the converter and the measurement font for a `mermaid` Job (IMPS-106, IMPS-163), the Leader Page shall call `parseMermaidToExcalidraw(source, MERMAID_OPTIONS)`. | FR-470, FR-1260 | Owner decision |
| IMPS-108 | When the Leader Page has called `parseMermaidToExcalidraw` for a `mermaid` Job, the Leader Page shall make the Elements (line breaks and colors: IMPS-164, FR-116) with `convertToExcalidrawElements` (new IDs). | FR-470 | — |
| IMPS-109 | Every Element the Leader Page makes for a `mermaid` Job shall have `link` set to null. | NFR-28 | — |
| IMPS-110 | When the Leader Page has made the Elements of a `mermaid` Job, the Leader Page shall meet FR-475. | FR-475 | — |
| IMPS-111 | When the Leader Page has made the Elements of a `mermaid` Job, the Leader Page shall add the mark of IMPS-101. | FR-469 | — |
| IMPS-112 | When the Leader Page has added the mark of IMPS-101 to the Elements of a `mermaid` Job, the Leader Page shall add the Elements to the Board of the Leader Page. | FR-470 | — |
| IMPS-113 | When the Leader Page has added the Elements of a `mermaid` Job to the Board of the Leader Page, the Leader Page shall send the Elements to the Board Server with the Job result. | FR-470 | — |
| IMPS-114 | In the case of FR-479, the `mermaid` Job shall fail with `MermaidError` (422). | FR-479 | — |
| IMPS-115 | In the case of FR-095, the Leader Page shall draw the SVG on a canvas. | FR-095 | ADR-33, R-025 |
| IMPS-116 | When the Leader Page has drawn the SVG on the canvas, the Leader Page shall make the PNG of FR-095 as an image file. | FR-095 | ADR-33, R-025 |
| IMPS-117 | When the Leader Page has made the PNG image file, the Leader Page shall place the PNG image file as one image Element. | FR-095 | ADR-33, R-025 |
| IMPS-118 | The Board Server shall check the PNG image file of FR-095 as FR-083 says. | FR-083, FR-095 | ADR-33, R-025 |
| IMPS-119 | In the case of FR-483, the Job shall fail with `MermaidUnsupported` (422). | FR-483 | ADR-33, R-025 |
| IMPS-120 | When the Board Server receives `POST /v1/boards/<id>/edit` with a valid list of changes (5.10.2), the Board Server shall add an `edit` Job. | FR-484 | — |
| IMPS-121 | When an `edit` Job ends, the Board Server shall reply 200 with the values of FR-484. | FR-484 | — |
| IMPS-122 | In the case of FR-485, the Board Server shall reply 503 `NoPage`. | FR-485 | — |
| IMPS-123 | In the case of FR-486, the Board Server shall reply 400 `InvalidChanges` (`index`, `field`). | FR-486 | — |
| IMPS-124 | In the case of FR-487, the Board Server shall reply 409 `UnknownItem` with the IDs. | FR-487 | — |
| IMPS-125 | In the case of FR-488, the Board Server shall reply 409 `ItemBusy`. | FR-488 | — |
| IMPS-126 | In the case of FR-486, FR-487, or FR-488, the Board Server shall add no Job. | FR-486, FR-487, FR-488 | — |
| IMPS-127 | When the Leader Page gets an `edit` Job, the Leader Page shall change each listed Element with `newElementWith`. | FR-484 | — |
| IMPS-128 | When the `text` of an Element of an `edit` Job changes, the Leader Page shall measure the text again (fonts as IMPS-34). | FR-484 | — |
| IMPS-129 | The Leader Page shall meet FR-491. | FR-491 | — |
| IMPS-130 | The Leader Page shall meet FR-492. | FR-492 | — |
| IMPS-131 | The Leader Page shall meet FR-493. | FR-493 | — |
| IMPS-132 | When an `edit` Job ends, the Board Server shall take from the result only the Elements of FR-099. | FR-099 | — |
| IMPS-133 | When an `edit` Job ends, the Board Server shall ignore every other Element of the result. | FR-099 | — |
| IMPS-134 | The mark of an Element shall stay as the mark was (FR-495). | FR-495 | — |
| IMPS-135 | When the Board Server receives `POST /v1/boards/<id>/delete-items`, the Board Server, not a Page, shall delete the Items of FR-100 (`isDeleted: true`, `version` + 1, a new `versionNonce`, `updated` now). | FR-100, FR-932 | — |
| IMPS-136 | When the Board Server deletes Items, the Board Server shall remove the deleted IDs from the bindings of other Elements. | FR-100 | — |
| IMPS-137 | When the Board Server has deleted the Items of a `delete` and has removed the deleted IDs from the bindings, the Board Server shall send the changed Elements to every Page. | FR-497 | — |
| IMPS-138 | When the Board Server has sent the changed Elements of a `delete` to every Page, the Board Server shall reply 200 with `opId`, `ids`, and `deletedCount`. | FR-498 | — |
| IMPS-139 | In the case of FR-499, the Board Server shall reply 409 `UnknownItem`. | FR-499 | — |
| IMPS-140 | In the case of FR-501, the Board Server shall reply 409 `ItemBusy`. | FR-501 | — |
| IMPS-141 | The Board Server shall meet FR-503. | FR-503 | — |
| IMPS-142 | In the case of FR-101, the Board Server shall reply 409 `PermissionNeeded` with `itemsToDeleteCount`. | FR-101 | R-016 (2026-10-31), R-205 |
| IMPS-143 | When the Board Server applies an Operation to the Board, the Board Server shall first write a Snapshot file `snapshots/<opId>.json` (5.4) with the whole Board as the Board is before the Operation, and the list of Elements that the Operation changes with the new `version` of each Element. | FR-102 | — |
| IMPS-144 | The Board Server shall remove the Snapshot files of Operations older than the last `undoDepth` Operations. | FR-505 | — |
| IMPS-145 | When the Board Server receives `POST /v1/boards/<id>/undo`, the Board Server shall meet FR-103 with the states of the Snapshot, with `version` = current `version` + 1 and a new `versionNonce`. An Element that comes back keeps the `updated` of the Element from the Snapshot; an Element that the Operation added gets `updated` now. | FR-103, FR-933 | ADR-34 |
| IMPS-146 | When the Board Server receives `POST /v1/boards/<id>/undo` and has taken back the last Operation, the Board Server shall send the Elements of the Operation to every Page. | FR-507 | ADR-34 |
| IMPS-147 | When the Board Server receives `POST /v1/boards/<id>/undo` and has taken back the last Operation, the Board Server shall remove the Operation and the Snapshot file of the Operation. | FR-103, FR-505 | ADR-34 |
| IMPS-148 | When the Board Server has removed the Operation and the Snapshot file of an `undo`, the Board Server shall reply 200 with `opId`, `opKind`, and `restoredCount` (the number of FR-509). | FR-509 | ADR-34 |
| IMPS-149 | In the case of FR-510, the Board Server shall reply 409 `NothingToUndo`. | FR-510 | ADR-34 |
| IMPS-150 | In the case of FR-104, the Board Server shall reply 409 `UndoConflict` with the IDs of the changed Elements. | FR-104 | ADR-35 |
| IMPS-151 | When the Board Server starts, the Board Server shall read the Snapshot files. | FR-513 | R-023 |
| IMPS-152 | When the Board Server starts and has read the Snapshot files, the Board Server shall keep the Operations of the Snapshot files for `undo`. | FR-513 | R-023 |
| IMPS-153 | When the Board Server starts, the Board Server shall give the next Operation the next `opId` (the largest `opId` + 1, counting the opIds of undone Operations, which `snapshots/last-op-id.json` keeps). | FR-515 | R-023 |
| IMPS-154 | The Board Server shall give the file of FR-516 the name `<name>.broken-<ms>`. | FR-516 | R-023 |
| IMPS-155 | If the Board Server cannot write the Snapshot file of a `draw`, `edit`, or `mermaid` Job, then the Page that wrote the Elements shall take the Elements off again (as IMPS-55). | FR-106 | ADR-36 |
| IMPS-156 | In the case of FR-517, the Board Server shall end the Operation with 500 `SnapshotFailed`. | FR-517 | ADR-36 |
| IMPS-157 | Each Item of `GET /v1/boards/<id>/board` shall also have the fields of FR-108. | FR-108 | ADR-37 |
| IMPS-158 | When a command of FR-109 runs, `client.js` shall post the input to the Control API by 5.10.5: `draw`, `mermaid`, and `edit` post the text of FR-934, and `delete` and `undo` post the arguments. | FR-109, FR-934 | — |
| IMPS-159 | When a command of FR-109 ends, `client.js` shall exit with code 0 for HTTP 2xx and with code 1 otherwise. | FR-109, FR-935 | — |
| IMPS-160 | In the case of FR-519, `client.js` shall print `InvalidJson`. | FR-519 | — |
| IMPS-161 | When `client.js` has printed `InvalidJson`, `client.js` shall exit with code 1. | FR-520 | — |
| IMPS-162 | When the Leader Page gets a `mermaid` Job, the Leader Page shall load the fonts of the Board (Excalifont, and Xiaolai for Chinese and Japanese characters) for the characters of the source. | FR-470 | ADR-38 |
| IMPS-163 | Before calling the converter for a `mermaid` Job, the Leader Page shall load `MERMAID_MEASURE_FONT` (Excalifont, font 5) for the characters of the source. The converter measures labels with `Excalifont, Xiaolai, sans-serif` independently of the display font. | FR-470 | ADR-38 |
| IMPS-164 | The Leader Page shall meet FR-522. | FR-522 | ADR-38 |
| IMPS-165 | The Leader Page shall meet FR-116 and FR-936. | FR-116, FR-936 | R-027 |
| IMPS-166 | When the Leader Page takes a Screenshot of one Item, the Leader Page shall load the fonts of the texts. | FR-403 | ADR-40 |
| IMPS-167 | Each arrow and line Item of `GET /v1/boards/<id>/board` shall have the field `points` of FR-119. | FR-119 | ADR-41 |
| IMPS-168 | The `width` and `height` of each arrow and line Item of `GET /v1/boards/<id>/board` shall hold the size of FR-530. | FR-530 | ADR-41 |
| IMPS-169 | The Leader Page shall set `width` and `height` of a new arrow or line of a `draw` Job from the points of the new arrow or line. | FR-530 | ADR-41 |
| IMPS-170 | When `write_answer` has `at`, the reply shall have `requestedPoint` (the asked place, rounded) and `isShiftedToFreeSpace` (true when an Item covered the asked place and the Answer went lower, FR-029). | FR-120 | ADR-42 |
| IMPS-171 | The Leader Page shall apply the `scale` of FR-123 (default 1) to the size of IMPS-39. | FR-123 | R-032 |
| IMPS-172 | In the case of FR-534, the Board Server shall reply 400 `InvalidScale`. | FR-534 | R-032 |
| IMPS-173 | The Skill shall hold the rule of FR-124 in `SKILL.md`. | FR-124 | R-031 |
| IMPS-174 | In the case of FR-540, the tool shall return the error `NoServer`. | FR-540 | — |
| IMPS-175 | The MCP Server shall find the port of the Control API by the order of FR-130. | FR-130 | — |
| IMPS-176 | The MCP Server shall find the PNG of a Screenshot by the `path` in the reply of `POST /v1/boards/<id>/screenshot`. For a reply with the picture, the MCP Server removes the PNG file after the read; for `replyForm: "path"`, the PNG file stays. | FR-405 | — |
| IMPS-177 | The MCP Server shall meet FR-133 before the MCP Server sends the text to the Control API. | FR-133 | — |
| IMPS-178 | The MCP Server shall make the Skeletons of the table of FR-134. | FR-134 | — |
| IMPS-179 | When the MCP Server has made the Skeletons of a table, the MCP Server shall post the Skeletons as one `POST /v1/boards/<id>/draw {elements, isTable: true, at?}`. | FR-134 | — |
| IMPS-180 | When the MCP Server has posted the Skeletons of a table, the MCP Server shall reply with the line of `draw_table` in 5.11.2. | FR-544 | — |
| IMPS-181 | In the case of FR-135, the MCP Server shall return `InvalidSource` with the reason. | FR-135 | — |
| IMPS-182 | In the case of FR-135, the MCP Server shall post nothing. | FR-135 | — |
| IMPS-183 | The table builder (`table.js`) and the table grid (`table-grid.js`) shall be pure: the same input gives the same output. | FR-134 | — |
| IMPS-184 | When the `file` of FR-137 is not an absolute path, the MCP Server shall return `InvalidArguments` with `next: pass the absolute path of the file`. | FR-137 | ADR-44 |
| IMPS-185 | The MCP Server shall apply FR-138 with `stripStyles` before sending the source. `stripStyles` shall count a removed class once by its literal identifier when no reference to that identifier survives. | FR-138, FR-549, FR-550 | Owner decision |
| IMPS-186 | In the case of FR-139, the MCP Server shall return `InvalidSource`. | FR-139 | — |
| IMPS-187 | In the case of FR-139, the MCP Server shall post nothing. | FR-139 | — |
| IMPS-188 | When the Control API replies with an error (5.7), the MCP Server shall return the tool result of FR-140 with `isError: true` and the error code. | FR-140 | — |
| IMPS-189 | In the case of FR-141, the MCP Server shall return `InvalidArguments` as a tool result with `isError: true` (not a JSON-RPC error). | FR-141 | — |
| IMPS-190 | The MCP Server shall take the Board Tokens of FR-149 from the replies of `POST /v1/boards/<id>/open`. The replacement is a second guard, as EventSink does (B-3). | FR-149 | — |
| IMPS-191 | The MCP Server shall pass the Board URL of FR-150 to the OS opener as one argument (`spawn` without a shell). | FR-150 | — |
| IMPS-192 | The Skill shall hold the rule of FR-151 in `SKILL.md`. | FR-151 | — |
| IMPS-193 | The skill `talk-on-board` shall name no CLI command. | FR-151 | — |
| IMPS-780 | The MCP Server shall use one `next:` line for `JobTimeout` from the Board Server or a Control API timeout, advising the Agent to ask the Person to bring the Board tab to the front, call `read_status`, check the Board, try once more only if the queue is empty and the result is missing, and ask the Person to reload the Page if the retry times out. | FR-1289 | Owner decision |
| IMPS-194 | The CLI and the MCP Server shall choose the fields with one `brief.js`. | FR-152 | R-033 |
| IMPS-195 | The Page shall make the QR code with `qrcode-generator` 2.0.4 (MIT), loaded from the Board Server with a pinned version in the import map like Excalidraw and Mermaid. | FR-154 | R-038, R-325 |
| IMPS-196 | The Board API shall serve the CA certificate of FR-560 at `GET /ca.crt` (in DER form, `application/x-x509-ca-cert`, as an attachment). | FR-560 | — |
| IMPS-197 | In the case of FR-561, the Board API shall reply 404 to `GET /ca.crt`. | FR-561 | — |
| IMPS-200 | The Board Server shall count as a touch of FR-159: a Control API request of the Board that changes the Board (Operations, `answer`, `open`), a Page that opens the event stream of the Page, and `POST /api/activity`, `/api/elements`, `/api/files`, `/api/send`, or `/api/auto-send` of the Board. Reads (`GET`, `read_messages`, `read_status`, `read_board`, `take_screenshot`), `POST /v1/boards/<id>/activity` (`show_activity`, and the activities which the AgentActivityStateMachine posts), and watch streams are no touch. | FR-159 | R-039, R-216 |
| IMPS-773 | Where idle unload is on, the Board Server shall first start the WarnTimer and IdleTimer when it starts the Loaded Board session. | FR-159, FR-689 | Owner decision |
| IMPS-774 | If an idle unload request comes from a session other than the current Loaded Board session, the Host shall ignore the request. | FR-159 | Owner decision |
| IMPS-201 | The Page shall post `/api/activity` on a key, pointer, paste, drop, or wheel input, at most every 20 s (at once while the warning shows). Each touch of a Board starts the time of the Board again. The MCP Server passes `GRWB_IDLE_UNLOAD_MIN` to `board.js start`. | FR-159 | R-039, R-216 |
| IMPS-202 | When the Board Server sends the Event `BoardUnloadScheduled` of FR-160, the Board Server shall also send the SSE event `unloadScheduled` (`{unloadAtMs}`) to every Page of the Board. | FR-160, FR-568 | — |
| IMPS-203 | While the warning of FR-568 shows, `streamOpened` shall have the stop time as `unloadAtMs`; without a warning, `streamOpened` has no `unloadAtMs` (OMPV). | FR-568 | R-302 |
| IMPS-592 | When the idle time of a Board is over and the Board has not changed since the newest copy in `unload-copies/` (the copy with the latest modified time), the Board Server shall give the path of the newest copy as `exportPath`. | FR-161, FR-162 | R-331 |
| IMPS-761 | When a copy of FR-161 would take the name of a file which `unload-copies/` already holds, the Board Server shall add `-2` to the name before `.json`, or the first of `-3`, `-4`, ... that no file holds. | FR-161 | R-333 |
| IMPS-762 | The Board Server shall count as a copy of FR-1252 only a file whose name has the form `<text>-YYYYMMDD-HHMM.json`, `<text>-YYYYMMDD-HHMM-<n>.json`, or `whiteboard-YYYYMMDD-HHMMSS.excalidraw`, shall delete the old copies before the check of IMPS-592, and shall leave a copy that it cannot delete for the next write or start, without stopping the start or the write. | FR-1252 | R-331 |
| IMPS-204 | When a touch ends the warning (FR-569), the Board Server shall send `unloadScheduled` with no `unloadAtMs`. | FR-569 | R-302 |
| IMPS-205 | The Skill shall hold the rule of FR-574 in `SKILL.md`. | FR-574 | R-039 |
| IMPS-206 | `streamOpened` shall have `lanLinks`: while LAN mode is on, one entry per LAN address that FR-859 offers, with `url` (the Board URL of the Board of the Page on `--lan-port`), `caUrl` (absent while the CA port does not serve, FR-941), `lanAddress`, `interfaceName`, `networkKind` (`wifi`, `wired`, `other`, `virtual`, from the name; the Page shows the text of the wording ID of the kind, 5.14), and `isRecommended` (the address that the default route uses; found with a UDP socket that only connects, so no packet goes out). The Japanese Windows interface name `\u30a4\u30fc\u30b5\u30cd\u30c3\u30c8` (Ethernet in katakana), alone or followed by a space and a number, gives `wired`. Virtual switch names such as `vEthernet (Default Switch)` give `virtual`. The names of VPN interfaces (`utun`, Tailscale, ZeroTier) give `other`, since the text of `virtual` is false for them. While LAN mode is off, `lanLinks` is an empty list (no LAN address serves). `streamOpened` shall also have `isLanMode`, true while LAN mode is on, also when FR-859 offers no address (IMPS-743). | FR-576 | NG-1, R-315, BOSS decision under R-302 (review N No 9), Owner decision |
| IMPS-731 | When LAN mode starts, and when LAN mode ends by FR-1238, the Board Server shall send `lanModeChanged {isLanMode, lanLinks}` on each open stream of a Page, with `isLanMode` and the `lanLinks` of IMPS-206 for the Board of the Page (after an end, `isLanMode: false` and an empty list). | FR-1224, FR-1234, FR-1239, FR-1241 | R-315, BOSS decision under R-302 (review N No 7, No 9) |
| IMPS-743 | The Page shall take the state of LAN mode from `isLanMode` of `streamOpened` and of `lanModeChanged`, never from the count of `lanLinks`: the dialog of FR-1149 while `isLanMode` is false, the button of FR-154 while `isLanMode` is true on the Page on the computer, and the dialog of FR-1242 while `isLanMode` is true and `lanLinks` is an empty list. | FR-154, FR-1149, FR-1241, FR-1242 | BOSS decision under R-302 (review N No 9) |
| IMPS-207 | In `lanLinks`, the recommended address shall come first, then the other addresses by kind. | FR-576 | NG-1 |
| IMPS-208 | While LAN mode is on and the CA exists, the Board Server shall answer on `--ca-port` only `GET` and `HEAD /ca.crt` (the CA certificate in DER form, `application/x-x509-ca-cert`); every other request gets 404. `caUrl` is `http://<LAN address>:<ca-port>/ca.crt`. | FR-577 | NG-3 |
| IMPS-209 | The Skill shall hold the rule of FR-178 in `SKILL.md`. | FR-178 | R-061 |
| IMPS-210 | The Skill shall hold the rule of FR-588 in `SKILL.md`. | FR-588 | R-061 |
| IMPS-211 | The Skill shall hold the rule of FR-589 in `SKILL.md`. | FR-589 | R-061 |
| IMPS-212 | The server instructions and the description of `close_board` shall also hold the rule of FR-178; the server instructions also hold the rules of FR-588 and FR-589. | FR-178, FR-588, FR-589 | R-061 |
| IMPS-213 | The MCP Server shall post the activity of FR-180 with `POST /v1/boards/<id>/activity`. | FR-180 | R-129, R-302 |
| IMPS-214 | When the Agent calls `read_messages` and the MCP Server has set the Signal `reading`, the MCP Server shall read the message. | FR-180 | R-129 |
| IMPS-215 | The Skill shall not tell the Agent to call `show_activity` with `reading` before `read_messages`. | FR-180 | R-129 |
| IMPS-216 | The table builder shall use `wrapCellText` of `table-grid.js` to split sentences and wrap each sentence before laying out the cell text. | FR-184, FR-1255 | R-204, Line breaking change |
| IMPS-217 | When the MCP Server runs `find_cell_at`, the MCP Server shall read the Board. | FR-603 | R-207 |
| IMPS-218 | The lookup shall be the pure function `locateCell(items, x, y)` of `table-grid.js`. | FR-603 | R-207 |
| IMPS-219 | The Board Server shall meet FR-186 with `wrapCellText` (IMPS-216). | FR-186 | ADR-015, R-208, R-247, R-252 |
| IMPS-220 | When the Board Server has wrapped each new text, the Leader Page shall measure each new text. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-221 | The Board Server shall take the sizes from the Job result. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-222 | The Board Server shall plan the growth of FR-610 with the pure function `planTableGrowth(elements, textBoxes, stamp)`. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-223 | When the Board Server has planned the growth, the Board Server shall apply the growth in the same Operation as the `edit`. | FR-612 | ADR-015, R-208, R-247, R-252 |
| IMPS-224 | When the Board Server has applied the growth, the Board Server shall send the growth to every Page, so one `undo_operation` takes the edit back. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-225 | `planTableGrowth` shall sort lines by the position of the lines, not by the ids of the lines. | FR-610 | ADR-015, R-208, R-247, R-252 |
| IMPS-226 | In the case of FR-618, the `edit` shall reply 409 `ItemBusy`. | FR-618 | — |
| IMPS-227 | In the case of FR-621, the Board Server shall reply 400 `InvalidRegion`. | FR-621 | — |
| IMPS-228 | In the case of FR-258, `read_board` shall fail with `InvalidPartNumber`. | FR-258 | — |
| IMPS-229 | The Board Server shall give the figure id of FR-260 to the Job. | FR-260 | — |
| IMPS-230 | Every Element of an Operation of FR-260 shall carry the figure id in `customData.grwbFigure`. | FR-260 | — |
| IMPS-231 | The Item field `figure` shall show the figure id in `customData.grwbFigure`. | FR-624 | — |
| IMPS-232 | The Board Server shall drop `customData.grwbFigure` and `customData.grwbMermaidKind` from any Element id that the Board Server first sees from a Page, so a pasted Item brings no figure id of another Board. A Job result stamps the Elements of the Job result after the drop. | FR-626 | — |
| IMPS-233 | When a Page sends an Element that the Board holds, the Board Server shall keep the `customData.grwbFigure` and `customData.grwbMermaidKind` of the Board, so a Page cannot tag a Person's Item. | FR-992 | — |
| IMPS-234 | In the case of FR-628, the Board Server shall reply 409 `UnknownFigure`. | FR-628 | — |
| IMPS-235 | For FR-305, the Board Server shall compare the Mermaid form of a figure with the form at the Baseline, with the pure function `figureForm` of `figure-form.js`. A line of a flowchart, class, state, or ER figure comes from the text of the boxes at both ends of a bound arrow or line, the label, the line style, and the heads, and the comparison takes the lines as a sorted set, so that a position means nothing. The Element id tells apart two boxes with one text, and a box with no text; a state start or end circle reads `[*]`. A sequence line comes from the nearest lifelines at both ends of an arrow, the label of the arrow, and dotted or solid, in order from top to bottom. | FR-305, FR-946, FR-947 | R-261 |
| IMPS-236 | The Board Server shall stamp `customData.grwbMermaidKind` with the kind (`flowchart`, `sequence`, `class`, `state`, `er`) at the `mermaid` Job, from the first word of the source after any front matter and directive; `classDiagram-v2` counts as `class`, and `stateDiagram-v2` counts as `state`. | FR-305, FR-948, FR-949 | R-261 |
| IMPS-237 | `figureForm` shall read `-x` and `-)` of a sequence figure as `->>`, because the converter draws `-x`, `-)`, and `->>` alike. | FR-305 | R-261 |
| IMPS-238 | The Board Server shall find the overlaps of FR-309 with `overlapsRegion` of `region.js` (FR-256). | FR-309, FR-950 | R-267, R-270 |
| IMPS-239 | The Skill shall hold the rule of FR-110 in `SKILL.md`. | FR-110 | — |
| IMPS-240 | The Skill shall hold the rule of FR-642 in `SKILL.md`. | FR-642 | — |
| IMPS-241 | The Skill shall hold the rule of FR-643 in `SKILL.md`. | FR-643 | — |
| IMPS-242 | The Skill shall hold the rule of FR-644 in `SKILL.md`. | FR-644 | — |
| IMPS-243 | The Skill shall hold the rule of FR-111 in `SKILL.md`. | FR-111 | — |
| IMPS-244 | The Skill shall hold the rule of FR-645 in `SKILL.md`. | FR-645 | — |
| IMPS-245 | The Skill shall hold the rule of FR-112 in `SKILL.md`. | FR-112 | — |
| IMPS-246 | The Skill shall hold the rule of FR-646 in `SKILL.md`. | FR-646 | — |
| IMPS-247 | The Skill shall hold the rule of FR-647 in `SKILL.md`. | FR-647 | — |
| IMPS-248 | The Skill shall hold the rules of FR-113 and FR-951 in `SKILL.md`. | FR-113, FR-951 | — |
| IMPS-249 | The Skill shall tell the Agent to read `PermissionNeeded`, `UnknownItem`, `ItemBusy`, `MermaidError`, and `MermaidUnsupported` (5.7). | FR-101, FR-487, FR-499, FR-488, FR-501, FR-479, FR-483 | — |
| IMPS-250 | The Skill shall tell the Agent to act on `PermissionNeeded`, `UnknownItem`, `ItemBusy`, `MermaidError`, and `MermaidUnsupported` as 5.10.6 says. | FR-101, FR-487, FR-499, FR-488, FR-501, FR-479, FR-483 | — |
| IMPS-692 | `planUndo` shall return the IDs of the Items that came back and the number of bound texts that came back with the shapes of the bound texts. | FR-1131, FR-1132 | R-302 |
| IMPS-693 | One table builder of `frame-builder.js` (ADR-52) shall make the Skeletons of a `draw_table` table and of a frame of the shape `table`; the input holds the rows, the column widths, the row heights, the header row, the emphasis of the first column, whether the builder draws the outer lines, and whether the cells of the first row merge. `table.js` shall call the table builder. | FR-134, FR-1133, FR-1139, FR-1161 | ADR-52 |
| IMPS-694 | The Board Server shall read the box of a table without outer lines (FR-1134) from the first and last points of the lines `PREFIX-h*` and `PREFIX-v*`, in `find_cell_at`, in the obstacles of 5.5, and in the growth of FR-186. | FR-1134 | R-302 |
| IMPS-695 | When FR-1135 triggers a move, the Leader Page shall search below the requested place using the boxes of all existing live Elements as obstacles, and return the asked point and the moved point with the Job result. | FR-1135, FR-1136 | ADR-009, R-302 |
| IMPS-696 | The table builder and Board Server cell edits shall use `text-wrap.js` through `wrapCellText` to apply the East Asian break rules. | FR-1137, FR-1138 | R-302, Line breaking change |
| IMPS-697 | The Leader Page shall set `fontFamily` 5 (Excalifont, `handDrawn`), 6 (Nunito, `normal`), or 8 (Comic Shanns, `code`) on each text of a Mermaid drawing, by `font` or by the default of FR-1142. | FR-1141, FR-1142 | R-302 |
| IMPS-698 | The MCP tool `arrange_figures` shall call `POST /v1/boards/<id>/arrange` with `{aspectRatio, figures?, gapPx?}`. The Board Server shall run one `edit` Operation: a block is a figure, or a run of free texts and Answers whose boxes lie within 600 px of each other; the blocks keep the reading order (top to bottom, then left to right); a row takes blocks from left to right and ends when the row would pass the width which `aspectRatio` gives for the total area of the blocks. | FR-1127, FR-1128 | R-302 |
| IMPS-699 | The check of an `edit` shall accept the bound text of a shape when the same `edit` moves the shape by the same `deltaXPx` and `deltaYPx`, and shall then drop the Change of the bound text before the Operation. | FR-1129 | R-302 |
| IMPS-700 | The MCP tool `scroll_view` shall call `POST /v1/boards/<id>/scroll` with `{focusId?, figure?, region?}`. The Board Server shall resolve the area as IMPS-43 does and send `scrollRequested {region}` to every Page of the Board. Each Page records receipt for FR-1268 and handles the requested scroll by FR-1143 and FR-1145. | FR-1143, FR-1144, FR-1145, FR-1268 | R-302 |
| IMPS-772 | The Page shall run one ScrollHoldStateMachine and ScrollHoldTimer for Person input and one for receipt of `scrollRequested` as specified in 4.4.17. | FR-250, FR-1145, FR-1268 | Task decision |
| IMPS-763 | While a move of the view of FR-107, FR-317, or FR-1143 runs on a Page, the Page shall check a new Answer, drawing, or Region against the view at the end of the move, and shall compute the next move from that view. | FR-107, FR-250, FR-1143 | SCN-599 (WebKit, run of 2026-12-26) |
| IMPS-766 | When the Leader Page has converted the Mermaid Skeletons, the Leader Page shall apply the Mermaid stroke roughness of 5.1 before placing the Elements. | FR-264, FR-1259 | Task decision |
| IMPS-792 | `MERMAID_OPTIONS` shall be frozen and supply `themeVariables: {fontSize: "20px"}`, `maxTextSize: 20000`, and `elbow: true`. The converter supplies `elbowed` and `fixedSegments` for elbow arrows and can return curves for edges such as self loops. | FR-470, FR-1260 | Owner decision |
| IMPS-793 | Before making Elements, the Leader Page shall set `link` to null on converted node Skeletons in `boardSkeleton`. | FR-093a, NFR-28 | Owner decision |
| IMPS-778 | The Leader Page shall plan a manual arrow route from the given points and origin, with `elbowed: false` and null `fixedSegments`, `startIsSpecial`, and `endIsSpecial` on conversion, and shall check each endpoint binding of an unrotated arrow against the final target box using its stored gap plus a tolerance of 0.5 px and rounding room of 1e-6 px. When an arrow with fixed segments follows a moved or resized box or receives a new route with `elbowed: true`, the Leader Page shall set `fixedSegments`, `startIsSpecial`, and `endIsSpecial` to null so Excalidraw can route it on the next change. | FR-117, FR-493, FR-1286, FR-1287 | Owner decision |
| IMPS-779 | When a rerouted arrow loses an endpoint binding and wins the version merge, the Board Server shall remove the reciprocal link in the same Operation if neither end remains bound to that box. | FR-1287 | Owner decision |

#### 5.12.8 Many Boards (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-251 | The Board API shall carry the Board ID in the addresses of a Board: `/b/<id>/api/...`. | FR-200 | R-210 |
| IMPS-252 | The Control API shall carry the Board ID in the addresses of a Board: `/v1/boards/<id>/...`. | FR-200 | R-210 |
| IMPS-253 | The Control API shall keep `/v1/status` and `/v1/boards` without an ID. | FR-200 | R-210 |
| IMPS-254 | The Board API shall keep the Page files `/app.js`, `/page/<name>.mjs`, `/vendor/<path>`, `/ca.crt`, and `/favicon.ico` at the root, because the Page files hold no Board data. | FR-200 | R-210, R-325 |
| IMPS-255 | In the case of FR-201, the Board Server shall reply 400 `InvalidBoardId`. | FR-201 | — |
| IMPS-256 | `board.js`, `setup.js --prepares-lan-mode`, and `server.js` shall each call `migrateIfNeeded(dataRoot)` before reading or writing any data file under the Data Root, so no process makes a new CA or a new Board first. Only `server.lock` comes earlier (IMPS-569). | FR-653 | R-210, R-212 |
| IMPS-609 | The signs of 0.7.x in a folder shall be a `token.txt` with a Board Token, a `board.json` with a list `elements`, a `baseline.json` with a list `items`, a `cert-info.json` with a number `notAfterMs`, a `ca.crt` which begins as a certificate in PEM form beside a `ca-key.pem`, and a `server.log` whose first line is an Event with `formatVersion` 1. A folder with two signs holds data of 0.7.x. | FR-653, FR-1056, FR-1059, FR-1067 | — |
| IMPS-625 | `setup.js --prepares-lan-mode` shall run only the first migration, and leave the data of FR-1059 for the next start of the Board Server. | FR-1059 | — |
| IMPS-581 | Before the migration, `setup.js --checks-lan-mode` shall read the LAN files of 0.7.x where the data of 0.7.x is, in `<Data Root>/board/` or directly in the Data Root. | FR-1031 | — |
| IMPS-582 | In the case of FR-1033, `board.js start` and `setup.js --prepares-lan-mode` shall print `ServerOutdated` when a Board Server of 0.7.x answers, and `PortInUse` when another program answers on the control port. The MCP Server passes the control port of the MCP Server to `setup.js --prepares-lan-mode`. | FR-1033 | — |
| IMPS-618 | For FR-1032 and FR-1065, the caller shall ask for the status on the control port of the call and on the control port which the `server.log` of 0.7.x names last. A Board Server of 0.7.x is a Board Server whose status has no `controlApiVersion`. | FR-1032, FR-1065 | — |
| IMPS-619 | In the case of FR-1033, `server.js` shall send `ServerFailed` with the reason `PortInUse` when another program answers on the control port, and `MigrationFailed` when a Board Server of 0.7.x answers. | FR-1033 | — |
| IMPS-620 | If `server.log` is a file of 0.7.x, or FR-1056 stops the start, then `server.js` shall write `ServerFailed` to the output, and not to `server.log`. | FR-663, FR-1056 | — |
| IMPS-257 | When the caller finds the data of FR-653 or of FR-1059, the caller shall take the lock file `<Data Root>/migration.lock` (holding `{pid, startedMs, processMark?}`, IMPS-613). | FR-653, FR-1059 | R-210, R-212 |
| IMPS-258 | When the caller has taken the lock, the caller shall build the Board Folder (`boards/default/` with the title "既定のボード", written with escapes in the code) and `lan/` from copies in the working folder `<Data Root>/.grwb-migrating/`. | FR-653 | R-210, R-212 |
| IMPS-647 | Before the caller writes another file into the working folder, the caller shall make the mark `made-by-gr-whiteboard` in the working folder. The caller also takes an empty working folder which has no mark. | FR-1085 | — |
| IMPS-646 | If the working folder has no mark and is not empty, then the caller shall leave the working folder unchanged and fail with `MigrationFailed`, with the text that the folder is not of the whiteboard. | FR-1085 | — |
| IMPS-610 | When the caller copies a file of 0.7.x, the caller shall read, write, and flush the bytes, and compare the size and the SHA-256 of the copy with the original. A copy that differs is a failed step (FR-663). | FR-653, FR-663 | — |
| IMPS-628 | The plugin shall copy and remove files and folders only with the functions of `file-tree.js`, which use the plain file calls of Node.js. On Windows, `fs.cpSync` and `fs.rmSync` of Node.js 24 end the process or do nothing, with no error, when a path has a letter outside ASCII. | FR-653, FR-712 | — |
| IMPS-611 | If a Board or an archived Board `default` exists before the first migration, then the caller shall give the Board of the data of 0.7.x the ID of FR-1060 and the title of FR-1061. | FR-653, FR-1060, FR-1061 | — |
| IMPS-627 | The title of FR-1061 shall be "0.7.x の続き (YYYY-MM-DD)", written with escapes in the code, with the local day of the last change of `board.json`. | FR-1061 | — |
| IMPS-623 | If another Board of the Data Root has the Board Token of the data of 0.7.x, then the caller shall leave the Board Token out of the copies, so the Board gets a new Board Token. | FR-1059, FR-1069 | — |
| IMPS-624 | In the case of FR-1059, the caller shall leave the CA and the certificate of the data of 0.7.x with the originals, and `lan/` unchanged. | FR-1059, FR-1063 | — |
| IMPS-259 | When the caller has built the Board Folder and `lan/`, the caller shall write the plan of the run into `.grwb-migrating/ready.json` (5.4). | FR-653 | R-210, R-212 |
| IMPS-260 | When the caller has written `.grwb-migrating/ready.json`, the caller shall rename `.grwb-migrating/boards/<id>` to `boards/<id>`, and `.grwb-migrating/lan` to `lan`. | FR-653 | R-210, R-212 |
| IMPS-261 | When the caller has renamed the copies into place, the caller shall rename `board/` to the folder name of FR-656, FR-1058, or FR-1062. | FR-656, FR-1058, FR-1062 | R-210, R-212 |
| IMPS-612 | For data directly in the Data Root, the caller shall move only the following names into the folder of IMPS-261, in the given order: `token.txt`, `board.json`, `baseline.json`, `files`, `snapshots`, `exports`, `ca.crt`, `ca-key.pem`, `cert.pem`, `key.pem`, `cert-info.json`, and a `server.log` of 0.7.x. Every other file stays. | FR-656, FR-1058, FR-1062 | — |
| IMPS-262 | When the caller has moved the originals into the folder of IMPS-261, the caller shall write `data-version.json`. | FR-653 | R-210, R-212 |
| IMPS-263 | When the caller has written `data-version.json`, the caller shall remove the content of the working folder by IMPS-645, and then the lock. A rest of the working folder which the caller cannot remove is no failure. | FR-653 | R-210, R-212 |
| IMPS-645 | The caller shall remove in the working folder only `ready.json`, `boards/`, `lan/`, and at last the mark, and then the empty working folder. With another file in the working folder, the mark and the working folder stay. | FR-653, FR-1085 | — |
| IMPS-264 | Another process that finds the lock of the first migration shall wait for `data-version.json`, at most 120 s, and take a stale lock over. A lock is stale when no other process with the `pid` runs, when the process with the `pid` started more than 2 s after `startedMs`, or when the lock holds no JSON for 2 s. Only when nobody can read the start time of the process, a `startedMs` before the start of the computer counts as stale. On Linux, `processMark` (the start ticks of the process and the boot ID) decides in place of the times. | FR-653 | R-210, R-212 |
| IMPS-649 | A lock file with a text shall count as a file of the user when the text does not begin with `{"pid":` and is no first part of `{"pid":`. An empty file and a file with only zero bytes are a rest of a lock. A file of the user is never stale. | FR-1097 | — |
| IMPS-650 | In the case of FR-1098, the process shall end at once, with `DataRootInUse` for `server.lock` and with `MigrationFailed` for `migration.lock`. | FR-1098 | — |
| IMPS-613 | A process shall make a lock file (`migration.lock`, `server.lock`, or `lan/setup.lock`) with the whole text in one step, as a hard link to a finished file. On a disk with no hard links, the process makes a new file with `wx`. | FR-653, FR-1020 | — |
| IMPS-614 | A process shall remove a stale lock only while the process holds the claim `<lock>.claim-<the first 16 hex characters of the SHA-256 of the lock text>`, and only while the lock has the same text. A claim is a lock file of the same form and follows the same rules. | FR-653, FR-1020 | — |
| IMPS-615 | If the process cannot remove a stale lock, or the Data Root takes no write, for 3 s, then the process shall end with an error which names the cause and the way out. The error is `DataRootInUse` for a stale `server.lock`, `Internal` for a Data Root which takes no write, `MigrationFailed` for `migration.lock`, and `LanSetupFailed` for `lan/setup.lock` (IMPS-740). | FR-665, FR-1021, FR-1243 | — |
| IMPS-265 | A cut with no `ready.json` shall start again from the data of 0.7.x. | FR-653 | R-210, R-212 |
| IMPS-266 | Except in the cases of IMPS-583, a cut with `ready.json` shall finish the renames that remain. | FR-653 | R-210, R-212 |
| IMPS-583 | A cut with `ready.json` shall start again from the data of 0.7.x, after the caller has taken back the earlier renames, while `board/` exists and the folder for the originals does not exist, while `board/` has two signs of 0.7.x, or, for data directly in the Data Root, while a `token.txt` or the first file of the plan lies in the Data Root. 0.7.x may have written after the cut. | FR-653 | — |
| IMPS-267 | If a step fails, then the caller shall take back the renames which stand, also the renames of an earlier run, the last one first. The caller stops at the first rename which the caller cannot take back. | FR-663 | R-210, R-212 |
| IMPS-648 | When the caller has taken back the renames, the caller shall remove an empty `boards/` only when the run made `boards/` (`isBoardsFolderMade` of the plan). | FR-663, FR-1085 | — |
| IMPS-268 | The caller shall meet FR-663. | FR-663 | R-210, R-212 |
| IMPS-269 | If a step fails and the caller has taken back every rename, then the caller shall remove the content of the working folder by IMPS-645. Otherwise `ready.json` stays for the next run. | FR-663 | R-210, R-212 |
| IMPS-584 | If a step fails, then the caller shall remove the lock. | FR-663 | — |
| IMPS-566 | When the caller makes the copies of IMPS-258, the caller shall write `baseline.json`, each Snapshot, and `cert-record.json` (IMPS-744) with the new keys of 5.13 and with `formatVersion` 2. | FR-1019 | R-297 |
| IMPS-567 | When the caller makes the copies of IMPS-258, the caller shall give the copy of the folder `exports/` the name `unload-copies/`. | FR-1019 | R-297 |
| IMPS-744 | When the caller makes the copies of IMPS-258, the caller shall give the copy of `cert-info.json` the name `cert-record.json`. | FR-1019 | R-325 |
| IMPS-270 | If a step fails and the caller has removed the lock, then the caller shall fail with `MigrationFailed`: `server.js` sends `ServerFailed` and exits with code 7, and `board.js` and `setup.js` print the code and exit with code 7. | FR-665, FR-953 | R-210, R-212 |
| IMPS-585 | In the case of FR-1035, the caller shall write `keptFolder` with the name of the folder into `data-version.json`. | FR-1035, FR-1036 | — |
| IMPS-621 | When the caller has moved the originals in the case of FR-1059, the caller shall write `keptFolder`, `importedBoards` with `{id, folder}` of the Board, and `lastImportId` into `data-version.json`. In the case of FR-1086, the caller writes only `lastImportId`. | FR-1064, FR-1087 | — |
| IMPS-667 | The caller shall write into `.grwb-migrating/ready.json` `hasForeignFiles` (files which 0.7.x did not write move with the originals) and `isCaKept` (the CA stays with the originals, because a folder `lan/` was there), so a later run still tells the text of FR-1108. | FR-1108 | — |
| IMPS-622 | If `importId` of `.grwb-migrating/ready.json` is the `lastImportId` of `data-version.json`, then the caller shall treat the import as complete. | FR-1059 | — |
| IMPS-626 | If a step of FR-1059 fails and the caller cannot take back a rename, then the caller shall fail with `MigrationFailed`, and `ready.json` stays for the next run. | FR-1065 | — |
| IMPS-586 | In the case of FR-1035 or FR-1064, the reply of `POST /v1/boards/<id>/open` shall have `keptFolder`. `open_board`, `create_board`, and `board.js start` give `keptFolder` in the reply of the same call. | FR-1035, FR-1064 | — |
| IMPS-587 | When a reply has held `keptFolder` or a text of the start of the Board Server, the Board Server shall write `data-version.json` with `formatVersion` 2, after an import `lastImportId`, and the texts of FR-1100 which no reply has held yet. | FR-1035, FR-1064, FR-1073 | — |
| IMPS-271 | The Board API shall meet FR-205 with a redirect (302) of `GET /`. | FR-205, FR-954 | — |
| IMPS-272 | When `rename_board` gets a `newBoardId`, the Board Server shall save the Board first, in the transition of `RenameRequested` (4.4.5). | FR-206 | ADR-013 |
| IMPS-273 | When the Board Server has saved the Board for the rename, the Board Server shall add the Board ID Redirect from the old ID to the new ID in the same transition (4.4.5) (a chain a to b to c keeps only a to c, and the Board Server drops a Board ID Redirect from the new ID). | FR-207 | ADR-013 |
| IMPS-274 | When the Board Server has added the Board ID Redirect, the Board Server shall rename the Board Folder in the same transition; a failed try waits for the FolderMoveRetryTimer (4.4.5). | FR-667 | ADR-013 |
| IMPS-275 | When the Board Server has renamed the Board Folder, the Board Server shall send the SSE event `boardIdChanged {newBoardId}` to the Pages of the Board in the transition of `FolderMoved` (4.4.5). | FR-671 | ADR-013 |
| IMPS-276 | When the Board Server has renamed the Board Folder, the Board Server shall send the line `BoardIdChanged {board, oldBoardId}` to the Watchers of the Board in the transition of `FolderMoved` (4.4.5). | FR-670 | ADR-013 |
| IMPS-643 | When the title of a Loaded Board changes, the Board Server shall send the stream event `titleChanged {title}` to every Page of the Board. After a change of the ID and of the title, the Board Server sends `boardIdChanged` first. | FR-202 | — |
| IMPS-277 | In the case of FR-675, the Board Server shall take the Board ID Redirect back. | FR-675 | ADR-013 |
| IMPS-278 | In the case of FR-676, the Board Server shall reply 500 `RenameFailed`. | FR-676 | ADR-013 |
| IMPS-279 | The Board API and the Control API shall meet FR-207; every Control API reply says `board` (the new ID) and `oldBoardId` (the old ID). | FR-207 | — |
| IMPS-280 | The Board API shall serve the Page of FR-677 at `GET /b/<old id>/`. The Page learns the new ID from `boardId` of `streamOpened` and replaces the URL of the Page as FR-671 says. | FR-677, FR-671 | — |
| IMPS-281 | In the case of FR-956, the Control API shall reply 404 `UnknownBoard`. | FR-956 | — |
| IMPS-282 | When the 30 days of a Board ID Redirect have ended, the Board Server shall remove the Board ID Redirect from `board-id-redirects.json` at the next start or the next rename. | FR-678 | — |
| IMPS-283 | In the case of FR-680, the Board Server shall reply 409 `BoardExists` with `id`, `title`, and `isArchived: true` for an archived Board. | FR-680 | — |
| IMPS-653 | When `create_board` gets the ID of an empty folder in `boards/`, the Board Server shall make the Board in the folder. | FR-1093 | — |
| IMPS-654 | In the case of FR-1096, the Board Server shall reply 409 `BoardExists` with `id` and `title`. | FR-1096 | — |
| IMPS-284 | The Skill shall hold the rule of FR-209 in `SKILL.md`. | FR-209 | — |
| IMPS-285 | The Skill shall hold the rule of FR-682 in `SKILL.md`. | FR-682 | — |
| IMPS-286 | The Skill shall hold the rule of FR-683 in `SKILL.md`. | FR-683 | — |
| IMPS-287 | The Skill shall hold the rule of FR-210 in `SKILL.md`. | FR-210 | — |
| IMPS-288 | The Skill shall hold the rule of FR-993 in `SKILL.md`. | FR-993 | — |
| IMPS-289 | In the case of FR-688, the load shall reply 500 `SaveFailed`. | FR-688 | R-254 |
| IMPS-290 | In the case of FR-690, `create_board` and `unarchive_board` shall reply 409 `TooManyBoards` with `storedCount`. | FR-690 | R-254 |
| IMPS-291 | A stream of an Unloaded Board shall reply 409 `BoardNotLoaded`. | FR-691 | R-237 |
| IMPS-294 | In the case of FR-704, `open_board` shall return 404 `UnknownBoard`. | FR-704 | H-02, R-241, R-245 |
| IMPS-295 | In the case of FR-705, `open_board` shall return 409 `BoardIsArchived`. | FR-705 | H-02, R-241, R-245 |
| IMPS-296 | When `delete_board` removes a Board, the Board Server shall first move the Board Folder to `.deleting/` (5.4). | FR-712 | — |
| IMPS-652 | When the Board Server starts, the Board Server shall remove in `.deleting/` only a folder whose name is a Board ID, `-`, and 13 digits, and which is empty or holds `meta.json`, `token.txt`, or `board.json`. | FR-712, FR-1085 | — |
| IMPS-668 | When the Board Server removes a folder in `.deleting/`, the Board Server shall remove `token.txt` after every other file, so the rest of a cut removal still meets IMPS-652. | FR-712, FR-1085 | — |
| IMPS-556 | In the case of FR-1004, the Control API shall reply 500 `FolderMoveFailed`. | FR-1004 | — |
| IMPS-558 | The Skill shall hold the rule of FR-1006 in `SKILL.md`. | FR-1006 | — |
| IMPS-559 | The Skill shall hold the rule of FR-1007 in `SKILL.md`. | FR-1007 | — |
| IMPS-297 | While `client.js watch --board <id> --watcher-name <name> --session <key>` runs, the client shall hold one stream `GET /v1/boards/<id>/watch?watcherName=<name>&session=<key>`. | FR-715 | — |
| IMPS-298 | The MCP Server shall make the random key `session` once per process and put the key in the `watch:` line. | FR-716 | — |
| IMPS-576 | In the case of FR-1026, the MCP Server shall reply `InvalidArguments`. The signs are a double quotation mark, U+201C to U+201F, a backtick, `$`, `%`, a control character, U+2028, and U+2029. | FR-1026 | — |
| IMPS-299 | The Board Server shall count a Watcher from the open of the stream to the end of the stream. When the Board Server matches a name of a Mention, the name of a Watcher in the grace of FR-230 still counts (FR-961). | FR-226, FR-961 | — |
| IMPS-300 | When a stream opens with a `session` that already holds a Watcher on the Board asked for by the same `watcherName` (without regard to case), also a Watcher in the 10 s of FR-230, the new stream shall get the name of the existing Watcher. | FR-718, FR-1028 | — |
| IMPS-301 | The new stream of IMPS-300 shall replace the existing Watcher. | FR-718 | — |
| IMPS-302 | When the new stream of IMPS-300 has replaced the existing Watcher, the old stream shall end with the last line of FR-719. | FR-719 | — |
| IMPS-303 | The Board Server shall meet FR-720. A name in the 10 s of FR-230 counts as in use when the Board Server looks for a free suffix. | FR-720, FR-1029 | — |
| IMPS-304 | The stream shall end with one of the last lines of FR-219. | FR-219 | — |
| IMPS-305 | When the stream has sent a last line, `client.js` shall meet FR-721. | FR-721 | — |
| IMPS-306 | If the stream breaks without a last line, then `watch` shall try to open the stream again for the 10 s of FR-723. | FR-723 | — |
| IMPS-307 | When the retries of IMPS-306 have ended, `watch` shall meet FR-723. | FR-723 | — |
| IMPS-308 | `watch` shall meet FR-724. | FR-724 | — |
| IMPS-579 | In the case of FR-1030, `client.js` shall take from `GET /v1/boards/<id>/sends?since=0` each Send after the last printed Send, up to the time of the new `WatchStarted`. A Send received both in that reply and on the new stream prints once, whichever copy arrives first. | FR-1030, FR-1125 | — |
| IMPS-580 | When a broken stream opens again, `client.js` shall leave the new `WatchStarted` out of the output. | FR-716 | — |
| IMPS-309 | When the Watcher names of a Board change, the Board Server shall send the SSE event `watchersChanged {count, names}` to the Pages of the Board. The list holds the names in the 10 s of FR-230 too. | FR-226, FR-229, FR-230 | — |
| IMPS-310 | `watchers` of `streamOpened` shall have the same fields as the SSE event `watchersChanged`. | FR-226, FR-229 | — |
| IMPS-578 | `watchers` and `watcherName` of a Control API reply shall hold only Watchers whose stream is open. | FR-726, FR-707 | — |
| IMPS-311 | The plugin shall ship `hooks/hooks.json` with a PostToolUse hook on `mcp__plugin_gr-whiteboard_board-control__open_board` and `..._create_board`, in exec form with `${CLAUDE_PLUGIN_ROOT}`, that gives the Agent `additionalContext`: start the Monitor now with the `watch:` line. The condition stands in IMPS-314 to IMPS-316. (unimplemented: OPI-6) | FR-222 | R-217, R-244 |
| IMPS-312 | In the case of FR-731, the hook shall give no context. | FR-731 | R-217, R-244 |
| IMPS-313 | The Skill shall hold the rule of FR-732 in `SKILL.md`. | FR-732 | R-217, R-244 |
| IMPS-314 | If a test shows that the hook reaches the Agent in at least one of the CLI and the desktop app, then the plugin shall ship the hook (R-244). (unimplemented: OPI-6) | FR-222 | R-217, R-244 |
| IMPS-315 | If a test shows that the hook reaches the Agent in at least one of the CLI and the desktop app, then the docs shall say where the hook works. (unimplemented: OPI-6) | FR-222 | R-217, R-244 |
| IMPS-316 | If the hook reaches neither the CLI nor the desktop app, then the plugin shall ship no hook, and the `watch:` line and `unreadSendCount=N` stay as the 2 layers. (unimplemented: OPI-6) | FR-222 | R-217, R-244 |
| IMPS-317 | BoardChangeRules shall take the Mention from the text with the pure function `parseMention`. | FR-223 | — |
| IMPS-318 | In the case of FR-739, the Board Server shall send the SSE event `mentionUnmatched {names}` to the Pages of the Board of the Send. | FR-739 | — |
| IMPS-319 | The Skill shall tell the Agent: a Send goes to every Watcher. | FR-225 | — |
| IMPS-320 | The Skill shall hold the rule of FR-740 in `SKILL.md`. | FR-740 | — |
| IMPS-321 | The Skill shall hold the rule of FR-741 in `SKILL.md`. | FR-741 | — |
| IMPS-322 | PageUi shall choose the Status mark with the pure function `statusMarkOf`. | FR-226 | — |
| IMPS-323 | The Board Server shall run one WatcherGraceTimer with the time of FR-230 for each Watcher which has left. The timer shall keep running through the synchronous save of an unload and shall be disposed of when the unload succeeds. After a failed save, its original deadline still applies. | FR-230, FR-1027 | — |
| IMPS-324 | The Board Server shall send `streamCloseAnnounced {reason}` to the Pages of a Board that the Board Server unloads, or stops with. `reason` is one of `stopped`, `idle`, `lru`, `request`, `archived`, `deleted`. | FR-226, FR-745 | — |
| IMPS-325 | The Page shall go on retrying once per 5 s on a Stopped Board. | FR-748 | R-254 |
| IMPS-326 | When the Page has got `streamCloseAnnounced` with `archived` or `deleted`, the Page shall show the notice of FR-745. | FR-745 | R-254 |
| IMPS-327 | When the Page has got `streamCloseAnnounced` with `archived` or `deleted`, the Page shall stop retrying. | FR-745 | R-254 |
| IMPS-328 | When the stream opens again, the Page shall send the Items made while stopped to the Board Server (`onHello`). | FR-964 | R-254 |
| IMPS-747 | Before the Page sends a new Element of the Person, the Page shall take the link, the marks of a Board, and the paste mark off the Element by the rules of FR-1046 and FR-1047 (`isUnclean`, `cleanedFieldsOf` of `change-sync.mjs`), so the scene shows what the Board holds. | FR-1046, FR-1047, FR-1245 | R-325 |
| IMPS-748 | When the stream opens again, the Page shall take each Element of IMPS-328 which the Board of `streamOpened` does not hold as a new Element of the Person (IMPS-747), also an Element which the Page showed as an Answer or a Claude Item before. | FR-964, FR-1244, FR-1245 | R-325 |
| IMPS-329 | The Skill shall hold the rule of FR-235 in `SKILL.md`. | FR-235 | — |
| IMPS-330 | The Skill shall hold the rule of FR-750 in `SKILL.md`. | FR-750 | — |
| IMPS-331 | The Skill shall hold the rule of FR-751 in `SKILL.md`. | FR-751 | — |
| IMPS-332 | The Board Server shall keep the `meta.json` and the Board Token of every stored Board in memory from the start of the Board Server. | FR-754 | — |
| IMPS-333 | The Board Server shall update the `meta.json` and the Board Token in memory in the same step as the file (ADR-021). | FR-754 | — |
| IMPS-334 | The Board API shall check the Board Token before the Board API looks at the state of a Board. | FR-754 | — |
| IMPS-335 | In the case of FR-754, the Board API shall reply 403 `InvalidToken` with the same status, headers, and body for every ID. | FR-754 | — |
| IMPS-336 | The Board Server shall keep the Sends of FR-240, with a running `seq` equal to the `sendCount` of the Send, in `<Board Folder>/sends.json`. | FR-240 | R-242 |
| IMPS-337 | `GET /v1/boards/<id>/sends?since=N` shall reply with every kept Send with `seq` above N, oldest first, and `expiredSendCount`, the number of the Sends above N that the file no longer holds. | FR-757, FR-759 | R-242 |
| IMPS-338 | `GET /v1/boards/<id>/sends?sentAtMs=N` shall reply with the Send whose `atMs` is N, or 404 `UnknownSend`. | FR-762, FR-966 | R-242 |
| IMPS-339 | `read_messages` shall read `<Board Folder>/sends.json`, not `server.log`. | FR-757 | R-242 |
| IMPS-340 | Every Control API reply under `/v1/boards/<id>/` shall have `sendCount` (the running count of Sends of the Board) and `board` (the current ID of the Board). | FR-221 | — |
| IMPS-656 | While a Send of the Board is unread by every session, every Control API reply under `/v1/boards/<id>/` shall have `unreadStartPoint` with `{seenCount, shownSeqs}`. Every Send above `seenCount` is unread, except the Sends in `shownSeqs`. | FR-727 | — |
| IMPS-657 | When a part of `read_messages` completes one or more Sends or tells a loss, the MCP Server shall send `POST /v1/boards/<id>/sends/shown` with its session key as `session`, `seqs` (the complete Sends) and, for the first part, `expiredSendCount` (the told loss). A failure of the request changes nothing in the reply of `read_messages`. | FR-1102, FR-1103, FR-1125 | — |
| IMPS-658 | If the body of `POST /v1/boards/<id>/sends/shown` has no `seqs` with a list of whole numbers of 0 or more, or an `expiredSendCount` which is no whole number of 0 or more, then the Board Server shall reply 400 `InvalidQuery`. For a body with valid counts, the Board Server shall reply 400 `InvalidSession` if a supplied `session` fails the validation of `activity`. | FR-1102, FR-1125 | — |
| IMPS-659 | The Board Server shall answer `POST /v1/boards/<id>/sends/shown` without a load of the Board and without a touch of the Board. | FR-1102, FR-159 | — |
| IMPS-660 | The Board Server shall keep in `sends.json` `isShown` with each Send, and `unshownExpiredCount`, the number of the Sends which left the file unread and whose loss no reply has told. A told loss lowers `unshownExpiredCount` by the told number. | FR-1102, FR-759 | — |
| IMPS-671 | The MCP Server shall keep in the session which parts of a read the replies have shown. Another set of unread Sends is another read with a new count of the parts. | FR-1102 | — |
| IMPS-603 | If the Board Server cannot open `sends.json` of an Unloaded Board, then the reply shall have no `sendCount` and shall have `isSendLogUnreadable: true` (OMPV). | FR-221 | R-302 |
| IMPS-604 | If `sends.json` of an Unloaded Board has a `formatVersion` above what the Board Server knows, then `sendCount` of the reply shall be 0. | FR-221 | — |
| IMPS-341 | `board.js status` shall take each link of FR-768 from `GET /v1/boards/<id>/url` (IMPS-440). | FR-768 | — |
| IMPS-342 | `GET /v1/status` shall have `controlApiVersion` (2 for 0.8.0). | FR-770 | — |
| IMPS-343 | Every tool that needs the Board Server shall check `controlApiVersion` first, in one shared step (`ensureServer`). | FR-770 | — |
| IMPS-344 | In the case of FR-770, the tool shall reply `ServerOutdated`. `close_board` is the exception (FR-967). | FR-770, FR-967 | — |
| IMPS-345 | Each reader of a data file shall meet FR-771. | FR-771 | — |
| IMPS-346 | In the case of FR-772, the Board Server shall reply 500 `UnsupportedDataVersion`. | FR-772 | — |
| IMPS-347 | In the case of FR-968, or when `data-version.json` exists and `migrateIfNeeded` cannot open `data-version.json`, `migrateIfNeeded` shall fail with `MigrationFailed`. | FR-968, FR-969 | — |
| IMPS-348 | In the case of FR-777, the tool shall reply 409 `BoardNotLoaded`. | FR-777 | R-255 |
| IMPS-536 | The Board Server shall keep in the Board Folder `<Data Root>/boards/<id>/` the files of 5.4, among the files `meta.json` `{formatVersion, id, title, createdMs, lastUsedMs, lineHeight?}` and `sends.json` (FR-240). | FR-203 | — |
| IMPS-537 | After an `import_svg`, the Board Server shall keep `svg-links.json` (IMPS-548) in the Board Folder. | FR-203 | — |
| IMPS-538 | The Board Server shall keep the Board ID Redirects of FR-207 in `<Data Root>/board-id-redirects.json`. | FR-203, FR-207 | — |
| IMPS-539 | `setup.js` shall keep the CA and the certificate in `<Data Root>/lan/`. | FR-203, FR-155 | — |
| IMPS-594 | `setup.js` shall give the older CA file of FR-1042 the name `<name>.broken-<ms>`. | FR-1042 | — |
| IMPS-595 | In the case of FR-1043, `setup.js` shall print the error `FileUnreadable` with the step `setup`. | FR-1043 | — |
| IMPS-738 | When `setup.js --prepares-lan-mode` has installed node-forge, `setup.js` shall take the lock file `<Data Root>/lan/setup.lock` (IMPS-613, IMPS-614) before `setup.js` reads or writes another file in `lan/`, and release the lock after the last write. | FR-155, FR-860, FR-1243 | BOSS decision under R-302 (review N No 1) |
| IMPS-739 | While another process holds `lan/setup.lock`, `setup.js --prepares-lan-mode` shall wait for the lock up to `setupLockWaitMs` (5.1), and then read what the other run made, so the second run makes no CA of its own. | FR-155, FR-1243 | BOSS decision under R-302 (review N No 1) |
| IMPS-740 | In the case of FR-1243 (another run holds the lock for `setupLockWaitMs`, an old lock which cannot be removed for 3 s, a file `lan/setup.lock` which the whiteboard did not make (IMPS-649), or a folder `lan/` which takes no write), `setup.js` shall print the failure with the step `setup`, the `errorCode` `LanSetupFailed`, and a `problemText` which names the cause and the way out (IMPS-615). | FR-1243 | BOSS decision under R-302 (review N No 1: the setup of LAN mode failed; the same form as `MigrationFailed` for `migration.lock`) |
| IMPS-741 | `setup.js --prepares-lan-mode` shall write each file in `lan/` through a temporary file with a name of its own (`<file>.<process id>-<random hex>.tmp`) and a rename, so two runs never write into one temporary file. | FR-155, FR-860 | BOSS decision under R-302 (review N No 1) |
| IMPS-553 | In the case of FR-998, `POST /v1/start-lan-mode` shall reply 409 `CertMissing`, and the Board Server sends `LanModeFailed` with reason `CertMissing`. | FR-998, FR-1228 | R-315 |
| IMPS-732 | The reply of `POST /v1/start-lan-mode` in `On` (FR-1222, FR-1226) shall be `{formatVersion, isLanMode: true, lanPort, caPort?, lanAddressCount}`; `caPort` stands only while `--ca-port` serves (FR-579). | FR-1222, FR-1226 | R-315 |
| IMPS-737 | In the case of FR-1227 with an error which is neither a missing certificate nor a port in use (a fault of the code), `POST /v1/start-lan-mode` shall reply 500 `Internal` with the `problemText` of FR-869, and the Board Server sends `LanModeFailed` with reason `Internal`; `debug.log` holds the code of the fault. | FR-1227, FR-1228 | BOSS decision under R-302 (review N No 10: one meaning per reason, OMPV) |
| IMPS-742 | The ServerCertEndTimer shall count from the entry into `On` to the `notAfter` of the server certificate which LAN mode uses, read from the certificate file at the start; a time above 2^31-1 ms runs on the clock of the runtime in parts of at most 2^31-1 ms, so `setTimeout` never ends at once. | FR-1238 | BOSS decision under R-302 (review N No 7) |
| IMPS-733 | In the case of FR-1227 with `--lan-port` in use, `POST /v1/start-lan-mode` shall reply 409 `PortInUse`, and the Board Server sends `LanModeFailed` with reason `PortInUse`. | FR-1227, FR-1228 | R-315 |
| IMPS-726 | In the case of FR-1219, when LAN mode starts (4.4.14), the Board Server shall add to the notices of IMPS-631 the text "From 2031 on, this certificate is deprecated: the CA of LAN mode (NIST IR 8547). LAN mode works until 2035-12-31; the board on this computer keeps working after that." The Board Server shall write the text neither into `untoldNotices` (the next start of LAN mode makes the text again) nor into a `BoardFileSetAside` Event (the text tells of no file). | FR-1219, FR-1073 | R-314, R-315 |
| IMPS-727 | In the case of FR-1216, the MCP Server shall run no `setup.js --prepares-lan-mode` and send no `POST /v1/start-lan-mode`, and shall add to the reply the line `notice: tell the user: "LAN mode ended after 2035-12-31: the certificate of LAN mode would use a key which NIST IR 8547 disallows from 2036. The board opened on this computer only."` | FR-1216, FR-1217, FR-1074 | R-314, R-315 |
| IMPS-734 | Before FR-1231, the MCP Server shall read `isLanMode` of `GET /v1/status`; while `isLanMode` is true, the MCP Server shall run no `setup.js --prepares-lan-mode` and send no `POST /v1/start-lan-mode`. | FR-1230, FR-1231 | R-315 |
| IMPS-735 | The Skill shall hold the rule of FR-1237 in `SKILL.md`. | FR-1237 | R-315 |
| IMPS-728 | In the case of FR-1215, `setup.js` shall print `tail` with the one text "LAN mode ended after 2035-12-31 (NIST IR 8547); nothing changed; the board works on this computer without LAN mode", and exit with code 1. | FR-1215 | R-314 |
| IMPS-729 | In the case of FR-1218, `POST /v1/start-lan-mode` shall reply 409 `CertMissing` with the `problemText` "LAN mode ended after 2035-12-31; the board works on this computer" (IMPS-553). | FR-1218 | R-314, R-315 |
| IMPS-730 | The time of FR-1214 to FR-1221 is the clock of the computer which runs the Board Server; the Page compares its own clock with copies of `certDeprecatedFrom` and `caNotAfter`, and the Board Server sends no new field. | FR-1214 to FR-1221 | R-314 (the Page runs on the same computer: FR-154) |
| IMPS-540 | `migrateIfNeeded` shall write `formatVersion` 2 into `<Data Root>/data-version.json`. | FR-203 | — |
| IMPS-549 | When a watch stream opens, the Control API shall write the line of FR-716 as the first line of the stream. | FR-716 | — |

#### 5.12.9 The Page (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-349 | Excalidraw 0.18.1 has no option for the left properties panel (UIOptions has only `canvasActions`, `tools`, `dockedSidebarBreakpoint`, `welcomeScreen`), so the Page shall leave the left properties panel open at the start, and fold and open the panel with one CSS class on `body` that hides `.excalidraw .App-menu__left`. The Page leaves out the phone layout (`excalidraw--mobile`), because the panel is at the bottom there. | FR-252, FR-780 | R-302 |
| IMPS-682 | The Page shall apply each change which does not come from an input of the Person on the Page (an Answer Job, a `draw`, `mermaid`, `edit`, or `import` Job result, and each change of the stream) with `captureUpdate: CaptureUpdateAction.NEVER` of Excalidraw 0.18.1, on the Leader Page and on every other Page. | FR-1126 | R-302 |
| IMPS-683 | The Page shall draw the Status mark and the connection as elements with `role="status"` and no `button` element, and handle the press of FR-1148 and FR-1149 on the same elements. | FR-1147, FR-1148, FR-1149 | R-302 |
| IMPS-684 | The Page shall keep the theme of the Person in the `localStorage` of the origin of the Board Server under the key `grwb-theme` (`light` or `dark`), and set the theme of Excalidraw from the key when the Page starts. | FR-1150 | R-302 |
| IMPS-685 | The Page shall show a notice after a Send only for FR-808, FR-1083, and FR-1110. | FR-1146 | R-302 |
| IMPS-350 | The Page shall add a `debugEvents` list of at most 50 events to the existing POST requests of the Page: scroll (with `isScrollDeferred` or `isScrolled`, each true or false), key count, Send, Job kind, Job duration, Job error code. | FR-287 | — |
| IMPS-351 | The Board Server shall take at most 50 events per request. | FR-287 | — |
| IMPS-352 | The Board Server shall keep only known event names and numbers. | FR-287 | — |
| IMPS-353 | The Board Server shall drop every part of the `debugEvents` list that the Board Server does not take or keep. | FR-287 | — |
| IMPS-354 | The Page shall add the `debugEvents` list only to the requests which the Page sends for another reason (IMPS-350). | FR-1000 | — |
| IMPS-355 | When a tool call has ended, the MCP Server shall post the tool name, result code, duration, and item count to `POST /v1/debug-log` without waiting for the reply, so only the Board Server writes the log. The route `POST /v1/debug-log` is no touch (FR-159). | FR-287 | — |
| IMPS-356 | The Page shall draw `screenshot` and `export` Jobs by one function that takes the area, the Item ids, and the scale. | FR-403, FR-275 | R-247 |
| IMPS-357 | The Page shall meet FR-787 with `exportingFrame` of Excalidraw 0.18.1 on a frame object that the Page never puts in the scene (ADR-019). | FR-787 | R-247 |
| IMPS-358 | The Page shall set `exportEmbedScene: false` and `exportWithDarkMode: false` by name. | FR-994, FR-995 | R-247 |
| IMPS-359 | The Page shall set `window.EXCALIDRAW_EXPORT_SOURCE` to the URL of FR-789 in a module that loads before Excalidraw. | FR-789 | R-247 |
| IMPS-749 | The Board API shall serve a file under `/vendor/` only when the path after `/vendor/` stands in the list `servedFiles` of `skills/debug-board-server/vendor-manifest.json` ([vendor-manifest.schema.json](schema/vendor-manifest.schema.json)), which `server.js` reads once at the start, and only from `<Data Root>/vendor/<manifest ID>/` of IMPS-754; for any other path under `/vendor/` the Board API shall reply 404 `UnknownRoute`, so no path from a URL reaches the disk (ADR-022). | FR-1246, NFR-011 | R-325, R-332 |
| IMPS-750 | The Board API shall send a file of IMPS-749 with the content type of its ending (`.mjs` and `.js`: `text/javascript`, `.css`: `text/css`, `.woff2`: `font/woff2`), the Content Security Policy of the Page, and `cache-control: public, max-age=31536000, immutable`, because the path of each copy holds the version of its package; the Page files of IMPS-254 keep `no-store`. | FR-1246, NFR-011 | R-325 |
| IMPS-751 | The Page shall set `window.EXCALIDRAW_ASSET_PATH` to `/vendor/packages/@excalidraw/excalidraw@0.18.1/dist/prod/` in a module that loads before Excalidraw, so Excalidraw takes its fonts from the Board Server. | FR-1246, NFR-24 | R-325 |
| IMPS-754 | When `server.js` starts, `server.js` shall read `skills/debug-board-server/vendor-manifest.json` (IMPS-764 when it cannot) and take as the manifest ID the first 16 hex digits of the SHA-256 of its bytes with each CRLF changed to LF, so a checkout with CRLF line ends gives the same manifest ID. If the folder `<Data Root>/vendor/<manifest ID>/` exists, the copies are ready; otherwise `server.js` shall start the fetch of IMPS-755 at once when it has opened its ports. At most one fetch runs at a time. | FR-1248, FR-1250 | R-332 |
| IMPS-755 | The fetch shall remove each folder `<Data Root>/vendor/.fetching-*`, write each file of `servedFiles` into `<Data Root>/vendor/.fetching-<manifest ID>/<path>`, and then rename the folder to `<Data Root>/vendor/<manifest ID>/`, so a fetch that stops in between leaves no folder that IMPS-754 counts as ready. After the rename, the fetch shall remove each other folder of `<Data Root>/vendor/` whose name is 16 hex digits or starts with `.fetching-`. | FR-1248, FR-1249, FR-1250 | R-332 |
| IMPS-756 | The fetch shall take a file with `esmShAddress` from that address of esm.sh and write the module as IMPS-752 writes it (each specifier through `aliases` to the relative path of its copy, and the start `` `https://esm.sh/ `` of a template literal as `` `${self.location.origin}/vendor/packages/ ``); the fetch shall take a file with `tarballPackage` from the tarball of that entry of `tarballs`, after the check of the whole tarball against its `integrity` (sha512), as the file `pathInTarball` of the tarball. The fetch shall send at most 8 requests at a time, a generic user agent, and no data of the user, wait at most 60 s for each reply, and send a request at most 3 times (again only after no reply or a 5xx status). | FR-1248 | R-332 |
| IMPS-757 | The fetch shall compare the SHA-256 of the bytes of each file, as the Board Server serves them (after the writing of IMPS-756), with `servedSha256` of the file in the list. A file that differs, a tarball that fails its `integrity`, or a request that fails after IMPS-756 shall end the fetch with the cause, and the fetch shall remove its folder `.fetching-<manifest ID>/`. | FR-1248, FR-1249 | R-332 |
| IMPS-758 | Where the environment variable `GRWB_VENDOR_COPIES_FOLDER` names a folder, the fetch shall read each file from `<folder>/<path>` (the form of `<Data Root>/vendor/<manifest ID>/`) in place of IMPS-756, and check the file by IMPS-757; the fetch may write a checked file as a hard link to the file of the folder. | FR-1251 | R-332 |
| IMPS-759 | While the copies are not ready, the Control API shall hold `POST /v1/boards/<id>/open` until the fetch ends, for at most 60 s; an open after a failed fetch starts a new fetch first. If the fetch fails, or does not end within the 60 s, then the reply shall be 503 `PageLibrariesUnavailable` with the cause, and a fetch that has not ended goes on. | FR-1249 | R-332 |
| IMPS-760 | While the copies are not ready, the Board API shall reply 503 `PageLibrariesUnavailable` with the cause to `GET /b/<id>/` and to `GET /vendor/<path>`, so the Page loads no module and sends no request to another host. | FR-1249, NFR-24 | R-332 |
| IMPS-764 | If `skills/debug-board-server/vendor-manifest.json` is missing, cannot be read, or holds no list `servedFiles`, then `board.js start` shall print `Internal` before it takes the lock of the Data Root or starts `server.js`, and `server.js` shall write `ServerFailed` with the reason `Internal` into `server.log` and end with the exit code 6 before it opens its ports. The problemText of both shall be `vendor-manifest.json of the plugin, the list of the libraries of the page, is missing or cannot be read (<error code or reason>); install the plugin again`, so the cause names the install of the plugin and not the data folder. | FR-001, FR-1248 | R-332 |
| IMPS-765 | If an error that no other rule of the start handles ends `server.js`, then `server.js` shall write `ServerFailed` with the reason `Internal` and the error in the problemText into `server.log` when the log is open, and to its output in any case, and end with the exit code 6, so `board.js start` reads the cause (IMPS-617 tells only the exit code when the log has no line). | FR-001, FR-1053 | R-325 |
| IMPS-360 | The Page shall take a drop in a capture-phase listener. | FR-791 | R-240 |
| IMPS-361 | When the Page takes a drop of FR-791, the Page shall add the Elements by the rules of FR-791 and FR-984 to FR-988, with the pure module `scene-import.mjs`. Any other drop goes on to Excalidraw. | FR-791, FR-984, FR-985, FR-986, FR-987, FR-988, FR-971 | R-240 |
| IMPS-362 | The Page shall hide the menu item Open with `UIOptions.canvasActions.loadScene: false`. | FR-792 | R-240 |
| IMPS-363 | The Page shall compare the scene with the `known` ids of the Page at each `collectChanges`. An id that `known` holds and the scene does not hold, with no deleted copy, is a vanished Element. An Element that a Board Server change removes leaves `known` first. | FR-793 | R-240 |
| IMPS-364 | The Page shall put the last copy of a vanished Element back into the scene. | FR-793 | R-240 |
| IMPS-365 | The Page shall add the event `vanished` with the count of vanished Elements to the debug list (IMPS-350). | FR-287 | R-240 |
| IMPS-366 | A capture-phase `paste` listener of the Page shall take the pasted text of FR-303. The listener also takes an Excalidraw JSON and a plain text above the Plain Text Paste Limit. Other pastes go on to Excalidraw. | FR-303, FR-972, FR-1008, FR-1010 | GW-24, R-248 |
| IMPS-367 | The Page shall count the size of the scene of FR-796 while the Page inflates the scene. | FR-796 | GW-24, R-248 |
| IMPS-368 | The Page shall read the scene of the pasted text with `loadFromBlob`. | FR-801 | GW-24, R-248 |
| IMPS-369 | When the Page has read the scene of a pasted text, the Page shall meet FR-985 and FR-986 with `withoutBoardMarks`. | FR-985, FR-986 | GW-24, R-248 |
| IMPS-370 | When the Page has removed the Board marks and the refused files, the Page shall add the Elements through one synthetic Excalidraw paste with the focus on the Excalidraw container, and move the Elements to the center of the view, so the Elements get new ids and keep the bindings of the Elements. The Page sends nothing else and writes no file. | FR-801, FR-973 | GW-24, R-248 |
| IMPS-560 | The Page shall count the characters of a pasted text before Excalidraw gets the paste, also while a text editor is open. | FR-1008, FR-1009 | R-296 |
| IMPS-561 | The Page shall clean an Excalidraw JSON by the rules of FR-985, FR-1011, and FR-1012 with the pure module `scene-import.mjs` before the Elements reach the scene. | FR-985, FR-1010, FR-1011, FR-1012 | R-296 |
| IMPS-371 | The Page shall pass `autoFocus: true` to Excalidraw. A paste on a fresh Page then needs no click first. | FR-304 | R-249 |
| IMPS-372 | When a dialog of the Page or the palette closes, or a Person closes a notice, the Page shall put the focus back on the Excalidraw container. | FR-974 | R-249 |
| IMPS-782 | The Page shall open each palette dialog with `showModal()` so that its fixed backdrop fills the window in the browser's top layer, including while the palette is fixed or transformed and in the phone layout. The dialog shall keep its Excalidraw DOM ancestor for the theme variables and the QR canvas rule. Only the content below the header shall scroll. | FR-1291, FR-1292 | Owner decision |
| IMPS-783 | The Page shall register a capture listener on the window for Escape while a palette dialog is open and remove it when the dialog closes. The listener shall consume Escape and use the dialog close action that restores the focus as in IMPS-372. | FR-1293, FR-974 | Owner decision |
| IMPS-373 | The UI text of the Page shall reside in `page/ui-text.json`, as rows `{id, text {en}}` with the wording IDs `TXT-n` (5.14, NDD Wording IDs). | FR-174 | R-251, R-302 |
| IMPS-374 | The Page shall read the UI text with no build step. | FR-174 | R-251 |
| IMPS-375 | When a wording ID in the code has no row in `page/ui-text.json`, or a row of `page/ui-text.json` has no wording ID in the code, a unit test shall fail. | FR-174 | R-251 |
| IMPS-376 | When the Person closes a text editor, the Page shall post the text of the text editor within 500 ms. | FR-806, FR-315 | R-267 |
| IMPS-377 | The Page shall take the line height of FR-320 from `streamOpened` and the event `lineHeightChanged {lineHeight}`, and set the line height before the text editor shows. | FR-320, FR-977 | R-269 |

#### 5.12.10 File tools (0.8.0)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-378 | Every read and write of a path that the Agent names shall be in the MCP Server, not in the Board Server (ADR-016). | FR-272 | — |
| IMPS-379 | In the case of FR-813, `save_excalidraw` shall refuse with `FileExists`. | FR-813 | R-223, R-235 |
| IMPS-380 | The content of the saved file shall come from `toExcalidrawFile` on the Board Server. | FR-273, FR-978 | R-223, R-235 |
| IMPS-381 | `load_excalidraw` shall add the Elements of FR-274 as one Operation on the Board Server. | FR-274, FR-979 | R-253 |
| IMPS-382 | The Board Server shall give each added Element of `load_excalidraw` a new layer `index`. | FR-980 | R-253 |
| IMPS-675 | When a Person pastes or drops a picture file on the Page, the Page shall leave the file to Excalidraw 0.18.1. Excalidraw makes a large picture smaller and refuses a file above 4 MB with the message "File is too big. Maximum allowed size is 4MB.". The Board Server counts encoded `dataURL` text for the limits of FR-083. For PNG and SVG imports, the Agent's tools also apply the 2 MiB input file limit of FR-272. | FR-083, FR-1078 | — |
| IMPS-383 | The Board Server shall leave out the Elements of FR-989 by the list `NEVER_IN_RESULT` of `operation-plans.js`, by a list of the known types, and by the file check of FR-083. | FR-989 | R-253 |
| IMPS-384 | The Board Server shall count the parts of IMPS-383 for the `droppedCount=N` of FR-821. | FR-821 | R-253 |
| IMPS-385 | In the case of FR-822, the Board Server shall reply 400 `InvalidSource`. | FR-822 | R-253 |
| IMPS-386 | The Board Server shall check the PNG signature of an `export` result, as for a shot. `export_svg` follows FR-297. | FR-827 | — |
| IMPS-387 | In the case of FR-829, `export_png` and `export_svg` shall refuse with `FileExists`. | FR-829 | — |
| IMPS-388 | In the case of FR-830, `export_png` and `export_svg` shall reply 503 `NoPage`. | FR-830 | — |
| IMPS-389 | `import_png {file, at?, board?}` shall check the PNG signature. | FR-832 | — |
| IMPS-390 | When `import_png` has checked the PNG signature, `import_png` shall post one `import` Job. | FR-832 | — |
| IMPS-391 | When `import_png` has posted the `import` Job, the Leader Page shall place the picture as the image Element of FR-832. | FR-832 | — |
| IMPS-392 | When `import_svg {file, at?, board?}` gets a valid `.svg` file, the MCP Server shall read the `.svg` file under FR-272. | FR-278 | R-257 |
| IMPS-393 | When the MCP Server has read the `.svg` file, the MCP Server shall compute the SHA-256 of the `.svg` file. | FR-278 | R-257 |
| IMPS-394 | When the MCP Server has computed the SHA-256, the MCP Server shall post the `.svg` file as one `import-image` request with `{mimeType: "image/svg+xml", dataUrl, at, originalSvgFile: {path, sha256, sizeBytes}}`. `originalSvgFile` stays on the Board Server. The Job to the Leader Page carries `mimeType`, `dataUrl`, `at`, and `figure`. | FR-278 | R-257 |
| IMPS-395 | The Leader Page shall take the size of the SVG with the pure function `svgSizeOf`. | FR-835 | R-257 |
| IMPS-396 | The Leader Page shall write the size as `width` and `height` on a copy of the SVG. | FR-278 | R-257 |
| IMPS-397 | When the Leader Page has written the size on the copy of the SVG, the Leader Page shall load the copy into an `Image` from a data URL. | FR-278 | R-257 |
| IMPS-398 | When the Leader Page has loaded the copy into the `Image`, the Leader Page shall draw the `Image` on a canvas with no background fill. | FR-278 | R-257 |
| IMPS-399 | When the Leader Page has drawn the `Image` on the canvas, the Leader Page shall make a PNG of at most 2000 px on the long side. | FR-278 | R-257 |
| IMPS-400 | When the Leader Page has made the PNG, the Leader Page shall place one image Element. | FR-278 | R-257 |
| IMPS-401 | The Board Server shall check the file as FR-083. | FR-278 | R-257 |
| IMPS-402 | The Board Server shall keep `dataUrl` only for the life of the Job. | FR-278 | R-257 |
| IMPS-403 | In the case of FR-279, the Job shall fail with `ImportUnsupported` (422). | FR-279, FR-843 | R-257 |
| IMPS-404 | The Board Server shall recompute the SHA-1 of the text of the PNG dataURL after a placed import. | FR-849 | — |
| IMPS-405 | If the file id of a reply to a placed import differs from the recomputed SHA-1, then the Board Server shall refuse the reply. | FR-849 | — |
| IMPS-406 | When `export_svg` runs, the Leader Page shall return the SVG of `exportToSvg`. | FR-826 | — |
| IMPS-704 | The Page shall make the SVG of `export_svg` with `exportToSvg` of Excalidraw 0.18.1 with `skipInliningFonts: true`, so the file names the font of each text and holds no font data. | FR-1015 | R-302 |
| IMPS-407 | When the Leader Page has returned the SVG, the MCP Server shall check the SVG (FR-297). | FR-297 | — |
| IMPS-408 | For each link in the reply, the MCP Server shall read the file at `path` again. | FR-849 | — |
| IMPS-409 | When the MCP Server has read the file of a link again, the MCP Server shall compare type, size (at most 2 MB), and SHA-256. | FR-849 | — |
| IMPS-410 | When type, size, and SHA-256 match, the MCP Server shall meet FR-849 with the pure function `swapSvgImages`. | FR-849 | — |
| IMPS-411 | `swapSvgImages` shall meet FR-284. | FR-284 | — |
| IMPS-412 | `swapSvgImages` shall meet FR-850. | FR-850 | — |
| IMPS-413 | When the Board Server loads a Board, the Board Server shall drop every link whose file id no Element holds. `delete_board` removes the links with the Board Folder. A copy of the image Element uses the same file id and so the same link. | FR-849 | — |
| IMPS-548 | When the file id of a reply to a placed import matches the recomputed SHA-1, the Board Server shall store `{fileId: {path, sha256, sizeBytes, createdMs}}` in `<Board Folder>/svg-links.json`. `path` is the real path that the MCP Server sent. | FR-849 | — |

#### 5.12.11 Saving

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-414 | The Board Server shall write the save of FR-040 to `board.json` through a temporary file. | FR-040, FR-996 | — |
| IMPS-415 | The Board Server shall write the save of FR-853 to `board.json` through a temporary file. | FR-853, FR-996 | — |
| IMPS-639 | If the save of a Board fails at a stop of the Board Server, then the Board Server shall try the save again, at most 3 tries in all, 100 ms apart. | FR-853, FR-1076 | — |
| IMPS-416 | The Board Server shall give the unreadable file of FR-041 the name `board.json.broken-<ms>`. | FR-041 | — |
| IMPS-417 | The Board Server shall meet FR-854. | FR-854 | — |
| IMPS-418 | The Board Server shall meet FR-855. | FR-855 | — |
| IMPS-631 | In the cases of FR-1071 and FR-1073, the reply of `POST /v1/boards/<id>/open` shall have `notices`, a list of at most 3 texts. The texts of the opened Board come first. The other texts come with the next open of any Board, with `board <id>: ` before a text of another Board. `board.js start` gives `notices` in the result. | FR-1071, FR-1073 | — |
| IMPS-632 | When the reply of the open has `notices`, the MCP Server shall add at the end of the reply of `open_board` or `create_board` the line `notice: tell the user: "<text>"` for each text. For a text of more than 200 characters, the line holds the first 200 characters and then the mark `...(+N)`. N is the number of the characters left out. | FR-1071, FR-1073 | — |
| IMPS-633 | The MCP Server shall leave the `notice:` lines out of the count of the Reply Limits of 5.1. | NFR-015 | — |
| IMPS-655 | In the case of FR-1100, the Board Server shall write the texts into `data-version.json` as `untoldNotices`, at most 20 texts. The Board Server writes when a new text comes, with the write of IMPS-587, and at the stop. | FR-1100 | — |
| IMPS-634 | If the content of an image file breaks the format of `files/<id>.json`, then the Board Server shall keep the image file under the name `files/<id>.json.broken-<ms>` and load the Board without the image. | FR-855, FR-1071 | — |
| IMPS-651 | If a file of FR-1090 does not begin with `{"formatVersion":`, with the former `{"v":` (5.13), or with a part of one of the two, then `server.js` shall rename the file to `<name>.set-aside-<ms>` before `server.js` opens the log. | FR-1090 | — |
| IMPS-672 | If `board.js start` or `server.js` cannot read a `server.log` of FR-1090 or cannot give the file another name after the migration, then `board.js start` (before `board.js start` starts `server.js`) and `server.js` shall leave the file unchanged and end with `Internal` and the text "server.log in the data folder cannot be read or renamed (<code>); nothing changed; close the program that holds it, then start again". `server.js` sends the text in `ServerFailed` and exits with code 6; `board.js start` exits with code 1. A `server.log` which the check of the migration cannot read ends the start before, by IMPS-674. | FR-1090 | — |
| IMPS-673 | When the migration has ended, `board.js start` shall give a `server.log` of FR-1090 the name of IMPS-651 and keep the text of FR-1091 for the user, before `board.js start` starts `server.js`. | FR-1090, FR-1091 | — |
| IMPS-674 | When a step of the migration cannot read a file, the text of `MigrationFailed` shall name the file, the cause, and the way out: "<name> is there but cannot be read (<code>); nothing changed; close the program that holds it, then start again". | FR-665, FR-1037 | — |
| IMPS-665 | In the case of FR-1106, the process which writes `data-version.json` first shall rename the file to `data-version.json.set-aside-<ms>` just before the write. A `data-version.json` is a file of the whiteboard when the file is empty, begins with `{"formatVersion":`, with the former `{"v":` (5.13), or with a part of one of the two, or holds JSON with a whole number `formatVersion` or former `v`. | FR-1106 | — |
| IMPS-666 | If the write after the rename of IMPS-665 fails, then the process shall give the file the name `data-version.json` back. | FR-1106, FR-663 | — |
| IMPS-588 | In the case of FR-1037, the Board Server shall reply 500 `FileUnreadable`, after 5 tries to open the file, 100 ms apart. | FR-1037 | — |
| IMPS-589 | If the Board Server cannot open a Snapshot file, then the Board Server shall load the Board without the Operation of the Snapshot file. | FR-516 | — |
| IMPS-590 | The Board Server shall give the separate file of FR-1040 the name `board.json.set-aside-<ms>`. | FR-1040 | — |
| IMPS-419 | The Board Server shall meet FR-991. | FR-991 | — |
| IMPS-630 | In the case of FR-1077, the Board Server shall drop deleted Elements until at most 75 % of each of the two limits is left. | FR-1077 | — |

#### 5.12.12 Access and safety

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-420 | The Board Server shall keep the Board Token of a Board in `<Board Folder>/token.txt`. | FR-045 | — |
| IMPS-636 | For FR-1069, the copied Board Folder shall be the Board Folder whose `meta.json` names another ID. When both or neither of the two name another ID, the copied Board Folder is the later one in the order of the IDs, with the archived Boards after the stored Boards. | FR-1069 | — |
| IMPS-637 | If the Board Server cannot write the new `token.txt` of FR-1069, then the Board Server shall reply 500 `FileUnreadable` to an open of the copied Board Folder. | FR-1069, FR-1037 | — |
| IMPS-593 | The Board Server and `setup.js` shall give `token.txt`, `ca-key.pem`, and `key.pem` the mode 0600, also a file of an earlier version. On Windows, the rights of the folder of the user count. | FR-1041 | — |
| IMPS-421 | In the case of FR-857 or FR-858, the Board Server shall reply 403 `InvalidToken`. | FR-857, FR-858 | — |
| IMPS-422 | In the case of FR-048, the Board API shall reply 403 `InvalidOrigin`. | FR-048 | — |
| IMPS-423 | The Board API shall refuse POSTs without `content-type: application/json` (415). | FR-048 | — |
| IMPS-424 | The Control API shall listen as FR-049 says. | FR-049 | — |
| IMPS-425 | In the case of FR-864, the Control API shall reply 403 `NotLocal`. | FR-864 | — |
| IMPS-426 | The Board Server shall give the content of `svg-links.json` only in the Control API reply of `export` with `format: "svg"`, for the file ids of the export. | FR-281 | — |
| IMPS-427 | The debug-board-server skill shall hold the rule of FR-870 in `SKILL.md`. | FR-870 | — |
| IMPS-428 | The Control API shall take an `import-image` body of at most 4 MB, an `excalidraw` body of at most 40 MB, and any other body of at most 1 MB. | FR-278, FR-274 | — |
| IMPS-552 | In the case of FR-997, the Board API shall reply 413 `TooLarge`. | FR-997 | — |
| IMPS-429 | The MCP Server shall meet FR-297. | FR-297 | R-257 |
| IMPS-430 | The MCP Server shall check the SVG of the Leader Page with the pure function `checkExportSvg` of `svg-swap.js` before any other step. | FR-297, FR-874 | R-257 |
| IMPS-431 | The MCP Server shall allow only the element names that `exportToSvg` writes (the list is in ADR-024). | FR-297, FR-874 | R-257 |
| IMPS-432 | The MCP Server shall refuse `script`, `foreignObject`, `iframe`, `object`, `embed`, any attribute that starts with `on`, any `href` other than `#id` or a `data:image/` URL (on `a`: also `http:`, `https:`, and `mailto:`), any `url()` in an attribute other than `#id`, and in a `style`, any `url()` other than `data:font/` and any `@import`. | FR-297, FR-874 | R-257 |
| IMPS-433 | The MCP Server shall meet FR-874. | FR-874 | R-257 |
| IMPS-434 | In the case of FR-875, the MCP Server shall reply `UnsafeExport`. | FR-875 | R-257 |
| IMPS-435 | While the Board Server is in the state `Stopping`, the Control API shall reply 503 `ServerStopping` to every request under `/v1/boards`. | FR-298 | — |
| IMPS-436 | In the case of FR-876, `GET /v1/status` shall have the `state` `Stopping` as long as the Board Server answers, also after the last save. No reply has the `state` `Stopped`. | FR-876 | — |
| IMPS-437 | While the Board Server is in the state `Stopping`, `ensureServer` shall wait for the process to exit, at most 5 s. | FR-694 | — |
| IMPS-438 | When the wait has ended, `ensureServer` shall start a new Board Server. | FR-694 | — |
| IMPS-635 | If the Board Server ends between the status request of `open_board` or `create_board` and the next request of the same call (`NoServer` or `ServerStopping`), then the MCP Server shall wait as IMPS-437 says, start a new Board Server, and send the request again, at most 3 tries in all. A reset of the connection of the request (`NetworkFailed`) counts as such an end only when the next status request finds no Board Server or the state `Stopping`; a status request that is reset too goes out again every 100 ms, at most 5 s (IMPS-437), and after the 5 s the call returns `NetworkFailed`. | FR-694 | R-325 |
| IMPS-439 | The Board Server shall end every watch stream before the Board Server closes the Control port. | FR-006 | — |
| IMPS-440 | `GET /v1/boards/<id>/url` (local only) shall reply with `url` and `lanUrls`. `GET /v1/boards/<id>/url` serves `board.js` only; the reply of `GET /v1/boards/<id>/url` never enters a tool result (FR-148). | FR-768, FR-859 | — |
| IMPS-441 | `GET /v1/boards/<id>/url` (local only) shall load nothing. | FR-768 | — |
| IMPS-546 | The Board Server shall write only fields from a fixed list: `formatVersion`, `atMs`, `component`, `event`, `board` (the Board ID), `tool`, `kind`, `errorCode`, `durationMs`, `toolItemCount`, `count`, `isScrollDeferred`, `isScrolled`, `where`, `errorName`, and `level` (5.6). `isScrollDeferred` and `isScrolled` hold only true or false (OKPN); a key without a value stays out of the line (OMPV). | FR-289 | R-302 |
| IMPS-600 | In the case of FR-1053, the line shall have `event` `ErrorCaught`, `component` `RunLoadedBoard`, `server`, or `BoardLifecycleStateMachine` (a fault of a step, 4.4.5), and the code or the class of the error as `errorCode`. The same timer error of one Board comes once in a row. | FR-1053, FR-869 | — |
| IMPS-601 | In the case of FR-1054, the line shall have the name of the state machine as `component`, the event as `event`, and `UnexpectedIn<State>` as `errorCode`. | FR-1054 | — |
| IMPS-550 | While the Board Server is in the state `Stopping`, the Board API shall reply 409 `BoardNotLoaded` to the stream and to every POST with the Board Token, so the Page keeps the changes of the Page. | FR-298 | — |

#### 5.12.13 What the Skills tell the Agent

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-442 | The Skill shall hold the rule of FR-050 in `SKILL.md`. | FR-050 | — |
| IMPS-444 | The Skill shall hold the rule of FR-051 in `SKILL.md`. | FR-051 | — |
| IMPS-445 | The Skill shall hold the rule of FR-052 in `SKILL.md`. | FR-052 | R-217, R-237 |
| IMPS-446 | The Skill shall hold the rule of FR-882 in `SKILL.md`. | FR-882 | R-217, R-237 |
| IMPS-608 | The Skill shall hold the rule of FR-1055 in `SKILL.md`. | FR-1055 | — |
| IMPS-638 | The Skill shall hold the rule of FR-1074 in `SKILL.md`. | FR-1074 | — |
| IMPS-551 | When a reply of `open_board` or `create_board` has the `watch:` line, the MCP Server shall write the line `next: Monitor ends within 30 min: rerun the watch line` after the `watch:` line. | FR-882 | — |
| IMPS-447 | The Skill shall hold the rule of FR-053 in `SKILL.md`. | FR-053 | — |
| IMPS-450 | The Skill shall hold the rule of FR-054 in `SKILL.md`. | FR-054 | — |
| IMPS-451 | The Skill shall hold the rule of FR-981 in `SKILL.md`. | FR-981 | — |
| IMPS-452 | The Skill shall hold the rule of FR-055 in `SKILL.md`. | FR-055 | — |
| IMPS-453 | The Skill shall hold the rule of FR-056 in `SKILL.md`. | FR-056 | — |
| IMPS-454 | The Skill shall hold the rule of FR-884 in `SKILL.md`. | FR-884 | — |
| IMPS-455 | The Skill shall hold the rule of FR-057 in `SKILL.md`. | FR-057 | — |
| IMPS-456 | The Skill shall hold the rule of FR-885 in `SKILL.md`. | FR-885 | — |
| IMPS-457 | The Skill shall hold the rule of FR-886 in `SKILL.md`. | FR-886 | — |
| IMPS-458 | The Skill shall hold the rule of FR-887 in `SKILL.md`. | FR-887 | — |
| IMPS-459 | The Skill shall hold the rule of FR-058 in `SKILL.md`. | FR-058 | — |
| IMPS-460 | The Skill shall hold the rule of FR-888 in `SKILL.md`. | FR-888 | — |
| IMPS-461 | In the case of FR-893, `client.js sent --board ID --sent-at-ms N` shall print `UnknownSend` with exit code 1. | FR-893 | R-011 |
| IMPS-462 | The Skill shall hold the rule of FR-255 in `SKILL.md`. | FR-255 | R-267 |
| IMPS-463 | The description of `write_answer` shall state the layout of FR-255. | FR-255 | R-267 |
| IMPS-464 | The SKILL.md of consult-on-board, talk-on-board (the rows on changing items) shall say: "Keep what the other person wrote: do not delete or move it. On an overlap, ask." | FR-268, FR-982 | — |
| IMPS-465 | The SKILL.md of consult-on-board (near the top of the talk rules) shall say: "In an urgent consultation, state in the first line what the person should do now." | FR-269 | — |
| IMPS-466 | The SKILL.md of five-whys (Checks) shall say: "When an answer comes, ask whether it is a fact or a guess; mark the box if it is a guess." | FR-270, FR-983 | — |
| IMPS-467 | The SKILL.md of five-whys (clean copy step 3) shall say: "Before reading both ways, run the Checks again on each root-cause box." | FR-271 | — |
| IMPS-468 | The Skill shall hold the rule of FR-277 in `SKILL.md`. | FR-277 | — |
| IMPS-469 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to read the box with `read_board`. | FR-277 | — |
| IMPS-470 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to pass the coordinates of the box as `region`. | FR-277 | — |
| IMPS-471 | When the Agent decides the area from a box the Person drew, the Skill shall tell the Agent to pass the id of the box in `excludedIds`. | FR-277 | — |
| IMPS-701 | The talk-on-board skill shall hold the rule of FR-1152 in `SKILL.md`. | FR-1152 | R-302 |
| IMPS-702 | The talk-on-board skill shall hold the rule of FR-1153 in `SKILL.md`. | FR-1153 | R-302 |
| IMPS-703 | The talk-on-board skill shall hold the rule of FR-1154 in `SKILL.md`. | FR-1154 | R-302 |
| IMPS-705 | The talk-on-board skill shall hold the rule of FR-1156 in `SKILL.md`. | FR-1156 | R-302 |
| IMPS-706 | The talk-on-board skill and each thinking skill shall hold the rule of FR-1157 in `SKILL.md`. | FR-1157 | R-302 |
| IMPS-707 | The talk-on-board skill and each thinking skill shall hold the rule of FR-1158 in `SKILL.md`. | FR-1158 | R-302 |
| IMPS-708 | The talk-on-board skill shall hold the rule of FR-1159 in `SKILL.md`. | FR-1159 | R-302 |
| IMPS-709 | The talk-on-board skill and each thinking skill shall hold the rule of FR-1160 in `SKILL.md`. | FR-1160 | R-302 |
| IMPS-710 | Each Japanese text of the Skills, of `frameworks.json`, and of `page/ui-text.json` shall use the Japanese labels of the glossary rows `flowchart`, `font`, and `framework`; a unit test shall find no rephrasing of the field `avoid` of the three rows in the files. The license files of the libraries in `skills/debug-board-server/vendor-licenses/` (APR-8) are no texts of the product and stay out of the search. | FR-1155 | R-302, R-325, R-332 |

#### 5.12.14 Thinking skills and FrameBuilder (0.7.16)

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-472 | Each thinking skill shall hold the rule of FR-321 in `SKILL.md`. | FR-321 | — |
| IMPS-473 | Each thinking skill shall hold the rule of FR-322 in `SKILL.md`. | FR-322 | — |
| IMPS-474 | The thinking skill shall hold the rule of FR-323 in `SKILL.md`. | FR-323 | — |
| IMPS-475 | Each thinking skill shall hold the rule of FR-324 in `SKILL.md`. | FR-324 | — |
| IMPS-476 | Each thinking skill shall hold the rule of FR-898 in `SKILL.md`. | FR-898 | — |
| IMPS-477 | Each thinking skill shall hold the rule of FR-325 in `SKILL.md`. | FR-325 | — |
| IMPS-478 | The consult-on-board skill shall hold the rule of FR-326 in `SKILL.md`. | FR-326 | — |
| IMPS-479 | The consult-on-board skill shall hold the rule of FR-327 in `SKILL.md`. | FR-327 | — |
| IMPS-480 | The consult-on-board skill shall hold the rule of FR-328 in `SKILL.md`. | FR-328 | — |
| IMPS-481 | The consult-on-board skill shall hold the rule of FR-329 in `SKILL.md`. | FR-329 | — |
| IMPS-482 | The consult-on-board skill shall hold the rule of FR-330 in `SKILL.md`. | FR-330 | — |
| IMPS-483 | The consult-on-board skill shall hold the rule of FR-331 in `SKILL.md`. | FR-331 | — |
| IMPS-484 | The consult-on-board skill shall hold the rule of FR-899 in `SKILL.md`. | FR-899 | — |
| IMPS-485 | The consult-on-board skill shall hold the rule of FR-332 in `SKILL.md`. | FR-332 | — |
| IMPS-486 | The consult-on-board skill shall hold the rule of FR-333 in `SKILL.md`. | FR-333 | — |
| IMPS-487 | The consult-on-board skill shall hold the rule of FR-900 in `SKILL.md`. | FR-900 | — |
| IMPS-488 | The consult-on-board skill shall hold the rule of FR-334 in `SKILL.md`. | FR-334 | — |
| IMPS-489 | The consult-on-board skill shall hold the rule of FR-335 in `SKILL.md`. | FR-335 | — |
| IMPS-490 | The consult-on-board skill shall hold the rule of FR-901 in `SKILL.md`. | FR-901 | — |
| IMPS-491 | The consult-on-board skill shall hold the rule of FR-336 in `SKILL.md`. | FR-336 | — |
| IMPS-492 | The consult-on-board skill shall hold the rule of FR-337 in `SKILL.md`. | FR-337 | — |
| IMPS-493 | The consult-on-board skill shall hold the rule of FR-338 in `SKILL.md`. | FR-338 | — |
| IMPS-494 | The consult-on-board skill shall hold the rule of FR-339 in `SKILL.md`. | FR-339 | — |
| IMPS-495 | The consult-on-board skill shall hold the rule of FR-902 in `SKILL.md`. | FR-902 | — |
| IMPS-496 | The consult-on-board skill shall hold the rule of FR-340 in `SKILL.md`. | FR-340 | — |
| IMPS-497 | The consult-on-board skill shall hold the rule of FR-341 in `SKILL.md`. | FR-341 | — |
| IMPS-498 | The consult-on-board skill shall hold the rule of FR-903 in `SKILL.md`. | FR-903 | — |
| IMPS-499 | The five-whys skill shall hold the rule of FR-352 in `SKILL.md`. | FR-352 | — |
| IMPS-500 | The five-whys skill shall hold the rule of FR-353 in `SKILL.md`. | FR-353 | — |
| IMPS-501 | The five-whys skill shall hold the rule of FR-354 in `SKILL.md`. | FR-354 | — |
| IMPS-502 | The five-whys skill shall hold the rule of FR-355 in `SKILL.md`. | FR-355 | — |
| IMPS-503 | The five-whys skill shall hold the rule of FR-356 in `SKILL.md`. | FR-356 | — |
| IMPS-504 | The five-whys skill shall hold the rule of FR-357 in `SKILL.md`. | FR-357 | — |
| IMPS-505 | The five-whys skill shall hold the rule of FR-358 in `SKILL.md`. | FR-358 | — |
| IMPS-506 | The five-whys skill shall hold the rule of FR-904 in `SKILL.md`. | FR-904 | — |
| IMPS-507 | The five-whys skill shall hold the rule of FR-359 in `SKILL.md`. | FR-359 | — |
| IMPS-508 | The five-whys skill shall hold the rule of FR-905 in `SKILL.md`. | FR-905 | — |
| IMPS-509 | The five-whys skill shall hold the rule of FR-360 in `SKILL.md`. | FR-360 | — |
| IMPS-510 | The four-forms skill shall hold the rule of FR-361 in `SKILL.md`. | FR-361 | — |
| IMPS-511 | The four-forms skill shall hold the rule of FR-362 in `SKILL.md`. | FR-362 | — |
| IMPS-512 | The four-forms skill shall hold the rule of FR-363 in `SKILL.md`. | FR-363 | — |
| IMPS-513 | The four-forms skill shall hold the rule of FR-364 in `SKILL.md`. | FR-364 | — |
| IMPS-514 | The four-forms skill shall hold the rule of FR-365 in `SKILL.md`. | FR-365 | — |
| IMPS-515 | The four-forms skill shall hold the rule of FR-906 in `SKILL.md`. | FR-906 | — |
| IMPS-516 | The four-forms skill shall hold the rule of FR-366 in `SKILL.md`. | FR-366 | — |
| IMPS-517 | The four-forms skill shall hold the rule of FR-907 in `SKILL.md`. | FR-907 | — |
| IMPS-518 | The four-forms skill shall hold the rule of FR-908 in `SKILL.md`. | FR-908 | — |
| IMPS-519 | The four-forms skill shall hold the rule of FR-367 in `SKILL.md`. | FR-367 | — |
| IMPS-520 | The four-forms skill shall hold the rule of FR-909 in `SKILL.md`. | FR-909 | — |
| IMPS-521 | The issue-driven skill shall hold the rule of FR-368 in `SKILL.md`. | FR-368 | — |
| IMPS-522 | The issue-driven skill shall hold the rule of FR-369 in `SKILL.md`. | FR-369 | — |
| IMPS-523 | The issue-driven skill shall hold the rule of FR-370 in `SKILL.md`. | FR-370 | — |
| IMPS-524 | The issue-driven skill shall hold the rule of FR-910 in `SKILL.md`. | FR-910 | — |
| IMPS-525 | The issue-driven skill shall hold the rule of FR-911 in `SKILL.md`. | FR-911 | — |
| IMPS-526 | The issue-driven skill shall hold the rule of FR-371 in `SKILL.md`. | FR-371 | — |
| IMPS-527 | The talk-on-board skill shall point the Agent to `references/context-saving.md`, which tells the Agent to read a large Board into a file and pick rows with a script, to let a worker write large data into a file, to keep `write_answer` to about 40 characters a line, and to settle many terms in a Markdown sheet of questions (0.7.15). | FR-121, FR-122 | — |
| IMPS-547 | The consult-on-board skill shall keep in `data/frameworks.json` `formatVersion` 2 and one entry per framework with `id`, `displayName {en, ja}`, `guide {en, ja}`, `origin`, `category`, `whenToUse`, `purposes`, and either `shape` with `frameParts`, `checks` (and `frameLayout` when the drawing needs sizes or emphasis) or `skill` for an entry that another skill runs, by `docs/schema/frameworks.schema.json`. Each text which the frame shows is a label `{en, ja}` (`en` always present, never empty); a Slot with no label is an empty object `{}` (OMPV). A canvas area has `x`, `y`, `widthGridUnits`, and `heightGridUnits`. The former keys `version`, `nameJa`, `summary`, `guideJa`, `cells`, `name`, `w`, and `h`, and the shape values `grid` and `contrast`, are gone (glossary 1.11, Rename History). | FR-326, FR-342, FR-1167 | R-302 |
| IMPS-711 | The MCP tool `draw_framework` shall read `frameworks.json` of the consult-on-board skill, build the Skeletons with the frame builder of `frame-builder.js` (the builder which `frame.js` also calls), and post the Skeletons as one `POST /v1/boards/<id>/draw {elements, isFramework: true, at?}`; the Board Server stamps each Element with `customData.grwbKind` `framework`. | FR-1161, FR-1162, FR-1163, FR-1116 | ADR-52 |
| IMPS-712 | A unit test shall check each of the 125 entries of `frameworks.json` against `docs/schema/frameworks.schema.json`, and shall check that the frame of each entry has outer lines exactly when the shape is `boxGrid`. | FR-1166, FR-1167 | R-302 |

#### 5.12.15 Memory

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-528 | The tracker shall remove deleted Items at the next check. | NFR-003 | — |
| IMPS-529 | The size of the tracker shall never be larger than the number of Text Items on the Board. | NFR-003 | — |

#### 5.12.16 Security

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-530 | The Control API shall give the Board URL only in the replies of `POST /v1/boards/<id>/open` and `GET /v1/boards/<id>/url` (local only). | NFR-005 | — |
| IMPS-531 | `load_excalidraw` (FR-274) shall clear `link` on each Element. | FR-819 | — |
| IMPS-532 | `import-image` (FR-278) shall make the one image Element. | FR-832, FR-278 | — |

#### 5.12.17 Versions

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-533 | The Board Server shall meet NFR-007 in `ServerStarted` and in `GET /v1/status`. | NFR-007 | — |
| IMPS-541 | Each component that writes a JSON data file of 5.4 shall write `formatVersion` into the file, except into `migration.lock` and `server.lock`. | NFR-006 | — |
| IMPS-542 | If a JSON data file of 5.4 has neither `formatVersion` nor the former key `v` (5.13), then the reader shall read the file as version 1. | NFR-006 | R-277 |
| IMPS-543 | The Control API shall write `formatVersion` 2 into every reply. | NFR-006 | — |
| IMPS-544 | If `cert-record.json` holds a `formatVersion` above 2, then `setup.js` shall print a failure with `errorCode` `UnsupportedDataVersion` (5.8). | FR-771 | — |
| IMPS-545 | If `cert-record.json` holds a `formatVersion` above 2, then `setup.js` shall leave `cert-record.json` unchanged. | FR-771 | — |
| IMPS-745 | When `setup.js --prepares-lan-mode` holds `lan/setup.lock`, and `lan/` holds `cert-info.json` and no `cert-record.json`, `setup.js` shall give `cert-info.json` the name `cert-record.json`. | FR-1019, FR-155 | R-325 |
| IMPS-746 | While a folder of LAN files holds `cert-info.json` and no `cert-record.json`, `setup.js` shall read `cert-info.json` in place of `cert-record.json` (IMPS-544, IMPS-545 included). | FR-1019, FR-155, FR-1031 | R-325 |
| IMPS-568 | The Board Server shall write `formatVersion` 2 into every Event and into every reply of the Board API. | NFR-006 | R-297 |
| IMPS-716 | The MCP Server shall send in `tools/list` each input schema of `mcp-tools.schema.json` without the keys `additionalProperties`, `$comment`, a `minLength` of 1, and a top-level `oneOf`, `anyOf`, `allOf`, or `not`, and shall check each call against the whole schema (FR-141). | NFR-018, FR-141 | R-302 |
| IMPS-713 | The Board Server shall write into every Event the `level` of the Event of 5.6, and into every line of `debug.log` the level `error` for a fault of the Board Server, `warn` for a failed request and for a `pageError` of a Page (IMPS-714), and `info` for every other line (R3 Logging); an Event which 5.6 does not list gets `error`, because the missing row is a fault. | NFR-006, FR-289 | R-302 |
| IMPS-714 | When a step of the Page fails, the Page shall add to `debugEvents` the event `pageError` with `where` (one of `texts`, `theme`, `sendElements`, `sendFiles`, `send`, `autoSend`, `jobResult`, `visibility`, `activity`, `paste`, `loadFonts`, `stream`) and `errorName` (the `name` of the Error, at most 40 letters), and never the message of the Error (FR-869). | FR-287, FR-869 | R-302 |
| IMPS-715 | `streamOpened` shall have `autoSendSettleMs`, the value of `--settle-ms`, and the Page shall show the time of Auto send in the texts of 5.14 from `autoSendSettleMs`. | FR-299, FR-174 | R-302 |
| IMPS-717 | The MCP Server shall check the rule of a top-level `oneOf`, `anyOf`, `allOf`, or `not` of the input schema of a tool in the run of the tool, with the code of the spec for the rule (`InvalidSource` of IMPS-181 for `draw_table`, `InvalidIds` for `delete_items`, and `InvalidArguments` for every other tool). | FR-141, NFR-018 | R-302 (round 3: the Claude API refuses such a key at the top of an input schema; 8 tools) |
| IMPS-718 | The MCP Server shall bring `watcherName` to the form NFC (FR-1022) before the MCP Server checks the name against `watcherName` of `board-types.schema.json`. | FR-1022, FR-141 | R-302 (round 3) |
| IMPS-719 | The Board Server shall take as the session of `open` and `watch` only a key of 1 to 64 characters (a key outside the length counts as no session), and in the case of FR-1206 the Control API shall reply 400 `InvalidSession`. | FR-1206, FR-716 | R-302 (round 3, the code group S2) |
| IMPS-720 | If the Board Server cannot read the folder `boards/` at the start for a reason other than a missing folder, then the Board Server shall send `ServerFailed` with reason `Internal` and a `problemText` which names the folder and the code of the error, and exit with code 6. | FR-1037 | R-302 (round 3: only a missing folder means a Data Root with no Board, R3) |
| IMPS-721 | In the case of FR-1204, the MCP Server shall still answer `initialize` and `tools/list`, and shall reply to each tool call `InvalidConfig field=<flag or variable>` with the `next:` line of 5.11.5, with no request to the Board Server. | FR-1204 | R-302 (round 3, server review No 29) |
| IMPS-602 | `board.js`, `client.js`, and `setup.js` shall each write `formatVersion` 2 into every JSON line which the program makes. | NFR-006 | — |
| IMPS-563 | When a tool call has a former input of 5.13, the MCP Server shall read the former input as the new input before the MCP Server checks the input with the schema of the tool. `tools/list` shows only the new inputs. | FR-1016, FR-1018 | R-297 |
| IMPS-564 | When the MCP Server has read a former name of 5.13, the MCP Server shall add to the reply, also to an error reply, the line `renamed: OLD is now NEW` for each former name. For a flag or an environment variable of `mcp.js`, only the reply of `open_board` has the line. The Reply Limits of 5.1 do not count the line. | FR-1017 | R-297 |
| IMPS-752 | `tools/vendor-page-libraries/cli.js` shall walk the modules of the esm.sh URLs of `tools/vendor-page-libraries/vendor-sources.json` ([vendor-sources.schema.json](schema/vendor-sources.schema.json)) and every module that they import, keep the esm.sh path of each module as its path under `packages/` (a path with a query gets a name with a hash under `_named/`), take a stub of esm.sh (only `export ... from` one module) as the module that the stub names, write each import of an esm.sh path as the relative path of the copy, write the start `` `https://esm.sh/ `` of each template literal of a module as `` `${self.location.origin}/vendor/packages/ `` (the second source of each font of Excalidraw, `ASSETS_FALLBACK_URL`, then names the copy on the Board Server), take the files of `npmFiles` from the npm tarball after the check of `dist.integrity`, write the license files of each package into `skills/debug-board-server/vendor-licenses/` (a note with the MIT text for an MIT package whose tarball holds no license file), and write `skills/debug-board-server/vendor-manifest.json` with the import map, the packages, the tarballs with their `integrity`, the `aliases` of the stubs and the redirects, and the path, the source, the size, and the SHA-256 of each file (as IMPS-757 compares it). With `--copies-folder <folder>`, the tool shall also write the copies into `<folder>/<manifest ID>/` through the fetch of IMPS-755 to IMPS-757, from the bytes that the tool walked (no second request). | NFR-009, FR-1246, FR-1248 | R-325, R-332 |
| IMPS-753 | If `tools/vendor-page-libraries/cli.js` finds an import of a bare name outside the import map, a reply of esm.sh that is no module, a module that still holds the address `https://esm.sh/` after the rewrite of IMPS-752, a tarball that fails the check of `dist.integrity`, a package with neither a license file nor the MIT License, or a copy that fails the check of IMPS-757, then the tool shall write nothing and end with exit code 1. | NFR-009 | R-325, R-332 |
| IMPS-565 | When `server.js`, `board.js`, `setup.js`, or `client.js` has read a former flag of 5.13, the program shall write the line `renamed: OLD is now NEW` to standard error. | FR-1016, FR-1017 | R-297 |

#### 5.12.18 Disk

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-534 | Each program of the Skills shall meet NFR-012. | NFR-012 | — |

#### 5.12.19 Context

| ID | Implementation Specification | traces | Basis |
| -- | ---------------------------- | ------ | ----- |
| IMPS-535 | A unit test shall measure the size of `tools/list` and the size of `instructions`. | NFR-018, NFR-32 | — |
| IMPS-555 | If a reply of `open_board` or `create_board` would be longer than the Reply Limit of 5.1, then the MCP Server shall cut only the title, to 10 characters at the least. | NFR-015 | — |

### 5.13 Former Names

Version 0.8.0 renames many names (ruling R-297). The Rename History column of 1.11 lists each rename. The former names in the tables below come from 0.7.x or from the earlier forms of the five switches of R-327 (the rows with "0.8.0, until 0.9.0"). Version 0.8.0 supports the five new switch names. The former switches work the same through 0.8.x, and the reply tells the new name.

Tool inputs, flags, and environment variables: the former name works in every 0.8.x version, and the reply tells the new name (FR-1016 to FR-1018). A later version may remove the former names.

| Kind | Where | Former name | New name | traces |
| ---- | ----- | ----------- | -------- | ------ |
| tool input | `open_board` | `lan` | `isLanMode` | FR-1016 |
| tool input | `read_messages` | `atMs` | `sentAtMs` | FR-1016 |
| tool input | `read_messages` | `page` | `partNumber` | FR-1016 |
| tool input | `read_board` | `byClaude` | `isByClaude` | FR-1016 |
| tool input | `read_board` | `byClaude` in `fields` | `isByClaude` in `fields` | FR-1016 |
| tool input | `read_board` | `answers` | `includesAnswers` | FR-1016 |
| tool input | `read_board` | `page` | `partNumber` | FR-1016 |
| tool input | `show_activity` | `state` | `activity` | FR-1016 |
| tool input | `read_board` | `limit` | `maxItemCount` | FR-1016 |
| tool input | `read_board` | `textMax` N, from 1 to 500 | `textMaxChars` N | FR-1016 |
| tool input | `read_board` | `textMax` 0 | `includesWholeTexts: true` | FR-1016 |
| tool input | `draw_table` | `colWidths` | `columnWidthsPx` | FR-1016 |
| tool input | `edit_items` | `dx`, `dy` | `deltaXPx`, `deltaYPx` | FR-1016 |
| tool input | `edit_items` | `bg` | `backgroundColor` | FR-1016 |
| tool input | `edit_items` | `bg` value `none` | `backgroundColor` value `transparent` | FR-1016 |
| tool input | `draw_mermaid` | `block` | `blockNumber` | FR-1016 |
| tool input | `draw_mermaid` | `stripStyles` | `stripsStyles` | FR-1016 |
| tool input | `draw_table` | `block` | `blockNumber` | FR-1016 |
| tool input | `draw_table` | `header` | `usesHeaderRow` | FR-1016 |
| tool input | `draw_table` | `title` | `tableTitle` | FR-1016 |
| tool input | `draw_table` | `prefix` | `idPrefix` | FR-1016 |
| tool input | `edit_items` | `set` | `ids` | FR-1016 |
| tool input | `delete_items` | `all` | `deletesAllItems` | FR-1016 |
| tool input | `delete_items` | `confirm` | `isDeletionPermitted` | FR-1016 |
| tool input | `undo_operation` | `force` | `overridesConflict` | FR-1016 |
| tool input | `take_screenshot` | `as` | `replyForm` | FR-1016 |
| flag | `board.js start` | `--lan` | `board.js start-lan-mode`, run after the start (R-315) | FR-1016 |
| flag | `server.js`, `board.js`, `setup.js` | `--data` | `--data-root` | FR-1016 |
| flag | `server.js` | `--answer-indent-px` | `--answer-outdent-px` | FR-1016 |
| flag | `server.js` | `--idle-stop-min` N, N above 0 | `--idle-unload-ms` N x 60000 | FR-1016 |
| flag | `server.js` | `--idle-stop-min` 0 | `--idle-unload off` | FR-1016 |
| flag | `server.js` | `--idle-stop-ms` | `--idle-unload-ms` | FR-1016 |
| flag | `server.js` | `--shot-dir` | `--screenshot-dir` | FR-1016 |
| flag | `mcp.js` | `--port` | `--control-port` | FR-1016 |
| flag | `client.js` | `--port` | `--control-port` | FR-1016 |
| flag | `client.js sent` | `--at-ms` | `--sent-at-ms` | FR-1016 |
| flag | `client.js delete` | `--all` | `--deletes-all-items` | FR-1016 |
| flag | `client.js delete` | `--confirm` | `--deletion-permitted` | FR-1016 |
| flag | `client.js undo` | `--force` | `--overrides-conflict` | FR-1016 |
| flag | `board.js` | `--no-board` | `--skips-board` | FR-1016 |
| flag | `board.js` | `--show-link` | `--shows-link` | FR-1016 |
| flag | `setup.js` | `--lan` | `--prepares-lan-mode` | FR-1016 |
| flag | `setup.js` | `--check` | `--checks-lan-mode` | FR-1016 |
| flag | `client.js` | `--brief` | `--prints-brief-fields` | FR-1016 |
| flag (0.8.0, until 0.9.0) | `setup.js` | `--lan` | `--prepares-lan-mode` | FR-1016, R-327 |
| flag (0.8.0, until 0.9.0) | `setup.js` | `--check` | `--checks-lan-mode` | FR-1016, R-327 |
| flag (0.8.0, until 0.9.0) | `board.js` | `--no-board` | `--skips-board` | FR-1016, R-327 |
| flag (0.8.0, until 0.9.0) | `board.js` | `--show-link` | `--shows-link` | FR-1016, R-327 |
| flag (0.8.0, until 0.9.0) | `client.js sent` | `--brief` | `--prints-brief-fields` | FR-1016, R-327 |
| environment variable | `mcp.js` | `GRWB_DATA_DIR` | `GRWB_DATA_ROOT` | FR-1016 |
| environment variable | `mcp.js` | `GRWB_IDLE_STOP_MIN` N, N above 0 | `GRWB_IDLE_UNLOAD_MS` N x 60000 | FR-1016 |
| environment variable | `mcp.js` | `GRWB_IDLE_STOP_MIN` 0 | `GRWB_IDLE_UNLOAD=off` | FR-1016 |
| environment variable | `mcp.js` | `GRWB_IDLE_STOP_MS` | `GRWB_IDLE_UNLOAD_MS` | FR-1016 |

`server.js` refuses the flag `--lan` of 0.7.x and the flag `--mode` with `InvalidConfig` (exit code 2), because LAN mode starts only by a request (FR-1222, ADR-57) and a start which dropped the flag would not do what the caller asked; only `board.js` and the MCP Server start `server.js`, and `board.js start --lan` reads as `board.js start-lan-mode` (FR-1016).

Data files: the migration (FR-653) reads the former keys and writes the new keys. After the migration, a reader takes only the new keys.

| Data of 0.7.x | Former version key `v` | Former key | File of 0.8.0 | `formatVersion` | New key | traces |
| ------------- | --- | ---------- | ------------- | --- | ------- | ------ |
| `board/baseline.json` | 1 | `shape`, `byClaude` | `boards/default/baseline.json` | 2 | `points`, `isByClaude` | FR-1019 |
| `board/snapshots/<opId>.json` | 1 | `kind`, `changed` | `boards/default/snapshots/<opId>.json` | 2 | `opKind`, `changedElements` | FR-1019 |
| `board/cert-info.json` | none | `addresses`, `named` | `lan/cert-record.json` | 2 | `lanAddresses`, `certAddresses` | FR-1019 |
| `board/cert-info.json` | - | the name of the file | `lan/cert-record.json` | - | the name of the file (IMPS-744) | FR-1019 |
| `board/exports/` | - | the name of the folder | `boards/default/unload-copies/` | - | the name of the folder | FR-1019 |
| every JSON data file of 0.7.x | 1 or none | `v` | the same file | the version of the row above, else 1 | `formatVersion` | FR-1019 |

The builds of 0.8.0 before ruling R-325 wrote `lan/cert-info.json`. `setup.js --prepares-lan-mode` gives such a file the name `cert-record.json` (IMPS-745), and until then `setup.js` reads the file under the former name (IMPS-746). `data-version.json` keeps `formatVersion` 2, because no release wrote `lan/cert-info.json`: 0.7.x kept the file beside `board.json`, and the migration copies the file of 0.7.x into `lan/cert-record.json` (IMPS-744).

Replies, Events, stream events, error codes, and API paths have only the new names, because the Board Server, the Page, the MCP Server, and the command-line tools ship together. The replies and the Events have `formatVersion` 2, and `controlApiVersion` 2 tells the new Control API from the one of 0.7.x (FR-770).

A name which no release had, for example an input of a tool which 0.8.0 adds, has no former name here, and the format of the name keeps the version.

### 5.14 UI Text

The source of the UI text of the Page is `page/ui-text.json` (NDD Wording IDs, MUST; A.6 UI text): an object `{texts}` with one row per text, `{id, text {en}}`, where `id` is the wording ID `TXT-n` of the ID registry (A.4), and a row with a provisional text carries `provisional` with the ID of the open item. The Page shows only English today, so a row carries only the key `en` (A.6). A requirement names a text by the wording ID (example: FR-1110 names `TXT-31`); the code looks up the text by the wording ID (IMPS-373 to IMPS-375), so a change of a text changes one row. The JSON is the master, and the spec copies no text of the rows.

The Board Server sends codes, never screen text, and the Page looks up the text of each code (R-302, NDD Wording IDs):

| Field | Code | Wording ID | traces |
|:---|:---|:---|:---|
| `networkKind` of `lanLinks` | `wifi` | `TXT-102` | IMPS-206 |
| `networkKind` of `lanLinks` | `wired` | `TXT-103` | IMPS-206 |
| `networkKind` of `lanLinks` | `other` | `TXT-104` | IMPS-206 |
| `networkKind` of `lanLinks` | `virtual` | `TXT-105` | IMPS-206 |
| `networkKind` of `lanLinks` | any other code | `TXT-104` | IMPS-206 |
| `reason` of `refusedFiles` | `typeNotAllowed` | `TXT-70` | FR-083, FR-1078 |
| `reason` of `refusedFiles` | `tooLarge` | `TXT-71` | FR-083, FR-1078 |
| `reason` of `refusedFiles` | `noRoom` | `TXT-72` | FR-083, FR-1078 |
| `reason` of `refusedFiles` | `broken` | `TXT-73` | FR-083, FR-1078 |
| `reason` of `refusedFiles` | any other code | `TXT-101` | FR-083, FR-1078 |

The rows `TXT-102` to `TXT-105` originate in R-302 (server review No 35). The owner confirmed the wording of `TXT-102` and `TXT-103` and revised `TXT-104` and `TXT-105`. All four wordings are decided and no longer carry the OPI-10 provisional mark in `page/ui-text.json`.

The row `TXT-106` is a new row of R-308 for the tooltip of the Status mark `unresponsive` (FR-229), "Claude does not answer. Look at the Claude Code chat. Watching: {names}."; the code group adds the row to `page/ui-text.json` with `provisional: OPI-10`. The rows `TXT-107` and `TXT-108` are new rows of R-314: `TXT-107` "From 2031 on, this certificate is deprecated." is the English text of the sentence of the owner (FR-1220), and carries no provisional mark; `TXT-108` "LAN mode ended at the end of 2035. The board works on this computer only." (FR-1221) is a screen word which the owner rules on (provisional: OPI-10). The row `TXT-109` is a new row of R-315 for the text beside the Status mark `stopped` (FR-1148), "Ask Claude in the Claude Code chat to restart the whiteboard.", the English text of the sentence of the owner, with the look still provisional (OPI-10). The row `TXT-56` changes the text to "Ask Claude in the Claude Code chat to start LAN mode. The other boards keep running." (FR-1149, R-315: no switch stops a board), and keeps `provisional: OPI-10`. The code group adds the rows `TXT-107`, `TXT-108`, and `TXT-109` to `page/ui-text.json` (`TXT-109` with `provisional: OPI-10`) and changes the text of `TXT-56`. The row `TXT-110` is a new row of the BOSS decision under R-302 (review N No 9) for the dialog of FR-1242, "No address of this computer can take another device now. Connect this computer to your home network, then ask Claude in the Claude Code chat to restart the whiteboard with LAN mode."; the wording is a screen word which the owner rules on (provisional: OPI-10).

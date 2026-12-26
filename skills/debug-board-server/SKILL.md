---
name: debug-board-server
description: Check Node.js for the whiteboard, and debug the local Board Server (start, status, stop, logs) with its command-line tools. For normal use (open the board, talk, draw, stop), use the talk-on-board skill and its tools instead. Use when the user asks to check Node.js for the whiteboard, or to debug the Board Server.
---

# debug-board-server (checks and debugging of the Board Server)

Normal use goes through the tools of the MCP server `board-control` and the skill `talk-on-board`: `open_board` starts the board (also for the LAN, with `isLanMode: true`), and `close_board` stops it. Do not give the user the commands below for normal use (R-033).

`SKILL_DIR` below means the folder of this file. Claude Code shows it as the base directory of the skill. Replace it with the full path and keep the double quotes, because the path may contain spaces. Every command is a plain `node` command and prints one JSON line. <!-- Spec: FR-063 -->

Spec: `docs/spec-ch1-2.md` (the first file of the spec) in the repository.

## Check Node.js

```
node "SKILL_DIR/scripts/setup.js" --checks-lan-mode
```

If `node` is not found, or the result has `"isNodeSupported": false`: Node.js 20 or later is needed. Show the user the official install command for their OS (Windows: `winget install OpenJS.NodeJS.LTS`, macOS: `brew install node`, Linux: see https://nodejs.org/). Run it only after a permission: a clear agreement of the user in this chat. <!-- Spec: FR-057, FR-885 -->

- Before you run it, tell the user: "Windows will ask for administrator approval (a window with a blue and yellow shield). It may open behind other windows. If nothing happens, look for a flashing icon on the taskbar and click Yes." On macOS, `brew` may ask for the user's password in the terminal. <!-- Spec: FR-886 -->
- After the install, `node` may still not be found, because Windows gives the new PATH only to programs started later. Then use the full path of `node`, or ask the user to restart Claude Code. <!-- Spec: FR-887 -->

## Debug

These commands are for developers and for tests. `DIR` is the data folder of the plugin; `status` shows it as `dataRoot`. It has one folder `boards/<id>/` for each board, `archive/` for the archived ones, `lan/` for the certificate, and the logs. Without `--data-root`, the commands use the folder `.data` beside this file, not the data of the plugin.

| Command | What it does |
| ------- | ------------ |
| `node "SKILL_DIR/scripts/board.js" status` | The state of the running Board Server (`state`, `isLanMode`, `logPath`, `dataRoot`) and each loaded board in `boards` (`id`, `title`, `openPageCount`, `watchers`). |
| `node "SKILL_DIR/scripts/board.js" start --data-root DIR` | Starts the Board Server in the background and loads the board `default`, or the one of `--board ID`; `--skips-board` loads none. The board is served on this computer only (http on 127.0.0.1). |
| `node "SKILL_DIR/scripts/board.js" start-lan-mode --data-root DIR` | Starts LAN mode beside the board on this computer, on port 47833, with no restart (after `setup.js --prepares-lan-mode --data-root DIR`); starts the Board Server first when none runs. The result has `isLanMode` and the LAN links. |
| `node "SKILL_DIR/scripts/board.js" stop` | Saves the boards and stops the Board Server. |
| `node "SKILL_DIR/scripts/setup.js" --prepares-lan-mode --data-root DIR --forge-dir DIR2` | Installs node-forge into DIR2 and makes the LAN certificate in DIR. |

The results of `start` and `status` show `***` in place of the Board Token of a link. `--shows-link` prints the whole link, which is a key to the board: never paste it into the chat or onto the board.

Read `debug.log` in the data folder only when the user asks for it. <!-- Spec: FR-870 -->

## Errors

| `errorCode` | What to do |
| ------- | ---------- |
| `PortInUse` | Another program uses port 47830 or 47831, or, from `start-lan-mode`, port 47833. Tell the user. |
| `NotRunning` | From `status`: no Board Server runs. |
| `ServerOutdated` | A Board Server of an older version runs. Stop it after a permission, then start again. |
| `DataRootInUse` | Another Board Server works on this data folder. Stop it first. |
| `MigrationFailed` | The data of the older version is unchanged. Tell the user the `problemText`. |
| `CertMissing` | From `start-lan-mode`: run `setup.js --prepares-lan-mode` first. After 2035-12-31 LAN mode has ended; the board on this computer keeps working. |
| `StartTimeout` | Read the log (`logPath`) and tell the user. |

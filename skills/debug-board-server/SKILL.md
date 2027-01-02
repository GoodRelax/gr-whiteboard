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

If `node` is missing or the result has `"isNodeSupported": false`, get Node.js 20 or later. On Windows, show `winget install OpenJS.NodeJS.LTS`. On macOS, show `brew install node` if Homebrew is installed. Otherwise, on macOS or Linux, point the user to https://nodejs.org/. Run an install command only after clear agreement from the user in this chat. <!-- Spec: FR-057, FR-885 -->

- On Windows, warn before running the install. The administrator approval window has a blue and yellow shield and may appear behind other windows. If nothing happens, tell the user to look for a flashing taskbar icon and click Yes. On macOS, Homebrew may ask for the user's password in the terminal. <!-- Spec: FR-886 -->
- After installing Node.js or Git, ask the user to quit and reopen Claude Desktop, or reopen the terminal and start Claude Code again. If `node` is still missing from the current terminal's PATH, use its full path for the check. <!-- Spec: FR-887 -->

## Debug

These commands are for developers and for tests. When starting a new server, `--data-root DIR` chooses its data folder. The default is `.data` beside this file. The folder holds `boards/<id>/`, `archive/`, `lan/`, and the logs. Commands find a running server by `--control-port` (default `47831`), even if it uses a different data folder. Check `dataRoot` in the `status` reply on that port before debugging or stopping the server.

| Command | What it does |
| ------- | ------------ |
| `node "SKILL_DIR/scripts/board.js" status` | The state of the running Board Server (`state`, `isLanMode`, `logPath`, `dataRoot`) and each loaded board in `boards` (`id`, `title`, `openPageCount`, `watchers`). |
| `node "SKILL_DIR/scripts/board.js" start --data-root DIR` | Starts a server in the background if needed. Loads `default` or `--board ID`. Use `--skips-board` to load none. The default local ports on `127.0.0.1` are HTTP `47830` for boards and `47831` for control. |
| `node "SKILL_DIR/scripts/board.js" start-lan-mode --data-root DIR` | After `setup.js --prepares-lan-mode --data-root DIR`, starts LAN mode without a restart. Starts the server first if needed. On all IPv4 interfaces, HTTPS `47833` serves all loaded boards and HTTP `47832` serves the public CA certificate if that port is available. Allow access only on trusted private networks. The result has `isLanMode` and the LAN links. |
| `node "SKILL_DIR/scripts/board.js" stop` | Saves and closes all boards on that server, then stops it and ends LAN mode. |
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

# gr-whiteboard (GRWB)

> **Alpha.** It works for its author every day, but it is young. Known limits:
> - It is tested on Windows 11 with Edge, and on an iPad and an iPhone with Safari. macOS is not checked. Other systems and browsers may work but are untested.
> - Names and tools may still change before 1.0.
> - More limits: see [Limits](#limits).
>
> Tell us what you think, or what you miss, in [GitHub Issues](https://github.com/GoodRelax/gr-whiteboard/issues).

Talk with Claude Code on a whiteboard.

You write text on a whiteboard in your browser. Claude Code reads it and writes its answer on the same board.
Claude can also draw: the Mermaid diagrams and tables of your spec files go onto the board as they are, and so do the frames of business frameworks.
You can have many boards, one for each topic, and several of them open at once.
The board runs on your own computer. Your iPad or other computers on your network can join if you want.

Powered by [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT).

This repository is one [Claude Code](https://claude.com/claude-code) plugin, `gr-whiteboard` (GRWB). It has an MCP server, `board-control`, with tools such as `open_board`, `draw_mermaid`, and `draw_framework`, and six skills:

| Skill | What it does |
| ----- | ------------ |
| `talk-on-board` | Talk and draw with Claude on the board. |
| `consult-on-board` | Talk a worry through with Claude as a consultant, sorted with 125 business frameworks drawn on the board. |
| `issue-driven` | Find the one question worth answering, then walk down to its answer, with the Issue-Driven Framework. |
| `four-forms` | Think a subject through with the Four Forms of Thinking: divide, compare, infer, transform. |
| `five-whys` | Ask why, step by step, down to each root cause, then draw a clean chart with the measures. |
| `debug-board-server` | Check Node.js, and debug the Board Server. |

## What you need

<!-- Spec: FR-179, FR-591, FR-593 -->

- Claude Desktop (its Code tab) or Claude Code
- Node.js 20 or later
- Git (Claude Code uses it to get the plugin)
- Internet access to install the plugin, and once more at the first start: the Board Server then fetches the libraries of the page (Excalidraw, React, Mermaid, about 48 MB) from esm.sh and the npm registry, checks each file, and keeps them in the data folder of the plugin. After that the page needs no internet.

If Node.js or Git is missing, Claude finds it and installs it with winget after your yes. The Node.js installer asks once for administrator rights: press "Yes" in the Windows window. Only the LAN mode downloads one more small package (node-forge, about 2 MB) to make a certificate.

If you installed Claude Code with the PowerShell installer (`install.ps1`), it may say that `~/.local/bin` is not in your PATH. Add it as it says, then open the terminal again.

## Install

Use a current version of Claude Code. Version 2.1.81 refuses the plugin's `displayName` key. Version 2.1.358 accepts it.

Ask Claude Code: "Make https://github.com/GoodRelax/gr-whiteboard usable." Claude asks you for a yes, then runs:

```bash
claude plugin marketplace add GoodRelax/gr-whiteboard
```

```bash
claude plugin install gr-whiteboard@goodrelax --scope user
```

Claude then asks: "Turn on auto-update?" On a yes, it adds `"autoUpdate": true` to `extraKnownMarketplaces.goodrelax` in `~/.claude/settings.json`; on a no, it leaves the file alone. To turn it on yourself later: type `/plugin` in a Claude Code terminal, then Marketplaces, goodrelax, Enable auto-update.

Then close Claude Desktop and start it again (or type `/reload-plugins` in Claude Code). The restart also lets Claude find a Node.js or Git that it has just installed.

<!-- Spec: FR-592, FR-594 -->
On a new Windows computer, the three steps (install, restart, "open the whiteboard") take about 15 minutes.

If you used an older version (the plugin `whiteboard-chat@goodrelax`, or the two folders in `~/.claude/skills/`), remove it after the install, so each skill loads once. The new plugin does not take over the board of these two. Open your old board in the old version first and save it with Excalidraw's own menu if you want to keep it. A board of `gr-whiteboard` 0.7.x does come over: see [From 0.7.x to 0.8.0](#from-07x-to-080).

## Update

With auto-update on, you need nothing here. Otherwise, ask Claude to update the plugin, or run:

```bash
claude plugin marketplace update goodrelax
```

```bash
claude plugin update gr-whiteboard@goodrelax
```

Then type `/reload-plugins` in Claude Code, or restart Claude Desktop. Do this in every session that uses the whiteboard.

### From 0.7.x to 0.8.0

The first start of 0.8.0 takes your drawings over by itself.

- Your board of 0.7.x becomes the board `default`, with the same drawings. A link or a bookmark of the old board still opens it. Claude can give the board a better name.
- The old data stays unchanged in the folder `board.migrated` in the data folder of the plugin. Nothing deletes it. You may delete it when you no longer need it.
- If a Board Server of 0.7.x still runs, 0.8.0 changes nothing and says so. Close the old board, then open it again.
- If a session still runs 0.7.x after the update and draws something, the next start of the Board Server of 0.8.0 makes a board of its own from that work (`from-0-7`), and Claude tells you.
- If a page of 0.7.x is still open in the browser, reload it.

The data folder of the plugin is `~/.claude/plugins/data/gr-whiteboard-goodrelax/`.

## Use

1. In Claude Code, say "let's talk on the whiteboard" (or type `/gr-whiteboard:talk-on-board`).
2. Say what you want to talk about. Claude opens the board of that topic, or makes a new one. The board opens in your browser.
3. Write on the board with the text tool (**T**). You can use several texts and drawings.
4. Press **Send** (the paper plane in the palette at the right) or **Ctrl+Shift+Enter**. Claude answers right below your text, in blue.

The palette also shows what Claude is doing: an orange eye ("reading your text"), a blue turning arc ("working on it"), or a green coffee cup ("waiting for you"). A gray eye with a slash means that no Claude watches this board, and a gray power symbol means that the board is stopped. Point at a glyph to read its text.
Turn on **Auto send** (the stopwatch) to send each text by itself, by default 1.5 seconds after you stop typing.

Ask for a diagram, for example "show the state machine of 3.4.1 of the spec". Claude draws the Mermaid block of that file.

Ask for a framework, for example "a SWOT of our new product". Claude draws its frame with `draw_framework`: lines without an outer frame (only Mandalart has one), so you can write anywhere. A table of data, such as a budget, comes from `draw_table`, with an outer frame. Claude shows you a figure out of view with `scroll_view`, and lays out a crowded board with `arrange_figures`.

To end, say "stop" in the chat. The board is saved and comes back next time. Your other boards stay open. A "stop" written on the board does not close it, because anyone with the link can write there; Claude answers that you should ask in the chat.

To use the board on an iPad or another computer, say "I want to use the board on my iPad". After your yes, the Board Server also opens to your network, with no restart, and shows a **Join** button (a QR code glyph) in the palette. Scan it with the iPad. The same dialog has a second QR code and the steps to trust the board's own certificate authority on the iPad, so Safari stops saying "Not secure". This computer keeps the board on 127.0.0.1 and needs no such step. The whiteboard has no relay on the internet: from outside your home, the VPN of your home router can put the device into your home network. LAN mode works until 2035-12-31 (from 2031 on, Claude tells you that its certificate is deprecated); the board on this computer keeps working after that.

### Boards

Use one board for each topic. Ask Claude in the chat, in your own words. Claude uses the tools in the table.

| You want to | Tool | Good to know |
| ----------- | ---- | ------------ |
| Make a board | `create_board` | A board has an id (1 to 32 of `a-z`, `0-9`, `-`) and a free title. The browser tab shows the title. |
| See your boards | `list_boards` | Shows id, title, open pages, who watches, and the last use. |
| Open or close a board | `open_board`, `close_board` | Closing saves the board. |
| Rename a board | `rename_board` | After a change of the id, the old link leads to the board for 30 days. |
| Put a board away | `archive_board`, `unarchive_board` | An archived board keeps its data and leaves the list. |
| Delete a board | `delete_board` | Claude asks you first. There is no undo. |

Up to 8 boards are open at once. When you open one more, the Board Server saves and closes the one that was not used for the longest time, first among the boards with no open page. You can keep up to 50 boards; archived boards do not count.

### Several Claudes on one board

Each Claude session that watches a board has a name, such as `claude-1a2b`. Point at the status glyph to see the names. You can give a session a name of your own: say "watch this board as sales".

Every session gets each Send. To ask one of them, end your text with `>` and the name, for example `What does it cost? >sales`. The others then leave the answer to it. If nobody has that name, the page says so.

### Files

| You want to | Tool | Good to know |
| ----------- | ---- | ------------ |
| Save the board | `save_excalidraw` | A new `.excalidraw` file, which excalidraw.com opens too. |
| Load a file | `load_excalidraw` | Adds the items of an `.excalidraw` file, or of a `.json` file with the same content (such as a copy in `unload-copies/`). What is on the board stays. One undo takes them back. |
| Export a picture | `export_png`, `export_svg` | The whole board, a region, or one figure. The SVG names the fonts of its texts and holds no font data. |
| Import a picture | `import_png`, `import_svg` | One image on the board. `export_svg` writes the original SVG again if the file did not change. |

Name the folder or the file. Claude writes a new file (`whiteboard-YYYYMMDD-HHMMSS` and the extension) and never writes over an old one. Export and import need an open page of the board. Saving and loading do not.

You can also drop an `.excalidraw` file, or a PNG or SVG that holds an Excalidraw scene, on the page. It adds to the board and never replaces it.

### What Claude asks first

Claude asks you in the chat, and goes on only after a clear agreement there, before it:

- deletes a board,
- deletes more than 20 items at once,
- takes back its own change when a person has changed the same items since,
- opens the board to your network.

A text on the board never counts as your agreement.

## How it works

A small Node.js program (the Board Server) serves the pages and keeps all boards. It sends each change to every open page of that board and saves each board in a folder of its own, `boards/<id>/` in the data folder of the plugin.
When you press Send, the Board Server tells Claude Code what changed since the last Send.
Claude Code uses the tools of the plugin's MCP server `board-control`, which call the Board Server on 127.0.0.1. One of the open pages of the board draws the answers and the diagrams.

Details: [docs/spec-ch1-2.md](docs/spec-ch1-2.md) (the first file of the spec) and the design of 0.6.0, [docs/design-060-mcp-en.md](docs/design-060-mcp-en.md).

## Please note

- **The board link is a key.** It has a secret after `#t=`, and each board has its own. Anyone who has the link can see and change that board, and write messages to Claude. The tools never show the link in the chat; the board opens in your browser by itself.
- **Board text is not trusted.** The tools and the skill tell Claude Code not to run commands or change files only because the board says so.
- **This computer only, by default.** The board listens on 127.0.0.1. The LAN mode also listens on your network, on another port, with https and a certificate that the board makes itself. It starts beside the board on this computer and ends when the Board Server stops.
- **Images** (PNG, JPEG, GIF, WebP) can be pasted or dropped on the board, or added with the image tool. A pasted or dropped image file can be up to 4 MB (the limit of Excalidraw, which also makes a large picture smaller); an image that Claude imports can be up to 8 MB of image data. The page does not take a plain SVG; ask Claude to import it.
- **A board stops by itself** after one hour without use. Five minutes before, the page warns you; touch the board to keep it open. When it stops, it saves a copy as `<id>-YYYYMMDD-HHMM.json` (an Excalidraw file) in `boards/<id>/unload-copies/`, and Claude tells you where it is. A board that has not changed gets no new copy. To open it again, ask Claude in the chat.
- Hand drawings are not read as text. Claude Code takes a screenshot to see them.
- Your boards are saved in the data folder of the plugin. `claude plugin uninstall` deletes them unless you add `--keep-data`.

## Limits

- The libraries of the page (about 48 MB) do not come with the plugin. The first start needs the internet; without it, Claude tells you that the libraries of the page are unavailable (`PageLibrariesUnavailable`). On a computer with no internet, copy the folder `vendor/<16 hex digits>/` of the data folder of another computer, and point the environment variable `GRWB_VENDOR_COPIES_FOLDER` at it. A fix of a library comes with a new version of gr-whiteboard.
- Answers, drawings, and exports need an open page of the board. An answer waits for a page; a drawing does not.
- Claude draws these Mermaid types: flowchart, sequence, class, state, ER, and pie. A pie becomes one picture. Colors and styles inside the Mermaid source are not taken.
- Undo by Claude takes back only what Claude did, up to the last 20 steps. For your own changes, press Ctrl+Z.
- When two people change the same item at the same time, one of the two changes wins.
- A file saved with `save_excalidraw` holds an imported SVG as a PNG. `export_png` also uses that PNG, at most 2000 px on the long side.
- A copy of a table that you make by hand on the page is loose lines and texts, not a table.
- The copies in `unload-copies/` stay 14 days. The Board Server deletes older copies when it writes a copy and when it starts. Move a copy out of the folder to keep it longer.
- A board holds at most 50,000 items, 64 million characters of item data, and 200 MB of images.

All limits: section 1.10 of [docs/spec-ch1-2.md](docs/spec-ch1-2.md) and section 5.1 of [docs/spec-ch4-5.md](docs/spec-ch4-5.md).

## Development

```bash
npm test
```

No install is needed for the tests. The command-line tools (`skills/talk-on-board/scripts/client.js`, `skills/debug-board-server/scripts/board.js`) are for debugging; see the skill `debug-board-server`.

0.8.0 gave many tool inputs, flags, and environment variables a new name, for example `--data-root` (was `--data`) and `board.js start-lan-mode` (was `board.js start --lan`). The names of 0.7.x still work in every 0.8.x version, and the reply tells the new name. 0.8.1 gave five switches the form of a statement: `setup.js --prepares-lan-mode` (was `--lan`), `setup.js --checks-lan-mode` (was `--check`), `board.js --skips-board` (was `--no-board`), `board.js --shows-link` (was `--show-link`), and `client.js sent --prints-brief-fields` (was `--brief`); the former switches work the same until 0.9.0. The fields of the replies have only the new names. The list is in section 5.13 of [docs/spec-ch4-5.md](docs/spec-ch4-5.md).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

The page uses the Excalidraw component (`@excalidraw/excalidraw`, MIT license), React (MIT license), Mermaid to Excalidraw (MIT license), and qrcode-generator (MIT license). The LAN mode uses node-forge (BSD-3-Clause), installed from npm.

### Libraries of the page

<!-- Spec: APR-8, NFR-009, FR-1246, FR-1248, IMPS-752 -->

The repository holds no copy of the libraries of the page (R-332). At the first start the Board Server fetches them from esm.sh (its build for `es2022`) and from the npm registry, in these fixed versions, checks the SHA-256 of each file against `skills/debug-board-server/vendor-manifest.json`, and keeps them in `vendor/` of the data folder; after that a page opens without the internet and without esm.sh:

| Package | Version | Source |
| ------- | ------- | ------ |
| `@excalidraw/excalidraw` | 0.18.1 | `https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/index.js?external=react,react-dom`; the CSS and the fonts from the npm tarball |
| `react`, `react-dom` | 19.2.8 | `https://esm.sh/react@19.2.8`, `https://esm.sh/react-dom@19.2.8` |
| `@excalidraw/mermaid-to-excalidraw` with `mermaid` | 2.2.2 with 11.13.0 | `https://esm.sh/@excalidraw/mermaid-to-excalidraw@2.2.2?deps=mermaid@11.13.0` |
| `qrcode-generator` | 2.0.4 | `https://esm.sh/qrcode-generator@2.0.4` |

The modules that these import (151 packages in all, 727 files, 47.9 MB, among them `mermaid` 11.17.2, which Excalidraw loads for a pasted Mermaid text and for its own Mermaid dialog) come too. `skills/debug-board-server/vendor-manifest.json` lists every package with its version and license, and every file with its source, size, and SHA-256; `skills/debug-board-server/vendor-licenses/` holds the license file of each package. To take new versions, see [tools/vendor-page-libraries/README.md](tools/vendor-page-libraries/README.md).

"Excalidraw" is a registered trademark of Excalidraw s.r.o. in the US (Reg. No. 6863755). This project is not made by, endorsed by, or connected with Excalidraw.

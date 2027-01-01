"use strict";

// Summary: Unit tests of the pure modules of the Page, of its texts, and of the Page files that the Board API serves.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { pathToFileURL } = require("node:url");
const { cleanElements } = require("../../skills/debug-board-server/scripts/lib/element-shape");
const { overlapIdsOf } = require("../../skills/debug-board-server/scripts/lib/run-operations");
const { parsedImageFile } = require("../../skills/debug-board-server/scripts/lib/board-files");
const { PAGE_MODULE_NAMES, contentSecurityPolicy, loadPageModules } = require("../../skills/debug-board-server/scripts/lib/board-api");
const stateMachines = require("../../docs/data/state-machines.json");
const { assertMachineCells, cellsOf, cellTitleOf, machineOf } = require("./state-machine-cells");

const PAGE = path.join(__dirname, "..", "..", "skills", "debug-board-server", "page");
const PNG_URL = "data:image/png;base64,iVBORw0KGgo=";
const SCENE_MIME = "application/vnd.excalidraw+json";

const TEXTS_DOCUMENT = JSON.parse(fs.readFileSync(path.join(PAGE, "ui-text.json"), "utf8"));
const PAGE_MODULES = loadPageModules(PAGE);
const PAGE_MODULE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-page-modules-"));
test.after(() => fs.rmSync(PAGE_MODULE_DIR, { recursive: true, force: true }));
for (const [name, source] of PAGE_MODULES) {
  fs.writeFileSync(path.join(PAGE_MODULE_DIR, name), source);
}

function loadPageModule(name) {
  return import(pathToFileURL(path.join(PAGE_MODULE_DIR, name)).href);
}

function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, isDeleted: false, ...extra };
}

function byteString(bytes) {
  return Buffer.from(bytes).toString("latin1");
}

function packedPayloadOf(sceneText) {
  return JSON.stringify({ version: "1", encoding: "bstring", compressed: true, encoded: byteString(zlib.deflateSync(Buffer.from(sceneText))) });
}

function svgOf(payload) {
  const base64 = Buffer.from(payload, "latin1").toString("base64");
  return `<svg xmlns="http://www.w3.org/2000/svg"><!-- payload-type:${SCENE_MIME} --><!-- payload-version:2 --><!-- payload-start -->${base64}<!-- payload-end --></svg>`;
}

function markdownOf(svg) {
  return `![a figure](data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")})`;
}

function pngOf(chunks) {
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])];
  for (const [type, body] of chunks) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    parts.push(length, Buffer.from(type, "latin1"), body, Buffer.alloc(4));
  }
  return Buffer.concat(parts);
}

function fileOf(name, type, body) {
  const blob = new Blob([body], { type });
  return Object.assign(blob, { name });
}

function sceneWith(elements, extra = {}) {
  return { type: "excalidraw", version: 2, elements, ...extra };
}

// Section: the Status mark

// Spec: FR-226, FR-418, FR-1212
test("the first row that fits gives the Status mark", async () => {
  const { statusMarkOf } = await loadPageModule("palette-presenter.mjs");
  const rows = [
    [{ isConnected: false, signal: "working" }, "stopped"],
    [{ isConnected: false, signal: "unwatched" }, "stopped"],
    [{ isConnected: false, signal: "unresponsive" }, "stopped"],
    [{ isConnected: true, signal: "unwatched" }, "unwatched"],
    [{ isConnected: true, signal: "unresponsive" }, "unresponsive"],
    [{ isConnected: true, signal: "reading" }, "reading"],
    [{ isConnected: true, signal: "working" }, "working"],
    [{ isConnected: true, signal: "waiting" }, "waiting"],
  ];
  for (const [input, mark] of rows) assert.equal(statusMarkOf(input), mark, JSON.stringify(input));
});

// Spec: IMPS-59, FR-1213
test("given an unresponsive opening snapshot, when a Signal change arrives, then the Status mark shows the recovery", async () => {
  const { paletteFactsOf, statusMarkOf } = await loadPageModule("palette-presenter.mjs");
  let facts = paletteFactsOf({ signal: "unresponsive", pageId: "page-0001" }, ["signal"]);
  assert.equal(statusMarkOf({ isConnected: true, ...facts }), "unresponsive");
  facts = { ...facts, ...paletteFactsOf({ signal: "waiting" }, ["signal"]) };
  assert.equal(statusMarkOf({ isConnected: true, ...facts }), "waiting");
  assert.equal(statusMarkOf({ isConnected: false, ...facts }), "stopped");
});

// Spec: FR-229
test("the tooltip of the Status mark has the words of FR-229", async () => {
  const { statusTipOf } = await loadPageModule("palette-presenter.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  assert.equal(statusTipOf(texts, "waiting", ["wb-consult", "wb-sales"]), "Claude: waiting for you. Watching: wb-consult, wb-sales.");
  assert.equal(statusTipOf(texts, "unwatched", []), "No Claude is watching this board. A Send reaches nobody now.");
  assert.equal(statusTipOf(texts, "stopped", []), "This board stopped. Ask Claude in the chat to open it again.");
  assert.equal(statusTipOf(textsOf(null), "stopped", []), "TXT-9", "a Page without its texts shows the wording ID");
});

// Spec: SCN-626, FR-229, FR-1212
// Provisional: OPI-10
test("SCN-626: No answer to the alive check (the error mark and the tooltip TXT-106)", async () => {
  const { statusMarkOf, statusTipOf } = await loadPageModule("palette-presenter.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const mark = statusMarkOf({ isConnected: true, signal: "unresponsive" });
  assert.equal(mark, "unresponsive");
  assert.equal(statusTipOf(textsOf(TEXTS_DOCUMENT), mark, ["wb-a"]), "Claude does not answer. Look at the Claude Code chat. Watching: wb-a.");
  const row = TEXTS_DOCUMENT.texts.find((entry) => entry.id === "TXT-106");
  assert.equal(row.provisional, "OPI-10");
});

// Spec: FR-174, IMPS-373
test("should match the wording IDs of the Page code and the rows of ui-text.json one to one", () => {
  const names = fs.readdirSync(path.join(PAGE, "lib")).map((name) => path.join(PAGE, "lib", name));
  const code = [path.join(PAGE, "app.js"), ...names].map((file) => fs.readFileSync(file, "utf8")).join("\n");
  const used = [...new Set([...code.matchAll(/"(TXT-\d+)"/g)].map((found) => found[1]))].sort();
  const rows = TEXTS_DOCUMENT.texts.map((row) => row.id);
  assert.deepEqual(used, [...new Set(rows)].sort());
  assert.equal(new Set(rows).size, rows.length, "each wording ID stands once");
  assert.ok(TEXTS_DOCUMENT.texts.every((row) => typeof row.text.en === "string" && row.text.en.length > 0));
});

// Spec: FR-174
test("should fill each placeholder of a text and keep a placeholder with no value", async () => {
  const { countTextOf, megabytesTextOf, textOf } = await loadPageModule("ui-text.mjs");
  const texts = new Map([["TXT-1", "{count} of {name}"]]);
  assert.equal(textOf(texts, "TXT-1", { count: 2, name: "x" }), "2 of x");
  assert.equal(textOf(texts, "TXT-1", { count: 2 }), "2 of {name}");
  assert.equal(megabytesTextOf(8 * 1024 * 1024), "8 MB");
  assert.equal(megabytesTextOf(6 * 1024 * 1024), "6 MB");
  assert.equal(countTextOf(50000), "50,000");
});

// Spec: FR-1220, FR-1221, IMPS-730, SCN-640, SCN-645
test("given the clock of the Page, when it is compared with the copies of certDeprecatedFrom and caNotAfter, then the deprecated years and the end of LAN mode come at the times of 5.1", async () => {
  const { isCertDeprecatedAt, isLanModeEndedAt } = await loadPageModule("cert-lifetime.mjs");
  const times = ["2030-12-31T23:59:59Z", "2031-01-01T00:00:00Z", "2031-06-01T00:00:00Z", "2035-12-31T23:59:59Z", "2036-01-01T00:00:00Z"].map(Date.parse);
  assert.deepEqual(times.map(isCertDeprecatedAt), [false, true, true, true, false]);
  assert.deepEqual(times.map(isLanModeEndedAt), [false, false, false, false, true]);
});

// Spec: FR-154, FR-044
test("given the host name of a Page, when the palette decides on the Join button, then only the Page on the local address of the computer gets it", async () => {
  const { isServerComputerHost } = await loadPageModule("palette-presenter.mjs");
  assert.deepEqual(["127.0.0.1", "localhost", "192.168.10.3", "10.0.0.2"].map(isServerComputerHost), [true, true, false, false]);
});

// Spec: 5.14, FR-1148, FR-1149, FR-1220, FR-1221, OPI-10
test("should hold the texts TXT-56 and TXT-107 to TXT-109 of 5.14, with the provisional mark on all but TXT-107", () => {
  const rowOf = (id) => TEXTS_DOCUMENT.texts.find((entry) => entry.id === id);
  assert.deepEqual(["TXT-56", "TXT-107", "TXT-108", "TXT-109"].map((id) => [rowOf(id).text.en, rowOf(id).provisional]), [
    ["Ask Claude in the Claude Code chat to start LAN mode. The other boards keep running.", "OPI-10"],
    ["From 2031 on, this certificate is deprecated.", undefined],
    ["LAN mode ended at the end of 2035. The board works on this computer only.", "OPI-10"],
    ["Ask Claude in the Claude Code chat to restart the whiteboard.", "OPI-10"],
  ]);
});

// Spec: FR-576, IMPS-206, 5.14
test("should hold the approved Join network labels without provisional marks", () => {
  for (const [id, wording] of [
    ["TXT-102", "Wi-Fi"],
    ["TXT-103", "Wired LAN"],
    ["TXT-104", "Other type of network (not Wi-Fi, wired LAN, or virtual switch)"],
    ["TXT-105", "Virtual switch (for virtual machines on this computer; other devices usually cannot connect)"],
  ]) {
    assert.deepEqual(TEXTS_DOCUMENT.texts.find((row) => row.id === id), { id, text: { en: wording } });
  }
});

// Spec: 5.14, FR-1242, OPI-10
test("should hold the text TXT-110 of 5.14 with the provisional mark", () => {
  const row = TEXTS_DOCUMENT.texts.find((entry) => entry.id === "TXT-110");
  assert.deepEqual([row.text.en, row.provisional], [
    "No address of this computer can take another device now. Connect this computer to your home network, then ask Claude in the Claude Code chat to restart the whiteboard with LAN mode.",
    "OPI-10",
  ]);
});

// Section: LAN mode in the palette (IMPS-743)

// Spec: SCN-655, FR-1242, FR-154, FR-1149, IMPS-743
test("SCN-655: Join while LAN mode is on with no offered address", async () => {
  const { hasOfferedLanLinks, isJoinButtonShown, isLanModeOff, paletteFactsOf } = await loadPageModule("palette-presenter.mjs");
  const view = { isServerComputerPage: true, ...paletteFactsOf({ isLanMode: true, lanLinks: [] }, ["isLanMode", "lanLinks"]) };
  assert.deepEqual([isJoinButtonShown(view), hasOfferedLanLinks(view), isLanModeOff(view)], [true, false, false],
    "Join stands and opens the dialog of TXT-110, and the connection opens no dialog of FR-1149");
  assert.equal(isJoinButtonShown({ ...view, isServerComputerPage: false }), false, "a device of the LAN gets no Join");
});

// Spec: SCN-656, FR-1241, FR-1149, IMPS-743
test("SCN-656: Join goes away at the end of LAN mode", async () => {
  const { hasOfferedLanLinks, isJoinButtonShown, isLanModeOff, paletteFactsOf } = await loadPageModule("palette-presenter.mjs");
  const before = { isServerComputerPage: true, isLanMode: true, lanLinks: [{ url: "https://10.0.0.2:47833/b/a/" }] };
  assert.deepEqual([isJoinButtonShown(before), hasOfferedLanLinks(before)], [true, true]);
  const after = { ...before, ...paletteFactsOf({ isLanMode: false, lanLinks: [] }, ["isLanMode", "lanLinks"]) };
  assert.deepEqual([isJoinButtonShown(after), isLanModeOff(after)], [false, true]);
});

// Spec: IMPS-21, IMPS-743
test("given a stream event with isLanMode that is no boolean, when the facts are read, then isLanMode stays out", async () => {
  const { isLanModeOff, paletteFactsOf } = await loadPageModule("palette-presenter.mjs");
  assert.deepEqual(paletteFactsOf({ isLanMode: "true" }, ["isLanMode"]), {});
  assert.equal(isLanModeOff({ lanLinks: [{ url: "x" }] }), true, "links alone never turn LAN mode on");
});

// Section: the palette

const PALETTE_FACTS = Object.freeze({ unloadAtMs: 99, signal: "reading", lanLinks: [] });

// Spec: FR-226, FR-745, FR-251
test("given a Connected Leader Page with a held scroll, when the palette view is made, then it shows the connection, the Leader role, the idle time, and the held Item", async () => {
  const { paletteViewOf } = await loadPageModule("palette-presenter.mjs");
  const connected = paletteViewOf({ connectionState: "Connected", closedReason: null, isLeader: true, hasHeldTarget: true, facts: PALETTE_FACTS });
  assert.deepEqual([connected.isConnected, connected.isLeader, connected.unloadAtMs, connected.hasHeldItem, connected.isBoardGone],
    [true, true, 99, true, false]);
});

// Spec: FR-226, FR-745
test("given a Retrying Page, when the palette view is made, then it shows no connection, no Leader role, and no idle banner", async () => {
  const { paletteViewOf } = await loadPageModule("palette-presenter.mjs");
  const retrying = paletteViewOf({ connectionState: "Retrying", closedReason: null, isLeader: true, hasHeldTarget: false, facts: PALETTE_FACTS });
  assert.deepEqual([retrying.isConnected, retrying.isLeader, retrying.unloadAtMs], [false, false, null], "no Leader and no idle banner while not connected");
});

// Spec: FR-226, FR-745
test("given a Page Closed by an archive, when the palette view is made, then it shows the gone Board with its text", async () => {
  const { paletteViewOf } = await loadPageModule("palette-presenter.mjs");
  const closed = paletteViewOf({ connectionState: "Closed", closedReason: "archived", isLeader: false, hasHeldTarget: false, facts: PALETTE_FACTS });
  assert.deepEqual([closed.isBoardGone, closed.goneTextId], [true, "TXT-24"]);
});

// Spec: IMPS-21
test("should take from the data of a stream event only the named facts with a value of the right kind", async () => {
  const { paletteFactsOf } = await loadPageModule("palette-presenter.mjs");
  assert.deepEqual(paletteFactsOf({ unsentChangeCount: 3, isAutoSendOn: true, goneReason: "deleted" }, ["unsentChangeCount", "isAutoSendOn"]),
    { unsentChangeCount: 3, isAutoSendOn: true });
  assert.deepEqual(paletteFactsOf({ unsentChangeCount: "3", isAutoSendOn: 1 }, ["unsentChangeCount", "isAutoSendOn"]), {});
  assert.deepEqual(paletteFactsOf({ watchers: { count: 1, names: ["wb-a"] } }, ["watchers"]), { watchers: { count: 1, names: ["wb-a"] } });
  assert.deepEqual(paletteFactsOf({ watchers: { count: 1, names: [5] } }, ["watchers"]), {});
  assert.deepEqual(paletteFactsOf({ unloadAtMs: null }, ["unloadAtMs"]), { unloadAtMs: null });
  assert.deepEqual(paletteFactsOf(null, ["signal"]), {});
});

// Spec: IMPS-203, IMPS-204
test("should end the idle warning when unloadScheduled or streamOpened comes without unloadAtMs", async () => {
  const { paletteFactsOf } = await loadPageModule("palette-presenter.mjs");
  assert.deepEqual(paletteFactsOf({}, ["unloadAtMs"]), { unloadAtMs: null });
  assert.deepEqual(paletteFactsOf({ signal: "waiting" }, ["signal", "unloadAtMs"]), { signal: "waiting", unloadAtMs: null });
  assert.deepEqual(paletteFactsOf({ unloadAtMs: 5000 }, ["unloadAtMs"]), { unloadAtMs: 5000 });
});

// Section: the address and the connection

// Spec: FR-952, FR-671, FR-672
test("the Page reads its Board from its address and keeps the part after # for a new ID", async () => {
  const { boardBaseOf, boardIdOf, urlForBoardIdOf } = await loadPageModule("board-path.mjs");
  assert.deepEqual(boardIdOf("/b/hiring-2/"), { isBoardIdFound: true, boardId: "hiring-2" });
  assert.deepEqual(boardIdOf("/"), { isBoardIdFound: false });
  assert.equal(boardBaseOf("/b/hiring-2/"), "/b/hiring-2");
  assert.equal(boardBaseOf("/"), "");
  assert.equal(urlForBoardIdOf({ search: "", hash: "#t=abc" }, "sales"), "/b/sales/#t=abc");
});

// Section: the cells of the PageConnectionStateMachine

const PAGE_CONNECTION_MACHINE = stateMachines.stateMachines.find((machine) => machine.name === "PageConnectionStateMachine");
// Why: The effect of each transition of state-machines.json, word for word, as the effect name that nextConnectionState gives;
// onConnectionEvent of stream-connection.mjs runs the named effect in the browser (the Playwright tests drive it).
const PAGE_CONNECTION_EFFECTS = Object.freeze({
  "flush, show the state, start the StallTimer": "flush", "flush, start the StallTimer": "flush", "start the RetryTimer": "startRetryTimer",
  notice: "showNotice", "open stream": "openStream",
});
// Why: The reasons of streamCloseAnnounced for each guard; a cell of StreamClosingReceived with no guard takes every reason.
const CLOSING_REASONS = Object.freeze({
  "reason archived or deleted": ["archived", "deleted"], "other reason": ["stopped", "idle"], "": ["archived", "deleted", "stopped", "idle"],
});

function pageConnectionCellNameOf(cell, reason) {
  const guard = cell.guard ? ` [${cell.guard}]` : "";
  const half = reason ? ` (reason ${reason})` : "";
  const outcome = cell.handling ? cell.handling : `-> ${cell.target}`;
  return `PageConnectionStateMachine: given ${cell.source}, when ${cell.trigger}${guard}${half}, then ${outcome}`;
}

// Spec: FR-745, FR-748, IMPS-25, IMPS-325, IMPS-326, IMPS-327
for (const cell of [...PAGE_CONNECTION_MACHINE.transitions.filter((row) => row.source !== "initial"), ...PAGE_CONNECTION_MACHINE.unhandled]) {
  const reasons = cell.trigger === "StreamClosingReceived" ? CLOSING_REASONS[cell.guard || ""] : [null];
  for (const reason of reasons) {
    test(pageConnectionCellNameOf(cell, reason), async () => {
      const { nextConnectionState } = await loadPageModule("connection-state.mjs");
      const wanted = cell.handling
        ? { target: cell.source, effect: cell.handling === "error" ? "error" : null }
        : { target: cell.target, effect: PAGE_CONNECTION_EFFECTS[cell.effect] };
      assert.ok(cell.handling || wanted.effect, `an effect name for "${cell.effect}"`);
      assert.deepEqual({ ...nextConnectionState(cell.source, cell.trigger, reason) }, wanted);
    });
  }
}

// Spec: FR-748, IMPS-25
test("PageConnectionStateMachine: given the initial pseudostate, when the Page starts, then Connecting is the first state of the code", async () => {
  const { CONNECTION_STATES } = await loadPageModule("connection-state.mjs");
  assert.equal(PAGE_CONNECTION_MACHINE.transitions.find((row) => row.source === "initial").target, "Connecting");
  assert.equal(CONNECTION_STATES[0], "Connecting");
});

// Spec: FR-745, FR-748, IMPS-325, IMPS-326, IMPS-327
test("should find a cell for every pair of a state and an event of the PageConnectionStateMachine, with the states and events of the code", async () => {
  const { CONNECTION_EVENTS, CONNECTION_STATES } = await loadPageModule("connection-state.mjs");
  assert.deepEqual([...CONNECTION_STATES], PAGE_CONNECTION_MACHINE.states);
  const cells = [...PAGE_CONNECTION_MACHINE.transitions, ...PAGE_CONNECTION_MACHINE.unhandled].filter((cell) => cell.source !== "initial");
  assert.deepEqual([...new Set(cells.map((cell) => cell.trigger))].sort(), [...CONNECTION_EVENTS].sort());
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  assert.equal(pairs.size, CONNECTION_STATES.length * CONNECTION_EVENTS.length, "every pair has a cell");
  assert.equal(cells.length, 23, "13 transitions, 9 ignore cells, and 1 error cell");
});

// Section: the view

const SCROLL_HOLD_SPEC = machineOf("ScrollHoldStateMachine");

function fakeScrollClock() {
  let nowMs = 0;
  const timers = new Set();
  return {
    monoNowMs: () => nowMs,
    pendingTimers: () => [...timers],
    setTimeout(run, durationMs) {
      const timer = { run, deadlineMs: nowMs + durationMs };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
    },
    advance(durationMs) {
      const deadlineMs = nowMs + durationMs;
      for (;;) {
        const timer = [...timers].sort((first, second) => first.deadlineMs - second.deadlineMs)[0];
        if (!timer || timer.deadlineMs > deadlineMs) break;
        nowMs = timer.deadlineMs;
        timers.delete(timer);
        timer.run();
      }
      nowMs = deadlineMs;
    },
  };
}

// Spec: FR-250, FR-1268, IMPS-772
test("the scroll hold table matches the JSON master", async () => {
  const { SCROLL_HOLD_STATE_MACHINE } = await loadPageModule("scroll-hold.mjs");
  assertMachineCells(assert, SCROLL_HOLD_STATE_MACHINE);
});

// Spec: FR-250, FR-1268, IMPS-772
for (const cell of cellsOf(SCROLL_HOLD_SPEC)) {
  test(cellTitleOf(SCROLL_HOLD_SPEC.name, cell), async () => {
    const { createEventDispatcher } = await loadPageModule("event-dispatcher.mjs");
    const { createScrollHold } = await loadPageModule("scroll-hold.mjs");
    const clock = fakeScrollClock();
    const errors = [];
    const dispatcher = createEventDispatcher({ reportError: (error) => errors.push(error) });
    const hold = createScrollHold({ clock, dispatcher });
    const send = (trigger) => dispatcher.dispatchExternalEvent(() => hold.receiveEvent(trigger));
    assert.equal(hold.isHolding(), false);
    if (cell.source === "Holding") send("HoldRequested");
    assert.equal(hold.isHolding(), cell.source === "Holding");
    const [formerTimer] = clock.pendingTimers();

    if (cell.trigger === "ScrollHoldTimerExpired" && formerTimer) clock.advance(5000);
    else send(cell.trigger);

    assert.equal(hold.isHolding(), cell.target === "Holding");
    const pendingTimers = clock.pendingTimers();
    if (cell.effect) {
      assert.equal(pendingTimers.length, 1);
      assert.notEqual(pendingTimers[0], formerTimer);
      assert.equal(pendingTimers[0].deadlineMs, 5000);
    } else {
      assert.deepEqual(pendingTimers, []);
    }
    assert.deepEqual(errors, []);
  });
}

// Spec: IMPS-772
test("a hold request changes the state before its timer is started", async () => {
  const { createEventDispatcher } = await loadPageModule("event-dispatcher.mjs");
  const { createScrollHold } = await loadPageModule("scroll-hold.mjs");
  const clock = fakeScrollClock();
  const dispatcher = createEventDispatcher();
  const hold = createScrollHold({ clock, dispatcher });
  let isHoldingDuringRequest;
  let timerCountDuringRequest;

  dispatcher.dispatchExternalEvent(() => {
    hold.receiveEvent("HoldRequested");
    isHoldingDuringRequest = hold.isHolding();
    timerCountDuringRequest = clock.pendingTimers().length;
  });

  assert.equal(isHoldingDuringRequest, true);
  assert.equal(timerCountDuringRequest, 0);
  assert.equal(clock.pendingTimers().length, 1);
});

// Spec: IMPS-770, IMPS-772
test("a failed clock reservation leaves the hold committed and preserves any previous expiry", async () => {
  const { createEventDispatcher } = await loadPageModule("event-dispatcher.mjs");
  const { createScrollHold } = await loadPageModule("scroll-hold.mjs");
  const clock = fakeScrollClock();
  const failure = new Error("clock reservation failed");
  const errors = [];
  let canReserve = false;
  const dispatcher = createEventDispatcher({ reportError: (error) => errors.push(error) });
  const hold = createScrollHold({
    dispatcher,
    clock: {
      monoNowMs: clock.monoNowMs,
      clearTimeout: clock.clearTimeout,
      setTimeout(run, durationMs) {
        if (!canReserve) throw failure;
        return clock.setTimeout(run, durationMs);
      },
    },
  });
  const requestHold = () => dispatcher.dispatchExternalEvent(() => hold.receiveEvent("HoldRequested"));

  requestHold();
  assert.equal(hold.isHolding(), true);
  assert.deepEqual(clock.pendingTimers(), []);

  canReserve = true;
  requestHold();
  const [reservation] = clock.pendingTimers();
  clock.advance(1000);
  canReserve = false;
  requestHold();
  assert.equal(hold.isHolding(), true);
  assert.deepEqual(clock.pendingTimers(), [reservation]);
  clock.advance(4000);
  assert.equal(hold.isHolding(), false);
  assert.deepEqual(errors, [failure, failure]);
});

function screenBoxOf(box, view) {
  return {
    left: (box.x + view.scrollX) * view.zoom, top: (box.y + view.scrollY) * view.zoom,
    right: (box.x + box.width + view.scrollX) * view.zoom, bottom: (box.y + box.height + view.scrollY) * view.zoom,
  };
}

const VIEW = Object.freeze({ scrollX: 0, scrollY: 0, zoom: 1, width: 1000, height: 700 });

async function scrollerPageOf(elements) {
  const { createViewScroller } = await loadPageModule("view-scroller.mjs");
  const { paletteViewOf } = await loadPageModule("palette-presenter.mjs");
  const clock = fakeScrollClock();
  const page = { clock, appState: { ...VIEW, zoom: { value: VIEW.zoom } }, paletteViews: [], errors: [], isEditingText: false, isPointerDown: false };
  const api = { getAppState: () => page.appState, getSceneElements: () => elements };
  page.scroller = createViewScroller({
    getApi: () => api,
    getCommonBounds: boundsOfBoxes,
    updateView: (nextView) => { page.appState = { ...page.appState, ...nextView }; },
    isViewJumpNeeded: () => true,
    readClockMs: clock.monoNowMs,
    isEditing: () => page.isEditingText || page.isPointerDown,
    clock,
    reportError: (error) => page.errors.push(error),
    noteDebug: () => {},
    showPalette: () => {
      page.paletteViews.push(paletteViewOf({ connectionState: "Connected", facts: PALETTE_FACTS, hasHeldTarget: page.scroller.hasHeldTarget() }));
    },
    focusBoard: () => {},
  });
  return page;
}

// Spec: FR-250, FR-251, FR-1145
test("should hold a scroll while a text editor is open or for 5 s after the last scroll hold input", async () => {
  const drawing = elementOf("drawing", { y: 3000 });
  const page = await scrollerPageOf([drawing]);
  const originalView = page.appState;

  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), false);
  page.appState = originalView;

  page.isEditingText = true;
  page.clock.advance(100000);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), true);
  page.scroller.onScrollRequested({ region: { x: 6000, y: 3000, width: 100, height: 100 } });
  assert.equal(page.scroller.hasHeldTarget(), true);
  assert.deepEqual(page.appState, originalView);
  page.isEditingText = false;
  page.clock.advance(5000);

  page.scroller.notePersonInput("keydown");
  page.clock.advance(4999);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), true);

  page.clock.advance(1);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), false);
  assert.notDeepEqual(page.appState, originalView);
  assert.deepEqual(page.errors, []);
});

// Spec: FR-250, FR-251, FR-1145
test("given a pointer held down for six seconds, when scrolling is requested, then the Page holds the view", async () => {
  const drawing = elementOf("drawing", { y: 3000 });
  const region = { x: 6000, y: 3000, width: 100, height: 100 };
  const page = await scrollerPageOf([drawing]);
  const originalView = page.appState;

  page.isPointerDown = true;
  page.scroller.notePersonInput("pointerdown");
  page.clock.advance(6000);
  assert.deepEqual(page.clock.pendingTimers(), []);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), true);
  assert.deepEqual(page.appState, originalView);

  page.scroller.onScrollRequested({ region });
  assert.equal(page.scroller.hasHeldTarget(), true);
  assert.deepEqual(page.appState, originalView);

  page.isPointerDown = false;
  page.scroller.notePersonInput("pointerup");
  page.clock.advance(4999);
  page.scroller.showNew("drawing", [drawing]);
  assert.deepEqual(page.appState, originalView);

  page.clock.advance(1);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), false);
  assert.notDeepEqual(page.appState, originalView);
  assert.deepEqual(page.errors, []);
});

// Spec: FR-250, FR-1143, FR-1145, FR-1268, IMPS-772
test("a scroll request can move after the Person hold expires while the request hold still defers an automatic scroll", async () => {
  const drawing = elementOf("drawing", { y: 5000 });
  const region = { x: 4000, y: 1000, width: 200, height: 100 };
  const page = await scrollerPageOf([drawing]);
  const originalView = page.appState;

  page.scroller.notePersonInput("wheel");
  page.clock.advance(1000);
  page.scroller.onScrollRequested({ region });
  assert.equal(page.scroller.hasHeldTarget(), true);
  assert.deepEqual(page.appState, originalView);

  page.clock.advance(4000);
  page.scroller.onScrollRequested({ region });
  const requestedView = page.appState;
  assert.equal(page.scroller.hasHeldTarget(), false);
  assert.notDeepEqual(requestedView, originalView);

  page.clock.advance(1000);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), true);
  assert.deepEqual(page.appState, requestedView);

  page.clock.advance(4000);
  page.scroller.showNew("drawing", [drawing]);
  assert.equal(page.scroller.hasHeldTarget(), false);
  assert.notDeepEqual(page.appState, requestedView);
  assert.deepEqual(page.errors, []);
});

// Spec: FR-035, FR-251, FR-1143, FR-1268
test("given scroll_view to a figure, when an Answer arrives one second later, then the figure stays in view and the New answer button appears", async () => {
  const { isInView } = await loadPageModule("view-guard.mjs");
  const region = { x: 4000, y: 1000, width: 200, height: 100 };
  const answer = elementOf("answer", { type: "text", y: 2000 });
  const laterAnswer = elementOf("later-answer", { type: "text", y: 5000 });
  const page = await scrollerPageOf([answer, laterAnswer]);

  page.scroller.onScrollRequested({ region });
  const figureView = page.appState;
  assert.equal(isInView(region, { ...figureView, zoom: figureView.zoom.value }), true);
  assert.equal(page.paletteViews.at(-1).hasHeldItem, false);

  page.clock.advance(1000);
  page.scroller.showNew("answer", [answer]);
  assert.deepEqual(page.appState, figureView);
  assert.equal(page.paletteViews.at(-1).hasHeldItem, true);

  page.clock.advance(4000);
  page.scroller.showNew("answer", [laterAnswer]);
  assert.equal(page.paletteViews.at(-1).hasHeldItem, false);
  assert.equal(isInView(laterAnswer, { ...page.appState, zoom: page.appState.zoom.value }), true);
});

// Spec: FR-107, FR-250, FR-251, FR-778, FR-779
test("given wheel, hand-tool, zoom, key or click input, when a drawing arrives during the hold, then the New answer button offers the drawing", async () => {
  const drawing = elementOf("drawing", { y: 3000 });
  const actions = [
    { name: "wheel scroll", events: ["wheel"], view: { scrollY: -100 } },
    { name: "hand-tool pan", events: ["pointerdown", "pointerup"], view: { scrollX: -300, scrollY: -400 } },
    { name: "zoom in button", events: ["pointerdown", "pointerup"], view: { zoom: { value: 1.2 } } },
    { name: "wheel zoom out", events: ["wheel"], view: { zoom: { value: 0.8 } } },
    { name: "key", events: ["keydown"], view: {} },
    { name: "click", events: ["pointerdown", "pointerup"], view: {} },
  ];
  for (const { name, events, view } of actions) {
    const page = await scrollerPageOf([drawing]);
    for (const event of events) {
      page.clock.advance(6000);
      page.scroller.notePersonInput(event);
    }
    page.appState = { ...page.appState, ...view };
    const personView = page.appState;

    page.clock.advance(1000);
    page.scroller.showNew("drawing", [drawing]);
    assert.deepEqual(page.appState, personView, name);
    assert.equal(page.paletteViews.at(-1).hasHeldItem, true, name);

    page.scroller.showHeldItem();
    assert.notDeepEqual(page.appState, personView, name);
    assert.equal(page.paletteViews.at(-1).hasHeldItem, false, name);
  }
});

// Spec: FR-317, FR-975
test("a new drawing comes whole into view with 40 px around it, at 50% or more", async () => {
  const { isInView, viewOfDrawing } = await loadPageModule("view-guard.mjs");
  const box = { x: 5000, y: 3000, width: 1200, height: 800 };
  assert.equal(isInView(box, VIEW), false);
  const view = { ...VIEW, ...viewOfDrawing(box, VIEW) };
  const at = screenBoxOf(box, view);
  assert.ok(view.zoom >= 0.5 && view.zoom < 1);
  assert.ok(at.left >= 39.9 && at.top >= 39.9 && at.right <= 960.1 && at.bottom <= 660.1, JSON.stringify(at));
  const small = { x: -900, y: -900, width: 100, height: 50 };
  assert.equal(viewOfDrawing(small, VIEW).zoom, 1, "a small drawing does not zoom in");
  assert.equal(viewOfDrawing(small, { ...VIEW, zoom: 0.3 }).zoom, 0.3);
  const large = { x: 100, y: 200, width: 4000, height: 3000 };
  const top = screenBoxOf(large, { ...VIEW, ...viewOfDrawing(large, VIEW) });
  assert.deepEqual([Math.round(top.left), Math.round(top.top)], [40, 40], "the top left of a large drawing");
});

// Spec: IMPS-763, SCN-599
// Why: In the run of 2026-12-26, a WebKit Page got the second drawing before the first frame of the move to the first one; it
// checked the second drawing against the view of that moment, did not scroll, and the move then ended at the first drawing.
test("given a move of the view toward a far drawing that has not moved the view yet, when a drawing in the view of that moment comes, then the end of the move decides and the drawing needs a scroll", async () => {
  const { isInView, viewAfterMoveOf, viewOfDrawing } = await loadPageModule("view-guard.mjs");
  const far = { x: 6000, y: 4000, width: 200, height: 100 };
  const near = { x: 0, y: 0, width: 200, height: 100 };
  const endOfMove = viewAfterMoveOf(VIEW, viewOfDrawing(far, VIEW));
  assert.equal(isInView(near, VIEW), true, "the view of the moment holds the new drawing");
  assert.deepEqual([isInView(near, endOfMove), isInView(far, endOfMove)], [false, true], "the end of the move leaves the new drawing out");
  assert.deepEqual([endOfMove.width, endOfMove.height], [VIEW.width, VIEW.height]);
  assert.deepEqual(viewAfterMoveOf(VIEW, null), VIEW, "with no running move, the view of the moment decides");
});

// Spec: FR-022, IMPS-644
test("the first view shows the whole Board, also with an Item far away", async () => {
  const { isInView, viewOfWhole } = await loadPageModule("view-guard.mjs");
  const far = { x: -300, y: 0, width: 30000, height: 200 };
  const view = { ...VIEW, ...viewOfWhole(far, VIEW) };
  assert.ok(view.zoom < 0.1 && isInView(far, view), JSON.stringify(view));
  assert.equal(viewOfWhole({ x: 0, y: 0, width: 10, height: 10 }, VIEW).zoom, 1);
});

// Spec: FR-809, FR-976
test("a new Answer comes into view with the top of the text that it follows", async () => {
  const { followedTextOf, viewOfAnswer } = await loadPageModule("view-guard.mjs");
  const near = { id: "near", x: 100, y: 2000, width: 200, height: 25 };
  const far = { id: "far", x: 100, y: 1000, width: 200, height: 25 };
  const aside = { id: "aside", x: 3000, y: 2005, width: 200, height: 25 };
  const answer = { x: 140, y: 2033, width: 300, height: 64 };
  assert.equal(followedTextOf(answer, [far, aside, near]).id, "near");
  assert.equal(followedTextOf({ ...answer, y: 9000 }, [far, near]), null);
  const at = { ...VIEW, ...viewOfAnswer(answer, near, VIEW) };
  assert.ok(screenBoxOf(near, at).top >= 0 && screenBoxOf(answer, at).bottom <= 700);
  const high = { id: "high", x: 100, y: 2000, width: 200, height: 900 };
  const below = { ...answer, y: 2908 };
  assert.equal(Math.round(screenBoxOf(high, { ...VIEW, ...viewOfAnswer(below, high, VIEW) }).top), 40, "the top of the text at the top of the view");
});

// Section: pictures

const DARK_APP_STATE = Object.freeze({ theme: "dark", exportWithDarkMode: true, exportEmbedScene: true, exportBackground: false, viewBackgroundColor: "#000000", exportScale: 3 });

// Spec: FR-787, IMPS-357
test("given an area, when the picture options are made, then a frame crops the picture to the area with no padding", async () => {
  const { exportOptionsOf } = await loadPageModule("region-render.mjs");
  const cropped = exportOptionsOf({ region: { x: -20, y: 5, width: 300, height: 220 } }, DARK_APP_STATE);
  assert.deepEqual(["x", "y", "width", "height"].map((key) => cropped.exportingFrame[key]), [-20, 5, 300, 220]);
  assert.equal("exportPadding" in cropped, false);
});

// Spec: FR-529, IMPS-357
test("given no area, when the picture options are made, then the picture gets the padding", async () => {
  const { EXPORT_PADDING_PX, exportOptionsOf } = await loadPageModule("region-render.mjs");
  assert.equal(exportOptionsOf({ region: null }, DARK_APP_STATE).exportPadding, EXPORT_PADDING_PX);
});

// Spec: FR-994, FR-995, IMPS-358
test("given the dark theme, when the picture options are made, then the picture holds no scene and has the light colors", async () => {
  const { exportOptionsOf } = await loadPageModule("region-render.mjs");
  const cropped = exportOptionsOf({ region: { x: -20, y: 5, width: 300, height: 220 } }, DARK_APP_STATE);
  const { theme, exportWithDarkMode, exportEmbedScene, exportBackground, viewBackgroundColor, exportScale } = cropped.appState;
  assert.deepEqual([theme, exportWithDarkMode, exportEmbedScene, exportBackground, viewBackgroundColor, exportScale], ["light", false, false, true, "#ffffff", 1]);
});

// Spec: FR-403, FR-123
test("should make a Screenshot at twice the size with at most 2000 px on the long side, times its scale", async () => {
  const { pictureSizeOf } = await loadPageModule("region-render.mjs");
  assert.deepEqual(pictureSizeOf({ jobKind: "screenshot", scale: 1 }, 400, 200), { width: 800, height: 400, scale: 2 });
  assert.equal(pictureSizeOf({ jobKind: "screenshot", scale: 1 }, 10000, 100).width, 2000);
  assert.equal(pictureSizeOf({ jobKind: "screenshot", scale: 0.5 }, 10000, 100).width, 1000);
});

// Spec: FR-825
test("should make an export at its scale with at most 8000 px on the long side", async () => {
  const { pictureSizeOf } = await loadPageModule("region-render.mjs");
  assert.deepEqual(pictureSizeOf({ jobKind: "export", scale: 1 }, 400, 200), { width: 400, height: 200, scale: 1 });
  assert.equal(pictureSizeOf({ jobKind: "export", scale: 4 }, 400, 200).width, 1600);
  assert.equal(pictureSizeOf({ jobKind: "export", scale: 4 }, 3000, 200).width, 8000);
});

const SCENE_WITH_LABEL = Object.freeze([elementOf("a"), elementOf("label", { type: "text", containerId: "a" }), elementOf("b")]);

// Spec: FR-275, IMPS-356
test("given listed Items, when the Elements of an export are picked, then the listed Items come with their labels", async () => {
  const { elementsOfJob } = await loadPageModule("region-render.mjs");
  assert.deepEqual(elementsOfJob({ elementIds: ["a"] }, SCENE_WITH_LABEL).map((each) => each.id), ["a", "label"]);
});

// Spec: FR-403, IMPS-356
test("given no listed Items, when the Elements of a Screenshot are picked, then every Element comes", async () => {
  const { elementsOfJob } = await loadPageModule("region-render.mjs");
  assert.equal(elementsOfJob({}, SCENE_WITH_LABEL).length, 3);
});

// Spec: FR-835, FR-279
test("the size of an imported SVG follows the order of FR-835", async () => {
  const { svgSizeOf } = await loadPageModule("svg-size.mjs");
  const rows = [
    ["width=\"300\" height=\"200\"", 2000, [300, 200]],
    ["width='10in' height='5in'", 2000, [960, 480]],
    ["viewBox=\"0 0 40 20\"", 2000, [40, 20]],
    ["width=\"300\" viewBox=\"0,0,40,20\"", 2000, [300, 150]],
    ["height=\"2.54cm\" viewBox=\"0 0 40 20\"", 2000, [192, 96]],
    ["width=\"100%\"", 2000, [1600, 1600]],
    ["width=\"100%\" height=\"100%\" viewBox=\"0 0 40 20\"", 2000, [40, 20]],
    ["width=\"10em\" height=\"auto\"", 2000, [1600, 1600]],
    ["", 1200, [1200, 1200]],
    ["width=\"0\"", 2000, null],
    ["width=\"10\" height=\"-5\"", 2000, null],
  ];
  for (const [attributes, windowWidth, wanted] of rows) {
    const text = `<?xml version="1.0"?>\n<!-- <svg width="1"> -->\n<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="7" height="7"/></svg>`;
    const found = svgSizeOf(text, windowWidth);
    assert.deepEqual(found.isSizeFound ? [Math.round(found.size.width), Math.round(found.size.height)] : null, wanted, attributes);
  }
  assert.deepEqual(svgSizeOf("<p>no picture</p>", 2000), { isSizeFound: false });
});

// Spec: IMPS-396
test("svgWithSize should put the size on the root of the SVG and change nothing else", async () => {
  const { svgSizeOf, svgWithSize } = await loadPageModule("svg-size.mjs");
  const text = "<svg viewBox=\"0 0 4 2\" width=\"100%\" stroke-width=\"3\"><rect width=\"7\"/></svg>";
  const copy = svgWithSize(text, { width: 40, height: 20 });
  assert.deepEqual(svgSizeOf(copy, 2000), { isSizeFound: true, size: { width: 40, height: 20 } });
  assert.ok(copy.includes("stroke-width=\"3\"") && copy.includes("<rect width=\"7\"/>") && !copy.includes("100%"), copy);
  assert.deepEqual(svgSizeOf(svgWithSize("<svg/>", { width: 5, height: 6 }), 2000), { isSizeFound: true, size: { width: 5, height: 6 } });
});

// Section: paste and drop

// Spec: FR-303, FR-795, FR-972, FR-1008, FR-1010, IMPS-560
test("the kind of a pasted text decides who takes the paste", async () => {
  const { pasteKindOf } = await loadPageModule("scene-import.mjs");
  const refused = (reason) => ({ kind: "refused", reason });
  assert.deepEqual(pasteKindOf("x".repeat(50000)), { kind: "plain" });
  assert.deepEqual(pasteKindOf("x".repeat(50001)), refused("plainChars"));
  assert.deepEqual(pasteKindOf(""), { kind: "plain" });
  for (const type of ["excalidraw/clipboard", "excalidraw"]) {
    const text = JSON.stringify({ type, elements: [], note: "y".repeat(200000) });
    assert.equal(pasteKindOf(text).kind, "json", type);
    assert.deepEqual(pasteKindOf(text.slice(0, -1)), refused("plainChars"), "a broken JSON is a plain text");
  }
  assert.deepEqual(pasteKindOf(JSON.stringify({ type: "other", elements: [], note: "y".repeat(60000) })), refused("plainChars"));
  assert.deepEqual(pasteKindOf("{\"type\":\"other\"}"), { kind: "plain" });
  assert.deepEqual(pasteKindOf(markdownOf("<svg></svg>")), { kind: "figure", svgText: "<svg></svg>" });
  const start = "![a](data:image/svg+xml;base64,";
  assert.equal(pasteKindOf(`${start}${"A".repeat(5000000 - start.length - 1)})`).kind, "figure", "at the limit");
  assert.deepEqual(pasteKindOf(`${start}${"A".repeat(5000000 - start.length)})`), refused("figureChars"));
});

// Spec: FR-973, IMPS-367
test("given an SVG, when its scene is read, then a packed scene comes out, no payload gives none, and a broken payload is malformed", async () => {
  const { sceneOfSvg } = await loadPageModule("scene-import.mjs");
  const scene = sceneWith([elementOf("a", { text: "\u65e5\u672c" })]);
  const svg = svgOf(packedPayloadOf(JSON.stringify(scene)));
  assert.deepEqual(await sceneOfSvg(svg), { kind: "scene", scene });
  assert.deepEqual(await sceneOfSvg("<svg></svg>"), { kind: "none" });
  assert.deepEqual(await sceneOfSvg(svgOf("{")), { kind: "refused", reason: "malformed" });
});

// Spec: FR-796, IMPS-367
test("given a small SVG whose scene inflates above the limit, when its scene is read, then sceneBytes refuses it while it inflates", async () => {
  const { sceneOfSvg } = await loadPageModule("scene-import.mjs");
  const bomb = svgOf(packedPayloadOf(JSON.stringify(sceneWith([elementOf("a", { text: "0".repeat(3000000) })]))));
  assert.ok(bomb.length < 100000, `${bomb.length}`);
  assert.deepEqual(await sceneOfSvg(bomb, 1000000), { kind: "refused", reason: "sceneBytes" });
  assert.equal((await sceneOfSvg(bomb)).kind, "scene");
});

// Summary: droppedSceneParts shall return a scene, its packed payload, a PNG chunk that holds the payload, and the chunks of a plain PNG.
function droppedSceneParts() {
  const scene = sceneWith([elementOf("a")]);
  const payload = packedPayloadOf(JSON.stringify(scene));
  const chunk = Buffer.concat([Buffer.from(`${SCENE_MIME}\0`, "latin1"), Buffer.from(payload, "latin1")]);
  const picture = [["IHDR", Buffer.alloc(13)], ["tEXt", Buffer.from("Comment\0x")], ["IDAT", Buffer.alloc(40)]];
  return { scene, payload, chunk, picture };
}

// Spec: FR-295, FR-791
test("should take the scene out of a dropped PNG, SVG, or .excalidraw file", async () => {
  const { sceneOfFile } = await loadPageModule("scene-import.mjs");
  const { scene, payload, chunk, picture } = droppedSceneParts();
  assert.deepEqual(await sceneOfFile(fileOf("a.png", "image/png", pngOf([...picture, ["tEXt", chunk]]))), { kind: "scene", scene });
  assert.deepEqual(await sceneOfFile(fileOf("a.png", "", pngOf([...picture, ["tEXt", chunk]]))), { kind: "scene", scene }, "a file with no type");
  assert.deepEqual(await sceneOfFile(fileOf("a.svg", "image/svg+xml", svgOf(payload))), { kind: "scene", scene });
  assert.deepEqual(await sceneOfFile(fileOf("a.excalidraw", "", JSON.stringify(scene))), { kind: "scene", scene });
});

// Spec: FR-971
test("given a dropped file with no scene or of another kind, when it is read, then it gives no scene and goes on to Excalidraw", async () => {
  const { isPossibleSceneFile, sceneOfFile } = await loadPageModule("scene-import.mjs");
  const { picture } = droppedSceneParts();
  assert.deepEqual(await sceneOfFile(fileOf("a.png", "image/png", pngOf(picture))), { kind: "none" });
  assert.deepEqual(await sceneOfFile(fileOf("a.txt", "text/plain", "hello")), { kind: "none" });
  assert.equal(isPossibleSceneFile({ name: "a.jpg", type: "image/jpeg" }), false);
  assert.equal(isPossibleSceneFile({ name: "a.excalidrawlib", type: "" }), false);
  assert.equal(isPossibleSceneFile({ name: "a.excalidraw", type: "" }), true);
});

// Spec: FR-987, FR-988
test("given small limits, when a dropped SVG or .excalidraw file is read, then figureChars refuses it, also when only its head is read", async () => {
  const { sceneOfFile } = await loadPageModule("scene-import.mjs");
  const { scene, payload } = droppedSceneParts();
  const limits = { figureChars: 100, sceneBytes: 1000 };
  const refused = { kind: "refused", reason: "figureChars" };
  assert.deepEqual(await sceneOfFile(fileOf("a.svg", "image/svg+xml", svgOf(payload)), limits), refused);
  assert.deepEqual(await sceneOfFile(fileOf("a.excalidraw", "", JSON.stringify(scene, null, 4)), limits), refused);
  assert.deepEqual(await sceneOfFile(fileOf("a.excalidraw", "", JSON.stringify(sceneWith(Array(50).fill(elementOf("a"))))), limits), refused, "a file of which only the head is read");
});

// Summary: sceneWithRefusedParts shall return a scene with a link, the marks of the Board, kinds and pictures that a Board
// does not take, a deleted Element, and a frame.
function sceneWithRefusedParts() {
  return sceneWith([
    elementOf("a", { link: "https://example.com/" }),
    elementOf("b", { customData: { grwbKind: "answer", grwbFigure: "fig-1", grwbMermaidKind: "pie", own: 1 } }),
    elementOf("c", { type: "embeddable" }), elementOf("d", { type: "iframe" }), elementOf("e", { type: "spaceship" }),
    elementOf("f", { type: "image", fileId: "svgfile1" }), elementOf("g", { type: "image", fileId: "pngfile1" }), elementOf("h", { isDeleted: true }),
    elementOf("i", { type: "frame" }), elementOf("j", { frameId: "i" }),
  ], { files: {
    svgfile1: { id: "svgfile1", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AAAA" },
    pngfile1: { id: "pngfile1", mimeType: "image/png", dataURL: PNG_URL, created: 1 },
    pngfile2: { id: "pngfile2", mimeType: "image/png", dataURL: PNG_URL },
  } });
}

// Spec: FR-985, FR-1011, FR-1012, FR-083, IMPS-561
test("given a pasted JSON, when it is cleaned, then it loses the link, the marks, and the parts that a Board does not take, and counts them", async () => {
  const { REFUSED_IN_JSON, cleanScene } = await loadPageModule("scene-import.mjs");
  const cleaned = cleanScene(sceneWithRefusedParts(), REFUSED_IN_JSON);
  assert.deepEqual(cleaned.elements.map((each) => each.id), ["a", "b", "g", "j"]);
  assert.ok(cleaned.elements.every((each) => each.link === null && each.frameId === null));
  assert.deepEqual(cleaned.elements[1].customData, { own: 1 });
  assert.deepEqual(Object.keys(cleaned.files), ["pngfile1"]);
  assert.deepEqual(cleaned.leftOut, {
    droppedCountByType: { embeddable: 1, iframe: 1, frame: 1 }, droppedCountByReason: { unknownType: 1, imageWithoutFile: 1 }, clearedLinkCount: 1,
  });
});

// Spec: FR-1013
test("given the parts left out of a paste, when the notice is made, then it names their kinds and numbers, or says nothing when none is left out", async () => {
  const { REFUSED_IN_JSON, cleanScene, leftOutText } = await loadPageModule("scene-import.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  const cleaned = cleanScene(sceneWithRefusedParts(), REFUSED_IN_JSON);
  assert.deepEqual(leftOutText(texts, cleaned.leftOut, 4), {
    isLeftOut: true, text: "Added without 1 link, 1 embeddable, 1 iframe, 1 frame, 1 unknown type, and 1 image: a board does not take them.",
  });
  const malformed = { droppedCountByType: {}, droppedCountByReason: { malformed: 2 }, clearedLinkCount: 0 };
  assert.equal(leftOutText(texts, malformed, 0).text, "Nothing was added: a board does not take 2 damaged items.");
  assert.deepEqual(leftOutText(texts, { droppedCountByType: {}, droppedCountByReason: {}, clearedLinkCount: 0 }, 4), { isLeftOut: false });
});

// Spec: FR-985, FR-791
test("given a dropped file with a frame, when it is cleaned, then it keeps its frames", async () => {
  const { REFUSED_IN_FILE, cleanScene } = await loadPageModule("scene-import.mjs");
  assert.ok(cleanScene(sceneWithRefusedParts(), REFUSED_IN_FILE).elements.some((each) => each.type === "frame"), "a dropped file keeps its frames");
});

// Spec: FR-083, FR-986
test("should keep a pasted picture file with no time of creation without a made-up time", async () => {
  const { REFUSED_IN_JSON, cleanScene } = await loadPageModule("scene-import.mjs");
  const scene = sceneWith([elementOf("g", { type: "image", fileId: "pngfile2" })], {
    files: { pngfile2: { id: "pngfile2", mimeType: "image/png", dataURL: PNG_URL } },
  });
  assert.deepEqual(cleanScene(scene, REFUSED_IN_JSON).files.pngfile2, { id: "pngfile2", mimeType: "image/png", dataURL: PNG_URL });
});

// Spec: FR-1011, IMPS-27, IMPS-561
test("the Page leaves out the same parts of a drawing as the Server does of a file", async () => {
  const { REFUSED_IN_JSON, cleanScene } = await loadPageModule("scene-import.mjs");
  const faults = [
    {}, { id: "" }, { id: "x".repeat(65) }, { version: -1 }, { version: 1.5 }, { version: 1e13 }, { versionNonce: "1" }, { x: "1" }, { x: 1e10 }, { width: 1e400 },
    { fontFamily: "Arial" }, { text: 5 }, { text: "ok" }, { customData: [] }, { isDeleted: 1 }, { points: [null] }, { points: [[0, 0], [1, "a"]] }, { points: [[0, 0], [1, 1]] },
    { points: Array(50001).fill([0, 0]) }, { startBinding: {} }, { endBinding: { elementId: "q" } }, { boundElements: [{}] }, { boundElements: [{ id: "z", type: "text" }] },
    { groupIds: [1] }, { groupIds: ["g"] }, { type: "draw" }, { type: "selection" }, { type: "magicframe" }, { type: "freedraw", points: [] }, { link: "https://example.com/" },
    { type: "image", fileId: "missing1" }, { type: "image", fileId: "goodfile" },
  ].map((extra, i) => elementOf(`e${i}`, extra));
  const files = { goodfile: { id: "goodfile", mimeType: "image/png", dataURL: PNG_URL, created: 1 } };
  const theirs = cleanElements([...faults, 7, null], ["frame", "magicframe", "embeddable", "iframe"], (id) => Boolean(files[id] && parsedImageFile(files[id]).file));
  const ours = cleanScene(sceneWith([...faults, 7, null], { files }), REFUSED_IN_JSON);
  const { droppedCountByType, droppedCountByReason, clearedLinkCount } = ours.leftOut;
  const serverKeys = { unknownType: "unknown", imageWithoutFile: "image", malformed: "bad" };
  const oursFlat = { ...droppedCountByType, ...(clearedLinkCount > 0 ? { link: clearedLinkCount } : {}) };
  for (const [reason, count] of Object.entries(droppedCountByReason)) oursFlat[serverKeys[reason]] = count;
  assert.deepEqual(oursFlat, theirs.leftOut);
  assert.deepEqual(ours.elements.map((each) => each.id), theirs.elements.map((each) => each.id));
  const hand = cleanScene(sceneWith([{ type: "rectangle", x: 0, y: 0, width: 5, height: 5 }]), REFUSED_IN_JSON);
  assert.equal(hand.elements.length, 1, "a drawing written by hand may have no id and no version");
});

// Spec: FR-1122, IMPS-688
test("should mark the Elements of a pasted figure and take the mark off again before a send", async () => {
  const { withPasteMark, withoutPasteMark } = await loadPageModule("scene-import.mjs");
  const plain = elementOf("a", { customData: { own: 1 } });
  const marked = withPasteMark(plain);
  assert.notDeepEqual(marked.customData, plain.customData);
  assert.deepEqual(withoutPasteMark(marked), plain);
  assert.equal(withoutPasteMark(plain), plain, "an Element with no mark comes back as it is");
});

// Spec: FR-1122, IMPS-688
test("should tell an Element with the paste mark from one without it", async () => {
  const { hasPasteMark, withPasteMark } = await loadPageModule("scene-import.mjs");
  assert.deepEqual([withPasteMark(elementOf("a")), elementOf("b"), elementOf("c", { customData: null })].map(hasPasteMark), [true, false, false]);
});

// Spec: FR-1014
test("the limit of one body counts the bytes of the Elements", async () => {
  const { isAboveBodyLimit } = await loadPageModule("scene-import.mjs");
  assert.equal(isAboveBodyLimit([{ text: "a".repeat(980) }], 1000), false);
  assert.equal(isAboveBodyLimit([{ text: "a".repeat(1000) }], 1000), true);
  assert.equal(isAboveBodyLimit([{ text: "\u65e5".repeat(400) }], 1000), true);
});

// Spec: FR-795, FR-796, FR-798, FR-973, FR-1009, FR-1014
test("should give each refused paste its words, with the limit in the words of a limit", async () => {
  const { refusalText } = await loadPageModule("scene-import.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  for (const reason of ["plainChars", "figureChars", "sceneBytes", "elementBytes", "malformed", "noScene", "editorOpen"]) {
    assert.match(refusalText(texts, reason), /^Nothing was (pasted|added): /, reason);
  }
  assert.match(refusalText(texts, "plainChars"), /50,000/);
  assert.match(refusalText(texts, "figureChars"), /5,000,000/);
  assert.match(refusalText(texts, "sceneBytes"), /64 MB/);
  assert.match(refusalText(texts, "elementBytes"), /8 MB/);
});

// Section: the step with the Server

const LONG_CHANGE_LIST = Object.freeze(Array.from({ length: 10 }, (_, index) => ({ id: index, text: "\u65e5".repeat(100) })));

// Spec: IMPS-24, FR-020
test("should split a long list into parts that each fit into one request, and keep a short list in one part", async () => {
  const { batchesOf } = await loadPageModule("change-sync.mjs");
  assert.deepEqual(batchesOf([], 100), { batches: [], tooLargeEntries: [] });
  const { batches } = batchesOf([...LONG_CHANGE_LIST, { id: "big", text: "a".repeat(2000) }], 1000);
  assert.deepEqual(batches.flat(), LONG_CHANGE_LIST);
  assert.ok(batches.length > 1 && batches.every((batch) => Buffer.byteLength(JSON.stringify(batch)) <= 1001));
  assert.equal(batchesOf(LONG_CHANGE_LIST, 1e6).batches.length, 1);
});

// Spec: IMPS-24, FR-020
test("given an entry larger than one request, when the list is split, then the entry is named as too large", async () => {
  const { batchesOf } = await loadPageModule("change-sync.mjs");
  const { tooLargeEntries } = batchesOf([...LONG_CHANGE_LIST, { id: "big", text: "a".repeat(2000) }], 1000);
  assert.deepEqual(tooLargeEntries.map((each) => each.id), ["big"]);
});

// Summary: vanishedPlanOfCopies shall return the plan of vanishedOf for copies of which only "here" is still in the scene.
async function vanishedPlanOfCopies() {
  const { vanishedOf } = await loadPageModule("change-sync.mjs");
  const copies = new Map([
    ["here", elementOf("here")], ["lost", elementOf("lost")], ["deleted", elementOf("deleted", { isDeleted: true })],
    ["click", elementOf("click", { width: 0, height: 0 })], ["dot", elementOf("dot", { type: "line", points: [[0, 0]] })],
  ]);
  return vanishedOf(copies.keys(), new Set(["here"]), copies);
}

// Spec: FR-793, IMPS-363
test("given an Element that vanished from the scene without a deletion, when the Page checks, then the Element comes back", async () => {
  const { restored } = await vanishedPlanOfCopies();
  assert.deepEqual(restored.map((each) => each.id), ["lost"]);
});

// Spec: FR-793, IMPS-363
test("given a vanished Element that nobody can see, when the Page checks, then the Element gets a deletion", async () => {
  const { dropped } = await vanishedPlanOfCopies();
  assert.deepEqual(dropped.map((each) => each.id), ["click", "dot"]);
});

// Spec: FR-793, IMPS-363, IMPS-364
test("given a vanished Element that nobody can see, when its deletion is made, then the deletion is the next version of the last copy", async () => {
  const { tombstoneOf } = await loadPageModule("change-sync.mjs");
  const copy = elementOf("click", { version: 4, width: 0, height: 0 });
  assert.deepEqual(tombstoneOf(copy, 77), { ...copy, isDeleted: true, version: 5, versionNonce: 77 });
  assert.equal(copy.isDeleted, false, "the copy stays as it was");
});

// Spec: FR-020, IMPS-23
test("a new version is the layout of Excalidraw only within the settle time after the Page showed the Element and before any input", async () => {
  const { LAYOUT_SETTLE_MS, isLayoutOnlyAt } = await loadPageModule("change-sync.mjs");
  const settlingSinceMs = 10000;
  assert.equal(isLayoutOnlyAt({ settlingSinceMs, nowMs: settlingSinceMs + LAYOUT_SETTLE_MS, lastInputMs: 0 }), true);
  assert.equal(isLayoutOnlyAt({ settlingSinceMs, nowMs: settlingSinceMs + LAYOUT_SETTLE_MS + 1, lastInputMs: 0 }), false, "after the settle time");
  assert.equal(isLayoutOnlyAt({ settlingSinceMs, nowMs: settlingSinceMs + 1, lastInputMs: settlingSinceMs }), false, "an input at that time is of the Person");
  assert.equal(isLayoutOnlyAt({ settlingSinceMs: undefined, nowMs: 1, lastInputMs: 0 }), false, "an Element that the Page did not show");
});

// Spec: FR-020, FR-793, IMPS-23
test("given the Elements of the scene at a look, when the Page tells their changes, then only a change of a Person goes out", async () => {
  const { elementChangeOf } = await loadPageModule("change-sync.mjs");
  const known = { isConfirmed: true, confirmedVersion: 2, isRefused: false, isLayoutOnly: false };
  const unknown = { isConfirmed: false, confirmedVersion: undefined, isRefused: false, isLayoutOnly: false };
  assert.equal(elementChangeOf(elementOf("same", { version: 2 }), known), "unchanged");
  assert.equal(elementChangeOf(elementOf("refused", { version: 3 }), { ...known, isRefused: true }), "unchanged");
  assert.equal(elementChangeOf(elementOf("moved", { version: 3 }), known), "changed");
  assert.equal(elementChangeOf(elementOf("laidOut", { version: 3 }), { ...known, isLayoutOnly: true }), "layout");
  assert.equal(elementChangeOf(elementOf("made"), unknown), "new");
  assert.equal(elementChangeOf(elementOf("madeWhileSettling"), { ...unknown, isLayoutOnly: true }), "new", "the layout counts only for a known Element");
  assert.equal(elementChangeOf(elementOf("deleted", { isDeleted: true }), unknown), "gone");
  assert.equal(elementChangeOf(elementOf("click", { width: 0, height: 0 }), unknown), "gone");
});

// Spec: FR-1046, FR-1047, FR-1122
test("given a new Element of a Person with a link, a mark of a Board, or the paste mark, when the Page cleans it, then the three go as on the Server", async () => {
  const { cleanedFieldsOf, isUnclean } = await loadPageModule("change-sync.mjs");
  const { withPasteMark } = await loadPageModule("scene-import.mjs");
  const linked = elementOf("linked", { link: "https://example.com" });
  const marked = elementOf("marked", { customData: { grwbKind: "answer", own: 1 } });
  const pasted = withPasteMark(elementOf("pasted"));
  assert.deepEqual([linked, marked, pasted, elementOf("plain")].map(isUnclean), [true, true, true, false]);
  assert.deepEqual(cleanedFieldsOf(marked), { link: null, customData: { own: 1 } });
  assert.deepEqual(cleanedFieldsOf(pasted), { link: null, customData: {} });
});

// Spec: FR-1244, FR-1245, IMPS-747, IMPS-748, SCN-657
test("given an unsaved Answer and an Item linked while no Server ran, when the stream opens again on a Server without them, then the Page sends both as new Elements and cleans the mark and the link", async () => {
  const { cleanedFieldsOf, elementChangeOf, isUnclean, openPlanOf } = await loadPageModule("change-sync.mjs");
  const answer = elementOf("answer", { type: "text", version: 4, customData: { grwbKind: "answer" } });
  const linked = elementOf("linked", { link: "https://example.com/" });
  const plan = openPlanOf({
    local: [answer, linked], server: [], serverVersions: new Map([["answer", 4]]), unsentIds: new Set(["linked"]), partlyTakenIds: new Set(),
  });
  assert.deepEqual([...plan.sendIds].sort(), ["answer", "linked"]);
  const notConfirmed = { isConfirmed: false, confirmedVersion: undefined, isRefused: false, isLayoutOnly: false };
  assert.deepEqual([answer, linked].map((element) => [elementChangeOf(element, notConfirmed), isUnclean(element)]), [["new", true], ["new", true]]);
  assert.deepEqual([cleanedFieldsOf(answer), cleanedFieldsOf(linked)], [{ link: null, customData: {} }, { link: null, customData: undefined }]);
});

// Spec: FR-748, FR-964, FR-1049, IMPS-328
test("after a break, the Page sends what the Server does not have and gives way where only the layout changed", async () => {
  const { openPlanOf } = await loadPageModule("change-sync.mjs");
  const plan = openPlanOf({
    local: [
      elementOf("same", { version: 3 }), elementOf("made"), elementOf("gone", { isDeleted: true }), elementOf("layout", { version: 6 }),
      elementOf("lostByServer", { version: 9 }), elementOf("unsent", { version: 5 }), elementOf("older", { version: 1 }),
      elementOf("refusedNew"), elementOf("refusedChange", { version: 8 }), elementOf("click", { width: 0, height: 0 }),
    ],
    server: [
      elementOf("same", { version: 3 }), elementOf("layout", { version: 5 }), elementOf("lostByServer", { version: 4 }), elementOf("unsent", { version: 4 }),
      elementOf("older", { version: 2 }), elementOf("refusedChange", { version: 7 }),
    ],
    serverVersions: new Map([["same", 3], ["layout", 5], ["lostByServer", 9], ["unsent", 4], ["refusedChange", 7]]),
    unsentIds: new Set(["unsent"]),
    partlyTakenIds: new Set(["refusedNew", "refusedChange"]),
  });
  assert.deepEqual([...plan.sendIds].sort(), ["lostByServer", "made", "unsent"]);
  assert.deepEqual([...plan.takeIds].sort(), ["layout", "refusedChange"]);
  assert.deepEqual([...plan.dropIds], ["refusedNew"]);
});

// Spec: FR-1048, FR-1049, FR-1050
test("given a refused change and a refused new Item, when the Page plans the refusal, then the change goes back to the copy of the Server and the new Item leaves the Page", async () => {
  const { refusalPlanOf } = await loadPageModule("change-sync.mjs");
  const copies = new Map([["old", elementOf("old", { version: 4 })]]);
  const { restored, removedIds } = refusalPlanOf(["old", "new"], copies);
  assert.deepEqual([restored.map((each) => each.version), [...removedIds]], [[4], ["new"]]);
});

// Spec: FR-1045, FR-1078, FR-1079, IMPS-596
test("given refused Items, when the notice is made, then it tells the Person what happened and why, with one reason line", async () => {
  const { refusedElementsText } = await loadPageModule("change-sync.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  const text = (removedCount, restoredCount, reasons, isMorePossible = false) => refusedElementsText(texts, { removedCount, restoredCount, reasons, isMorePossible });
  assert.equal(text(1, 0, ["boardFull"]), "The board did not take 1 new item, so it is off this page again. Reason: the board is full. Ask Claude for a new board.");
  assert.equal(text(0, 1, ["points"]), "The board did not take the change of 1 item, so it shows its last saved state. Reason: a line has more than 50,000 points.");
  assert.match(text(50, 0, Array(50).fill("boardFull"), true), /at least 50 new items, so they are off/);
  assert.equal((text(2, 1, ["type", "type", "x"]).match(/Reason/g) || []).length, 1);
});

// Spec: FR-1045, FR-1078, IMPS-596
test("should name a wrong field of a refused Item as damaged data", async () => {
  const { refusedElementsText } = await loadPageModule("change-sync.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  assert.match(refusedElementsText(texts, { removedCount: 1, restoredCount: 0, reasons: ["version"], isMorePossible: false }), /Reason: the data of an item is damaged\.$/);
});

// Spec: FR-1078, IMPS-404
test("should name an unknown reason of a refused picture as unknown, and a broken picture as damaged", async () => {
  const { refusedFilesText } = await loadPageModule("change-sync.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  assert.match(refusedFilesText(texts, ["somethingNew"]), /Reason: the reason is not known to this page\.$/);
  assert.match(refusedFilesText(texts, ["broken"]), /Reason: the picture is damaged\.$/);
});

// Spec: FR-083, FR-1044, FR-1078
test("the message about a refused picture names the reason in plain words", async () => {
  const { refusedFilesText } = await loadPageModule("change-sync.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  assert.equal(refusedFilesText(texts, ["typeNotAllowed"]),
    "The board did not take 1 picture, so it is off this page again. Reason: a board takes only PNG, JPEG, GIF, and WebP pictures.");
  assert.match(refusedFilesText(texts, ["tooLarge"]), /limit of about 6 MB/);
  assert.match(refusedFilesText(texts, ["noRoom", "noRoom"]), /2 pictures, so they are .*no room for more pictures\.$/);
});

// Spec: FR-1045
test("a short message does not hide the message about a refused Item", async () => {
  const { TOAST_MS, nextToasts, openToastsOf, toastViewOf } = await loadPageModule("toast-presenter.mjs");
  const first = nextToasts([], "refused", TOAST_MS.sticky, 0, true);
  const second = nextToasts(first, "Nothing new.", TOAST_MS.short, 1000, false);
  assert.deepEqual(toastViewOf(second, 1000), { message: "Nothing new.\n\nrefused", durationMs: Infinity, nextEndMs: TOAST_MS.short });
  assert.equal(nextToasts(second, "Nothing new.", TOAST_MS.short, 2000, false).length, 2, "the same text stands once");
  assert.equal(toastViewOf(openToastsOf(second, 1000 + TOAST_MS.short), 9000).message, "refused", "the short one ends by itself");
  const closed = nextToasts(second, "Nothing new.", TOAST_MS.short, 3000, true);
  assert.deepEqual(closed.map((toast) => toast.text), ["Nothing new."], "a message that the Person closed does not come back");
});

// Spec: SCN-602, FR-1146, IMPS-670, IMPS-685
test("SCN-602: No notice after a Send", async () => {
  const { sentToastOf } = await loadPageModule("toast-presenter.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const texts = textsOf(TEXTS_DOCUMENT);
  assert.deepEqual(sentToastOf(texts, { sentCount: 2, isSaved: true }), { isToastShown: false });
  assert.deepEqual(sentToastOf(texts, { sentCount: 2 }), { isToastShown: false }, "a reply without the field counts as saved");
});

// Spec: FR-808, IMPS-685
test("given a Send of no change, when its notice is made, then it says nothing is new", async () => {
  const { sentToastOf } = await loadPageModule("toast-presenter.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  assert.equal(sentToastOf(textsOf(TEXTS_DOCUMENT), { sentCount: 0, isSaved: true }).text, "Nothing new since your last Send.");
});

// Spec: FR-1110, IMPS-685
test("given a Send that could not be saved, when its notice is made, then it asks to keep the Page open until the Person closes it", async () => {
  const { TOAST_MS, sentToastOf } = await loadPageModule("toast-presenter.mjs");
  const { textsOf } = await loadPageModule("ui-text.mjs");
  const unsaved = sentToastOf(textsOf(TEXTS_DOCUMENT), { sentCount: 2, isSaved: false });
  assert.match(unsaved.text, /^Sent, but the board could not be saved\. .*disk space.*keep this page open\.$/);
  assert.equal(unsaved.lastsMs, TOAST_MS.sticky);
});

// Section: the plans of the Jobs

// Why: A port that measures a text as 10 px for each character and 20 px for each line, as the fonts of the browser would.
const FAKE_MEASURE = Object.freeze({
  measureText: (text) => ({ text, width: Math.max(...String(text).split("\n").map((line) => line.length)) * 10, height: String(text).split("\n").length * 20, lineHeight: 1.25 }),
  layoutLabel: (container, label) => {
    const words = String(label.text).split(" ");
    const perLine = Math.max(1, Math.floor((container.width - 10) / 10));
    const lines = [];
    for (const word of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && `${last} ${word}`.length <= perLine) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const height = lines.length * 20;
    return {
      container: height > container.height ? { height } : {},
      label: { text: lines.join("\n"), x: container.x + 5, y: container.y, width: container.width - 10, height, lineHeight: 1.25 },
    };
  },
});

// Spec: FR-117
test("should move the whole arrow for the same shift at both ends", async () => {
  const { movePoints } = await loadPageModule("edit-plan.mjs");
  assert.deepEqual(movePoints([[0, 0], [50, 30], [100, 0]], [10, 5], [10, 5]), [[10, 5], [60, 35], [110, 5]]);
});

// Spec: FR-117
test("should keep a right-angled arrow right-angled when one end moves", async () => {
  const { movePoints } = await loadPageModule("edit-plan.mjs");
  const bent = movePoints([[0, 0], [50, 0], [50, 100]], [0, 0], [30, 0]);
  assert.deepEqual(bent, [[0, 0], [80, 0], [80, 100]]);
});

// Spec: FR-525
test("a right-angled arrow carries each moved end through the first bend", async () => {
  const { movePoints } = await loadPageModule("edit-plan.mjs");
  const points = [[0, 0], [20, 0], [40, 0], [40, 20], [40, 40]];
  assert.deepEqual(movePoints(points, [0, 10], [0, 0]), [[0, 10], [20, 10], [40, 10], [40, 20], [40, 40]]);
  assert.deepEqual(movePoints(points, [0, 0], [10, 0]), [[0, 0], [20, 0], [50, 0], [50, 20], [50, 40]]);
});

// Spec: FR-525
test("an arrow with one straight run can bend without gaining a point", async () => {
  const { movePoints } = await loadPageModule("edit-plan.mjs");
  assert.deepEqual(movePoints([[0, 0], [20, 0], [40, 0]], [0, 10], [0, 0]), [[0, 10], [40, 10], [40, 0]]);
});

// Summary: boxWithArrowScene shall return a scene of the shape "box" and the arrow "arrow" that starts at it.
function boxWithArrowScene() {
  const box = elementOf("box", { x: 0, y: 0, width: 100, height: 50, boundElements: [{ id: "arrow", type: "arrow" }] });
  const arrow = elementOf("arrow", { type: "arrow", x: 100, y: 25, width: 100, height: 0, points: [[0, 0], [100, 0]], startBinding: { elementId: "box" } });
  return new Map([["box", box], ["arrow", arrow]]);
}

// Spec: FR-117
test("given a shape with an arrow, when an edit moves the shape, then the plan moves the shape and the arrow follows once", async () => {
  const { editPlanOf } = await loadPageModule("edit-plan.mjs");
  const planned = editPlanOf(boxWithArrowScene(), [{ id: "box", deltaXPx: 20 }], FAKE_MEASURE);
  assert.equal(planned.get("box").x, 20);
  assert.deepEqual([planned.get("arrow").x, planned.get("arrow").points[1][0]], [120, 80]);
});

// Spec: SCN-695, FR-1286, FR-1287, IMPS-778
test("a manual route replaces the elbow, follows moved boxes, and unbinds the end that leaves its box", async () => {
  const { editPlanOf, isRightAngled } = await loadPageModule("edit-plan.mjs");
  const scene = boxWithArrowScene();
  const arrow = {
    ...scene.get("arrow"), x: 106, width: 88, points: [[0, 0], [88, 0]],
    startBinding: { elementId: "box", gap: 6 }, endBinding: { elementId: "other", gap: 6 },
    elbowed: true, fixedSegments: [{ index: 1, start: [0, 0], end: [88, 0] }], startIsSpecial: true, endIsSpecial: true,
  };
  scene.set("arrow", arrow);
  const otherBindings = [{ id: "arrow", type: "arrow" }, { id: "label", type: "text" }];
  scene.set("other", elementOf("other", { x: 200, y: 0, width: 100, height: 50, boundElements: otherBindings }));
  const points = [[0, 0], [24, 0], [24, 40], [64, 40], [64, 0], [89, 0]];
  const route = { id: "arrow", x: 105, y: 25, points };
  const plan = editPlanOf(scene, [route], FAKE_MEASURE);
  const edited = plan.get("arrow");
  assert.deepEqual([edited.x, edited.y, edited.points, edited.width, edited.height], [105, 25, points, 89, 40]);
  assert.deepEqual([edited.elbowed, edited.fixedSegments, edited.startIsSpecial, edited.endIsSpecial], [false, null, null, null]);
  assert.deepEqual([edited.startBinding, edited.endBinding], [arrow.startBinding, arrow.endBinding]);
  assert.equal(plan.size, 1);
  assert.equal(editPlanOf(scene, [{ ...route, elbowed: true }], FAKE_MEASURE).get("arrow").elbowed, true);

  const editedScene = new Map([...scene, ...plan]);
  assert.equal(editPlanOf(editedScene, [route], FAKE_MEASURE).size, 0);
  const moved = editPlanOf(editedScene, [{ id: "box", deltaXPx: 20, deltaYPx: 10 }], FAKE_MEASURE).get("arrow");
  assert.deepEqual([moved.x, moved.y, moved.elbowed, isRightAngled(moved.points)], [125, 35, false, true]);
  assert.deepEqual([moved.x + moved.points.at(-1)[0], moved.y + moved.points.at(-1)[1]], [194, 25]);

  const detached = editPlanOf(editedScene, [{ id: "arrow", points: points.slice(0, -1) }], FAKE_MEASURE);
  assert.deepEqual([detached.get("arrow").startBinding, detached.get("arrow").endBinding], [arrow.startBinding, null]);
  assert.equal(detached.has("other"), false, "the Board Server removes the reciprocal link after the merge");
  assert.deepEqual(editedScene.get("other").boundElements, otherBindings);
});

// Spec: FR-524
test("a straight arrow keeps its middle point when both ends shift by nearly the same amount", async () => {
  const { movePoints } = await loadPageModule("edit-plan.mjs");
  const moved = movePoints([[0, 10], [50, 10], [100, 10]], [0, 0.1], [0, 0.10000000000000142]);
  assert.deepEqual(moved.map(([x]) => x), [0, 50, 100]);
});

// Spec: FR-1287
test("a rotated arrow keeps its existing binding when its route changes", async () => {
  const { editPlanOf } = await loadPageModule("edit-plan.mjs");
  const scene = boxWithArrowScene();
  const arrow = { ...scene.get("arrow"), angle: Math.PI / 2 };
  scene.set(arrow.id, arrow);
  const points = [[0, 0], [80, 0]];
  const planned = editPlanOf(scene, [{ id: arrow.id, x: 200, points }], FAKE_MEASURE);
  assert.deepEqual(planned.get(arrow.id).points, points);
  assert.deepEqual(planned.get(arrow.id).startBinding, arrow.startBinding);
  assert.equal(planned.has("box"), false);
});

// Spec: FR-117
test("given a scene, when an edit is planned, then the scene stays as it was", async () => {
  const { editPlanOf } = await loadPageModule("edit-plan.mjs");
  const scene = boxWithArrowScene();
  editPlanOf(scene, [{ id: "box", deltaXPx: 20 }], FAKE_MEASURE);
  assert.equal(scene.get("box").x, 0, "the plan does not change the scene");
});

// Spec: FR-117
test("given an edit of an unknown id, when it is planned, then the plan refuses it with the id", async () => {
  const { editPlanOf } = await loadPageModule("edit-plan.mjs");
  assert.throws(() => editPlanOf(boxWithArrowScene(), [{ id: "nobody", dx: 1 }], FAKE_MEASURE), /no item with id nobody/);
});

// Summary: plannedLabelEdit shall plan the new text "one two three" for a label of one line in a small shape.
async function plannedLabelEdit() {
  const { editPlanOf } = await loadPageModule("edit-plan.mjs");
  const box = elementOf("box", { x: 0, y: 0, width: 60, height: 20 });
  const label = elementOf("label", { type: "text", containerId: "box", text: "a", originalText: "a", fontSize: 20, fontFamily: 5 });
  return editPlanOf(new Map([["box", box], ["label", label]]), [{ id: "label", text: "one two three" }], FAKE_MEASURE);
}

// Spec: FR-117
test("should plan a new label text in its shape", async () => {
  const planned = await plannedLabelEdit();
  assert.equal(planned.get("label").originalText, "one two three");
});

// Spec: FR-117
test("given a new label text that needs more lines, when the edit is planned, then the shape grows", async () => {
  const planned = await plannedLabelEdit();
  assert.ok(planned.get("box").height > 20, "the shape grows");
});

// Spec: IMPS-108
test("should make a shape of a diagram wider until its label has the lines of its source", async () => {
  const { fittedLabelsOf } = await loadPageModule("edit-plan.mjs");
  const box = elementOf("box", { x: 100, y: 0, width: 20, height: 40 });
  const label = elementOf("label", { type: "text", containerId: "box", text: "D\nB", originalText: "DB", fontSize: 20, fontFamily: 5 });
  const [wider, fitted] = fittedLabelsOf([box, label], FAKE_MEASURE);
  assert.ok(wider.width > 20 && fitted.text === "DB", JSON.stringify([wider.width, fitted.text]));
  assert.equal(wider.x + wider.width / 2, 110, "the shape grows about its center");
});

// Spec: SCN-593, FR-029, FR-1135, IMPS-695
test("SCN-593: A drawing which would cover a text of a Person", async () => {
  const { freeSpaceShiftOf } = await loadPageModule("edit-plan.mjs");
  const idea = { x: 300, y: 300, width: 120, height: 25 };
  assert.equal(freeSpaceShiftOf({ x: 280, y: 280, width: 200, height: 100 }, [idea]), 335 - 280);
  const below = { x: 280, y: 340, width: 50, height: 30 };
  assert.equal(freeSpaceShiftOf({ x: 280, y: 280, width: 200, height: 100 }, [idea, below]), 380 - 280, "again until no text is covered");
  assert.equal(freeSpaceShiftOf({ x: 0, y: 0, width: 50, height: 50 }, [idea]), 0, "a free place stays");
});

// Why: The bounds of the boxes of Elements, as getCommonBounds of Excalidraw gives them for shapes that are not turned.
function boundsOfBoxes(elements) {
  return [
    Math.min(...elements.map((element) => element.x)), Math.min(...elements.map((element) => element.y)),
    Math.max(...elements.map((element) => element.x + element.width)), Math.max(...elements.map((element) => element.y + element.height)),
  ];
}

// Spec: FR-1135, FR-1136, IMPS-695
test("given a Person's text and a Claude drawing below it, when a new drawing shifts, then it clears both Items", async () => {
  const { freeSpacePlacementOf } = await loadPageModule("edit-plan.mjs");
  const job = { requestedPoint: { x: 280, y: 280 }, x: 280, y: 280 };
  const fresh = [elementOf("box", { x: 280, y: 280, width: 200, height: 100 })];
  const idea = elementOf("idea", { type: "text", x: 300, y: 300, width: 120, height: 25 });
  const drawing = elementOf("drawing", { x: 300, y: 400, width: 120, height: 30, customData: { grwbKind: "claudeItem" } });
  const deleted = elementOf("deleted", { x: 300, y: 470, width: 120, height: 60, isDeleted: true });

  const textOnly = new Map([[idea.id, idea]]);
  const firstShift = freeSpacePlacementOf(job, fresh, textOnly, boundsOfBoxes);
  assert.deepEqual(firstShift.shift, { isShifted: true, drawingStartPoint: { x: 280, y: 335 } });

  const scene = new Map([[idea.id, idea], [drawing.id, drawing], [deleted.id, deleted]]);
  const [firstCandidate] = firstShift.elements;
  assert.deepEqual(overlapIdsOf(new Map([...scene, [firstCandidate.id, firstCandidate]]), [firstCandidate.id]), [drawing.id]);
  const placed = freeSpacePlacementOf(job, fresh, scene, boundsOfBoxes);
  assert.deepEqual(placed.shift, { isShifted: true, drawingStartPoint: { x: 280, y: 440 } });
  const [landed] = placed.elements;
  assert.deepEqual([landed.x, landed.y], [280, 440]);
  assert.deepEqual(overlapIdsOf(new Map([...scene, [landed.id, landed]]), [landed.id]), []);

  const unrequested = freeSpacePlacementOf({ x: 280, y: 280 }, fresh, scene, boundsOfBoxes);
  assert.deepEqual(unrequested, { elements: fresh, shift: { isShifted: false } });
});

// Spec: FR-930, IMPS-99
test("given a new Element with the id of a deleted one, when its version is set, then it passes the floor with a new nonce", async () => {
  const { elementAboveTombstoneOf } = await loadPageModule("edit-plan.mjs");
  const made = elementOf("reused", { version: 1, versionNonce: 5 });
  assert.deepEqual(elementAboveTombstoneOf(made, 7, 99), { ...made, version: 8, versionNonce: 99 });
  assert.equal(elementAboveTombstoneOf(made, 0, 99), made, "with no deleted Element the Element stays");
  assert.equal(elementAboveTombstoneOf(elementOf("newer", { version: 9 }), 7, 99).version, 9, "a version above the floor stays");
});

// Spec: SCN-597, FR-1141, FR-1142, IMPS-697
test("SCN-597: The font of a Mermaid drawing", async () => {
  const { mermaidFontFamilyOf } = await loadPageModule("mermaid-look.mjs");
  const source = "sequenceDiagram\n  A->>B: hi";
  assert.deepEqual(["handDrawn", "normal", "code"].map((font) => mermaidFontFamilyOf({ font, source })), [5, 6, 8]);
  assert.equal(mermaidFontFamilyOf({ font: "normal", source, drawStyle: "clean" }), 6, "also with drawStyle clean");
});

// Spec: SCN-598, FR-1142, FR-264, IMPS-697
test("SCN-598: The default font of a Mermaid drawing", async () => {
  const { mermaidFontFamilyOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  assert.equal(mermaidFontFamilyOf({ source: "---\ntitle: x\n---\n%% note\nsequenceDiagram\n A->>B: hi" }), 6);
  assert.equal(mermaidFontFamilyOf({ source: "flowchart LR\n A-->B" }), 6, "every kind has the normal font by default (R-307)");
  assert.equal(mermaidFontFamilyOf({ source: "stateDiagram-v2\n [*] --> A" }), 6);
  assert.equal(mermaidFontFamilyOf({ source: "flowchart LR\n A-->B", drawStyle: "clean" }), 8);
  assert.equal(mermaidFontFamilyOf({ source: "flowchart LR\n A-->B", font: "handDrawn" }), 5, "the Agent may still choose handDrawn");
  assert.deepEqual(mermaidLookOf({ source: "classDiagram\n A <|-- B" }).text, { fontFamily: 6, lineHeight: 1.25 });
});

// Spec: SCN-407, FR-921
test("SCN-407: The line height of the texts of a Mermaid drawing", async () => {
  const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  for (const font of ["handDrawn", "normal", "code"]) {
    const look = mermaidLookOf({ source: "graph LR; A-->B", font });
    const text = boardSkeleton({ type: "text", text: "A", x: 0, y: 0 }, look);
    const box = boardSkeleton({ type: "rectangle", x: 0, y: 0, width: 80, height: 40, label: { text: "B" } }, look);
    assert.deepEqual([text.lineHeight, box.label.lineHeight], [1.25, 1.25], font);
  }
});

// Why: The Page converts Mermaid in the browser. These fixtures give the Page layout the Elements that follow conversion.
function mermaidFixtureOf(look, boardSkeleton, nodes, edges) {
  const shapes = nodes.map(({ id, type = "rectangle", x, y, width = 70, height = 40 }) => (
    elementOf(id, boardSkeleton({ type, x, y, width, height }, look))
  ));
  const shapesById = new Map(shapes.map((shape) => [shape.id, shape]));
  const centerOf = (shape) => [shape.x + shape.width / 2, shape.y + shape.height / 2];
  const edgeElements = edges.flatMap(([id, startId, endId, text]) => {
    const [x, y] = centerOf(shapesById.get(startId));
    const [endX, endY] = centerOf(shapesById.get(endId));
    const arrow = elementOf(id, {
      ...boardSkeleton({ type: "arrow", x, y, points: [[0, 0], [endX - x, endY - y]], endArrowhead: "arrow" }, look),
      elbowed: false,
      startBinding: { elementId: startId },
      endBinding: { elementId: endId },
      boundElements: text ? [{ id: `${id}-text`, type: "text" }] : [],
    });
    if (!text) return [arrow];
    const label = boardSkeleton({
      type: "text", x: (x + endX) / 2, y: (y + endY) / 2,
      width: text.length * 10, height: 20, text, originalText: text, containerId: id,
    }, look);
    return [arrow, elementOf(`${id}-text`, label)];
  });
  return [...shapes, ...edgeElements];
}

function arrowSegmentsOf(arrow) {
  const points = arrow.points.map(([x, y]) => [arrow.x + x, arrow.y + y]);
  return points.slice(1).map((point, index) => [points[index], point]);
}

function segmentIntersectsBox([[startX, startY], [endX, endY]], box) {
  return Math.min(startX, endX) <= box.x + box.width && Math.max(startX, endX) >= box.x
    && Math.min(startY, endY) <= box.y + box.height && Math.max(startY, endY) >= box.y;
}

const MERMAID_LOOP_FIXTURES = [
  {
    name: "a three-node cycle",
    source: "%% cycle\ngraph LR\n  A --> B --> C\n  C -->|again| A",
    nodes: [{ id: "A", x: 0, y: 0 }, { id: "B", x: 110, y: 0 }, { id: "C", x: 220, y: 0 }],
    edges: [["start", "A", "B"], ["next", "B", "C"], ["back", "C", "A", "again"]],
  },
  {
    name: "a decision with a no branch that loops back",
    source: "flowchart TD\n  A --> B{Checked}\n  B --> C{Ready}\n  C -->|no| A\n  C -->|yes| D",
    nodes: [
      { id: "A", x: 100, y: 0 }, { id: "B", type: "diamond", x: 100, y: 90 },
      { id: "C", type: "diamond", x: 100, y: 180 }, { id: "D", x: 100, y: 270 },
    ],
    edges: [["start", "A", "B"], ["check", "B", "C"], ["back", "C", "A", "no"], ["done", "C", "D", "yes"]],
  },
];

// Spec: FR-1142, FR-1259, FR-1260, FR-1261, FR-1262, IMPS-767
for (const { name, source, nodes, edges } of MERMAID_LOOP_FIXTURES) {
  test(`given ${name}, when Mermaid uses the default style, then arrows clear the nodes and labels clear the lines`, async () => {
    const { boardSkeleton, mermaidElementsOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
    const job = { source };
    const converted = mermaidFixtureOf(mermaidLookOf(job), boardSkeleton, nodes, edges);
    const made = mermaidElementsOf(converted, job, FAKE_MEASURE);
    const shapes = made.filter((element) => element.type === "rectangle" || element.type === "diamond");
    const arrows = made.filter((element) => element.type === "arrow");
    const labels = made.filter((element) => element.type === "text");
    assert.equal(arrows.length, edges.length);
    assert.equal(labels.length, edges.filter((edge) => edge[3]).length);
    assert.ok(made.every((element) => element.roughness === 0));
    assert.ok(labels.every((label) => label.fontFamily === 6));
    assert.ok(arrows.find((arrow) => arrow.id === "back").points.length > 2);
    for (const arrow of arrows) {
      assert.equal(arrow.elbowed, true, arrow.id);
      const [, startId, endId] = edges.find(([id]) => id === arrow.id);
      assert.deepEqual([arrow.startBinding.elementId, arrow.endBinding.elementId], [startId, endId]);
      for (const segment of arrowSegmentsOf(arrow)) {
        const [[startX, startY], [endX, endY]] = segment;
        assert.ok(startX === endX || startY === endY, arrow.id);
        for (const shape of shapes.filter(({ id }) => id !== startId && id !== endId)) {
          assert.equal(segmentIntersectsBox(segment, shape), false, `${arrow.id} and ${shape.id}`);
        }
        for (const label of labels) {
          assert.equal(segmentIntersectsBox(segment, label), false, `${arrow.id} and ${label.text}`);
        }
      }
    }
    for (const label of labels) {
      const arrow = arrows.find(({ id }) => label.id === `${id}-text`);
      assert.equal(label.containerId, null);
      assert.equal(label.groupIds[0], arrow.groupIds[0]);
    }
  });
}

async function approvalFlowchartOf(direction) {
  const { boardSkeleton, mermaidElementsOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const job = { source: [
    `flowchart ${direction}`, "Manager -->|revise| Applicant", "Applicant --> Manager --> Amount{Amount}",
    "Amount -->|yes| Director --> Accounting", "Amount -->|no| Accounting", "Director -->|return| Applicant",
  ].join("\n") };
  const nodes = ["Applicant", "Manager", "Amount", "Director", "Accounting"].map((id, rank) => ({
    id, type: id === "Amount" ? "diamond" : "rectangle",
    x: direction === "LR" ? rank * 120 : 0, y: direction === "TD" ? rank * 90 : 0,
  }));
  const edges = [
    ["revise", "Manager", "Applicant", "revise"], ["submit", "Applicant", "Manager"],
    ["check", "Manager", "Amount"], ["approve", "Amount", "Director", "yes"],
    ["record", "Director", "Accounting"], ["skip", "Amount", "Accounting", "no"],
    ["return", "Director", "Applicant", "return"],
  ];
  const converted = mermaidFixtureOf(mermaidLookOf(job), boardSkeleton, nodes, edges);
  converted.find(({ id }) => id === "submit").startArrowhead = "triangle";
  converted.find(({ id }) => id === "revise").startArrowhead = "diamond_outline";
  converted.find(({ id }) => id === "return").endArrowhead = "triangle";
  return mermaidElementsOf(converted, job, FAKE_MEASURE);
}

function hasSharedStretch([start, end], [otherStart, otherEnd]) {
  const axis = start[0] === end[0] ? 1 : 0;
  const perpendicularAxis = 1 - axis;
  return start[perpendicularAxis] === otherStart[perpendicularAxis] && start[perpendicularAxis] === otherEnd[perpendicularAxis]
    && Math.max(Math.min(start[axis], end[axis]), Math.min(otherStart[axis], otherEnd[axis]))
      < Math.min(Math.max(start[axis], end[axis]), Math.max(otherStart[axis], otherEnd[axis]));
}

function segmentLengthPx([[startX, startY], [endX, endY]]) {
  return Math.hypot(endX - startX, endY - startY);
}

function assertBindingMatchesPoint(binding, shape, [x, y]) {
  const [widthPart, heightPart] = binding.fixedPoint;
  assert.ok(Math.abs(x - (shape.x + shape.width * widthPart)) < 1e-9);
  assert.ok(Math.abs(y - (shape.y + shape.height * heightPart)) < 1e-9);
  const gapPx = Math.max(shape.x - x, x - shape.x - shape.width, shape.y - y, y - shape.y - shape.height);
  assert.ok(Math.abs(binding.gap - gapPx) < 1e-9);
  assert.equal(binding.focus, 0);
}

// Spec: SCN-692, SCN-693, FR-1261, FR-1262, FR-1283, FR-1284, IMPS-776, IMPS-777
for (const direction of ["TD", "LR"]) {
  test(`SCN-692: ${direction} approval arrows take separate routes and keep nodes and labels clear`, async () => {
    const made = await approvalFlowchartOf(direction);
    const arrows = made.filter(({ type }) => type === "arrow");
    const labels = made.filter(({ type }) => type === "text");
    const shapes = made.filter(({ type }) => type === "rectangle" || type === "diamond");
    assert.equal(arrows.length, 7);
    assert.equal(labels.length, 4);
    const submit = arrows.find(({ id }) => id === "submit");
    const revise = arrows.find(({ id }) => id === "revise");
    assert.equal(submit.points.length, 2);
    assert.ok(revise.points.length > 2);
    const sideOf = ({ fixedPoint }) => fixedPoint.map((part) => Math.max(0, Math.min(part, 1)));
    assert.notDeepEqual(sideOf(submit.endBinding), sideOf(revise.startBinding));
    assert.notDeepEqual(sideOf(submit.startBinding), sideOf(revise.endBinding));
    for (const [index, arrow] of arrows.entries()) {
      const segments = arrowSegmentsOf(arrow);
      const startShape = shapes.find(({ id }) => id === arrow.startBinding.elementId);
      const endShape = shapes.find(({ id }) => id === arrow.endBinding.elementId);
      assertBindingMatchesPoint(arrow.startBinding, startShape, segments[0][0]);
      assertBindingMatchesPoint(arrow.endBinding, endShape, segments.at(-1)[1]);
      const otherNodesAndLabels = [...shapes.filter((shape) => shape !== startShape && shape !== endShape), ...labels];
      for (const segment of segments) {
        const [[startX, startY], [endX, endY]] = segment;
        assert.ok(startX === endX || startY === endY, arrow.id);
        for (const other of otherNodesAndLabels) {
          assert.equal(segmentIntersectsBox(segment, other), false, `${arrow.id} and ${other.id}`);
        }
        for (const earlier of arrows.slice(0, index)) {
          assert.equal(arrowSegmentsOf(earlier).some((other) => hasSharedStretch(segment, other)), false,
            `${arrow.id} and ${earlier.id}`);
        }
      }
    }
  });

  test(`SCN-693: ${direction} approval arrows have room for the full head at either end`, async () => {
    const made = await approvalFlowchartOf(direction);
    const fullHeadSegmentPx = { arrow: 50, triangle: 30, diamond_outline: 48 };
    for (const arrow of made.filter(({ type }) => type === "arrow")) {
      const segments = arrowSegmentsOf(arrow);
      if (arrow.startArrowhead) {
        assert.ok(segmentLengthPx(segments[0]) >= fullHeadSegmentPx[arrow.startArrowhead], `${arrow.id} start`);
      }
      assert.ok(segmentLengthPx(segments.at(-1)) >= fullHeadSegmentPx[arrow.endArrowhead], `${arrow.id} end`);
    }
    const submit = made.find(({ id }) => id === "submit");
    assert.equal(submit.points.length, 2);
    assert.equal(segmentLengthPx(arrowSegmentsOf(submit)[0]), 50);
  });
}

// Spec: SCN-693, FR-1284, IMPS-777
test("SCN-693: a self loop takes distinct sides with room for both heads", async () => {
  const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const look = mermaidLookOf({ source: "flowchart TD\n A --> A" });
  const [shape, arrow] = mermaidFixtureOf(look, boardSkeleton, [{ id: "A", x: 0, y: 0 }], [["loop", "A", "A"]]);
  const [, loop] = flowchartElementsOf([shape, { ...arrow, startArrowhead: "diamond_outline" }]);
  const segments = arrowSegmentsOf(loop);
  assert.ok(segments.length >= 3);
  assert.ok(segmentLengthPx(segments[0]) >= 48);
  assert.ok(segmentLengthPx(segments.at(-1)) >= 50);
  assert.notDeepEqual(loop.startBinding.fixedPoint, loop.endBinding.fixedPoint);
  assertBindingMatchesPoint(loop.startBinding, shape, segments[0][0]);
  assertBindingMatchesPoint(loop.endBinding, shape, segments.at(-1)[1]);
  for (const segment of segments) assert.equal(segmentIntersectsBox(segment, shape), false);
});

// Spec: SCN-693, FR-1284, IMPS-777
test("SCN-693: a straight arrow uses the available gap when it cannot fit a full head", async () => {
  const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const look = mermaidLookOf({ source: "flowchart LR\n A --> B" });
  const converted = mermaidFixtureOf(look, boardSkeleton,
    [{ id: "A", x: 0, y: 0 }, { id: "B", x: 102, y: 0 }], [["edge", "A", "B"]]);
  const [, , arrow] = flowchartElementsOf(converted);
  assert.equal(arrow.points.length, 2);
  assert.equal(segmentLengthPx(arrowSegmentsOf(arrow)[0]), 32);
});

function flowchartInDirectionOf(elements, direction) {
  if (direction === "TD") return elements;
  return elements.map((element) => ({
    ...element, x: element.y, y: element.x,
    ...(element.type !== "text" && { width: element.height, height: element.width }),
    ...(element.points && { points: element.points.map(([x, y]) => [y, x]) }),
  }));
}

// Spec: SCN-707, FR-1296, IMPS-777
for (const direction of ["TD", "LR"]) {
  test(`SCN-707: facing ${direction} shapes share a straight axis with up to 1 px of offset`, async () => {
    const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
    const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
    const look = mermaidLookOf({ source: `flowchart ${direction}\n A --> B` });
    for (const [startType, endType, offsetPx, axisPx] of [
      ["rectangle", "diamond", 1, 36],
      ["diamond", "rectangle", 0.5, 35],
      ["rectangle", "rectangle", 0.5, 35.25],
      ["diamond", "diamond", 0.5, 35.25],
    ]) {
      const nodes = [{ id: "A", type: startType, x: 0, y: 0 }, { id: "B", type: endType, x: offsetPx, y: 90 }];
      const converted = mermaidFixtureOf(look, boardSkeleton, nodes, [["out", "A", "B"], ["back", "B", "A"]]);
      const [start, end, out, back] = flowchartElementsOf(flowchartInDirectionOf(converted, direction));
      assert.equal(out.elbowed, true);
      assert.equal(out.points.length, 2);
      const [segment] = arrowSegmentsOf(out);
      assert.deepEqual(segment, direction === "TD" ? [[axisPx, 40], [axisPx, 90]] : [[40, axisPx], [90, axisPx]]);
      assertBindingMatchesPoint(out.startBinding, start, segment[0]);
      assertBindingMatchesPoint(out.endBinding, end, segment[1]);
      assert.ok(back.points.length > 2);
      assert.ok(arrowSegmentsOf(back).every((other) => !hasSharedStretch(segment, other)));
    }
  });
}

// Spec: SCN-709, FR-1262, IMPS-787
test("SCN-709: condition text clears either head of a short thick arrow", async () => {
  const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const look = mermaidLookOf({ source: "flowchart LR\n A -->|ok| B" });
  const [first, second, arrow, label] = mermaidFixtureOf(look, boardSkeleton,
    [{ id: "A", x: 0, y: 0 }, { id: "B", x: 80, y: 0 }], [["edge", "A", "B", "ok"]]);
  for (const [startArrowhead, endArrowhead, expectedGapPx] of [
    [null, null, 6], ["arrow", null, 12], [null, "arrow", 12], ["arrow", "arrow", 12],
  ]) {
    const [, , routed, placed] = flowchartElementsOf([
      first, second, { ...arrow, strokeWidth: 10, startArrowhead, endArrowhead }, { ...label, width: 8, height: 8 },
    ]);
    assert.equal(routed.points.length, 2);
    assert.equal(routed.y - placed.y - placed.height, expectedGapPx);
  }
});

function isInContactWith(first, second) {
  return first.x <= second.x + second.width && second.x <= first.x + first.width
    && first.y <= second.y + second.height && second.y <= first.y + first.height;
}

function isBesideSegment(label, [start, end]) {
  const axis = start[0] === end[0] ? 1 : 0;
  const acrossAxis = 1 - axis;
  if (start[acrossAxis] !== end[acrossAxis]) return false;
  const low = [label.x, label.y];
  const high = [label.x + label.width, label.y + label.height];
  const centerPx = (low[axis] + high[axis]) / 2;
  const shaftPx = start[acrossAxis];
  const gapPx = Math.max(low[acrossAxis] - shaftPx, shaftPx - high[acrossAxis]);
  return Math.min(start[axis], end[axis]) <= centerPx && centerPx <= Math.max(start[axis], end[axis])
    && [6, 12, 24].includes(gapPx);
}

// Spec: SCN-713, FR-1262, IMPS-787, IMPS-791
for (const direction of ["TD", "LR"]) {
  test(`SCN-713: the ${direction} decision chart keeps all four conditions clear beside their arrows`, async () => {
    const { boardSkeleton, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
    const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
    const look = mermaidLookOf({ source: `flowchart ${direction}\n A --> B --> C --> D --> E\n B --> A\n C --> A` });
    const nodes = [
      { id: "A", x: 540, y: 170, width: 230, height: 60 },
      { id: "B", type: "diamond", x: 414, y: 310, width: 362, height: 210 },
      { id: "C", type: "diamond", x: 487, y: 600, width: 397, height: 230 },
      { id: "D", x: 635, y: 910, width: 100, height: 60 },
      { id: "E", x: 635, y: 1020, width: 100, height: 60 },
    ].map((node, rank) => direction === "LR" ? { ...node, y: node.y + rank * 120 } : node);
    const edges = [
      ["ab", "A", "B"], ["bc", "B", "C", "X1"], ["ba", "B", "A", "X2"],
      ["cd", "C", "D", "X3"], ["ca", "C", "A", "X2"], ["de", "D", "E"],
    ];
    const converted = mermaidFixtureOf(look, boardSkeleton, nodes, edges).map((element) => element.type === "text"
      ? { ...element, width: element.text === "X1" ? 40 : 80, height: 20 } : element);
    const made = flowchartElementsOf(flowchartInDirectionOf(converted, direction));
    const shapes = made.slice(0, nodes.length);
    const arrows = made.filter(({ type }) => type === "arrow");
    const labels = made.filter(({ type }) => type === "text");
    assert.equal(labels.length, 4);
    const heads = arrows.map((arrow) => {
      const segment = arrowSegmentsOf(arrow).at(-1);
      const [x, y] = segment[1];
      const radiusPx = (Math.min(50, segmentLengthPx(segment)) + (arrow.strokeWidth ?? 1)) / 2;
      return { x: x - radiusPx, y: y - radiusPx, width: radiusPx * 2, height: radiusPx * 2 };
    });
    const strokes = arrows.flatMap((arrow) => arrowSegmentsOf(arrow).map(([[startX, startY], [endX, endY]]) => {
      const strokeWidthPx = arrow.strokeWidth ?? 1;
      return {
        x: Math.min(startX, endX) - strokeWidthPx / 2, y: Math.min(startY, endY) - strokeWidthPx / 2,
        width: Math.abs(endX - startX) + strokeWidthPx, height: Math.abs(endY - startY) + strokeWidthPx,
      };
    }));
    for (const label of labels) {
      const arrow = arrows.find(({ id }) => label.id === `${id}-text`);
      assert.equal(label.containerId, null);
      assert.equal(label.groupIds[0], arrow.groupIds[0]);
      assert.ok(arrowSegmentsOf(arrow).some((segment) => isBesideSegment(label, segment)), label.id);
      for (const other of [...shapes, ...heads, ...strokes, ...labels.filter((other) => other !== label)]) {
        assert.equal(isInContactWith(label, other), false, `${label.id} and ${other.id ?? "stroke or head"}`);
      }
    }
  });
}

// Spec: SCN-713, FR-1262, IMPS-791
test("SCN-713: with no clear candidate, a larger overlap with a stroke costs less than a smaller overlap with a box", async () => {
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const above = elementOf("above", { x: -30, y: -26, width: 180, height: 2 });
  const below = elementOf("below", { type: "line", x: -30, y: 25, points: [[0, 0], [180, 0]], strokeWidth: 8 });
  const shaft = elementOf("shaft", { type: "arrow", points: [[0, 0], [120, 0]] });
  const text = elementOf("condition", { type: "text", containerId: shaft.id, width: 20, height: 20, text: "X" });
  const [, , arrow, label] = flowchartElementsOf([above, below, shaft, text]);
  assert.ok(arrowSegmentsOf(arrow).some((segment) => isBesideSegment(label, segment)));
  assert.deepEqual([label.x, label.y], [50, 6]);
});

// Spec: SCN-713, FR-1262, IMPS-791
test("SCN-713: weighted overlap counts a subgraph title once", async () => {
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const frame = elementOf("frame", { x: -40, y: 20, width: 200, height: 50 });
  const child = elementOf("child", { y: 50 });
  const title = elementOf("title", {
    type: "text", containerId: frame.id, verticalAlign: "top", x: -30, y: 24, width: 180, height: 1, text: "Subgraph",
  });
  // Why: Counting the title twice makes its 1 px overlap cost more than the box's 1.5 px overlap.
  const above = elementOf("above", { x: -30, y: -25.5, width: 180, height: 1.5 });
  const shaft = elementOf("shaft", { type: "arrow", points: [[0, 0], [120, 0]] });
  const label = elementOf("condition", { type: "text", containerId: shaft.id, width: 20, height: 20, text: "X" });
  const placed = flowchartElementsOf([frame, child, title, above, shaft, label]).at(-1);
  assert.deepEqual([placed.x, placed.y], [50, 6]);
});

// Spec: IMPS-767
test("given a wrapped node label, when the Page finishes a flowchart, then it routes the edge after fitting the label", async () => {
  const { boardSkeleton, mermaidElementsOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const { fittedLabelsOf } = await loadPageModule("edit-plan.mjs");
  const { flowchartElementsOf } = await loadPageModule("mermaid-flowchart.mjs");
  const job = { source: "flowchart LR\n A --> B" };
  const converted = mermaidFixtureOf(mermaidLookOf(job), boardSkeleton,
    [{ id: "A", x: 0, y: 0 }, { id: "B", x: 220, y: 0 }],
    [["edge", "A", "B"]]);
  converted.push(elementOf("node-label", {
    type: "text", containerId: "A", text: "one two\nthree four",
    originalText: "one two three four", fontSize: 20, fontFamily: 6,
  }));
  const fitted = fittedLabelsOf(converted, FAKE_MEASURE);
  assert.ok(fitted.find(({ id }) => id === "A").width > 70);
  // Why: IMPS-766 applies the stroke roughness after routing; this test checks the routing only.
  const withoutRoughness = (elements) => elements.map(({ roughness, ...rest }) => rest);
  assert.deepEqual(withoutRoughness(mermaidElementsOf(converted, job, FAKE_MEASURE)), withoutRoughness(flowchartElementsOf(fitted)));
});

// Spec: FR-264, FR-1142
test("given drawStyle clean, when the Page finishes a Mermaid flowchart, then it keeps the clean style and edge geometry", async () => {
  const { boardSkeleton, mermaidElementsOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const { source, nodes, edges } = MERMAID_LOOP_FIXTURES[0];
  const job = { source, drawStyle: "clean" };
  const converted = mermaidFixtureOf(mermaidLookOf(job), boardSkeleton, nodes, edges);
  const made = mermaidElementsOf(converted, job, FAKE_MEASURE);
  assert.deepEqual(made, converted);
  for (const element of made) {
    assert.equal(element.strokeColor, "#000000");
    assert.equal(element.roughness, 0);
    if (element.type === "text") assert.equal(element.fontFamily, 8);
  }
});

// Spec: FR-1142, FR-1259, IMPS-766
test("given a sequence diagram, when Mermaid uses the default style, then its shapes and lines have steady strokes", async () => {
  const { boardSkeleton, mermaidElementsOf, mermaidLookOf } = await loadPageModule("mermaid-look.mjs");
  const job = { source: "sequenceDiagram\n  A->>B: hello" };
  const look = mermaidLookOf(job);
  const skeletons = [
    { id: "actor", type: "rectangle", x: 0, y: 0, width: 70, height: 40 },
    { id: "lifeline", type: "line", x: 35, y: 40, points: [[0, 0], [0, 100]] },
    { id: "message", type: "arrow", x: 35, y: 80, points: [[0, 0], [100, 0]] },
    { id: "label", type: "text", x: 65, y: 60, text: "hello" },
  ];
  const converted = skeletons.map((skeleton) => ({ ...boardSkeleton(skeleton, look), roughness: 1 }));
  const made = mermaidElementsOf(converted, job, FAKE_MEASURE);
  assert.deepEqual(made, converted.map((element) => ({ ...element, roughness: 0 })));
  assert.equal(made.find(({ id }) => id === "label").fontFamily, 6);
});

// Section: the files of the Page

// Spec: IMPS-254
test("should list every module of the Page in the Board API", () => {
  const pageFileNames = fs.readdirSync(path.join(PAGE, "lib")).sort();
  assert.deepEqual([...PAGE_MODULE_NAMES].sort(), pageFileNames);
  assert.deepEqual([...PAGE_MODULES.keys()].sort(), [
    ...pageFileNames, "event-dispatcher.mjs", "text-wrap.mjs", "timer-state-machine.mjs",
  ].sort());
});

// Spec: FR-1246, NFR-009, NFR-011, IMPS-749, IMPS-751
test("should load every library of the Page from a copy in the list vendor-manifest.json, and nothing from another host", () => {
  const html = fs.readFileSync(path.join(PAGE, "index.html"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(PAGE, "..", "vendor-manifest.json"), "utf8"));
  const listed = new Set(manifest.servedFiles.map((file) => `/vendor/${file.vendorPath}`));
  const { imports } = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]);
  const stylesheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((match) => match[1]);
  const assetPath = /EXCALIDRAW_ASSET_PATH = "([^"]+)"/.exec(fs.readFileSync(path.join(PAGE, "lib", "excalidraw-asset-path.mjs"), "utf8"))[1];
  assert.deepEqual(imports, manifest.importMap);
  assert.deepEqual([...Object.values(imports), ...stylesheets].filter((target) => !listed.has(target)), []);
  assert.ok([...listed].some((file) => file.startsWith(`${assetPath}fonts/`)), assetPath);
  assert.doesNotMatch(html, /https?:\/\//);
});

// Spec: FR-1015, IMPS-704
test("should load no module of a font subset in the Page", () => {
  const html = fs.readFileSync(path.join(PAGE, "index.html"), "utf8");
  const { imports } = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.ok(Object.values(imports).every((target) => !/font-subset/.test(target)), JSON.stringify(imports));
});

// Spec: SCN-441, FR-1015, IMPS-704
test("SCN-441: An exported SVG names the font", () => {
  const jobs = fs.readFileSync(path.join(PAGE, "lib", "claude-jobs.mjs"), "utf8");
  assert.match(jobs, /exportToSvg\(\{ \.\.\.options, skipInliningFonts: true \}\)/);
});

// Spec: FR-1015, IMPS-704
test("should keep unsafe-eval out of the Content Security Policy of the Page, because no font subset runs", () => {
  assert.doesNotMatch(contentSecurityPolicy("hash"), /unsafe-eval/);
});

// Spec: FR-1126, IMPS-682
test("should keep every change that the Page writes by itself out of the undo history of Excalidraw", () => {
  const names = fs.readdirSync(path.join(PAGE, "lib")).map((name) => path.join(PAGE, "lib", name));
  for (const file of [path.join(PAGE, "app.js"), ...names]) {
    const code = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(code, /CaptureUpdateAction\.(IMMEDIATELY|EVENTUALLY)/, path.basename(file));
    const updates = code.match(/updateScene\(\{[\s\S]*?\}\);/g) || [];
    for (const update of updates) assert.match(update, /captureUpdate: CaptureUpdateAction\.NEVER/, `${path.basename(file)}: ${update.slice(0, 80)}`);
  }
});

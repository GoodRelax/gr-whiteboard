"use strict";

// Summary: Tests of the Control API over real HTTP on a free port, with a fake HostBoards and a fake RunLoadedBoard.
// Why: Each timer of the Control API comes from a manual clock, so no test waits for real time (spec 6.1); a test fires a timer itself.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createControlApi } = require(path.join(LIB, "control-api"));
const { CONTROL_BOARD_ROUTES } = require(path.join(LIB, "route-table"));
const { AppError } = require(path.join(LIB, "app-error"));

const MB = 1024 * 1024;
// Why: The times of the Control API (control-api.js and http-server-transport.js) that the tests fire by hand.
const ANSWER_WAIT_MS = 8000;
const CLOSE_LIMIT_MS = 2000;
const CLOSE_SWEEP_MS = 50;
const STOP_DELAY_MS = 0;
// Why: An event of the test comes in well under a second; the limit only ends a test that hangs.
const EVENT_LIMIT_MS = 10000;
const MAX_SWEEP_TURNS = 1000;

// Summary: withLimit shall settle like `promise`, or reject after `limitMs` of real time.
function withLimit(promise, what, limitMs = EVENT_LIMIT_MS) {
  let timer = null;
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${limitMs} ms waiting for ${what}`)), limitMs);
    timer.unref();
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Summary: manualClock shall return a clock in the form that createControlApi takes, whose timers run only when the test fires them.
function manualClock() {
  const timers = [];
  const waiters = [];
  const addTimer = (callback, ms, isRepeating) => {
    const timer = { callback, ms, isRepeating, isActive: true, firedCount: 0 };
    timers.push(timer);
    for (const waiter of waiters.splice(0)) {
      if (waiter.ms === ms) waiter.resolve(timer);
      else waiters.push(waiter);
    }
    return timer;
  };
  const clearTimer = (timer) => {
    if (timer) timer.isActive = false;
  };
  const activeTimersOf = (ms) => timers.filter((timer) => timer.isActive && timer.ms === ms);
  return {
    now: () => 5000,
    setTimeout: (callback, ms) => addTimer(callback, ms, false),
    clearTimeout: clearTimer,
    setInterval: (callback, ms) => addTimer(callback, ms, true),
    clearInterval: clearTimer,
    firedCount: (ms) => timers.filter((timer) => timer.ms === ms).reduce((sum, timer) => sum + timer.firedCount, 0),
    // Summary: fire shall run each active timer of `ms` once, as if its time had passed.
    fire(ms) {
      for (const timer of activeTimersOf(ms)) {
        if (!timer.isRepeating) timer.isActive = false;
        timer.firedCount += 1;
        timer.callback();
      }
    },
    // Summary: whenSet shall resolve when a timer of `ms` is active, now or later.
    whenSet(ms) {
      const [active] = activeTimersOf(ms);
      if (active) return Promise.resolve(active);
      return new Promise((resolve) => waiters.push({ ms, resolve }));
    },
  };
}

// Summary: recorder shall return a maker of functions that note each call in `calls` and return `reply`.
function recorder(calls) {
  return (name, reply) => (...args) => {
    calls.push([name, ...args]);
    return reply;
  };
}

// Summary: fakeSession shall return a RunLoadedBoard whose calls go into `calls`, with the watch streams in `watchers`.
function fakeSession(calls) {
  const note = recorder(calls);
  const watchers = [];
  return {
    id: "a", watchers,
    touch: note("touch"),
    writeAnswer: note("writeAnswer", { jobId: 7, done: Promise.resolve({ jobId: 7, ids: ["t"], x: 1, y: 2 }) }),
    draw: note("draw", Promise.resolve({ opId: 1 })),
    drawMermaid: note("drawMermaid", Promise.resolve({ opId: 2 })),
    edit: note("edit", Promise.resolve({ opId: 3 })),
    arrange: note("arrange", Promise.resolve({ opId: 8, ids: [], x: 0, y: 0, width: 0, height: 0 })),
    scrollView: note("scrollView", { openPageCount: 2 }),
    deleteItems: note("deleteItems", { opId: 4 }),
    undo: note("undo", { opId: 5 }),
    takeScreenshot: note("takeScreenshot", Promise.resolve({ path: "p" })),
    exportArea: note("exportArea", Promise.resolve({ png: "x", width: 1, height: 1 })),
    importImage: note("importImage", Promise.resolve({ opId: 6 })),
    loadExcalidraw: note("loadExcalidraw", { opId: null, elementCount: 0 }),
    postActivity: note("postActivity", { signal: "reading" }),
    status: note("status", { id: "a", openPageCount: 2 }),
    items: note("items", { items: [], openPageCount: 2 }),
    sends: note("sends", { sends: [], expiredSendCount: 0 }),
    markSendsShown: note("markSendsShown"),
    excalidrawFile: note("excalidrawFile", { type: "excalidraw" }),
    openWatch(as, sessionKey, writeLine, endStream) {
      calls.push(["openWatch", as, sessionKey]);
      let markClosed = null;
      const watcher = { writeLine, endStream, isClosed: false };
      watcher.closed = new Promise((resolve) => { markClosed = resolve; });
      watchers.push(watcher);
      return {
        name: `${as}-2`,
        close() {
          watcher.isClosed = true;
          markClosed();
        },
      };
    },
  };
}

// Summary: fakeHost shall return a HostBoards whose calls go into `calls`.
// Why: Board `a` is loaded (old ID `old-a`), `b` is unloaded, and `none` does not exist. A test may change `boards`.
function fakeHost() {
  const calls = [];
  const note = recorder(calls);
  const session = fakeSession(calls);
  const boards = new Map([["a", { count: 4 }], ["b", { count: 0 }]]);
  const redirects = new Map([["old-a", "a"]]);
  return {
    calls, session, boards, redirects, isStoppingOrStopped: false,
    resolve(id) {
      const current = redirects.get(id) || id;
      if (!boards.has(current)) return null;
      return { id: current, oldBoardId: current === id ? null : id, isLoaded: current === "a", isArchived: false };
    },
    sendStateOf: (id) => ({ sendCount: boards.get(id).count, ...(boards.get(id).unreadStartPoint ? { unreadStartPoint: boards.get(id).unreadStartPoint } : {}) }),
    sessionFor(id) {
      if (id !== "a") throw new AppError("BoardNotLoaded", 409, "not loaded");
      return session;
    },
    readUnloadedBoard: (id) => ({
      status: note(`stored status ${id}`, { id, openPageCount: 0 }),
      sends: note(`stored sends ${id}`, { sends: [], expiredSendCount: 0 }),
      excalidrawFile: note(`stored file ${id}`, { type: "excalidraw" }),
    }),
    open: note("open", { id: "a", title: "T", url: "u" }),
    linkOf: note("linkOf", { url: "u", lanUrls: [] }),
    close: note("close", { isLoadedBeforeClose: true, isServerStopping: false }),
    archive: note("archive", {}),
    restore: note("restore", {}),
    rename: note("rename", { id: "a", title: "T" }),
    remove: note("remove", {}),
    create: note("create", { id: "n", title: "T" }),
    list: note("list", [{ id: "a" }]),
    status: note("host status", { state: "Serving" }),
  };
}

// Summary: withApi shall run `use` with a Control API on a free port and a manual clock, and close the API after.
async function withApi(use, { vendorState = { unready: null } } = {}) {
  const host = fakeHost();
  const logged = [];
  const stops = [];
  const clock = manualClock();
  const api = createControlApi({
    host, config: { controlPort: 0, maxTextChars: 20 }, redact: (text) => text.split("SECRET").join("[redacted]"),
    clock, debugLog: { write: (fields) => logged.push(fields) }, onStop: () => stops.push("stop"),
    // Spec: IMPS-759
    pageLibraryFetcher: { whenReady: async () => { if (vendorState.unready) throw vendorState.unready; } },
  });
  const port = await api.listen();
  try {
    await use({ host, calls: host.calls, session: host.session, port, api, logged, stops, clock });
  } finally {
    api.endStreams();
    const closing = api.close();
    clock.fire(CLOSE_LIMIT_MS);
    await closing;
  }
}

// Summary: call shall send one request and resolve to { status, json }.
function call(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const data = body === undefined ? "" : text;
    const request = http.request({
      host: "127.0.0.1", port, method, path: urlPath, agent: false, headers: { "content-length": Buffer.byteLength(data), ...headers },
    }, (response) => {
      const parts = [];
      response.on("data", (part) => parts.push(part));
      response.on("end", () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(parts).toString("utf8")) }));
    });
    request.on("error", reject);
    request.end(data);
  });
}

// Why: Each row is [method, rest, body, the calls without touch, isTouch].
const ACCEPTED = [
  ["POST", "/open", { session: "k1", lineHeight: 1.6 }, [["open", "a", { sessionKey: "k1", lineHeight: 1.6 }]], true],
  ["GET", "/url", undefined, [["linkOf", "a"]], false],
  ["POST", "/close", undefined, [["close", "a", "request"]], false],
  ["POST", "/archive", undefined, [["archive", "a"]], false],
  ["POST", "/unarchive", undefined, [["restore", "a"]], false],
  ["POST", "/rename", { newBoardId: "n", title: "New" }, [["rename", "a", { id: "n", title: "New" }]], false],
  ["DELETE", "", { isDeletionPermitted: true }, [["remove", "a", { isDeletionPermitted: true }]], false],
  ["GET", "/status", undefined, [["status"]], false],
  ["GET", "/board", undefined, [["items"]], false],
  ["GET", "/sends?since=3", undefined, [["sends", { since: 3 }]], false],
  ["POST", "/sends/shown", { seqs: [3, 4] }, [["markSendsShown", { seqs: [3, 4], expiredSendCount: 0 }]], false],
  ["GET", "/excalidraw", undefined, [["excalidrawFile"]], false],
  ["POST", "/answer", { text: "hi", at: { x: 1, y: 2, z: 3 }, answeredId: "m1" }, [["writeAnswer", { text: "hi", at: { x: 1, y: 2 }, answeredId: "m1" }]], true],
  ["POST", "/activity", { session: "k1", activity: "reading" }, [["postActivity", "k1", "reading"]], false],
  ["POST", "/draw", { elements: [], isTable: true }, [["draw", { elements: [], isTable: true }]], true],
  ["POST", "/mermaid", { source: "s" }, [["drawMermaid", { source: "s" }]], true],
  ["POST", "/edit", { changes: [] }, [["edit", { changes: [] }]], true],
  ["POST", "/arrange", { aspectRatio: "16:9" }, [["arrange", { aspectRatio: "16:9" }]], true],
  ["POST", "/scroll", { figure: "fig-1" }, [["scrollView", { figure: "fig-1" }]], false],
  ["POST", "/delete-items", { ids: ["x"] }, [["deleteItems", { ids: ["x"] }]], true],
  ["POST", "/undo", undefined, [["undo", {}]], true],
  ["POST", "/screenshot", { focusId: "f", scale: 0.5 }, [["takeScreenshot", { focusId: "f", region: undefined, scale: 0.5 }]], false],
  ["POST", "/export", { format: "png", scale: 4 }, [["exportArea", { format: "png", region: undefined, figure: undefined, excludedIds: undefined, scale: 4 }]], false],
  ["POST", "/import-image", { mimeType: "image/png", dataUrl: "d" }, [["importImage", { mimeType: "image/png", dataUrl: "d", at: null, originalSvgFile: undefined }]], true],
  ["POST", "/excalidraw", { scene: "f" }, [["loadExcalidraw", { scene: "f", at: null }]], true],
];

// Summary: openWatch shall open a watch stream, and resolve at its first data.
function openWatch(port, urlPath) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: urlPath, agent: false }, (response) => {
      const stream = { text: "", close: () => request.destroy() };
      stream.ended = withLimit(new Promise((done) => {
        response.on("end", done);
        response.on("error", done);
        response.on("close", done);
      }), "the end of the watch stream");
      stream.ended.catch(() => undefined);
      response.on("data", (part) => {
        stream.text += part;
        resolve(stream);
      });
    });
    request.on("error", reject);
  });
}

// Section: the routes of a Board

// Spec: IMPS-200, IMPS-252, IMPS-279, IMPS-340, IMPS-543, IMPS-659
test("given each route of a Board, when a client calls it by the ID or the old ID, then it reaches its face and the reply has board, sendCount, and oldBoardId", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [method, rest, body, wanted, isTouch] of ACCEPTED) {
      for (const id of ["a", "old-a"]) {
        calls.length = 0;
        const reply = await call(port, method, `/v1/boards/${id}${rest}`, body);
        const label = `${method} ${id}${rest} ${JSON.stringify(reply.json)}`;
        assert.equal(reply.status, 200, label);
        assert.deepEqual([reply.json.formatVersion, reply.json.board, reply.json.sendCount, reply.json.oldBoardId], [2, "a", 4, id === "a" ? undefined : "old-a"], label);
        assert.deepEqual(calls.filter((entry) => entry[0] !== "touch"), wanted, label);
        assert.equal(calls.filter((entry) => entry[0] === "touch").length, isTouch ? 1 : 0, label);
      }
    }
  });
});

// Spec: IMPS-252
test("should test every route of a Board but watch in the list of accepted calls", () => {
  assert.equal(ACCEPTED.length + 1, CONTROL_BOARD_ROUTES.length, "every route but watch");
});

// Spec: FR-727, FR-1102, IMPS-656
test("given a Send that is unread, when a client asks for the status, then the reply tells where a new session starts", async () => {
  await withApi(async ({ port, host }) => {
    const unreadStartPoint = { seenCount: 1, shownSeqs: [3] };
    host.boards.set("a", { count: 4, unreadStartPoint });
    assert.deepEqual((await call(port, "GET", "/v1/boards/a/status")).json.unreadStartPoint, unreadStartPoint);
    assert.equal("unreadStartPoint" in (await call(port, "GET", "/v1/boards/b/status")).json, false);
  });
});

// Spec: FR-1125, FR-236, IMPS-657, IMPS-658
test("a shown Sends note carries the supplied session key to the Board", async () => {
  await withApi(async ({ port, calls }) => {
    const session = "x".repeat(64);
    const reply = await call(port, "POST", "/v1/boards/a/sends/shown", { seqs: [3, 4], expiredSendCount: 2, session });
    assert.equal(reply.status, 200);
    assert.deepEqual(calls, [["markSendsShown", { seqs: [3, 4], expiredSendCount: 2, sessionKey: session }]]);
  });
});

// Spec: SCN-550, FR-1102, IMPS-658
test("SCN-550: A note of a read which the Board Server refuses", async () => {
  await withApi(async ({ port, calls }) => {
    for (const body of [{}, { seqs: 1 }, { seqs: ["1"] }, { seqs: [1.5] }, { seqs: [-1] }, { seqs: [], expiredSendCount: "1" }, { seqs: [1], expiredSendCount: -1 }]) {
      const reply = await call(port, "POST", "/v1/boards/a/sends/shown", body);
      assert.deepEqual([reply.status, reply.json.errorCode], [400, "InvalidQuery"], JSON.stringify(body));
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-425
test("given a web page or a rebound host name, when it calls any path, then it gets 403 NotLocal", async () => {
  await withApi(async ({ port, calls }) => {
    const wrongHeaders = [
      { origin: `http://127.0.0.1:${port}` }, { origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { host: `evil.example:${port}` }, { host: "127.0.0.1:1" },
    ];
    for (const wrong of wrongHeaders) {
      for (const [method, urlPath] of [["GET", "/v1/status"], ["POST", "/v1/stop"], ["POST", "/v1/boards/a/answer"], ["GET", "/v1/boards/a/url"]]) {
        const reply = await call(port, method, urlPath, "{}", wrong);
        assert.deepEqual([reply.status, reply.json.errorCode], [403, "NotLocal"], `${JSON.stringify(wrong)} ${urlPath}`);
      }
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-425
test("given the host name localhost, when a local program calls the status, then it gets 200", async () => {
  await withApi(async ({ port }) => {
    assert.equal((await call(port, "GET", "/v1/status", undefined, { host: `localhost:${port}` })).status, 200);
  });
});

// Spec: IMPS-255
test("given a bad Board ID, when a client calls a route of a Board, then it gets 400 InvalidBoardId before the Host sees it", async () => {
  await withApi(async ({ port, calls }) => {
    for (const id of ["..", "%2e%2e", "..%2fa", "..\\a", "A", "nul", "a-", "", "a".repeat(33)]) {
      for (const [method, rest] of [["POST", "/open"], ["DELETE", ""], ["GET", "/status"], ["POST", "/archive"]]) {
        const reply = await call(port, method, `/v1/boards/${id}${rest}`, "{}");
        assert.deepEqual([reply.status, reply.json.errorCode], [400, "InvalidBoardId"], `${method} ${id}`);
      }
    }
    for (const body of [{ id: "../x", title: "T" }, { id: 5, title: "T" }, { title: "T" }]) {
      assert.equal((await call(port, "POST", "/v1/boards", body)).json.errorCode, "InvalidBoardId");
    }
    assert.equal((await call(port, "POST", "/v1/boards/a/rename", { newBoardId: "..\\x" })).json.errorCode, "InvalidBoardId");
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-281
test("given an unknown Board ID, when a client calls a route of a Board, then it gets 404 UnknownBoard", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [method, rest] of [["POST", "/open"], ["DELETE", ""], ["GET", "/watch?watcherName=x"], ["GET", "/url"]]) {
      const reply = await call(port, method, `/v1/boards/none${rest}`, "{}");
      assert.deepEqual([reply.status, reply.json.errorCode], [404, "UnknownBoard"]);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-428
test("given a body above the limit of its route, when a client posts it, then it gets 413 TooLarge", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [rest, limit] of [["/answer", MB], ["/rename", MB], ["/import-image", 4 * MB], ["/excalidraw", 40 * MB]]) {
      const reply = await call(port, "POST", `/v1/boards/a${rest}`, " ".repeat(limit + 1));
      assert.deepEqual([reply.status, reply.json.errorCode], [413, "TooLarge"], rest);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-428
test("given a body of 2 MB, when a client posts it to import-image or excalidraw, then the Control API takes it", async () => {
  await withApi(async ({ port }) => {
    for (const rest of ["/import-image", "/excalidraw"]) {
      assert.equal((await call(port, "POST", `/v1/boards/a${rest}`, "{}".padEnd(2 * MB, " "))).status, 200, rest);
    }
  });
});

// Spec: IMPS-31
test("given a body that is no JSON object, when a client posts it, then it gets InvalidJson", async () => {
  await withApi(async ({ port }) => {
    for (const body of ["", "{", "[]", "null"]) assert.equal((await call(port, "POST", "/v1/boards/a/answer", body)).json.errorCode, "InvalidJson");
  });
});

// Section: the stop of the Board Server

// Spec: IMPS-435
test("given a Server that stops, when a client calls any path under /v1/boards, then it gets 503 ServerStopping", async () => {
  await withApi(async ({ port, host, calls }) => {
    host.isStoppingOrStopped = true;
    for (const row of CONTROL_BOARD_ROUTES) {
      const reply = await call(port, row.method, `/v1/boards/a${row.path}`, "{}");
      assert.deepEqual([reply.status, reply.json.errorCode], [503, "ServerStopping"], row.name);
    }
    for (const [method, urlPath] of [["GET", "/v1/boards"], ["POST", "/v1/boards"], ["GET", "/v1/boards/none/status"], ["GET", "/v1/boards/a/nothing"]]) {
      assert.equal((await call(port, method, urlPath, "{}")).status, 503, urlPath);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-436
test("given a Server that stops, when a client calls the status or posts a debug line, then it gets 200", async () => {
  await withApi(async ({ port, host }) => {
    host.isStoppingOrStopped = true;
    assert.equal((await call(port, "GET", "/v1/status")).status, 200);
    assert.equal((await call(port, "POST", "/v1/debug-log", {})).status, 200);
  });
});

// Spec: IMPS-435
for (const urlPath of ["/v1/boards/a/draw", "/v1/boards"]) {
  test(`given a stop that begins while the body of ${urlPath} comes in, when the body ends, then the request gets 503`, async () => {
    await withApi(async ({ port, host, calls }) => {
      let readCount = 0;
      let markFirstRead = null;
      const firstRead = new Promise((resolve) => { markFirstRead = resolve; });
      Object.defineProperty(host, "isStoppingOrStopped", {
        get() {
          readCount += 1;
          markFirstRead();
          return readCount > 1;
        },
      });
      const request = http.request({ host: "127.0.0.1", port, method: "POST", path: urlPath, agent: false });
      const status = new Promise((resolve, reject) => {
        request.on("error", reject);
        request.on("response", (response) => {
          response.resume();
          resolve(response.statusCode);
        });
      });
      request.write("{\"id\":\"n\",\"title\":\"T\"");
      await withLimit(firstRead, "the first look at the state of the Server");
      assert.equal(readCount, 1);
      request.end("}");
      assert.equal(await withLimit(status, "the reply"), 503);
      assert.deepEqual(calls, []);
    });
  });
}

// Section: Unloaded Boards and input

// Spec: FR-774, FR-775, FR-776
test("given an Unloaded Board, when a client reads the status, the sends, or the file, then the reply comes from the files of the Board", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [rest, name] of [["/status", "stored status b"], ["/sends", "stored sends b"], ["/excalidraw", "stored file b"]]) {
      calls.length = 0;
      assert.equal((await call(port, "GET", `/v1/boards/b${rest}`)).status, 200);
      assert.equal(calls[0][0], name);
    }
  });
});

// Spec: IMPS-340, IMPS-348
test("given an Unloaded Board, when a client calls another route, then it gets 409 BoardNotLoaded with the fields of the Board", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [method, rest] of [["GET", "/board"], ["POST", "/answer"], ["POST", "/undo"], ["POST", "/activity"], ["GET", "/watch?watcherName=x"]]) {
      const reply = await call(port, method, `/v1/boards/b${rest}`, "{\"text\":\"x\"}");
      assert.deepEqual([reply.status, reply.json.errorCode, reply.json.board, reply.json.sendCount], [409, "BoardNotLoaded", "b", 0], rest);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-31, IMPS-172, FR-919, FR-1206, IMPS-719
test("given a wrong field in a body, when a client posts it, then it gets 400 with the error of the field before the session sees it", async () => {
  await withApi(async ({ port, calls }) => {
    const cases = [
      ["/answer", { text: " " }, "InvalidText"], ["/answer", { text: "x".repeat(21) }, "InvalidText"], ["/answer", { text: "x", at: { x: 1 } }, "InvalidAt"],
      ["/answer", { text: "x", at: null }, "InvalidAt"], ["/screenshot", { scale: 0 }, "InvalidScale"], ["/screenshot", { scale: 1.1 }, "InvalidScale"],
      ["/screenshot", { scale: "1" }, "InvalidScale"], ["/export", { scale: 0.9 }, "InvalidScale"], ["/export", { scale: 4.1 }, "InvalidScale"],
      ["/import-image", { at: "x" }, "InvalidAt"], ["/excalidraw", { at: { x: "1", y: 2 } }, "InvalidAt"],
      ["/open", { lineHeight: 0.9 }, "InvalidLineHeight"], ["/open", { lineHeight: 3.1 }, "InvalidLineHeight"], ["/open", { lineHeight: "2" }, "InvalidLineHeight"],
      ["/rename", { title: " " }, "InvalidTitle"], ["/rename", { title: "x".repeat(81) }, "InvalidTitle"],
      ["/activity", { activity: "reading" }, "InvalidSession"], ["/activity", { session: "", activity: "reading" }, "InvalidSession"],
      ["/activity", { session: "x".repeat(65), activity: "reading" }, "InvalidSession"],
      ["/sends/shown", { seqs: [1], session: "" }, "InvalidSession"],
      ["/sends/shown", { seqs: [1], session: "x".repeat(65) }, "InvalidSession"],
      ["/sends/shown", { seqs: [1], session: 1 }, "InvalidSession"],
      ["/sends/shown", { seqs: [1], session: null }, "InvalidSession"],
    ];
    for (const [rest, body, error] of cases) {
      const reply = await call(port, "POST", `/v1/boards/a${rest}`, body);
      assert.deepEqual([reply.status, reply.json.errorCode], [400, error], `${rest} ${JSON.stringify(body)}`);
    }
    assert.deepEqual(calls.filter((entry) => entry[0] !== "touch"), []);
  });
});

// Spec: FR-1102
test("given a wrong query of sends, when a client reads the sends, then it gets InvalidQuery", async () => {
  await withApi(async ({ port }) => {
    for (const query of ["since=x", "since=-1", "sentAtMs=1.5", "sentAtMs="]) {
      assert.equal((await call(port, "GET", `/v1/boards/a/sends?${query}`)).json.errorCode, "InvalidQuery", query);
    }
  });
});

// Spec: IMPS-719
test("given a wrong Watcher name, when a client opens a watch, then it gets InvalidWatcherName", async () => {
  await withApi(async ({ port, calls }) => {
    for (const as of ["", "?watcherName=", "?watcherName=a%20b", "?watcherName=a%3Eb", `?watcherName=${"x".repeat(33)}`, "?watcherName=a%E2%80%9Db", "?watcherName=a%27b", "?watcherName=a%3Bb"]) {
      assert.equal((await call(port, "GET", `/v1/boards/a/watch${as}`)).json.errorCode, "InvalidWatcherName", as);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-31
test("given an answeredId above 64 characters, when a client posts an Answer, then the session gets no answeredId", async () => {
  await withApi(async ({ port, calls }) => {
    await call(port, "POST", "/v1/boards/a/answer", { text: "x", answeredId: "y".repeat(65) });
    assert.deepEqual(calls.at(-1), ["writeAnswer", { text: "x", at: null, answeredId: null }]);
  });
});

// Spec: FR-1102
test("given both sentAtMs and since, when a client reads the sends, then the session gets sentAtMs only", async () => {
  await withApi(async ({ port, calls }) => {
    await call(port, "GET", "/v1/boards/a/sends?sentAtMs=9&since=1");
    assert.deepEqual(calls.at(-1), ["sends", { sentAtMs: 9 }]);
  });
});

// Section: replies

// Spec: IMPS-30
test("given a Leader Page that does not finish the Answer, when 8 s pass, then the reply is 202 with isQueued", async () => {
  await withApi(async ({ port, session, clock }) => {
    session.writeAnswer = () => ({ jobId: 8, done: new Promise(() => {}) });
    const replied = call(port, "POST", "/v1/boards/a/answer", { text: "x" });
    await withLimit(clock.whenSet(ANSWER_WAIT_MS), "the wait for the Answer");
    clock.fire(ANSWER_WAIT_MS);
    const reply = await withLimit(replied, "the reply of the Answer");
    assert.deepEqual([reply.status, reply.json], [202, { formatVersion: 2, isQueued: true, jobId: 8, openPageCount: 2, board: "a", sendCount: 4 }]);
  });
});

// Spec: IMPS-30, NFR-005
test("given an Answer Job that fails, when a client posts the Answer, then the reply is the error of the Job without the Token", async () => {
  await withApi(async ({ port, session }) => {
    session.writeAnswer = () => ({ jobId: 8, done: Promise.reject(new AppError("JobFailed", 502, "SECRET")) });
    const reply = await call(port, "POST", "/v1/boards/a/answer", { text: "x" });
    assert.deepEqual([reply.status, reply.json], [502, { board: "a", sendCount: 4, errorCode: "JobFailed", problemText: "[redacted]", formatVersion: 2 }]);
  });
});

// Spec: IMPS-279, IMPS-340
test("given a rename of the Board, when it is done, then the reply has the new ID and the old ID", async () => {
  await withApi(async ({ port, host }) => {
    host.rename = () => {
      host.boards.set("n", host.boards.get("a"));
      host.boards.delete("a");
      host.redirects.set("a", "n");
      return { id: "n", title: "T" };
    };
    const renamed = await call(port, "POST", "/v1/boards/a/rename", { newBoardId: "n" });
    assert.deepEqual(renamed.json, { formatVersion: 2, id: "n", title: "T", board: "n", sendCount: 4, oldBoardId: "a" });
  });
});

// Spec: IMPS-340
test("given a delete of the Board, when it is done, then the reply keeps the values from before", async () => {
  await withApi(async ({ port, host }) => {
    host.remove = () => {
      host.boards.delete("a");
      return {};
    };
    assert.deepEqual((await call(port, "DELETE", "/v1/boards/a", { isDeletionPermitted: true })).json, { formatVersion: 2, board: "a", sendCount: 4 });
  });
});

// Spec: FR-713
test("given a delete without isDeletionPermitted true, when a client calls it, then the Host gets no permission", async () => {
  await withApi(async ({ port, calls }) => {
    for (const body of [undefined, {}, { isDeletionPermitted: "true" }, { isDeletionPermitted: 1 }]) {
      await call(port, "DELETE", "/v1/boards/a", body);
      assert.deepEqual(calls.at(-1), ["remove", "a", { isDeletionPermitted: false }]);
    }
  });
});

// Spec: IMPS-340
test("given a refusal of the session with fields, when a client calls the route, then the reply keeps the fields next to the fields of the Board", async () => {
  await withApi(async ({ port, session }) => {
    session.deleteItems = () => {
      throw new AppError("PermissionNeeded", 409, "more than 20", { itemsToDeleteCount: 30 });
    };
    const refused = await call(port, "POST", "/v1/boards/old-a/delete-items", {});
    assert.deepEqual(refused.json, { formatVersion: 2, board: "a", sendCount: 4, oldBoardId: "old-a", itemsToDeleteCount: 30, errorCode: "PermissionNeeded", problemText: "more than 20" });
  });
});

// Spec: NFR-005, FR-869
test("given an unexpected error in the session, when a client calls the route, then it gets 500 Internal with a fixed text and debug.log gets its code", async () => {
  await withApi(async ({ port, session, logged }) => {
    session.edit = () => {
      throw new Error("SECRET path");
    };
    const broken = await call(port, "POST", "/v1/boards/a/edit", {});
    assert.deepEqual([broken.status, broken.json.errorCode, broken.json.problemText], [500, "Internal", "internal error; see debug.log"]);
    assert.deepEqual(logged.at(-1), { component: "ControlApi", event: "ErrorCaught", kind: "edit", errorCode: "Error" });
  });
});

// Section: the routes without a Board

// Spec: IMPS-253, IMPS-342
test("given a running Server, when a client calls GET /v1/status, then the reply has controlApiVersion 2 and the state", async () => {
  await withApi(async ({ port }) => {
    assert.deepEqual((await call(port, "GET", "/v1/status")).json, { formatVersion: 2, controlApiVersion: 2, state: "Serving" });
  });
});

// Spec: FR-1222, FR-1226, IMPS-732, SCN-646
test("given a Host that starts LAN mode, when a client posts /v1/start-lan-mode with an empty body, then the reply is the reply of the Host with formatVersion", async () => {
  await withApi(async ({ host, port }) => {
    host.startLanMode = async () => ({ isLanMode: true, lanPort: 47833, caPort: 47832, lanAddressCount: 1 });
    assert.deepEqual(await call(port, "POST", "/v1/start-lan-mode"), {
      status: 200, json: { formatVersion: 2, isLanMode: true, lanPort: 47833, caPort: 47832, lanAddressCount: 1 },
    });
  });
});

// Spec: SCN-643, FR-1218, IMPS-729, IMPS-553
test("given a Host that refuses LAN mode after caNotAfter, when a client posts /v1/start-lan-mode, then the reply is 409 CertMissing with the text of IMPS-729", async () => {
  await withApi(async ({ host, port }) => {
    host.startLanMode = async () => {
      throw new AppError("CertMissing", 409, "LAN mode ended after 2035-12-31; the board works on this computer");
    };
    assert.deepEqual(await call(port, "POST", "/v1/start-lan-mode", {}), {
      status: 409, json: { formatVersion: 2, errorCode: "CertMissing", problemText: "LAN mode ended after 2035-12-31; the board works on this computer" },
    });
  });
});

// Spec: SCN-652, FR-1227, IMPS-737
test("given a Host whose start of LAN mode fails with a fault of the code, when a client posts /v1/start-lan-mode, then the reply is 500 Internal", async () => {
  await withApi(async ({ host, port }) => {
    host.startLanMode = async () => {
      throw new TypeError("networkInterfaces broke");
    };
    assert.deepEqual(await call(port, "POST", "/v1/start-lan-mode", {}), {
      status: 500, json: { formatVersion: 2, errorCode: "Internal", problemText: "internal error; see debug.log" },
    });
  });
});

// Spec: IMPS-253
test("given the list route, when a client calls it with and without includesArchived, then the Host gets the choice", async () => {
  await withApi(async ({ port, calls }) => {
    assert.deepEqual((await call(port, "GET", "/v1/boards")).json, { formatVersion: 2, boards: [{ id: "a" }] });
    await call(port, "GET", "/v1/boards?includesArchived=1");
    assert.deepEqual(calls.filter((entry) => entry[0] === "list"), [["list", { includesArchived: false }], ["list", { includesArchived: true }]]);
  });
});

// Spec: IMPS-253
test("given a title of 80 signs, when a client creates a Board, then the reply is 201 and the Host gets only the ID and the title", async () => {
  await withApi(async ({ port, calls }) => {
    const title = "\u65e5".repeat(80);
    const made = await call(port, "POST", "/v1/boards", { id: "n", title, extra: 1 });
    assert.deepEqual([made.status, made.json], [201, { formatVersion: 2, id: "n", title: "T" }]);
    assert.deepEqual(calls.at(-1), ["create", { id: "n", title }]);
  });
});

// Spec: IMPS-253
test("given no title, an empty title, or a title above 80 signs, when a client creates a Board, then it gets InvalidTitle", async () => {
  await withApi(async ({ port }) => {
    for (const bad of [undefined, "", "x".repeat(81)]) {
      assert.equal((await call(port, "POST", "/v1/boards", { id: "n", title: bad })).json.errorCode, "InvalidTitle");
    }
  });
});

// Spec: FR-869, IMPS-253
test("given a debug line of the MCP Server, when it is posted, then debug.log keeps known fields and a valid Board ID only", async () => {
  await withApi(async ({ port, logged }) => {
    await call(port, "POST", "/v1/debug-log", { tool: "read_board", errorCode: "ok", durationMs: 4, toolItemCount: 2, board: "a", component: "page", text: "x" });
    await call(port, "POST", "/v1/debug-log", { tool: "t", board: "../a" });
    assert.deepEqual(logged[0], { component: "mcp", tool: "read_board", errorCode: "ok", durationMs: 4, toolItemCount: 2, board: "a" });
    assert.equal(logged[1].board, undefined);
  });
});

// Spec: IMPS-62
test("given a path that is no route, when a client calls it, then it gets 404", async () => {
  await withApi(async ({ port }) => {
    for (const [method, urlPath] of [["GET", "/"], ["POST", "/v1/answer"], ["GET", "/v1/board"], ["GET", "/v1/boards/a/nothing"]]) {
      assert.equal((await call(port, method, urlPath)).status, 404, urlPath);
    }
  });
});

// Spec: IMPS-4
test("given a running Server, when a client posts /v1/stop, then the reply is 202 and the stop runs after the reply", async () => {
  await withApi(async ({ port, stops, clock }) => {
    assert.equal((await call(port, "POST", "/v1/stop")).status, 202);
    assert.deepEqual(stops, [], "the stop waits for the next turn");
    clock.fire(STOP_DELAY_MS);
    assert.deepEqual(stops, ["stop"]);
  });
});

// Section: the watch stream

const WATCH_URL = "/v1/boards/old-a/watch?watcherName=claude&session=k1";

// Spec: IMPS-549
test("given a Watcher name of any script, when a client opens a watch, then the session gets the name as it is", async () => {
  await withApi(async ({ port, calls, session }) => {
    const japanese = await openWatch(port, `/v1/boards/a/watch?${new URLSearchParams({ watcherName: "\u592a\u90ce" })}`);
    assert.deepEqual(calls.pop().slice(0, 2), ["openWatch", "\u592a\u90ce"], "a name of any script comes through as it is");
    session.watchers.pop().endStream();
    await japanese.ended;
  });
});

// Spec: IMPS-549, IMPS-304
test("given an open watch, when the session writes a line and ends the stream, then the stream holds WatchStarted, the line, and nothing later", async () => {
  await withApi(async ({ port, calls, session }) => {
    const first = await openWatch(port, WATCH_URL);
    assert.deepEqual(JSON.parse(first.text), { formatVersion: 2, event: "WatchStarted", board: "a", watcherName: "claude-2", atMs: 5000 });
    assert.deepEqual(calls, [["openWatch", "claude", "k1"]], "a watch is no touch");
    session.watchers[0].writeLine("{\"event\":\"BoardUnloaded\"}");
    session.watchers[0].endStream();
    session.watchers[0].endStream();
    session.watchers[0].writeLine("late");
    await first.ended;
    assert.deepEqual(first.text.trimEnd().split("\n").slice(1), ["{\"event\":\"BoardUnloaded\"}"]);
  });
});

// Spec: IMPS-549
test("given an open watch, when the client ends it, then the session closes the Watcher", async () => {
  await withApi(async ({ port, session }) => {
    const stream = await openWatch(port, WATCH_URL);
    stream.close();
    await withLimit(session.watchers[0].closed, "the close of the Watcher");
    session.watchers[0].writeLine("to nobody");
    assert.equal(session.watchers[0].isClosed, true);
  });
});

// Spec: IMPS-439
test("given an open watch, when the Server ends every stream, then the stream ends after its first line", async () => {
  await withApi(async ({ port, api }) => {
    const stream = await openWatch(port, WATCH_URL);
    api.endStreams();
    await stream.ended;
    assert.equal(stream.text.trimEnd().split("\n").length, 1);
  });
});

// Spec: IMPS-549
test("given a session that writes a line and ends while the stream opens, when the stream opens, then the line comes after the name and the stream ends", async () => {
  await withApi(async ({ port, session }) => {
    session.openWatch = (as, sessionKey, writeLine, endStream) => {
      writeLine("{\"early\":1}");
      endStream();
      return { name: as, close() {} };
    };
    const stream = await openWatch(port, "/v1/boards/a/watch?watcherName=w");
    await stream.ended;
    const lines = stream.text.trimEnd().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual([lines.length, lines[0].event, lines[1]], [2, "WatchStarted", { early: 1 }]);
  });
});

// Summary: closeWithSweeps shall close the API and fire only the sweep of idle connections until the close ends.
// Why: It resolves to true when the close ended with no cut by the limit, as a real sweep every 50 ms does.
async function closeWithSweeps(closing, clock) {
  let isClosed = false;
  const closed = closing.then(() => { isClosed = true; });
  for (let turn = 0; turn < MAX_SWEEP_TURNS && !isClosed; turn += 1) {
    clock.fire(CLOSE_SWEEP_MS);
    await new Promise(setImmediate);
  }
  if (!isClosed) return false;
  await closed;
  return clock.firedCount(CLOSE_LIMIT_MS) === 0;
}

// Spec: IMPS-10
test("given a running reply and a client that keeps its connection, when the Control API closes, then the reply ends and the close needs no cut by the limit", async () => {
  await withApi(async ({ port, session, api, clock }) => {
    let finishDraw = null;
    let markDrawStarted = null;
    const drawStarted = new Promise((resolve) => { markDrawStarted = resolve; });
    session.draw = () => new Promise((resolve) => {
      finishDraw = resolve;
      markDrawStarted();
    });
    const agent = new http.Agent({ keepAlive: true });
    const status = new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, method: "POST", path: "/v1/boards/a/draw", agent }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      });
      request.on("error", reject);
      request.end("{}");
    });
    await withLimit(drawStarted, "the start of the draw");
    const closing = api.close();
    finishDraw({ opId: 1 });
    assert.equal(await withLimit(status, "the reply of the draw"), 200);
    assert.equal(await closeWithSweeps(closing, clock), true, "before the limit that cuts connections");
    agent.destroy();
  });
});

// Spec: SCN-662, IMPS-759, FR-1249
test("given libraries of the Page that are not ready, when the Agent opens a Board, then the open gets 503 PageLibrariesUnavailable and loads nothing", async () => {
  const unready = new AppError("PageLibrariesUnavailable", 503, "the libraries of the page are not ready: no internet");
  await withApi(async ({ port, calls }) => {
    const reply = await call(port, "POST", "/v1/boards/a/open", { session: "k1" });
    assert.deepEqual([reply.status, reply.json.errorCode], [503, "PageLibrariesUnavailable"]);
    assert.match(reply.json.problemText, /no internet/);
    assert.equal(calls.some((entry) => entry[0] === "open"), false);
  }, { vendorState: { unready } });
});

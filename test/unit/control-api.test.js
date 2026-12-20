"use strict";

// Summary: Tests of the Control API over real HTTP on a free port, with a fake Host in the form of 16.2 and 16.3 of the architecture.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createControlApi } = require(path.join(LIB, "control-api"));
const { CONTROL_BOARD_ROUTES } = require(path.join(LIB, "route-table"));
const { AppError } = require(path.join(LIB, "app-error"));

const MB = 1024 * 1024;

function recorder(calls) {
  return (name, reply) => (...args) => {
    calls.push([name, ...args]);
    return reply;
  };
}

function fakeSession(calls) {
  const note = recorder(calls);
  const watchers = [];
  return {
    id: "a", watchers,
    touch: note("touch"),
    say: note("say", { jobId: 7, done: Promise.resolve({ jobId: 7, ids: ["t"], x: 1, y: 2 }) }),
    draw: note("draw", Promise.resolve({ opId: 1 })),
    mermaid: note("mermaid", Promise.resolve({ opId: 2 })),
    edit: note("edit", Promise.resolve({ opId: 3 })),
    deleteItems: note("deleteItems", { opId: 4 }),
    undo: note("undo", { opId: 5 }),
    shot: note("shot", Promise.resolve({ path: "p" })),
    exportArea: note("exportArea", Promise.resolve({ png: "x", width: 1, height: 1 })),
    importImage: note("importImage", Promise.resolve({ opId: 6 })),
    load: note("load", { opId: null, count: 0 }),
    setSignal: note("setSignal"),
    status: note("status", { id: "a", pageCount: 2 }),
    items: note("items", { items: [], pageCount: 2 }),
    sends: note("sends", { sends: [], lost: 0 }),
    excalidrawFile: note("excalidrawFile", { type: "excalidraw" }),
    openWatch(as, sessionKey, writeLine, endStream) {
      calls.push(["openWatch", as, sessionKey]);
      const watcher = { writeLine, endStream, isClosed: false };
      watchers.push(watcher);
      return {
        name: `${as}-2`,
        close() {
          watcher.isClosed = true;
        },
      };
    },
  };
}

// Why: Board `a` is loaded (old ID `old-a`), `b` is unloaded, and `none` does not exist. A test may change `boards`.
function fakeHost() {
  const calls = [];
  const note = recorder(calls);
  const session = fakeSession(calls);
  const boards = new Map([["a", { count: 4 }], ["b", { count: 0 }]]);
  const forwards = new Map([["old-a", "a"]]);
  return {
    calls, session, boards, forwards, isStopping: false,
    resolve(id) {
      const current = forwards.get(id) || id;
      if (!boards.has(current)) return null;
      return { id: current, movedFrom: current === id ? null : id, isLoaded: current === "a", isArchived: false };
    },
    sendCountOf: (id) => boards.get(id).count,
    sessionFor(id) {
      if (id !== "a") throw new AppError("BoardStopped", 409, "not loaded");
      return session;
    },
    storedView: (id) => ({
      status: note(`stored status ${id}`, { id, pageCount: 0 }),
      sends: note(`stored sends ${id}`, { sends: [], lost: 0 }),
      excalidrawFile: note(`stored file ${id}`, { type: "excalidraw" }),
    }),
    open: note("open", { id: "a", title: "T", url: "u" }),
    linkOf: note("linkOf", { url: "u", lanUrls: [] }),
    close: note("close", { wasLoaded: true, serverStopping: false }),
    archive: note("archive", {}),
    restore: note("restore", {}),
    rename: note("rename", { id: "a", title: "T" }),
    remove: note("remove", {}),
    create: note("create", { id: "n", title: "T" }),
    list: note("list", [{ id: "a" }]),
    status: note("host status", { state: "Serving" }),
  };
}

async function withApi(run, clock = {}) {
  const host = fakeHost();
  const logged = [];
  const stops = [];
  const api = createControlApi({
    host, config: { lan: false, controlPort: 0, maxTextChars: 20 }, redact: (text) => text.split("SECRET").join("[redacted]"),
    clock: { now: () => 5000, setTimeout, clearTimeout, setInterval, clearInterval, ...clock },
    debugLog: { write: (fields) => logged.push(fields) }, onStop: () => stops.push("stop"),
  });
  const port = await api.listen();
  try {
    await run({ host, calls: host.calls, session: host.session, port, api, logged, stops });
  } finally {
    api.endStreams();
    await api.close();
  }
}

function call(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const data = body === undefined ? "" : text;
    const req = http.request({
      host: "127.0.0.1", port, method, path: urlPath, agent: false, headers: { "content-length": Buffer.byteLength(data), ...headers },
    }, (res) => {
      const parts = [];
      res.on("data", (part) => parts.push(part));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(parts).toString("utf8")) }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

async function until(check) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("the expected state did not come");
}

// Why: Each row is [method, rest, body, the calls without touch, isTouch].
const ACCEPTED = [
  ["POST", "/open", { session: "k1", lineHeight: 1.6 }, [["open", "a", { sessionKey: "k1", lineHeight: 1.6 }]], true],
  ["GET", "/link", undefined, [["linkOf", "a"]], false],
  ["POST", "/close", undefined, [["close", "a", "request"]], false],
  ["POST", "/archive", undefined, [["archive", "a"]], false],
  ["POST", "/restore", undefined, [["restore", "a"]], false],
  ["POST", "/rename", { id: "n", title: "New" }, [["rename", "a", { id: "n", title: "New" }]], false],
  ["DELETE", "", { confirm: true }, [["remove", "a", { confirm: true }]], false],
  ["GET", "/status", undefined, [["status"]], false],
  ["GET", "/board", undefined, [["items"]], false],
  ["GET", "/sends?since=3", undefined, [["sends", { since: 3 }]], false],
  ["GET", "/excalidraw", undefined, [["excalidrawFile"]], false],
  ["POST", "/say", { text: "hi", at: { x: 1, y: 2, z: 3 }, answeredId: "m1" }, [["say", { text: "hi", at: { x: 1, y: 2 }, answeredId: "m1" }]], true],
  ["POST", "/signal", { state: "reading" }, [["setSignal", "reading"]], false],
  ["POST", "/draw", { elements: [], isTable: true }, [["draw", { elements: [], isTable: true }]], true],
  ["POST", "/mermaid", { source: "s" }, [["mermaid", { source: "s" }]], true],
  ["POST", "/edit", { changes: [] }, [["edit", { changes: [] }]], true],
  ["POST", "/delete", { ids: ["x"] }, [["deleteItems", { ids: ["x"] }]], true],
  ["POST", "/undo", undefined, [["undo", {}]], true],
  ["POST", "/shot", { focusId: "f", scale: 0.5 }, [["shot", { focusId: "f", region: undefined, scale: 0.5 }]], false],
  ["POST", "/export", { format: "png", scale: 4 }, [["exportArea", { format: "png", region: undefined, figure: undefined, exclude: undefined, scale: 4 }]], false],
  ["POST", "/import", { mimeType: "image/png", dataUrl: "d" }, [["importImage", { mimeType: "image/png", dataUrl: "d", at: null, link: undefined }]], true],
  ["POST", "/load", { file: "f" }, [["load", { file: "f", at: null }]], true],
];

// Spec: IMPS-200, IMPS-252, IMPS-279, IMPS-340, IMPS-543
test("each route of a Board reaches its face, and every reply has board, sendCount, and movedFrom after a forward", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [method, rest, body, wanted, isTouch] of ACCEPTED) {
      for (const id of ["a", "old-a"]) {
        calls.length = 0;
        const reply = await call(port, method, `/v1/boards/${id}${rest}`, body);
        const label = `${method} ${id}${rest} ${JSON.stringify(reply.json)}`;
        assert.equal(reply.status, 200, label);
        assert.deepEqual([reply.json.v, reply.json.board, reply.json.sendCount, reply.json.movedFrom], [1, "a", 4, id === "a" ? undefined : "old-a"], label);
        assert.deepEqual(calls.filter((entry) => entry[0] !== "touch"), wanted, label);
        assert.equal(calls.filter((entry) => entry[0] === "touch").length, isTouch ? 1 : 0, label);
      }
    }
    assert.equal(ACCEPTED.length + 1, CONTROL_BOARD_ROUTES.length, "every route but watch");
  });
});

// Spec: IMPS-425
test("a web page and a rebound name get 403 NotLocal on every path", async () => {
  await withApi(async ({ port, calls }) => {
    const wrongHeaders = [
      { origin: `http://127.0.0.1:${port}` }, { origin: "https://evil.example" }, { origin: "null" }, { host: `evil.example:${port}` }, { host: "127.0.0.1:1" },
    ];
    for (const wrong of wrongHeaders) {
      for (const [method, urlPath] of [["GET", "/v1/status"], ["POST", "/v1/stop"], ["POST", "/v1/boards/a/say"], ["GET", "/v1/boards/a/link"]]) {
        const reply = await call(port, method, urlPath, "{}", wrong);
        assert.deepEqual([reply.status, reply.json.error], [403, "NotLocal"], `${JSON.stringify(wrong)} ${urlPath}`);
      }
    }
    assert.deepEqual(calls, []);
    assert.equal((await call(port, "GET", "/v1/status", undefined, { host: `localhost:${port}` })).status, 200);
  });
});

// Spec: IMPS-255, IMPS-281
test("a bad ID gets 400 before the Host sees it, and an unknown ID 404", async () => {
  await withApi(async ({ port, calls }) => {
    for (const id of ["..", "%2e%2e", "..%2fa", "..\\a", "A", "nul", "a-", "", "a".repeat(33)]) {
      for (const [method, rest] of [["POST", "/open"], ["DELETE", ""], ["GET", "/status"], ["POST", "/archive"]]) {
        const reply = await call(port, method, `/v1/boards/${id}${rest}`, "{}");
        assert.deepEqual([reply.status, reply.json.error], [400, "InvalidBoardId"], `${method} ${id}`);
      }
    }
    for (const body of [{ id: "../x", title: "T" }, { id: 5, title: "T" }, { title: "T" }]) {
      assert.equal((await call(port, "POST", "/v1/boards", body)).json.error, "InvalidBoardId");
    }
    assert.equal((await call(port, "POST", "/v1/boards/a/rename", { id: "..\\x" })).json.error, "InvalidBoardId");
    for (const [method, rest] of [["POST", "/open"], ["DELETE", ""], ["GET", "/watch?as=x"], ["GET", "/link"]]) {
      const reply = await call(port, method, `/v1/boards/none${rest}`, "{}");
      assert.deepEqual([reply.status, reply.json.error], [404, "NoSuchBoard"]);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-428
test("the body limits: 1 MB, 4 MB for import, 40 MB for load", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [rest, limit] of [["/say", MB], ["/rename", MB], ["/import", 4 * MB], ["/load", 40 * MB]]) {
      const reply = await call(port, "POST", `/v1/boards/a${rest}`, " ".repeat(limit + 1));
      assert.deepEqual([reply.status, reply.json.error], [413, "TooLarge"], rest);
    }
    assert.deepEqual(calls, []);
    for (const rest of ["/import", "/load"]) {
      assert.equal((await call(port, "POST", `/v1/boards/a${rest}`, "{}".padEnd(2 * MB, " "))).status, 200, rest);
    }
    for (const body of ["", "{", "[]", "null"]) assert.equal((await call(port, "POST", "/v1/boards/a/say", body)).json.error, "InvalidJson");
  });
});

// Spec: IMPS-435, IMPS-436
test("while the Server stops, every request under /v1/boards gets 503, and the status still answers", async () => {
  await withApi(async ({ port, host, calls }) => {
    host.isStopping = true;
    for (const row of CONTROL_BOARD_ROUTES) {
      const reply = await call(port, row.method, `/v1/boards/a${row.path}`, "{}");
      assert.deepEqual([reply.status, reply.json.error], [503, "ServerStopping"], row.name);
    }
    for (const [method, urlPath] of [["GET", "/v1/boards"], ["POST", "/v1/boards"], ["GET", "/v1/boards/none/status"], ["GET", "/v1/boards/a/nothing"]]) {
      assert.equal((await call(port, method, urlPath, "{}")).status, 503, urlPath);
    }
    assert.deepEqual(calls, []);
    assert.equal((await call(port, "GET", "/v1/status")).status, 200);
    assert.equal((await call(port, "POST", "/v1/debug", {})).status, 200);
  });
});

// Spec: IMPS-435
test("a stop that begins while the body comes in refuses the request", async () => {
  for (const urlPath of ["/v1/boards/a/draw", "/v1/boards"]) {
    await withApi(async ({ port, host, calls }) => {
      let reads = 0;
      Object.defineProperty(host, "isStopping", {
        get() {
          reads += 1;
          return reads > 1;
        },
      });
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: urlPath, agent: false });
      const status = new Promise((resolve, reject) => {
        req.on("error", reject);
        req.on("response", (res) => {
          res.resume();
          resolve(res.statusCode);
        });
      });
      req.write("{\"id\":\"n\",\"title\":\"T\"");
      await until(() => reads === 1);
      req.end("}");
      assert.equal(await status, 503);
      assert.deepEqual(calls, []);
    });
  }
});

// Spec: FR-774, FR-775, FR-776, IMPS-340, IMPS-348
test("an Unloaded Board answers reads from its files and refuses the rest, with its fields in the refusal", async () => {
  await withApi(async ({ port, calls }) => {
    for (const [rest, name] of [["/status", "stored status b"], ["/sends", "stored sends b"], ["/excalidraw", "stored file b"]]) {
      calls.length = 0;
      assert.equal((await call(port, "GET", `/v1/boards/b${rest}`)).status, 200);
      assert.equal(calls[0][0], name);
    }
    calls.length = 0;
    for (const [method, rest] of [["GET", "/board"], ["POST", "/say"], ["POST", "/undo"], ["POST", "/signal"], ["GET", "/watch?as=x"]]) {
      const reply = await call(port, method, `/v1/boards/b${rest}`, "{\"text\":\"x\"}");
      assert.deepEqual([reply.status, reply.json.error, reply.json.board, reply.json.sendCount], [409, "BoardStopped", "b", 0], rest);
    }
    assert.deepEqual(calls, []);
  });
});

// Spec: IMPS-31, IMPS-172, FR-919
test("wrong input is refused before it reaches the session", async () => {
  await withApi(async ({ port, calls }) => {
    const cases = [
      ["/say", { text: " " }, "InvalidText"], ["/say", { text: "x".repeat(21) }, "InvalidText"], ["/say", { text: "x", at: { x: 1 } }, "InvalidAt"],
      ["/say", { text: "x", at: null }, "InvalidAt"], ["/shot", { scale: 0 }, "InvalidScale"], ["/shot", { scale: 1.1 }, "InvalidScale"],
      ["/shot", { scale: "1" }, "InvalidScale"], ["/export", { scale: 0.9 }, "InvalidScale"], ["/export", { scale: 4.1 }, "InvalidScale"],
      ["/import", { at: "x" }, "InvalidAt"], ["/load", { at: { x: "1", y: 2 } }, "InvalidAt"],
      ["/open", { lineHeight: 0.9 }, "InvalidLineHeight"], ["/open", { lineHeight: 3.1 }, "InvalidLineHeight"], ["/open", { lineHeight: "2" }, "InvalidLineHeight"],
      ["/rename", { title: " " }, "InvalidTitle"], ["/rename", { title: "x".repeat(81) }, "InvalidTitle"],
    ];
    for (const [rest, body, error] of cases) {
      const reply = await call(port, "POST", `/v1/boards/a${rest}`, body);
      assert.deepEqual([reply.status, reply.json.error], [400, error], `${rest} ${JSON.stringify(body)}`);
    }
    for (const query of ["since=x", "since=-1", "atMs=1.5", "atMs="]) {
      assert.equal((await call(port, "GET", `/v1/boards/a/sends?${query}`)).json.error, "InvalidQuery", query);
    }
    for (const as of ["", "?as=", "?as=a%20b", "?as=a%3Eb", `?as=${"x".repeat(33)}`]) {
      assert.equal((await call(port, "GET", `/v1/boards/a/watch${as}`)).json.error, "InvalidWatcherName", as);
    }
    assert.deepEqual(calls.filter((entry) => entry[0] !== "touch"), []);
    await call(port, "POST", "/v1/boards/a/say", { text: "x", answeredId: "y".repeat(65) });
    assert.deepEqual(calls.at(-1), ["say", { text: "x", at: null, answeredId: null }]);
    await call(port, "GET", "/v1/boards/a/sends?atMs=9&since=1");
    assert.deepEqual(calls.at(-1), ["sends", { atMs: 9 }]);
  });
});

// Spec: IMPS-30
test("say answers 202 when the Leader takes longer than 8 s, and the error of the Job otherwise", async () => {
  const waits = [];
  const quickClock = {
    // Why: The wait of `say` ends at once here; the timers of the close keep their own time.
    setTimeout(run, ms) {
      waits.push(ms);
      return setTimeout(run, ms === 8000 ? 1 : ms);
    },
  };
  await withApi(async ({ port, session }) => {
    session.say = () => ({ jobId: 8, done: new Promise(() => {}) });
    const reply = await call(port, "POST", "/v1/boards/a/say", { text: "x" });
    assert.deepEqual([reply.status, reply.json], [202, { v: 1, queued: true, jobId: 8, pageCount: 2, board: "a", sendCount: 4 }]);
    assert.ok(waits.includes(8000));
  }, quickClock);
  await withApi(async ({ port, session }) => {
    session.say = () => ({ jobId: 8, done: Promise.reject(new AppError("JobFailed", 502, "SECRET")) });
    const reply = await call(port, "POST", "/v1/boards/a/say", { text: "x" });
    assert.deepEqual([reply.status, reply.json], [502, { board: "a", sendCount: 4, error: "JobFailed", message: "[redacted]", v: 1 }]);
  });
});

// Spec: IMPS-279, IMPS-340
test("the reply of a rename has the new ID, and the reply of a delete keeps the values from before", async () => {
  await withApi(async ({ port, host }) => {
    host.rename = () => {
      host.boards.set("n", host.boards.get("a"));
      host.boards.delete("a");
      host.forwards.set("a", "n");
      return { id: "n", title: "T" };
    };
    const renamed = await call(port, "POST", "/v1/boards/a/rename", { id: "n" });
    assert.deepEqual(renamed.json, { v: 1, id: "n", title: "T", board: "n", sendCount: 4, movedFrom: "a" });
    host.remove = () => {
      host.boards.delete("n");
      return {};
    };
    assert.deepEqual((await call(port, "DELETE", "/v1/boards/n", { confirm: true })).json, { v: 1, board: "n", sendCount: 4 });
  });
});

// Spec: FR-713
test("only confirm: true confirms a delete", async () => {
  await withApi(async ({ port, calls }) => {
    for (const body of [undefined, {}, { confirm: "true" }, { confirm: 1 }]) {
      await call(port, "DELETE", "/v1/boards/a", body);
      assert.deepEqual(calls.at(-1), ["remove", "a", { confirm: false }]);
    }
  });
});

// Spec: IMPS-340, NFR-005
test("a refusal keeps its own fields next to the fields of the Board, and another error is 500 with no secret", async () => {
  await withApi(async ({ port, session }) => {
    session.deleteItems = () => {
      throw new AppError("ConfirmNeeded", 409, "more than 20", { count: 30 });
    };
    const refused = await call(port, "POST", "/v1/boards/old-a/delete", {});
    assert.deepEqual(refused.json, { v: 1, board: "a", sendCount: 4, movedFrom: "old-a", count: 30, error: "ConfirmNeeded", message: "more than 20" });
    session.edit = () => {
      throw new Error("SECRET path");
    };
    const broken = await call(port, "POST", "/v1/boards/a/edit", {});
    assert.deepEqual([broken.status, broken.json.error, broken.json.message], [500, "Internal", "[redacted] path"]);
  });
});

// Spec: IMPS-4, IMPS-62, IMPS-253, IMPS-342
test("the routes without a Board: status, list, create, debug, stop, and no others", async () => {
  await withApi(async ({ port, calls, logged, stops }) => {
    assert.deepEqual((await call(port, "GET", "/v1/status")).json, { v: 1, controlApiVersion: 2, state: "Serving" });
    assert.deepEqual((await call(port, "GET", "/v1/boards")).json, { v: 1, boards: [{ id: "a" }] });
    await call(port, "GET", "/v1/boards?archived=1");
    assert.deepEqual(calls.filter((entry) => entry[0] === "list"), [["list", { isArchivedToo: false }], ["list", { isArchivedToo: true }]]);
    const title = "\u65e5".repeat(80);
    const made = await call(port, "POST", "/v1/boards", { id: "n", title, extra: 1 });
    assert.deepEqual([made.status, made.json], [201, { v: 1, id: "n", title: "T" }]);
    assert.deepEqual(calls.at(-1), ["create", { id: "n", title }]);
    for (const bad of [undefined, "", "x".repeat(81)]) {
      assert.equal((await call(port, "POST", "/v1/boards", { id: "n", title: bad })).json.error, "InvalidTitle");
    }
    await call(port, "POST", "/v1/debug", { tool: "read_board", code: "ok", durationMs: 4, count: 2, board: "a", source: "page", text: "x" });
    await call(port, "POST", "/v1/debug", { tool: "t", board: "../a" });
    assert.deepEqual(logged[0], { source: "mcp", tool: "read_board", code: "ok", durationMs: 4, count: 2, board: "a" });
    assert.equal(logged[1].board, undefined);
    for (const [method, urlPath] of [["GET", "/"], ["POST", "/v1/say"], ["GET", "/v1/board"], ["GET", "/v1/boards/a/nothing"]]) {
      assert.equal((await call(port, method, urlPath)).status, 404, urlPath);
    }
    assert.equal((await call(port, "POST", "/v1/stop")).status, 202);
    await until(() => stops.length === 1);
  });
});

function openWatch(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: urlPath, agent: false }, (res) => {
      const stream = { text: "", close: () => req.destroy() };
      stream.ended = new Promise((done) => {
        res.on("end", done);
        res.on("error", done);
      });
      res.on("data", (part) => {
        stream.text += part;
        resolve(stream);
      });
    });
    req.on("error", reject);
  });
}

// Spec: IMPS-549, IMPS-304, IMPS-439
test("the watch stream: the given name first, then the lines, then an end by the session, the client, or the stop", async () => {
  await withApi(async ({ port, calls, session, api }) => {
    const url = "/v1/boards/old-a/watch?as=claude&session=k1";
    const first = await openWatch(port, url);
    assert.deepEqual(JSON.parse(first.text), { v: 1, event: "WatchStarted", board: "a", as: "claude-2", atMs: 5000 });
    assert.deepEqual(calls, [["openWatch", "claude", "k1"]], "a watch is no touch");
    session.watchers[0].writeLine("{\"event\":\"BoardUnloaded\"}");
    session.watchers[0].endStream();
    session.watchers[0].endStream();
    session.watchers[0].writeLine("late");
    await first.ended;
    assert.deepEqual(first.text.trimEnd().split("\n").slice(1), ["{\"event\":\"BoardUnloaded\"}"]);
    const second = await openWatch(port, url);
    second.close();
    await until(() => session.watchers[1].isClosed);
    session.watchers[1].writeLine("to nobody");
    const third = await openWatch(port, url);
    api.endStreams();
    await third.ended;
    assert.equal(third.text.trimEnd().split("\n").length, 1);
  });
});

// Spec: IMPS-549
test("a line that the session writes while the stream opens comes after the name, and an early end still ends it", async () => {
  await withApi(async ({ port, session }) => {
    session.openWatch = (as, sessionKey, writeLine, endStream) => {
      writeLine("{\"early\":1}");
      endStream();
      return { name: as, close() {} };
    };
    const stream = await openWatch(port, "/v1/boards/a/watch?as=w");
    await stream.ended;
    const lines = stream.text.trimEnd().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual([lines.length, lines[0].event, lines[1]], [2, "WatchStarted", { early: 1 }]);
  });
});

// Spec: IMPS-10
test("close lets a running reply end and does not wait for an idle connection", async () => {
  await withApi(async ({ port, session, api }) => {
    let finish;
    session.draw = () => new Promise((resolve) => {
      finish = resolve;
    });
    const agent = new http.Agent({ keepAlive: true });
    const status = new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/v1/boards/a/draw", agent }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.on("error", reject);
      req.end("{}");
    });
    await until(() => finish !== undefined);
    const startMs = Date.now();
    const closed = api.close();
    finish({ opId: 1 });
    assert.equal(await status, 200);
    await closed;
    assert.ok(Date.now() - startMs < 1500, "before the limit that cuts connections");
    agent.destroy();
  });
});

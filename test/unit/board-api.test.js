"use strict";

// Summary: Tests of the Board API over real HTTP on a free port, with a fake Host in the form of 16.2 and 16.3 of the architecture.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardApi, pageDebugEvents } = require(path.join(LIB, "board-api"));
const { AppError } = require(path.join(LIB, "app-error"));
const { sameSecret } = require(path.join(LIB, "http-util"));

const MB = 1024 * 1024;
const TOKEN_A = "token-of-board-a-0001";
const TOKEN_B = "token-of-board-b-0002";
const PAGE_ID = "pageAAAA1";
const PAGE = Object.freeze({ page: PAGE_ID });
const CLOCK = { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval };

function fakeSession(id) {
  const calls = [];
  const note = (name, reply) => (...args) => {
    calls.push([name, ...args]);
    return reply;
  };
  const pages = new Map();
  return {
    id, calls, pages,
    touch: note("touch"),
    receiveElements: note("receiveElements", 2),
    receiveFiles: note("receiveFiles", { added: 1, rejected: [] }),
    send: note("send", { sent: 3 }),
    setAutoSend: note("setAutoSend"),
    setVisible: note("setVisible"),
    finishJob: note("finishJob"),
    addPage(pageId, send, isVisible, close) {
      calls.push(["addPage", pageId, isVisible]);
      const old = pages.get(pageId);
      const page = { send, close };
      pages.set(pageId, page);
      if (old) old.close();
      send("hello", { boardId: id });
      return {
        remove() {
          calls.push(["remove", pageId, pages.get(pageId) === page]);
          if (pages.get(pageId) === page) pages.delete(pageId);
        },
      };
    },
  };
}

// Why: Board `a` is loaded (old ID `old-a`), `b` is unloaded, `c` is archived, and `none` does not exist.
function fakeHost() {
  const session = fakeSession("a");
  const tokens = { a: TOKEN_A, b: TOKEN_B, c: "token-of-board-c-0003" };
  return {
    session, tokens, isStopping: false,
    resolve(id) {
      const current = id === "old-a" ? "a" : id;
      if (!Object.hasOwn(tokens, current)) return null;
      return { id: current, movedFrom: current === id ? null : id, isLoaded: current === "a", isArchived: current === "c" };
    },
    tokenOf: (id) => tokens[id] || null,
    sessionFor(id) {
      if (!Object.hasOwn(tokens, id)) throw new AppError("NoSuchBoard", 404, "no board");
      if (id !== "a") throw new AppError("BoardStopped", 409, "not loaded");
      return session;
    },
  };
}

function pageFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-page-"));
  fs.mkdirSync(path.join(folder, "lib"));
  fs.writeFileSync(path.join(folder, "index.html"), "<script type=\"importmap\">{}</script>page");
  fs.writeFileSync(path.join(folder, "app.js"), "app();");
  fs.writeFileSync(path.join(folder, "lib", "view-guard.mjs"), "export {};");
  fs.writeFileSync(path.join(folder, "lib", "secret.mjs"), "secret");
  return folder;
}

async function withApi(run, options = {}) {
  const host = fakeHost();
  const logged = [];
  const pageDir = pageFolder();
  const api = createBoardApi({
    host, config: { lan: false, port: 0 }, clock: CLOCK, pageDir, redact: (text) => text.split(TOKEN_A).join("[redacted]"),
    debugLog: { write: (fields) => logged.push(fields) }, ...options,
  });
  const port = await api.listen();
  try {
    await run({ host, session: host.session, port, logged, api });
  } finally {
    await api.close();
    fs.rmSync(pageDir, { recursive: true, force: true });
  }
}

function call(port, method, urlPath, { token, body, headers = {}, chunks } = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const data = body === undefined ? "" : text;
    const all = { ...(method === "POST" ? { "content-type": "application/json" } : {}), ...(token ? { "x-board-token": token } : {}), ...headers };
    if (!chunks) all["content-length"] = Buffer.byteLength(data);
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: all, agent: false }, (res) => {
      const parts = [];
      res.on("data", (part) => parts.push(part));
      res.on("end", () => {
        const got = Buffer.concat(parts).toString("utf8");
        resolve({ status: res.statusCode, headers: res.headers, text: got, json: got.startsWith("{") ? JSON.parse(got) : null });
      });
    });
    req.on("error", reject);
    for (const chunk of chunks || []) req.write(chunk);
    req.end(data);
  });
}

function openStream(port, urlPath) {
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

async function until(check) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("the expected state did not come");
}

// Spec: IMPS-334, IMPS-335, FR-858, SC-182
test("a wrong Token gets the same 403 for a Loaded, an Unloaded, an archived, and an unknown Board", async () => {
  await withApi(async ({ port, session }) => {
    const replies = new Set();
    for (const id of ["a", "old-a", "b", "c", "none"]) {
      for (const given of ["wrong", "", id === "b" ? TOKEN_A : TOKEN_B]) {
        const stream = await call(port, "GET", `/b/${id}/api/stream?page=${PAGE_ID}&t=${given}`);
        const post = await call(port, "POST", `/b/${id}/api/send`, { token: given, body: PAGE });
        for (const reply of [stream, post]) {
          assert.equal(reply.status, 403, `${id} ${given}`);
          const { date, ...headers } = reply.headers;
          replies.add(JSON.stringify([headers, reply.text]));
        }
      }
      const missing = await call(port, "GET", `/b/${id}/api/stream?page=${PAGE_ID}`);
      assert.deepEqual([missing.status, missing.json.error], [403, "BadToken"]);
    }
    assert.equal(replies.size, 1, "status, headers, and body are the same in every case");
    assert.deepEqual(session.calls, [], "a wrong Token is no touch and reaches no session");
  });
});

// Spec: IMPS-335
test("sameSecret never throws and is false without an expected Token", () => {
  for (const expected of [null, undefined, ""]) {
    for (const given of ["", "x", null, undefined, ["x"]]) assert.equal(sameSecret(given, expected), false);
  }
  assert.deepEqual([sameSecret("abc", "abc"), sameSecret("abd", "abc"), sameSecret(undefined, "abc")], [true, false, false]);
});

// Spec: IMPS-422
test("a request from another site gets 403 BadOrigin before anything else", async () => {
  await withApi(async ({ port, session }) => {
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:1", "not a url"]) {
      for (const [method, urlPath] of [["POST", "/b/a/api/send"], ["GET", "/b/a/"], ["GET", "/nothing"], ["GET", "/b/UPPER/"]]) {
        const reply = await call(port, method, urlPath, { token: TOKEN_A, body: PAGE, headers: { origin } });
        assert.deepEqual([reply.status, reply.json.error], [403, "BadOrigin"], `${origin} ${urlPath}`);
      }
    }
    assert.deepEqual(session.calls, []);
    const own = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE, headers: { origin: `http://127.0.0.1:${port}` } });
    assert.equal(own.status, 200);
  });
});

// Spec: IMPS-255
test("an ID that is a path or a device name gets 400 and never reaches the Host", async () => {
  await withApi(async ({ port, host }) => {
    const asked = [];
    const { resolve } = host;
    host.resolve = (id) => {
      asked.push(id);
      return resolve(id);
    };
    for (const id of ["..", ".", "%2e%2e", "%2e%2e%2fa", "..%5Ca", "..\\a", "A", "con", "-a", "a-", "a".repeat(33), "", "a%00", "a%20"]) {
      for (const rest of ["/", `/api/stream?t=${TOKEN_A}&page=${PAGE_ID}`]) {
        const reply = await call(port, "GET", `/b/${id}${rest}`);
        assert.deepEqual([reply.status, reply.json.error], [400, "InvalidBoardId"], id);
      }
      assert.equal((await call(port, "POST", `/b/${id}/api/send`, { token: TOKEN_A, body: PAGE })).status, 400, id);
    }
    assert.deepEqual(asked, []);
    for (const urlPath of ["/b/../../app.js", "//b/a/", "/b/a"]) assert.equal((await call(port, "GET", urlPath)).status, 404, urlPath);
  });
});

// Spec: IMPS-271, IMPS-280, FR-693
test("the Page comes for any valid ID with no Token, and the root leads to the default Board", async () => {
  await withApi(async ({ port }) => {
    const pages = [];
    for (const id of ["a", "old-a", "b", "c", "none"]) pages.push(await call(port, "GET", `/b/${id}/`));
    assert.equal(new Set(pages.map((page) => `${page.status} ${page.text}`)).size, 1);
    assert.equal(pages[0].status, 200);
    assert.match(pages[0].headers["content-security-policy"], /script-src 'self' https:\/\/esm\.sh 'sha256-/);
    assert.equal(pages[0].headers["referrer-policy"], "no-referrer");
    for (const root of ["/", "/index.html"]) {
      const reply = await call(port, "GET", root);
      assert.deepEqual([reply.status, reply.headers.location], [302, "/b/default/"]);
    }
  });
});

// Spec: IMPS-254, IMPS-196, IMPS-197
test("the Page files come from a list, so no path of a request reaches the disk", async () => {
  await withApi(async ({ port }) => {
    assert.deepEqual([(await call(port, "GET", "/app.js")).text, (await call(port, "GET", "/favicon.ico")).status], ["app();", 204]);
    const module = await call(port, "GET", "/page/view-guard.mjs");
    assert.deepEqual([module.status, module.headers["content-type"], module.text], [200, "text/javascript; charset=utf-8", "export {};"]);
    for (const name of ["secret.mjs", "status-mark.mjs", "../app.js", "..%2fapp.js", "../../index.html", "lib/view-guard.mjs", "", "__proto__"]) {
      assert.equal((await call(port, "GET", `/page/${name}`)).status, 404, name);
    }
    assert.equal((await call(port, "GET", "/ca.crt")).status, 404, "no CA outside LAN mode");
  });
  await withApi(async ({ port }) => {
    const reply = await call(port, "GET", "/ca.crt");
    assert.deepEqual([reply.status, reply.headers["content-type"]], [200, "application/x-x509-ca-cert"]);
  }, { caDer: Buffer.from([0x30, 0x00]) });
});

// Spec: IMPS-200, IMPS-251, IMPS-279
test("each POST reaches its session call, and only the changes of a Person are a touch", async () => {
  await withApi(async ({ port, session }) => {
    const cases = [
      ["activity", {}, {}, null, true],
      ["elements", { elements: [1], editingId: "e" }, { changed: 2 }, ["receiveElements", PAGE_ID, [1], "e"], true],
      ["files", { files: [2] }, { added: 1, rejected: [] }, ["receiveFiles", PAGE_ID, [2]], true],
      ["send", {}, { sent: 3 }, ["send", PAGE_ID], true],
      ["auto-send", { on: true }, { autoSend: true }, ["setAutoSend", true], true],
      ["visibility", { visible: true }, {}, ["setVisible", PAGE_ID, true], false],
      ["job", { jobId: 1, ok: true }, {}, ["finishJob", PAGE_ID, { page: PAGE_ID, jobId: 1, ok: true }], false],
    ];
    for (const [name, body, wanted, wantedCall, isTouch] of cases) {
      for (const id of ["a", "old-a"]) {
        session.calls.length = 0;
        const reply = await call(port, "POST", `/b/${id}/api/${name}`, { token: TOKEN_A, body: { ...PAGE, ...body } });
        assert.deepEqual([reply.status, reply.json], [200, { v: 1, ...wanted }], name);
        assert.deepEqual(session.calls, [...(isTouch ? [["touch"]] : []), ...(wantedCall ? [wantedCall] : [])], name);
      }
    }
  });
});

// Spec: IMPS-71, IMPS-291, IMPS-423, IMPS-421
test("an Unloaded Board, a wrong content type, a bad body, and a bad page id are refused", async () => {
  await withApi(async ({ port, host, session }) => {
    for (const [id, token] of [["b", TOKEN_B], ["c", host.tokens.c]]) {
      assert.equal((await call(port, "POST", `/b/${id}/api/send`, { token, body: PAGE })).json.error, "BoardStopped");
      const stream = await call(port, "GET", `/b/${id}/api/stream?t=${token}&page=${PAGE_ID}`);
      assert.deepEqual([stream.status, stream.json.error], [409, "BoardStopped"]);
    }
    const plain = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE, headers: { "content-type": "text/plain" } });
    assert.deepEqual([plain.status, plain.json.error], [415, "BadContentType"]);
    for (const body of ["", "{", "[]", "null", "1"]) {
      assert.equal((await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body })).json.error, "InvalidJson", body);
    }
    for (const body of [{}, { page: "x" }, { page: 12345678 }, { page: "../../../etc" }]) {
      const reply = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body });
      assert.deepEqual([reply.status, reply.json.error], [400, "BadPageId"]);
    }
    assert.equal((await call(port, "GET", `/b/a/api/stream?t=${TOKEN_A}&page=x`)).json.error, "BadPageId");
    assert.deepEqual(session.calls, []);
  });
});

test("an oversized body gets 413, with and without a stated length, and changes nothing", async () => {
  await withApi(async ({ port, session }) => {
    const chunked = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, chunks: Array(9).fill(Buffer.alloc(MB, 0x20)) });
    assert.deepEqual([chunked.status, chunked.json.error], [413, "TooLarge"]);
    const large = "x".repeat(8 * MB + 1);
    const stated = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: large });
    assert.deepEqual([stated.status, stated.json.error], [413, "TooLarge"]);
    const stranger = await call(port, "POST", "/b/a/api/elements", { token: "wrong", body: large });
    assert.equal(stranger.status, 403, "the Token comes before the body");
    assert.deepEqual(session.calls, []);
    const whole = JSON.stringify({ ...PAGE, elements: [] }).padEnd(8 * MB, " ");
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: whole })).status, 200, "the limit itself is allowed");
  });
});

// Spec: IMPS-334
test("a client that never ends its body still gets the refusal, after a limit", async () => {
  const quickClock = { ...CLOCK, setTimeout: (run, ms) => setTimeout(run, ms === 2000 ? 20 : ms) };
  await withApi(async ({ port }) => {
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/b/a/api/send", agent: false, headers: { "x-board-token": "wrong" } });
      req.on("error", reject);
      req.on("response", (res) => {
        resolve(res.statusCode);
        req.destroy();
      });
      req.write("{");
    });
    assert.equal(status, 403);
  }, { clock: quickClock });
});

// Spec: FR-691, IMPS-550, IMPS-334
test("while the Server stops, a Page gets BoardStopped, and a wrong Token still BadToken", async () => {
  await withApi(async ({ port, host, session }) => {
    host.isStopping = true;
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: PAGE })).json.error, "BoardStopped");
    assert.equal((await call(port, "GET", `/b/a/api/stream?t=${TOKEN_A}&page=${PAGE_ID}`)).status, 409);
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: "wrong", body: PAGE })).json.error, "BadToken");
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-334
test("the Token counts again after the body: a Board that changed meanwhile takes nothing", async () => {
  await withApi(async ({ port, host, session }) => {
    let isChecked = false;
    const { tokenOf } = host;
    host.tokenOf = (id) => {
      isChecked = true;
      return tokenOf(id);
    };
    const req = http.request({
      host: "127.0.0.1", port, method: "POST", path: "/b/a/api/send", agent: false, headers: { "content-type": "application/json", "x-board-token": TOKEN_A },
    });
    const status = new Promise((resolve, reject) => {
      req.on("error", reject);
      req.on("response", (res) => {
        res.resume();
        resolve(res.statusCode);
      });
    });
    req.write(JSON.stringify(PAGE));
    await until(() => isChecked);
    host.tokens.a = "token-of-a-new-board-a";
    req.end();
    assert.equal(await status, 403);
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-200
test("the session owns the event stream: hello, a replaced stream, an end by the session, and an end by the Page", async () => {
  await withApi(async ({ port, session }) => {
    const url = `/b/a/api/stream?t=${TOKEN_A}&page=${PAGE_ID}`;
    const first = await openStream(port, url);
    await until(() => first.text.includes("event: hello"));
    assert.equal(first.text, "retry: 2000\n\nevent: hello\ndata: {\"boardId\":\"a\"}\n\n");
    assert.deepEqual(session.calls, [["touch"], ["addPage", PAGE_ID, true]]);
    const second = await openStream(port, `${url}&visible=0`);
    await first.ended;
    await until(() => session.calls.some((entry) => entry[0] === "remove"));
    assert.deepEqual(session.calls.at(-1), ["remove", PAGE_ID, false], "the late end of the old stream leaves the new one");
    assert.deepEqual(session.calls.filter((entry) => entry[0] === "addPage").at(-1), ["addPage", PAGE_ID, false]);
    const page = session.pages.get(PAGE_ID);
    page.send("bye", { reason: "idle" });
    page.close();
    page.close();
    page.send("elements", {});
    await second.ended;
    assert.ok(second.text.endsWith("event: bye\ndata: {\"reason\":\"idle\"}\n\n"), "nothing follows the end");
    const third = await openStream(port, url);
    third.close();
    await until(() => session.pages.size === 0);
  });
});

// Spec: IMPS-291
test("a refusal of addPage gets its own status, not an empty stream", async () => {
  await withApi(async ({ port, session }) => {
    session.addPage = () => {
      throw new AppError("BoardStopped", 409, "closed");
    };
    const reply = await call(port, "GET", `/b/a/api/stream?t=${TOKEN_A}&page=${PAGE_ID}`);
    assert.deepEqual([reply.status, reply.json.error], [409, "BoardStopped"]);
  });
});

// Spec: NFR-005
test("an unexpected error is 500 Internal with the Token hidden", async () => {
  await withApi(async ({ port, session }) => {
    session.send = () => {
      throw new Error(`broken ${TOKEN_A}`);
    };
    const reply = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE });
    assert.deepEqual([reply.status, reply.json], [500, { v: 1, error: "Internal", message: "broken [redacted]" }]);
  });
});

// Spec: IMPS-351, IMPS-352, IMPS-353
test("the debug list keeps at most 50 events, known names and numbers only", async () => {
  const entry = { event: "job", kind: "draw", code: "JobFailed", durationMs: 5, count: 2, held: true, moved: 1 };
  assert.deepEqual(pageDebugEvents([{ ...entry, text: "x", source: "mcp", board: "b", tool: "t" }]), [entry]);
  assert.deepEqual(pageDebugEvents([{ event: "job", kind: "secret", code: "Hello", durationMs: "5", count: null, held: "yes" }]), [{ event: "job" }]);
  assert.deepEqual(pageDebugEvents([{ event: "my text" }, null, 1, "scroll", {}, []]), []);
  assert.equal(pageDebugEvents(Array(60).fill({ event: "keys" })).length, 50);
  for (const list of [undefined, null, {}, "x"]) assert.deepEqual(pageDebugEvents(list), []);
  await withApi(async ({ port, logged }) => {
    const body = { ...PAGE, debug: [{ event: "scroll", held: true, source: "mcp", board: "b" }] };
    await call(port, "POST", "/b/old-a/api/activity", { token: TOKEN_A, body });
    await call(port, "POST", "/b/a/api/activity", { token: "wrong", body });
    assert.deepEqual(logged, [{ event: "scroll", held: true, source: "page", board: "a" }]);
  });
});

// Spec: IMPS-10
test("close frees the port while a client still holds its connection open", async () => {
  await withApi(async ({ port, api }) => {
    const agent = new http.Agent({ keepAlive: true });
    await new Promise((resolve) => {
      http.get({ host: "127.0.0.1", port, path: "/app.js", agent }, (res) => res.resume().on("end", resolve));
    });
    await api.close();
    await assert.rejects(call(port, "GET", "/app.js"), { code: "ECONNREFUSED" });
    agent.destroy();
  });
});

// Spec: IMPS-26
test("an open event stream gets a ping every 20 s", async () => {
  const intervals = [];
  const clock = { ...CLOCK, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {} };
  await withApi(async ({ port }) => {
    const text = await new Promise((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port, path: `/b/a/api/stream?t=${TOKEN_A}&page=${PAGE_ID}`, agent: false }, (res) => {
        let got = "";
        res.on("data", (part) => {
          got += part;
          if (got.includes("event: ping")) {
            req.destroy();
            resolve(got);
          } else if (intervals.length > 0) intervals[0].fn();
        });
      });
      req.on("error", reject);
    });
    assert.deepEqual(intervals.map((interval) => interval.ms), [20000]);
    assert.ok(text.indexOf("event: hello") < text.indexOf("event: ping"));
  }, { clock });
});

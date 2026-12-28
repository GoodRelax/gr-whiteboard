"use strict";

// Summary: Tests of the Board API over real HTTP on a free port, with a fake HostBoards and a fake RunLoadedBoard.
// Why: Each timer of the Board API comes from a manual clock, so no test waits for real time (spec 6.1); a test fires a timer itself.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardApi, pageDebugEvents } = require(path.join(LIB, "board-api"));
const { AppError } = require(path.join(LIB, "app-error"));
const { sameSecret } = require(path.join(LIB, "http-server-transport"));

const MB = 1024 * 1024;
const TOKEN_A = "token-of-board-a-0001";
const TOKEN_B = "token-of-board-b-0002";
const PAGE_ID = "pageAAAA1";
const PAGE = Object.freeze({ pageId: PAGE_ID });
// Why: The times of the Board API (board-api.js and http-server-transport.js) that the tests fire by hand.
const CLOSE_LIMIT_MS = 1000;
const CLOSE_SWEEP_MS = 50;
const DROP_LIMIT_MS = 2000;
const END_LIMIT_MS = 10000;
const KEEP_ALIVE_MS = 20000;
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

// Summary: manualClock shall return a clock in the form that createBoardApi takes, whose timers run only when the test fires them.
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
    pendingCount: (ms) => activeTimersOf(ms).length,
    firedCount: (ms) => timers.filter((timer) => timer.ms === ms).reduce((sum, timer) => sum + timer.firedCount, 0),
    repeatingMs: () => timers.filter((timer) => timer.isRepeating).map((timer) => timer.ms),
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

// Summary: closeWithSweeps shall close the API and fire only the sweep of idle connections until the close ends.
// Why: It resolves to true when the close ended with no cut by the limit, as a real sweep every 50 ms does.
async function closeWithSweeps(api, clock) {
  let isClosed = false;
  const closing = api.close().then(() => { isClosed = true; });
  for (let turn = 0; turn < MAX_SWEEP_TURNS && !isClosed; turn += 1) {
    clock.fire(CLOSE_SWEEP_MS);
    await new Promise(setImmediate);
  }
  if (!isClosed) return false;
  await closing;
  return clock.firedCount(CLOSE_LIMIT_MS) === 0;
}

// Summary: fakeSession shall return a RunLoadedBoard that records each call, with a promise for the next calls of a name.
function fakeSession(id) {
  const calls = [];
  const waiters = [];
  const callCountOf = (name) => calls.filter((entry) => entry[0] === name).length;
  const recordCall = (entry) => {
    calls.push(entry);
    for (const waiter of waiters.splice(0)) {
      if (callCountOf(waiter.name) >= waiter.count) waiter.resolve();
      else waiters.push(waiter);
    }
  };
  const note = (name, reply) => (...args) => {
    recordCall([name, ...args]);
    return reply;
  };
  const pages = new Map();
  return {
    id, calls, pages, callCountOf,
    // Summary: whenCalled shall resolve when `calls` holds `count` calls of `name`, or reject after a limit.
    whenCalled: (name, count = 1) => withLimit(new Promise((resolve) => {
      if (callCountOf(name) >= count) resolve();
      else waiters.push({ name, count, resolve });
    }), `${count} calls of ${name}`),
    touch: note("touch"),
    receiveElements: note("receiveElements", { changedElementCount: 2, refusedElements: [] }),
    receiveFiles: note("receiveFiles", { addedFileCount: 1, refusedFiles: [] }),
    send: note("send", { sentCount: 3 }),
    setAutoSend: note("setAutoSend"),
    setVisible: note("setVisible"),
    finishJob: note("finishJob"),
    addPage(pageId, send, isVisible, close) {
      recordCall(["addPage", pageId, isVisible]);
      const old = pages.get(pageId);
      const page = { send, close };
      pages.set(pageId, page);
      if (old) old.close();
      send("streamOpened", { boardId: id });
      return {
        remove() {
          const isCurrent = pages.get(pageId) === page;
          if (isCurrent) pages.delete(pageId);
          recordCall(["remove", pageId, isCurrent]);
        },
      };
    },
  };
}

// Summary: fakeHost shall return a HostBoards with four Boards.
// Why: Board `a` is loaded (old ID `old-a`), `b` is unloaded, `c` is archived, and `none` does not exist.
function fakeHost() {
  const session = fakeSession("a");
  const tokens = { a: TOKEN_A, b: TOKEN_B, c: "token-of-board-c-0003" };
  return {
    session, tokens, isStoppingOrStopped: false,
    resolve(id) {
      const current = id === "old-a" ? "a" : id;
      if (!Object.hasOwn(tokens, current)) return null;
      return { id: current, oldBoardId: current === id ? null : id, isLoaded: current === "a", isArchived: current === "c" };
    },
    tokenOf: (id) => tokens[id] || null,
    sessionFor(id) {
      if (!Object.hasOwn(tokens, id)) throw new AppError("UnknownBoard", 404, "no board");
      if (id !== "a") throw new AppError("BoardNotLoaded", 409, "not loaded");
      return session;
    },
  };
}

// Summary: pageFolder shall make a folder with the Page files that the Board API serves.
function pageFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-page-"));
  fs.mkdirSync(path.join(folder, "lib"));
  fs.writeFileSync(path.join(folder, "index.html"), "<script type=\"importmap\">{}</script>page");
  fs.writeFileSync(path.join(folder, "app.js"), "app();");
  fs.writeFileSync(path.join(folder, "lib", "view-guard.mjs"), "export {};");
  fs.writeFileSync(path.join(folder, "lib", "secret.mjs"), "secret");
  fs.writeFileSync(path.join(folder, "lib", "font-subset-worker.mjs"), "subset();");
  fs.writeFileSync(path.join(folder, "ui-text.json"), "{\"tip.send\":\"Send\"}");
  const library = path.join(folder, "vendor", "0123456789abcdef", "packages", "lib@1.0.0");
  fs.mkdirSync(library, { recursive: true });
  fs.writeFileSync(path.join(library, "lib.mjs"), "export const lib = 1;");
  fs.writeFileSync(path.join(library, "font.woff2"), "wOF2");
  fs.writeFileSync(path.join(library, "secret.mjs"), "secret");
  return folder;
}

// Summary: fakePageLibraryFetcherOf shall return a fake PageLibraryFetcher (page-library-fetcher.js) over the files of pageFolder: two listedPaths files, and
// `unready` (an AppError or null) as the state of the fetch.
// Spec: IMPS-749, IMPS-760
function fakePageLibraryFetcherOf(folder, state = { unready: null }) {
  const listedPaths = new Set(["packages/lib@1.0.0/lib.mjs", "packages/lib@1.0.0/font.woff2"]);
  return {
    unreadyError: () => state.unready,
    checkedFilePathOf: (vendorPath) => (listedPaths.has(vendorPath) ? path.join(folder, "vendor", "0123456789abcdef", ...vendorPath.split("/")) : null),
    whenReady: async () => { if (state.unready) throw state.unready; },
  };
}

// Summary: withApi shall run `use` with a Board API on a free port and a manual clock, and close the API after.
async function withApi(use, options = {}) {
  const host = fakeHost();
  const logged = [];
  const pageDir = pageFolder();
  const clock = manualClock();
  const api = createBoardApi({
    host, config: { port: 0 }, clock, pageDir, pageLibraryFetcher: fakePageLibraryFetcherOf(pageDir, options.vendorState), redact: (text) => text.split(TOKEN_A).join("[redacted]"),
    debugLog: { write: (fields) => logged.push(fields) }, ...options.apiOptions,
  });
  const port = await api.listen();
  try {
    await use({ host, session: host.session, port, logged, api, clock });
  } finally {
    const closing = api.close();
    clock.fire(CLOSE_LIMIT_MS);
    await closing;
    fs.rmSync(pageDir, { recursive: true, force: true });
  }
}

// Summary: call shall send one request and resolve to { status, headers, text, json }.
function call(port, method, urlPath, { token, body, headers = {}, chunks } = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const data = body === undefined ? "" : text;
    const allHeaders = { ...(method === "POST" ? { "content-type": "application/json" } : {}), ...(token ? { "x-board-token": token } : {}), ...headers };
    if (!chunks) allHeaders["content-length"] = Buffer.byteLength(data);
    const request = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: allHeaders, agent: false }, (response) => {
      const parts = [];
      response.on("data", (part) => parts.push(part));
      response.on("end", () => {
        const got = Buffer.concat(parts).toString("utf8");
        resolve({ status: response.statusCode, headers: response.headers, text: got, json: got.startsWith("{") ? JSON.parse(got) : null });
      });
    });
    request.on("error", reject);
    for (const chunk of chunks || []) request.write(chunk);
    request.end(data);
  });
}

// Summary: openStream shall open an event stream that reads all data, and resolve at its first data.
// Why: `waitForText(isDone)` resolves at the data that makes `isDone(text)` true, so no test polls.
function openStream(port, urlPath) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: urlPath, agent: false }, (response) => {
      const waiters = [];
      const stream = { text: "", close: () => request.destroy() };
      stream.ended = new Promise((done) => {
        response.on("end", done);
        response.on("error", done);
      });
      stream.waitForText = (isDone, what) => withLimit(new Promise((done) => {
        if (isDone(stream.text)) done();
        else waiters.push({ isDone, done });
      }), what);
      response.on("data", (part) => {
        stream.text += part;
        for (const waiter of waiters.splice(0)) {
          if (waiter.isDone(stream.text)) waiter.done();
          else waiters.push(waiter);
        }
        resolve(stream);
      });
    });
    request.on("error", reject);
  });
}

// Summary: openPausedStream shall open an event stream and read nothing after the head.
function openPausedStream(port, urlPath) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: urlPath, agent: false }, (response) => {
      response.on("error", () => {});
      response.pause();
      resolve({ close: () => request.destroy() });
    });
    request.on("error", reject);
  });
}

// Summary: passBarrier shall send one whole request to the Board API and wait for its reply.
// Why: The Board API handles the request after the steps before it, so an end of a stream from those steps has shown by then.
async function passBarrier(port) {
  assert.equal((await call(port, "GET", "/app.js")).status, 200);
}

const STREAM_A = `/b/a/api/stream?boardToken=${TOKEN_A}&pageId=${PAGE_ID}`;

// Section: Tokens, origins, and IDs

// Spec: SC-182, IMPS-334, IMPS-335, FR-858
test("SC-182: A wrong Board Token tells nothing", async () => {
  await withApi(async ({ port, session }) => {
    const replies = new Set();
    for (const id of ["a", "old-a", "b", "c", "none"]) {
      for (const given of ["wrong", "", id === "b" ? TOKEN_A : TOKEN_B]) {
        const stream = await call(port, "GET", `/b/${id}/api/stream?pageId=${PAGE_ID}&boardToken=${given}`);
        const post = await call(port, "POST", `/b/${id}/api/send`, { token: given, body: PAGE });
        for (const reply of [stream, post]) {
          assert.equal(reply.status, 403, `${id} ${given}`);
          const { date, ...headers } = reply.headers;
          replies.add(JSON.stringify([headers, reply.text]));
        }
      }
      const missing = await call(port, "GET", `/b/${id}/api/stream?pageId=${PAGE_ID}`);
      assert.deepEqual([missing.status, missing.json.errorCode], [403, "InvalidToken"]);
    }
    assert.equal(replies.size, 1, "status, headers, and body are the same in every case");
    assert.deepEqual(session.calls, [], "a wrong Token is no touch and reaches no session");
  });
});

// Spec: IMPS-335
test("given no expected Token, when sameSecret compares any given value, then it is false and never throws", () => {
  for (const expected of [null, undefined, ""]) {
    for (const given of ["", "x", null, undefined, ["x"]]) assert.equal(sameSecret(given, expected), false);
  }
});

// Spec: IMPS-335
test("given an expected Token, when sameSecret compares a given value, then only the same text is true", () => {
  assert.deepEqual([sameSecret("abc", "abc"), sameSecret("abd", "abc"), sameSecret(undefined, "abc")], [true, false, false]);
});

// Spec: IMPS-422
test("given a request from another site, when it reaches any path, then it gets 403 InvalidOrigin before anything else", async () => {
  await withApi(async ({ port, session }) => {
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:1", "not a url"]) {
      for (const [method, urlPath] of [["POST", "/b/a/api/send"], ["GET", "/b/a/"], ["GET", "/nothing"], ["GET", "/b/UPPER/"]]) {
        const reply = await call(port, method, urlPath, { token: TOKEN_A, body: PAGE, headers: { origin } });
        assert.deepEqual([reply.status, reply.json.errorCode], [403, "InvalidOrigin"], `${origin} ${urlPath}`);
      }
    }
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-422
test("given a request from the own origin, when it posts, then the Board API takes it", async () => {
  await withApi(async ({ port }) => {
    const own = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE, headers: { origin: `http://127.0.0.1:${port}` } });
    assert.equal(own.status, 200);
  });
});

// Spec: IMPS-255
test("given an ID that is a path or a device name, when a request names it, then it gets 400 InvalidBoardId and never reaches the Host", async () => {
  await withApi(async ({ port, host }) => {
    const asked = [];
    const { resolve } = host;
    host.resolve = (id) => {
      asked.push(id);
      return resolve(id);
    };
    for (const id of ["..", ".", "%2e%2e", "%2e%2e%2fa", "..%5Ca", "..\\a", "A", "con", "-a", "a-", "a".repeat(33), "", "a%00", "a%20"]) {
      for (const rest of ["/", `/api/stream?boardToken=${TOKEN_A}&pageId=${PAGE_ID}`]) {
        const reply = await call(port, "GET", `/b/${id}${rest}`);
        assert.deepEqual([reply.status, reply.json.errorCode], [400, "InvalidBoardId"], id);
      }
      assert.equal((await call(port, "POST", `/b/${id}/api/send`, { token: TOKEN_A, body: PAGE })).status, 400, id);
    }
    assert.deepEqual(asked, []);
  });
});

// Spec: IMPS-254
test("given a path that only looks like a Board path, when a request names it, then it gets 404", async () => {
  await withApi(async ({ port }) => {
    for (const urlPath of ["/b/../../app.js", "//b/a/", "/b/a"]) assert.equal((await call(port, "GET", urlPath)).status, 404, urlPath);
  });
});

// Section: the Page and its files

// Spec: FR-693, IMPS-280, FR-863
test("given any valid Board ID, when a browser asks for the Page with no Token, then every ID gets the same Page under the policy of the Page", async () => {
  await withApi(async ({ port }) => {
    const pages = [];
    for (const id of ["a", "old-a", "b", "c", "none"]) pages.push(await call(port, "GET", `/b/${id}/`));
    assert.equal(new Set(pages.map((page) => `${page.status} ${page.text}`)).size, 1);
    assert.equal(pages[0].status, 200);
    assert.match(pages[0].headers["content-security-policy"], /script-src 'self' 'sha256-[^']+'; /);
    assert.doesNotMatch(pages[0].headers["content-security-policy"], /esm\.sh|https:/);
    assert.equal(pages[0].headers["referrer-policy"], "no-referrer");
  });
});

// Spec: IMPS-271
test("given the root path, when a browser asks for it, then it is led to the default Board", async () => {
  await withApi(async ({ port }) => {
    for (const root of ["/", "/index.html"]) {
      const reply = await call(port, "GET", root);
      assert.deepEqual([reply.status, reply.headers.location], [302, "/b/default/"]);
    }
  });
});

// Spec: IMPS-254
test("given the list of Page files, when a request names a file, then only a listedPaths file comes and no path of the request reaches the disk", async () => {
  await withApi(async ({ port }) => {
    assert.deepEqual([(await call(port, "GET", "/app.js")).text, (await call(port, "GET", "/favicon.ico")).status], ["app();", 204]);
    const module = await call(port, "GET", "/page/view-guard.mjs");
    assert.deepEqual([module.status, module.headers["content-type"], module.text], [200, "text/javascript; charset=utf-8", "export {};"]);
    for (const name of ["text-wrap.mjs", "event-dispatcher.mjs", "timer-state-machine.mjs"]) {
      const reply = await call(port, "GET", `/page/${name}`);
      assert.deepEqual([reply.status, reply.headers["content-type"]], [200, "text/javascript; charset=utf-8"], name);
    }
    for (const name of ["secret.mjs", "status-mark.mjs", "../app.js", "..%2fapp.js", "../../index.html", "lib/view-guard.mjs", "", "__proto__"]) {
      assert.equal((await call(port, "GET", `/page/${name}`)).status, 404, name);
    }
  });
});

// Spec: IMPS-197
test("given no LAN mode, when a device asks for /ca.crt, then it gets 404", async () => {
  await withApi(async ({ port }) => {
    assert.equal((await call(port, "GET", "/ca.crt")).status, 404);
  });
});

// Section: the ports of LAN mode (listenLan, R-315)

let madeTls = null;

// Summary: testTls shall return `{cert, key}` of a self-signed certificate for localhost made with node-forge, or null when node-forge
// is not installed (it comes with setup.js --prepares-lan-mode).
// @purity non-pure
function testTls() {
  if (madeTls !== null) return madeTls;
  let forge;
  try {
    forge = require(require.resolve("node-forge", { paths: [path.join(__dirname, "..", "..", "skills", "debug-board-server")] }));
  } catch {
    return null;
  }
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const forgeKey = forge.pki.privateKeyFromPem(keyPem);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.UTC(2026, 0, 1));
  cert.validity.notAfter = new Date(Date.UTC(2035, 0, 1));
  cert.setSubject([{ name: "commonName", value: "localhost" }]);
  cert.setIssuer([{ name: "commonName", value: "localhost" }]);
  cert.sign(forgeKey, forge.md.sha256.create());
  madeTls = { cert: forge.pki.certificateToPem(cert), key: keyPem };
  return madeTls;
}

// Summary: lanApiOf shall return a Board API whose ports of LAN mode bind free ports (0), and close it after the test.
// @purity non-pure
async function lanApiOf(t, configExtra = {}) {
  const pageDir = pageFolder();
  const clock = manualClock();
  const api = createBoardApi({
    host: fakeHost(), config: { port: 0, lanPort: 0, caPort: 0, ...configExtra }, clock, pageDir, pageLibraryFetcher: fakePageLibraryFetcherOf(pageDir), redact: (text) => text, debugLog: { write: () => {} },
  });
  const port = await api.listen();
  t.after(async () => {
    const closing = api.close();
    clock.fire(CLOSE_LIMIT_MS);
    await closing;
    fs.rmSync(pageDir, { recursive: true, force: true });
  });
  return { api, port };
}

// Summary: isListening shall be true when a connection to the port on 127.0.0.1 opens.
// @purity non-pure
function isListening(port) {
  return new Promise((resolve) => {
    const socket = require("net").connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

// Spec: IMPS-196, FR-941, FR-046
test("given LAN mode started with a CA, when a device asks for /ca.crt on the local port and on the CA port, then it gets the certificate in DER form", { skip: !testTls() && "needs node-forge in the skill folder" }, async (t) => {
  const { api, port } = await lanApiOf(t);
  const opened = await api.listenLan({ tls: testTls(), caDer: Buffer.from([0x30, 0x00]) });
  assert.equal(Number.isInteger(opened.lanPort) && Number.isInteger(opened.caPort), true, JSON.stringify(opened));
  const reply = await call(port, "GET", "/ca.crt");
  assert.deepEqual([reply.status, reply.headers["content-type"]], [200, "application/x-x509-ca-cert"]);
  assert.equal((await call(opened.caPort, "GET", "/ca.crt")).status, 200);
});

// Spec: SCN-647, FR-1227, IMPS-733
test("given --lan-port in use, when LAN mode starts, then listenLan rejects with PortInUse, opens no CA port, and the local port serves on", { skip: !testTls() && "needs node-forge in the skill folder" }, async (t) => {
  const blocker = http.createServer();
  await new Promise((resolve) => blocker.listen(0, "0.0.0.0", resolve));
  t.after(() => new Promise((resolve) => blocker.close(resolve)));
  const { api, port } = await lanApiOf(t, { lanPort: blocker.address().port });
  await assert.rejects(api.listenLan({ tls: testTls(), caDer: Buffer.from([0x30, 0x00]) }), { code: "PortInUse", status: 409 });
  assert.equal((await call(port, "GET", "/ca.crt")).status, 404, "no CA was taken");
  assert.equal(await isListening(port), true);
});

// Spec: FR-998
test("given certificate files that do not fit, when LAN mode starts, then listenLan rejects with CertMissing", async (t) => {
  const { api } = await lanApiOf(t);
  await assert.rejects(api.listenLan({ tls: { cert: "no pem", key: "no pem" }, caDer: null }), { code: "CertMissing", status: 409 });
});

// Spec: SCN-648, FR-1229
test("given LAN mode on, when the Board API closes, then the port of LAN mode and the CA port close with the local port", { skip: !testTls() && "needs node-forge in the skill folder" }, async (t) => {
  const pageDir = pageFolder();
  t.after(() => fs.rmSync(pageDir, { recursive: true, force: true }));
  const clock = manualClock();
  const api = createBoardApi({ host: fakeHost(), config: { port: 0, lanPort: 0, caPort: 0 }, clock, pageDir, pageLibraryFetcher: fakePageLibraryFetcherOf(pageDir), redact: (text) => text, debugLog: { write: () => {} } });
  const port = await api.listen();
  const opened = await api.listenLan({ tls: testTls(), caDer: Buffer.from([0x30, 0x00]) });
  assert.deepEqual(await Promise.all([port, opened.lanPort, opened.caPort].map(isListening)), [true, true, true]);
  const closing = api.close();
  clock.fire(CLOSE_LIMIT_MS);
  await closing;
  assert.deepEqual(await Promise.all([port, opened.lanPort, opened.caPort].map(isListening)), [false, false, false]);
});

// Spec: SCN-328, FR-044
test("SCN-328: given LAN mode off and on, when a program connects to the local port on a LAN address, then the connection fails", {
  skip: (require(path.join(LIB, "lan")).lanAddresses(os.networkInterfaces()).length === 0 || !testTls()) && "needs a LAN address and node-forge",
}, async (t) => {
  const address = require(path.join(LIB, "lan")).lanAddresses(os.networkInterfaces())[0];
  const { api, port } = await lanApiOf(t);
  // @purity non-pure
  const reachesLan = () => new Promise((resolve) => {
    const socket = require("net").connect(port, address);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
  assert.equal(await reachesLan(), false, "LAN mode off");
  await api.listenLan({ tls: testTls(), caDer: null });
  assert.equal(await reachesLan(), false, "LAN mode on");
  assert.equal(await isListening(port), true);
});

// Spec: FR-174, IMPS-374, FR-863
test("given the UI text of the Page, when the Page asks for it with no Token, then it comes as JSON under the policy of the Page", async () => {
  await withApi(async ({ port }) => {
    const page = await call(port, "GET", "/b/default/");
    const tips = await call(port, "GET", "/page/ui-text.json");
    assert.deepEqual([tips.status, tips.headers["content-type"], tips.json], [200, "application/json; charset=utf-8", { "tip.send": "Send" }]);
    assert.equal(tips.headers["content-security-policy"], page.headers["content-security-policy"]);
  });
});

// Spec: IMPS-749, IMPS-750, FR-1246
test("given a copy of a library in the manifest, when a browser asks for it, then it comes with the type of its ending, a long cache, and the policy of the Page", async () => {
  await withApi(async ({ port }) => {
    const page = await call(port, "GET", "/b/default/");
    const library = await call(port, "GET", "/vendor/packages/lib@1.0.0/lib.mjs");
    const font = await call(port, "GET", "/vendor/packages/lib@1.0.0/font.woff2");
    assert.deepEqual([library.status, library.text, library.headers["content-type"]], [200, "export const lib = 1;", "text/javascript; charset=utf-8"]);
    assert.deepEqual([font.status, font.headers["content-type"]], [200, "font/woff2"]);
    assert.equal(library.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(library.headers["content-security-policy"], page.headers["content-security-policy"]);
    assert.equal(page.headers["cache-control"], "no-store");
  });
});

// Spec: IMPS-749
test("given a path under /vendor/ outside the manifest, when a browser asks for it, then it gets 404 UnknownRoute and no file", async () => {
  await withApi(async ({ port }) => {
    for (const target of ["/vendor/manifest.json", "/vendor/packages/lib@1.0.0/secret.mjs", "/vendor/packages/lib@1.0.0/../../manifest.json",
      "/vendor/packages/lib@1.0.0/%6cib.mjs", "/vendor/", "/vendor/packages/lib@1.0.0/lib.mjs/"]) {
      const reply = await call(port, "GET", target);
      assert.deepEqual([reply.status, reply.json && reply.json.errorCode], [404, "UnknownRoute"], target);
    }
    assert.equal((await call(port, "POST", "/vendor/packages/lib@1.0.0/lib.mjs", { body: {} })).status, 404);
  });
});

// Spec: SCN-662, IMPS-760, FR-1249
test("given copies of the libraries that are not ready, when a browser asks for the Page or a listedPaths copy, then it gets 503 PageLibrariesUnavailable with the cause", async () => {
  const unready = new AppError("PageLibrariesUnavailable", 503, "the libraries of the page are not ready: no internet");
  await withApi(async ({ port }) => {
    for (const target of ["/b/default/", "/vendor/packages/lib@1.0.0/lib.mjs"]) {
      const reply = await call(port, "GET", target);
      assert.deepEqual([reply.status, reply.json && reply.json.errorCode], [503, "PageLibrariesUnavailable"], target);
      assert.match(reply.text, /no internet/, target);
    }
    assert.equal((await call(port, "GET", "/vendor/packages/lib@1.0.0/secret.mjs")).status, 404);
    assert.equal((await call(port, "GET", "/app.js")).status, 200);
  }, { vendorState: { unready } });
});

// Spec: FR-1015, IMPS-704
test("given a Worker of a font subset in the Page folder, when a browser asks for it, then it gets 404", async () => {
  await withApi(async ({ port }) => {
    assert.equal((await call(port, "GET", "/page/font-subset-worker.mjs")).status, 404);
  });
});

// Spec: NFR-014, FR-863
test("should allow no code from text in any reply", async () => {
  await withApi(async ({ port }) => {
    for (const target of ["/b/default/", "/app.js", "/page/view-guard.mjs", "/page/ui-text.json"]) {
      const { status, headers } = await call(port, "GET", target);
      assert.equal(status, 200, target);
      assert.doesNotMatch(headers["content-security-policy"], /unsafe-eval/, target);
    }
  });
});

// Section: the POSTs of a Page

// Spec: IMPS-200, IMPS-251, IMPS-279
test("given the right Token, when a Page posts to each route, then the post reaches its session call and only the changes of a Person are a touch", async () => {
  await withApi(async ({ port, session }) => {
    const cases = [
      ["activity", {}, {}, null, true],
      ["elements", { elements: [1], editingId: "e" }, { changedElementCount: 2 }, ["receiveElements", PAGE_ID, [1], "e", false], true],
      ["files", { files: [2] }, { addedFileCount: 1, refusedFiles: [] }, ["receiveFiles", PAGE_ID, [2]], true],
      ["send", {}, { sentCount: 3 }, ["send", PAGE_ID], true],
      ["auto-send", { isAutoSendOn: true }, { isAutoSendOn: true }, ["setAutoSend", true], true],
      ["visibility", { isPageVisible: true }, {}, ["setVisible", PAGE_ID, true], false],
      ["job", { jobId: 1, isOk: true }, {}, ["finishJob", PAGE_ID, { pageId: PAGE_ID, jobId: 1, isOk: true }], false],
    ];
    for (const [name, body, wanted, wantedCall, isTouch] of cases) {
      for (const id of ["a", "old-a"]) {
        session.calls.length = 0;
        const reply = await call(port, "POST", `/b/${id}/api/${name}`, { token: TOKEN_A, body: { ...PAGE, ...body } });
        assert.deepEqual([reply.status, reply.json], [200, { formatVersion: 2, ...wanted }], name);
        assert.deepEqual(session.calls, [...(isTouch ? [["touch"]] : []), ...(wantedCall ? [wantedCall] : [])], name);
      }
    }
  });
});

// Spec: IMPS-71, IMPS-291, FR-691
test("given an Unloaded or an archived Board, when a Page posts or opens the stream, then it gets 409 BoardNotLoaded", async () => {
  await withApi(async ({ port, host, session }) => {
    for (const [id, token] of [["b", TOKEN_B], ["c", host.tokens.c]]) {
      assert.equal((await call(port, "POST", `/b/${id}/api/send`, { token, body: PAGE })).json.errorCode, "BoardNotLoaded");
      const stream = await call(port, "GET", `/b/${id}/api/stream?boardToken=${token}&pageId=${PAGE_ID}`);
      assert.deepEqual([stream.status, stream.json.errorCode], [409, "BoardNotLoaded"]);
    }
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-423
test("given a POST with a content type other than JSON, when it reaches the Board API, then it gets 415 InvalidContentType", async () => {
  await withApi(async ({ port, session }) => {
    const plain = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE, headers: { "content-type": "text/plain" } });
    assert.deepEqual([plain.status, plain.json.errorCode], [415, "InvalidContentType"]);
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-423
test("given a body that is no JSON object, when a Page posts it, then it gets InvalidJson", async () => {
  await withApi(async ({ port, session }) => {
    for (const body of ["", "{", "[]", "null", "1"]) {
      assert.equal((await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body })).json.errorCode, "InvalidJson", body);
    }
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-421
test("given a wrong page id, when a Page posts or opens the stream, then it gets 400 InvalidPageId", async () => {
  await withApi(async ({ port, session }) => {
    for (const body of [{}, { pageId: "x" }, { pageId: 12345678 }, { pageId: "../../../etc" }]) {
      const reply = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body });
      assert.deepEqual([reply.status, reply.json.errorCode], [400, "InvalidPageId"]);
    }
    assert.equal((await call(port, "GET", `/b/a/api/stream?boardToken=${TOKEN_A}&pageId=x`)).json.errorCode, "InvalidPageId");
    assert.deepEqual(session.calls, []);
  });
});

// Spec: FR-997, IMPS-552
test("given a body above 8 MB, when a Page posts it with or without a stated length, then it gets 413 TooLarge and changes nothing", async () => {
  await withApi(async ({ port, session }) => {
    const chunked = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, chunks: Array(9).fill(Buffer.alloc(MB, 0x20)) });
    assert.deepEqual([chunked.status, chunked.json.errorCode], [413, "TooLarge"]);
    const stated = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: "x".repeat(8 * MB + 1) });
    assert.deepEqual([stated.status, stated.json.errorCode], [413, "TooLarge"]);
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-334, FR-997
test("given a stranger with a body above the limit, when it posts, then the Token comes before the body and it gets 403", async () => {
  await withApi(async ({ port, session }) => {
    const stranger = await call(port, "POST", "/b/a/api/elements", { token: "wrong", body: "x".repeat(8 * MB + 1) });
    assert.equal(stranger.status, 403);
    assert.deepEqual(session.calls, []);
  });
});

// Spec: FR-997
test("given a body of exactly 8 MB, when a Page posts it, then the Board API takes it", async () => {
  await withApi(async ({ port }) => {
    const whole = JSON.stringify({ ...PAGE, elements: [] }).padEnd(8 * MB, " ");
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: whole })).status, 200);
  });
});

// Spec: IMPS-334
test("given a client that never ends its body, when the drop limit passes, then it still gets the refusal", async () => {
  await withApi(async ({ port, clock }) => {
    const status = new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, method: "POST", path: "/b/a/api/send", agent: false, headers: { "x-board-token": "wrong" } });
      request.on("error", reject);
      request.on("response", (response) => {
        resolve(response.statusCode);
        request.destroy();
      });
      request.write("{");
    });
    await withLimit(clock.whenSet(DROP_LIMIT_MS), "the drop limit of the refused body");
    clock.fire(DROP_LIMIT_MS);
    assert.equal(await withLimit(status, "the refusal"), 403);
  });
});

// Spec: FR-691, IMPS-550
test("given a Server that stops, when a Page with the right Token posts or opens the stream, then it gets BoardNotLoaded", async () => {
  await withApi(async ({ port, host, session }) => {
    host.isStoppingOrStopped = true;
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: PAGE })).json.errorCode, "BoardNotLoaded");
    assert.equal((await call(port, "GET", STREAM_A)).status, 409);
    assert.deepEqual(session.calls, []);
  });
});

// Spec: IMPS-550, IMPS-334
test("given a Server that stops, when a request with a wrong Token comes, then it still gets InvalidToken", async () => {
  await withApi(async ({ port, host }) => {
    host.isStoppingOrStopped = true;
    assert.equal((await call(port, "POST", "/b/a/api/elements", { token: "wrong", body: PAGE })).json.errorCode, "InvalidToken");
  });
});

// Spec: IMPS-334
test("given a Board whose Token changes while the body comes in, when the body ends, then the request gets 403 and the Board takes nothing", async () => {
  await withApi(async ({ port, host, session }) => {
    const { tokenOf } = host;
    let markTokenChecked = null;
    const tokenChecked = new Promise((resolve) => { markTokenChecked = resolve; });
    host.tokenOf = (id) => {
      markTokenChecked();
      return tokenOf(id);
    };
    const request = http.request({
      host: "127.0.0.1", port, method: "POST", path: "/b/a/api/send", agent: false, headers: { "content-type": "application/json", "x-board-token": TOKEN_A },
    });
    const status = new Promise((resolve, reject) => {
      request.on("error", reject);
      request.on("response", (response) => {
        response.resume();
        resolve(response.statusCode);
      });
    });
    request.write(JSON.stringify(PAGE));
    await withLimit(tokenChecked, "the first check of the Token");
    host.tokens.a = "token-of-a-new-board-a";
    request.end();
    assert.equal(await status, 403);
    assert.deepEqual(session.calls, []);
  });
});

// Section: the event stream

// Summary: openedStreamOf shall open the event stream of PAGE_ID on Board `a` and wait for its streamOpened.
async function openedStreamOf(port, query = "") {
  const stream = await openStream(port, `${STREAM_A}${query}`);
  await stream.waitForText((text) => text.includes("event: streamOpened"), "streamOpened");
  return stream;
}

// Spec: IMPS-200
test("given the right Token, when a Page opens the event stream, then streamOpened comes first and the session gets a touch and the Page", async () => {
  await withApi(async ({ port, session }) => {
    const first = await openedStreamOf(port);
    assert.equal(first.text, "retry: 2000\n\nevent: streamOpened\ndata: {\"boardId\":\"a\"}\n\n");
    assert.deepEqual(session.calls, [["touch"], ["addPage", PAGE_ID, true]]);
  });
});

// Spec: IMPS-200
test("given an open stream, when the same Page opens a second stream, then the old one ends and its late end leaves the new one", async () => {
  await withApi(async ({ port, session }) => {
    const first = await openedStreamOf(port);
    await openStream(port, `${STREAM_A}&isPageVisible=0`);
    await withLimit(first.ended, "the end of the old stream");
    await session.whenCalled("remove");
    assert.deepEqual(session.calls.at(-1), ["remove", PAGE_ID, false], "the late end of the old stream leaves the new one");
    assert.deepEqual(session.calls.filter((entry) => entry[0] === "addPage").at(-1), ["addPage", PAGE_ID, false]);
  });
});

// Spec: IMPS-200
test("given an open stream, when the session ends it, then nothing follows streamCloseAnnounced", async () => {
  await withApi(async ({ port, session }) => {
    const stream = await openedStreamOf(port);
    const page = session.pages.get(PAGE_ID);
    page.send("streamCloseAnnounced", { reason: "idle" });
    page.close();
    page.close();
    page.send("elementsChanged", {});
    await withLimit(stream.ended, "the end of the stream");
    assert.ok(stream.text.endsWith("event: streamCloseAnnounced\ndata: {\"reason\":\"idle\"}\n\n"), "nothing follows the end");
  });
});

// Spec: IMPS-200
test("given an open stream, when the Page ends it, then the session removes the Page", async () => {
  await withApi(async ({ port, session }) => {
    const stream = await openedStreamOf(port);
    stream.close();
    await session.whenCalled("remove");
    assert.equal(session.pages.size, 0);
  });
});

// Spec: FR-020, IMPS-597
test("given a Page that does not read, when less than the limit of waiting data comes, then the stream stays open", async () => {
  await withApi(async ({ port, session }) => {
    await openPausedStream(port, STREAM_A);
    const page = session.pages.get(PAGE_ID);
    const event = { text: "x".repeat(MB) };
    for (let sent = 0; sent < 60; sent += 1) page.send("elementsChanged", event);
    await passBarrier(port);
    assert.ok(session.pages.has(PAGE_ID), "below the limit the stream stays open");
  });
});

// Spec: FR-020, IMPS-597
test("given a Page that does not read, when more than the limit of waiting data comes, then the stream is closed and the Page gets the whole Board again", async () => {
  await withApi(async ({ port, session }) => {
    const paused = await openPausedStream(port, STREAM_A);
    const page = session.pages.get(PAGE_ID);
    const event = { text: "x".repeat(MB) };
    // Why: The operating system takes a part of the data into its own buffers (tens of MB on Windows), so the count to the cut is not exact.
    for (let sent = 0; sent < 260 && session.pages.has(PAGE_ID); sent += 1) {
      page.send("elementsChanged", event);
      await new Promise(setImmediate);
    }
    await session.whenCalled("remove");
    assert.deepEqual(session.calls.at(-1), ["remove", PAGE_ID, true]);
    page.send("elementsChanged", event);
    paused.close();
    const again = await openedStreamOf(port);
    again.close();
  });
});

// Spec: FR-020, IMPS-597
test("given a Page with a large first event that does not read, when one more event comes, then the first event does not count for the limit", async () => {
  await withApi(async ({ port, session }) => {
    const large = "y".repeat(70 * MB);
    const { addPage } = session;
    session.addPage = (pageId, send, isVisible, close) => addPage(pageId, (type, data) => send(type, { ...data, large }), isVisible, close);
    const paused = await openPausedStream(port, `/b/a/api/stream?boardToken=${TOKEN_A}&pageId=pageLARGE1`);
    session.pages.get("pageLARGE1").send("signalChanged", {});
    await passBarrier(port);
    assert.ok(session.pages.has("pageLARGE1"), "the first event does not count for the limit");
    paused.close();
  });
});

// Spec: FR-020, IMPS-597
test("given a Page that reads slowly, when events of 100 MB in all pass, then only the data that waits counts and the stream stays open", async () => {
  await withApi(async ({ port, session }) => {
    const reader = await openStream(port, STREAM_A);
    const page = session.pages.get(PAGE_ID);
    for (let step = 1; step <= 5; step += 1) {
      reader.text = "";
      page.send("elementsChanged", { text: "z".repeat(20 * MB) });
      await reader.waitForText((text) => text.length > 20 * MB, `the event of step ${step}`);
    }
    assert.ok(session.pages.has(PAGE_ID), "only the data that waits counts, not all data of the stream");
    reader.close();
  });
});

// Spec: SCN-481, FR-020, IMPS-598
test("SCN-481: A Page which does not take the last data", async () => {
  await withApi(async ({ port, session, clock }) => {
    const paused = await openPausedStream(port, STREAM_A);
    const page = session.pages.get(PAGE_ID);
    page.send("elementsChanged", { text: "x".repeat(30 * MB) });
    page.close();
    assert.equal(clock.pendingCount(END_LIMIT_MS), 1, "the end of the stream starts the limit of 10 s");
    clock.fire(END_LIMIT_MS);
    await session.whenCalled("remove");
    paused.close();
  });
});

// Spec: IMPS-26, FR-748
test("given an open event stream, when 20 s pass, then the stream gets a heartbeatSent after streamOpened", async () => {
  await withApi(async ({ port, clock }) => {
    const stream = await openedStreamOf(port);
    assert.deepEqual(clock.repeatingMs(), [KEEP_ALIVE_MS]);
    clock.fire(KEEP_ALIVE_MS);
    await stream.waitForText((text) => text.includes("event: heartbeatSent"), "the heartbeatSent");
    assert.ok(stream.text.indexOf("event: streamOpened") < stream.text.indexOf("event: heartbeatSent"));
    stream.close();
  });
});

// Section: replies and logs

// Spec: IMPS-27, IMPS-596
test("given a Page that sent a bad Element, when the session refuses it, then the reply names it in refusedElements", async () => {
  await withApi(async ({ port, session }) => {
    const bad = [{ id: "x", reason: "points" }];
    session.receiveElements = () => ({ changedElementCount: 1, refusedElements: bad });
    const reply = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: { pageId: PAGE_ID, elements: [], editingId: null } });
    assert.deepEqual(reply.json, { formatVersion: 2, changedElementCount: 1, refusedElements: bad });
  });
});

// Spec: IMPS-596
test("given Elements that the session takes whole, when the Page posts them, then the reply has no refusedElements", async () => {
  await withApi(async ({ port }) => {
    const reply = await call(port, "POST", "/b/a/api/elements", { token: TOKEN_A, body: { pageId: PAGE_ID, elements: [], editingId: null } });
    assert.deepEqual(reply.json, { formatVersion: 2, changedElementCount: 2 });
  });
});

// Spec: IMPS-291
test("given a session that refuses addPage, when a Page opens the stream, then it gets the status of the refusal, not an empty stream", async () => {
  await withApi(async ({ port, session }) => {
    session.addPage = () => {
      throw new AppError("BoardNotLoaded", 409, "closed");
    };
    const reply = await call(port, "GET", STREAM_A);
    assert.deepEqual([reply.status, reply.json.errorCode], [409, "BoardNotLoaded"]);
  });
});

// Spec: NFR-005, FR-869
test("given an unexpected error in the session, when a Page posts, then it gets 500 Internal with a fixed text and debug.log gets its code and the route", async () => {
  await withApi(async ({ port, session, logged }) => {
    session.send = () => {
      throw new Error(`broken ${TOKEN_A}`);
    };
    const reply = await call(port, "POST", "/b/a/api/send", { token: TOKEN_A, body: PAGE });
    assert.deepEqual([reply.status, reply.json], [500, { formatVersion: 2, errorCode: "Internal", problemText: "internal error; see debug.log" }]);
    assert.deepEqual(logged.at(-1), { component: "BoardApi", event: "ErrorCaught", kind: "send", errorCode: "Error" });
  });
});

const DEBUG_ENTRY = Object.freeze({ event: "job", kind: "draw", errorCode: "JobFailed", durationMs: 5, count: 2, isScrollDeferred: true, isScrolled: false });

// Spec: IMPS-352, IMPS-353
test("given debugEvents with known and unknown fields, when pageDebugEvents reads them, then it keeps known names and numbers only", () => {
  assert.deepEqual(pageDebugEvents([{ ...DEBUG_ENTRY, text: "x", component: "mcp", board: "b", tool: "t" }]), [DEBUG_ENTRY]);
  assert.deepEqual(pageDebugEvents([{ event: "job", kind: "secret", errorCode: "Hello", durationMs: "5", count: null, isScrollDeferred: "yes" }]), [{ event: "job" }]);
  assert.deepEqual(pageDebugEvents([{ event: "my text" }, null, 1, "scroll", {}, []]), []);
  for (const list of [undefined, null, {}, "x"]) assert.deepEqual(pageDebugEvents(list), []);
});

// Spec: IMPS-350
test("given a scroll event with a flag that is no Boolean, when pageDebugEvents reads it, then it drops the flag", () => {
  assert.deepEqual(pageDebugEvents([{ event: "scroll", isScrolled: 40, isScrollDeferred: 1 }]), [{ event: "scroll" }]);
});

// Spec: IMPS-351
test("given 60 debugEvents, when pageDebugEvents reads them, then it keeps 50", () => {
  assert.equal(pageDebugEvents(Array(60).fill({ event: "keys" })).length, 50);
});

// Spec: IMPS-351, IMPS-352
test("given a pageError event, when pageDebugEvents reads it, then it keeps a known place and error name and no free text", () => {
  assert.deepEqual(pageDebugEvents([{ event: "pageError", where: "sendFiles", errorName: "TypeError" }]), [{ event: "pageError", where: "sendFiles", errorName: "TypeError" }]);
  assert.deepEqual(pageDebugEvents([{ event: "pageError", where: "my text", errorName: "Type Error: board text" }]), [{ event: "pageError" }], "a pageError keeps no free text");
});

// Spec: IMPS-351, IMPS-352, IMPS-353
test("given an activity post with debugEvents, when the Token is right, then debug.log gets the events of the Page with the current Board ID", async () => {
  await withApi(async ({ port, logged }) => {
    const body = { ...PAGE, debugEvents: [{ event: "scroll", isScrollDeferred: true, component: "mcp", board: "b" }] };
    await call(port, "POST", "/b/old-a/api/activity", { token: TOKEN_A, body });
    await call(port, "POST", "/b/a/api/activity", { token: "wrong", body });
    assert.deepEqual(logged, [{ event: "scroll", isScrollDeferred: true, component: "page", board: "a" }]);
  });
});

// Spec: IMPS-10
test("given a client that holds its connection open, when the Board API closes, then the sweep frees the port before the limit", async () => {
  await withApi(async ({ port, api, clock }) => {
    const agent = new http.Agent({ keepAlive: true });
    await new Promise((resolve) => {
      http.get({ host: "127.0.0.1", port, path: "/app.js", agent }, (response) => response.resume().on("end", resolve));
    });
    assert.equal(await closeWithSweeps(api, clock), true, "the close ended with no cut by the limit");
    await assert.rejects(call(port, "GET", "/app.js"), { code: "ECONNREFUSED" });
    agent.destroy();
  });
});

"use strict";

// Summary: Tests of the alive check (4.4.13) through the Control API over HTTP: the watch stream of the checked session gets
// `AliveCheckRequested`, `server.log` gets the line, and the status of the Board turns `unresponsive`.

const test = require("node:test");
const assert = require("node:assert/strict");
const { aliveApi, call, until, ALIVE_CHECK_AFTER_MS, ALIVE_REPLY_TIMEOUT_MS, START_MS } = require("./alive-check-fixture");

// Summary: recordPageSignals shall collect the Signal updates sent to one Page.
// @purity non-pure
function recordPageSignals(host) {
  const signals = [];
  host.sessionFor("plan").addPage("page-0001", (type, { signal }) => {
    if (type === "signalChanged") signals.push(signal);
  }, true, () => {});
  return signals;
}

// Spec: SCN-624, FR-1208, IMPS-724
test("SCN-624: The alive check after a time with no call (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  const watchA = await context.watch("wb-a", "A");
  const watchB = await context.watch("wb-b", "B");
  assert.equal((await context.post("A", "working")).status, 200);
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  await until(() => watchA.events.includes("AliveCheckRequested"), "AliveCheckRequested on the watch of A");
  // Why: The close of the Board ends both streams with BoardUnloaded, so the stream of B has every line that came before it.
  assert.equal((await context.closeBoard()).status, 200);
  await until(() => watchA.isEnded && watchB.isEnded, "the end of both watch streams");
  assert.deepEqual(watchA.events.filter((name) => name === "AliveCheckRequested"), ["AliveCheckRequested"], "one line on the watch of A");
  assert.deepEqual(watchB.events.filter((name) => name === "AliveCheckRequested"), [], "no line on the watch of B");
  assert.deepEqual(context.log.filter((event) => event.event === "AliveCheckRequested").map((event) => event.board), ["plan"], "one line in server.log");
});

// Spec: SCN-626, FR-1210, FR-1212
test("SCN-626: No answer to the alive check (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-a", "A");
  assert.equal((await context.post("A", "working")).status, 200);
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  context.clock.advance(ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.equal((await context.status()).json.signal, "working", "1 ms before aliveReplyTimeoutMs the session still works");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "unresponsive");
});

// Spec: SCN-627, FR-1213
test("SCN-627: A late answer ends the error mark (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-a", "A");
  await context.post("A", "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal((await context.status()).json.signal, "unresponsive");
  assert.equal((await context.post("A", "waiting")).status, 200);
  assert.equal((await context.status()).json.signal, "waiting");
});

// Spec: SCN-628, FR-1209
test("SCN-628: A watch which opens during the alive check (through the Control API)", async (t) => {
  const context = await aliveApi(t);
  await context.watch("wb-b", "B");
  await context.post("A", "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS);
  const late = await context.watch("wb-a", "A");
  await until(() => late.events.includes("AliveCheckRequested"), "AliveCheckRequested on the new watch of A");
  assert.equal(late.events[0], "WatchStarted");
  assert.equal(late.events.indexOf("AliveCheckRequested") > 0, true, "the check comes after WatchStarted");
  context.clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal((await context.status()).json.signal, "unresponsive", "the new stream counts at the original deadline");
});

// Spec: SCN-629, FR-1277, FR-1278
test("SCN-629: Other sessions alone are watching at the reply deadline", async (t) => {
  const context = await aliveApi(t);
  const watch = await context.watch("wb-b", "B");
  const signals = recordPageSignals(context.host);
  assert.equal((await context.post("A", "working")).json.signal, "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.equal((await context.post("B", "reading")).json.signal, "working");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "reading");
  assert.deepEqual(signals, ["working", "reading"]);
  context.clock.advance(ALIVE_CHECK_AFTER_MS - 1);
  await until(() => watch.events.includes("AliveCheckRequested"), "the check at B's own deadline");
});

// Spec: SCN-676, FR-1209, FR-1210, FR-1213, FR-1278
test("SCN-676: No open streams remain at the reply deadline", async (t) => {
  const context = await aliveApi(t);
  const watch = await context.watch("wb-a", "A");
  const signals = recordPageSignals(context.host);
  assert.equal((await context.post("A", "working")).json.signal, "working");
  context.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  await until(() => watch.events.includes("AliveCheckRequested"), "the check on the watch of A");
  watch.close();
  await until(async () => (await context.status()).json.watchers.count === 0, "the server closing A's watch");
  context.clock.advance(1);
  assert.equal((await context.status()).json.signal, "unresponsive");
  await context.watch("wb-b", "B");
  assert.equal((await context.status()).json.signal, "unresponsive", "B opens after the decision");
  const reopened = await context.watch("wb-a", "A");
  await until(() => reopened.events.includes("AliveCheckRequested"), "the check on A's new stream");
  assert.equal((await context.post("A", "waiting")).json.signal, "waiting");
  assert.deepEqual(signals, ["working", "unresponsive", "waiting"]);
});

// Spec: FR-1125, FR-236, IMPS-657, IMPS-690
test("a returning Watcher gets the Sends that remain unread for its session", async (t) => {
  const context = await aliveApi(t);
  const board = context.host.sessionFor("plan");
  const pageId = "page-0001";
  board.addPage(pageId, () => {}, true, () => {});

  const sendMessage = (seq) => {
    board.receiveElements(pageId, [{
      id: `message-${seq}`, type: "text", text: `message ${seq}`, version: 1, versionNonce: 1,
      x: 0, y: seq * 100, width: 100, height: 25, fontSize: 20, fontFamily: 5, updated: START_MS,
    }], null);
    assert.equal(board.send(pageId).sentCount, 1);
  };
  const closeWatch = async (watch) => {
    watch.close();
    await until(async () => (await context.status()).json.watchers.count === 1, "the server closing A's watch");
  };
  const readSends = async (session, seqs) => {
    const read = await call(context.port, "GET", "/v1/boards/plan/sends?since=0");
    assert.equal(read.status, 200);
    assert.deepEqual(read.json.sends.map((send) => send.seq), seqs);
    const shown = await call(context.port, "POST", "/v1/boards/plan/sends/shown", { session, seqs });
    assert.equal(shown.status, 200);
  };

  const first = await context.watch("wb-a", "A");
  await context.watch("wb-b", "B");
  await closeWatch(first);
  sendMessage(1);
  await readSends("B", [1]);

  const returned = await context.watch("wb-a", "A");
  await until(() => returned.events.includes("MessagesSent"), "the Send on A's watch");
  await closeWatch(returned);
  sendMessage(2);
  await readSends("A", [1, 2]);

  const afterRead = await context.watch("wb-a", "A");
  assert.equal((await context.closeBoard()).status, 200);
  await until(() => afterRead.isEnded, "the end of A's watch");
  assert.deepEqual(afterRead.events.filter((event) => event === "MessagesSent"), []);
});

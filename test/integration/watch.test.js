"use strict";

// Summary: Integration tests of the watch: Watcher names, Mentions, the Sends that a session has not read, and client.js watch.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const net = require("net");
const path = require("path");
const { CLIENT, assertNoEventUntil, onEnd, readJson, runProgram, startMcp, startProgram, startServer, textElement, until, withLimit } = require("./board-server-fixtures");

const GRACE_MS = 10000;
const GRACE_LIMIT_MS = 14000;
const EXIT_LIMIT_MS = 5000;
// Why: The two signs of one letter, and the one letter which they make in the form NFC.
const KA_AND_MARK = "\u304b\u3099";
const GA = "\u304c";

// Summary: sendText shall write one new text on the Page and send it, and return the Event of the Send.
async function sendText(server, page, id, text) {
  return sendElements(server, page, [textElement(id, text)]);
}

// Summary: sendElements shall write new texts on the Page and send them as one Send, and return the Event of the Send.
async function sendElements(server, page, elements) {
  const before = server.allEvents("MessagesSent").length;
  await page.elements(elements);
  assert.equal((await page.send()).json.sentCount, elements.length);
  return until(() => server.allEvents("MessagesSent")[before], `the Send of ${elements[0].id}`);
}

// Summary: messageIdsOf shall return the ids of the Messages which a reply of read_messages shows, from the top.
function messageIdsOf(text) {
  return [...text.matchAll(/^msg (\S+) /gm)].map((match) => match[1]);
}

// Summary: serverWithSends shall start a Server with the Board "hiring", which got `sendCount` short Sends that no session has read.
async function serverWithSends(t, sendCount) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  for (let number = 1; number <= sendCount; number += 1) await sendText(server, page, `text${number}`, `text ${number}`);
  return { server, page };
}

// Summary: openBySession shall start a new session and return it with its first reply, the one of open_board.
async function openBySession(t, server) {
  const mcp = await startMcp(t, server);
  const opened = await mcp.tool("open_board", { board: "hiring" });
  assert.equal(opened.isError, false, opened.text);
  return { mcp, openText: opened.text };
}

// Summary: startClientWatch shall run client.js watch and return its printed lines as Events.
function startClientWatch(t, controlPort, boardId, { name = "ClaudeA", session = "s1" } = {}) {
  const program = startProgram(t, CLIENT, ["watch", "--board", boardId, "--watcher-name", name, "--session", session, "--control-port", String(controlPort)]);
  const lines = () => program.output.stdout.split("\n").slice(0, -1).map((line) => JSON.parse(line));
  return {
    ...program,
    lines,
    waitFor: (event, limitMs) => until(() => lines().find((line) => line.event === event), `${event} of client.js watch`, limitMs),
    waitForExit: (limitMs = EXIT_LIMIT_MS) => withLimit(program.exited, "the end of client.js watch", limitMs),
  };
}

// Summary: startProxy shall pass connections on to `targetPort`; `cut` breaks them and refuses new ones until `mend`.
async function startProxy(t, targetPort) {
  const sockets = new Set();
  let isCut = false;
  const server = net.createServer((client) => {
    if (isCut) {
      client.destroy();
      return;
    }
    const target = net.connect({ host: "127.0.0.1", port: targetPort });
    for (const [from, to] of [[client, target], [target, client]]) {
      sockets.add(from);
      from.on("error", () => undefined);
      from.on("close", () => {
        sockets.delete(from);
        to.destroy();
      });
    }
    // Why: The Control API takes only a Host with its own port, and the client names the port of the proxy.
    client.on("data", (chunk) => target.write(chunk.toString("latin1").replace(`:${server.address().port}`, `:${targetPort}`), "latin1"));
    target.pipe(client);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const destroyAll = () => {
    for (const socket of [...sockets]) socket.destroy();
  };
  onEnd(t, () => {
    destroyAll();
    server.close();
  });
  return {
    port: server.address().port,
    cut() {
      isCut = true;
      destroyAll();
    },
    mend() {
      isCut = false;
    },
  };
}

// Spec: SCN-447, FR-1022, FR-1023
test("SCN-447: The form of a Watcher name", async (t) => {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const good = [["wb-main_2.a", "wb-main_2.a"], [KA_AND_MARK, GA], ["\u0e01\u0e34", "\u0e01\u0e34"], ["w".repeat(32), "w".repeat(32)]];
  for (const [asked, given] of good) {
    const watch = server.watch("hiring", { watcherName: asked });
    assert.equal((await watch.waitFor("WatchStarted")).watcherName, given);
    watch.close();
  }
  for (const asked of ["w".repeat(33), "\u3099\u304b", "a b", "a'b", "\u02bc"]) {
    const refusal = await server.watch("hiring", { watcherName: asked }).refused();
    assert.deepEqual([refusal.status, refusal.json.errorCode], [400, "InvalidWatcherName"], JSON.stringify(asked));
  }
});

// Summary: startServerWithMentionWatchers shall start a Server whose Board "hiring" has an open Page and the Watchers "ClaudeA", "ClaudeB", and U+304C.
async function startServerWithMentionWatchers(t) {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  const watchers = ["ClaudeA", "ClaudeB", GA].map((watcherName) => server.watch("hiring", { watcherName }));
  for (const watch of watchers) await watch.waitFor("WatchStarted");
  return { server, page, watchers };
}

// Summary: assertNoMentionUnmatchedBefore shall send a Mention of "ClaudeZ", which nobody has, wait for its notice on the Page, and check that it is the only notice.
// Why: The Page gets the notices in the order of the Sends, so the notice of the later Send is the barrier for the Sends before it.
async function assertNoMentionUnmatchedBefore(server, page) {
  await sendText(server, page, "barrier1", "barrier > ClaudeZ");
  await page.waitFor("mentionUnmatched");
  assert.deepEqual(page.all("mentionUnmatched"), [{ names: ["ClaudeZ"] }]);
}

// Summary: assertMentionSent shall send a text and check the text and the to of its Message.
async function assertMentionSent(server, page, id, text, to) {
  const [message] = (await sendText(server, page, id, text)).messages;
  assert.deepEqual([message.text, message.to], [text, to]);
}

// Spec: SC-162, UC-11.OK, FR-223, FR-736, FR-737, FR-960
test("SC-162: The form of a Mention", async (t) => {
  const { server, page } = await startServerWithMentionWatchers(t);
  const cases = [
    ["make a table > ClaudeA", ["ClaudeA"]], ["make a table>claudea  \n", ["claudea"]], ["make a table \uff1e ClaudeA", ["ClaudeA"]],
    ["make it > ClaudeA \uff1e ClaudeB", ["ClaudeA", "ClaudeB"]], ["make it", undefined],
  ];
  for (const [index, [text, to]] of cases.entries()) await assertMentionSent(server, page, `case${index}`, text, to);
});

// Spec: SCN-371, UC-11.OK, FR-224
test("SCN-371: A Mention in other letter case", async (t) => {
  const { server, page } = await startServerWithMentionWatchers(t);
  await assertMentionSent(server, page, "lower1", "make a table>claudea  \n", ["claudea"]);
  await assertNoMentionUnmatchedBefore(server, page);
});

// Spec: SCN-448, UC-11.OK, FR-1024, FR-736
test("SCN-448: A Mention with a letter and a mark", async (t) => {
  const { server, page } = await startServerWithMentionWatchers(t);
  await assertMentionSent(server, page, "mark1", `go > ${KA_AND_MARK}`, [GA]);
  await assertNoMentionUnmatchedBefore(server, page);
});

// Spec: SCN-428, UC-11.OK, FR-961, IMPS-299
test("SCN-428: A Mention during the grace", async (t) => {
  const { server, page, watchers } = await startServerWithMentionWatchers(t);
  // Why: The name of a Watcher which left a moment ago still counts.
  watchers[0].close();
  await until(async () => (await server.board("hiring")("/status")).json.watchers.count === 2, "the end of the Watcher");
  await sendText(server, page, "grace1", "go on > ClaudeA");
  await assertNoMentionUnmatchedBefore(server, page);
});

// Spec: SC-163, UC-11.OK, FR-739, FR-962
test("SC-163: A Mention with no Watcher", async (t) => {
  const { server, page } = await startServerWithMentionWatchers(t);
  const unknown = await sendText(server, page, "unknown1", "Make a table > ClaudeZ");
  assert.equal(unknown.messages[0].text, "Make a table > ClaudeZ");
  assert.deepEqual(await page.waitFor("mentionUnmatched"), { names: ["ClaudeZ"] });
});

// Spec: SCN-449, UC-11.OK, FR-1025
test("SCN-449: A Mention with many names", async (t) => {
  const { server, page } = await startServerWithMentionWatchers(t);
  const names = Array.from({ length: 25 }, (each, index) => `w${index + 1}`);
  const many = await sendText(server, page, "many1", `go ${names.map((name) => `> ${name}`).join(" ")}`);
  assert.deepEqual(many.messages[0].to, names.slice(5));
});

// Summary: startServerWithTwoClaudeWatchers shall start a Server whose Board "hiring" has an open Page, the Watcher "claude" of the session "k1", and the Watcher "claude-2" of the session "k2", which asked for "claude".
async function startServerWithTwoClaudeWatchers(t) {
  const server = await startServer(t);
  const board = await server.createBoard("hiring");
  const page = await server.page("hiring");
  const join = async (watcherName, session) => {
    const watch = server.watch("hiring", { watcherName, session });
    const { watcherName: given } = await watch.waitFor("WatchStarted");
    return { watch, given };
  };
  const first = await join("claude", "k1");
  const second = await join("claude", "k2");
  assert.deepEqual([first.given, second.given], ["claude", "claude-2"]);
  const endSecond = async () => {
    second.watch.close();
    await until(async () => (await board("/status")).json.watchers.count === 1, "the end of the Watcher");
  };
  return { board, page, join, second, endSecond };
}

// Spec: SC-200, UC-1.OK, FR-707, FR-708
test("SC-200: A re-armed Monitor", async (t) => {
  const { board } = await startServerWithTwoClaudeWatchers(t);
  assert.equal((await board("/open", { session: "k2" })).json.watcherName, "claude-2");
});

// Spec: SCN-383, UC-1.OK, FR-718, FR-719, FR-219, FR-721, IMPS-300, IMPS-301, IMPS-302, IMPS-305
test("SCN-383: A second watch of the same session", async (t) => {
  const { join, second } = await startServerWithTwoClaudeWatchers(t);
  const replacing = await join("claude", "k2");
  assert.equal(replacing.given, "claude-2");
  await second.watch.closed;
  const last = second.watch.events.at(-1);
  assert.deepEqual([last.event, last.watcherName], ["WatchReplaced", "claude-2"]);
});

// Spec: SCN-455, UC-1.OK, FR-726, IMPS-578
test("SCN-455: The status counts the open streams", async (t) => {
  const { board, endSecond } = await startServerWithTwoClaudeWatchers(t);
  await endSecond();
  assert.deepEqual((await board("/status")).json.watchers, { count: 1, names: ["claude"] });
});

// Spec: SCN-454, UC-1.OK, FR-1029, FR-720, IMPS-303
test("SCN-454: A name in the 10 s of another session", async (t) => {
  const { join, endSecond } = await startServerWithTwoClaudeWatchers(t);
  await endSecond();
  assert.equal((await join("claude", "k3")).given, "claude-3");
});

// Spec: SCN-452, UC-1.OK, FR-230, FR-1028, IMPS-300, IMPS-309, IMPS-323
test("SCN-452: A re-armed Monitor beside another Watcher", async (t) => {
  const { page, join, endSecond } = await startServerWithTwoClaudeWatchers(t);
  await page.waitFor("watchersChanged", (data) => data.count === 2);
  const toldCount = page.all("watchersChanged").length;
  await endSecond();
  assert.equal((await join("claude", "k2")).given, "claude-2");
  const told = page.all("watchersChanged").slice(toldCount);
  assert.equal(told.some((data) => !data.names.includes("claude-2")), false, "the Page never lost the Watcher");
});

// Summary: startServerWithHiringWatch shall start a Server with the Loaded Boards "keeper" and "hiring", an open Page of "hiring", and client.js watch on "hiring".
async function startServerWithHiringWatch(t) {
  const server = await startServer(t);
  await server.createBoard("keeper");
  const board = await server.createBoard("hiring");
  const page = await server.page("hiring");
  const watch = startClientWatch(t, server.controlPort, "hiring");
  await watch.waitFor("WatchStarted");
  return { server, board, page, watch };
}

// Spec: SCN-401, UC-4.OK, FR-670, FR-955, IMPS-276
test("SCN-401: A Watcher during a rename", async (t) => {
  const { server, board, page, watch } = await startServerWithHiringWatch(t);
  assert.equal((await board("/rename", { newBoardId: "dev-fun" })).status, 200);
  const renamed = await watch.waitFor("BoardIdChanged");
  assert.deepEqual([renamed.board, renamed.oldBoardId], ["dev-fun", "hiring"]);
  await sendText(server, page, "hello1", "hello");
  assert.equal((await watch.waitFor("MessagesSent")).board, "dev-fun");
});

// Spec: SCN-308, UC-1.OK, FR-219, FR-721, IMPS-304, IMPS-305
test("SCN-308: The last line of a watch - a second watch of the same session", async (t) => {
  const { server, watch } = await startServerWithHiringWatch(t);
  const second = startClientWatch(t, server.controlPort, "hiring");
  await second.waitFor("WatchStarted");
  assert.equal(await watch.waitForExit(), 0);
  assert.deepEqual([watch.lines().at(-1).event, watch.lines().at(-1).watcherName], ["WatchReplaced", "ClaudeA"]);
});

// Spec: SCN-308, UC-1.OK, FR-219, FR-721, IMPS-304, IMPS-305
test("SCN-308: The last line of a watch - an archive of the Board", async (t) => {
  const { board, watch } = await startServerWithHiringWatch(t);
  assert.equal((await board("/archive", {})).status, 200);
  assert.equal(await watch.waitForExit(), 0);
  assert.deepEqual([watch.lines().at(-1).event, watch.lines().at(-1).reason], ["BoardUnloaded", "archived"]);
});

// Spec: SCN-308, UC-1.OK, FR-219, FR-721, IMPS-304, IMPS-305
test("SCN-308: The last line of a watch - a stop of the Board Server", async (t) => {
  const { server, watch } = await startServerWithHiringWatch(t);
  await server.control("/v1/stop", {});
  assert.equal(await watch.waitForExit(), 0);
  assert.equal(watch.lines().at(-1).event, "ServerStopped");
});

// Summary: startWatchWithBrokenStream shall run client.js watch through a proxy, cut the proxy, and wait until the Board has no Watcher.
async function startWatchWithBrokenStream(t) {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  const proxy = await startProxy(t, server.controlPort);
  const watch = startClientWatch(t, proxy.port, "hiring");
  await watch.waitFor("WatchStarted");
  proxy.cut();
  await until(async () => (await server.board("hiring")("/status")).json.watchers.count === 0, "the break of the stream");
  return { server, page, proxy, watch };
}

// Spec: SCN-456, UC-11.OK, FR-1030, IMPS-579
test("SCN-456: A Send during a break of the stream", async (t) => {
  const { server, page, proxy, watch } = await startWatchWithBrokenStream(t);
  const sent = await sendText(server, page, "hello1", "hello");
  proxy.mend();
  assert.equal((await watch.waitFor("MessagesSent")).atMs, sent.atMs);
  await sendText(server, page, "later1", "later");
  await until(() => watch.lines().filter((line) => line.event === "MessagesSent").length >= 2, "the next Send");
  assert.deepEqual(watch.lines().map((line) => line.event), ["WatchStarted", "MessagesSent", "MessagesSent"]);
});

// Spec: SCN-457, UC-1.OK, FR-716, IMPS-580
test("SCN-457: One WatchStarted for one watch", async (t) => {
  const { server, page, proxy, watch } = await startWatchWithBrokenStream(t);
  proxy.mend();
  // Why: The line of a later Send shows that the watch has opened the stream again.
  await sendText(server, page, "later1", "later");
  await watch.waitFor("MessagesSent");
  assert.equal(watch.lines().filter((line) => line.event === "WatchStarted").length, 1);
});

// Summary: openSessionAfterOneSend shall start a Server whose Board "hiring" got one Send, and then a session which opens "hiring".
async function openSessionAfterOneSend(t) {
  const server = await startServer(t);
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  await sendText(server, page, "before1", "before the session");
  const mcp = await startMcp(t, server);
  const opened = await mcp.tool("open_board", { board: "hiring" });
  return { server, page, mcp, opened };
}

// Summary: openSessionAfterFourSends shall do openSessionAfterOneSend, send 3 more texts, and start the Watcher "ClaudeA" after them.
async function openSessionAfterFourSends(t) {
  const { server, page, mcp } = await openSessionAfterOneSend(t);
  for (const number of [1, 2, 3]) await sendText(server, page, `hello${number}`, `hello ${number}`);
  const late = server.watch("hiring", { watcherName: "ClaudeA" });
  await late.waitFor("WatchStarted");
  return { server, page, mcp, late };
}

// Spec: UC-11.OK, FR-706, FR-727
test("given one Send that no session has read, when a new session calls open_board, then the reply has the watch line and unreadSendCount=1", async (t) => {
  const { opened } = await openSessionAfterOneSend(t);
  assert.match(opened.text, /\nwatch: node /);
  assert.match(opened.text, /\nunreadSendCount=1$/, "a Send that no session has read is unread");
});

// Spec: SC-194, UC-11.OK, FR-221, FR-728
test("SC-194: A re-open keeps unread", async (t) => {
  const { mcp } = await openSessionAfterFourSends(t);
  assert.match((await mcp.tool("open_board", { board: "hiring" })).text, /\nunreadSendCount=4$/);
});

// Spec: SCN-303, UC-11.OK, FR-730
test("SCN-303: Other tools leave the seen count", async (t) => {
  const { mcp } = await openSessionAfterFourSends(t);
  assert.match((await mcp.tool("read_board")).text, /\nunreadSendCount=4$/);
  assert.match((await mcp.tool("read_status")).text, /\nunreadSendCount=4$/);
});

// Spec: SC-193, UC-11.OK, FR-221, FR-757, FR-760
test("SC-193: Three Sends read in one call", async (t) => {
  const { mcp } = await openSessionAfterFourSends(t);
  const read = await mcp.tool("read_messages");
  assert.deepEqual([...read.text.matchAll(/"(before the session|hello \d)"/g)].map((match) => match[1]), ["before the session", "hello 1", "hello 2", "hello 3"]);
  assert.doesNotMatch((await mcp.tool("read_status")).text, /unreadSendCount/);
});

// Spec: SC-166, UC-11.OK, FR-221, FR-236, FR-965
test("SC-166: No redelivery", async (t) => {
  const { mcp, late } = await openSessionAfterFourSends(t);
  await mcp.tool("read_messages");
  assert.deepEqual(late.all("MessagesSent"), []);
});

// Spec: SCN-302, UC-11.OK, FR-729
test("SCN-302: The seen count after a rename", async (t) => {
  const { server, page, mcp } = await openSessionAfterFourSends(t);
  await mcp.tool("read_messages");
  for (const number of [1, 2]) await sendText(server, page, `more${number}`, `more ${number}`);
  assert.equal((await server.board("hiring")("/rename", { newBoardId: "dev-fun" })).status, 200);
  assert.match((await mcp.tool("read_status", { board: "hiring" })).text, /board=dev-fun .*\nunreadSendCount=2$/s);
});

// Spec: SCN-379, UC-11.OK, FR-240, FR-759, IMPS-336, IMPS-337
test("SCN-379: More Sends than the Board keeps", async (t) => {
  const { server, page, mcp } = await openSessionAfterFourSends(t);
  await mcp.tool("read_messages");
  for (let number = 1; number <= 25; number += 1) await sendText(server, page, `last${number}`, `last ${number}`);
  assert.match((await mcp.tool("read_messages")).text, /includedSendCount=20 expiredSendCount=5/);
});

// Spec: SC-159, UC-19.OK, FR-726, FR-229, IMPS-299, IMPS-309
test("SC-159: The Watcher shows on the Page", async (t) => {
  const server = await startServer(t);
  await server.createBoard("a");
  const page = await server.page("a");
  server.watch("a", { watcherName: "wb-consult", session: "k1" });
  assert.deepEqual(await page.waitFor("watchersChanged"), { count: 1, names: ["wb-consult"] });
});

// Spec: SC-160, UC-19.OK, FR-230, IMPS-323
test("SC-160: A re-armed Monitor", async (t) => {
  const server = await startServer(t);
  const board = await server.createBoard("a");
  const page = await server.page("a");
  const options = { watcherName: "wb-consult", session: "k1" };
  const first = server.watch("a", options);
  await page.waitFor("watchersChanged");
  first.close();
  await until(async () => (await board("/status")).json.watchers.count === 0, "the end of the Watcher");
  const second = server.watch("a", options);
  await second.waitFor("WatchStarted");
  assert.equal(page.all("watchersChanged").length, 1);
});

// Why: Each test here waits for the real 10 s once, so the two tests run side by side, each with a Server of its own.
test.describe("the tests which wait for the real 10 s of a grace", { concurrency: 2 }, () => {
  // Spec: SCN-305, UC-19.OK, FR-230, FR-742, IMPS-323
  test("SCN-305: The last Watcher ends", async (t) => {
    // Why: A Screenshot Job that the Page never answers ends by the Server's JobTimer after 5 s, half of the 10 s of the grace (T-07).
    const server = await startServer(t, { flags: ["--job-timeout-ms", String(GRACE_MS / 2)] });
    const board = await server.createBoard("a");
    const page = await server.page("a");
    const first = server.watch("a", { watcherName: "wb-consult", session: "k1" });
    await page.waitFor("watchersChanged");
    await board("/activity", { session: "k1", activity: "waiting" });
    first.close();
    await until(async () => (await board("/status")).json.watchers.count === 0, "the end of the Watcher");
    await assertNoEventUntil(
      async () => {
        const shot = await board("/screenshot", {});
        assert.equal(shot.json.errorCode, "JobTimeout");
      },
      () => page.all("watchersChanged").filter((data) => data.count === 0).length,
      "the Pages do not hear of the last Watcher before half of the grace",
    );
    assert.deepEqual(await page.waitFor("watchersChanged", (data) => data.count === 0, GRACE_LIMIT_MS), { count: 0, names: [] });
    assert.equal((await board("/status")).json.signal, "unwatched");
  });

  // Spec: SCN-309, UC-1.OK, FR-723, FR-724, IMPS-306, IMPS-307, IMPS-308
  test("SCN-309: A watch loses the Board Server", async (t) => {
    const server = await startServer(t);
    await server.createBoard("hiring");
    const watch = startClientWatch(t, server.controlPort, "hiring");
    await watch.waitFor("WatchStarted");
    server.kill();
    // Why: client.js wait ends by its own timer after 5 s, half of the 10 s of the watch, so it is a clock of the product (T-07).
    const logOfNobody = path.join(server.dataRoot, "no-server.log");
    await assertNoEventUntil(
      () => runProgram(t, CLIENT, ["wait", "--log", logOfNobody, "--timeout-ms", String(GRACE_MS / 2)]),
      () => (watch.output.code === null ? 0 : 1),
      "client.js watch does not end before half of its 10 s",
    );
    assert.equal(await watch.waitForExit(GRACE_LIMIT_MS), 1);
    assert.deepEqual(watch.lines().map((line) => line.event), ["WatchStarted", "WatchLost"]);
  });
});

// Spec: SCN-301, FR-959
test("SCN-301: A sendCount below the seen count", async (t) => {
  const server = await startServer(t);
  await server.createBoard("keeper");
  await server.createBoard("hiring");
  const page = await server.page("hiring");
  for (let number = 1; number <= 5; number += 1) await sendText(server, page, `hello${number}`, `hello ${number}`);
  const mcp = await startMcp(t, server);
  await mcp.tool("open_board", { board: "hiring" });
  await server.board("hiring")("", { isDeletionPermitted: true }, "DELETE");
  await server.createBoard("hiring");
  const again = await server.page("hiring");
  for (const number of [1, 2]) await sendText(server, again, `new${number}`, `new ${number}`);
  assert.match((await mcp.tool("read_status", { board: "hiring" })).text, /\nunreadSendCount=2$/);
});

// Spec: SCN-300, UC-11.OK, FR-727
test("SCN-300: The seen count of a new session", async (t) => {
  const { server, page } = await serverWithSends(t, 5);
  const reader = await startMcp(t, server);
  await reader.tool("read_messages", { board: "hiring" });
  const { mcp } = await openBySession(t, server);
  await sendText(server, page, "new1", "new 1");
  assert.match((await mcp.tool("read_status")).text, /\nunreadSendCount=1$/);
});

// Spec: SCN-544, FR-727, FR-1102, IMPS-660
test("SCN-544: Sends which came while no session ran", async (t) => {
  const { server } = await serverWithSends(t, 2);
  const { mcp, openText } = await openBySession(t, server);
  assert.match(openText, /\nunreadSendCount=2$/);
  const { text } = await mcp.tool("read_messages");
  assert.deepEqual(messageIdsOf(text), ["text1", "text2"]);
  assert.doesNotMatch(text, /unreadSendCount/);
});

// Spec: SCN-562, FR-1102, FR-1103, IMPS-657, IMPS-671
test("SCN-562: A read which stops after the first part", async (t) => {
  const { server, page } = await serverWithSends(t, 0);
  // Why: Five texts of 390 characters fill two thirds of one part, so the first part ends inside the second Send.
  const idsOf = (send) => [1, 2, 3, 4, 5].map((number) => `send${send}-${number}`);
  for (const send of [1, 2, 3]) {
    await sendElements(server, page, idsOf(send).map((id, index) => textElement(id, id.padEnd(390, "x"), { x: 900 * send, y: 100 * index })));
  }
  const first = await startMcp(t, server);
  const shown = messageIdsOf((await first.tool("read_messages", { board: "hiring" })).text);
  assert.deepEqual(idsOf(1).filter((id) => !shown.includes(id)), [], "the first part holds the whole first Send");
  const secondShownCount = idsOf(2).filter((id) => shown.includes(id)).length;
  assert.ok(secondShownCount > 0 && secondShownCount < 5, `${secondShownCount} texts of the second Send`);

  const { mcp, openText } = await openBySession(t, server);
  assert.match(openText, /\nunreadSendCount=2$/);
  const texts = [];
  for (let partNumber = 1; partNumber <= 5; partNumber += 1) {
    texts.push((await mcp.tool("read_messages", { partNumber })).text);
    if (!texts.at(-1).includes("remainingCount=")) break;
  }
  assert.deepEqual(texts.flatMap(messageIdsOf), [...idsOf(2), ...idsOf(3)]);
});

// Spec: SCN-546, FR-1104
test("SCN-546: A read of another session beside a running session", async (t) => {
  const { server, page } = await serverWithSends(t, 0);
  const { mcp: reader } = await openBySession(t, server);
  const { mcp: other } = await openBySession(t, server);
  await sendText(server, page, "hello1", "hello 1");
  assert.match((await other.tool("read_status")).text, /\nunreadSendCount=1$/);
  assert.deepEqual(messageIdsOf((await reader.tool("read_messages")).text), ["hello1"]);
  assert.match((await other.tool("read_status")).text, /\nunreadSendCount=1$/);
  assert.doesNotMatch((await reader.tool("read_status")).text, /unreadSendCount/);
});

// Spec: SCN-547, FR-727, FR-759, IMPS-660
test("SCN-547: More Sends than the log holds before any read", async (t) => {
  const { server } = await serverWithSends(t, 23);
  const first = await startMcp(t, server);
  const { text } = await first.tool("read_messages", { board: "hiring" });
  assert.match(text, /includedSendCount=20 expiredSendCount=3\b/);
  assert.deepEqual(messageIdsOf(text), Array.from({ length: 20 }, (_, index) => `text${index + 4}`));
  const { openText } = await openBySession(t, server);
  assert.doesNotMatch(openText, /unreadSendCount/);
});

// Spec: SCN-548, FR-1105
test("SCN-548: The kept Sends of an earlier version", async (t) => {
  const { server } = await serverWithSends(t, 2);
  assert.equal((await server.board("hiring")("/close", {})).status, 200);
  const sendsPath = server.pathsOf("hiring").sends;
  const { unshownExpiredCount, ...stored } = readJson(sendsPath);
  assert.deepEqual(stored.sends.map((send) => send.isShown), [false, false], `${unshownExpiredCount} Sends are lost`);
  fs.writeFileSync(sendsPath, JSON.stringify({ ...stored, sends: stored.sends.map(({ isShown, ...send }) => send) }));
  const { openText } = await openBySession(t, server);
  assert.doesNotMatch(openText, /unreadSendCount/);
  assert.equal((await server.board("hiring")("/status")).json.sendCount, 2);
});

// Spec: SCN-549, FR-596, FR-1103
test("SCN-549: A read while the Board Server does not run", async (t) => {
  const { server: first } = await serverWithSends(t, 1);
  assert.equal(await first.stop(), 0);
  const reader = await startMcp(t, first);
  const read = await reader.tool("read_messages", { board: "hiring" });
  assert.deepEqual(messageIdsOf(read.text), ["text1"], read.text);
  assert.equal(fs.existsSync(path.join(first.dataRoot, "server.lock")), false, "the read starts no Server");

  const second = await startServer(t, { dataRoot: first.dataRoot });
  const { openText } = await openBySession(t, second);
  assert.match(openText, /\nunreadSendCount=1$/);
});

// Spec: SCN-551, FR-1102, FR-159, IMPS-656, IMPS-659
test("SCN-551: The note of a read for an Unloaded Board", async (t) => {
  const { server } = await serverWithSends(t, 1);
  const hiring = server.board("hiring");
  assert.equal((await hiring("/close", {})).status, 200);
  const rowNow = async () => (await server.control("/v1/boards")).json.boards.find((row) => row.id === "hiring");
  const before = await rowNow();
  assert.equal(before.isLoaded, false);
  assert.deepEqual((await hiring("/url")).json.unreadStartPoint, { seenCount: 0, shownSeqs: [] });

  const noted = await hiring("/sends/shown", { seqs: [1] });
  assert.deepEqual([noted.status, noted.json.sendCount, "unreadStartPoint" in noted.json], [200, 1, false]);
  assert.deepEqual(await rowNow(), before, "no load and no touch of the Board");
  assert.deepEqual(readJson(server.pathsOf("hiring").sends).sends.map((send) => send.isShown), [true]);
});

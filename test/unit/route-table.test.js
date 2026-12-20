"use strict";

// Summary: Tests of the route table: every row of 5.2 and 5.3 of the spec, its body limit, and its touch rule.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CONTROL_ROOT_ROUTES, CONTROL_BOARD_ROUTES, PAGE_ROOT_ROUTES, PAGE_BOARD_ROUTES, matchControl, matchBoard, isUnderBoards, splitTarget,
} = require("../../skills/debug-board-server/scripts/lib/route-table");

const MB = 1024 * 1024;

// Why: Each row is [method, path, name, boardId, rest, body, limit in MB, touch].
const CONTROL_CASES = [
  ["GET", "/v1/status", "serverStatus", null, "", "none", 0, false],
  ["POST", "/v1/stop", "stop", null, "", "none", 0, false],
  ["POST", "/v1/debug", "debug", null, "", "required", 1, false],
  ["GET", "/v1/boards", "listBoards", null, "", "none", 0, false],
  ["POST", "/v1/boards", "createBoard", null, "", "required", 1, false],
  ["DELETE", "/v1/boards/a", "remove", "a", "", "optional", 1, false],
  ["POST", "/v1/boards/a/open", "open", "a", "/open", "optional", 1, true],
  ["GET", "/v1/boards/a/link", "link", "a", "/link", "none", 0, false],
  ["POST", "/v1/boards/a/close", "close", "a", "/close", "optional", 1, false],
  ["POST", "/v1/boards/a/archive", "archive", "a", "/archive", "optional", 1, false],
  ["POST", "/v1/boards/a/restore", "restore", "a", "/restore", "optional", 1, false],
  ["POST", "/v1/boards/a/rename", "rename", "a", "/rename", "required", 1, false],
  ["GET", "/v1/boards/a/status", "status", "a", "/status", "none", 0, false],
  ["GET", "/v1/boards/a/watch", "watch", "a", "/watch", "none", 0, false],
  ["GET", "/v1/boards/a/board", "items", "a", "/board", "none", 0, false],
  ["GET", "/v1/boards/a/sends", "sends", "a", "/sends", "none", 0, false],
  ["GET", "/v1/boards/a/excalidraw", "excalidraw", "a", "/excalidraw", "none", 0, false],
  ["POST", "/v1/boards/a/say", "say", "a", "/say", "required", 1, true],
  ["POST", "/v1/boards/a/signal", "signal", "a", "/signal", "required", 1, false],
  ["POST", "/v1/boards/a/draw", "draw", "a", "/draw", "required", 1, true],
  ["POST", "/v1/boards/a/mermaid", "mermaid", "a", "/mermaid", "required", 1, true],
  ["POST", "/v1/boards/a/edit", "edit", "a", "/edit", "required", 1, true],
  ["POST", "/v1/boards/a/delete", "delete", "a", "/delete", "required", 1, true],
  ["POST", "/v1/boards/a/undo", "undo", "a", "/undo", "optional", 1, true],
  ["POST", "/v1/boards/a/shot", "shot", "a", "/shot", "optional", 1, false],
  ["POST", "/v1/boards/a/export", "export", "a", "/export", "required", 1, false],
  ["POST", "/v1/boards/a/import", "import", "a", "/import", "required", 4, true],
  ["POST", "/v1/boards/a/load", "load", "a", "/load", "required", 40, true],
];

const PAGE_CASES = [
  ["GET", "/", "home", null, "", "none", 0, false],
  ["GET", "/index.html", "home", null, "", "none", 0, false],
  ["GET", "/app.js", "script", null, "", "none", 0, false],
  ["GET", "/favicon.ico", "icon", null, "", "none", 0, false],
  ["GET", "/ca.crt", "caFile", null, "", "none", 0, false],
  ["GET", "/b/a/", "page", "a", "/", "none", 0, false],
  ["GET", "/b/a/api/stream", "stream", "a", "/api/stream", "none", 0, true],
  ["POST", "/b/a/api/activity", "activity", "a", "/api/activity", "required", 8, true],
  ["POST", "/b/a/api/elements", "elements", "a", "/api/elements", "required", 8, true],
  ["POST", "/b/a/api/send", "send", "a", "/api/send", "required", 8, true],
  ["POST", "/b/a/api/auto-send", "autoSend", "a", "/api/auto-send", "required", 8, true],
  ["POST", "/b/a/api/files", "files", "a", "/api/files", "required", 40, true],
  ["POST", "/b/a/api/visibility", "visibility", "a", "/api/visibility", "required", 8, false],
  ["POST", "/b/a/api/job", "job", "a", "/api/job", "required", 32, false],
];

function checkCase(match, [method, path, name, boardId, rest, body, limitMb, isTouch]) {
  assert.deepEqual(match(method, path), { name, boardId, rest, maxBodyBytes: limitMb * MB, isTouch, body }, `${method} ${path}`);
}

// Spec: IMPS-200, IMPS-252, IMPS-253, IMPS-428
test("every Control API row has its name, body limit, and touch rule", () => {
  for (const row of CONTROL_CASES) checkCase(matchControl, row);
  assert.equal(CONTROL_CASES.length, CONTROL_ROOT_ROUTES.length + CONTROL_BOARD_ROUTES.length, "no row without a test");
});

// Spec: IMPS-200, IMPS-251, IMPS-254, IMPS-271
test("every Board API row has its name, body limit, and touch rule", () => {
  for (const row of PAGE_CASES) checkCase(matchBoard, row);
  assert.equal(PAGE_CASES.length, PAGE_ROOT_ROUTES.length + PAGE_BOARD_ROUTES.length, "no row without a test");
});

// Spec: IMPS-62
test("other paths and methods have no route", () => {
  const refused = [
    ["GET", "/v1/board"], ["POST", "/v1/say"], ["GET", "/v1/stop"], ["GET", "/v1/boards/"], ["GET", "/v1/boards/a"], ["PUT", "/v1/boards/a/say"],
    ["POST", "/v1/boards/a/say/"], ["POST", "/v1/boards/a/b/say"], ["GET", "/v1/boardsx"], ["GET", ""],
  ];
  for (const [method, path] of refused) assert.equal(matchControl(method, path), null, `${method} ${path}`);
  for (const [method, path] of [["GET", "/b/a"], ["GET", "/b/a/app.js"], ["GET", "/b/a/api/job"], ["POST", "/api/elements"], ["HEAD", "/"], ["POST", "/page/x.mjs"]]) {
    assert.equal(matchBoard(method, path), null, `${method} ${path}`);
  }
});

// Spec: IMPS-255
test("the ID stays as the client wrote it, so a traversal never turns into another path", () => {
  assert.equal(matchControl("POST", "/v1/boards/../open").boardId, "..");
  assert.equal(matchControl("POST", "/v1/boards/%2e%2e%2fx/open").boardId, "%2e%2e%2fx");
  assert.equal(matchBoard("GET", "/b/..\\x/").boardId, "..\\x");
  assert.equal(matchBoard("GET", "/b//").boardId, "");
  assert.equal(matchBoard("GET", "/page/../app.js").rest, "../app.js");
  assert.deepEqual([splitTarget("/b/../v1?x=1").path, splitTarget("//host/x").path, splitTarget(undefined).path], ["/b/../v1", "//host/x", ""]);
  assert.equal(splitTarget("/a?t=1&t=2").query.get("t"), "1");
});

// Spec: IMPS-435
test("isUnderBoards covers the list and every Board, and nothing else", () => {
  assert.deepEqual(["/v1/boards", "/v1/boards/a/say", "/v1/boards/", "/v1/status", "/v1/boardsx"].map(isUnderBoards), [true, true, true, false, false]);
});

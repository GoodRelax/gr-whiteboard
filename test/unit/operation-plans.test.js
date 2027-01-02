"use strict";

// Summary: Unit tests of OperationPlans: the rules of draw, mermaid, edit, delete, undo, the Drawing Start Point, and the result filters.

const test = require("node:test");
const assert = require("node:assert/strict");
// Why: The request rules and the plans of the Operations are two modules; the tests read both through one name.
const ops = {
  ...require("../../skills/debug-board-server/scripts/lib/operation-request-rules"),
  ...require("../../skills/debug-board-server/scripts/lib/operation-plans"),
};
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");
const { placeAnswer } = require("../../skills/debug-board-server/scripts/lib/answer-placement");

// @purity pure
function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 5, isDeleted: false, x: 0, y: 0, width: 100, height: 50, updated: 1, ...extra };
}

// @purity pure
function board(list) {
  return new Map(list.map((element) => [element.id, element]));
}

// @purity pure
function errorOf(action) {
  try {
    action();
  } catch (error) {
    return { code: error.code, status: error.status, ...(error.details || {}) };
  }
  return null;
}

const MAX_TEXT_CHARS = 2000;

// Spec: FR-088, FR-460, IMPS-84
test("parsedDrawRequest takes the example of 5.10.1 and lists the Board targets", () => {
  const list = [
    { id: "pc", type: "rectangle", x: 0, y: 0, width: 140, height: 70, label: { text: "PC" } },
    { id: "router", type: "diamond", x: 240, y: -10, width: 120, height: 90, label: { text: "Router" } },
    { id: "a1", type: "arrow", x: 140, y: 35, points: [[0, 0], [100, 0]], start: { id: "pc" }, end: { id: "router" } },
    { id: "a2", type: "arrow", x: 360, y: 35, start: { id: "router" }, end: { id: "p1" }, label: { text: "LAN" } },
    { type: "text", x: 0, y: 200, text: "note", fontSize: 24, fontFamily: 5, textAlign: "left" },
  ];
  const checked = ops.parsedDrawRequest({ elements: list, at: { x: 200, y: 300 } }, board([elementOf("p1")]), MAX_TEXT_CHARS);
  assert.equal(checked.skeletons, list);
  assert.deepEqual(checked.at, { x: 200, y: 300 });
  assert.deepEqual(checked.boardTargets, ["p1"]);
});

const PLAIN_RECTANGLE_SKELETON = Object.freeze({ type: "rectangle", x: 0, y: 0 });

// Spec: FR-088, IMPS-88
test("given an empty list or more than 500 Skeletons, parsedDrawRequest refuses with InvalidElements on elements", () => {
  const empty = new Map();
  const box = PLAIN_RECTANGLE_SKELETON;
  assert.deepEqual(errorOf(() => ops.parsedDrawRequest({ elements: [] }, empty, MAX_TEXT_CHARS)), { code: "InvalidElements", status: 400, index: null, field: "elements" });
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: new Array(501).fill(box) }, empty, MAX_TEXT_CHARS)).field, "elements");
});

// Spec: FR-088, IMPS-88, NFR-29
test("given a type that a Skeleton may not have, parsedDrawRequest refuses with InvalidElements on type", () => {
  const empty = new Map();
  assert.deepEqual(errorOf(() => ops.parsedDrawRequest({ elements: [{ type: "embeddable", x: 0, y: 0 }] }, empty, MAX_TEXT_CHARS)),
    { code: "InvalidElements", status: 400, index: 0, field: "type" });
  for (const type of ["image", "freedraw", "frame", "magicframe", "iframe", "star"]) {
    assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [{ type, x: 0, y: 0 }] }, empty, MAX_TEXT_CHARS)).field, "type", type);
  }
});

// Spec: FR-088, IMPS-88, NFR-29
test("given a field that a Skeleton may not have, parsedDrawRequest refuses with InvalidElements naming the index and the field", () => {
  const empty = new Map();
  const box = PLAIN_RECTANGLE_SKELETON;
  for (const field of ["link", "customData", "version", "versionNonce", "isDeleted", "boundElements", "containerId", "groupIds", "frameId", "foo"]) {
    assert.deepEqual(errorOf(() => ops.parsedDrawRequest({ elements: [box, { ...box, [field]: 1 }] }, empty, MAX_TEXT_CHARS)),
      { code: "InvalidElements", status: 400, index: 1, field }, field);
  }
});

// Spec: FR-088, IMPS-88
test("given a value that breaks the rule of its field, parsedDrawRequest refuses with InvalidElements naming the field", () => {
  const empty = new Map();
  const box = PLAIN_RECTANGLE_SKELETON;
  const badSkeletons = [
    [{ ...box, x: 100001 }, "x"],
    [{ type: "rectangle", y: 0 }, "x"],
    [{ ...box, width: -1 }, "width"],
    [{ ...box, angle: 7 }, "angle"],
    [{ ...box, strokeColor: "red" }, "strokeColor"],
    [{ ...box, backgroundColor: "#12345" }, "backgroundColor"],
    [{ ...box, fillStyle: "dots" }, "fillStyle"],
    [{ ...box, strokeWidth: 20 }, "strokeWidth"],
    [{ ...box, strokeStyle: "wavy" }, "strokeStyle"],
    [{ ...box, roughness: 3 }, "roughness"],
    [{ ...box, opacity: 50.5 }, "opacity"],
    [{ ...box, label: { text: " " } }, "label"],
    [{ ...box, label: { text: "a", link: "x" } }, "label"],
    [{ ...box, text: "a" }, "text"],
    [{ ...box, id: "bad id" }, "id"],
    [{ type: "text", x: 0, y: 0 }, "text"],
    [{ type: "text", x: 0, y: 0, text: "x".repeat(MAX_TEXT_CHARS + 1) }, "text"],
    [{ type: "text", x: 0, y: 0, text: "a", fontSize: 7 }, "fontSize"],
    [{ type: "text", x: 0, y: 0, text: "a", fontFamily: 4 }, "fontFamily"],
    [{ type: "text", x: 0, y: 0, text: "a", verticalAlign: "up" }, "verticalAlign"],
    [{ type: "text", x: 0, y: 0, text: "a", strokeWidth: 2 }, "strokeWidth"],
    [{ type: "text", x: 0, y: 0, text: "a", width: 2 }, "width"],
    [{ type: "line", x: 0, y: 0, points: [[0, 0]] }, "points"],
    [{ type: "line", x: 0, y: 0, start: { id: "a" } }, "start"],
    [{ type: "arrow", x: 0, y: 0, endArrowhead: "star" }, "endArrowhead"],
    [{ type: "arrow", x: 0, y: 0, angle: 1 }, "angle"],
  ];
  for (const [skeleton, field] of badSkeletons) {
    assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [skeleton] }, empty, MAX_TEXT_CHARS)).field, field, JSON.stringify(skeleton));
  }
});

// Spec: FR-1005
test("given an at that is not two numbers, parsedDrawRequest refuses with InvalidAt", () => {
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [PLAIN_RECTANGLE_SKELETON], at: { x: 1 } }, new Map(), MAX_TEXT_CHARS)).code, "InvalidAt");
});

const WEB_SKELETON = Object.freeze({ id: "web", type: "rectangle", x: 0, y: 0 });

// Spec: FR-088, IMPS-88
test("given one id twice in the list, parsedDrawRequest refuses with InvalidElements on id", () => {
  const box = WEB_SKELETON;
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [box, box] }, new Map(), MAX_TEXT_CHARS)).field, "id");
});

// Spec: FR-929, IMPS-88
test("given an id of a live Item of the Board, parsedDrawRequest refuses with DuplicateId", () => {
  assert.deepEqual(errorOf(() => ops.parsedDrawRequest({ elements: [WEB_SKELETON] }, board([elementOf("web")]), MAX_TEXT_CHARS)), { code: "DuplicateId", status: 409, ids: ["web"] });
});

// Spec: FR-930
test("given the id of a deleted Element, parsedDrawRequest takes it and tells the version of the deleted Element", () => {
  const box = WEB_SKELETON;
  // Why: A deleted Element does not hold its id; the reply tells its version (R-184).
  assert.deepEqual(ops.parsedDrawRequest({ elements: [box] }, board([elementOf("web", { isDeleted: true, version: 4 })]), MAX_TEXT_CHARS).reused, { web: 4 });
  assert.deepEqual(ops.parsedDrawRequest({ elements: [box] }, new Map(), MAX_TEXT_CHARS).reused, {});
});

// Spec: FR-088, FR-460
test("parsedDrawRequest binds an arrow end only to a live shape, text, or image, and refuses every other end", () => {
  const arrow = (end) => ({ type: "arrow", x: 0, y: 0, end: { id: end } });
  const onBoard = board([elementOf("line1", { type: "line" }), elementOf("gone", { isDeleted: true }), elementOf("pic", { type: "image" }), elementOf("t", { type: "text" })]);
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [arrow("nope")] }, onBoard, MAX_TEXT_CHARS)).field, "end");
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [arrow("line1")] }, onBoard, MAX_TEXT_CHARS)).field, "end");
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [arrow("gone")] }, onBoard, MAX_TEXT_CHARS)).field, "end");
  assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [{ id: "l", type: "line", x: 0, y: 0 }, arrow("l")] }, onBoard, MAX_TEXT_CHARS)).field, "end");
  assert.deepEqual(ops.parsedDrawRequest({ elements: [arrow("pic"), arrow("t")] }, onBoard, MAX_TEXT_CHARS).boardTargets, ["pic", "t"]);
});

// Spec: IMPS-102, FR-931
test("parsedMermaidRequest takes 1 to 20000 characters that are not blank", () => {
  assert.deepEqual(ops.parsedMermaidRequest({ source: "graph LR; A-->B" }), { source: "graph LR; A-->B", at: null, kind: "flowchart" });
  for (const source of [undefined, "", "   ", "x".repeat(20001), 5]) {
    assert.equal(errorOf(() => ops.parsedMermaidRequest({ source })).code, "InvalidSource");
  }
  const long = `graph LR\n%%${"x".repeat(19989)}`;
  assert.equal(ops.parsedMermaidRequest({ source: long }).source.length, long.length);
});

// Spec: IMPS-104, FR-093a
test("parsedMermaidRequest lets through the 6 diagram types", () => {
  const sources = [
    "graph LR; A[Client] --> B[Server]",
    "flowchart TD\n  A --> B",
    "sequenceDiagram\n  Alice->>Bob: Hello",
    "classDiagram\n  Animal <|-- Dog\n  Animal : +name",
    "stateDiagram\n  [*] --> Idle",
    "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy",
    "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
    "pie title Pets\n  \"Dogs\" : 3",
    "%% a comment first\n\ngraph LR\n  A --> B",
  ];
  for (const source of sources) assert.equal(ops.parsedMermaidRequest({ source }).source, source);
});

// Spec: IMPS-104, FR-093a
test("given a style, link, or config word, parsedMermaidRequest refuses the source with InvalidSource", () => {
  const sources = {
    "%%{": "%%{init: {\"theme\": \"dark\"}}%%\ngraph LR\n  A --> B",
    "%%{ later": "graph LR\n  A --> B\n  %%{init: {}}%%",
    classDef: "stateDiagram-v2\n  classDef bad fill:#f00\n  [*] --> A",
    class: "graph LR\n  A --> B\n  class A bad",
    style: "graph LR; A --> B; style A fill:#f00",
    linkStyle: "graph LR\n  A --> B\n  linkStyle 0 stroke:#f00",
    click: "graph LR\n  A --> B\n  click A \"https://example.com\"",
    "upper case": "graph LR\n  A --> B\n  STYLE A fill:#f00",
    ":::": "graph LR\n  A:::foo --> B",
    "class :::": "classDiagram\n  class Animal:::foo",
    cssClass: "classDiagram\n  Animal <|-- Dog\n  cssClass \"Animal\" foo",
    "style after }": "stateDiagram-v2\n  state X {\n    [*] --> A } style A fill:red",
    "classDef after {": "stateDiagram-v2\n  state X { classDef bad fill:#f00\n  }",
  };
  for (const [name, source] of Object.entries(sources)) {
    assert.equal(errorOf(() => ops.parsedMermaidRequest({ source })).code, "InvalidSource", name);
  }
});

// Spec: IMPS-104, FR-093a
test("given a diagram type outside the 6, parsedMermaidRequest refuses the source with InvalidSource", () => {
  const sources = [
    "gantt\n  title Plan", "journey\n  title Day", "mindmap\n  root", "---\ntitle: x\n---\ngraph LR; A-->B",
    "A --> B", "%% only a comment",
  ];
  for (const source of sources) {
    assert.equal(errorOf(() => ops.parsedMermaidRequest({ source })).code, "InvalidSource", source);
  }
});

// Why: parsedEditRequest on a Board with a shape "web" and its label, a text "t1", a plain shape, and an arrow.
// @purity pure
function checkEditOnMixedBoard(changes, busy = new Set()) {
  const onBoard = board([
    elementOf("web"), elementOf("lbl", { type: "text", containerId: "web", text: "Web" }), elementOf("t1", { type: "text", text: "hi" }),
    elementOf("plain"), elementOf("arr", { type: "arrow" }),
    elementOf("line", { type: "line", points: [[0, 0], [20, 0]] }),
  ]);
  return ops.parsedEditRequest({ changes }, onBoard, busy, MAX_TEXT_CHARS);
}

// Spec: IMPS-120, FR-486
test("parsedEditRequest takes a valid change of a shape with a label and of a text", () => {
  const check = checkEditOnMixedBoard;
  assert.equal(check([{ id: "web", backgroundColor: "#ffc9c9", text: "Web server" }]).length, 1);
  assert.equal(check([{ id: "t1", text: "new", fontSize: 30 }]).length, 1);
});

// Spec: FR-1286
test("an explicit elbow routing choice is accepted only on an arrow edit with points", () => {
  const points = [[0, 0], [20, 0], [20, 10]];
  const change = { id: "arr", points, elbowed: true };
  assert.deepEqual(checkEditOnMixedBoard([change]), [change]);
  assert.equal(errorOf(() => checkEditOnMixedBoard([{ id: "arr", elbowed: true }])).field, "elbowed");
  const lineChange = { id: "line", points };
  assert.deepEqual(checkEditOnMixedBoard([lineChange]), [lineChange]);
  assert.equal(errorOf(() => checkEditOnMixedBoard([{ ...lineChange, elbowed: true }])).field, "elbowed");
});

// Spec: IMPS-123, FR-486
test("given an empty list, more than 200 Changes, a Change with no field, or one id twice, parsedEditRequest refuses with InvalidChanges", () => {
  const check = checkEditOnMixedBoard;
  assert.equal(errorOf(() => check([])).field, "changes");
  assert.equal(errorOf(() => check(new Array(201).fill({ id: "web", x: 1 }))).field, "changes");
  assert.equal(errorOf(() => check([{ id: "web" }])).code, "InvalidChanges");
  assert.equal(errorOf(() => check([{ id: "web", x: 1 }, { id: "web", y: 1 }])).field, "id");
});

// Spec: IMPS-123, FR-486
test("given a field that a Change may not have or a bad value, parsedEditRequest refuses with InvalidChanges naming the field", () => {
  const check = checkEditOnMixedBoard;
  assert.deepEqual(errorOf(() => check([{ id: "web", x: 1, deltaXPx: 1 }])), { code: "InvalidChanges", status: 400, index: 0, field: "deltaXPx" });
  for (const field of ["type", "link", "customData", "points", "startBinding", "boundElements"]) {
    assert.equal(errorOf(() => check([{ id: "web", [field]: 1 }])).field, field);
  }
  assert.equal(errorOf(() => check([{ id: "web", width: 0 }])).field, "width");
});

// Spec: IMPS-124, FR-487
test("given ids that are not on the Board, parsedEditRequest refuses with UnknownItem naming them", () => {
  assert.deepEqual(errorOf(() => checkEditOnMixedBoard([{ id: "nope", x: 1 }, { id: "gone", x: 1 }])), { code: "UnknownItem", status: 409, ids: ["nope", "gone"] });
});

// Spec: IMPS-123, FR-486
test("given a field that the type of the Item does not have, parsedEditRequest refuses with InvalidChanges naming the field", () => {
  const check = checkEditOnMixedBoard;
  assert.equal(errorOf(() => check([{ id: "t1", width: 10 }])).field, "width");
  assert.equal(errorOf(() => check([{ id: "plain", text: "x" }])).field, "text");
  assert.equal(errorOf(() => check([{ id: "t1", strokeWidth: 2 }])).field, "strokeWidth");
  assert.equal(errorOf(() => check([{ id: "arr", fillStyle: "solid" }])).field, "fillStyle");
});

// Spec: IMPS-125, FR-488
test("given a Person typing in a listed Item or in its label, parsedEditRequest refuses with ItemBusy", () => {
  const check = checkEditOnMixedBoard;
  assert.deepEqual(errorOf(() => check([{ id: "t1", text: "x" }], new Set(["t1"]))), { code: "ItemBusy", status: 409, ids: ["t1"] });
  // Why: Typing in the label makes the shape busy too.
  assert.equal(errorOf(() => check([{ id: "web", x: 5 }], new Set(["lbl"]))).code, "ItemBusy");
});

// Spec: IMPS-135, FR-100
test("parsedDeleteRequest takes ids (each once) or deletesAllItems", () => {
  assert.deepEqual(ops.parsedDeleteRequest({ ids: ["a", "a", "b"] }), { ids: ["a", "b"], figure: null, deletesAllItems: false, isDeletionPermitted: false });
  assert.deepEqual(ops.parsedDeleteRequest({ deletesAllItems: true, isDeletionPermitted: true }), { ids: null, figure: null, deletesAllItems: true, isDeletionPermitted: true });
});

// Spec: IMPS-135, FR-100
test("given neither ids nor deletesAllItems, both, or bad ids, parsedDeleteRequest refuses with InvalidIds", () => {
  for (const body of [{}, { ids: [] }, { ids: ["a"], deletesAllItems: true }, { ids: "a" }, { ids: [""] }, { ids: new Array(2001).fill("a") }]) {
    assert.equal(errorOf(() => ops.parsedDeleteRequest(body)).code, "InvalidIds", JSON.stringify(body).slice(0, 40));
  }
});

// Spec: SC-084, UC-15.OK, FR-100, IMPS-135, IMPS-136
test("SC-084: Delete two Items", () => {
  const onBoard = board([
    elementOf("web", { boundElements: [{ id: "lbl", type: "text" }, { id: "w2d", type: "arrow" }] }),
    elementOf("lbl", { type: "text", containerId: "web", text: "Web" }),
    elementOf("db", { boundElements: [{ id: "w2d", type: "arrow" }] }),
    elementOf("w2d", { type: "arrow", startBinding: { elementId: "web" }, endBinding: { elementId: "db" } }),
  ]);
  let nextNonce = 100;
  const plan = ops.planDelete(onBoard, { ids: ["web", "w2d"], deletesAllItems: false, isDeletionPermitted: false }, new Set(), 777, () => (nextNonce += 1));
  assert.deepEqual(plan.ids.sort(), ["lbl", "w2d", "web"]);
  assert.equal(plan.count, 2);
  const byId = new Map(plan.changed.map((element) => [element.id, element]));
  for (const id of ["web", "lbl", "w2d"]) {
    assert.equal(byId.get(id).isDeleted, true);
    assert.equal(byId.get(id).version, 2);
    assert.equal(byId.get(id).updated, 777);
  }
  assert.deepEqual(byId.get("db").boundElements, []);
  assert.equal(byId.get("db").version, 2);
  assert.notEqual(byId.get("db").versionNonce, 5);
});

// @purity pure
function thirtyItemBoard() {
  return board(Array.from({ length: 30 }, (_, index) => elementOf(`e${index}`)));
}

// @purity pure
function fixedNonce() {
  return 9;
}

// Spec: IMPS-139, FR-499
test("given an id that is not on the Board, planDelete refuses with UnknownItem", () => {
  assert.deepEqual(errorOf(() => ops.planDelete(thirtyItemBoard(), { ids: ["e1", "x"] }, new Set(), 1, fixedNonce)), { code: "UnknownItem", status: 409, ids: ["x"] });
});

// Spec: IMPS-140, FR-501
test("given a Person typing in a listed Item, planDelete refuses with ItemBusy", () => {
  assert.deepEqual(errorOf(() => ops.planDelete(thirtyItemBoard(), { ids: ["e1"] }, new Set(["e1"]), 1, fixedNonce)), { code: "ItemBusy", status: 409, ids: ["e1"] });
});

// Spec: SC-085, UC-15.RJ1, FR-101, IMPS-142
test("SC-085: Delete more than 20 Items", () => {
  assert.deepEqual(errorOf(() => ops.planDelete(thirtyItemBoard(), { deletesAllItems: true }, new Set(), 1, fixedNonce)), { code: "PermissionNeeded", status: 409, itemsToDeleteCount: 30 });
});

// Spec: FR-101, IMPS-142
test("given 20 Items, planDelete needs no permission, and given 21 Items it refuses with PermissionNeeded", () => {
  const many = thirtyItemBoard();
  const twenty = Array.from({ length: 20 }, (_, index) => `e${index}`);
  assert.equal(ops.planDelete(many, { ids: twenty }, new Set(), 1, fixedNonce).count, 20, "20 Items need no permission");
  assert.equal(errorOf(() => ops.planDelete(many, { ids: [...twenty, "e20"] }, new Set(), 1, fixedNonce)).itemsToDeleteCount, 21);
});

// Spec: IMPS-141, FR-503
test("given deletesAllItems with permission, planDelete leaves out the Item that a Person is typing in", () => {
  const all = ops.planDelete(thirtyItemBoard(), { deletesAllItems: true, isDeletionPermitted: true }, new Set(["e3"]), 1, fixedNonce);
  assert.equal(all.count, 29, "all leaves out the Item that a Person is typing in");
  assert.ok(!all.ids.includes("e3"));
});

// Why: An Operation that deleted "web" (now version 4) and added "new1", with the Snapshot of "web" before it.
// @purity pure
function undoOfDeleteAndAdd() {
  const now = board([elementOf("web", { version: 4, isDeleted: true }), elementOf("new1", { version: 1 })]);
  const snapshot = board([elementOf("web", { version: 3, x: 10 })]);
  const changed = [{ id: "web", version: 4 }, { id: "new1", version: 1 }];
  return { now, snapshot, changed };
}

// Spec: IMPS-145, FR-511
test("undoConflicts names only the Elements that changed after the Operation", () => {
  const { now, changed } = undoOfDeleteAndAdd();
  assert.deepEqual(ops.undoConflicts(changed, now), []);
  assert.deepEqual(ops.undoConflicts(changed, board([elementOf("web", { version: 6 }), elementOf("new1")])), ["web"]);
});

// Spec: IMPS-145, FR-103
test("planUndo restores the Snapshot state of a changed Element with a higher version", () => {
  const { now, snapshot, changed } = undoOfDeleteAndAdd();
  const { restored, restoredCount } = ops.planUndo(changed, snapshot, now, 50, () => 1);
  const byId = new Map(restored.map((element) => [element.id, element]));
  assert.deepEqual([byId.get("web").isDeleted, byId.get("web").version, byId.get("web").x, byId.get("web").updated], [false, 5, 10, 1]);
  assert.equal(restoredCount, 2);
});

// Spec: IMPS-145, FR-103
test("planUndo makes an Element that the Operation added a deleted Element with a higher version", () => {
  const { now, snapshot, changed } = undoOfDeleteAndAdd();
  const { restored } = ops.planUndo(changed, snapshot, now, 50, () => 1);
  const byId = new Map(restored.map((element) => [element.id, element]));
  assert.deepEqual([byId.get("new1").isDeleted, byId.get("new1").version, byId.get("new1").updated], [true, 2, 50]);
});

// Spec: IMPS-148
test("planUndo counts a label alone, and not again when its shape comes back too", () => {
  const shape = elementOf("box");
  const label = elementOf("lbl", { type: "text", containerId: "box", text: "new", version: 2 });
  const snapshot = board([shape, { ...label, text: "old", version: 1 }]);
  const now = board([shape, label]);
  assert.equal(ops.planUndo([{ id: "lbl", version: 2 }], snapshot, now, 50, () => 1).restoredCount, 1);
  const both = [{ id: "lbl", version: 2 }, { id: "box", version: 1 }];
  assert.equal(ops.planUndo(both, snapshot, now, 50, () => 1).restoredCount, 1);
});

// Spec: IMPS-692, FR-1131, FR-1132
test("planUndo names the Items that came back and counts the labels that came back with their shapes", () => {
  const shape = elementOf("box", { version: 2, isDeleted: true });
  const label = elementOf("lbl", { type: "text", containerId: "box", text: "hi", version: 2, isDeleted: true });
  const added = elementOf("new1", { version: 1 });
  const snapshot = board([{ ...shape, version: 1, isDeleted: false }, { ...label, version: 1, isDeleted: false }]);
  const now = board([shape, label, added]);
  const changed = [{ id: "box", version: 2 }, { id: "lbl", version: 2 }, { id: "new1", version: 1 }];
  const plan = ops.planUndo(changed, snapshot, now, 50, () => 1);
  assert.deepEqual([plan.restoredIds, plan.labelCount], [["box"], 1]);
});

// Spec: IMPS-145, FR-103, FR-030
test("after undo of a deletion, the Answer goes below the newest Message, not an old one", () => {
  const before = board([
    elementOf("old", { type: "text", text: "first", x: 100, y: 100, height: 25, updated: 5 }),
    elementOf("last", { type: "text", text: "undo that", x: 400, y: 900, height: 25, updated: 9 }),
  ]);
  const plan = ops.planDelete(before, { ids: [], deletesAllItems: true, isDeletionPermitted: true }, new Set(), 50, () => 1);
  const afterDelete = new Map([...before, ...plan.changed.map((element) => [element.id, element])]);
  const changed = plan.changed.map((element) => ({ id: element.id, version: element.version }));
  const { restored } = ops.planUndo(changed, before, afterDelete, 60, () => 2);
  const afterUndo = toItems(new Map([...afterDelete, ...restored.map((element) => [element.id, element])]));
  assert.deepEqual(placeAnswer(afterUndo, new Set(), 12, 170), { x: 230, y: 937 });
});

// Spec: IMPS-90, FR-089
test("given at, chooseOrigin takes at, rounded", () => {
  assert.deepEqual(ops.chooseOrigin([], { x: 200.4, y: 300 }, new Set(), 170), { x: 200, y: 300 });
});

// Spec: IMPS-90, FR-089
test("given an empty Board and no at, chooseOrigin takes (100, 100)", () => {
  assert.deepEqual(ops.chooseOrigin([], null, new Set(), 170), { x: 100, y: 100 });
});

// Spec: IMPS-90, FR-089
test("given Items and no at, chooseOrigin goes below the lowest Item at the x of an Answer", () => {
  const items = toItems(board([
    elementOf("m1", { type: "text", text: "hi", x: 100, y: 100, height: 25, updated: 5 }),
    elementOf("low", { x: 600, y: 400, height: 60, updated: 1 }),
  ]));
  assert.deepEqual(ops.chooseOrigin(items, null, new Set(), 170), { x: -70, y: 500 });
});

// Spec: FR-532
test("boxOf counts the points of arrows", () => {
  assert.deepEqual(ops.boxOf([elementOf("a", { x: 10, y: 20, width: 100, height: 50 }), { x: 0, y: 100, points: [[0, 0], [-20, 30]] }]),
    { x: -20, y: 20, width: 130, height: 110 });
});

// Why: A draw result with a new arrow to the Person's shape "p1", the bound "p1", and a moved "other".
// @purity pure
function drawResultOnPersonShape() {
  const onBoard = board([elementOf("p1", { customData: undefined }), elementOf("other")]);
  const result = [
    elementOf("w2d", { type: "arrow", link: "https://x.example", endBinding: { elementId: "p1" } }),
    elementOf("p1", { version: 2, boundElements: [{ id: "w2d", type: "arrow" }] }),
    elementOf("other", { version: 2, x: 999 }),
  ];
  return ops.filterDrawResult(result, onBoard, ["p1"], false);
}

// Spec: IMPS-101, NFR-28
test("filterDrawResult marks each new Element as a Claude Item and takes away its link", () => {
  const { added } = drawResultOnPersonShape();
  assert.deepEqual(added.map((element) => [element.id, element.customData.grwbKind, element.link]), [["w2d", "claudeItem", null]]);
});

// Spec: IMPS-101, FR-460
test("filterDrawResult keeps a Board target of the Person with no mark", () => {
  const { targets } = drawResultOnPersonShape();
  assert.deepEqual(targets.map((element) => [element.id, element.customData]), [["p1", undefined]], "the Person's shape keeps no mark");
});

// Spec: IMPS-101, NFR-29
test("given an image in a draw result, or a type that no result may have, or no Element, filterDrawResult refuses with JobFailed", () => {
  const onBoard = board([elementOf("p1", { customData: undefined }), elementOf("other")]);
  assert.equal(errorOf(() => ops.filterDrawResult([elementOf("img", { type: "image" })], onBoard, [], false)).code, "JobFailed");
  assert.equal(errorOf(() => ops.filterDrawResult([elementOf("f", { type: "embeddable" })], onBoard, [], true)).code, "JobFailed");
  assert.equal(errorOf(() => ops.filterDrawResult([elementOf("f", { type: "spaceship" })], onBoard, [], true)).code, "JobFailed");
  assert.equal(errorOf(() => ops.filterDrawResult([], onBoard, [], false)).code, "JobFailed");
});

// Spec: IMPS-101
test("filterDrawResult takes an image in a mermaid result", () => {
  const onBoard = board([elementOf("p1", { customData: undefined }), elementOf("other")]);
  assert.equal(ops.filterDrawResult([elementOf("img", { type: "image" })], onBoard, [], true).added.length, 1, "mermaid may add an image");
});

// Spec: IMPS-99, IMPS-100
test("filterDrawResult takes the id of a deleted Element only above the version of the deleted Element", () => {
  // Why: The id of a deleted Element: added only above the tombstone's version (R-184).
  const gone = new Map([["g", elementOf("g", { isDeleted: true, version: 3 })]]);
  assert.equal(ops.filterDrawResult([elementOf("g", { version: 4 })], gone, [], false).added.length, 1);
  assert.equal(errorOf(() => ops.filterDrawResult([elementOf("g", { version: 3 })], gone, [], false)).code, "JobFailed");
});

// Spec: FR-629
test("given more than 5000 Elements in a draw result, filterDrawResult refuses with JobFailed", () => {
  const onBoard = board([elementOf("p1", { customData: undefined }), elementOf("other")]);
  assert.equal(errorOf(() => ops.filterDrawResult(new Array(5001).fill(elementOf("a")), onBoard, [], false)).code, "JobFailed");
});

// Why: The Board of SC-082 ("db" with a label and the arrow "w2d", and "web"), and an edit result of all of them and a new one.
// @purity pure
function editResultOfLinkedShapes() {
  const onBoard = board([
    elementOf("db", { customData: { grwbKind: "claudeItem" }, boundElements: [{ id: "w2d", type: "arrow" }] }),
    elementOf("lbl", { type: "text", containerId: "db" }),
    elementOf("w2d", { type: "arrow", endBinding: { elementId: "db" } }),
    elementOf("web"),
  ]);
  const types = { lbl: "text", w2d: "arrow" };
  const result = ["db", "lbl", "w2d", "web", "new"].map((id) => elementOf(id, { type: types[id] || "rectangle", version: 2, customData: { grwbKind: "answer" } }));
  return { onBoard, taken: ops.filterEditResult(result, onBoard, ["db"]) };
}

// Spec: SC-082, UC-14.OK, FR-099, IMPS-132, IMPS-133
test("SC-082: A moved shape keeps the arrow of the shape", () => {
  const { taken } = editResultOfLinkedShapes();
  assert.deepEqual(taken.map((element) => element.id), ["db", "lbl", "w2d"]);
});

// Spec: IMPS-134, FR-495
test("filterEditResult keeps the marks of the Items as they were", () => {
  const { taken } = editResultOfLinkedShapes();
  assert.deepEqual(taken.map((element) => element.customData && element.customData.grwbKind), ["claudeItem", undefined, undefined]);
});

// Spec: IMPS-132, FR-099
test("given a result that changes the type of an Item, filterEditResult takes nothing", () => {
  const { onBoard } = editResultOfLinkedShapes();
  assert.deepEqual(ops.filterEditResult([elementOf("db", { type: "ellipse", version: 2 })], onBoard, ["db"]), [], "an edit keeps the type of an Item");
});

// Spec: SCN-697, FR-263
test("parsedDrawRequest takes filled and outline diamond heads at either end, elbowed on an arrow, and roundness", () => {
  const allowed = [
    { type: "arrow", x: 0, y: 0, startArrowhead: "diamond_outline", endArrowhead: "triangle_outline", elbowed: true },
    { type: "arrow", x: 0, y: 0, startArrowhead: "diamond", endArrowhead: "diamond_outline" },
    { type: "line", x: 0, y: 0, startArrowhead: "diamond_outline", endArrowhead: "diamond", roundness: { type: 2 } },
    { type: "rectangle", x: 0, y: 0, roundness: { type: 3 } },
    { type: "diamond", x: 0, y: 0, roundness: null },
  ];
  const { skeletons } = ops.parsedDrawRequest({ elements: allowed }, new Map(), MAX_TEXT_CHARS);
  assert.equal(skeletons.length, 5);
  assert.deepEqual(skeletons.slice(1, 3).map((skeleton) => [skeleton.startArrowhead, skeleton.endArrowhead]),
    [["diamond", "diamond_outline"], ["diamond_outline", "diamond"]]);
});

// Spec: FR-263, FR-088
test("given elbowed off an arrow, a roundness of another form, or an unknown head, parsedDrawRequest refuses with InvalidElements", () => {
  for (const [skeleton, field] of [
    [{ type: "line", x: 0, y: 0, elbowed: true }, "elbowed"],
    [{ type: "arrow", x: 0, y: 0, elbowed: "yes" }, "elbowed"],
    [{ type: "text", x: 0, y: 0, text: "t", roundness: null }, "roundness"],
    [{ type: "rectangle", x: 0, y: 0, roundness: { type: 1 } }, "roundness"],
    [{ type: "rectangle", x: 0, y: 0, roundness: { type: 3, value: 8 } }, "roundness"],
    [{ type: "arrow", x: 0, y: 0, endArrowhead: "diamond_filled" }, "endArrowhead"],
  ]) {
    assert.equal(errorOf(() => ops.parsedDrawRequest({ elements: [skeleton] }, new Map(), MAX_TEXT_CHARS)).field, field, JSON.stringify(skeleton));
  }
});

// Spec: IMPS-236
test("parsedMermaidRequest and mermaidKindOf give the kind of the figure from the first word", () => {
  const kinds = {
    "graph TD\nA-->B": "flowchart", "flowchart LR\nA-->B": "flowchart", "sequenceDiagram\nA->>B: x": "sequence",
    "classDiagram\nA <|-- B": "class", "stateDiagram-v2\n[*] --> A": "state", "stateDiagram\n[*] --> A": "state",
    "erDiagram\nA ||--o{ B : x": "er", "pie\n\"a\" : 1": null, "%% note\n\nflowchart TD\nA-->B": "flowchart",
  };
  for (const [source, kind] of Object.entries(kinds)) assert.equal(ops.parsedMermaidRequest({ source }).kind, kind, source);
  assert.equal(ops.mermaidKindOf("---\ntitle: x\n---\nclassDiagram-v2\nA <|-- B"), "class", "after front matter");
  assert.equal(ops.mermaidKindOf("gantt\ntitle x"), null);
  assert.equal(ops.mermaidKindOf(""), null);
});

// @purity pure
function checkEditOnLineArrowAndBox(changes) {
  const onBoard = board([elementOf("ln", { type: "line" }), elementOf("ar", { type: "arrow" }), elementOf("bx")]);
  return ops.parsedEditRequest({ changes }, onBoard, new Set(), MAX_TEXT_CHARS);
}

// Spec: FR-265
test("parsedEditRequest takes points on a line or an arrow, by the rule of 5.10.1", () => {
  const check = checkEditOnLineArrowAndBox;
  assert.equal(check([{ id: "ln", points: [[0, 0], [10, 20], [30, 0]] }]).length, 1);
  assert.equal(check([{ id: "ar", points: [[0, 0], [100000, -100000]] }]).length, 1);
});

// Spec: FR-265, FR-486
test("given points on a shape or points that break the rule of 5.10.1, parsedEditRequest refuses with InvalidChanges on points", () => {
  const check = checkEditOnLineArrowAndBox;
  assert.equal(errorOf(() => check([{ id: "bx", points: [[0, 0], [1, 1]] }])).field, "points");
  for (const points of [[[0, 0]], new Array(101).fill([0, 0]), [[0, 0], [0, 100001]], [[0, 0], [1]], "x"]) {
    assert.equal(errorOf(() => check([{ id: "ln", points }])).field, "points", JSON.stringify(points).slice(0, 30));
  }
});

// @purity pure
function checkEditOnLabeledShapeAndFreeText(changes) {
  const onBoard = board([elementOf("web"), elementOf("lbl", { type: "text", containerId: "web", text: "Web" }), elementOf("free", { type: "text", text: "x" })]);
  return ops.parsedEditRequest({ changes }, onBoard, new Set(), MAX_TEXT_CHARS);
}

// Spec: IMPS-123, FR-486
test("given a move of the label of a shape alone, parsedEditRequest refuses with InvalidChanges naming the shape to move", () => {
  const check = checkEditOnLabeledShapeAndFreeText;
  for (const field of ["deltaXPx", "deltaYPx", "x", "y"]) {
    assert.deepEqual(errorOf(() => check([{ id: "lbl", [field]: 10 }])), { code: "InvalidChanges", status: 400, index: 0, field, container: "web" });
  }
});

// Spec: IMPS-123, FR-486
test("parsedEditRequest takes a new text and color of a label", () => {
  assert.equal(checkEditOnLabeledShapeAndFreeText([{ id: "lbl", text: "Web 2", strokeColor: "#e03131" }]).length, 1, "a label still takes its text and color");
});

// Spec: IMPS-123, FR-486
test("parsedEditRequest takes a move of a free text", () => {
  assert.equal(checkEditOnLabeledShapeAndFreeText([{ id: "free", deltaXPx: 10 }]).length, 1, "a free text moves");
});

// @purity pure
function checkEditOnLabeledShape(changes) {
  const onBoard = board([elementOf("web"), elementOf("lbl", { type: "text", containerId: "web", text: "Web" })]);
  return ops.parsedEditRequest({ changes }, onBoard, new Set(), MAX_TEXT_CHARS);
}

// Spec: FR-1129, IMPS-699
test("parsedEditRequest takes a label moved by the same deltaXPx and deltaYPx as its shape, and drops the move of the label", () => {
  const check = checkEditOnLabeledShape;
  assert.deepEqual(check([{ id: "web", deltaXPx: 10, deltaYPx: -5 }, { id: "lbl", deltaXPx: 10, deltaYPx: -5 }]), [{ id: "web", deltaXPx: 10, deltaYPx: -5 }]);
  assert.deepEqual(check([{ id: "web", deltaXPx: 10 }, { id: "lbl", deltaXPx: 10, strokeColor: "#e03131" }]),
    [{ id: "web", deltaXPx: 10 }, { id: "lbl", strokeColor: "#e03131" }], "the other fields of the label stay");
});

// Spec: FR-1129, IMPS-699, IMPS-123
test("given a label moved by another distance or by x and y, parsedEditRequest refuses with InvalidChanges naming the shape", () => {
  const check = checkEditOnLabeledShape;
  assert.equal(errorOf(() => check([{ id: "web", deltaXPx: 10 }, { id: "lbl", deltaXPx: 20 }])).container, "web", "another distance is refused");
  assert.equal(errorOf(() => check([{ id: "web", x: 10 }, { id: "lbl", x: 10 }])).container, "web", "x and y are refused");
});

// Why: A table of lines t1 with 2 x 2 cells, at (0, 0), 100 px a column and 50 px a row.
// @purity pure
function tableBoard(extra = []) {
  const list = [];
  for (let row = 0; row <= 2; row += 1) list.push(elementOf(`t1-h${row}`, { type: "line", y: row * 50, width: 200, height: 0, points: [[0, 0], [200, 0]] }));
  for (let column = 0; column <= 2; column += 1) list.push(elementOf(`t1-v${column}`, { type: "line", x: column * 100, width: 0, height: 100, points: [[0, 0], [0, 100]] }));
  list.push(elementOf("t1-r1c1", { type: "text", x: 20, y: 20, text: "a" }), elementOf("t1-r2c2", { type: "text", x: 120, y: 70, text: "b" }));
  return board([...list, ...extra]);
}

// Spec: IMPS-226, FR-618
test("parsedEditRequest replies ItemBusy to a cell text change while a Person types in any Item of the same table", () => {
  const onBoard = tableBoard([elementOf("typed", { type: "text", x: 130, y: 10, text: "new" }), elementOf("away", { type: "text", x: 900, y: 0, text: "x" })]);
  const check = (changes, busy) => ops.parsedEditRequest({ changes }, onBoard, new Set(busy), MAX_TEXT_CHARS);
  assert.deepEqual(errorOf(() => check([{ id: "t1-r1c1", text: "A" }], ["t1-r2c2"])), { code: "ItemBusy", status: 409, ids: ["t1-r1c1"] });
  assert.equal(errorOf(() => check([{ id: "t1-r1c1", text: "A" }], ["typed"])).code, "ItemBusy", "a new text inside the table");
  assert.equal(check([{ id: "t1-r1c1", text: "A" }], ["away"]).length, 1);
  assert.equal(check([{ id: "t1-r1c1", strokeColor: "#e03131" }], ["t1-r2c2"]).length, 1, "only a text change waits");
});

// Why: A Board with the figure fig-3 (a box with a label, an arrow, a free text) and an Item of no figure.
// @purity pure
function figureBoard() {
  const figureMark = { customData: { grwbKind: "claudeItem", grwbFigure: "fig-3" } };
  return board([
    elementOf("b1", figureMark), elementOf("b1l", { ...figureMark, type: "text", containerId: "b1", text: "B1" }),
    elementOf("ar", { ...figureMark, type: "arrow" }), elementOf("tx", { ...figureMark, type: "text", text: "note" }),
    elementOf("gone", { ...figureMark, isDeleted: true }), elementOf("person"),
  ]);
}

// Spec: FR-261, FR-627, FR-629
test("parsedEditRequest with figure gives one Change per Item, moves without the labels, and fills only shapes", () => {
  const changes = ops.parsedEditRequest({ figure: "fig-3", change: { deltaXPx: 10, strokeColor: "#e03131", backgroundColor: "#ffc9c9", fillStyle: "solid" } },
    figureBoard(), new Set(), MAX_TEXT_CHARS);
  assert.deepEqual(changes, [
    { id: "b1", deltaXPx: 10, strokeColor: "#e03131", backgroundColor: "#ffc9c9", fillStyle: "solid" },
    { id: "b1l", strokeColor: "#e03131" },
    { id: "ar", deltaXPx: 10, strokeColor: "#e03131", backgroundColor: "#ffc9c9" },
    { id: "tx", deltaXPx: 10, strokeColor: "#e03131" },
  ]);
});

// @purity pure
function figureEditErrorOf(body) {
  return errorOf(() => ops.parsedEditRequest(body, figureBoard(), new Set(), MAX_TEXT_CHARS));
}

// Spec: IMPS-234, FR-628
test("given a figure that no Item has, parsedEditRequest refuses with UnknownFigure", () => {
  assert.deepEqual(figureEditErrorOf({ figure: "fig-9", change: { deltaXPx: 1 } }), { code: "UnknownFigure", status: 409, figure: "fig-9" });
});

// Spec: FR-261, FR-629, FR-486
test("given a figure with a field outside the short form, no field, an empty figure, changes beside it, or a bad value, parsedEditRequest refuses naming the field", () => {
  const check = figureEditErrorOf;
  assert.equal(check({ figure: "fig-3", change: { text: "x" } }).field, "text");
  assert.equal(check({ figure: "fig-3", change: {} }).field, "change");
  assert.equal(check({ figure: "", change: { deltaXPx: 1 } }).field, "figure");
  assert.equal(check({ figure: "fig-3", change: { deltaXPx: 1 }, changes: [] }).field, "figure");
  assert.equal(check({ figure: "fig-3", change: { deltaXPx: "far" } }).field, "deltaXPx");
});

// Spec: FR-261, FR-629
test("given a figure with a move in the short form, parsedEditRequest takes it", () => {
  assert.equal(figureEditErrorOf({ figure: "fig-3", change: { deltaXPx: 1 } }), null);
});

// Spec: FR-944
test("parsedEditRequest with figure has no limit of 200 Changes", () => {
  const list = [];
  for (let index = 0; index < 300; index += 1) list.push(elementOf(`e${index}`, { customData: { grwbFigure: "fig-1" } }));
  assert.equal(ops.parsedEditRequest({ figure: "fig-1", change: { deltaYPx: 5 } }, board(list), new Set(), MAX_TEXT_CHARS).length, 300);
});

// Spec: FR-261
test("parsedDeleteRequest takes a figure", () => {
  assert.deepEqual(ops.parsedDeleteRequest({ figure: "fig-3" }), { ids: null, figure: "fig-3", deletesAllItems: false, isDeletionPermitted: false });
});

// Spec: FR-261
test("given an empty figure, or a figure beside ids or deletesAllItems, parsedDeleteRequest refuses with InvalidIds", () => {
  for (const body of [{ figure: "" }, { figure: "fig-3", ids: ["a"] }, { figure: "fig-3", deletesAllItems: true }, { figure: 3 }]) {
    assert.equal(errorOf(() => ops.parsedDeleteRequest(body)).code, "InvalidIds", JSON.stringify(body));
  }
});

// Spec: FR-261, FR-627
test("planDelete of a figure deletes the live Items of the figure with their labels, and counts a label with its shape", () => {
  const plan = ops.planDelete(figureBoard(), { figure: "fig-3", ids: null, deletesAllItems: false, isDeletionPermitted: false }, new Set(), 9, () => 1);
  assert.deepEqual(plan.ids.sort(), ["ar", "b1", "b1l", "tx"]);
  assert.equal(plan.count, 3, "a label counts with its shape");
});

// Spec: IMPS-234, FR-628
test("given a figure that no Item has, planDelete refuses with UnknownFigure", () => {
  assert.deepEqual(errorOf(() => ops.planDelete(figureBoard(), { figure: "fig-8" }, new Set(), 9, () => 1)),
    { code: "UnknownFigure", status: 409, figure: "fig-8" });
});

// Spec: FR-630
test("given a figure of 21 Items, planDelete needs isDeletionPermitted", () => {
  const many = board(Array.from({ length: 21 }, (_, index) => elementOf(`m${index}`, { customData: { grwbFigure: "fig-5" } })));
  assert.equal(errorOf(() => ops.planDelete(many, { figure: "fig-5" }, new Set(), 9, () => 1)).code, "PermissionNeeded");
  assert.equal(ops.planDelete(many, { figure: "fig-5", isDeletionPermitted: true }, new Set(), 9, () => 1).count, 21);
});

// Spec: IMPS-231, FR-627
test("figureIdsOf and itemsOfFigure read the figure ids of live Elements", () => {
  const onBoard = figureBoard();
  assert.deepEqual(ops.figureIdsOf([...onBoard.values(), elementOf("z", { customData: { grwbFigure: "fig-10" } })]), ["fig-10", "fig-3"]);
  assert.deepEqual(ops.itemsOfFigure(onBoard, "fig-3"), ["b1", "b1l", "ar", "tx"]);
  assert.deepEqual(ops.itemsOfFigure(new Map(), "fig-3"), []);
});

// Spec: IMPS-230, IMPS-232, IMPS-236
test("filterDrawResult stamps the figure id and the Mermaid kind, and replaces stamps that the Page sent", () => {
  const result = [elementOf("n1", { customData: { grwbFigure: "fig-99", grwbMermaidKind: "er", other: 1 } }), elementOf("n2")];
  const { added } = ops.filterDrawResult(result, new Map(), [], true, "fig-4", "flowchart");
  assert.deepEqual(added.map((element) => element.customData), [
    { other: 1, grwbKind: "claudeItem", grwbFigure: "fig-4", grwbMermaidKind: "flowchart" },
    { grwbKind: "claudeItem", grwbFigure: "fig-4", grwbMermaidKind: "flowchart" },
  ]);
  const plain = ops.filterDrawResult([elementOf("n3", { customData: { grwbFigure: "fig-99" } })], new Map(), [], false);
  assert.deepEqual(plain.added[0].customData, { grwbKind: "claudeItem" }, "no figure id given: no stamp");
  const noKind = ops.filterDrawResult([elementOf("n4")], new Map(), [], false, "fig-5");
  assert.deepEqual(noKind.added[0].customData, { grwbKind: "claudeItem", grwbFigure: "fig-5" });
});

// Spec: IMPS-141
test("planDelete with all deletes every Item except the ones that a Person is typing in", () => {
  const onBoard = board([elementOf("a"), elementOf("b"), elementOf("typed", { type: "text", text: "x" })]);
  const plan = ops.planDelete(onBoard, ops.parsedDeleteRequest({ deletesAllItems: true }), new Set(["typed"]), 1, () => 1);
  assert.deepEqual([...plan.ids].sort(), ["a", "b"]);
});

// Spec: IMPS-99, IMPS-100
test("filterDrawResult takes the ID of a deleted Element only with a higher version", () => {
  const onBoard = board([elementOf("web", { isDeleted: true, version: 4 })]);
  const result = (version) => errorOf(() => ops.filterDrawResult([elementOf("web", { version })], onBoard, [], false));
  assert.equal(result(5), null);
  for (const version of [3, 4]) {
    const { code, status } = result(version) || {};
    assert.deepEqual([code, status], ["JobFailed", 502], `version ${version}`);
  }
});

// Spec: FR-945
test("an edit result takes 5000 Elements and refuses 5001", () => {
  const list = (count) => Array.from({ length: count }, (_, index) => elementOf(`e${index}`));
  assert.equal(errorOf(() => ops.filterEditResult(list(5000), board(list(5000)), ["e0"])), null);
  assert.equal(errorOf(() => ops.filterEditResult(list(5001), board(list(5001)), ["e0"])).code, "JobFailed");
});

// Spec: FR-264
test("parsedMermaidRequest takes the style clean, and no style when none is given", () => {
  assert.equal(ops.parsedMermaidRequest({ source: "graph LR; A-->B", drawStyle: "clean" }).drawStyle, "clean");
  assert.equal("drawStyle" in ops.parsedMermaidRequest({ source: "graph LR; A-->B" }), false);
});

// Spec: IMPS-607
test("given a style other than clean, parsedMermaidRequest refuses with InvalidSource", () => {
  assert.equal(errorOf(() => ops.parsedMermaidRequest({ source: "graph LR; A-->B", drawStyle: "x" })).code, "InvalidSource");
});

// Spec: FR-1141, IMPS-697, R-307
test("parsedMermaidRequest takes the font handDrawn, normal, or code, and no font when none is given", () => {
  for (const font of ["handDrawn", "normal", "code"]) assert.equal(ops.parsedMermaidRequest({ source: "graph LR; A-->B", font }).font, font);
  assert.equal("font" in ops.parsedMermaidRequest({ source: "graph LR; A-->B" }), false);
});

// Spec: FR-1141, IMPS-697, R-307
test("given a font other than handDrawn, normal, or code, parsedMermaidRequest refuses with InvalidSource", () => {
  assert.equal(errorOf(() => ops.parsedMermaidRequest({ source: "graph LR; A-->B", font: "Nunito" })).code, "InvalidSource");
});

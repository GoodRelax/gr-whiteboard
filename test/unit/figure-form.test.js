"use strict";

// Summary: Unit tests of figure-form.js: the Mermaid form of 12 diagrams per kind, built as Board Elements in the shapes of spike S8.

const test = require("node:test");
const assert = require("node:assert/strict");
const { figureForm, formDifference, lifelineIdsOf, isFormKind } = require("../../skills/debug-board-server/scripts/lib/figure-form");
const { summarizeBoard } = require("../../skills/debug-board-server/scripts/lib/board-diff");

const FIGURE = "fig-1";

// Summary: figureMarkOf shall return the customData of a Claude Item of the figure FIGURE drawn as the given Mermaid kind.
// @purity pure
function figureMarkOf(kind) {
  return { grwbKind: "claudeItem", grwbFigure: FIGURE, grwbMermaidKind: kind };
}

// Summary: figureElementOf shall return an Element of the figure FIGURE with the given place, size, and kind.
// @purity pure
function figureElementOf(id, type, x, y, width, height, kind, extra = {}) {
  return { id, type, x, y, width, height, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
    strokeStyle: "solid", strokeWidth: 2, customData: figureMarkOf(kind), ...extra };
}

// Summary: boundLabelOf shall return the text Element bound to the given container.
// @purity pure
function boundLabelOf(containerId, text, x, y, kind, verticalAlign = "middle") {
  return figureElementOf(`L-${containerId}`, "text", x, y, 40, 20, kind, { text, containerId, verticalAlign });
}

// Why: A node is [id, text, type?]; type defaults to rectangle, and an empty text gives no label (a state
// circle, a fork, a choice). An edge is [from, to, label, startHead, endHead, strokeStyle?, strokeWidth?].
// The boxes go on a grid, and each edge is a bound arrow from the bottom of one box to the top of the other.
// @purity pure
function graphFigure(kind, nodes, edges, extras = []) {
  const elements = [];
  const boxes = new Map();
  nodes.forEach(([id, text, type = "rectangle"], index) => {
    const x = (index % 4) * 220;
    const y = Math.floor(index / 4) * 200;
    const fill = type === "ellipse" && text === "" ? { backgroundColor: "#000000", fillStyle: "solid" } : {};
    elements.push(figureElementOf(id, type, x, y, 120, 60, kind, fill));
    boxes.set(id, { x, y });
    if (text !== "") elements.push(boundLabelOf(id, text, x + 10, y + 20, kind, kind === "class" || kind === "er" ? "top" : "middle"));
  });
  edges.forEach(([from, to, text, startHead, endHead, style = "solid", width = 2], index) => {
    const fromBox = boxes.get(from);
    const toBox = boxes.get(to);
    const id = `e${index + 1}`;
    elements.push(figureElementOf(id, "arrow", fromBox.x + 60, fromBox.y + 60, 1, 1, kind, {
      points: [[0, 0], [toBox.x - fromBox.x, toBox.y - fromBox.y - 60]], startBinding: { elementId: from, focus: 0, gap: 1 },
      endBinding: { elementId: to, focus: 0, gap: 1 }, startArrowhead: startHead, endArrowhead: endHead,
      strokeStyle: style, strokeWidth: width,
    }));
    if (text) elements.push(boundLabelOf(id, text, fromBox.x + 60, fromBox.y + 100, kind));
  });
  extras.forEach((element) => elements.push({ ...element, customData: figureMarkOf(kind) }));
  return elements;
}

// Why: A sequence: an actor box at the top and the bottom of each lifeline (the converter draws both),
// a vertical solid lifeline, and free arrows top to bottom. A message is [from, to, text, head, dotted].
// @purity pure
function sequenceFigure(participants, messages, extras = []) {
  const kind = "sequence";
  const elements = [];
  const centers = new Map();
  const height = 120 + messages.length * 60;
  participants.forEach(([key, name], index) => {
    const x = index * 200;
    centers.set(key, x + 75);
    for (const [suffix, y] of [["top", 0], ["bottom", 65 + height]]) {
      elements.push(figureElementOf(`${key}-${suffix}`, "rectangle", x, y, 150, 65, kind, { backgroundColor: "#eaeaea", fillStyle: "solid" }));
      elements.push(boundLabelOf(`${key}-${suffix}`, name, x + 60, y + 20, kind));
    }
    elements.push(figureElementOf(`${key}-life`, "line", x + 75, 65, 0, height, kind, { strokeWidth: 1, points: [[0, 0], [0, height]] }));
  });
  messages.forEach(([from, to, text, head, dotted], index) => {
    const x = centers.get(from);
    const dx = centers.get(to) - x;
    const id = `m${index + 1}`;
    const points = dx === 0 ? [[0, 0], [40, 0], [40, 20], [0, 20]] : [[0, 0], [dx, 0]];
    elements.push(figureElementOf(id, "arrow", x, 120 + index * 60, Math.abs(dx), 0, kind, {
      points, startArrowhead: null, endArrowhead: head, strokeStyle: dotted ? "dotted" : "solid",
    }));
    elements.push(boundLabelOf(id, text, x + dx / 2, 100 + index * 60, kind));
  });
  extras.forEach((element) => elements.push({ ...element, customData: figureMarkOf(kind) }));
  return elements;
}

// Summary: freeText shall return a free text Element with no mark of a figure.
// @purity pure
function freeText(id, text, x, y) {
  return { id, type: "text", x, y, width: 50, height: 20, text, strokeStyle: "solid" };
}

// Summary: dividerLine shall return a solid horizontal line of 100 px, as a class or ER box divides its fields.
// @purity pure
function dividerLine(id, x, y) {
  return { id, type: "line", x, y, width: 100, height: 0, points: [[0, 0], [100, 0]], strokeStyle: "solid", strokeWidth: 1 };
}

// Summary: loopFrame shall return the four dotted lines and the tag of a loop, alt, opt, or par frame of a sequence.
// @purity pure
function loopFrame(prefix, title, x, y, width, height) {
  const dotted = { type: "line", strokeStyle: "dotted", strokeWidth: 2 };
  return [
    { ...dotted, id: `${prefix}-t`, x, y, width, height: 0, points: [[0, 0], [width, 0]] },
    { ...dotted, id: `${prefix}-b`, x, y: y + height, width, height: 0, points: [[0, 0], [width, 0]] },
    { ...dotted, id: `${prefix}-l`, x, y, width: 0, height, points: [[0, 0], [0, height]] },
    { ...dotted, id: `${prefix}-r`, x: x + width, y, width: 0, height, points: [[0, 0], [0, height]] },
    { id: `${prefix}-tag`, type: "rectangle", x, y, width: 42, height: 30, backgroundColor: "#e9ecef", fillStyle: "solid" },
    { id: `L-${prefix}-tag`, type: "text", x: x + 5, y: y + 5, width: 30, height: 20, text: title, containerId: `${prefix}-tag` },
  ];
}

// Summary: formOf shall return the Mermaid form of the given Elements as one figure of the given kind.
// @purity pure
function formOf(elements, kind) {
  return figureForm(summarizeBoard(elements), kind);
}

// Summary: moved shall return the Elements moved by (dx, dy).
// @purity pure
function moved(elements, dx, dy) {
  return elements.map((element) => ({ ...element, x: element.x + dx, y: element.y + dy }));
}

const ARROW = [null, "arrow"];
const NONE = [null, null];
const TRANSITION = [null, "triangle"];

// Why: graphEdge serves the flowchart, class, and state figures alike, so it is named for a graph edge, not for one kind.
// @purity pure
function graphEdge(from, to, text = "", heads = ARROW, style, width) {
  return [from, to, text, heads[0], heads[1], style, width];
}

const ER_HEADS = Object.freeze({
  "||": "cardinality_exactly_one", "|o": "cardinality_zero_or_one", "}|": "cardinality_one_or_many", "}o": "cardinality_zero_or_many",
  "o|": "cardinality_zero_or_one", "|{": "cardinality_one_or_many", "o{": "cardinality_zero_or_many",
});

// Why: An ER relation in the Mermaid notation, so the test reads as the source; `..` is dashed on the Board.
// @purity pure
function erRelation(from, token, to, text) {
  return [from, to, text, ER_HEADS[token.slice(0, 2)], ER_HEADS[token.slice(4)], token.slice(2, 4) === ".." ? "dashed" : "solid"];
}

// Summary: nodesNamed shall return one node [id, text] per name, with the name as both.
// @purity pure
function nodesNamed(...list) {
  return list.map((name) => [name, name]);
}

const FLOWCHARTS = [
  { nodes: [["A", "Start"], ["B", "Check"], ["C", "Done"]], edges: [graphEdge("A", "B"), graphEdge("B", "C")],
    form: ["Start --> Check", "Check --> Done"] },
  { nodes: [["A", "Input"], ["B", "Parse"], ["C", "Reject"], ["D", "Store"]],
    edges: [graphEdge("A", "B", "ok"), graphEdge("A", "C", "bad"), graphEdge("B", "D")],
    form: ["Input --> Parse : ok", "Input --> Reject : bad", "Parse --> Store"] },
  { nodes: [["A", "One"], ["B", "Two"], ["C", "Three"], ["D", "Four"]],
    edges: [graphEdge("A", "B", "", NONE), graphEdge("B", "C", "", ARROW, "dashed"), graphEdge("C", "D", "", ARROW, "solid", 4)],
    form: ["One --- Two", "Two -.-> Three", "Three ==> Four"] },
  { nodes: [["A", "Plan"], ["B", "Build"], ["C", "Test"], ["D", "Ship"]],
    edges: [graphEdge("A", "B", "", [null, "circle"]), graphEdge("B", "C", "", [null, "bar"]), graphEdge("C", "D", "", ["arrow", "arrow"])],
    form: ["Plan --o Build", "Build --x Test", "Test <--> Ship"] },
  { nodes: [["A", "Ask"], ["B", "Yes or no", "diamond"], ["C", "Act"], ["D", "Wait"]],
    edges: [graphEdge("A", "B"), graphEdge("B", "C", "yes"), graphEdge("B", "D", "no"), graphEdge("D", "A")],
    form: ["Ask --> Yes or no", "Yes or no --> Act : yes", "Yes or no --> Wait : no", "Wait --> Ask"] },
  { nodes: [["A", "Self"], ["B", "Other"], ["C", "Third"]], edges: [graphEdge("A", "B"), graphEdge("B", "C", "later", ARROW, "dashed")],
    form: ["Self --> Other", "Other -.-> Third : later"] },
  { nodes: [["A", "Red"], ["B", "Blue"], ["C", "Mix"], ["D", "Paint"]], edges: [graphEdge("A", "C"), graphEdge("B", "C"), graphEdge("C", "D")],
    form: ["Red --> Mix", "Blue --> Mix", "Mix --> Paint"] },
  { nodes: [["S1", "Front"], ["S2", "Back"], ["A", "Page"], ["B", "Form"], ["C", "API"], ["D", "DB"]],
    edges: [graphEdge("A", "B"), graphEdge("C", "D"), graphEdge("B", "C")], form: ["Page --> Form", "API --> DB", "Form --> API"] },
  { nodes: [["A", "Circle", "ellipse"], ["B", "Stadium"], ["C", "Store"], ["D", "Flag"], ["E", "Hex"]],
    edges: [graphEdge("A", "B"), graphEdge("B", "C"), graphEdge("C", "D"), graphEdge("D", "E")],
    form: ["Circle --> Stadium", "Stadium --> Store", "Store --> Flag", "Flag --> Hex"] },
  { nodes: [["A", "Load"], ["B", "Read"], ["C", "Write"], ["D", "Close"]],
    edges: [graphEdge("A", "B"), graphEdge("A", "C"), graphEdge("B", "D"), graphEdge("C", "D"), graphEdge("D", "A", "again")],
    form: ["Load --> Read", "Load --> Write", "Read --> Close", "Write --> Close", "Close --> Load : again"] },
  { nodes: [["A", "Login"], ["B", "Check"], ["C", "Home"]],
    edges: [graphEdge("A", "B", "password"), graphEdge("B", "A", "fail"), graphEdge("B", "C", "pass", ARROW, "solid", 4)],
    form: ["Login --> Check : password", "Check --> Login : fail", "Check ==> Home : pass"] },
  { nodes: [["A", "Same"], ["B", "Same"], ["C", "End"]], edges: [graphEdge("A", "B"), graphEdge("B", "C"), graphEdge("A", "C", "", ARROW, "dashed")],
    form: ["Same#A --> Same#B", "Same#B --> End", "Same#A -.-> End"] },
];

const TRIANGLE_START = ["triangle_outline", null];
const CLASSES = [
  { nodes: nodesNamed("Animal", "Duck", "Fish"), edges: [graphEdge("Animal", "Duck", "", TRIANGLE_START), graphEdge("Animal", "Fish", "", TRIANGLE_START)],
    form: ["Animal <|-- Duck", "Animal <|-- Fish"] },
  { nodes: nodesNamed("Car", "Wheel", "Driver", "Road"),
    edges: [graphEdge("Car", "Wheel", "", ["diamond", null]), graphEdge("Car", "Driver", "", ["diamond_outline", null]), graphEdge("Car", "Road")],
    form: ["Car *-- Wheel", "Car o-- Driver", "Car --> Road"] },
  { nodes: nodesNamed("Shape", "Circle", "Square", "Math"),
    edges: [graphEdge("Shape", "Circle", "", TRIANGLE_START, "dotted"), graphEdge("Shape", "Square", "", TRIANGLE_START, "dotted"), graphEdge("Circle", "Math", "", ARROW, "dotted")],
    form: ["Shape <|.. Circle", "Shape <|.. Square", "Circle ..> Math"] },
  { nodes: nodesNamed("A", "B", "C", "D"), edges: [graphEdge("A", "B", "link", NONE), graphEdge("B", "C", "dashed", NONE, "dashed"), graphEdge("C", "D", "uses")],
    form: ["A -- B : link", "B .. C : dashed", "C --> D : uses"] },
  { nodes: nodesNamed("Order", "Item", "Customer"), edges: [graphEdge("Order", "Item", "contains"), graphEdge("Customer", "Order", "places")],
    extras: [freeText("n1", "1", 20, 75), freeText("n2", "*", 60, 150), freeText("n3", "0..*", 400, 80)],
    form: ["Order --> Item : contains", "Customer --> Order : places"] },
  { nodes: nodesNamed("Account", "Savings", "Checking"),
    edges: [graphEdge("Account", "Savings", "", TRIANGLE_START), graphEdge("Account", "Checking", "", TRIANGLE_START)],
    extras: [freeText("m1", "+String id", 10, 30), freeText("m2", "+deposit()", 10, 45), dividerLine("d1", 0, 25), dividerLine("d2", 0, 42)],
    form: ["Account <|-- Savings", "Account <|-- Checking"] },
  { nodes: nodesNamed("Zoo", "Animal", "Duck", "Leg"),
    edges: [graphEdge("Zoo", "Animal", "holds", ["diamond_outline", null]), graphEdge("Animal", "Duck", "is", TRIANGLE_START), graphEdge("Animal", "Leg", "", ["diamond", null])],
    form: ["Zoo o-- Animal : holds", "Animal <|-- Duck : is", "Animal *-- Leg"] },
  { nodes: [["L", "List<T>"], ["A", "ArrayList<T>"], ["I", "Iterator"]],
    edges: [graphEdge("L", "A", "", TRIANGLE_START), graphEdge("A", "I", "", ARROW, "dotted")],
    form: ["List<T> <|-- ArrayList<T>", "ArrayList<T> ..> Iterator"] },
  { nodes: nodesNamed("Repo", "Service", "Controller", "View"),
    edges: [graphEdge("Repo", "Service", "", ["arrow", null], "dotted"), graphEdge("Service", "Controller", "", ["arrow", null], "dotted"), graphEdge("Controller", "View")],
    form: ["Repo <.. Service", "Service <.. Controller", "Controller --> View"] },
  { nodes: nodesNamed("A", "B", "C", "D", "E"),
    edges: [graphEdge("A", "B", "", TRIANGLE_START), graphEdge("B", "C", "", TRIANGLE_START), graphEdge("C", "D", "", TRIANGLE_START), graphEdge("D", "E", "", ["diamond", null])],
    form: ["A <|-- B", "B <|-- C", "C <|-- D", "D *-- E"] },
  { nodes: nodesNamed("Empty", "Full"), edges: [graphEdge("Empty", "Full")], extras: [freeText("m1", "+run()", 230, 30)],
    form: ["Empty --> Full"] },
  { nodes: nodesNamed("Engine", "Car", "Wheel", "Garage"),
    edges: [graphEdge("Engine", "Car", "", [null, "diamond"]), graphEdge("Wheel", "Car", "", [null, "diamond_outline"]), graphEdge("Car", "Garage", "parks", ["arrow", null])],
    form: ["Engine --* Car", "Wheel --o Car", "Car <-- Garage : parks"] },
];

const START = ["S0", "", "ellipse"];
const END = ["S9", "", "ellipse"];
const STATES = [
  { nodes: [START, ["Idle", "Idle"], ["Busy", "Busy"], END],
    edges: [graphEdge("S0", "Idle", "", TRANSITION), graphEdge("Idle", "Busy", "", TRANSITION), graphEdge("Busy", "S9", "", TRANSITION)],
    extras: [{ id: "S9-dot", type: "ellipse", x: 664, y: 4, width: 5, height: 5, backgroundColor: "#000000", fillStyle: "solid" }],
    form: ["[*] --> Idle", "Idle --> Busy", "Busy --> [*]"] },
  { nodes: [START, ["Off", "Off"], ["On", "On"]],
    edges: [graphEdge("S0", "Off", "", TRANSITION), graphEdge("Off", "On", "press", TRANSITION), graphEdge("On", "Off", "press", TRANSITION)],
    form: ["[*] --> Off", "Off --> On : press", "On --> Off : press"] },
  { nodes: [START, ["Draft", "Draft"], ["Review", "Review"], ["Done", "Done"], END],
    edges: [graphEdge("S0", "Draft", "", TRANSITION), graphEdge("Draft", "Review", "submit", TRANSITION), graphEdge("Review", "Draft", "reject", TRANSITION),
      graphEdge("Review", "Done", "accept", TRANSITION), graphEdge("Done", "S9", "", TRANSITION)],
    form: ["[*] --> Draft", "Draft --> Review : submit", "Review --> Draft : reject", "Review --> Done : accept", "Done --> [*]"] },
  { nodes: [START, ["Test", "Test"], ["check", "", "diamond"], ["Pass", "Pass"], ["Fail", "Fail"]],
    edges: [graphEdge("S0", "Test", "", TRANSITION), graphEdge("Test", "check", "", TRANSITION), graphEdge("check", "Pass", "ok", TRANSITION), graphEdge("check", "Fail", "bad", TRANSITION)],
    form: ["[*] --> Test", "Test --> #check", "#check --> Pass : ok", "#check --> Fail : bad"] },
  { nodes: [START, ["fork1", ""], ["A", "A"], ["B", "B"], ["join1", ""], END],
    edges: [graphEdge("S0", "fork1", "", TRANSITION), graphEdge("fork1", "A", "", TRANSITION), graphEdge("fork1", "B", "", TRANSITION),
      graphEdge("A", "join1", "", TRANSITION), graphEdge("B", "join1", "", TRANSITION), graphEdge("join1", "S9", "", TRANSITION)],
    form: ["[*] --> #fork1", "#fork1 --> A", "#fork1 --> B", "A --> #join1", "B --> #join1", "#join1 --> [*]"] },
  { nodes: [START, ["Wait", "Wait"], ["Run", "Run"], ["Stop", "Stop"], END],
    edges: [graphEdge("S0", "Wait", "", TRANSITION), graphEdge("Wait", "Run", "go", TRANSITION), graphEdge("Run", "Wait", "pause", TRANSITION),
      graphEdge("Run", "Stop", "end", TRANSITION), graphEdge("Stop", "S9", "", TRANSITION)],
    form: ["[*] --> Wait", "Wait --> Run : go", "Run --> Wait : pause", "Run --> Stop : end", "Stop --> [*]"] },
  { nodes: [["Still", "Still"], ["Moving", "Moving"], ["Crash", "Crash"], END, START],
    edges: [graphEdge("Still", "Moving", "", TRANSITION), graphEdge("Moving", "Crash", "", TRANSITION), graphEdge("Crash", "S9", "", TRANSITION), graphEdge("S0", "Still", "", TRANSITION)],
    form: ["Still --> Moving", "Moving --> Crash", "Crash --> [*]", "[*] --> Still"] },
  { nodes: [START, ["Login", "Login"], ["Home", "Home"], END],
    edges: [graphEdge("S0", "Login", "", TRANSITION), graphEdge("Login", "Home", "ok", TRANSITION), graphEdge("Home", "S9", "", TRANSITION)],
    form: ["[*] --> Login", "Login --> Home : ok", "Home --> [*]"] },
  { nodes: [START, ["L", "Long name here"], ["Short", "Short"], END],
    edges: [graphEdge("S0", "L", "", TRANSITION), graphEdge("L", "Short", "", TRANSITION), graphEdge("Short", "S9", "", TRANSITION)],
    form: ["[*] --> Long name here", "Long name here --> Short", "Short --> [*]"] },
  { nodes: [START, ["A", "A"], ["B", "B"], ["N", "a note"], END],
    edges: [graphEdge("S0", "A", "", TRANSITION), graphEdge("A", "B", "", TRANSITION), graphEdge("B", "N", "", NONE, "dashed"), graphEdge("B", "S9", "", TRANSITION)],
    form: ["[*] --> A", "A --> B", "B -- a note", "B --> [*]"] },
  { nodes: [START, ["Red", "Red"], ["Green", "Green"], ["Yellow", "Yellow"]],
    edges: [graphEdge("S0", "Red", "", TRANSITION), graphEdge("Red", "Green", "timer", TRANSITION), graphEdge("Green", "Yellow", "timer", TRANSITION), graphEdge("Yellow", "Red", "timer", TRANSITION)],
    form: ["[*] --> Red", "Red --> Green : timer", "Green --> Yellow : timer", "Yellow --> Red : timer"] },
  { nodes: [START, ["New", "New"], ["Open", "Open"], ["Closed", "Closed"], END],
    edges: [graphEdge("S0", "New", "", TRANSITION), graphEdge("New", "Open", "start", TRANSITION), graphEdge("Open", "Closed", "finish", TRANSITION),
      graphEdge("Open", "New", "reset", TRANSITION), graphEdge("Closed", "S9", "", TRANSITION)],
    form: ["[*] --> New", "New --> Open : start", "Open --> Closed : finish", "Open --> New : reset", "Closed --> [*]"] },
];

const ERS = [
  { nodes: nodesNamed("CUSTOMER", "ORDER"), edges: [erRelation("CUSTOMER", "||--o{", "ORDER", "places")], form: ["CUSTOMER ||--o{ ORDER : places"] },
  { nodes: nodesNamed("CUSTOMER", "ORDER", "LINE"), edges: [erRelation("CUSTOMER", "||--o{", "ORDER", "places"), erRelation("ORDER", "||--|{", "LINE", "contains")],
    form: ["CUSTOMER ||--o{ ORDER : places", "ORDER ||--|{ LINE : contains"] },
  { nodes: nodesNamed("ALPHA", "BETA", "GAMMA"), edges: [erRelation("ALPHA", "|o--o|", "BETA", "maybe"), erRelation("BETA", "}|..|{", "GAMMA", "lots")],
    form: ["ALPHA |o--o| BETA : maybe", "BETA }|..|{ GAMMA : lots"] },
  { nodes: nodesNamed("PERSON", "PASSPORT", "CLUB"), edges: [erRelation("PERSON", "||--||", "PASSPORT", "has"), erRelation("PERSON", "}o--o{", "CLUB", "joins")],
    form: ["PERSON ||--|| PASSPORT : has", "PERSON }o--o{ CLUB : joins"] },
  { nodes: nodesNamed("CAR", "WHEEL"), edges: [erRelation("CAR", "||--o{", "WHEEL", "has")],
    extras: [freeText("a1", "string", 10, 30), freeText("a2", "id", 60, 30), dividerLine("d1", 0, 28)],
    form: ["CAR ||--o{ WHEEL : has"] },
  { nodes: nodesNamed("USER", "POST", "COMMENT"),
    edges: [erRelation("USER", "||--o{", "POST", "writes"), erRelation("POST", "||--o{", "COMMENT", "gets"), erRelation("USER", "||--o{", "COMMENT", "writes")],
    form: ["USER ||--o{ POST : writes", "POST ||--o{ COMMENT : gets", "USER ||--o{ COMMENT : writes"] },
  { nodes: nodesNamed("XRAY", "YANK", "ZULU"), edges: [erRelation("XRAY", "||..o{", "YANK", "soft"), erRelation("YANK", "||--|{", "ZULU", "hard")],
    form: ["XRAY ||..o{ YANK : soft", "YANK ||--|{ ZULU : hard"] },
  { nodes: nodesNamed("DEPT", "EMP", "ROLE", "DESK"),
    edges: [erRelation("DEPT", "||--|{", "EMP", "employs"), erRelation("EMP", "}o--||", "ROLE", "holds"), erRelation("EMP", "|o--o|", "DESK", "sits")],
    form: ["DEPT ||--|{ EMP : employs", "EMP }o--|| ROLE : holds", "EMP |o--o| DESK : sits"] },
  { nodes: nodesNamed("BOOK", "AUTHOR", "ISBN"), edges: [erRelation("BOOK", "}|--|{", "AUTHOR", "written"), erRelation("BOOK", "||--o|", "ISBN", "has")],
    form: ["BOOK }|--|{ AUTHOR : written", "BOOK ||--o| ISBN : has"] },
  { nodes: nodesNamed("SHOP", "ITEM"), edges: [erRelation("SHOP", "||--o{", "ITEM", "sells")],
    extras: [freeText("a1", "string", 240, 30), freeText("a2", "sku", 300, 30), freeText("a3", "name", 60, 30)],
    form: ["SHOP ||--o{ ITEM : sells"] },
  { nodes: nodesNamed("PAPA", "QUEB", "ROME"),
    edges: [erRelation("PAPA", "||--o{", "QUEB", "first"), erRelation("PAPA", "||--o{", "ROME", "second"), erRelation("QUEB", "}o--o{", "ROME", "third")],
    form: ["PAPA ||--o{ QUEB : first", "PAPA ||--o{ ROME : second", "QUEB }o--o{ ROME : third"] },
  { nodes: nodesNamed("ROOT", "LEAF"), edges: [erRelation("ROOT", "||--||", "LEAF", "only")], form: ["ROOT ||--|| LEAF : only"] },
];

// Summary: sequenceMessage shall return a message [from, to, text, head, dotted] of a sequence figure.
// @purity pure
function sequenceMessage(from, to, text, head = "arrow", dotted = false) {
  return [from, to, text, head, dotted];
}

const SEQUENCES = [
  { parts: nodesNamed("Alice", "Bob"), messages: [sequenceMessage("Alice", "Bob", "Hello"), sequenceMessage("Bob", "Alice", "Hi", "arrow", true)],
    form: ["Alice ->> Bob : Hello", "Bob -->> Alice : Hi"] },
  { parts: nodesNamed("A", "B", "C"), messages: [sequenceMessage("A", "B", "one"), sequenceMessage("B", "C", "two"), sequenceMessage("C", "A", "three", "arrow", true)],
    form: ["A ->> B : one", "B ->> C : two", "C -->> A : three"] },
  { parts: nodesNamed("User", "Web", "API"),
    messages: [sequenceMessage("User", "Web", "open"), sequenceMessage("Web", "API", "get"), sequenceMessage("API", "Web", "data", "arrow", true), sequenceMessage("Web", "User", "page", "arrow", true)],
    form: ["User ->> Web : open", "Web ->> API : get", "API -->> Web : data", "Web -->> User : page"] },
  { parts: nodesNamed("A", "B"),
    messages: [sequenceMessage("A", "B", "solid open", null), sequenceMessage("A", "B", "dotted open", null, true), sequenceMessage("A", "B", "cross"), sequenceMessage("A", "B", "dotted cross", "arrow", true)],
    form: ["A -> B : solid open", "A --> B : dotted open", "A ->> B : cross", "A -->> B : dotted cross"] },
  { parts: nodesNamed("A", "B"), messages: [sequenceMessage("A", "B", "async"), sequenceMessage("B", "A", "async back", "arrow", true), sequenceMessage("A", "A", "self")],
    form: ["A ->> B : async", "B -->> A : async back", "A ->> A : self"] },
  { parts: [["P", "Page"], ["S", "Server"]], messages: [sequenceMessage("P", "S", "send"), sequenceMessage("S", "P", "sent", "arrow", true)],
    extras: [{ id: "note", type: "rectangle", x: 40, y: 260, width: 220, height: 40 }, { id: "L-note", type: "text", x: 120, y: 270, width: 40, height: 20, text: "done", containerId: "note" }],
    form: ["Page ->> Server : send", "Server -->> Page : sent"] },
  { parts: nodesNamed("A", "B"), messages: [sequenceMessage("A", "B", "req"), sequenceMessage("B", "A", "ping"), sequenceMessage("A", "B", "bye")],
    extras: loopFrame("loop1", "loop", 60, 160, 220, 60), form: ["A ->> B : req", "B ->> A : ping", "A ->> B : bye"] },
  { parts: nodesNamed("A", "B"), messages: [sequenceMessage("A", "B", "ask"), sequenceMessage("B", "A", "yes", "arrow", true), sequenceMessage("B", "A", "no", "arrow", true)],
    extras: loopFrame("alt1", "alt", 60, 160, 220, 120), form: ["A ->> B : ask", "B -->> A : yes", "B -->> A : no"] },
  { parts: nodesNamed("A", "B", "C", "D"), messages: [sequenceMessage("A", "B", "start"), sequenceMessage("A", "C", "work"), sequenceMessage("A", "D", "work")],
    extras: loopFrame("par1", "par", 60, 160, 620, 120), form: ["A ->> B : start", "A ->> C : work", "A ->> D : work"] },
  { parts: nodesNamed("A", "B", "C"),
    messages: [sequenceMessage("A", "B", "call"), sequenceMessage("B", "C", "nested"), sequenceMessage("C", "B", "ret", "arrow", true), sequenceMessage("B", "A", "ret", "arrow", true)],
    extras: [{ id: "act1", type: "rectangle", x: 270, y: 120, width: 10, height: 200 }, { id: "act2", type: "rectangle", x: 470, y: 180, width: 10, height: 80 }],
    form: ["A ->> B : call", "B ->> C : nested", "C -->> B : ret", "B -->> A : ret"] },
  { parts: nodesNamed("A", "B"), messages: [sequenceMessage("A", "B", "same"), sequenceMessage("A", "B", "same"), sequenceMessage("B", "A", "end", "arrow", true)],
    form: ["A ->> B : same", "A ->> B : same", "B -->> A : end"] },
  { parts: nodesNamed("Client", "Server", "Auth"),
    messages: [sequenceMessage("Client", "Server", "login"), sequenceMessage("Server", "Auth", "refresh"), sequenceMessage("Auth", "Server", "new", "arrow", true), sequenceMessage("Server", "Client", "ok", "arrow", true)],
    extras: [...loopFrame("opt1", "opt", 260, 160, 400, 120), { id: "note", type: "rectangle", x: 160, y: 400, width: 100, height: 40 },
      { id: "L-note", type: "text", x: 170, y: 410, width: 40, height: 20, text: "saved", containerId: "note" }],
    form: ["Client ->> Server : login", "Server ->> Auth : refresh", "Auth -->> Server : new", "Server -->> Client : ok"] },
];

const GRAPH_KINDS = [["flowchart", FLOWCHARTS], ["class", CLASSES], ["state", STATES], ["er", ERS]];

// Summary: graphCase shall return the Elements of one diagram of a graph kind.
// @purity pure
function graphCase(kind, diagram) {
  return graphFigure(kind, diagram.nodes, diagram.edges, diagram.extras || []);
}

// Summary: sequenceCase shall return the Elements of one sequence diagram.
// @purity pure
function sequenceCase(diagram) {
  return sequenceFigure(diagram.parts, diagram.messages, diagram.extras || []);
}

// Why: The rewire check of FR-305 (IMPS-235: a line comes from the texts of the boxes at both ends): the first edge gets
// another end, a box whose text differs from the texts of both ends.
// @purity pure
function rewiredFirstEdge(elements, diagram) {
  const [from, to] = diagram.edges[0];
  const textOf = (id) => diagram.nodes.find((node) => node[0] === id)[1];
  const other = diagram.nodes.map((node) => node[0]).find((id) => id !== from && id !== to
    && textOf(id) !== textOf(to) && textOf(id) !== textOf(from));
  if (!other) return null;
  return elements.map((element) => (element.id === "e1" ? { ...element, endBinding: { elementId: other, focus: 0, gap: 1 } } : element));
}

for (const [kind, diagrams] of GRAPH_KINDS) {
  // Spec: IMPS-235, FR-305
  test(`given 12 ${kind} diagrams, when figureForm reads each, then it gives the Mermaid lines of the source, sorted`, () => {
    assert.equal(diagrams.length, 12);
    diagrams.forEach((diagram, index) => {
      assert.deepEqual(formOf(graphCase(kind, diagram), kind), [...diagram.form].sort(), `${kind} ${index + 1}`);
    });
  });

  // Spec: IMPS-235, FR-305
  test(`given 12 ${kind} diagrams, when each is moved as a whole by (300, 200), then figureForm gives the same lines`, () => {
    diagrams.forEach((diagram, index) => {
      const elements = graphCase(kind, diagram);
      assert.deepEqual(formOf(moved(elements, 300, 200), kind), formOf(elements, kind), `${kind} ${index + 1}`);
    });
  });

  // Spec: IMPS-235, FR-305
  test(`given ${kind} diagrams, when the end of the first edge moves to another box, then formDifference shows one line taken away and one put in`, () => {
    let rewires = 0;
    diagrams.forEach((diagram, index) => {
      const elements = graphCase(kind, diagram);
      const rewired = rewiredFirstEdge(elements, diagram);
      if (!rewired) return;
      rewires += 1;
      const change = formDifference(formOf(elements, kind), formOf(rewired, kind));
      assert.deepEqual([change.removed.length, change.added.length], [1, 1], `${kind} ${index + 1} rewire`);
    });
    assert.ok(rewires >= 8, `${kind}: ${rewires} rewires`);
  });

  // Spec: IMPS-235, FR-305
  test(`given ${kind} diagrams with a label on an edge, when the label changes, then the form changes`, () => {
    let labels = 0;
    diagrams.forEach((diagram, index) => {
      const elements = graphCase(kind, diagram);
      const labelled = elements.find((element) => element.type === "text" && /^e\d+$/.test(String(element.containerId)));
      if (!labelled) return;
      labels += 1;
      const relabelled = elements.map((element) => (element === labelled ? { ...element, text: "changed" } : element));
      assert.notDeepEqual(formOf(relabelled, kind), formOf(elements, kind), `${kind} ${index + 1} label`);
    });
    assert.ok(labels >= 4, `${kind}: ${labels} labels`);
  });
}

// Spec: IMPS-235, FR-305
test("given 12 sequence diagrams, when figureForm reads each, then it gives the messages in order from top to bottom, by the nearest lifelines", () => {
  assert.equal(SEQUENCES.length, 12);
  SEQUENCES.forEach((diagram, index) => {
    assert.deepEqual(formOf(sequenceCase(diagram), "sequence"), diagram.form, `sequence ${index + 1}`);
  });
});

// Spec: IMPS-235, FR-305
test("given 12 sequence diagrams, when each is moved as a whole, then figureForm gives the same lines", () => {
  SEQUENCES.forEach((diagram, index) => {
    const elements = sequenceCase(diagram);
    assert.deepEqual(formOf(moved(elements, 300, 200), "sequence"), formOf(elements, "sequence"), `sequence ${index + 1} move`);
  });
});

// Spec: IMPS-235, FR-305
test("given sequence diagrams whose first two messages differ, when the two arrows swap their heights, then the form changes", () => {
  SEQUENCES.forEach((diagram, index) => {
    const elements = sequenceCase(diagram);
    const form = formOf(elements, "sequence");
    const swapped = elements.map((element) => {
      if (element.id === "m1") return { ...element, y: element.y + 60 };
      if (element.id === "m2") return { ...element, y: element.y - 60 };
      return element;
    });
    if (form[0] !== form[1]) assert.notDeepEqual(formOf(swapped, "sequence"), form, `sequence ${index + 1} swap`);
  });
});

// Spec: IMPS-235, FR-305
test("given 12 sequence diagrams, when the label of the first message changes, then the form changes", () => {
  SEQUENCES.forEach((diagram, index) => {
    const elements = sequenceCase(diagram);
    const relabelled = elements.map((element) => (element.id === "L-m1" ? { ...element, text: "changed" } : element));
    assert.notDeepEqual(formOf(relabelled, "sequence"), formOf(elements, "sequence"), `sequence ${index + 1} label`);
  });
});

// Summary: framedSequence shall return a sequence of A and B with one message inside a loop frame.
// @purity pure
function framedSequence() {
  return sequenceFigure(nodesNamed("A", "B"), [sequenceMessage("A", "B", "x")], loopFrame("f", "loop", 60, 100, 200, 60));
}

// Spec: IMPS-235, FR-948
test("given a sequence with dotted frame lines, when lifelineIdsOf reads it, then only the vertical solid lines are lifelines", () => {
  assert.deepEqual(lifelineIdsOf(summarizeBoard(framedSequence())), ["A-life", "B-life"]);
});

// Spec: IMPS-235, FR-948
test("given a sequence with arrows and no lifeline, when figureForm reads it, then the form is null", () => {
  const noLifeline = framedSequence().filter((element) => !element.id.endsWith("-life"));
  assert.equal(formOf(noLifeline, "sequence"), null);
});

// Spec: IMPS-235, FR-948
test("given a kind with no form such as pie, when figureForm reads it, then the kind is no form kind and the form is null", () => {
  assert.equal(isFormKind("pie"), false);
  assert.equal(figureForm(new Map(), "pie"), null);
});

// Spec: IMPS-235, FR-305
test("given an empty figure of a form kind, when figureForm reads it, then the form has no line", () => {
  assert.deepEqual(figureForm(new Map(), "flowchart"), []);
  assert.deepEqual(figureForm([], "sequence"), []);
});

// Spec: IMPS-235, FR-305
test("given a flowchart whose first arrow has lost one end, when figureForm reads it, then that arrow gives no line", () => {
  const elements = graphCase("flowchart", FLOWCHARTS[0]);
  const oneEnd = elements.map((element) => (element.id === "e1" ? { ...element, endBinding: null } : element));
  assert.deepEqual(formOf(oneEnd, "flowchart"), ["Check --> Done"]);
});

// Spec: IMPS-235, FR-305
test("given a flowchart with a deleted arrow, when figureForm reads it, then the deleted arrow gives no line", () => {
  const elements = graphCase("flowchart", FLOWCHARTS[0]);
  const deleted = elements.map((element) => (element.id === "e2" ? { ...element, isDeleted: true } : element));
  assert.deepEqual(formOf(deleted, "flowchart"), ["Start --> Check"]);
});

// Spec: IMPS-235, FR-305
test("given an arrow of the figure that ends at a box of a Person, when figureForm reads it with the whole Board, then the line takes the text of that box", () => {
  const elements = graphCase("flowchart", FLOWCHARTS[0]);
  const board = summarizeBoard([...elements, { id: "P", type: "rectangle", x: 900, y: 0, width: 80, height: 40 },
    { id: "L-P", type: "text", x: 910, y: 10, width: 30, height: 20, text: "Mine", containerId: "P" }]);
  const members = new Map([...board].filter(([id]) => id !== "P" && id !== "L-P"));
  members.set("e2", { ...board.get("e2"), endId: "P" });
  assert.deepEqual(figureForm(members, "flowchart", board), ["Check --> Mine", "Start --> Check"]);
});

// Spec: IMPS-235, FR-305
test("given two forms, when formDifference compares them, then it lists only the lines taken away and put in, by the order of a sequence", () => {
  assert.deepEqual(formDifference(["a", "b", "c"], ["b", "a", "c"]), { removed: ["a"], added: ["a"] });
  assert.deepEqual(formDifference(["a", "b"], ["a", "b"]), { removed: [], added: [] });
  assert.deepEqual(formDifference([], ["x"]), { removed: [], added: ["x"] });
  assert.deepEqual(formDifference(["x", "y"], []), { removed: ["x", "y"], added: [] });
});

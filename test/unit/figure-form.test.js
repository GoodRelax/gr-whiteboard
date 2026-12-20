"use strict";

// Summary: Unit tests of figure-form.js: the Mermaid form of 12 diagrams per kind, built as Board Elements in the shapes of spike S8.

const test = require("node:test");
const assert = require("node:assert/strict");
const { figureForm, formDifference, lifelineIdsOf, isFormKind } = require("../../skills/debug-board-server/scripts/lib/figure-form");
const { summarizeBoard } = require("../../skills/debug-board-server/scripts/lib/board-diff");

const FIGURE = "fig-1";

function stamp(kind) {
  return { grwbKind: "claudeItem", grwbFigure: FIGURE, grwbMermaid: kind };
}

function base(id, type, x, y, width, height, kind, extra = {}) {
  return { id, type, x, y, width, height, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
    strokeStyle: "solid", strokeWidth: 2, customData: stamp(kind), ...extra };
}

function label(containerId, text, x, y, kind, verticalAlign = "middle") {
  return base(`L-${containerId}`, "text", x, y, 40, 20, kind, { text, containerId, verticalAlign });
}

// Why: A node is [id, text, type?]; type defaults to rectangle, and an empty text gives no label (a state
// circle, a fork, a choice). An edge is [from, to, label, startHead, endHead, strokeStyle?, strokeWidth?].
// The boxes go on a grid, and each edge is a bound arrow from the bottom of one box to the top of the other.
function graphFigure(kind, nodes, edges, extras = []) {
  const elements = [];
  const boxes = new Map();
  nodes.forEach(([id, text, type = "rectangle"], index) => {
    const x = (index % 4) * 220;
    const y = Math.floor(index / 4) * 200;
    const fill = type === "ellipse" && text === "" ? { backgroundColor: "#000000", fillStyle: "solid" } : {};
    elements.push(base(id, type, x, y, 120, 60, kind, fill));
    boxes.set(id, { x, y });
    if (text !== "") elements.push(label(id, text, x + 10, y + 20, kind, kind === "class" || kind === "er" ? "top" : "middle"));
  });
  edges.forEach(([from, to, text, startHead, endHead, style = "solid", width = 2], index) => {
    const a = boxes.get(from);
    const b = boxes.get(to);
    const id = `e${index + 1}`;
    elements.push(base(id, "arrow", a.x + 60, a.y + 60, 1, 1, kind, {
      points: [[0, 0], [b.x - a.x, b.y - a.y - 60]], startBinding: { elementId: from, focus: 0, gap: 1 },
      endBinding: { elementId: to, focus: 0, gap: 1 }, startArrowhead: startHead, endArrowhead: endHead,
      strokeStyle: style, strokeWidth: width,
    }));
    if (text) elements.push(label(id, text, a.x + 60, a.y + 100, kind));
  });
  extras.forEach((element) => elements.push({ ...element, customData: stamp(kind) }));
  return elements;
}

// Why: A sequence: an actor box at the top and the bottom of each lifeline (the converter draws both),
// a vertical solid lifeline, and free arrows top to bottom. A message is [from, to, text, head, dotted].
function sequenceFigure(participants, messages, extras = []) {
  const kind = "sequence";
  const elements = [];
  const centers = new Map();
  const height = 120 + messages.length * 60;
  participants.forEach(([key, name], index) => {
    const x = index * 200;
    centers.set(key, x + 75);
    for (const [suffix, y] of [["top", 0], ["bottom", 65 + height]]) {
      elements.push(base(`${key}-${suffix}`, "rectangle", x, y, 150, 65, kind, { backgroundColor: "#eaeaea", fillStyle: "solid" }));
      elements.push(label(`${key}-${suffix}`, name, x + 60, y + 20, kind));
    }
    elements.push(base(`${key}-life`, "line", x + 75, 65, 0, height, kind, { strokeWidth: 1, points: [[0, 0], [0, height]] }));
  });
  messages.forEach(([from, to, text, head, dotted], index) => {
    const x = centers.get(from);
    const dx = centers.get(to) - x;
    const id = `m${index + 1}`;
    const points = dx === 0 ? [[0, 0], [40, 0], [40, 20], [0, 20]] : [[0, 0], [dx, 0]];
    elements.push(base(id, "arrow", x, 120 + index * 60, Math.abs(dx), 0, kind, {
      points, startArrowhead: null, endArrowhead: head, strokeStyle: dotted ? "dotted" : "solid",
    }));
    elements.push(label(id, text, x + dx / 2, 100 + index * 60, kind));
  });
  extras.forEach((element) => elements.push({ ...element, customData: stamp(kind) }));
  return elements;
}

function freeText(id, text, x, y) {
  return { id, type: "text", x, y, width: 50, height: 20, text, strokeStyle: "solid" };
}

function dividerLine(id, x, y) {
  return { id, type: "line", x, y, width: 100, height: 0, points: [[0, 0], [100, 0]], strokeStyle: "solid", strokeWidth: 1 };
}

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

function formOf(elements, kind) {
  return figureForm(summarizeBoard(elements), kind);
}

function moved(elements, dx, dy) {
  return elements.map((element) => ({ ...element, x: element.x + dx, y: element.y + dy }));
}

const ARROW = [null, "arrow"];
const NONE = [null, null];
const TRANSITION = [null, "triangle"];

function fe(from, to, text = "", heads = ARROW, style, width) {
  return [from, to, text, heads[0], heads[1], style, width];
}

const ER_HEADS = Object.freeze({
  "||": "cardinality_exactly_one", "|o": "cardinality_zero_or_one", "}|": "cardinality_one_or_many", "}o": "cardinality_zero_or_many",
  "o|": "cardinality_zero_or_one", "|{": "cardinality_one_or_many", "o{": "cardinality_zero_or_many",
});

// Why: An ER edge in the Mermaid notation, so the test reads as the source; `..` is dashed on the Board.
function ee(from, token, to, text) {
  return [from, to, text, ER_HEADS[token.slice(0, 2)], ER_HEADS[token.slice(4)], token.slice(2, 4) === ".." ? "dashed" : "solid"];
}

function names(...list) {
  return list.map((name) => [name, name]);
}

const FLOWCHARTS = [
  { nodes: [["A", "Start"], ["B", "Check"], ["C", "Done"]], edges: [fe("A", "B"), fe("B", "C")],
    form: ["Start --> Check", "Check --> Done"] },
  { nodes: [["A", "Input"], ["B", "Parse"], ["C", "Reject"], ["D", "Store"]],
    edges: [fe("A", "B", "ok"), fe("A", "C", "bad"), fe("B", "D")],
    form: ["Input --> Parse : ok", "Input --> Reject : bad", "Parse --> Store"] },
  { nodes: [["A", "One"], ["B", "Two"], ["C", "Three"], ["D", "Four"]],
    edges: [fe("A", "B", "", NONE), fe("B", "C", "", ARROW, "dashed"), fe("C", "D", "", ARROW, "solid", 4)],
    form: ["One --- Two", "Two -.-> Three", "Three ==> Four"] },
  { nodes: [["A", "Plan"], ["B", "Build"], ["C", "Test"], ["D", "Ship"]],
    edges: [fe("A", "B", "", [null, "circle"]), fe("B", "C", "", [null, "bar"]), fe("C", "D", "", ["arrow", "arrow"])],
    form: ["Plan --o Build", "Build --x Test", "Test <--> Ship"] },
  { nodes: [["A", "Ask"], ["B", "Yes or no", "diamond"], ["C", "Act"], ["D", "Wait"]],
    edges: [fe("A", "B"), fe("B", "C", "yes"), fe("B", "D", "no"), fe("D", "A")],
    form: ["Ask --> Yes or no", "Yes or no --> Act : yes", "Yes or no --> Wait : no", "Wait --> Ask"] },
  { nodes: [["A", "Self"], ["B", "Other"], ["C", "Third"]], edges: [fe("A", "B"), fe("B", "C", "later", ARROW, "dashed")],
    form: ["Self --> Other", "Other -.-> Third : later"] },
  { nodes: [["A", "Red"], ["B", "Blue"], ["C", "Mix"], ["D", "Paint"]], edges: [fe("A", "C"), fe("B", "C"), fe("C", "D")],
    form: ["Red --> Mix", "Blue --> Mix", "Mix --> Paint"] },
  { nodes: [["S1", "Front"], ["S2", "Back"], ["A", "Page"], ["B", "Form"], ["C", "API"], ["D", "DB"]],
    edges: [fe("A", "B"), fe("C", "D"), fe("B", "C")], form: ["Page --> Form", "API --> DB", "Form --> API"] },
  { nodes: [["A", "Circle", "ellipse"], ["B", "Stadium"], ["C", "Store"], ["D", "Flag"], ["E", "Hex"]],
    edges: [fe("A", "B"), fe("B", "C"), fe("C", "D"), fe("D", "E")],
    form: ["Circle --> Stadium", "Stadium --> Store", "Store --> Flag", "Flag --> Hex"] },
  { nodes: [["A", "Load"], ["B", "Read"], ["C", "Write"], ["D", "Close"]],
    edges: [fe("A", "B"), fe("A", "C"), fe("B", "D"), fe("C", "D"), fe("D", "A", "again")],
    form: ["Load --> Read", "Load --> Write", "Read --> Close", "Write --> Close", "Close --> Load : again"] },
  { nodes: [["A", "Login"], ["B", "Check"], ["C", "Home"]],
    edges: [fe("A", "B", "password"), fe("B", "A", "fail"), fe("B", "C", "pass", ARROW, "solid", 4)],
    form: ["Login --> Check : password", "Check --> Login : fail", "Check ==> Home : pass"] },
  { nodes: [["A", "Same"], ["B", "Same"], ["C", "End"]], edges: [fe("A", "B"), fe("B", "C"), fe("A", "C", "", ARROW, "dashed")],
    form: ["Same#A --> Same#B", "Same#B --> End", "Same#A -.-> End"] },
];

const TRIANGLE_START = ["triangle_outline", null];
const CLASSES = [
  { nodes: names("Animal", "Duck", "Fish"), edges: [fe("Animal", "Duck", "", TRIANGLE_START), fe("Animal", "Fish", "", TRIANGLE_START)],
    form: ["Animal <|-- Duck", "Animal <|-- Fish"] },
  { nodes: names("Car", "Wheel", "Driver", "Road"),
    edges: [fe("Car", "Wheel", "", ["diamond", null]), fe("Car", "Driver", "", ["diamond_outline", null]), fe("Car", "Road")],
    form: ["Car *-- Wheel", "Car o-- Driver", "Car --> Road"] },
  { nodes: names("Shape", "Circle", "Square", "Math"),
    edges: [fe("Shape", "Circle", "", TRIANGLE_START, "dotted"), fe("Shape", "Square", "", TRIANGLE_START, "dotted"), fe("Circle", "Math", "", ARROW, "dotted")],
    form: ["Shape <|.. Circle", "Shape <|.. Square", "Circle ..> Math"] },
  { nodes: names("A", "B", "C", "D"), edges: [fe("A", "B", "link", NONE), fe("B", "C", "dashed", NONE, "dashed"), fe("C", "D", "uses")],
    form: ["A -- B : link", "B .. C : dashed", "C --> D : uses"] },
  { nodes: names("Order", "Item", "Customer"), edges: [fe("Order", "Item", "contains"), fe("Customer", "Order", "places")],
    extras: [freeText("n1", "1", 20, 75), freeText("n2", "*", 60, 150), freeText("n3", "0..*", 400, 80)],
    form: ["Order --> Item : contains", "Customer --> Order : places"] },
  { nodes: names("Account", "Savings", "Checking"),
    edges: [fe("Account", "Savings", "", TRIANGLE_START), fe("Account", "Checking", "", TRIANGLE_START)],
    extras: [freeText("m1", "+String id", 10, 30), freeText("m2", "+deposit()", 10, 45), dividerLine("d1", 0, 25), dividerLine("d2", 0, 42)],
    form: ["Account <|-- Savings", "Account <|-- Checking"] },
  { nodes: names("Zoo", "Animal", "Duck", "Leg"),
    edges: [fe("Zoo", "Animal", "holds", ["diamond_outline", null]), fe("Animal", "Duck", "is", TRIANGLE_START), fe("Animal", "Leg", "", ["diamond", null])],
    form: ["Zoo o-- Animal : holds", "Animal <|-- Duck : is", "Animal *-- Leg"] },
  { nodes: [["L", "List<T>"], ["A", "ArrayList<T>"], ["I", "Iterator"]],
    edges: [fe("L", "A", "", TRIANGLE_START), fe("A", "I", "", ARROW, "dotted")],
    form: ["List<T> <|-- ArrayList<T>", "ArrayList<T> ..> Iterator"] },
  { nodes: names("Repo", "Service", "Controller", "View"),
    edges: [fe("Repo", "Service", "", ["arrow", null], "dotted"), fe("Service", "Controller", "", ["arrow", null], "dotted"), fe("Controller", "View")],
    form: ["Repo <.. Service", "Service <.. Controller", "Controller --> View"] },
  { nodes: names("A", "B", "C", "D", "E"),
    edges: [fe("A", "B", "", TRIANGLE_START), fe("B", "C", "", TRIANGLE_START), fe("C", "D", "", TRIANGLE_START), fe("D", "E", "", ["diamond", null])],
    form: ["A <|-- B", "B <|-- C", "C <|-- D", "D *-- E"] },
  { nodes: names("Empty", "Full"), edges: [fe("Empty", "Full")], extras: [freeText("m1", "+run()", 230, 30)],
    form: ["Empty --> Full"] },
  { nodes: names("Engine", "Car", "Wheel", "Garage"),
    edges: [fe("Engine", "Car", "", [null, "diamond"]), fe("Wheel", "Car", "", [null, "diamond_outline"]), fe("Car", "Garage", "parks", ["arrow", null])],
    form: ["Engine --* Car", "Wheel --o Car", "Car <-- Garage : parks"] },
];

const START = ["S0", "", "ellipse"];
const END = ["S9", "", "ellipse"];
const STATES = [
  { nodes: [START, ["Idle", "Idle"], ["Busy", "Busy"], END],
    edges: [fe("S0", "Idle", "", TRANSITION), fe("Idle", "Busy", "", TRANSITION), fe("Busy", "S9", "", TRANSITION)],
    extras: [{ id: "S9-dot", type: "ellipse", x: 664, y: 4, width: 5, height: 5, backgroundColor: "#000000", fillStyle: "solid" }],
    form: ["[*] --> Idle", "Idle --> Busy", "Busy --> [*]"] },
  { nodes: [START, ["Off", "Off"], ["On", "On"]],
    edges: [fe("S0", "Off", "", TRANSITION), fe("Off", "On", "press", TRANSITION), fe("On", "Off", "press", TRANSITION)],
    form: ["[*] --> Off", "Off --> On : press", "On --> Off : press"] },
  { nodes: [START, ["Draft", "Draft"], ["Review", "Review"], ["Done", "Done"], END],
    edges: [fe("S0", "Draft", "", TRANSITION), fe("Draft", "Review", "submit", TRANSITION), fe("Review", "Draft", "reject", TRANSITION),
      fe("Review", "Done", "accept", TRANSITION), fe("Done", "S9", "", TRANSITION)],
    form: ["[*] --> Draft", "Draft --> Review : submit", "Review --> Draft : reject", "Review --> Done : accept", "Done --> [*]"] },
  { nodes: [START, ["Test", "Test"], ["check", "", "diamond"], ["Pass", "Pass"], ["Fail", "Fail"]],
    edges: [fe("S0", "Test", "", TRANSITION), fe("Test", "check", "", TRANSITION), fe("check", "Pass", "ok", TRANSITION), fe("check", "Fail", "bad", TRANSITION)],
    form: ["[*] --> Test", "Test --> #check", "#check --> Pass : ok", "#check --> Fail : bad"] },
  { nodes: [START, ["fork1", ""], ["A", "A"], ["B", "B"], ["join1", ""], END],
    edges: [fe("S0", "fork1", "", TRANSITION), fe("fork1", "A", "", TRANSITION), fe("fork1", "B", "", TRANSITION),
      fe("A", "join1", "", TRANSITION), fe("B", "join1", "", TRANSITION), fe("join1", "S9", "", TRANSITION)],
    form: ["[*] --> #fork1", "#fork1 --> A", "#fork1 --> B", "A --> #join1", "B --> #join1", "#join1 --> [*]"] },
  { nodes: [START, ["Wait", "Wait"], ["Run", "Run"], ["Stop", "Stop"], END],
    edges: [fe("S0", "Wait", "", TRANSITION), fe("Wait", "Run", "go", TRANSITION), fe("Run", "Wait", "pause", TRANSITION),
      fe("Run", "Stop", "end", TRANSITION), fe("Stop", "S9", "", TRANSITION)],
    form: ["[*] --> Wait", "Wait --> Run : go", "Run --> Wait : pause", "Run --> Stop : end", "Stop --> [*]"] },
  { nodes: [["Still", "Still"], ["Moving", "Moving"], ["Crash", "Crash"], END, START],
    edges: [fe("Still", "Moving", "", TRANSITION), fe("Moving", "Crash", "", TRANSITION), fe("Crash", "S9", "", TRANSITION), fe("S0", "Still", "", TRANSITION)],
    form: ["Still --> Moving", "Moving --> Crash", "Crash --> [*]", "[*] --> Still"] },
  { nodes: [START, ["Login", "Login"], ["Home", "Home"], END],
    edges: [fe("S0", "Login", "", TRANSITION), fe("Login", "Home", "ok", TRANSITION), fe("Home", "S9", "", TRANSITION)],
    form: ["[*] --> Login", "Login --> Home : ok", "Home --> [*]"] },
  { nodes: [START, ["L", "Long name here"], ["Short", "Short"], END],
    edges: [fe("S0", "L", "", TRANSITION), fe("L", "Short", "", TRANSITION), fe("Short", "S9", "", TRANSITION)],
    form: ["[*] --> Long name here", "Long name here --> Short", "Short --> [*]"] },
  { nodes: [START, ["A", "A"], ["B", "B"], ["N", "a note"], END],
    edges: [fe("S0", "A", "", TRANSITION), fe("A", "B", "", TRANSITION), fe("B", "N", "", NONE, "dashed"), fe("B", "S9", "", TRANSITION)],
    form: ["[*] --> A", "A --> B", "B -- a note", "B --> [*]"] },
  { nodes: [START, ["Red", "Red"], ["Green", "Green"], ["Yellow", "Yellow"]],
    edges: [fe("S0", "Red", "", TRANSITION), fe("Red", "Green", "timer", TRANSITION), fe("Green", "Yellow", "timer", TRANSITION), fe("Yellow", "Red", "timer", TRANSITION)],
    form: ["[*] --> Red", "Red --> Green : timer", "Green --> Yellow : timer", "Yellow --> Red : timer"] },
  { nodes: [START, ["New", "New"], ["Open", "Open"], ["Closed", "Closed"], END],
    edges: [fe("S0", "New", "", TRANSITION), fe("New", "Open", "start", TRANSITION), fe("Open", "Closed", "finish", TRANSITION),
      fe("Open", "New", "reset", TRANSITION), fe("Closed", "S9", "", TRANSITION)],
    form: ["[*] --> New", "New --> Open : start", "Open --> Closed : finish", "Open --> New : reset", "Closed --> [*]"] },
];

const ERS = [
  { nodes: names("CUSTOMER", "ORDER"), edges: [ee("CUSTOMER", "||--o{", "ORDER", "places")], form: ["CUSTOMER ||--o{ ORDER : places"] },
  { nodes: names("CUSTOMER", "ORDER", "LINE"), edges: [ee("CUSTOMER", "||--o{", "ORDER", "places"), ee("ORDER", "||--|{", "LINE", "contains")],
    form: ["CUSTOMER ||--o{ ORDER : places", "ORDER ||--|{ LINE : contains"] },
  { nodes: names("ALPHA", "BETA", "GAMMA"), edges: [ee("ALPHA", "|o--o|", "BETA", "maybe"), ee("BETA", "}|..|{", "GAMMA", "lots")],
    form: ["ALPHA |o--o| BETA : maybe", "BETA }|..|{ GAMMA : lots"] },
  { nodes: names("PERSON", "PASSPORT", "CLUB"), edges: [ee("PERSON", "||--||", "PASSPORT", "has"), ee("PERSON", "}o--o{", "CLUB", "joins")],
    form: ["PERSON ||--|| PASSPORT : has", "PERSON }o--o{ CLUB : joins"] },
  { nodes: names("CAR", "WHEEL"), edges: [ee("CAR", "||--o{", "WHEEL", "has")],
    extras: [freeText("a1", "string", 10, 30), freeText("a2", "id", 60, 30), dividerLine("d1", 0, 28)],
    form: ["CAR ||--o{ WHEEL : has"] },
  { nodes: names("USER", "POST", "COMMENT"),
    edges: [ee("USER", "||--o{", "POST", "writes"), ee("POST", "||--o{", "COMMENT", "gets"), ee("USER", "||--o{", "COMMENT", "writes")],
    form: ["USER ||--o{ POST : writes", "POST ||--o{ COMMENT : gets", "USER ||--o{ COMMENT : writes"] },
  { nodes: names("XRAY", "YANK", "ZULU"), edges: [ee("XRAY", "||..o{", "YANK", "soft"), ee("YANK", "||--|{", "ZULU", "hard")],
    form: ["XRAY ||..o{ YANK : soft", "YANK ||--|{ ZULU : hard"] },
  { nodes: names("DEPT", "EMP", "ROLE", "DESK"),
    edges: [ee("DEPT", "||--|{", "EMP", "employs"), ee("EMP", "}o--||", "ROLE", "holds"), ee("EMP", "|o--o|", "DESK", "sits")],
    form: ["DEPT ||--|{ EMP : employs", "EMP }o--|| ROLE : holds", "EMP |o--o| DESK : sits"] },
  { nodes: names("BOOK", "AUTHOR", "ISBN"), edges: [ee("BOOK", "}|--|{", "AUTHOR", "written"), ee("BOOK", "||--o|", "ISBN", "has")],
    form: ["BOOK }|--|{ AUTHOR : written", "BOOK ||--o| ISBN : has"] },
  { nodes: names("SHOP", "ITEM"), edges: [ee("SHOP", "||--o{", "ITEM", "sells")],
    extras: [freeText("a1", "string", 240, 30), freeText("a2", "sku", 300, 30), freeText("a3", "name", 60, 30)],
    form: ["SHOP ||--o{ ITEM : sells"] },
  { nodes: names("PAPA", "QUEB", "ROME"),
    edges: [ee("PAPA", "||--o{", "QUEB", "first"), ee("PAPA", "||--o{", "ROME", "second"), ee("QUEB", "}o--o{", "ROME", "third")],
    form: ["PAPA ||--o{ QUEB : first", "PAPA ||--o{ ROME : second", "QUEB }o--o{ ROME : third"] },
  { nodes: names("ROOT", "LEAF"), edges: [ee("ROOT", "||--||", "LEAF", "only")], form: ["ROOT ||--|| LEAF : only"] },
];

function msg(from, to, text, head = "arrow", dotted = false) {
  return [from, to, text, head, dotted];
}

const SEQUENCES = [
  { parts: names("Alice", "Bob"), messages: [msg("Alice", "Bob", "Hello"), msg("Bob", "Alice", "Hi", "arrow", true)],
    form: ["Alice ->> Bob : Hello", "Bob -->> Alice : Hi"] },
  { parts: names("A", "B", "C"), messages: [msg("A", "B", "one"), msg("B", "C", "two"), msg("C", "A", "three", "arrow", true)],
    form: ["A ->> B : one", "B ->> C : two", "C -->> A : three"] },
  { parts: names("User", "Web", "API"),
    messages: [msg("User", "Web", "open"), msg("Web", "API", "get"), msg("API", "Web", "data", "arrow", true), msg("Web", "User", "page", "arrow", true)],
    form: ["User ->> Web : open", "Web ->> API : get", "API -->> Web : data", "Web -->> User : page"] },
  { parts: names("A", "B"),
    messages: [msg("A", "B", "solid open", null), msg("A", "B", "dotted open", null, true), msg("A", "B", "cross"), msg("A", "B", "dotted cross", "arrow", true)],
    form: ["A -> B : solid open", "A --> B : dotted open", "A ->> B : cross", "A -->> B : dotted cross"] },
  { parts: names("A", "B"), messages: [msg("A", "B", "async"), msg("B", "A", "async back", "arrow", true), msg("A", "A", "self")],
    form: ["A ->> B : async", "B -->> A : async back", "A ->> A : self"] },
  { parts: [["P", "Page"], ["S", "Server"]], messages: [msg("P", "S", "send"), msg("S", "P", "sent", "arrow", true)],
    extras: [{ id: "note", type: "rectangle", x: 40, y: 260, width: 220, height: 40 }, { id: "L-note", type: "text", x: 120, y: 270, width: 40, height: 20, text: "done", containerId: "note" }],
    form: ["Page ->> Server : send", "Server -->> Page : sent"] },
  { parts: names("A", "B"), messages: [msg("A", "B", "req"), msg("B", "A", "ping"), msg("A", "B", "bye")],
    extras: loopFrame("loop1", "loop", 60, 160, 220, 60), form: ["A ->> B : req", "B ->> A : ping", "A ->> B : bye"] },
  { parts: names("A", "B"), messages: [msg("A", "B", "ask"), msg("B", "A", "yes", "arrow", true), msg("B", "A", "no", "arrow", true)],
    extras: loopFrame("alt1", "alt", 60, 160, 220, 120), form: ["A ->> B : ask", "B -->> A : yes", "B -->> A : no"] },
  { parts: names("A", "B", "C", "D"), messages: [msg("A", "B", "start"), msg("A", "C", "work"), msg("A", "D", "work")],
    extras: loopFrame("par1", "par", 60, 160, 620, 120), form: ["A ->> B : start", "A ->> C : work", "A ->> D : work"] },
  { parts: names("A", "B", "C"),
    messages: [msg("A", "B", "call"), msg("B", "C", "nested"), msg("C", "B", "ret", "arrow", true), msg("B", "A", "ret", "arrow", true)],
    extras: [{ id: "act1", type: "rectangle", x: 270, y: 120, width: 10, height: 200 }, { id: "act2", type: "rectangle", x: 470, y: 180, width: 10, height: 80 }],
    form: ["A ->> B : call", "B ->> C : nested", "C -->> B : ret", "B -->> A : ret"] },
  { parts: names("A", "B"), messages: [msg("A", "B", "same"), msg("A", "B", "same"), msg("B", "A", "end", "arrow", true)],
    form: ["A ->> B : same", "A ->> B : same", "B -->> A : end"] },
  { parts: names("Client", "Server", "Auth"),
    messages: [msg("Client", "Server", "login"), msg("Server", "Auth", "refresh"), msg("Auth", "Server", "new", "arrow", true), msg("Server", "Client", "ok", "arrow", true)],
    extras: [...loopFrame("opt1", "opt", 260, 160, 400, 120), { id: "note", type: "rectangle", x: 160, y: 400, width: 100, height: 40 },
      { id: "L-note", type: "text", x: 170, y: 410, width: 40, height: 20, text: "saved", containerId: "note" }],
    form: ["Client ->> Server : login", "Server ->> Auth : refresh", "Auth -->> Server : new", "Server -->> Client : ok"] },
];

const GRAPH_KINDS = [["flowchart", FLOWCHARTS], ["class", CLASSES], ["state", STATES], ["er", ERS]];

function graphCase(kind, diagram) {
  return graphFigure(kind, diagram.nodes, diagram.edges, diagram.extras || []);
}

// Why: The third measure of 4.8: the first edge gets another end, a box with another text than both ends.
function rewiredFirstEdge(elements, diagram) {
  const [from, to] = diagram.edges[0];
  const textOf = (id) => diagram.nodes.find((node) => node[0] === id)[1];
  const other = diagram.nodes.map((node) => node[0]).find((id) => id !== from && id !== to
    && textOf(id) !== textOf(to) && textOf(id) !== textOf(from));
  if (!other) return null;
  return elements.map((element) => (element.id === "e1" ? { ...element, endBinding: { elementId: other, focus: 0, gap: 1 } } : element));
}

for (const [kind, diagrams] of GRAPH_KINDS) {
  // Spec: IMPS-235
  test(`${kind}: 12 diagrams read back to their Mermaid lines, sorted (FR-305)`, () => {
    assert.equal(diagrams.length, 12);
    diagrams.forEach((diagram, index) => {
      assert.deepEqual(formOf(graphCase(kind, diagram), kind), [...diagram.form].sort(), `${kind} ${index + 1}`);
    });
  });

  // Spec: IMPS-235
  test(`${kind}: a whole move by (300, 200) keeps the form of all 12 (FR-305)`, () => {
    diagrams.forEach((diagram, index) => {
      const elements = graphCase(kind, diagram);
      assert.deepEqual(formOf(moved(elements, 300, 200), kind), formOf(elements, kind), `${kind} ${index + 1}`);
    });
  });

  // Spec: IMPS-235
  test(`${kind}: an end moved to another box and a changed label are seen (FR-305)`, () => {
    let rewires = 0;
    let labels = 0;
    diagrams.forEach((diagram, index) => {
      const elements = graphCase(kind, diagram);
      const before = formOf(elements, kind);
      const rewired = rewiredFirstEdge(elements, diagram);
      if (rewired) {
        rewires += 1;
        const change = formDifference(before, formOf(rewired, kind));
        assert.deepEqual([change.removed.length, change.added.length], [1, 1], `${kind} ${index + 1} rewire`);
      }
      const labelled = elements.find((element) => element.type === "text" && /^e\d+$/.test(String(element.containerId)));
      if (labelled) {
        labels += 1;
        const relabelled = elements.map((element) => (element === labelled ? { ...element, text: "changed" } : element));
        assert.notDeepEqual(formOf(relabelled, kind), before, `${kind} ${index + 1} label`);
      }
    });
    assert.ok(rewires >= 8, `${kind}: ${rewires} rewires`);
    assert.ok(labels >= 4, `${kind}: ${labels} labels`);
  });
}

// Spec: IMPS-235
test("sequence: 12 diagrams read back in order from top to bottom, by the nearest lifelines (FR-305)", () => {
  assert.equal(SEQUENCES.length, 12);
  SEQUENCES.forEach((diagram, index) => {
    assert.deepEqual(formOf(sequenceFigure(diagram.parts, diagram.messages, diagram.extras || []), "sequence"), diagram.form, `sequence ${index + 1}`);
  });
});

// Spec: IMPS-235
test("sequence: a whole move keeps the form; a swap of two arrows and a changed label are seen (FR-305)", () => {
  SEQUENCES.forEach((diagram, index) => {
    const elements = sequenceFigure(diagram.parts, diagram.messages, diagram.extras || []);
    const form = formOf(elements, "sequence");
    assert.deepEqual(formOf(moved(elements, 300, 200), "sequence"), form, `sequence ${index + 1} move`);
    const swapped = elements.map((element) => {
      if (element.id === "m1") return { ...element, y: element.y + 60 };
      if (element.id === "m2") return { ...element, y: element.y - 60 };
      return element;
    });
    if (form[0] !== form[1]) assert.notDeepEqual(formOf(swapped, "sequence"), form, `sequence ${index + 1} swap`);
    const relabelled = elements.map((element) => (element.id === "L-m1" ? { ...element, text: "changed" } : element));
    assert.notDeepEqual(formOf(relabelled, "sequence"), form, `sequence ${index + 1} label`);
  });
});

// Spec: IMPS-235, FR-948
test("sequence: lifelines are the vertical solid lines; a sequence with arrows and no lifeline cannot be read (FR-948)", () => {
  const elements = sequenceFigure(names("A", "B"), [msg("A", "B", "x")], loopFrame("f", "loop", 60, 100, 200, 60));
  assert.deepEqual(lifelineIdsOf(summarizeBoard(elements)), ["A-life", "B-life"]);
  const noLifeline = elements.filter((element) => !element.id.endsWith("-life"));
  assert.equal(formOf(noLifeline, "sequence"), null);
});

// Spec: IMPS-235, FR-948
test("boundaries: other kinds, an empty figure, a line with one end, a deleted line, and a box of a Person (FR-305, FR-948)", () => {
  assert.equal(isFormKind("pie"), false);
  assert.equal(figureForm(new Map(), "pie"), null);
  assert.deepEqual(figureForm(new Map(), "flowchart"), []);
  assert.deepEqual(figureForm([], "sequence"), []);
  const elements = graphCase("flowchart", FLOWCHARTS[0]);
  const oneEnd = elements.map((element) => (element.id === "e1" ? { ...element, endBinding: null } : element));
  assert.deepEqual(formOf(oneEnd, "flowchart"), ["Check --> Done"]);
  const deleted = elements.map((element) => (element.id === "e2" ? { ...element, isDeleted: true } : element));
  assert.deepEqual(formOf(deleted, "flowchart"), ["Start --> Check"]);
  const board = summarizeBoard([...elements, { id: "P", type: "rectangle", x: 900, y: 0, width: 80, height: 40 },
    { id: "L-P", type: "text", x: 910, y: 10, width: 30, height: 20, text: "Mine", containerId: "P" }]);
  const members = new Map([...board].filter(([id]) => id !== "P" && id !== "L-P"));
  members.set("e2", { ...board.get("e2"), endId: "P" });
  assert.deepEqual(figureForm(members, "flowchart", board), ["Check --> Mine", "Start --> Check"]);
});

// Spec: IMPS-235
test("formDifference keeps the order of a sequence and lists only the lines that changed (FR-305)", () => {
  assert.deepEqual(formDifference(["a", "b", "c"], ["b", "a", "c"]), { removed: ["a"], added: ["a"] });
  assert.deepEqual(formDifference(["a", "b"], ["a", "b"]), { removed: [], added: [] });
  assert.deepEqual(formDifference([], ["x"]), { removed: [], added: ["x"] });
  assert.deepEqual(formDifference(["x", "y"], []), { removed: ["x", "y"], added: [] });
});

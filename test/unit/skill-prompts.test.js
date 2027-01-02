"use strict";

// Summary: Checks the product prompts (skills/*/SKILL.md) for the instructions of the main scenes: open a board, answer a Send, propose and draw a frame, and draw a diagram.
// Why: A model cannot run in a unit test (R2 Prompt Engineering asks for input and expected output), so each scene is a table of the instruction lines that the prompt must hold, in order where the order matters, with the tools and their inputs from mcp-tools.schema.json.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SKILLS_DIR = path.join(__dirname, "..", "..", "skills");
const MCP_TOOLS_SCHEMA = require("../../docs/schema/mcp-tools.schema.json");
const DRAWING_SCHEMA = require("../../docs/schema/drawing.schema.json");
const TOOL_INPUTS = new Map(MCP_TOOLS_SCHEMA.oneOf.map((call) => {
  const toolName = call.properties.name.const;
  return [toolName, Object.keys(MCP_TOOLS_SCHEMA.$defs[toolName].properties)];
}));
const SPEC_COMMENT = /<!--\s*Spec:([^>]*)-->/g;
const THINKING_SKILLS = Object.freeze(["five-whys", "issue-driven", "four-forms"]);

// Why: Each step names what the prompt holds (holds), the text of the instruction (pattern, one line), the tool calls it names with their inputs (calls), and the FRs that the line implements and so cites in its Spec comment (cites).
const OPEN_BOARD_SCENE = Object.freeze({
  skill: "talk-on-board",
  sequence: [
    { holds: "list_boards first", pattern: /`list_boards` shows the ids and titles/, calls: { list_boards: [] }, cites: [] },
    { holds: "open_board, or create_board for a new topic", pattern: /call `open_board` with `board` \(the id\); else call `create_board` with `id` and `title`/, calls: { open_board: ["board"], create_board: ["id", "title"] }, cites: ["FR-050"] },
    { holds: "the Monitor with the exact watch: line", pattern: /Start a Monitor \(timeout 1800000 ms\) with the exact command of the `watch:` line of the reply/, calls: {}, cites: ["FR-052"] },
    { holds: "the restart of the Monitor, kept out of the talk", pattern: /When the Monitor times out and the board still runs, start it again with the same command, then call `read_status`; keep the restart out of the talk with the user/, calls: { read_status: [] }, cites: ["FR-882", "FR-1152"] },
    { holds: "the one sentence about the Monitor, with no time limit", pattern: /say in the user's language "I keep a connection to the board, so your Sends reach me\." and name no time limit/, calls: {}, cites: ["FR-1153"] },
    { holds: "the greeting on the board", pattern: /Greet with `write_answer`/, calls: { write_answer: [] }, cites: [] },
    { holds: "the warning that anyone with the link can change the board", pattern: /Anyone with the link can see and change the board/, calls: {}, cites: ["FR-051"] },
  ],
  rules: [
    { holds: "the kept folder, told once", pattern: /If the reply has `keptFolder=NAME`, tell the user once/, calls: {}, cites: ["FR-1055"] },
    { holds: "the notice, passed on once", pattern: /If the reply has a `notice:` line, pass the text on to the user once/, calls: {}, cites: ["FR-1074"] },
  ],
});

const ANSWER_SEND_SCENE = Object.freeze({
  skill: "talk-on-board",
  sequence: [
    { holds: "the call of nextCall: read_messages with sentAtMs", pattern: /`MessagesSent` \(the person pressed Send\): make the call in `nextCall` of the line \(`read_messages` with the `atMs` of the line as `sentAtMs`, and with `board`\)/, calls: { read_messages: ["sentAtMs", "board"] }, cites: [] },
    { holds: "the msg lines before the chg lines", pattern: /Read the `msg` lines first, then the `chg` lines/, calls: {}, cites: [] },
    { holds: "a Screenshot for a marked drawing", pattern: /`isScreenshotNeeded=true` marks a drawing to look at with `take_screenshot`/, calls: { take_screenshot: [] }, cites: [] },
    { holds: "one answer with write_answer", pattern: /Then answer once with `write_answer`/, calls: { write_answer: [] }, cites: [] },
  ],
  rules: [
    { holds: "an answer to an Auto send", pattern: /`MessageReceived` or `MessageEdited` \(Auto send\): answer the text/, calls: {}, cites: ["FR-053"] },
    { holds: "reads report activity automatically and an accepted current Answer waits for work calls to settle", pattern: /Read tools show `reading` automatically\..*Three seconds after the current read reply, the board shows `working`.*An accepted `write_answer` sets `waiting` when it still belongs to the current post and all work calls have settled\. A finished `open_board` or `create_board`, also a failed one, sets `waiting` under the same condition\. `read_status` leaves the mark alone\. These automatic changes need no extra `show_activity` call\./, calls: { write_answer: [], read_status: [], show_activity: [] }, cites: [] },
    { holds: "a silent answer to the alive check using work at answer time", pattern: /`AliveCheckRequested`: silently call `show_activity` in the same session for the `board` of the Event\..*Answer `waiting`.*including after a reply in the Claude Code chat\. Report the work at answer time\./, calls: { show_activity: ["board"] }, cites: ["FR-1211"] },
    { holds: "the answer on the board, also when it is long", pattern: /When the person writes on the board, answer on the board, also when the answer is long/, calls: {}, cites: ["FR-1154"] },
    { holds: "the chat only for a permission, a command, or on request", pattern: /Use the chat only for a permission, for a command that the user runs, or when the person asks for the chat/, calls: {}, cites: ["FR-1154"] },
    { holds: "!= for not equal", pattern: /Write `!=` for "not equal", never the sign itself/, calls: {}, cites: ["FR-124"] },
    { holds: "the answer just below the text, one step to the left", pattern: /the person's text on the right, and your answer just below it, one step to the left \(`write_answer` without `at` puts it there\)/, calls: { write_answer: ["at"] }, cites: ["FR-255"] },
    { holds: "the drawings toward the right and down", pattern: /Put drawings toward the right and down/, calls: {}, cites: ["FR-255"] },
  ],
});

const PROPOSE_FRAME_SCENE = Object.freeze({
  skill: "consult-on-board",
  sequence: [
    { holds: "an offer of one or two frameworks before an unnamed frame", pattern: /Before you draw a frame the person did not name, offer one or two in one line/, calls: {}, cites: ["FR-328"] },
    { holds: "the free space from read_board", pattern: /Find free space: `read_board` with `fields`/, calls: { read_board: ["fields"] }, cites: [] },
    { holds: "draw_framework with the framework, the subject, the language, the place and the examples", pattern: /Call `draw_framework` with `framework` \(the `id`\), `subject` .*`language` .*`at`, and `examples`/, calls: { draw_framework: ["framework", "subject", "language", "at", "examples"] }, cites: ["FR-336"] },
    { holds: "one Screenshot of the frame by its title", pattern: /Call `take_screenshot` once with `focusId` set to `<idPrefix>-title`/, calls: { take_screenshot: ["focusId"] }, cites: ["FR-339"] },
  ],
  rules: [
    { holds: "a named framework drawn at once", pattern: /If the person names a framework \("show me a 3C"\), draw it at once/, calls: {}, cites: ["FR-330"] },
    { holds: "a search by the words and the form of the person", pattern: /look for it by the person's words in `name`, `guide`, and `whenToUse`, and by the form the person describes/, calls: {}, cites: ["FR-331"] },
    { holds: "the nearest framework, named to the person", pattern: /Use the nearest framework of the data, and say which one you picked/, calls: {}, cites: ["FR-331"] },
    { holds: "draw_framework for each framework, draw_table for data only", pattern: /Draw only frameworks, and draw each one with `draw_framework`\. Never draw a framework with `draw_table`: `draw_table` is for data and facts only/, calls: { draw_framework: [], draw_table: [] }, cites: ["FR-1157", "FR-1158"] },
    { holds: "the word Proposal in the title of a proposal", pattern: /write the word Proposal, in the person's language, in the title of the drawing/, calls: {}, cites: ["FR-1160"] },
  ],
});

const TALK_DRAW_FRAMEWORK_SCENE = Object.freeze({
  skill: "talk-on-board",
  sequence: [],
  rules: [
    { holds: "draw_framework for a framework", pattern: /`draw_framework` with `framework` \(the id\), `subject`, and `language`/, calls: { draw_framework: ["framework", "subject", "language"] }, cites: ["FR-1157"] },
    { holds: "never draw_table for a framework", pattern: /Never draw a framework with `draw_table`/, calls: { draw_table: [] }, cites: ["FR-1157"] },
    { holds: "draw_table for data and facts only", pattern: /A table of data and facts only \(a budget, a list of values\): `draw_table` with `rows`, or with `file` and `blockNumber`/, calls: { draw_table: ["rows", "file", "blockNumber"] }, cites: ["FR-1158"] },
    { holds: "the title of a table in tableTitle or a merged first row", pattern: /Put its title in `tableTitle`, or in a first row with `mergesFirstRowCells: true`; never in a row of empty cells/, calls: { draw_table: ["tableTitle", "mergesFirstRowCells"] }, cites: ["FR-1159"] },
    { holds: "the word Proposal in the title of a proposal", pattern: /write the word Proposal, in the person's language, in the title of the drawing/, calls: {}, cites: ["FR-1160"] },
    { holds: "the words of the person and the terms of the system in a diagram", pattern: /write the person's words in it, and explain in the diagram each term of this system that it needs/, calls: {}, cites: ["FR-1156"] },
  ],
});

const DRAW_DIAGRAM_SCENE = Object.freeze({
  skill: "talk-on-board",
  sequence: [
    { holds: "draw_mermaid with source for new Mermaid diagrams, including after a correction", pattern: /A new flowchart, state, class, ER, or sequence diagram that is in no file: always use `draw_mermaid` with `source`, even if an earlier drawing needed a correction\./, calls: { draw_mermaid: ["source"] }, cites: ["FR-642"] },
    { holds: "one Screenshot after the drawing", pattern: /After a drawing, call `take_screenshot` exactly once with `focusId` on the drawing and look/, calls: { take_screenshot: ["focusId"] }, cites: ["FR-643"] },
    { holds: "the own mistakes fixed with edit_items or undo_operation", pattern: /Fix your own mistakes with `edit_items` or `undo_operation`/, calls: { edit_items: [], undo_operation: [] }, cites: ["FR-113"] },
    { holds: "the answer after the Screenshot", pattern: /Then write the answer/, calls: {}, cites: ["FR-644"] },
  ],
  rules: [
    { holds: "draw_mermaid with the file and the block of a spec diagram", pattern: /`draw_mermaid` with `file` \(the absolute path\) and `blockNumber`, or `file` and `heading`/, calls: { draw_mermaid: ["file", "blockNumber", "heading"] }, cites: [] },
    { holds: "draw_skeletons for shapes Mermaid cannot express, with bound box arrows", pattern: /Use `draw_skeletons` only for shapes Mermaid cannot express.*Bind arrows that join boxes with `start: \{id\}` and `end: \{id\}` using the box IDs\./, calls: { draw_skeletons: [] }, cites: ["FR-110", "FR-460"] },
    { holds: "meaningful color in a new drawing only on request", pattern: /In any new drawing, use a color with a meaning only when the person asks\./, calls: {}, cites: ["FR-1285"] },
  ],
});

function thinkingSkillDrawScene(skill) {
  return Object.freeze({
    skill,
    sequence: [],
    rules: [
      { holds: "draw_framework for each framework", pattern: /draw each framework of the `frameworks\.json` of `consult-on-board` with `draw_framework`/, calls: { draw_framework: [] }, cites: ["FR-1157"] },
      { holds: "draw_table for data and facts only", pattern: /a table only for data and facts with `draw_table`/, calls: { draw_table: [] }, cites: ["FR-1158"] },
      { holds: "the word Proposal in the title of a proposal", pattern: /write the word Proposal, in the person's language, in its title/, calls: {}, cites: ["FR-1160"] },
    ],
  });
}

function promptTextOf(skill) {
  return fs.readFileSync(path.join(SKILLS_DIR, skill, "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
}

function lineNumberAt(text, offset) {
  return text.slice(0, offset).split("\n").length;
}

function findStep(text, step, fromOffset) {
  const pattern = new RegExp(step.pattern.source, "g");
  pattern.lastIndex = fromOffset;
  const match = pattern.exec(text);
  if (match === null) return null;
  const line = lineNumberAt(text, match.index);
  return { end: match.index + match[0].length, line, lineText: text.split("\n")[line - 1] };
}

// Why: The sequence steps must come in their order; the rules may stand anywhere in the prompt.
function locateScene(scene) {
  const text = promptTextOf(scene.skill);
  const located = [];
  let fromOffset = 0;
  for (const step of scene.sequence) {
    const found = findStep(text, step, fromOffset);
    assert.ok(found, `skills/${scene.skill}/SKILL.md holds no "${step.holds}" after line ${lineNumberAt(text, fromOffset)}`);
    located.push({ step, found });
    fromOffset = found.end;
  }
  for (const step of scene.rules) {
    const found = findStep(text, step, 0);
    assert.ok(found, `skills/${scene.skill}/SKILL.md holds no "${step.holds}"`);
    located.push({ step, found });
  }
  return located;
}

function assertToolCalls(scene, { step, found }) {
  for (const [toolName, inputNames] of Object.entries(step.calls)) {
    assert.ok(TOOL_INPUTS.has(toolName), `${toolName} is no tool of mcp-tools.schema.json`);
    assert.ok(found.lineText.includes(`\`${toolName}\``), `skills/${scene.skill}/SKILL.md:${found.line} does not name ${toolName}`);
    for (const inputName of inputNames) {
      assert.ok(TOOL_INPUTS.get(toolName).includes(inputName), `${inputName} is no input of ${toolName}`);
      assert.ok(found.lineText.includes(`\`${inputName}`), `skills/${scene.skill}/SKILL.md:${found.line} does not name the input ${inputName}`);
    }
  }
}

function assertSceneHolds(scene) {
  for (const located of locateScene(scene)) assertToolCalls(scene, located);
}

function specIdsOfLine(lineText) {
  return [...lineText.matchAll(SPEC_COMMENT)].flatMap((comment) => comment[1].split(",").map((id) => id.trim()));
}

function uncitedIdsOf(scene) {
  return locateScene(scene).flatMap(({ step, found }) => {
    const cited = specIdsOfLine(found.lineText);
    return step.cites.filter((id) => !cited.includes(id)).map((id) => `skills/${scene.skill}/SKILL.md:${found.line} ${id}`);
  });
}

// Spec: UC-1.OK, FR-050, FR-051, FR-052, FR-882, FR-1152, FR-1153, FR-1055, FR-1074, IMPS-442, IMPS-444, IMPS-445, IMPS-446, IMPS-701, IMPS-702, IMPS-608, IMPS-638
test("given the talk-on-board prompt, when a board opens, then the prompt holds list_boards, open_board or create_board, the Monitor, the greeting and the warning in this order", () => {
  assertSceneHolds(OPEN_BOARD_SCENE);
});

// Spec: FR-052, FR-882, IMPS-445, IMPS-446
test("should cite in each line of the open scene the FR that the line implements", () => {
  assert.deepEqual(uncitedIdsOf(OPEN_BOARD_SCENE), []);
});

// Spec: UC-11.OK, FR-145, FR-077, FR-053, FR-1154, FR-124, FR-255, FR-180, FR-1113, FR-1114, IMPS-447, IMPS-703, IMPS-173, IMPS-462, IMPS-678
test("given the talk-on-board prompt, when a Send arrives, then the prompt holds read_messages with sentAtMs, the msg and chg lines, the Screenshot and one write_answer in this order, and the rules of the answer", () => {
  assertSceneHolds(ANSWER_SEND_SCENE);
});

// Spec: FR-255, IMPS-462
test("should cite in each line of the Send scene the FR that the line implements", () => {
  assert.deepEqual(uncitedIdsOf(ANSWER_SEND_SCENE), []);
});

// Spec: UC-25.OK, FR-328, FR-330, FR-331, FR-336, FR-339, FR-1157, FR-1158, FR-1160, IMPS-480, IMPS-482, IMPS-483, IMPS-491, IMPS-494, IMPS-706, IMPS-707, IMPS-709
test("given the consult-on-board prompt, when a frame is proposed, then the prompt holds the offer, read_board, draw_framework and one take_screenshot in this order, and the rules of the frame", () => {
  assertSceneHolds(PROPOSE_FRAME_SCENE);
});

// Spec: FR-328, FR-330, FR-331, FR-336, FR-339, FR-1157, FR-1158, FR-1160
test("should cite in each line of the frame scene the FR that the line implements", () => {
  assert.deepEqual(uncitedIdsOf(PROPOSE_FRAME_SCENE), []);
});

// Spec: UC-13.OK, FR-1156, FR-1157, FR-1158, FR-1159, FR-1160, IMPS-705, IMPS-706, IMPS-707, IMPS-708, IMPS-709
test("given the talk-on-board prompt, when a framework or a table is drawn, then the prompt holds draw_framework for a framework, draw_table for data only, the table title, and the word Proposal", () => {
  assertSceneHolds(TALK_DRAW_FRAMEWORK_SCENE);
  assert.deepEqual(uncitedIdsOf(TALK_DRAW_FRAMEWORK_SCENE), []);
});

// Spec: SCN-694, UC-13.OK, FR-110, FR-460, FR-642, FR-643, FR-113, FR-644, FR-1285, IMPS-240, IMPS-241, IMPS-242, IMPS-248
test("given the talk-on-board prompt, when a diagram is drawn, then the prompt holds draw_mermaid, one take_screenshot, the own fixes and the answer in this order", () => {
  assertSceneHolds(DRAW_DIAGRAM_SCENE);
  assert.deepEqual(uncitedIdsOf(DRAW_DIAGRAM_SCENE), []);
});

// Spec: UC-25.OK, FR-1157, FR-1158, FR-1160, IMPS-706, IMPS-707, IMPS-709
for (const skill of THINKING_SKILLS) {
  test(`given the ${skill} prompt, when it draws on the board, then the prompt holds draw_framework for a framework, draw_table for data only, and the word Proposal, each with its FR`, () => {
    const scene = thinkingSkillDrawScene(skill);
    assertSceneHolds(scene);
    assert.deepEqual(uncitedIdsOf(scene), []);
  });
}

// Spec: SCN-694, FR-1263, FR-1264, FR-1265, FR-1266, FR-1267, FR-1285
test("given the talk-on-board prompt, when diagrams and answers are changed or shown, then the prompt holds the instructions for each action", () => {
  const prompt = promptTextOf("talk-on-board");
  assert.match(prompt, /When tidying a diagram, keep its nodes, edges, labels, conditions, and colors\. Add a color or emphasis only when the person asks\./);
  assert.match(prompt, /If a content change seems needed, say so in the answer and ask first\./);
  assert.match(prompt, /`delete_items` removes items the person names/);
  assert.match(prompt, /To show the person a figure or an answer that is out of view: write the answer first, then call `scroll_view`/);
  assert.match(prompt, /Take no screenshot after an answer or a small edit\./);
});

// Spec: FR-151, IMPS-192
test("should name in backticks only tools of mcp-tools.schema.json in every SKILL.md", () => {
  for (const skill of fs.readdirSync(SKILLS_DIR)) {
    const file = path.join(SKILLS_DIR, skill, "SKILL.md");
    if (!fs.existsSync(file)) continue;
    const toolLikeNames = [...promptTextOf(skill).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]);
    assert.deepEqual(toolLikeNames.filter((name) => !TOOL_INPUTS.has(name)), [], `skills/${skill}/SKILL.md`);
  }
});

// Why: A field in backticks inside the parentheses around `edit_items` is a field that the prompt tells the Agent to send.
function editItemsFieldsOf(skill) {
  const lines = promptTextOf(skill).split("\n");
  const fields = [];
  lines.forEach((lineText, index) => {
    for (const group of lineText.matchAll(/`edit_items`\s*\(([^)]*)\)|\(([^)]*`edit_items`[^)]*)\)/g)) {
      for (const name of (group[1] || group[2]).matchAll(/`([A-Za-z]+)`/g)) fields.push({ line: index + 1, name: name[1] });
    }
  });
  return fields;
}

// Spec: FR-339, FR-910, FR-265, FR-486, IMPS-494, IMPS-524
test("given a SKILL.md line that names fields for edit_items, when the fields are read, then each field is an input of edit_items or a field of a change of drawing.schema.json", () => {
  const allowed = new Set([...TOOL_INPUTS.get("edit_items"), ...Object.keys(DRAWING_SCHEMA.$defs.change.properties)]);
  const unknown = [];
  for (const skill of fs.readdirSync(SKILLS_DIR)) {
    if (!fs.existsSync(path.join(SKILLS_DIR, skill, "SKILL.md"))) continue;
    for (const field of editItemsFieldsOf(skill)) {
      if (!allowed.has(field.name) && !TOOL_INPUTS.has(field.name)) unknown.push(`skills/${skill}/SKILL.md:${field.line} ${field.name}`);
    }
  }
  assert.deepEqual(unknown, []);
});

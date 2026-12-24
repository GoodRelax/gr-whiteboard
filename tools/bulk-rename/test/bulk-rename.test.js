"use strict";

// Summary: Tests bulk-rename: whole names, one-pass swaps and chains, plain words, refusals, and the command line on a copy of the fixture repository.

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { main } = require("../cli");
const { applyChanges, countRemaining, makePlan } = require("../lib/plan");
const { InputError, readGlossaryRenames, readRenameList } = require("../lib/renames");
const repoOnDisk = require("../lib/repo");

const FIXTURES = path.join(__dirname, "..", "fixtures");

function renamesOf(form, ...pairs) {
  return readRenameList(pairs.map(([from, to]) => ({ from, to, scope: { files: ["**"], form } })));
}

function planText(text, renames, file = "a.js") {
  return makePlan([{ path: file, text }], renames);
}

function renameText(text, renames, file = "a.js") {
  const plan = planText(text, renames, file);
  assert.deepEqual(plan.refusals, []);
  return applyChanges(text, plan.changes).text;
}

function copyFixtureRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bulk-rename-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(FIXTURES, "repo"), root, { recursive: true });
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  stageAll(root);
  return root;
}

function stageAll(root) {
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root, stdio: "ignore" });
}

function runCli(root, args, repo) {
  let stdout = "";
  let stderr = "";
  const code = main(["--root", root, ...args], FIXTURES, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } }, repo);
  return { code, stdout, stderr };
}

// Section: guarantee 1, a longer name never changes

// Spec: BR-1 (tools/bulk-rename/README.md)
test("an ID that starts a longer ID leaves the longer ID unchanged", () => {
  const renames = renamesOf("id", ["FR-01", "IMPS-7"], ["FR-23", "IMPS-8"]);
  assert.equal(renameText("// Spec: FR-01, FR-012, FR-23, FR-23a, NFR-01, FR-01-2\n", renames), "// Spec: IMPS-7, FR-012, IMPS-8, FR-23a, NFR-01, FR-01-2\n");
  assert.equal(renameText("| FR-01 | FR-012 |\nFR-23a FR-23.\n", renames, "a.md"), "| IMPS-7 | FR-012 |\nFR-23a IMPS-8.\n");
});

// Spec: BR-1, BR-3 (tools/bulk-rename/README.md)
test("given a rename of a use case, when the rename applies, then the marks of the use case move with it", () => {
  assert.equal(renameText("UC-1.OK UC-1 UC-12.OK", renamesOf("id", ["UC-1", "UC-5"]), "a.md"), "UC-5.OK UC-5 UC-12.OK");
});

// Spec: BR-3 (tools/bulk-rename/README.md)
test("given renames of a use case and of its mark, when the renames apply, then the rename of the mark wins for the mark", () => {
  assert.equal(renameText("UC-1.OK UC-1.RJ1", renamesOf("id", ["UC-1", "UC-5"], ["UC-1.OK", "UC-6.OK"]), "a.md"), "UC-6.OK UC-5.RJ1");
});

// Spec: BR-1 (tools/bulk-rename/README.md)
test("an identifier at the start, inside or at the end of a longer name leaves the longer name unchanged", () => {
  const code = "send(); sendCount; resend; send_all; $send; board.board_open; const s = \"board-open\"; `board-${send}`;";
  const plan = planText(code, renamesOf("identifier", ["send", "post"], ["board", "sheet"]));
  assert.equal(applyChanges(code, plan.changes).text, "post(); sendCount; resend; send_all; $send; sheet.board_open; const s = \"board-open\"; `board-${post}`;");
  assert.deepEqual(Object.keys(plan.longer).sort(), ["$send", "board-$", "board-open", "board_open", "resend", "sendCount", "send_all"]);
});

// Spec: BR-1 (tools/bulk-rename/README.md)
test("given code with a minus sign and a decrement next to a name, when the name is renamed, then the signs end the name", () => {
  assert.equal(renameText("x = total-1; total--; --total;", renamesOf("identifier", ["total", "sum"])), "x = sum-1; sum--; --sum;");
});

// Spec: BR-1 (tools/bulk-rename/README.md)
test("given a flag that starts a longer flag, when the flag is renamed, then only the whole flag changes", () => {
  const renames = renamesOf("identifier", ["--board", "--sheet"]);
  assert.equal(renameText("f(\"--board\", \"--board-id\", --board);", renames), "f(\"--sheet\", \"--board-id\", --board);");
});

// Spec: BR-1 (tools/bulk-rename/README.md)
test("the letter of an escape is no part of a name", () => {
  assert.equal(renameText("a = \"x\\nsend\"; b = /\\bsend\\b|^send$/; c = \"\\node\";", renamesOf("identifier", ["send", "post"], ["node", "item"])), "a = \"x\\npost\"; b = /\\bpost\\b|^post$/; c = \"\\node\";");
  assert.equal(renameText("a = \"x\\nsendIt now\"; b = \"\\tFR-01\";", renamesOf("id", ["FR-01", "FR-9"])), "a = \"x\\nsendIt now\"; b = \"\\tFR-9\";");
  assert.equal(renameText("a = \"x\\nsendIt\";", renamesOf("identifier", ["sendIt", "postIt"])), "a = \"x\\npostIt\";");
});

// Section: guarantee 2, one pass

// Spec: BR-2 (tools/bulk-rename/README.md)
test("a swap, a cycle of three and a chain apply in one pass, in any order of the list", () => {
  assert.equal(renameText("one(two, one)", renamesOf("identifier", ["one", "two"], ["two", "one"])), "two(one, two)");
  const cycle = [["abc", "bca"], ["bca", "cab"], ["cab", "abc"]];
  assert.equal(renameText("abc(bca, cab)", renamesOf("identifier", ...cycle)), "bca(cab, abc)");
  assert.equal(renameText("abc(bca, cab)", renamesOf("identifier", ...cycle.reverse())), "bca(cab, abc)");
  for (const chain of [[["FR-1", "FR-2"], ["FR-2", "FR-3"]], [["FR-2", "FR-3"], ["FR-1", "FR-2"]]]) {
    assert.equal(renameText("FR-1 FR-2 FR-12", renamesOf("id", ...chain), "a.md"), "FR-2 FR-3 FR-12");
  }
});

// Spec: BR-2, BR-9 (tools/bulk-rename/README.md)
test("after a swap the new names do not count as old names that remain", () => {
  const renames = renamesOf("id", ["FR-1", "FR-2"], ["FR-2", "FR-1"]);
  const { text, written } = applyChanges("FR-1 FR-2", planText("FR-1 FR-2", renames, "a.md").changes);
  assert.deepEqual(countRemaining([{ path: "a.md", text }], renames, new Map([["a.md", written]])), []);
  assert.equal(countRemaining([{ path: "a.md", text: `${text} FR-1` }], renames, new Map([["a.md", written]]))[0].count, 1);
});

// Section: forms

// Spec: BR-3 (tools/bulk-rename/README.md)
test("the form jsonKey changes quoted keys only, not a value, a case clause or a conditional", () => {
  const renames = renamesOf("jsonKey", ["send", "post"]);
  assert.equal(renameText("{ \"send\": \"send\", \"a\": { \"send\" : 1 }, \"sendCount\": 2 }", renames, "a.json"), "{ \"post\": \"send\", \"a\": { \"post\" : 1 }, \"sendCount\": 2 }");
  const code = "switch (k) { case \"send\": break; }\nx = k ? \"send\" : { // Why: `A`, b\n  \"send\": send, /* Why: C. */ 'send': 1 };\ny = \"{\\\"send\\\":1}\"; z = k ? a + \"send\" : 0;";
  assert.equal(renameText(code, renames), "switch (k) { case \"send\": break; }\nx = k ? \"send\" : { // Why: `A`, b\n  \"post\": send, /* Why: C. */ 'post': 1 };\ny = \"{\\\"post\\\":1}\"; z = k ? a + \"send\" : 0;");
  assert.equal(renameText("The \"send\": a word. `\"send\": 1`\n\n```json\n\"send\": 1\n```\n", renames, "a.md"), "The \"send\": a word. `\"post\": 1`\n\n```json\n\"post\": 1\n```\n");
});

// Section: plain words

// Spec: BR-4 (tools/bulk-rename/README.md)
test("an English word in a sentence is listed and never changed", () => {
  const renames = renamesOf("identifier", ["send", "post"]);
  const code = "// Why: We send a text with `send` and \"send\".\nsend(\"cannot send it\", \"send\", `please send ${send}`);";
  const plan = planText(code, renames);
  assert.equal(applyChanges(code, plan.changes).text, "// Why: We send a text with `post` and \"post\".\npost(\"cannot send it\", \"post\", `please send ${post}`);");
  assert.deepEqual(plan.listed.map((place) => [place.line, place.reason]), [[1, "word"], [2, "word"], [2, "word"]]);
  const prose = "# To send\n\nWe send.\n\n| send | We send |\n\n```gherkin\nWhen we send a text\n```\n\n\u300csend\u300d\u3092 send\u3059\u308b\n";
  const found = planText(prose, renames, "a.md");
  assert.equal(applyChanges(prose, found.changes).text, prose.replace("| send |", "| post |").replace("\u300csend\u300d", "\u300cpost\u300d"));
  assert.equal(found.listed.length, 5);
});

// Spec: BR-4 (tools/bulk-rename/README.md)
test("given code spans, when a name in them is renamed, then a sentence in a span is listed and a call or a command line in a span changes", () => {
  const text = "`next: ask; closing a board ends it` `ok open board=ID` `f(x, board)` `stop board` `--id board`\n";
  const plan = planText(text, renamesOf("identifier", ["board", "sheet"]), "a.md");
  assert.equal(applyChanges(text, plan.changes).text, "`next: ask; closing a board ends it` `ok open sheet=ID` `f(x, sheet)` `stop sheet` `--id sheet`\n");
  assert.equal(plan.listed.length, 1);
});

// Spec: BR-4 (tools/bulk-rename/README.md)
test("given a name that is no English word in a sentence, when the name is renamed, then the name changes", () => {
  assert.equal(renameText("// Why: The sendText call.\n", renamesOf("identifier", ["sendText", "postText"])), "// Why: The postText call.\n");
});

// Spec: BR-4 (tools/bulk-rename/README.md)
test("given isWord on a rename, when the name stands in a sentence, then isWord overrides the guess of an English word", () => {
  const scope = { files: ["**"], form: "identifier" };
  assert.equal(renameText("The grwb tool.", readRenameList([{ from: "grwb", to: "board", scope, isWord: false }]), "a.md"), "The board tool.");
  assert.equal(planText("The sendText call.", readRenameList([{ from: "sendText", to: "x", scope, isWord: true }]), "a.md").listed.length, 1);
});

// Spec: BR-5 (tools/bulk-rename/README.md)
test("a part of a file path is listed, because no file is renamed", () => {
  const plan = planText("require(\"./lib/sendText\"); f(\"sendText.js\"); a = b/sendText;", renamesOf("identifier", ["sendText", "postText"]));
  assert.deepEqual(plan.listed.map((place) => place.reason), ["path", "path"]);
  assert.equal(plan.changes.length, 1);
});

// Spec: BR-6 (tools/bulk-rename/README.md)
test("a JavaScript file that does not parse is read as sentences and reported", () => {
  const plan = planText("const = send(;", renamesOf("identifier", ["send", "post"]));
  assert.deepEqual([plan.unparsed, plan.changes.length, plan.listed.length], [["a.js"], 0, 1]);
});

// Section: refusals

// Spec: BR-7 (tools/bulk-rename/README.md)
test("one old name with two targets is refused with the places", () => {
  const { refusals, changes } = planText("a(); a();", renamesOf("identifier", ["a", "b"], ["a", "c"]));
  assert.equal(changes.length, 0);
  assert.deepEqual([refusals[0].kind, refusals[0].targets, refusals[0].places.length], ["two-targets", ["b", "c"], 2]);
  const apart = readRenameList([{ from: "a", to: "b", scope: { files: ["a.js"], form: "identifier" } }, { from: "a", to: "c", scope: { files: ["b.js"], form: "identifier" } }]);
  assert.deepEqual(makePlan([{ path: "a.js", text: "a" }, { path: "b.js", text: "a" }], apart).refusals, []);
});

// Spec: BR-7 (tools/bulk-rename/README.md)
test("given a target name that exists in the scope and is not renamed, when the plan is made, then the rename is refused with the place", () => {
  const { refusals } = planText("send(); post();", renamesOf("identifier", ["send", "post"]));
  assert.deepEqual([refusals[0].kind, refusals[0].places.length, refusals[0].places[0].column], ["target-exists", 1, 9]);
  const files = [{ path: "a.js", text: "send()" }, { path: "b.js", text: "post()" }];
  assert.equal(makePlan(files, renamesOf("identifier", ["send", "post"])).refusals[0].places[0].file, "b.js");
});

// Spec: BR-7 (tools/bulk-rename/README.md)
test("given a target name only in a sentence or not at all, when the plan is made, then the rename is not refused", () => {
  assert.deepEqual(planText("// Why: The post office.\nsend();", renamesOf("identifier", ["send", "post"])).refusals, []);
  assert.deepEqual(planText("post();", renamesOf("identifier", ["send", "post"])).refusals, []);
});

// Spec: BR-7 (tools/bulk-rename/README.md)
test("given two old names with one target, when the plan is made, then the renames are refused", () => {
  assert.equal(planText("FR-1 FR-2", renamesOf("id", ["FR-1", "FR-3"], ["FR-2", "FR-3"]), "a.md").refusals[0].kind, "same-target");
});

// Spec: BR-7, BR-11 (tools/bulk-rename/README.md)
test("given two former keys of one glossary term, when the renames apply, then both get the key of the term", () => {
  const glossary = JSON.parse(fs.readFileSync(path.join(FIXTURES, "glossary.json"), "utf8"));
  const options = { files: ["**"], exclude: [], form: "identifier", version: null };
  assert.equal(renameText("send(deliver)", readGlossaryRenames(glossary, options)), "post(post)");
});

// Spec: BR-11 (tools/bulk-rename/README.md)
test("given a version, when the glossary renames are read, then only the renames of that version are taken", () => {
  const glossary = JSON.parse(fs.readFileSync(path.join(FIXTURES, "glossary.json"), "utf8"));
  const options = { files: ["**"], exclude: [], form: "identifier", version: "0.8.0" };
  assert.deepEqual(readGlossaryRenames(glossary, options).map((entry) => entry.from), ["send"]);
});

// Spec: BR-8 (tools/bulk-rename/README.md)
test("given a bad rename list, when the list is read, then readRenameList throws InputError", () => {
  const scope = { files: ["**"], form: "id" };
  for (const list of [{}, [{ from: "FR-1", to: "FR-1", scope }], [{ from: "FR", to: "FR-1", scope }], [{ from: "FR-1", to: "FR-2", scope: { files: [], form: "id" } }], [{ from: "FR-1", to: "FR-2", scope: { files: ["**"], form: "word" } }], [{ from: "FR-1", to: "FR-2", scope, note: "x" }]]) {
    assert.throws(() => readRenameList(list), InputError);
  }
});

// Section: files and command line

// Spec: BR-9 (tools/bulk-rename/README.md)
test("the dry run lists the places and writes nothing", (t) => {
  const root = copyFixtureRepo(t);
  const before = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  const { code, stdout } = runCli(root, ["--renames", "renames.json", "--allow-dirty"]);
  assert.equal(code, 0);
  assert.match(stdout, /^bulk-rename 1\.0\.0 dry run: 3 renames, 4 files in the scope\n/);
  assert.match(stdout, /\n {2}src\/a\.js:3:10: FR-01 -> FR-23 \| \/\/ Spec: FR-01, FR-23\n/);
  assert.match(stdout, /\n {2}src\/a\.js:4:16: send \(plain word\) \| /);
  assert.match(stdout, /\n {2}sendCount: \d+\n/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.js"), "utf8"), before);
});

// Spec: BR-9 (tools/bulk-rename/README.md)
test("--write changes the files and counts the old names that remain per file", (t) => {
  const root = copyFixtureRepo(t);
  const { code, stdout } = runCli(root, ["--renames", "renames.json", "--write", "--json"], { ...repoOnDisk, listDirty: () => [] });
  assert.equal(code, 0);
  const sourceText = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  assert.match(sourceText, /\/\/ Spec: FR-23, FR-01\n\/\/ Why: People send a text, and `post` counts/);
  assert.match(sourceText, /const \{ post \} = require\("\.\/send"\);/);
  assert.match(sourceText, /board = \{ "post": post, board_open: true \}/);
  assert.match(sourceText, /case "post": return board\.post\(sendCount-1\)/);
  assert.match(sourceText, /"post" : "cannot send the text"/);
  const spec = fs.readFileSync(path.join(root, "docs", "spec.md"), "utf8");
  assert.match(spec, /\| FR-23 \| The system shall call "post" once\. \| UC-1\.OK \|\n\| FR-012 \|.*\| FR-23, FR-23a \|\n\| FR-01 \| See \[the code\]\(\.\.\/src\/send\.js\)/);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.remaining.map((row) => [row.file, row.old, row.count, row.isInScope]), [["docs/data.json", "send", 1, true], ["docs/spec.md", "send", 3, true], ["src/a.js", "send", 3, true]]);
});

// Spec: BR-7 (tools/bulk-rename/README.md)
test("--write refuses a file with uncommitted changes unless --allow-dirty is given", (t) => {
  const root = copyFixtureRepo(t);
  const file = path.join(root, "src", "send.js");
  const before = fs.readFileSync(file, "utf8");
  const refused = runCli(root, ["--renames", "renames.json", "--write"]);
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /\nrefused: uncommitted changes in 4 files to change/);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(runCli(root, ["--renames", "renames.json", "--write", "--allow-dirty"]).code, 0);
  assert.notEqual(fs.readFileSync(file, "utf8"), before);
});

// Spec: BR-7 (tools/bulk-rename/README.md)
test("a refusal writes no file at all", (t) => {
  const root = copyFixtureRepo(t);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "run", to: "start", scope: { files: ["src/**"], form: "identifier" } }, { from: "board", to: "kind", scope: { files: ["src/**"], form: "identifier" } }]));
  const before = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  const { code, stdout } = runCli(root, ["--renames", list, "--write", "--allow-dirty"]);
  assert.equal(code, 1);
  assert.match(stdout, /refused: kind, the new name of board, already exists in the scope: 3 places/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.js"), "utf8"), before);
});

const ENCODING_SAMPLES = Object.freeze({
  "crlf.md": Buffer.from("FR-01\r\nFR-012\nno end \u3042 FR-01"),
  "bom.md": Buffer.from("\ufeffFR-01\r\n"),
  "wide.txt": Buffer.from("\ufeffFR-01\r\n", "utf16le"),
  "shift.txt": Buffer.from([0x83, 0x41, 0x46, 0x52, 0x2d, 0x30, 0x31]),
});

function renameInEncodingSamples(t) {
  const root = copyFixtureRepo(t);
  for (const [name, bytes] of Object.entries(ENCODING_SAMPLES)) fs.writeFileSync(path.join(root, name), bytes);
  stageAll(root);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["*.md", "*.txt"], form: "id" } }]));
  return { root, ...runCli(root, ["--renames", list, "--write", "--allow-dirty"]) };
}

// Spec: BR-10 (tools/bulk-rename/README.md)
test("given files with CRLF, a byte order mark and UTF-16, when --write renames in them, then the line ends, the marks and the encodings stay", (t) => {
  const { root, code } = renameInEncodingSamples(t);
  assert.equal(code, 0);
  assert.deepEqual(fs.readFileSync(path.join(root, "crlf.md")), Buffer.from("FR-9\r\nFR-012\nno end \u3042 FR-9"));
  assert.deepEqual(fs.readFileSync(path.join(root, "bom.md")), Buffer.from("\ufeffFR-9\r\n"));
  assert.deepEqual(fs.readFileSync(path.join(root, "wide.txt")), Buffer.from("\ufeffFR-9\r\n", "utf16le"));
});

// Spec: BR-10, BR-9 (tools/bulk-rename/README.md)
test("given a file in no known encoding, when --write runs, then the report names the file as not read and the file stays", (t) => {
  const { root, code, stdout } = renameInEncodingSamples(t);
  assert.equal(code, 0);
  assert.match(stdout, /files in the scope not read [^:]*: shift\.txt\n/);
  assert.deepEqual(fs.readFileSync(path.join(root, "shift.txt")), ENCODING_SAMPLES["shift.txt"]);
  assert.match(stdout, /\nold names that remain outside the scope: 4\n/);
});

// Spec: BR-10 (tools/bulk-rename/README.md)
test("untracked files, temp/ and node_modules/ stay untouched", (t) => {
  const root = copyFixtureRepo(t);
  for (const folder of ["temp", "node_modules", "src/Temp"]) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    fs.writeFileSync(path.join(root, folder, "x.md"), "FR-01\n");
  }
  execFileSync("git", ["add", "--all", "--force"], { cwd: root, stdio: "ignore" });
  fs.writeFileSync(path.join(root, "new.md"), "FR-01\n");
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["**"], form: "id" } }]));
  assert.equal(runCli(root, ["--renames", list, "--write", "--allow-dirty"]).code, 0);
  for (const name of ["temp/x.md", "node_modules/x.md", "src/Temp/x.md", "new.md"]) assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "FR-01\n");
});

function copyGlossaryIntoRepo(t) {
  const root = copyFixtureRepo(t);
  const glossary = path.join(root, "docs", "glossary.json");
  fs.copyFileSync(path.join(FIXTURES, "glossary.json"), glossary);
  stageAll(root);
  return { root, glossary, args: ["--glossary", glossary, "--scope", "**", "--write", "--allow-dirty"] };
}

// Spec: BR-11 (tools/bulk-rename/README.md)
test("given a glossary with renames, when --glossary --write runs twice, then the first run renames and the second run changes nothing", (t) => {
  const { root, args } = copyGlossaryIntoRepo(t);
  const { code, stdout } = runCli(root, args);
  assert.equal(code, 0);
  assert.match(stdout, /\nold names with no place: 1 \(deliver\)\n/);
  const again = runCli(root, args);
  assert.equal(again.code, 0);
  assert.match(again.stdout, /\nchanged: 0 places in 0 files\n/);
});

// Spec: BR-11 (tools/bulk-rename/README.md)
test("given a tracked glossary in the scope, when --glossary --write runs, then the glossary keeps its rename history", (t) => {
  const { root, glossary, args } = copyGlossaryIntoRepo(t);
  assert.equal(runCli(root, args).code, 0);
  assert.equal(fs.readFileSync(glossary, "utf8"), fs.readFileSync(path.join(FIXTURES, "glossary.json"), "utf8"));
});

// Spec: BR-10 (tools/bulk-rename/README.md)
test("git answers are read without renamed, linked or submodule entries", () => {
  const entries = ["100644 a 0\tsrc/a b.js", "120000 a 0\tlink.js", "160000 a 0\tmodule", "100755 a 0\trun.sh", "100644 a 0\ttemp/x.js", ""];
  assert.deepEqual(repoOnDisk.parseStagedList(entries.join("\0")), ["run.sh", "src/a b.js"]);
  assert.deepEqual(repoOnDisk.parseStatus(" M src/a b.js\0A  new.js\0"), ["src/a b.js", "new.js"]);
});

// Spec: BR-8 (tools/bulk-rename/README.md)
test("given an unknown option, no input, or a glossary without a scope, when the command runs, then it exits with 2", (t) => {
  const root = copyFixtureRepo(t);
  assert.equal(runCli(root, ["--nope"]).code, 2);
  assert.equal(runCli(root, []).code, 2);
  assert.equal(runCli(root, ["--glossary", "glossary.json"]).code, 2);
});

// Spec: BR-8 (tools/bulk-rename/README.md)
test("given a scope that matches no tracked file, when the command runs, then the error names the rename", (t) => {
  const root = copyFixtureRepo(t);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["none/**"], form: "id" } }]));
  assert.match(runCli(root, ["--renames", list]).stderr, /the scope of FR-01 matches no tracked text file/);
});

// Spec: BR-8 (tools/bulk-rename/README.md)
test("given a root folder that is no top folder of a git repository, when the command runs, then the error says so", (t) => {
  const root = copyFixtureRepo(t);
  assert.match(runCli(path.join(root, "src"), ["--renames", "renames.json"]).stderr, /is not the top folder of a git repository/);
});

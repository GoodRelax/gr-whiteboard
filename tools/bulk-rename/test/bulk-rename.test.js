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

function rename(text, renames, file = "a.js") {
  const plan = planText(text, renames, file);
  assert.deepEqual(plan.refusals, []);
  return applyChanges(text, plan.changes).text;
}

function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bulk-rename-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(FIXTURES, "repo"), root, { recursive: true });
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  stage(root);
  return root;
}

function stage(root) {
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root, stdio: "ignore" });
}

function run(root, args, repo) {
  let stdout = "";
  let stderr = "";
  const code = main(["--root", root, ...args], FIXTURES, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } }, repo);
  return { code, stdout, stderr };
}

// Section: guarantee 1, a longer name never changes

test("an ID that starts a longer ID leaves the longer ID unchanged", () => {
  const renames = renamesOf("id", ["FR-01", "IMPS-7"], ["FR-23", "IMPS-8"]);
  assert.equal(rename("// Spec: FR-01, FR-012, FR-23, FR-23a, NFR-01, FR-01-2\n", renames), "// Spec: IMPS-7, FR-012, IMPS-8, FR-23a, NFR-01, FR-01-2\n");
  assert.equal(rename("| FR-01 | FR-012 |\nFR-23a FR-23.\n", renames, "a.md"), "| IMPS-7 | FR-012 |\nFR-23a IMPS-8.\n");
});

test("a mark moves with the use case, and a rename of the mark itself goes first", () => {
  assert.equal(rename("UC-1.OK UC-1 UC-12.OK", renamesOf("id", ["UC-1", "UC-5"]), "a.md"), "UC-5.OK UC-5 UC-12.OK");
  assert.equal(rename("UC-1.OK UC-1.RJ1", renamesOf("id", ["UC-1", "UC-5"], ["UC-1.OK", "UC-6.OK"]), "a.md"), "UC-6.OK UC-5.RJ1");
});

test("an identifier at the start, inside or at the end of a longer name leaves the longer name unchanged", () => {
  const code = "send(); sendCount; resend; send_all; $send; board.board_open; const s = \"board-open\"; `board-${send}`;";
  const plan = planText(code, renamesOf("identifier", ["send", "post"], ["board", "sheet"]));
  assert.equal(applyChanges(code, plan.changes).text, "post(); sendCount; resend; send_all; $send; sheet.board_open; const s = \"board-open\"; `board-${post}`;");
  assert.deepEqual(Object.keys(plan.longer).sort(), ["$send", "board-$", "board-open", "board_open", "resend", "sendCount", "send_all"]);
});

test("the minus sign and the decrement of code end a name, and a flag is a name of its own", () => {
  assert.equal(rename("x = total-1; total--; --total;", renamesOf("identifier", ["total", "sum"])), "x = sum-1; sum--; --sum;");
  const renames = renamesOf("identifier", ["--board", "--sheet"]);
  assert.equal(rename("f(\"--board\", \"--board-id\", --board);", renames), "f(\"--sheet\", \"--board-id\", --board);");
});

test("the letter of an escape is no part of a name", () => {
  assert.equal(rename("a = \"x\\nsend\"; b = /\\bsend\\b|^send$/; c = \"\\node\";", renamesOf("identifier", ["send", "post"], ["node", "item"])), "a = \"x\\npost\"; b = /\\bpost\\b|^post$/; c = \"\\node\";");
  assert.equal(rename("a = \"x\\nsendIt now\"; b = \"\\tFR-01\";", renamesOf("id", ["FR-01", "FR-9"])), "a = \"x\\nsendIt now\"; b = \"\\tFR-9\";");
  assert.equal(rename("a = \"x\\nsendIt\";", renamesOf("identifier", ["sendIt", "postIt"])), "a = \"x\\npostIt\";");
});

// Section: guarantee 2, one pass

test("a swap, a cycle of three and a chain apply in one pass, in any order of the list", () => {
  assert.equal(rename("one(two, one)", renamesOf("identifier", ["one", "two"], ["two", "one"])), "two(one, two)");
  const cycle = [["abc", "bca"], ["bca", "cab"], ["cab", "abc"]];
  assert.equal(rename("abc(bca, cab)", renamesOf("identifier", ...cycle)), "bca(cab, abc)");
  assert.equal(rename("abc(bca, cab)", renamesOf("identifier", ...cycle.reverse())), "bca(cab, abc)");
  for (const chain of [[["FR-1", "FR-2"], ["FR-2", "FR-3"]], [["FR-2", "FR-3"], ["FR-1", "FR-2"]]]) {
    assert.equal(rename("FR-1 FR-2 FR-12", renamesOf("id", ...chain), "a.md"), "FR-2 FR-3 FR-12");
  }
});

test("after a swap the new names do not count as old names that remain", () => {
  const renames = renamesOf("id", ["FR-1", "FR-2"], ["FR-2", "FR-1"]);
  const { text, written } = applyChanges("FR-1 FR-2", planText("FR-1 FR-2", renames, "a.md").changes);
  assert.deepEqual(countRemaining([{ path: "a.md", text }], renames, new Map([["a.md", written]])), []);
  assert.equal(countRemaining([{ path: "a.md", text: `${text} FR-1` }], renames, new Map([["a.md", written]]))[0].count, 1);
});

// Section: forms

test("the form jsonKey changes quoted keys only, not a value, a case clause or a conditional", () => {
  const renames = renamesOf("jsonKey", ["send", "post"]);
  assert.equal(rename("{ \"send\": \"send\", \"a\": { \"send\" : 1 }, \"sendCount\": 2 }", renames, "a.json"), "{ \"post\": \"send\", \"a\": { \"post\" : 1 }, \"sendCount\": 2 }");
  const code = "switch (k) { case \"send\": break; }\nx = k ? \"send\" : { // Why: `A`, b\n  \"send\": send, /* Why: C. */ 'send': 1 };\ny = \"{\\\"send\\\":1}\"; z = k ? a + \"send\" : 0;";
  assert.equal(rename(code, renames), "switch (k) { case \"send\": break; }\nx = k ? \"send\" : { // Why: `A`, b\n  \"post\": send, /* Why: C. */ 'post': 1 };\ny = \"{\\\"post\\\":1}\"; z = k ? a + \"send\" : 0;");
  assert.equal(rename("The \"send\": a word. `\"send\": 1`\n\n```json\n\"send\": 1\n```\n", renames, "a.md"), "The \"send\": a word. `\"post\": 1`\n\n```json\n\"post\": 1\n```\n");
});

// Section: plain words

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

test("a sentence inside a code span is listed, and a call or a command line inside a code span changes", () => {
  const text = "`next: ask; closing a board ends it` `ok open board=ID` `f(x, board)` `stop board` `--id board`\n";
  const plan = planText(text, renamesOf("identifier", ["board", "sheet"]), "a.md");
  assert.equal(applyChanges(text, plan.changes).text, "`next: ask; closing a board ends it` `ok open sheet=ID` `f(x, sheet)` `stop sheet` `--id sheet`\n");
  assert.equal(plan.listed.length, 1);
});

test("a name that is no English word changes in a sentence, and isWord overrides the guess", () => {
  assert.equal(rename("// Why: The sendText call.\n", renamesOf("identifier", ["sendText", "postText"])), "// Why: The postText call.\n");
  const scope = { files: ["**"], form: "identifier" };
  assert.equal(rename("The grwb tool.", readRenameList([{ from: "grwb", to: "board", scope, isWord: false }]), "a.md"), "The board tool.");
  assert.equal(planText("The sendText call.", readRenameList([{ from: "sendText", to: "x", scope, isWord: true }]), "a.md").listed.length, 1);
});

test("a part of a file path is listed, because no file is renamed", () => {
  const plan = planText("require(\"./lib/sendText\"); f(\"sendText.js\"); a = b/sendText;", renamesOf("identifier", ["sendText", "postText"]));
  assert.deepEqual(plan.listed.map((place) => place.reason), ["path", "path"]);
  assert.equal(plan.changes.length, 1);
});

test("a JavaScript file that does not parse is read as sentences and reported", () => {
  const plan = planText("const = send(;", renamesOf("identifier", ["send", "post"]));
  assert.deepEqual([plan.unparsed, plan.changes.length, plan.listed.length], [["a.js"], 0, 1]);
});

// Section: refusals

test("one old name with two targets is refused with the places", () => {
  const { refusals, changes } = planText("a(); a();", renamesOf("identifier", ["a", "b"], ["a", "c"]));
  assert.equal(changes.length, 0);
  assert.deepEqual([refusals[0].kind, refusals[0].targets, refusals[0].places.length], ["two-targets", ["b", "c"], 2]);
  const apart = readRenameList([{ from: "a", to: "b", scope: { files: ["a.js"], form: "identifier" } }, { from: "a", to: "c", scope: { files: ["b.js"], form: "identifier" } }]);
  assert.deepEqual(makePlan([{ path: "a.js", text: "a" }, { path: "b.js", text: "a" }], apart).refusals, []);
});

test("a target that exists and is not renamed is refused, and a target in a sentence is not", () => {
  const { refusals } = planText("send(); post();", renamesOf("identifier", ["send", "post"]));
  assert.deepEqual([refusals[0].kind, refusals[0].places.length, refusals[0].places[0].column], ["target-exists", 1, 9]);
  assert.deepEqual(planText("// Why: The post office.\nsend();", renamesOf("identifier", ["send", "post"])).refusals, []);
  assert.deepEqual(planText("post();", renamesOf("identifier", ["send", "post"])).refusals, []);
  const files = [{ path: "a.js", text: "send()" }, { path: "b.js", text: "post()" }];
  assert.equal(makePlan(files, renamesOf("identifier", ["send", "post"])).refusals[0].places[0].file, "b.js");
});

test("two old names with one target are refused, unless both are former keys of one term", () => {
  assert.equal(planText("FR-1 FR-2", renamesOf("id", ["FR-1", "FR-3"], ["FR-2", "FR-3"]), "a.md").refusals[0].kind, "same-target");
  const glossary = JSON.parse(fs.readFileSync(path.join(FIXTURES, "glossary.json"), "utf8"));
  const options = { files: ["**"], exclude: [], form: "identifier", version: null };
  assert.equal(rename("send(deliver)", readGlossaryRenames(glossary, options)), "post(post)");
  assert.deepEqual(readGlossaryRenames(glossary, { ...options, version: "0.8.0" }).map((entry) => entry.from), ["send"]);
});

test("a bad input names the entry", () => {
  const scope = { files: ["**"], form: "id" };
  for (const list of [{}, [{ from: "FR-1", to: "FR-1", scope }], [{ from: "FR", to: "FR-1", scope }], [{ from: "FR-1", to: "FR-2", scope: { files: [], form: "id" } }], [{ from: "FR-1", to: "FR-2", scope: { files: ["**"], form: "word" } }], [{ from: "FR-1", to: "FR-2", scope, note: "x" }]]) {
    assert.throws(() => readRenameList(list), InputError);
  }
});

// Section: files and command line

test("the dry run lists the places and writes nothing", (t) => {
  const root = makeRepo(t);
  const before = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  const { code, stdout } = run(root, ["--renames", "renames.json", "--allow-dirty"]);
  assert.equal(code, 0);
  assert.match(stdout, /^bulk-rename 1\.0\.0 dry run: 3 renames, 4 files in the scope\n/);
  assert.match(stdout, /\n {2}src\/a\.js:3:10: FR-01 -> FR-23 \| \/\/ Spec: FR-01, FR-23\n/);
  assert.match(stdout, /\n {2}src\/a\.js:4:16: send \(plain word\) \| /);
  assert.match(stdout, /\n {2}sendCount: \d+\n/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.js"), "utf8"), before);
});

test("--write changes the files and counts the old names that remain per file", (t) => {
  const root = makeRepo(t);
  const { code, stdout } = run(root, ["--renames", "renames.json", "--write", "--json"], { ...repoOnDisk, listDirty: () => [] });
  assert.equal(code, 0);
  const code2 = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  assert.match(code2, /\/\/ Spec: FR-23, FR-01\n\/\/ Why: People send a text, and `post` counts/);
  assert.match(code2, /const \{ post \} = require\("\.\/send"\);/);
  assert.match(code2, /board = \{ "post": post, board_open: true \}/);
  assert.match(code2, /case "post": return board\.post\(sendCount-1\)/);
  assert.match(code2, /"post" : "cannot send the text"/);
  const spec = fs.readFileSync(path.join(root, "docs", "spec.md"), "utf8");
  assert.match(spec, /\| FR-23 \| The system shall call "post" once\. \| UC-1\.OK \|\n\| FR-012 \|.*\| FR-23, FR-23a \|\n\| FR-01 \| See \[the code\]\(\.\.\/src\/send\.js\)/);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.remaining.map((row) => [row.file, row.old, row.count, row.isInScope]), [["docs/data.json", "send", 1, true], ["docs/spec.md", "send", 3, true], ["src/a.js", "send", 3, true]]);
});

test("--write refuses a file with uncommitted changes unless --allow-dirty is given", (t) => {
  const root = makeRepo(t);
  const file = path.join(root, "src", "send.js");
  const before = fs.readFileSync(file, "utf8");
  const refused = run(root, ["--renames", "renames.json", "--write"]);
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /\nrefused: uncommitted changes in 4 files to change/);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(run(root, ["--renames", "renames.json", "--write", "--allow-dirty"]).code, 0);
  assert.notEqual(fs.readFileSync(file, "utf8"), before);
});

test("a refusal writes no file at all", (t) => {
  const root = makeRepo(t);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "run", to: "start", scope: { files: ["src/**"], form: "identifier" } }, { from: "board", to: "kind", scope: { files: ["src/**"], form: "identifier" } }]));
  const before = fs.readFileSync(path.join(root, "src", "a.js"), "utf8");
  const { code, stdout } = run(root, ["--renames", list, "--write", "--allow-dirty"]);
  assert.equal(code, 1);
  assert.match(stdout, /refused: kind, the new name of board, already exists in the scope: 3 places/);
  assert.equal(fs.readFileSync(path.join(root, "src", "a.js"), "utf8"), before);
});

test("line ends, byte order marks and encodings stay, and a binary file is reported", (t) => {
  const root = makeRepo(t);
  const samples = { "crlf.md": Buffer.from("FR-01\r\nFR-012\nno end \u3042 FR-01"), "bom.md": Buffer.from("\ufeffFR-01\r\n"), "wide.txt": Buffer.from("\ufeffFR-01\r\n", "utf16le"), "shift.txt": Buffer.from([0x83, 0x41, 0x46, 0x52, 0x2d, 0x30, 0x31]) };
  for (const [name, bytes] of Object.entries(samples)) fs.writeFileSync(path.join(root, name), bytes);
  stage(root);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["*.md", "*.txt"], form: "id" } }]));
  const { code, stdout } = run(root, ["--renames", list, "--write", "--allow-dirty"]);
  assert.equal(code, 0);
  assert.match(stdout, /files in the scope not read [^:]*: shift\.txt\n/);
  assert.deepEqual(fs.readFileSync(path.join(root, "crlf.md")), Buffer.from("FR-9\r\nFR-012\nno end \u3042 FR-9"));
  assert.deepEqual(fs.readFileSync(path.join(root, "bom.md")), Buffer.from("\ufeffFR-9\r\n"));
  assert.deepEqual(fs.readFileSync(path.join(root, "wide.txt")), Buffer.from("\ufeffFR-9\r\n", "utf16le"));
  assert.deepEqual(fs.readFileSync(path.join(root, "shift.txt")), samples["shift.txt"]);
  assert.match(stdout, /\nold names that remain outside the scope: 4\n/);
});

test("untracked files, temp/ and node_modules/ stay untouched", (t) => {
  const root = makeRepo(t);
  for (const folder of ["temp", "node_modules", "src/Temp"]) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    fs.writeFileSync(path.join(root, folder, "x.md"), "FR-01\n");
  }
  execFileSync("git", ["add", "--all", "--force"], { cwd: root, stdio: "ignore" });
  fs.writeFileSync(path.join(root, "new.md"), "FR-01\n");
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["**"], form: "id" } }]));
  assert.equal(run(root, ["--renames", list, "--write", "--allow-dirty"]).code, 0);
  for (const name of ["temp/x.md", "node_modules/x.md", "src/Temp/x.md", "new.md"]) assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "FR-01\n");
});

test("the glossary gives the renames, and a tracked glossary keeps its history", (t) => {
  const root = makeRepo(t);
  const glossary = path.join(root, "docs", "glossary.json");
  fs.copyFileSync(path.join(FIXTURES, "glossary.json"), glossary);
  stage(root);
  const args = ["--glossary", glossary, "--scope", "**", "--write", "--allow-dirty"];
  const { code, stdout } = run(root, args);
  assert.equal(code, 0);
  assert.match(stdout, /\nold names with no place: 1 \(deliver\)\n/);
  assert.equal(fs.readFileSync(glossary, "utf8"), fs.readFileSync(path.join(FIXTURES, "glossary.json"), "utf8"));
  const again = run(root, args);
  assert.equal(again.code, 0);
  assert.match(again.stdout, /\nchanged: 0 places in 0 files\n/);
});

test("git answers are read without renamed, linked or submodule entries", () => {
  const entries = ["100644 a 0\tsrc/a b.js", "120000 a 0\tlink.js", "160000 a 0\tmodule", "100755 a 0\trun.sh", "100644 a 0\ttemp/x.js", ""];
  assert.deepEqual(repoOnDisk.parseStagedList(entries.join("\0")), ["run.sh", "src/a b.js"]);
  assert.deepEqual(repoOnDisk.parseStatus(" M src/a b.js\0A  new.js\0"), ["src/a b.js", "new.js"]);
});

test("a bad argument, a scope with no file and a folder that is no top folder exit 2", (t) => {
  const root = makeRepo(t);
  assert.equal(run(root, ["--nope"]).code, 2);
  assert.equal(run(root, []).code, 2);
  assert.equal(run(root, ["--glossary", "glossary.json"]).code, 2);
  const list = path.join(root, "list.json");
  fs.writeFileSync(list, JSON.stringify([{ from: "FR-01", to: "FR-9", scope: { files: ["none/**"], form: "id" } }]));
  assert.match(run(root, ["--renames", list]).stderr, /the scope of FR-01 matches no tracked text file/);
  assert.match(run(path.join(root, "src"), ["--renames", "renames.json"]).stderr, /is not the top folder of a git repository/);
});

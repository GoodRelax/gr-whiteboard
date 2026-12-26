"use strict";

// Summary: Tests vendor-page-libraries without the network: the import specifiers, stubs, vendor paths, relative imports, the tar
// reader, the integrity check, the license note, and the stub chain.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const LIB = path.join(__dirname, "..", "..", "..", "skills", "debug-board-server", "scripts", "lib");
const esmModuleRules = require(path.join(LIB, "esm-module-rules"));
const { isIntegrityMet, licenseEntriesOf, tarEntriesOf } = require(path.join(LIB, "npm-tarball"));
const { finalAddressOf, licenseFieldTextOf, licenseNoteOf, parseArgs, vendorFilesOf } = require("../cli");

// Summary: tarOf shall make an uncompressed tar archive of { name, text } files with ustar headers.
function tarOf(files) {
  const blocks = [];
  for (const { name, text } of files) {
    const data = Buffer.from(text, "utf8");
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, "utf8");
    header.write(data.length.toString(8).padStart(11, "0"), 124, "utf8");
    header.write("0", 156, "utf8");
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024, 0)]);
}

// Spec: IMPS-752
test("given esm.sh module text, when the specifiers are read, then every import form counts and no property or text does", () => {
  const text = 'import "/a@1.0.0/es2022/a.mjs";import b from"/b@^2.0.0?target=es2022";export*from"/jotai@>=2.9.2?external=react,react-dom";'
    + 'const c=import("./locales/ja-JP-X.mjs");import{d}from"react";x.from"/no.mjs";$import("/no2.mjs");s=" from",label:"';
  assert.deepEqual(esmModuleRules.importSpecifiersOf(text).map((place) => place.specifier), [
    "/a@1.0.0/es2022/a.mjs", "/b@^2.0.0?target=es2022", "/jotai@>=2.9.2?external=react,react-dom", "./locales/ja-JP-X.mjs", "react",
  ]);
});

// Spec: IMPS-752
test("given a stub of esm.sh and a module with code, when the stub target is asked, then only the stub names its one target", () => {
  const stub = '/* esm.sh - react@19.2.8 */\nexport * from "/react@19.2.8/es2022/react.mjs";\nexport { default } from "/react@19.2.8/es2022/react.mjs";\n';
  const preload = '/* esm.sh - x@1 */\nimport "/dep@1.0.0/es2022/dep.mjs";\nexport * from "/x@1.0.0/es2022/x.mjs";\n';
  assert.equal(esmModuleRules.stubTargetOf(stub), "/react@19.2.8/es2022/react.mjs");
  assert.equal(esmModuleRules.stubTargetOf(preload), "/x@1.0.0/es2022/x.mjs");
  assert.equal(esmModuleRules.stubTargetOf('export * from "/a.mjs";\nexport * from "/b.mjs";\n'), null);
  assert.equal(esmModuleRules.stubTargetOf("/* esm.sh - y@1 */\nvar y=1;export{y};\n"), null);
});

// Spec: IMPS-752
test("given addresses of esm.sh, when the vendor path is made, then a plain path keeps its place and any other address gets a hashed name", () => {
  assert.equal(esmModuleRules.vendorPathOf("https://esm.sh/react@19.2.8/es2022/react.mjs"), "packages/react@19.2.8/es2022/react.mjs");
  assert.equal(esmModuleRules.vendorPathOf("https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/index.css"), "packages/@excalidraw/excalidraw@0.18.1/dist/prod/index.css");
  const named = esmModuleRules.vendorPathOf("https://esm.sh/jotai@%3E=2.9.2?external=react&target=es2022");
  assert.match(named, /^packages\/_named\/[A-Za-z0-9@._-]+-[0-9a-f]{10}\.mjs$/);
  assert.notEqual(named, esmModuleRules.vendorPathOf("https://esm.sh/jotai@%3E=2.9.2?external=react,react-dom&target=es2022"));
  assert.throws(() => esmModuleRules.vendorPathOf("https://example.com/a.mjs"), /not an address of esm\.sh/);
});

// Spec: IMPS-752
test("given two vendor paths, when the relative specifier is made, then it walks up and down the folders", () => {
  assert.equal(esmModuleRules.relativeSpecifierOf("packages/a@1/es2022/a.mjs", "packages/a@1/es2022/b.mjs"), "./b.mjs");
  assert.equal(esmModuleRules.relativeSpecifierOf("packages/@s/a@1/x/y/a.mjs", "packages/b@2/b.mjs"), "../../../../b@2/b.mjs");
  assert.equal(esmModuleRules.relativeSpecifierOf("packages/node/process.mjs", "packages/node/buffer.mjs"), "./buffer.mjs");
});

// Spec: IMPS-752
test("given a module and a stub chain, when the vendor files are made, then each esm.sh import names the copy of the final module", () => {
  // Why: crawlEsm keys an alias by the address that addressOf makes, and the URL parser writes `^` as `%5E` there.
  const stubAddress = esmModuleRules.addressOf("/b@^2.0.0?target=es2022", "https://esm.sh/a@1.0.0/es2022/a.mjs");
  const aliases = new Map([
    [stubAddress, "https://esm.sh/b@2.1.0/es2022/b.mjs"],
  ]);
  const modules = new Map([
    ["https://esm.sh/a@1.0.0/es2022/a.mjs", 'import b from"/b@^2.0.0?target=es2022";import r from"react";const l=import("./l.mjs");'],
    ["https://esm.sh/b@2.1.0/es2022/b.mjs", "export default 2;"],
    ["https://esm.sh/a@1.0.0/es2022/l.mjs", "export const l = 1;"],
  ]);
  const files = vendorFilesOf(modules, aliases);
  assert.equal(files.get("packages/a@1.0.0/es2022/a.mjs").toString("utf8"), 'import b from"../../b@2.1.0/es2022/b.mjs";import r from"react";const l=import("./l.mjs");');
  assert.equal(finalAddressOf(stubAddress, aliases), "https://esm.sh/b@2.1.0/es2022/b.mjs");
});

// Spec: IMPS-752, IMPS-753, FR-1246
test("given a module with the fallback address of esm.sh in a template literal, when the vendor files are made, then the address names the copy on the Board Server", () => {
  const fallback = 'C(g5,"ASSETS_FALLBACK_URL",`https://esm.sh/${oe.PKG_NAME?`${oe.PKG_NAME}@${oe.PKG_VERSION}`:"@excalidraw/excalidraw"}/dist/prod/`);';
  const files = vendorFilesOf(new Map([["https://esm.sh/x@1.0.0/es2022/x.mjs", fallback]]), new Map());
  const text = files.get("packages/x@1.0.0/es2022/x.mjs").toString("utf8");
  assert.equal(text, 'C(g5,"ASSETS_FALLBACK_URL",`${self.location.origin}/vendor/packages/${oe.PKG_NAME?`${oe.PKG_NAME}@${oe.PKG_VERSION}`:"@excalidraw/excalidraw"}/dist/prod/`);');
  const oe = { PKG_NAME: "@excalidraw/excalidraw", PKG_VERSION: "0.18.1" };
  const page = { location: { origin: "http://127.0.0.1:47820" } };
  const template = text.slice(text.indexOf("`"), text.lastIndexOf("`") + 1);
  const folder = new Function("self", "oe", `return ${template};`)(page, oe);
  assert.equal(folder, "http://127.0.0.1:47820/vendor/packages/@excalidraw/excalidraw@0.18.1/dist/prod/");
  assert.throws(() => vendorFilesOf(new Map([["https://esm.sh/y@1.0.0/es2022/y.mjs", 'const u="https://esm.sh/z";']]), new Map()),
    /an address of esm\.sh stays in packages\/y@1\.0\.0\/es2022\/y\.mjs/);
});

// Spec: IMPS-752
test("given vendor paths and module headers, when the package is asked, then it gives the npm name and version, and none for esm.sh itself", () => {
  assert.deepEqual(esmModuleRules.packageOfVendorPath("packages/@excalidraw/excalidraw@0.18.1/dist/prod/index.css"), { name: "@excalidraw/excalidraw", version: "0.18.1" });
  assert.deepEqual(esmModuleRules.packageOfVendorPath("packages/d3@7.9.2/es2022/d3.mjs"), { name: "d3", version: "7.9.2" });
  assert.equal(esmModuleRules.packageOfVendorPath("packages/node/process.mjs"), null);
  assert.deepEqual(esmModuleRules.packageOfHeader("/* esm.sh - @excalidraw/excalidraw@0.18.1/dist/prod/subset-worker.chunk */\n"), { name: "@excalidraw/excalidraw", version: "0.18.1" });
  assert.equal(esmModuleRules.packageOfHeader("/* esm.sh - node/process */\n"), null);
});

// Spec: IMPS-752, IMPS-753
test("given a tarball, when its files and license files are read and its integrity is checked, then only the top license files count and a changed byte fails", () => {
  const archive = tarOf([{ name: "package/LICENSE", text: "MIT" }, { name: "package/dist/LICENSE.txt", text: "inner" }, { name: "package/index.js", text: "x" }]);
  const entries = tarEntriesOf(archive);
  assert.deepEqual(entries.map((entry) => entry.name), ["package/LICENSE", "package/dist/LICENSE.txt", "package/index.js"]);
  assert.deepEqual(licenseEntriesOf(entries).map((entry) => entry.data.toString("utf8")), ["MIT"]);
  const integrity = `sha512-${crypto.createHash("sha512").update(archive).digest("base64")}`;
  assert.equal(isIntegrityMet(archive, integrity), true);
  assert.equal(isIntegrityMet(Buffer.concat([archive, Buffer.from("x")]), integrity), false);
  assert.equal(isIntegrityMet(archive, "sha1-abc"), false);
});

// Spec: IMPS-752
test("given an MIT package with no license file, when the note is made, then it names the package, the author, the repository, and holds the MIT text", () => {
  const note = licenseNoteOf("fastdom", "1.0.12", { license: "MIT", author: { name: "Wilson Page" }, repository: { url: "git://github.com/wilsonpage/fastdom.git" } });
  assert.match(note, /^fastdom@1\.0\.12 is published on the npm registry under the MIT License/);
  assert.match(note, /Copyright holders: Wilson Page and the authors of git:\/\/github\.com\/wilsonpage\/fastdom\.git\./);
  assert.match(note, /Permission is hereby granted, free of charge/);
});

test("given the license field of a package.json, when the list is written, then a missing field gives null and never the text \"null\"", () => {
  assert.equal(licenseFieldTextOf("MIT"), "MIT");
  assert.equal(licenseFieldTextOf(undefined), null);
  assert.equal(licenseFieldTextOf(null), null);
  assert.equal(licenseFieldTextOf({ type: "MIT", url: "https://example.com/LICENSE" }), "{\"type\":\"MIT\",\"url\":\"https://example.com/LICENSE\"}");
});

test("given the arguments of the command line, when they are read, then a known switch counts and anything else is refused", () => {
  assert.equal(parseArgs(["--check"]).isCheck, true);
  assert.equal(parseArgs(["--out", "x"]).out, "x");
  assert.equal(parseArgs(["--copies-folder", "c"]).copiesFolder, "c");
  assert.equal(parseArgs([]).copiesFolder, null);
  assert.equal(parseArgs(["--write"]), null);
});

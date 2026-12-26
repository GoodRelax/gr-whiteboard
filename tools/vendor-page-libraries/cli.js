#!/usr/bin/env node
"use strict";

// Summary: The command line of vendor-page-libraries: walks the pinned libraries of the Page on esm.sh and in the npm registry, and
// writes the list `skills/debug-board-server/vendor-manifest.json` with the license files in `vendor-licenses/`; with `--copies-folder`,
// it also writes the copies through the fetch of the Board Server.
// Spec: IMPS-752, IMPS-753, NFR-009, FR-1248
// Why: The plugin holds only the list (R-332); the Board Server fetches the files at the first start and checks them against the
// list. The tool checks the list by the same fetch (page-library-fetcher.js) from the bytes that it walked, so a list that the Board Server
// cannot meet never leaves the tool. Exit 0 means written, exit 1 means a check failed (nothing is written), exit 2 means a bad argument.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REPO_DIR = path.join(__dirname, "..", "..");
const LIB_DIR = path.join(REPO_DIR, "skills", "debug-board-server", "scripts", "lib");
const esmModuleRules = require(path.join(LIB_DIR, "esm-module-rules"));
const { fetchPackageVersion, licenseEntriesOf } = require(path.join(LIB_DIR, "npm-tarball"));
const { fetchBytes: fetchBytesOnce, fetchVendorCopies, manifestIdOf } = require(path.join(LIB_DIR, "page-library-fetcher"));

const DEFAULT_SOURCES = path.join(__dirname, "vendor-sources.json");
const DEFAULT_OUT = path.join(REPO_DIR, "skills", "debug-board-server");
const MANIFEST_NAME = "vendor-manifest.json";
const LICENSES_NAME = "vendor-licenses";
const URL_PREFIX = "/vendor/";
const PARALLEL_FETCH_COUNT = 8;
const USAGE = `usage: node tools/vendor-page-libraries/cli.js [--sources <file>] [--out <folder>] [--copies-folder <folder>] [--check]
  --sources <file>          the pinned sources (default: tools/vendor-page-libraries/vendor-sources.json)
  --out <folder>            the folder of vendor-manifest.json and vendor-licenses/ (default: skills/debug-board-server)
  --copies-folder <folder>  also write the copies into <folder>/<manifest ID>/ (the form of <Data Root>/vendor/)
  --check                   fetch and check everything, and write nothing
`;

class CheckError extends Error {}

// @purity pure
function parseArgs(argv) {
  const options = { sources: DEFAULT_SOURCES, out: DEFAULT_OUT, copiesFolder: null, isCheck: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") options.isCheck = true;
    else if (arg === "--sources" && index + 1 < argv.length) options.sources = argv[++index];
    else if (arg === "--out" && index + 1 < argv.length) options.out = argv[++index];
    else if (arg === "--copies-folder" && index + 1 < argv.length) options.copiesFolder = argv[++index];
    else return null;
  }
  return options;
}

// Why: Every reply that the tool walked, by its address and by its final address; the check of the copies reads only these.
const walkedBytes = new Map();

// Summary: fetchBytes shall fetch one address as the Board Server does, and keep the reply for the check of the copies.
// @purity non-pure
async function fetchBytes(address) {
  const bytes = await fetchBytesOnce(address);
  walkedBytes.set(address, bytes);
  walkedBytes.set(bytes.finalAddress, bytes);
  return bytes;
}

// Summary: walkedBytesOf shall return the bytes that the tool walked at an address, so the check of the copies sends no request.
// @purity semi-pure-mutable
async function walkedBytesOf(address) {
  if (!walkedBytes.has(address)) throw new CheckError(`the tool did not walk ${address}`);
  return walkedBytes.get(address);
}

// Summary: crawlEsm shall fetch every module that the entries of the import map load, and return the modules and the stub aliases.
// @purity non-pure
async function crawlEsm(entryAddresses, importMapKeys) {
  const modules = new Map();
  const aliases = new Map();
  const seen = new Set();
  const bareSpecifiers = new Set();
  let queue = [...entryAddresses];
  while (queue.length > 0) {
    const batch = queue.filter((address) => !seen.has(address));
    queue = [];
    batch.forEach((address) => seen.add(address));
    for (let start = 0; start < batch.length; start += PARALLEL_FETCH_COUNT) {
      const replies = await Promise.all(batch.slice(start, start + PARALLEL_FETCH_COUNT).map(async (address) => [address, await fetchBytes(address)]));
      for (const [address, bytes] of replies) {
        if (!/javascript/.test(bytes.contentType)) throw new CheckError(`not a module (${bytes.contentType}): ${address}`);
        const finalAddress = bytes.finalAddress;
        const text = bytes.toString("utf8");
        if (finalAddress !== address) aliases.set(address, finalAddress);
        const target = esmModuleRules.stubTargetOf(text);
        if (target !== null) {
          aliases.set(finalAddress, esmModuleRules.addressOf(target, finalAddress));
          queue.push(esmModuleRules.addressOf(target, finalAddress));
          continue;
        }
        modules.set(finalAddress, text);
        for (const { specifier } of esmModuleRules.importSpecifiersOf(text)) {
          if (esmModuleRules.isBareSpecifier(specifier)) bareSpecifiers.add(specifier);
          else queue.push(esmModuleRules.addressOf(specifier, finalAddress));
        }
      }
    }
  }
  const unknown = [...bareSpecifiers].filter((specifier) => !importMapKeys.includes(specifier));
  if (unknown.length > 0) throw new CheckError(`bare imports outside the import map: ${unknown.join(", ")}`);
  return { modules, aliases };
}

// @purity pure
function finalAddressOf(address, aliases) {
  return esmModuleRules.finalAddressOf(address, Object.fromEntries(aliases));
}

// Summary: vendorFilesOf shall return the files to write under the vendor folder: each module with specifiers that name vendored files,
// and with the addresses of esm.sh in its template literals on the Board Server; a module that still holds an address of esm.sh
// stops the run.
// Spec: IMPS-752, IMPS-753
// @purity pure
function vendorFilesOf(modules, aliases) {
  const files = new Map();
  const addressAliases = Object.fromEntries(aliases);
  for (const [address, text] of modules) {
    const ownPath = esmModuleRules.vendorPathOf(address);
    const vendorText = esmModuleRules.servedModuleOf(text, address, addressAliases);
    if (esmModuleRules.hasEsmShAddress(vendorText)) throw new CheckError(`an address of esm.sh stays in ${ownPath}`);
    files.set(ownPath, Object.assign(Buffer.from(vendorText, "utf8"), { source: { esmShAddress: address } }));
  }
  return files;
}

// Summary: npmFilesOf shall return the chosen files of the npm tarballs of the sources at their vendor paths, and the tarballs.
// @purity non-pure
async function npmFilesOf(npmSources, packages) {
  const files = new Map();
  const tarballs = [];
  for (const source of npmSources) {
    const key = `${source.name}@${source.version}`;
    const { record, entries } = await fetchPackageVersion(source.name, source.version, fetchBytes);
    packages.set(key, { record, entries });
    tarballs.push({ package: key, address: record.dist.tarball, integrity: record.dist.integrity });
    for (const entry of entries) {
      const inner = entry.name.replace(/^package\//, "");
      if (source.filePaths.some((file) => (file.endsWith("/") ? inner.startsWith(file) : inner === file))) {
        files.set(`${source.targetFolder}${inner}`, Object.assign(Buffer.from(entry.data), { source: { tarballPackage: key, pathInTarball: entry.name } }));
      }
    }
  }
  return { files, tarballs };
}

// Why: The standard text of the MIT License (https://opensource.org/license/mit), for a package whose tarball holds no license file.
const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

// Summary: licenseNoteOf shall return the text of a license note for an MIT package whose tarball holds no license file.
// Why: The note names the package, its `license` field, its author and repository from the registry, and the MIT text; it makes
// no copyright line up.
// @purity pure
function licenseNoteOf(name, version, record) {
  const author = record.author && typeof record.author === "object" ? record.author.name : record.author;
  const repository = record.repository && typeof record.repository === "object" ? record.repository.url : record.repository;
  return [
    `${name}@${version} is published on the npm registry under the MIT License (the "license" field of its package.json).`,
    "Its tarball holds no license file, so this note stands in its place.",
    `Copyright holders: ${author ? `${author} and ` : ""}the authors of ${repository || "the package"}.`,
    "",
    "MIT License",
    "",
    MIT_TEXT,
  ].join("\n");
}

// Summary: licenseFieldTextOf shall return the `license` field of a package.json as text, or null when the package.json has none.
// Why: A former package.json holds an object (`{ type, url }`); its JSON text keeps it. The text "null" never stands for "none" (OMPV).
// @purity pure
function licenseFieldTextOf(licenseField) {
  if (licenseField === undefined || licenseField === null) return null;
  return typeof licenseField === "string" ? licenseField : JSON.stringify(licenseField);
}

// Summary: licenseFilesOf shall return the license files of every vendored package, and the list of the packages for the manifest.
// @purity non-pure
async function licenseFilesOf(packageKeys, packages, esmShLicensePackage) {
  const files = new Map();
  const list = [];
  const keys = [...new Set([...packageKeys, `${esmShLicensePackage.name}@${esmShLicensePackage.version}`])].sort();
  for (const key of keys) {
    const at = key.lastIndexOf("@");
    const name = key.slice(0, at);
    const version = key.slice(at + 1);
    if (!packages.has(key)) packages.set(key, await fetchPackageVersion(name, version, fetchBytes));
    const { record, entries } = packages.get(key);
    const licenseEntries = licenseEntriesOf(entries);
    const licensePaths = licenseEntries.map((entry) => `${LICENSES_NAME}/${name}@${version}/${entry.name.split("/")[1]}`);
    licenseEntries.forEach((entry, index) => files.set(licensePaths[index], entry.data));
    if (licenseEntries.length === 0) {
      if (record.license !== "MIT") throw new CheckError(`no license file and no MIT license: ${key}`);
      const notePath = `${LICENSES_NAME}/${name}@${version}/LICENSE-NOTE.txt`;
      files.set(notePath, Buffer.from(licenseNoteOf(name, version, record), "utf8"));
      licensePaths.push(notePath);
    }
    list.push({
      name, version, license: licenseFieldTextOf(record.license),
      licenseFiles: licensePaths,
      ...(licenseEntries.length === 0 ? { hasLicenseNote: true } : {}),
      ...(key === `${esmShLicensePackage.name}@${esmShLicensePackage.version}` ? { licenseScope: "the Node.js shims of esm.sh under packages/node/" } : {}),
    });
  }
  return { files, list };
}

// @purity pure
function sha256Of(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// Summary: writeListFiles shall write the license files and the list into the folder of the plugin.
// @purity non-pure
function writeListFiles(out, licenseFiles, manifestBytes) {
  fs.rmSync(path.join(out, LICENSES_NAME), { recursive: true, force: true });
  for (const [licensePath, bytes] of licenseFiles) {
    const target = path.join(out, ...licensePath.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  }
  fs.writeFileSync(path.join(out, MANIFEST_NAME), manifestBytes);
}

// Summary: checkCopies shall write the copies of the list through the fetch of the Board Server from the walked bytes, into
// `<copies folder>/<manifest ID>/`, or into a temporary folder that goes after the check.
// Spec: IMPS-752, IMPS-753, IMPS-757
// @purity non-pure
async function checkCopies(manifest, manifestId, copiesFolder) {
  const vendorRoot = copiesFolder === null ? fs.mkdtempSync(path.join(os.tmpdir(), "vendor-check-")) : path.resolve(copiesFolder);
  try {
    await fetchVendorCopies({ manifest, manifestId, vendorRoot, fetcher: walkedBytesOf });
  } catch (error) {
    throw new CheckError(error.message);
  } finally {
    if (copiesFolder === null) fs.rmSync(vendorRoot, { recursive: true, force: true });
  }
}

// @purity non-pure
async function main(argv) {
  const options = parseArgs(argv);
  if (options === null) {
    process.stderr.write(USAGE);
    return 2;
  }
  const sources = JSON.parse(fs.readFileSync(options.sources, "utf8"));
  const importMapKeys = Object.keys(sources.importMap);
  const { modules, aliases } = await crawlEsm(Object.values(sources.importMap), importMapKeys);
  const moduleFiles = vendorFilesOf(modules, aliases);
  const packages = new Map();
  const { files: npmFiles, tarballs } = await npmFilesOf(sources.npmFiles, packages);
  const servedFiles = new Map([...moduleFiles, ...npmFiles]);
  const packageKeys = new Set();
  for (const vendorPath of servedFiles.keys()) {
    const owner = esmModuleRules.packageOfVendorPath(vendorPath);
    if (owner) packageKeys.add(`${owner.name}@${owner.version}`);
  }
  for (const text of modules.values()) {
    const owner = esmModuleRules.packageOfHeader(text);
    if (owner) packageKeys.add(`${owner.name}@${owner.version}`);
  }
  const licenses = await licenseFilesOf(packageKeys, packages, sources.esmShLicensePackage);
  const missing = licenses.list.filter((entry) => entry.hasLicenseNote === true).map((entry) => `${entry.name}@${entry.version}`);
  const importMap = Object.fromEntries(importMapKeys.map((key) => [key, `${URL_PREFIX}${esmModuleRules.vendorPathOf(finalAddressOf(sources.importMap[key], aliases))}`]));
  const fileList = [...servedFiles].map(([vendorPath, bytes]) => ({ vendorPath, byteCount: bytes.length, servedSha256: sha256Of(bytes), ...bytes.source }))
    .sort((a, b) => (a.vendorPath < b.vendorPath ? -1 : 1));
  const manifest = {
    formatVersion: 2,
    madeBy: "tools/vendor-page-libraries/cli.js",
    esmTarget: sources.esmTarget,
    importMap,
    packagesWithLicenseNote: missing,
    packages: licenses.list,
    tarballs,
    addressAliases: Object.fromEntries([...aliases].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    servedByteCount: fileList.reduce((sum, file) => sum + file.byteCount, 0),
    servedFiles: fileList,
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const manifestId = manifestIdOf(manifestBytes);
  await checkCopies(manifest, manifestId, options.isCheck ? null : options.copiesFolder);
  const summary = `${fileList.length} files, ${manifest.servedByteCount} bytes, ${licenses.list.length} packages, ${missing.length} with a license note in place of a license file, manifest ID ${manifestId}`;
  if (options.isCheck) {
    process.stdout.write(`check: ${summary}\n${JSON.stringify(importMap, null, 2)}\n`);
    return 0;
  }
  writeListFiles(options.out, licenses.files, manifestBytes);
  process.stdout.write(`written: ${summary}\nimport map of index.html:\n${JSON.stringify({ imports: importMap })}\n`);
  if (missing.length > 0) process.stdout.write(`packages with a license note: ${missing.join(", ")}\n`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    // @purity non-pure
    process.stderr.write(`${error instanceof CheckError ? "check failed" : "error"}: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { finalAddressOf, licenseFieldTextOf, licenseNoteOf, parseArgs, vendorFilesOf };

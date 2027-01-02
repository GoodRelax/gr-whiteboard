"use strict";

// Summary: EsmModuleRules (Entity) reads the import specifiers of an esm.sh module, tells a stub from a module, and gives each address of
// esm.sh its path under `vendor/packages/`.
// Spec: IMPS-752, IMPS-756
// Why: The tool `tools/vendor-page-libraries` and the fetch of the Board Server (page-library-fetcher.js) share these rules, so both write
// the same bytes. esm.sh writes every import as a double-quoted string after `from`, `import`, or `import(`; a path that starts with `/` is a
// path of esm.sh, and a path that starts with `./` or `../` is relative to the module.

const crypto = require("node:crypto");

const ESM_ORIGIN = "https://esm.sh";
// Why: `export * from "x"`, `import "x"`, `import x from "x"`, `import("x")`.
// Why: A `.from` or `$import` is a property or a name, no import. A path of esm.sh may hold `^`, `>=`, `,`, or a space
// (`/jotai@>=2.9.2?external=react,react-dom`); a bare name holds only the characters of a package name and its subpath.
const SPECIFIER_PATTERN = /((?<![.\w$])from\s*|(?<![.\w$])import\s*\(?\s*)"((?:\.{0,2}\/)[^"\n]{1,400}|[@A-Za-z][\w@./-]{0,200})"/g;
const HEADER_PATTERN = /^\/\* esm\.sh - [^*]*\*\/\s*/;
const STUB_LINE_PATTERN = /^(?:import "([^"]+)";|export \* from "([^"]+)";|export \{ default \} from "([^"]+)";)$/;
// Why: Only these characters stay as they are in a path on Windows, macOS, and Linux, and in a URL without escapes.
const PLAIN_PATH_PATTERN = /^\/[A-Za-z0-9@._\-/+~]+\.(?:mjs|js|css|woff2)$/;
const PACKAGE_PATTERN = /^(@[^/@]+\/[^/@]+|[^/@]+)@([^/]+)$/;
const ESM_TEMPLATE_START = `\`${ESM_ORIGIN}/`;
const BOARD_SERVER_TEMPLATE_START = "`${self.location.origin}/vendor/packages/";

// Summary: isRelativeSpecifier shall tell whether an import specifier is relative to its module.
// @purity pure
function isRelativeSpecifier(specifier) {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

// Summary: isBareSpecifier shall tell whether an import specifier is a bare name that the import map resolves (`react`).
// @purity pure
function isBareSpecifier(specifier) {
  return !specifier.startsWith("/") && !isRelativeSpecifier(specifier) && !/^[a-z]+:/.test(specifier);
}

// Summary: importSpecifiersOf shall return each import specifier of a module with the place of its text between the quotes.
// @purity pure
function importSpecifiersOf(text) {
  const found = [];
  for (const match of text.matchAll(SPECIFIER_PATTERN)) {
    const start = match.index + match[1].length + 1;
    found.push({ specifier: match[2], start, end: start + match[2].length });
  }
  return found;
}

// Summary: stubTargetOf shall return the one address that a stub of esm.sh exports, or null for a module with code of its own.
// Why: A stub of esm.sh holds only `import "x";` lines that load ahead, and `export * from` and `export { default } from` one target.
// @purity pure
function stubTargetOf(text) {
  const lines = text.replace(HEADER_PATTERN, "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) return null;
  const targets = new Set();
  for (const line of lines) {
    const match = STUB_LINE_PATTERN.exec(line);
    if (!match) return null;
    if (match[2] !== undefined) targets.add(match[2]);
    if (match[3] !== undefined) targets.add(match[3]);
  }
  return targets.size === 1 ? [...targets][0] : null;
}

// Summary: addressOf shall return the full address of esm.sh that a specifier of a module at `baseAddress` names.
// @purity pure
function addressOf(specifier, baseAddress) {
  return new URL(specifier, baseAddress).href;
}

// Summary: vendorPathOf shall return the path under `vendor/` of the file of one address of esm.sh.
// Why: A plain path keeps its place, so the relative imports and the `url()` of the CSS stay right; an address with a query or with
// other characters gets a name with a hash under `packages/_named/`.
// @purity pure
function vendorPathOf(address) {
  const url = new URL(address);
  if (url.origin !== ESM_ORIGIN) throw new Error(`not an address of esm.sh: ${address}`);
  const target = decodeURIComponent(url.pathname);
  if (url.search === "" && PLAIN_PATH_PATTERN.test(target) && !target.includes("..")) return `packages${target}`;
  const plain = `${target}${url.search}`.replace(/[^A-Za-z0-9@._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
  const hash = crypto.createHash("sha256").update(`${url.pathname}${url.search}`).digest("hex").slice(0, 10);
  return `packages/_named/${plain}-${hash}.mjs`;
}

// Summary: relativeSpecifierOf shall return the relative import specifier from the file at `fromPath` to the file at `toPath`.
// @purity pure
function relativeSpecifierOf(fromPath, toPath) {
  const from = fromPath.split("/").slice(0, -1);
  const to = toPath.split("/");
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same += 1;
  const up = from.length - same;
  const rest = to.slice(same).join("/");
  return up === 0 ? `./${rest}` : `${"../".repeat(up)}${rest}`;
}

// Summary: rewrittenModuleOf shall return the text of a module whose specifiers of esm.sh name the vendored files instead.
// Why: `targetPathOf(specifier)` gives the vendor path of the file that a specifier loads, or null for a bare specifier; a relative
// specifier whose target keeps its relative place stays as it is.
// @purity pure
function rewrittenModuleOf(text, ownPath, targetPathOf) {
  let result = "";
  let last = 0;
  for (const place of importSpecifiersOf(text)) {
    const targetPath = targetPathOf(place.specifier);
    if (targetPath === null) continue;
    const specifier = relativeSpecifierOf(ownPath, targetPath);
    if (specifier === place.specifier) continue;
    result += text.slice(last, place.start) + specifier;
    last = place.end;
  }
  return result + text.slice(last);
}

// Summary: moduleWithBoardServerAddressesOf shall return the text of a module whose template literals that start with the address of esm.sh
// start with the address of `vendor/packages/` on the origin of the Page instead.
// Spec: IMPS-752, FR-1246, NFR-24
// Why: Excalidraw 0.18.1 adds `https://esm.sh/${name}@${version}/dist/prod/` (ASSETS_FALLBACK_URL) as a second source of each font,
// even with EXCALIDRAW_ASSET_PATH; Chromium then asks esm.sh for each font face (a request that the Content Security Policy
// blocks). The new start makes the same folder as EXCALIDRAW_ASSET_PATH, and stays an absolute address for `new URL(path, base)`.
// @purity pure
function moduleWithBoardServerAddressesOf(text) {
  return text.split(ESM_TEMPLATE_START).join(BOARD_SERVER_TEMPLATE_START);
}

// Summary: hasEsmShAddress shall tell whether the text of a module still holds an address of esm.sh.
// @purity pure
function hasEsmShAddress(text) {
  return text.includes(`${ESM_ORIGIN}/`);
}

// Summary: finalAddressOf shall return the address for which an address of esm.sh stands, through the stubs and the redirects.
// @purity pure
function finalAddressOf(address, addressAliases) {
  let current = address;
  for (let step = 0; step < 20 && Object.hasOwn(addressAliases, current); step += 1) current = addressAliases[current];
  return current;
}

// Summary: servedModuleOf shall return the text of the module at an address of esm.sh as the Board Server serves it: each specifier
// of esm.sh names the relative path of its copy, and each template literal that starts with the address of esm.sh starts with the
// address of `vendor/packages/` on the origin of the Page.
// Spec: IMPS-752, IMPS-756
// @purity pure
function servedModuleOf(text, address, addressAliases) {
  const ownPath = vendorPathOf(address);
  // @purity pure
  const targetPathOf = (specifier) => (isBareSpecifier(specifier)
    ? null
    : vendorPathOf(finalAddressOf(addressOf(specifier, address), addressAliases)));
  return moduleWithBoardServerAddressesOf(rewrittenModuleOf(text, ownPath, targetPathOf));
}

// Summary: packageOfVendorPath shall return the npm package name and version of a vendor path, or null for a file of esm.sh itself.
// @purity pure
function packageOfVendorPath(vendorPath) {
  const parts = vendorPath.split("/").slice(1);
  if (parts[0] === "_named" || parts[0] === "node") return null;
  const head = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  const match = PACKAGE_PATTERN.exec(head);
  return match ? { name: match[1], version: match[2] } : null;
}

// Summary: packageOfHeader shall return the npm package name and version that the first comment of an esm.sh module names.
// @purity pure
function packageOfHeader(text) {
  const match = /^\/\* esm\.sh - ((?:@[^/@\s]+\/)?[^/@\s]+)@([0-9][^/\s*]*)/.exec(text);
  return match ? { name: match[1], version: match[2] } : null;
}

module.exports = {
  ESM_ORIGIN, addressOf, moduleWithBoardServerAddressesOf, finalAddressOf, hasEsmShAddress, importSpecifiersOf, isBareSpecifier, isRelativeSpecifier,
  packageOfHeader, packageOfVendorPath, relativeSpecifierOf, rewrittenModuleOf, servedModuleOf, stubTargetOf, vendorPathOf,
};

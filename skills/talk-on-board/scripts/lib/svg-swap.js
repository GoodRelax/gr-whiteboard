"use strict";

// Summary: SvgSwap (Entity) checks the SVG that a Leader made and puts original SVG files in the place of their PNG pictures.
// Spec: IMPS-410, IMPS-411, IMPS-412, IMPS-429, IMPS-430, ADR-020, ADR-024
// Why: Any holder of a link can become Leader, and the file lands in a folder of the user, so the scanner fails
// closed: a form that it does not know is a refusal.

// Spec: IMPS-431
// Why: The names that `exportToSvg` of Excalidraw 0.18.1 writes (spike S2), plus `a` and `clipPath` (ADR-024).
const ELEMENT_NAMES = Object.freeze(new Set([
  "svg", "metadata", "defs", "style", "mask", "symbol", "image", "use", "g", "rect", "path", "text", "a", "clipPath",
]));
const NAMESPACES = Object.freeze({ xmlns: "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink" });
const ENTITIES = Object.freeze({ amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" });
const TAG_NAME = /[A-Za-z][A-Za-z0-9:_.-]*/y;
const ATTRIBUTE_START = /\s+([A-Za-z_][A-Za-z0-9:_.-]*)\s*=\s*(["'])/y;
const TAG_END = /\s*(\/?)>/y;
const FONT_URL = /url\(\s*(["']?)data:font\/[A-Za-z0-9.+-]+(?:;[A-Za-z0-9=-]+)*,[A-Za-z0-9+/=%]*\1\s*\)/gi;
const LOCAL_URL = /url\(\s*(["']?)#[A-Za-z0-9_.:-]+\1\s*\)/gi;
// Why: After the allowed `url()` forms are gone, each of these could still load something from outside.
const CSS_LOADERS = /url\s*\(|@import|image-set|src\s*\(|image\s*\(|expression\s*\(|\/\//i;
const SVG_DATA_URL = "data:image/svg+xml;base64,";

// Why: Decodes the entities of an attribute value; null for an entity that the scanner does not know.
// @purity pure
function decodedValue(raw) {
  if (!raw.includes("&")) return raw;
  let isKnown = true;
  const text = raw.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]+);|&/gi, (whole, name) => {
    // @purity non-pure
    if (name && name[0] === "#") {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    } else if (name && Object.prototype.hasOwnProperty.call(ENTITIES, name)) return ENTITIES[name];
    isKnown = false;
    return "";
  });
  return isKnown ? text : null;
}

// @purity pure
function matchAt(pattern, text, index) {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

// Summary: scanSvg shall return { tags } in the order of the text, or { error } for a form that it does not know.
// Spec: IMPS-429
// Why: A tag is { name, kind, attributes, text }, with `kind` open, close, or self; an attribute is
// { name, value, start, end }, with the place of the raw value in the text. `text` is the raw text of a `style`.
// @purity pure
function scanSvg(svg) {
  const tags = [];
  const stack = [];
  let hasRoot = false;
  let index = 0;
  const declaration = /^\uFEFF?\s*<\?xml [^<>?]*\?>/.exec(svg);
  if (declaration) index = declaration[0].length;
  while (index < svg.length) {
    const next = svg.indexOf("<", index);
    const between = svg.slice(index, next < 0 ? svg.length : next);
    if (stack.length === 0 && between.trim() !== "") return { error: "text outside the root" };
    if (next < 0) break;
    // Why: A comment would split the text of a `style`, and the part after it would stay unread.
    if (stack[stack.length - 1] === "style" && !svg.startsWith("</style", next)) return { error: "markup in a style" };
    if (svg.startsWith("<!--", next)) {
      const end = svg.indexOf("--", next + 4);
      if (end < 0 || svg[end + 2] !== ">") return { error: "bad comment" };
      index = end + 3;
      continue;
    }
    const isClose = svg[next + 1] === "/";
    const named = matchAt(TAG_NAME, svg, next + (isClose ? 2 : 1));
    if (!named) return { error: "markup that is no element" };
    const name = named[0];
    let at = named.index + name.length;
    const attributes = [];
    for (;;) {
      const found = isClose ? null : matchAt(ATTRIBUTE_START, svg, at);
      if (!found) break;
      const start = found.index + found[0].length;
      const end = svg.indexOf(found[2], start);
      if (end < 0) return { error: `open attribute in ${name}` };
      const raw = svg.slice(start, end);
      const value = raw.includes("<") ? null : decodedValue(raw);
      if (value === null) return { error: `bad attribute value in ${name}` };
      if (attributes.some((attribute) => attribute.name === found[1])) return { error: `double attribute in ${name}` };
      attributes.push({ name: found[1], value, start, end });
      at = end + 1;
    }
    const closing = matchAt(TAG_END, svg, at);
    if (!closing || (isClose && closing[1] !== "")) return { error: `bad tag ${name}` };
    index = closing.index + closing[0].length;
    if (isClose) {
      if (stack.pop() !== name) return { error: `${name} closes nothing` };
      tags.push({ name, kind: "close", attributes, text: "" });
      continue;
    }
    if (stack.length === 0 && hasRoot) return { error: "two roots" };
    hasRoot = true;
    const tag = { name, kind: closing[1] === "/" ? "self" : "open", attributes, text: "" };
    tags.push(tag);
    if (tag.kind === "self") continue;
    stack.push(name);
    if (name === "style") {
      const end = svg.indexOf("<", index);
      tag.text = svg.slice(index, end < 0 ? svg.length : end);
    }
  }
  if (stack.length > 0 || !hasRoot) return { error: "the document does not end" };
  return { tags };
}

// Spec: IMPS-432
// Why: CSS reads an escape as the letter that it stands for, so a backslash could hide a `url(`.
// @purity pure
function isSafeCss(text, allowedUrl) {
  if (text.includes("\\")) return false;
  return !CSS_LOADERS.test(text.replace(allowedUrl, ""));
}

// Spec: IMPS-432
// Why: A `use` takes only `#id`, as `exportToSvg` writes it, because some viewers load another document for a `use`.
// @purity pure
function isSafeHref(elementName, value) {
  if (/^#[^\s]*$/.test(value)) return true;
  if (elementName === "use") return false;
  if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(value)) return true;
  return elementName === "a" && /^(https?:\/\/|mailto:)/i.test(value);
}

// Spec: IMPS-432
// @purity pure
function attributeFault(tag, attribute, isRoot) {
  const { name, value } = attribute;
  const lower = name.toLowerCase();
  const local = lower.split(":").pop();
  if (lower.startsWith("on") || local.startsWith("on")) return `attribute ${name}`;
  if (lower === "xmlns" || lower.startsWith("xmlns:")) return isRoot && NAMESPACES[name] === value ? null : `attribute ${name}`;
  if (lower === "xml:base" || ["src", "srcdoc", "action", "formaction"].includes(local)) return `attribute ${name}`;
  if (local === "href") return isSafeHref(tag.name, value) ? null : `${name} of ${tag.name}`;
  if (/url\s*\(|\\/i.test(value) && !isSafeCss(value, LOCAL_URL)) return `url in ${name}`;
  if (lower === "style" && !isSafeCss(value, LOCAL_URL)) return "style attribute";
  return null;
}

// Summary: exportSvgSafety shall return { isSafe: true }, or { isSafe: false, reason } for an SVG that a tool must not write.
// Spec: IMPS-430, IMPS-431, IMPS-432
// Why: `reason` holds only names of elements and attributes, cut by the caller.
// @purity pure
function exportSvgSafety(svg) {
  if (typeof svg !== "string") return { isSafe: false, reason: "no text" };
  const { tags, error } = scanSvg(svg);
  if (error) return { isSafe: false, reason: error };
  if (tags[0].name !== "svg") return { isSafe: false, reason: "the root is no svg" };
  for (const [position, tag] of tags.entries()) {
    if (!ELEMENT_NAMES.has(tag.name)) return { isSafe: false, reason: `element ${tag.name}` };
    for (const attribute of tag.attributes) {
      const fault = attributeFault(tag, attribute, position === 0);
      if (fault) return { isSafe: false, reason: fault };
    }
    if (tag.name === "style" && tag.kind === "open") {
      const isPlain = tags[position + 1].kind === "close" && !tag.text.includes("&") && isSafeCss(tag.text, FONT_URL);
      if (!isPlain) return { isSafe: false, reason: "style" };
    }
  }
  return { isSafe: true };
}

// Spec: IMPS-411
// Why: The `href` of the first `image` inside `<symbol id="image-<fileId>">`, for each such symbol.
// @purity pure
function imageHrefs(tags) {
  const hrefs = [];
  let symbolId = null;
  for (const tag of tags) {
    if (tag.name === "symbol") {
      const id = tag.attributes.find((attribute) => attribute.name === "id");
      symbolId = tag.kind === "open" && id ? id.value : null;
    } else if (tag.name === "image" && symbolId !== null) {
      const href = tag.attributes.find((attribute) => attribute.name === "href" || attribute.name === "xlink:href");
      if (href) hrefs.push({ symbolId, start: href.start, end: href.end });
      symbolId = null;
    }
  }
  return hrefs;
}

// Summary: swapSvgImages shall return { svg, swapped }: the export with each original in the place of its PNG, and the file ids that it found.
// Spec: IMPS-410, IMPS-411, IMPS-412, FR-285
// Why: `originals` is a list of { fileId, base64 }. Only the `href` changes, so the place and the size stay, and
// the original never becomes markup of the file (ADR-020). Call it only after `exportSvgSafety`.
// @purity pure
function swapSvgImages(svg, originals) {
  const byId = new Map(originals.map(({ fileId, base64 }) => [`image-${fileId}`, { fileId, base64 }]));
  const swapped = new Set();
  const parts = [];
  let from = 0;
  for (const href of imageHrefs(scanSvg(svg).tags || [])) {
    const original = byId.get(href.symbolId);
    if (!original) continue;
    parts.push(svg.slice(from, href.start), SVG_DATA_URL, original.base64);
    from = href.end;
    swapped.add(original.fileId);
  }
  parts.push(svg.slice(from));
  return { svg: parts.join(""), swapped: [...swapped] };
}

module.exports = { exportSvgSafety, swapSvgImages };

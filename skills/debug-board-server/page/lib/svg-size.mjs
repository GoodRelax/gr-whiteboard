// Summary: SvgSize (Entity) shall find the size of an SVG file and writes that size on a copy of it.
// Spec: FR-835, FR-279, IMPS-395, IMPS-396

const DEFAULT_SIDE_PX = 1600;
const PX_OF_UNIT = Object.freeze({ "": 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 });
const NUMBER = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?";
const LENGTH = new RegExp(`^\\s*(${NUMBER})\\s*([a-z%]*)\\s*$`, "i");
const PROLOG = /^(?:\uFEFF|\s+|<\?[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\]\s*)?>)/i;
const ROOT_TAG = /^<(?:[A-Za-z_][\w.-]*:)?svg(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/;

// Summary: rootOf shall return `{start, end, attributes}` of the root tag of an SVG text, or null.
// @purity pure
function rootOf(text) {
  let start = 0;
  for (;;) {
    const skipped = PROLOG.exec(text.slice(start, start + 65536));
    if (!skipped) break;
    start += skipped[0].length;
  }
  const found = ROOT_TAG.exec(text.slice(start, start + 65536));
  return found ? { start, end: start + found[0].length, attributes: found[1] } : null;
}

// @purity pure
function attributeOf(attributes, name) {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return found ? found[1] ?? found[2] : null;
}

// Summary: lengthOf shall return `{kind: "length", px}` for an absolute length, `{kind: "absent"}` for no absolute length, and
// `{kind: "invalid"}` for a length of zero or less.
// @purity pure
function lengthOf(value) {
  const found = value === null ? null : LENGTH.exec(value);
  if (!found) return { kind: "absent" };
  if (!(Number(found[1]) > 0)) return { kind: "invalid" };
  const pxPerUnit = PX_OF_UNIT[found[2].toLowerCase()];
  return pxPerUnit === undefined ? { kind: "absent" } : { kind: "length", px: Number(found[1]) * pxPerUnit };
}

// @purity pure
function viewBoxOf(value) {
  const parts = String(value || "").trim().split(/[\s,]+/).map(Number);
  return parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0 ? { width: parts[2], height: parts[3] } : null;
}

// Summary: sizeInOrderOf shall return `{width, height}` in pixels in the order of FR-835 for lengths that are not invalid.
// @purity pure
function sizeInOrderOf(width, height, box, windowWidth) {
  if (width.kind === "length" && height.kind === "length") return { width: width.px, height: height.px };
  if (box && width.kind === "length") return { width: width.px, height: (width.px * box.height) / box.width };
  if (box && height.kind === "length") return { width: (height.px * box.width) / box.height, height: height.px };
  if (box) return box;
  const sidePx = Math.min(DEFAULT_SIDE_PX, windowWidth > 0 ? windowWidth : DEFAULT_SIDE_PX);
  return { width: sidePx, height: sidePx };
}

// Summary: svgSizeOf shall return `{isSizeFound: true, size}` with the size in pixels in the order of FR-835, or `{isSizeFound: false}`
// for an SVG with no root or a size that no browser can draw.
// Spec: FR-835, FR-279
// @purity pure
export function svgSizeOf(text, windowWidth) {
  const root = rootOf(text);
  if (root === null) return { isSizeFound: false };
  const width = lengthOf(attributeOf(root.attributes, "width"));
  const height = lengthOf(attributeOf(root.attributes, "height"));
  if (width.kind === "invalid" || height.kind === "invalid") return { isSizeFound: false };
  return { isSizeFound: true, size: sizeInOrderOf(width, height, viewBoxOf(attributeOf(root.attributes, "viewBox")), windowWidth) };
}

// Summary: svgWithSize shall return a copy of the SVG text whose root has the given width and height.
// Spec: IMPS-396
// @purity pure
export function svgWithSize(text, { width, height }) {
  const root = rootOf(text);
  if (root === null) return text;
  const isSelfClosed = /\/\s*$/.test(root.attributes);
  const kept = root.attributes.replace(/\/\s*$/, "").replace(/(^|\s)(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/g, "$1");
  const name = /^<[^\s/>]+/.exec(text.slice(root.start, root.end))[0];
  return `${text.slice(0, root.start)}${name}${kept} width="${width}" height="${height}"${isSelfClosed ? "/" : ""}>${text.slice(root.end)}`;
}

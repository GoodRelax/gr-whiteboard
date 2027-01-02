// Spec: FR-116, FR-264, FR-522, FR-921, FR-1141, FR-1142, FR-1259, IMPS-164, IMPS-165, IMPS-697

import { CLAUDE_COLOR } from "./excalidraw-look.mjs";

// Spec: FR-1260, IMPS-792
export const MERMAID_OPTIONS = Object.freeze({ elbow: true, maxTextSize: 20000, themeVariables: Object.freeze({ fontSize: "20px" }) });
export const MERMAID_MEASURE_FONT = 5;
// Spec: FR-1141, IMPS-697
export const FONT_FAMILY_BY_FONT = Object.freeze({ handDrawn: 5, normal: 6, code: 8 });
// Why: The default black of Mermaid lines and text becomes Claude's blue; a pie picture keeps its colors (FR-116, R-027).
const MERMAID_BLACKS = Object.freeze(["#000", "#000000", "black", "#1e1e1e"]);
// Why: A line break in a Mermaid label ("A<br>B", "A<br/>B") is a new line on the board (FR-522).
const MERMAID_LINE_BREAK = /<br\s*\/?>/gi;
// Spec: FR-921
// Why: Excalidraw gives each font its own line height (Nunito 1.35), so the look sets the line height of FR-921 by name.
const MERMAID_LINE_HEIGHT = 1.25;
// Spec: FR-264, FR-1259
const MERMAID_STROKE_OPTIONS = Object.freeze({ roughness: 0 });

// Summary: mermaidFontFamilyOf shall return the font number of the texts of a Mermaid drawing: by `font`, or by the default of FR-1142.
// Spec: FR-1141, FR-1142, IMPS-697
// Why: Every kind of diagram has the normal font by default (R-307); the Agent may still choose `handDrawn` or `code` with `font`.
// @purity pure
export function mermaidFontFamilyOf({ font, drawStyle }) {
  if (Object.hasOwn(FONT_FAMILY_BY_FONT, font)) return FONT_FAMILY_BY_FONT[font];
  if (drawStyle === "clean") return FONT_FAMILY_BY_FONT.code;
  return FONT_FAMILY_BY_FONT.normal;
}

// Spec: FR-116, FR-264, FR-921, FR-1141, FR-1142
// @purity pure
export function mermaidLookOf(job) {
  const fontFamily = mermaidFontFamilyOf(job);
  const isClean = job.drawStyle === "clean";
  return Object.freeze({
    color: isClean ? "#000000" : CLAUDE_COLOR,
    shape: MERMAID_STROKE_OPTIONS,
    text: Object.freeze({ fontFamily, lineHeight: MERMAID_LINE_HEIGHT }),
  });
}

// @purity pure
function isDefaultBlack(color) {
  return color === undefined || color === null || MERMAID_BLACKS.includes(String(color).toLowerCase());
}

// @purity pure
function withLineBreaks(text) {
  return typeof text === "string" ? text.replace(MERMAID_LINE_BREAK, "\n") : text;
}

// Summary: boardSkeleton shall return a Skeleton from Mermaid with real line breaks and with the look of the Job in place of the default black.
// Spec: FR-093a, FR-116, FR-264, FR-522, IMPS-164, IMPS-165, IMPS-793
// @purity pure
export function boardSkeleton(skeleton, look) {
  if (Object.hasOwn(skeleton, "link")) skeleton = { ...skeleton, link: null };
  if (skeleton.type === "image") return skeleton;
  const out = { ...skeleton, ...look.shape };
  if (out.text !== undefined) out.text = withLineBreaks(out.text);
  if (out.type === "text") Object.assign(out, look.text);
  if (isDefaultBlack(out.strokeColor)) out.strokeColor = look.color;
  if (out.label) {
    const label = { ...out.label, ...look.text, text: withLineBreaks(out.label.text) };
    if (isDefaultBlack(label.strokeColor)) label.strokeColor = look.color;
    out.label = label;
  }
  return out;
}

// Spec: IMPS-766
// @purity pure
export function mermaidElementsOf(elements) {
  return elements.map((element) => ({ ...element, ...MERMAID_STROKE_OPTIONS }));
}

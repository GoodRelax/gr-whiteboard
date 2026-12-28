// Summary: MermaidLook (Adapter) shall give the options of Mermaid and finish the look and layout of a Mermaid drawing.
// Spec: FR-116, FR-264, FR-522, FR-921, FR-1141, FR-1142, FR-1259, IMPS-107, IMPS-163, IMPS-164, IMPS-165, IMPS-697

import { fittedLabelsOf } from "./edit-plan.mjs";
import { CLAUDE_COLOR, FONT_NAMES } from "./excalidraw-look.mjs";
import { flowchartElementsOf } from "./mermaid-flowchart.mjs";

// Spec: FR-1141, IMPS-697
export const FONT_FAMILY_BY_FONT = Object.freeze({ handDrawn: 5, normal: 6, code: 8 });
// Why: Mermaid measures the labels with the fonts of the Board, so a box fits its label.
const FALLBACK_FONTS = Object.freeze({ 5: "sans-serif", 6: "sans-serif", 8: "monospace" });
// Why: The default black of Mermaid lines and text becomes Claude's blue; a pie picture keeps its colors (FR-116, R-027).
const MERMAID_BLACKS = Object.freeze(["#000", "#000000", "black", "#1e1e1e"]);
// Why: A line break in a Mermaid label ("A<br>B", "A<br/>B") is a new line on the board (FR-522).
const MERMAID_LINE_BREAK = /<br\s*\/?>/gi;
// Spec: IMPS-107
const MERMAID_FONT_SIZE = "20px";
const MERMAID_MAX_TEXT_CHARS = 20000;
// Spec: FR-921
// Why: Excalidraw gives each font its own line height (Nunito 1.35), so the look sets the line height of FR-921 by name.
const MERMAID_LINE_HEIGHT = 1.25;
// Spec: FR-264, FR-1259
const STEADY_MERMAID_SHAPE = Object.freeze({ roughness: 0 });
const FLOWCHART_HEADER = /^(?:\s*%%[^\n]*\n)*\s*(?:flowchart|graph)(?=\s|;|$)/;

// Summary: mermaidOptionsOf shall return the options of `parseMermaidToExcalidraw` for a CSS font list.
// Spec: IMPS-107, IMPS-163
// Why: securityLevel is set by name, so a new default cannot loosen it (FR-093a).
// @purity pure
export function mermaidOptionsOf(fontFamilyCss) {
  return {
    securityLevel: "strict", themeVariables: { fontSize: MERMAID_FONT_SIZE, fontFamily: fontFamilyCss },
    fontFamily: fontFamilyCss, maxTextSize: MERMAID_MAX_TEXT_CHARS,
  };
}

// Summary: mermaidFontFamilyOf shall return the font number of the texts of a Mermaid drawing: by `font`, or by the default of FR-1142.
// Spec: FR-1141, FR-1142, IMPS-697
// Why: Every kind of diagram has the normal font by default (R-307); the Agent may still choose `handDrawn` or `code` with `font`.
// @purity pure
export function mermaidFontFamilyOf({ font, drawStyle }) {
  if (Object.hasOwn(FONT_FAMILY_BY_FONT, font)) return FONT_FAMILY_BY_FONT[font];
  if (drawStyle === "clean") return FONT_FAMILY_BY_FONT.code;
  return FONT_FAMILY_BY_FONT.normal;
}

// Summary: mermaidLookOf shall return `{color, fontFamilyCss, shape, text}`: the look of a Mermaid Job.
// Spec: FR-116, FR-264, FR-921, FR-1141, FR-1142
// @purity pure
export function mermaidLookOf(job) {
  const fontFamily = mermaidFontFamilyOf(job);
  const fontFamilyCss = `${FONT_NAMES[fontFamily]}, Xiaolai, ${FALLBACK_FONTS[fontFamily]}`;
  const isClean = job.drawStyle === "clean";
  return Object.freeze({
    color: isClean ? "#000000" : CLAUDE_COLOR,
    fontFamilyCss,
    shape: STEADY_MERMAID_SHAPE,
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
// Spec: FR-116, FR-264, FR-522, IMPS-164, IMPS-165
// @purity pure
export function boardSkeleton(skeleton, look) {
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

// Summary: mermaidElementsOf shall fit node labels and finish the geometry of the converted Elements.
// Spec: IMPS-108, IMPS-766, IMPS-767
// @purity semi-pure-mutable
export function mermaidElementsOf(elements, job, measure) {
  const fitted = fittedLabelsOf(elements, measure).map((element) => ({ ...element, ...STEADY_MERMAID_SHAPE }));
  return job.drawStyle === undefined && FLOWCHART_HEADER.test(job.source) ? flowchartElementsOf(fitted) : fitted;
}

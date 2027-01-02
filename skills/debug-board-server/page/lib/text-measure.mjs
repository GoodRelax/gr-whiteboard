// Summary: TextMeasure (Framework) shall load the fonts of texts and measure texts and labels with Excalidraw in the browser.
// Spec: FR-399, FR-426, IMPS-34
// Why: Text is measured with the font that is loaded now. Excalifont loads late, so a measure before the load gives a width
// that is too small, and the end of a line is cut.

import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { ANSWER_FONT_SIZE, CLAUDE_COLOR, DEFAULT_FONT_FAMILY, fontCssOf } from "./excalidraw-look.mjs";
import { SHAPE_TYPES } from "./edit-plan.mjs";
import { wrappedShapeLabel } from "./text-wrap.mjs";

// Summary: loadFonts shall load the font of each text with the characters of the text; a font that fails to load is noted.
// Why: A text whose font failed is measured with the fallback font; it may then be cut, which the note tells.
// @purity non-pure
export async function loadFonts(texts, noteFailure) {
  const textByFont = new Map();
  for (const { text, fontFamily, fontSize } of texts) {
    const font = fontCssOf(fontFamily || DEFAULT_FONT_FAMILY, fontSize || ANSWER_FONT_SIZE);
    textByFont.set(font, (textByFont.get(font) || "") + text);
  }
  for (const [font, text] of textByFont) {
    try {
      await document.fonts.load(font, text);
    } catch (error) {
      noteFailure("loadFonts", error);
    }
  }
}

// Summary: measureText shall return the text Element that Excalidraw makes of a text with a style, with its size.
// Why: `style` may hold `x` and `y`; without them the text stands at the Board Point (0, 0).
// @purity semi-pure-mutable
export function measureText(text, style) {
  const [made] = convertToExcalidrawElements([{ type: "text", x: 0, y: 0, text, ...style }]);
  return made;
}

// Summary: wrapSkeletonLabel shall prepare a bound label for drawing with the loaded browser font.
// Spec: FR-1254
// @purity semi-pure-mutable
export function wrapSkeletonLabel(skeleton) {
  if (!skeleton.label || !SHAPE_TYPES.includes(skeleton.type)) return skeleton;

  const context = document.createElement("canvas").getContext("2d");
  const { fontSize = ANSWER_FONT_SIZE, fontFamily = DEFAULT_FONT_FAMILY } = skeleton.label;
  context.font = fontCssOf(fontFamily, fontSize);
  const shape = skeleton.width === undefined
    ? { ...skeleton, width: convertToExcalidrawElements([{ ...skeleton, label: undefined }])[0].width }
    : skeleton;
  // Consistency: A synchronous wrap uses one loaded font for its measurements.
  // @purity semi-pure-mutable
  const measureWidthPx = (text) => context.measureText(text).width;
  return wrappedShapeLabel(shape, measureWidthPx);
}

// Summary: measureAnswer shall return the text Element of an Answer at a Board Point, in the look of an Answer.
// Spec: FR-399, FR-426
// @purity semi-pure-mutable
export function measureAnswer(text, x, y, answerLineHeight) {
  return measureText(text, {
    x, y, fontSize: ANSWER_FONT_SIZE, strokeColor: CLAUDE_COLOR, ...(answerLineHeight > 0 ? { lineHeight: answerLineHeight } : {}),
  });
}

// Summary: layoutLabel shall return `{container, label}`: the growth of a shape and the place of its label, as Excalidraw lays them out.
// Why: On an arrow or a line, the label stands at the middle of the points; in a shape, Excalidraw centers it and makes the shape
// tall enough.
// @purity semi-pure-mutable
export function layoutLabel(container, label, style) {
  if (container.type === "arrow" || container.type === "line") {
    const size = measureText(label.text, style);
    const points = container.points || [[0, 0]];
    const middle = points[Math.floor(points.length / 2)];
    const before = points[Math.max(0, Math.floor(points.length / 2) - (points.length % 2 === 0 ? 1 : 0))];
    const centerX = container.x + (middle[0] + before[0]) / 2;
    const centerY = container.y + (middle[1] + before[1]) / 2;
    return {
      container: {},
      label: {
        text: size.text, width: size.width, height: size.height, lineHeight: size.lineHeight,
        x: centerX - size.width / 2, y: centerY - size.height / 2,
      },
    };
  }
  const [shape, text] = convertToExcalidrawElements([{
    type: SHAPE_TYPES.includes(container.type) ? container.type : "rectangle",
    x: container.x, y: container.y, width: container.width, height: container.height,
    label: { text: label.text, ...style, ...(label.verticalAlign ? { verticalAlign: label.verticalAlign } : {}) },
  }]);
  const growth = {};
  if (shape.height > container.height + 0.5) growth.height = shape.height;
  if (shape.width > container.width + 0.5) growth.width = shape.width;
  return { container: growth, label: { text: text.text, x: text.x, y: text.y, width: text.width, height: text.height, lineHeight: text.lineHeight } };
}

// Why: The port of the plans of edit-plan.mjs, which measure with the fonts of the browser.
export const TEXT_MEASURE = Object.freeze({ measureText, layoutLabel });

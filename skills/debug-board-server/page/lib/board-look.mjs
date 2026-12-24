// Summary: BoardLook (Entity) shall hold the look of the Items of Claude: the color, the fonts, and the shapes that a label fits in.
// Spec: FR-399, FR-426, FR-116, 4.11.1

// Spec: FR-116, FR-176, FR-461
export const CLAUDE_COLOR = "#1971c2";
export const ANSWER_FONT_SIZE = 20;
// Why: Excalidraw 0.18.1 font numbers (4.11.1). Xiaolai covers Chinese and Japanese characters.
export const FONT_NAMES = Object.freeze({
  1: "Virgil", 2: "Helvetica", 3: "Cascadia", 5: "Excalifont", 6: "Nunito", 7: "Lilita One", 8: "Comic Shanns",
});
export const DEFAULT_FONT_FAMILY = 5;
export const SHAPE_TYPES = Object.freeze(["rectangle", "ellipse", "diamond"]);
// Spec: IMPS-37, FR-985
// Why: The marks in `customData.grwbKind` that tell an Answer and another Item of Claude from the Items of a Person.
export const ANSWER_MARK = "answer";
export const CLAUDE_MARK = "claudeItem";

// Summary: fontCssOf shall return the CSS font of a font number and a size, with Xiaolai for Chinese and Japanese characters.
// Why: A number that Excalidraw does not know falls back to its default font, as Excalidraw itself draws it.
// @purity pure
export function fontCssOf(fontFamily, fontSizePx) {
  const name = FONT_NAMES[fontFamily] || FONT_NAMES[DEFAULT_FONT_FAMILY];
  return `${fontSizePx}px ${name}, Xiaolai`;
}

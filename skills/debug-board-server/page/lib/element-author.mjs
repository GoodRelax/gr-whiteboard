// Summary: ElementAuthor (Entity) shall tell who made an Element of the Board: an Answer, another Item of Claude, or an Item of a Person.
// Spec: IMPS-35, IMPS-37, IMPS-101, IMPS-711, FR-985, FR-1161
// Why: The Board Server reads the same marks (scripts/lib/board-store.js); one rule on each side keeps the Page and the Server in step.

// Why: The marks in `customData.grwbKind`. The Elements of a framework of `draw_framework` carry FRAMEWORK_MARK; Claude drew them,
// so they count as by Claude.
export const ANSWER_MARK = "answer";
export const CLAUDE_MARK = "claudeItem";
export const FRAMEWORK_MARK = "framework";
const CLAUDE_KINDS = Object.freeze([ANSWER_MARK, CLAUDE_MARK, FRAMEWORK_MARK]);

// @purity pure
function kindOf(element) {
  return element.customData ? element.customData.grwbKind : undefined;
}

// @purity pure
export function isAnswer(element) {
  return kindOf(element) === ANSWER_MARK;
}

// @purity pure
export function isByClaude(element) {
  return CLAUDE_KINDS.includes(kindOf(element));
}

// Summary: isPersonText shall be true for a text on the Board that no Agent made.
// @purity pure
export function isPersonText(element) {
  return element.type === "text" && !element.isDeleted && !isByClaude(element);
}

// Summary: markedAsClaude shall return the Element with no link and with the mark of an Item of Claude.
// @purity pure
export function markedAsClaude(element) {
  return { ...element, link: null, customData: { ...(element.customData || {}), grwbKind: CLAUDE_MARK } };
}

// @purity pure
export function markedAsAnswer(element) {
  return { ...element, customData: { ...(element.customData || {}), grwbKind: ANSWER_MARK } };
}

// Summary: newElementsToShowOf shall return `{answerElements, drawingElements}`: the newest new Answer, and the Elements of new drawings of
// Claude, among the Elements from the Server that are live and not known on this Page yet.
// Spec: FR-035, FR-107, IMPS-711
// Why: A framework of `draw_framework` is a drawing of Claude too, so every Page moves to it, not only the Leader Page that drew it.
// @purity pure
export function newElementsToShowOf(remoteElements, knownIds) {
  const fresh = remoteElements.filter((element) => !element.isDeleted && !knownIds.has(element.id));
  return {
    answerElements: fresh.filter(isAnswer).slice(-1),
    drawingElements: fresh.filter((element) => isByClaude(element) && !isAnswer(element)),
  };
}

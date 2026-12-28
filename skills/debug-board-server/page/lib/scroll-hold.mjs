import { createTimer } from "./timer-state-machine.mjs";

const SCROLL_HOLD_TIMER_DURATION_MS = 5000;

// Spec: FR-250, FR-1268, IMPS-772
export const SCROLL_HOLD_STATE_MACHINE = Object.freeze({
  name: "ScrollHoldStateMachine",
  initial: "Following",
  states: Object.freeze(["Following", "Holding"]),
  transitions: Object.freeze([
    Object.freeze({ source: "Following", trigger: "HoldRequested", target: "Holding", effect: "start the ScrollHoldTimer" }),
    Object.freeze({ source: "Holding", trigger: "HoldRequested", target: "Holding", effect: "start the ScrollHoldTimer again" }),
    Object.freeze({ source: "Holding", trigger: "ScrollHoldTimerExpired", target: "Following" }),
  ]),
  unhandled: Object.freeze([
    Object.freeze({ source: "Following", trigger: "ScrollHoldTimerExpired", handling: "ignore" }),
  ]),
});

// @purity pure
function scrollHoldTransitionOf(currentScrollHoldState, trigger) {
  const isMatchingRow = (row) => row.source === currentScrollHoldState && row.trigger === trigger;
  const transition = SCROLL_HOLD_STATE_MACHINE.transitions.find(isMatchingRow);
  if (transition) return transition;
  if (SCROLL_HOLD_STATE_MACHINE.unhandled.find(isMatchingRow)?.handling === "ignore") return null;
  throw new RangeError(`${SCROLL_HOLD_STATE_MACHINE.name}: ${currentScrollHoldState} + ${trigger}`);
}

// Spec: IMPS-772
// @purity non-pure
export function createScrollHold({ clock, dispatcher }) {
  let currentScrollHoldState = SCROLL_HOLD_STATE_MACHINE.initial;
  const timer = createTimer({
    clock,
    dispatcher,
    durationMs: SCROLL_HOLD_TIMER_DURATION_MS,
    onExpired: () => receiveEvent("ScrollHoldTimerExpired"),
  });

  // @purity semi-pure-mutable
  function isHolding() {
    return currentScrollHoldState === "Holding";
  }

  // Section: Transitions

  // @purity non-pure
  function receiveEvent(trigger) {
    const transition = scrollHoldTransitionOf(currentScrollHoldState, trigger);
    if (transition === null) return;
    currentScrollHoldState = transition.target;
    if (transition.effect !== undefined) timer.start();
  }

  return Object.freeze({ isHolding, receiveEvent });
}

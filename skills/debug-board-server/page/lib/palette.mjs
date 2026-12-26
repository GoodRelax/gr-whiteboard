// Summary: Palette (Framework) shall show the vertical column of glyph buttons and marks at the right, and the banners and dialogs over the Board.
// Spec: FR-171, FR-172, FR-173, FR-174, FR-581, FR-584, FR-585, FR-586, FR-780, FR-974

import React from "react";
import { isLanModeEndedAt } from "./cert-lifetime.mjs";
import { CopyButton, JoinDialog } from "./join-dialog.mjs";
import { textOf } from "./ui-text.mjs";
import {
  autoSendTipOf, connectionTipOf, hasOfferedLanLinks, isJoinButtonShown, isLanModeOff, sendTipOf, statusMarkOf, statusTipOf,
} from "./palette-presenter.mjs";

const h = React.createElement;
const IDLE_BANNER_TICK_MS = 15000;
const MINUTE_MS = 60000;
// Spec: FR-173, FR-228, FR-963
// Why: The glyphs follow gr-scheduler FR-029: one viewBox for all, stroke 2, round caps and joins, no fill, currentColor.
// IC-53 (grip) and IC-75 (fold) are borrowed from gr-scheduler.
const GLYPH = Object.freeze({
  grip: '<g fill="currentColor" stroke="none"><circle cx="9" cy="7.5" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="9" cy="16.5" r="1.3"/><circle cx="15" cy="7.5" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="15" cy="16.5" r="1.3"/></g>',
  send: '<path d="M21 3 L10 14"/><path d="M21 3 L14.5 21 L10 14 L3 9.5 Z"/>',
  auto: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10 V13.5 L14.5 15.5"/><path d="M9.5 2.5 H14.5"/><path d="M18.5 5.5 L20 4"/>',
  reading: '<path d="M2 12 C4.5 7 8 5 12 5 C16 5 19.5 7 22 12 C19.5 17 16 19 12 19 C8 19 4.5 17 2 12 Z"/><circle cx="12" cy="12" r="3"/>',
  // Spec: FR-173
  // Why: The arrowhead at the end of the arc tells the work also when the arc stands still (prefers-reduced-motion), so the still arc
  // differs from `unresponsive` (R-330). The arc ends at the upper right, where both lines of the arrowhead stay inside the viewBox.
  working: '<path d="M19.8 16.5 A9 9 0 1 1 19.8 7.5"/><path d="M21 3.2 L19.8 7.5 L15.4 6.3"/>',
  // Spec: FR-1212
  // Provisional: OPI-10
  // Why: An arc like the arc of `working`, without the arrowhead, standing still, with an exclamation mark in the middle.
  unresponsive: '<path d="M21 12 A9 9 0 1 1 15.5 3.7"/><path d="M12 7.5 V12.5"/><path d="M12 16 V16.1"/>',
  waiting: '<path d="M4 9 V17 L6 19 H14 L16 17 V9 Z"/><path d="M16 11 H19 L20 12.5 L19 15 H16"/><path d="M8 3 V6"/><path d="M12 3 V6"/>',
  stopped: '<path d="M12 3 V11.5"/><path d="M7 6.2 A8 8 0 1 0 17 6.2"/>',
  unwatched: '<path d="M2 12 C4.5 7 8 5 12 5 C16 5 19.5 7 22 12 C19.5 17 16 19 12 19 C8 19 4.5 17 2 12 Z"/><circle cx="12" cy="12" r="3"/><path d="M4 20.5 L20 3.5"/>',
  link: '<path d="M10 13.5 A4.5 4.5 0 0 0 16.8 14 L19.6 11.2 A4.5 4.5 0 0 0 13.2 4.8 L11.6 6.4"/><path d="M14 10.5 A4.5 4.5 0 0 0 7.2 10 L4.4 12.8 A4.5 4.5 0 0 0 10.8 19.2 L12.4 17.6"/>',
  unlink: '<path d="M13.2 4.8 A4.5 4.5 0 0 1 19.6 11.2 L18 12.8"/><path d="M10.8 19.2 A4.5 4.5 0 0 1 4.4 12.8 L6 11.2"/><path d="M3 3 L21 21"/>',
  qr: '<rect x="3.5" y="3.5" width="6" height="6" rx="1"/><rect x="14.5" y="3.5" width="6" height="6" rx="1"/><rect x="3.5" y="14.5" width="6" height="6" rx="1"/><path d="M14.5 14.5 H17 M20.5 14.5 V17 M14.5 20.5 H20.5 M17.5 17.5 H17.6"/>',
  panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5 V19.5"/><path d="M6.3 8.5 H6.4 M6.3 12 H6.4"/>',
  fold: '<path d="M6 17 H18"/>',
  down: '<path d="M12 4 V19"/><path d="M6 13 L12 19 L18 13"/>',
});

// Why: The markup comes only from GLYPH above, never from the Board or the Server.
// Only the chain of the Leader Page has stroke 3: the shape, not the color, tells the Leader (R-058).
// @purity pure
function GlyphLines({ name, strokeWidth = 2 }) {
  return h("svg", {
    viewBox: "0.8 1.5 22.7 21", fill: "none", stroke: "currentColor", strokeWidth,
    strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", dangerouslySetInnerHTML: { __html: GLYPH[name] },
  });
}

// Why: React makes the lines of the glyph again at each drawing of the palette. Without `memo`, a change between the press and the
// release of the mouse takes the pressed line away, and the browser then sends no click.
const Glyph = React.memo(GlyphLines);

// Spec: FR-174
// @purity pure
function tipProps(text) {
  return { "data-tip": text, "aria-label": text };
}

// Why: Enter and Space press a mark as a click does, because the mark is no button element (IMPS-683).
// @purity pure
function pressPropsOf(onPress) {
  return {
    onClick: onPress,
    onKeyDown: (event) => {
      // @purity non-pure
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onPress(event);
    },
  };
}

// Summary: SendButton shall show Send with the number of lines that the Send will have.
// Spec: FR-172, FR-173, FR-175, FR-232, FR-318, FR-428, FR-583, FR-744
// @purity pure
function SendButton({ texts, view, count, onPress }) {
  const isOff = !view.isConnected || view.isAutoSendOn;
  const look = isOff ? " wbp-dim" : view.unsentChangeCount > 0 ? " wbp-primary" : "";
  return h("button", {
    type: "button",
    className: `wbp-btn wbp-send${look}${view.isHelpShown && !isOff ? " wbp-help" : ""}`,
    disabled: isOff,
    ...tipProps(sendTipOf(texts, view)),
    onClick: onPress,
  }, h(Glyph, { name: "send" }), count);
}

// Summary: StatusMark shall show what Claude does on this Board; a press on the stopped mark shows `TXT-109` with a Copy button.
// Spec: FR-226, FR-228, FR-229, FR-1147, FR-1148, IMPS-683
// Provisional: OPI-10
// @purity non-pure
function StatusMark({ texts, view }) {
  const [isNoteOpen, setNoteOpen] = React.useState(false);
  const mark = statusMarkOf({ isConnected: view.isConnected, signal: view.signal });
  const tip = statusTipOf(texts, mark, view.watchers.names);
  const isStopped = mark === "stopped";
  return h("div", {
    className: `wbp-btn wbp-mark wbp-${mark}`, role: "status", tabIndex: 0, ...tipProps(tip),
    ...pressPropsOf(() => setNoteOpen(isStopped && !isNoteOpen)),
  },
  h(Glyph, { name: mark }),
  isStopped && isNoteOpen
    ? h("div", { className: "wbp-note", onClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation() },
      h("div", null, textOf(texts, "TXT-109")),
      h(CopyButton, { texts, text: textOf(texts, "TXT-57", { title: view.title }), titleId: "TXT-58" }))
    : null);
}

// Summary: ConnectionMark shall show the chain of the connection; without LAN mode, a press opens the note about LAN mode.
// Spec: FR-173, FR-1147, FR-1149, IMPS-683, IMPS-743
// Provisional: OPI-10
// @purity pure
function ConnectionMark({ texts, view, onLanNoteOpen }) {
  const chain = view.isConnected ? (view.isLeader ? "leader" : "member") : "off";
  return h("div", {
    className: `wbp-btn wbp-conn wbp-${chain}`, role: "status", tabIndex: 0, ...tipProps(connectionTipOf(texts, view)),
    ...pressPropsOf(() => {
      // @purity non-pure
      if (isLanModeOff(view)) onLanNoteOpen();
    }),
  }, h(Glyph, { name: chain === "off" ? "unlink" : "link", strokeWidth: chain === "leader" ? 3 : 2 }));
}

// Summary: LanModeDialog shall show `TXT-55` and `TXT-56` while LAN mode is off, or `TXT-108` after `caNotAfter`.
// Spec: FR-1149, FR-1221, IMPS-730
// Provisional: OPI-10
// Why: `nowMs` is the clock of the Page (IMPS-730).
// @purity pure
function LanModeDialog({ texts, onClose, nowMs = Date.now() }) {
  const lines = isLanModeEndedAt(nowMs) ? ["TXT-108"] : ["TXT-55", "TXT-56"];
  return h("div", { className: "wbp-dialog-backdrop", onClick: onClose },
    h("div", { className: "wbp-dialog", role: "dialog", "aria-modal": "true", onClick: (event) => event.stopPropagation() },
      h("strong", null, textOf(texts, "TXT-54")),
      ...lines.map((id) => h("div", { key: id }, textOf(texts, id))),
      h("button", { type: "button", className: "wbp-text-button", onClick: onClose }, textOf(texts, "TXT-43"))));
}

// Summary: NoLanAddressDialog shall show `TXT-110` while LAN mode is on and no address is offered, in place of the Join dialog.
// Spec: FR-1242, IMPS-743
// Provisional: OPI-10
// @purity pure
function NoLanAddressDialog({ texts, onClose }) {
  return h("div", { className: "wbp-dialog-backdrop", onClick: onClose },
    h("div", { className: "wbp-dialog", role: "dialog", "aria-modal": "true", onClick: (event) => event.stopPropagation() },
      h("strong", null, textOf(texts, "TXT-54")),
      h("div", null, textOf(texts, "TXT-110")),
      h("button", { type: "button", className: "wbp-text-button", onClick: onClose }, textOf(texts, "TXT-43"))));
}

// Summary: joinDialogOf shall return the Join dialog with the offered links, or the dialog of `TXT-110` when no link is offered.
// Spec: FR-576, FR-1242, IMPS-743
// @purity pure
function joinDialogOf(texts, view, onClose) {
  return hasOfferedLanLinks(view) ? h(JoinDialog, { texts, targets: view.lanLinks, onClose }) : h(NoLanAddressDialog, { texts, onClose });
}

// Summary: IdleBanner shall show that the Board stops soon because nobody uses it, with the minutes that are left.
// Spec: FR-568
// @purity non-pure
function IdleBanner({ texts, unloadAtMs }) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    // @purity non-pure
    const timer = setInterval(() => tick((tickCount) => tickCount + 1), IDLE_BANNER_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.max(0, Math.ceil((unloadAtMs - Date.now()) / MINUTE_MS));
  const time = new Date(unloadAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return h("div", { className: "wbp-banner", role: "status" }, textOf(texts, "TXT-52", { time, minutes }));
}

// Spec: FR-251, FR-568, FR-745, FR-747, FR-778, FR-1151, FR-1241, FR-1242
// Why: A Join dialog that is open when LAN mode ends goes away with the Join button (FR-1241).
// @purity pure
function Overlays({ texts, view, actions, isJoinOpen, onJoinClose, isLanNoteOpen, onLanNoteClose }) {
  return h(React.Fragment, null,
    view.unloadAtMs ? h(IdleBanner, { texts, unloadAtMs: view.unloadAtMs }) : null,
    view.goneTextId ? h("div", { className: "wbp-banner wbp-banner-alert", role: "alert" }, textOf(texts, view.goneTextId)) : null,
    // Provisional: OPI-10
    view.hasHeldItem
      ? h("button", { type: "button", className: "wbp-text-button wbp-new-answer", onClick: actions.showHeldItem }, h(Glyph, { name: "down" }), textOf(texts, "TXT-53"))
      : null,
    isJoinOpen && isJoinButtonShown(view) ? joinDialogOf(texts, view, onJoinClose) : null,
    isLanNoteOpen ? h(LanModeDialog, { texts, onClose: onLanNoteClose }) : null);
}

// Why: A press with the mouse gives the keys back to the Board; a press with the keyboard keeps the place in the palette.
// @purity non-pure
function afterPressWith(actions, event) {
  if (event.detail > 0) actions.focusBoard();
}

// Summary: createPalette shall return the Palette component, which shows each view that `subscribe` hands it.
// Why: `actions` holds the work of the Page that a press starts: `sendToClaude`, `setAutoSend`, `showHeldItem`, `setPanelShown`, `focusBoard`.
// @purity pure
export function createPalette({ texts, actions, subscribe, initialView }) {
  const afterPress = (event) => afterPressWith(actions, event);

  // Spec: FR-1170
  // @purity non-pure
  function Palette() {
    const [view, setView] = React.useState(initialView);
    const [isJoinOpen, setJoinOpen] = React.useState(false);
    const [isLanNoteOpen, setLanNoteOpen] = React.useState(false);
    const [isFolded, setFolded] = React.useState(false);
    React.useEffect(() => subscribe(setView), []);
    const closeWith = (close) => () => {
      // @purity non-pure
      close();
      setTimeout(actions.focusBoard, 0);
    };
    const count = view.unsentChangeCount > 0 && !view.isAutoSendOn ? h("span", { className: "wbp-count" }, String(view.unsentChangeCount)) : null;
    const overlays = h(Overlays, {
      key: "overlays", texts, view, actions, isJoinOpen, onJoinClose: closeWith(() => setJoinOpen(false)),
      isLanNoteOpen, onLanNoteClose: closeWith(() => setLanNoteOpen(false)),
    });
    const frame = { className: "wbp", role: "toolbar", "aria-orientation": "vertical", "aria-label": textOf(texts, "TXT-23") };
    if (isFolded) {
      return h("div", frame, overlays,
        h("button", { type: "button", className: "wbp-btn", ...tipProps(textOf(texts, "TXT-22")), onClick: closeWith(() => setFolded(false)) },
          h(Glyph, { name: "fold" }), count));
    }
    return h("div", frame, overlays,
      h("div", { className: "wbp-btn wbp-grip", "aria-hidden": "true" }, h(Glyph, { name: "grip" })),
      h(SendButton, {
        texts, view, count,
        onPress: (event) => {
          // @purity non-pure
          afterPress(event);
          actions.sendToClaude();
        },
      }),
      h("button", {
        type: "button",
        className: `wbp-btn wbp-auto${view.isConnected ? (view.isAutoSendOn ? " wbp-on" : "") : " wbp-dim"}`,
        "aria-pressed": view.isAutoSendOn,
        disabled: !view.isConnected,
        ...tipProps(autoSendTipOf(texts, view)),
        onClick: (event) => {
          // @purity non-pure
          afterPress(event);
          actions.setAutoSend(!view.isAutoSendOn);
        },
      }, h(Glyph, { name: "auto" })),
      h("div", { className: "wbp-sep" }),
      h(StatusMark, { texts, view }),
      h(ConnectionMark, { texts, view, onLanNoteOpen: () => setLanNoteOpen(true) }),
      isJoinButtonShown(view)
        ? h("button", { type: "button", className: "wbp-btn wbp-join", ...tipProps(textOf(texts, "TXT-18")), onClick: () => setJoinOpen(true) },
          h(Glyph, { name: "qr" }))
        : null,
      h("div", { className: "wbp-sep" }),
      h("button", {
        type: "button",
        className: `wbp-btn wbp-panel${view.isPanelShown ? " wbp-on" : ""}`,
        "aria-pressed": view.isPanelShown,
        ...tipProps(textOf(texts, view.isPanelShown ? "TXT-20" : "TXT-19")),
        onClick: (event) => {
          // @purity non-pure
          afterPress(event);
          actions.setPanelShown(!view.isPanelShown);
        },
      }, h(Glyph, { name: "panel" })),
      h("button", { type: "button", className: "wbp-btn wbp-fold", ...tipProps(textOf(texts, "TXT-21")), onClick: closeWith(() => setFolded(true)) },
        h(Glyph, { name: "fold" })));
  }

  return Palette;
}

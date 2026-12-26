// Summary: JoinDialog (Framework) shall show the Join dialog: the CA of the Board, the addresses of the Board with QR codes, and Copy buttons.
// Spec: FR-154, FR-158, FR-576, FR-164, FR-165, FR-167, FR-939, IMPS-195

import React from "react";
import { isCertDeprecatedAt } from "./cert-lifetime.mjs";
import { textOf } from "./ui-text.mjs";

const h = React.createElement;
// Why: The Page draws each QR code itself, so the link never leaves the Page.
const QR_CELL_PX = 4;
const QR_MARGIN_CELLS = 4;
const IPAD_STEP_IDS = Object.freeze(["TXT-36", "TXT-37", "TXT-38"]);
// Spec: IMPS-206, 5.14
// Why: The Board Server sends the code `networkKind`; the Page shows the text of its wording ID.
const NETWORK_KIND_TEXT_IDS = Object.freeze({ wifi: "TXT-102", wired: "TXT-103", other: "TXT-104", virtual: "TXT-105" });
let qrModule = null;

// @purity non-pure
function loadQr() {
  if (qrModule === null) {
    qrModule = import("qrcode-generator").catch((error) => {
      // @purity non-pure
      qrModule = null;
      throw error;
    });
  }
  return qrModule;
}

// Summary: caUrlOf shall return `{isUrlFound: true, url}` with the address of the CA file at the origin of an address, else `{isUrlFound: false}`.
// @purity pure
function caUrlOf(url) {
  try {
    return { isUrlFound: true, url: `${new URL(url).origin}/ca.crt` };
  } catch {
    return { isUrlFound: false };
  }
}

// Summary: copyText shall copy a text to the clipboard of this device.
// Spec: FR-164
// Why: The text stays on this device: nothing is sent anywhere. A page without a secure context has no clipboard API.
// @purity non-pure
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const isCopied = document.execCommand("copy");
    area.remove();
    if (isCopied) resolve();
    else reject(new Error("the browser did not copy"));
  });
}

// Spec: FR-587
// @purity non-pure
function QrCode({ texts, text }) {
  const ref = React.useRef(null);
  const [isFailed, setFailed] = React.useState(false);
  React.useEffect(() => {
    // @purity non-pure
    let isLive = true;
    loadQr().then((lib) => {
      // @purity non-pure
      if (!isLive || !ref.current) return;
      const make = lib.default || lib.qrcode;
      const qr = make(0, "M");
      qr.addData(text);
      qr.make();
      const cellCount = qr.getModuleCount();
      const sizePx = (cellCount + 2 * QR_MARGIN_CELLS) * QR_CELL_PX;
      const canvas = ref.current;
      canvas.width = sizePx;
      canvas.height = sizePx;
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, sizePx, sizePx);
      context.fillStyle = "#000000";
      for (let row = 0; row < cellCount; row += 1) {
        for (let column = 0; column < cellCount; column += 1) {
          if (qr.isDark(row, column)) {
            context.fillRect((column + QR_MARGIN_CELLS) * QR_CELL_PX, (row + QR_MARGIN_CELLS) * QR_CELL_PX, QR_CELL_PX, QR_CELL_PX);
          }
        }
      }
    }).catch(() => {
      // @purity non-pure
      if (isLive) setFailed(true);
    });
    return () => {
      isLive = false;
    };
  }, [text]);
  return isFailed ? h("div", null, textOf(texts, "TXT-46")) : h("canvas", { ref, "aria-label": textOf(texts, "TXT-47") });
}

// Summary: CopyButton shall copy its text and show "Copied", or "Select and copy" when the browser did not copy.
// Spec: FR-164
// @purity non-pure
export function CopyButton({ texts, text, titleId = "TXT-51" }) {
  const [labelId, setLabelId] = React.useState("TXT-48");
  const onClick = () => copyText(text).then(() => setLabelId("TXT-49")).catch(() => setLabelId("TXT-50"));
  return h("button", { type: "button", className: "wbp-text-button wbp-copy", title: textOf(texts, titleId), onClick }, textOf(texts, labelId));
}

// Summary: networkKindText shall return the text of the wording ID of a `networkKind`, and the text of `other` for a
// code that this Page does not know.
// Spec: IMPS-206, 5.14
// @purity pure
export function networkKindText(texts, networkKind) {
  return textOf(texts, Object.hasOwn(NETWORK_KIND_TEXT_IDS, networkKind) ? NETWORK_KIND_TEXT_IDS[networkKind] : NETWORK_KIND_TEXT_IDS.other);
}

// Summary: JoinTarget shall show one address: what it is, its QR code, the link, and a Copy button.
// Spec: FR-576, FR-164, IMPS-206
// @purity pure
function JoinTarget({ texts, target }) {
  const kindText = networkKindText(texts, target.networkKind);
  const name = target.isRecommended ? textOf(texts, "TXT-44", { label: kindText }) : kindText;
  return h("div", { className: target.isRecommended ? "wbp-join-target wbp-recommended" : "wbp-join-target" },
    h("div", { className: "wbp-join-name" }, textOf(texts, "TXT-45", { name, interfaceName: target.interfaceName, lanAddress: target.lanAddress })),
    h(QrCode, { texts, text: target.url }),
    h("div", { className: "wbp-join-row" }, h("div", { className: "wbp-join-url" }, target.url), h(CopyButton, { texts, text: target.url })));
}

// Summary: JoinDialog shall show step 1, which trusts the CA of the Board once per device, and step 2, which opens the Board.
// Spec: FR-576, FR-165, FR-1220
// Why: The recommended address comes first; the others wait under "Other addresses". `nowMs` is the clock of the Page; in the deprecated
// years, `TXT-107` stands above the QR code of the CA.
// @purity pure
export function JoinDialog({ texts, targets, onClose, nowMs = Date.now() }) {
  const first = targets[0];
  const ca = first.caUrl ? { isUrlFound: true, url: first.caUrl } : caUrlOf(first.url);
  const others = targets.slice(1);
  return h("div", { className: "wbp-dialog-backdrop", onClick: onClose },
    h("div", { className: "wbp-dialog", role: "dialog", "aria-modal": "true", onClick: (event) => event.stopPropagation() },
      h("strong", null, textOf(texts, "TXT-33")),
      h("div", null, textOf(texts, "TXT-34")),
      ca.isUrlFound ? h("div", { className: "wbp-join-step" },
        h("strong", null, textOf(texts, "TXT-35")),
        isCertDeprecatedAt(nowMs) ? h("div", { className: "wbp-join-note", role: "note" }, textOf(texts, "TXT-107")) : null,
        h("div", { className: "wbp-join-target" },
          h(QrCode, { texts, text: ca.url }),
          h("div", { className: "wbp-join-row" },
            h("div", { className: "wbp-join-url" }, h("a", { href: ca.url, download: "gr-whiteboard-ca.crt" }, ca.url)), h(CopyButton, { texts, text: ca.url }))),
        h("ol", null, ...IPAD_STEP_IDS.map((id) => h("li", { key: id }, textOf(texts, id)))),
        h("div", { className: "wbp-join-note" }, textOf(texts, "TXT-39")),
        h("div", { className: "wbp-join-note" }, textOf(texts, "TXT-40"))) : null,
      h("div", { className: "wbp-join-step" },
        h("strong", null, textOf(texts, "TXT-41")),
        h(JoinTarget, { texts, target: first }),
        others.length > 0 ? h("details", null,
          h("summary", null, textOf(texts, "TXT-42", { count: others.length })),
          ...others.map((target) => h(JoinTarget, { key: target.url, texts, target }))) : null),
      h("button", { type: "button", className: "wbp-text-button", onClick: onClose }, textOf(texts, "TXT-43"))));
}

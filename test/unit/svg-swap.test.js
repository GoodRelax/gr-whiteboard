"use strict";

// Summary: Tests of SvgSwap: the forms of an Excalidraw export pass, each hostile form is refused, and a swap changes the href only.

const test = require("node:test");
const assert = require("node:assert/strict");
const { checkExportSvg, swapSvgImages } = require("../../skills/talk-on-board/scripts/lib/svg-swap");

const ROOT = "<svg version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 300 220\" width=\"300\" height=\"220\">";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const FONT = "@font-face { font-family: Excalifont; src: url(data:font/woff2;base64,d09GMg//AB+=); }";
const IMAGE = `<image href="${PNG}" preserveAspectRatio="none" width="100%" height="100%"></image>`;

// @purity pure
function doc(inside) {
  return `${ROOT}${inside}</svg>`;
}

// Spec: IMPS-431, ADR-024
// Why: The names, the attributes, and the form of a symbol come from the notes of spike S2; no real export ran here.
test("the forms that exportToSvg writes, a link, and a round image pass", () => {
  const parts = [
    `<!-- svg-source:excalidraw --><metadata></metadata><defs><style class="style-fonts">\n${FONT}\n</style></defs>`,
    "<rect x=\"0\" y=\"0\" width=\"300\" height=\"220\" fill=\"#ffffff\"></rect>",
    "<g stroke-linecap=\"round\" transform=\"translate(20 20) rotate(0 50 50)\"><path d=\"M0 0 L1 1\" stroke=\"#1e1e1e\" stroke-width=\"2\" fill=\"none\"/></g>",
    "<text x=\"1\" y=\"2\" font-family=\"Excalifont, Segoe UI Emoji\" style=\"white-space: pre;\" direction=\"ltr\">a &amp; b &lt;c> &#8800;</text>",
    "<mask id=\"mask-a\"><rect x=\"0\" y=\"0\" fill=\"#fff\" width=\"9\" height=\"9\"></rect></mask><g mask=\"url(#mask-a)\"></g>",
    `<symbol id="image-abc123">${IMAGE}</symbol><g clip-path="url(&quot;#clip-1&quot;)"><use href="#image-abc123" width="9" height="9" opacity="1"></use></g>`,
    "<clipPath id=\"clip-1\"><rect width=\"9\" height=\"9\" rx=\"3\"></rect></clipPath>",
    "<a href=\"https://example.com/?a=1&amp;b=2\"><g></g></a><a href=\"mailto:x@example.com\"></a>",
  ];
  for (const part of parts) assert.deepEqual(checkExportSvg(doc(part)), { ok: true }, part.slice(0, 60));
  assert.deepEqual(checkExportSvg(doc(parts.join("\n"))), { ok: true });
  assert.deepEqual(checkExportSvg(`<?xml version="1.0" encoding="UTF-8"?>\n${doc("")}`), { ok: true });
});

// Spec: IMPS-429, IMPS-431, IMPS-432, SC-196
test("each hostile or unknown form is refused", () => {
  const hostile = [
    "<script>alert(1)</script>", "<foreignObject></foreignObject>", "<iframe></iframe>", "<object></object>", "<embed/>",
    "<animate attributeName=\"href\"/>", "<set/>", "<SCRIPT></SCRIPT>", "<svg:script></svg:script>", "<filter></filter>",
    "<g onload=\"x()\"></g>", "<g ONCLICK=\"x()\"></g>", "<g onload = 'x()'></g>", "<g x:onload=\"x()\"></g>",
    "<a href=\"javascript:alert(1)\"></a>", "<a href=\"java&#115;cript:alert(1)\"></a>", "<a href=\" https://example.com\"></a>",
    "<a xlink:href=\"data:text/html,x\"></a>", "<image href=\"https://example.com/x.png\"></image>",
    "<image href=\"//example.com/x.png\"></image>", "<image href=\"file:///c:/x\"></image>",
    "<use href=\"https://example.com/x.svg#a\"></use>", "<use href=\"data:image/svg+xml;base64,AA==#a\"></use>",
    "<rect fill=\"url(https://example.com/x)\"></rect>", "<rect fill=\"URL( 'https://example.com/x' )\"></rect>",
    "<rect fill=\"\\75rl(https://example.com/x)\"></rect>", "<rect fill=\"url&#40;https://example.com/x)\"></rect>",
    "<g style=\"background: image-set('https://example.com/x' 1x)\"></g>",
    "<style>@import 'https://example.com/x.css';</style>", "<style>a { fill: url(https://example.com/x) }</style>",
    "<style>a { fill: \\75rl(x) }</style>", "<style>a { fill: &#117;rl(x) }</style>",
    "<style>@font-face { src: url(data:text/css;base64,AA==) }</style>", "<style><g></g></style>",
    "<style>a { color: red }<!-- x -->b { fill: url(https://example.com/x) }</style>",
    "<g xml:base=\"https://example.com/\"></g>", "<g xmlns=\"http://www.w3.org/1999/xhtml\"></g>", "<g src=\"x\"></g>",
    "<g a=b></g>", "<g a></g>", "<g a=\"1\" a=\"2\"></g>", "<g a=\"<\"></g>", "<g a=\"&bad;\"></g>", "<g a=\"1\"b=\"2\"></g>",
    "<![CDATA[x]]>", "<?pi x?>", "<!DOCTYPE svg>", "<!-- a -- b -->", "<!-- open", "<g>", "</g>", "<g></a>", "< g></g>",
  ];
  for (const part of hostile) assert.equal(checkExportSvg(doc(part)).ok, false, part);
  const broken = [
    null, "", "text", "<g></g>", `${doc("")}<svg></svg>`, `x${doc("")}`, `${doc("")}x`, "<!DOCTYPE svg [<!ENTITY a 'b'>]><svg></svg>", ROOT,
    "<svg xmlns=\"http://www.w3.org/1999/xhtml\"></svg>", "<svg onload=\"x()\"></svg>",
  ];
  for (const text of broken) assert.equal(checkExportSvg(text).ok, false, String(text));
});

// Spec: IMPS-410, IMPS-411, IMPS-412, FR-285
test("a swap changes only the href inside the symbol of the file, and tells which files it found", () => {
  const svg = doc(`<symbol id="image-one">${IMAGE}</symbol><symbol id="image-two">${IMAGE}</symbol><use href="#image-one"></use>`);
  const base64 = Buffer.from("<svg onload=\"x()\"/>").toString("base64");
  const out = swapSvgImages(svg, [{ fileId: "one", base64 }, { fileId: "gone", base64 }]);
  assert.deepEqual(out.swapped, ["one"]);
  assert.equal(out.svg, svg.replace(PNG, `data:image/svg+xml;base64,${base64}`));
  assert.deepEqual(checkExportSvg(out.svg), { ok: true }, "the result still passes the check");
  assert.deepEqual(swapSvgImages(svg, []), { svg, swapped: [] });
});

// Spec: IMPS-430
test("a file with a picture of 4 MB passes the check", () => {
  const big = doc(`<symbol id="image-one"><image href="data:image/png;base64,${"A".repeat(4 * 1024 * 1024)}"></image></symbol>`);
  assert.deepEqual(checkExportSvg(big), { ok: true });
});

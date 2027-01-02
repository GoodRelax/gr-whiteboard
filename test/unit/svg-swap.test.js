"use strict";

// Summary: Tests of SvgSwap: the forms of an Excalidraw export pass, each hostile form is refused, and a swap changes the href only.

const test = require("node:test");
const assert = require("node:assert/strict");
const { exportSvgSafety, swapSvgImages } = require("../../skills/talk-on-board/scripts/lib/svg-swap");

const ROOT = "<svg version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 300 220\" width=\"300\" height=\"220\">";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const FONT = "@font-face { font-family: Excalifont; src: url(data:font/woff2;base64,d09GMg//AB+=); }";
const IMAGE = `<image href="${PNG}" preserveAspectRatio="none" width="100%" height="100%"></image>`;

// Summary: svgDocument shall return an SVG document of the export root with the given inside.
// @purity pure
function svgDocument(inside) {
  return `${ROOT}${inside}</svg>`;
}

// Why: The names, the attributes, and the form of a symbol come from the notes of spike S2; no real export ran here.
// Spec: IMPS-431, ADR-024
test("given the forms that exportToSvg writes, a web link, and a round image, when exportSvgSafety checks the SVG, then it is safe", () => {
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
  for (const part of parts) assert.deepEqual(exportSvgSafety(svgDocument(part)), { isSafe: true }, part.slice(0, 60));
  assert.deepEqual(exportSvgSafety(svgDocument(parts.join("\n"))), { isSafe: true });
  assert.deepEqual(exportSvgSafety(`<?xml version="1.0" encoding="UTF-8"?>\n${svgDocument("")}`), { isSafe: true });
});

// Spec: IMPS-429, IMPS-431, IMPS-432
test("given an SVG that holds one hostile or unknown form, when exportSvgSafety checks it, then it is not safe", () => {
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
  for (const part of hostile) assert.equal(exportSvgSafety(svgDocument(part)).isSafe, false, part);
});

// Spec: IMPS-429, IMPS-431
test("given no text, no SVG, a second root, text around the root, an entity, or a root of another kind, when exportSvgSafety checks it, then it is not safe", () => {
  const broken = [
    null, "", "text", "<g></g>", `${svgDocument("")}<svg></svg>`, `x${svgDocument("")}`, `${svgDocument("")}x`, "<!DOCTYPE svg [<!ENTITY a 'b'>]><svg></svg>", ROOT,
    "<svg xmlns=\"http://www.w3.org/1999/xhtml\"></svg>", "<svg onload=\"x()\"></svg>",
  ];
  for (const text of broken) assert.equal(exportSvgSafety(text).isSafe, false, String(text));
});

const TWO_SYMBOLS = svgDocument(`<symbol id="image-one">${IMAGE}</symbol><symbol id="image-two">${IMAGE}</symbol><use href="#image-one"></use>`);
const SVG_FILE_BASE64 = Buffer.from("<svg onload=\"x()\"/>").toString("base64");

// Summary: swappedTwoSymbols shall swap the original SVG of the file one, and of a file that the export does not hold, into TWO_SYMBOLS.
// @purity pure
function swappedTwoSymbols() {
  return swapSvgImages(TWO_SYMBOLS, [{ fileId: "one", base64: SVG_FILE_BASE64 }, { fileId: "gone", base64: SVG_FILE_BASE64 }]);
}

// Spec: IMPS-410, IMPS-411, IMPS-412, FR-285
test("given an export with two symbols and the files one and gone, when swapSvgImages runs, then only the href in the symbol of one changes and swapped names one", () => {
  const swapped = swappedTwoSymbols();
  assert.deepEqual(swapped.swapped, ["one"]);
  assert.equal(swapped.svg, TWO_SYMBOLS.replace(PNG, `data:image/svg+xml;base64,${SVG_FILE_BASE64}`));
});

// Spec: IMPS-411, IMPS-412
test("given an SVG file that would be hostile on its own, when swapSvgImages puts it in as a data URL, then the result still passes exportSvgSafety", () => {
  assert.deepEqual(exportSvgSafety(swappedTwoSymbols().svg), { isSafe: true }, "the result still passes the check");
});

// Spec: IMPS-410
test("given no files, when swapSvgImages runs, then the SVG stays as it is and nothing is swapped", () => {
  assert.deepEqual(swapSvgImages(TWO_SYMBOLS, []), { svg: TWO_SYMBOLS, swapped: [] });
});

// Spec: IMPS-430
test("given an export with a picture of 4 MB, when exportSvgSafety checks it, then it is safe", () => {
  const big = svgDocument(`<symbol id="image-one"><image href="data:image/png;base64,${"A".repeat(4 * 1024 * 1024)}"></image></symbol>`);
  assert.deepEqual(exportSvgSafety(big), { isSafe: true });
});

// Summary: Pictures and scenes for the Playwright tests: PNG files, SVG files with a scene of Excalidraw, and a reader of PNG pixels.
// Why: The tests make their files themselves, so the repository holds no picture.

import zlib from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SCENE_MIME = "application/vnd.excalidraw+json";
const BYTES_PER_PIXEL = Object.freeze({ 2: 3, 6: 4 });

// Section: PNG

// @purity pure
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// @purity pure
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// Summary: pngOf shall return a PNG file of one color, [red, green, blue, alpha].
// @purity pure
export function pngOf(width, height, color) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from(color)))]);
  const rows = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

// Summary: noisePngOf shall return a PNG of random pixels that does not pack, of about 4 bytes for each pixel.
// @purity non-pure
export function noisePngOf(size) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const stride = size * 4 + 1;
  const rows = Buffer.alloc(stride * size);
  for (let i = 0; i < rows.length; i += 1) rows[i] = i % stride === 0 ? 0 : Math.floor(Math.random() * 256);
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

// @purity pure
function paeth(a, b, c) {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// Summary: readPng shall return `{width, height, at(x, y)}` of a PNG with 8 bits for each channel and no interlace, as a browser writes it.
// @purity pure
export function readPng(file) {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("no PNG signature");
  const parts = [];
  let head = null;
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const data = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") head = data;
    if (type === "IDAT") parts.push(data);
    at += length + 12;
  }
  const [width, height, depth, colorType, interlace] = [head.readUInt32BE(0), head.readUInt32BE(4), head[8], head[9], head[12]];
  const size = BYTES_PER_PIXEL[colorType];
  if (depth !== 8 || !size || interlace !== 0) throw new Error(`a PNG form that this reader does not know: ${depth} ${colorType} ${interlace}`);
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * size;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const left = x >= size ? pixels[y * stride + x - size] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const corner = x >= size && y > 0 ? pixels[(y - 1) * stride + x - size] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) guess = paeth(left, up, corner);
      pixels[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + guess) & 255;
    }
  }
  return {
    width, height,
    // Summary: at shall return [red, green, blue, alpha] of one pixel.
    at(x, y) {
      const from = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * size;
      return [pixels[from], pixels[from + 1], pixels[from + 2], size === 4 ? pixels[from + 3] : 255];
    },
  };
}

// Summary: isNear shall be true when two colors differ by at most `distance` in each channel.
// @purity pure
export function isNear([r, g, b], [red, green, blue], distance = 12) {
  return Math.abs(r - red) <= distance && Math.abs(g - green) <= distance && Math.abs(b - blue) <= distance;
}

// Summary: countColor shall return how many pixels of every `step`-th place have nearly this color.
// @purity pure
export function countColor(png, color, { step = 2, distance = 12 } = {}) {
  let count = 0;
  for (let y = 0; y < png.height; y += step) {
    for (let x = 0; x < png.width; x += step) {
      const pixel = png.at(x, y);
      if (pixel[3] > 200 && isNear(pixel, color, distance)) count += 1;
    }
  }
  return count;
}

// @purity pure
export function pngUrl(file) {
  return `data:image/png;base64,${file.toString("base64")}`;
}

// Section: Scenes

// @purity pure
export function sceneText(elements, { type = "excalidraw", files = {} } = {}) {
  return JSON.stringify({ type, version: 2, source: "test", elements, appState: {}, files });
}

// Summary: svgWithScene shall return an SVG text that holds a packed scene in the form of Excalidraw 0.18.1.
// Why: `scene` is the text of the scene or its bytes, so a test can pack more than 64 MB without a string of that size.
// @purity pure
export function svgWithScene(scene) {
  const packed = JSON.stringify({ version: "1", encoding: "bstring", compressed: true, encoded: zlib.deflateSync(scene).toString("latin1") });
  return `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><metadata>`
    + `<!-- payload-type:${SCENE_MIME} --><!-- payload-version:2 --><!-- payload-start -->${Buffer.from(packed, "latin1").toString("base64")}<!-- payload-end -->`
    + `</metadata><rect width="100" height="50" fill="#a5d8ff"/></svg>`;
}

// @purity pure
export function plainSvg(inner = "<rect width=\"100\" height=\"50\" fill=\"#a5d8ff\"/>", attributes = "width=\"100\" height=\"50\"") {
  return `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inner}</svg>`;
}

// @purity pure
export function markdownImage(svgText) {
  return `![figure](data:image/svg+xml;base64,${Buffer.from(svgText, "utf8").toString("base64")})`;
}

// @purity pure
export function svgFile(text, name = "figure.svg") {
  return { name, type: "image/svg+xml", data: Buffer.from(text, "utf8") };
}

// Why: Windows gives no type for a name that ends with .excalidraw.
// @purity pure
export function sceneFile(text, name = "figure.excalidraw") {
  return { name, type: "", data: Buffer.from(text, "utf8") };
}

// Summary: savedScene shall return the scene that Excalidraw packed into a PNG or an SVG file.
// @purity pure
export function savedScene({ type, data }) {
  let packed;
  if (type === "image/png") {
    const start = data.indexOf(`${SCENE_MIME}\0`, 0, "latin1");
    const textAt = start + SCENE_MIME.length + 1;
    packed = data.toString("latin1", textAt, start + data.readUInt32BE(start - 8));
  } else {
    packed = Buffer.from(/<!-- payload-start -->([\s\S]+?)<!-- payload-end -->/.exec(data.toString("utf8"))[1], "base64").toString("latin1");
  }
  const { compressed, encoded } = JSON.parse(packed);
  const bytes = Buffer.from(encoded, "latin1");
  return JSON.parse((compressed ? zlib.inflateSync(bytes) : bytes).toString("utf8"));
}

// Summary: overLimitScene shall return the bytes of a scene of more than 64 MB, which pack to a small file.
// @purity pure
export function overLimitScene(elements) {
  const text = sceneText(elements);
  return Buffer.concat([Buffer.from(text.slice(0, -1)), Buffer.alloc(64 * 1024 * 1024 + 1, 0x20), Buffer.from("}")]);
}

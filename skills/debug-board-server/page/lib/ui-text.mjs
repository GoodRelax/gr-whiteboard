// Summary: UiText (Entity) shall give the UI texts of the Page by wording ID, from the rows of ui-text.json.
// Spec: FR-174, IMPS-373, IMPS-374, 5.14

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;
const MB = 1024 * 1024;

// Summary: textsOf shall return the English text of each row of ui-text.json by wording ID; a row of another form is left out.
// @purity pure
export function textsOf(document) {
  const rows = document !== null && typeof document === "object" && Array.isArray(document.texts) ? document.texts : [];
  const texts = new Map();
  for (const row of rows) {
    if (row && typeof row.id === "string" && row.text && typeof row.text.en === "string") texts.set(row.id, row.text.en);
  }
  return texts;
}

// Summary: textOf shall return the text of a wording ID, with each `{name}` replaced by its value; for an ID with no row, the ID itself.
// Why: A missing row shows its ID, so the fault shows and no other text stands in its place.
// @purity pure
export function textOf(texts, id, values = {}) {
  const text = texts.has(id) ? texts.get(id) : id;
  return text.replace(PLACEHOLDER, (whole, name) => (values[name] === undefined ? whole : String(values[name])));
}

// Summary: megabytesTextOf shall return a size in bytes as the words of a limit, such as "8 MB".
// @purity pure
export function megabytesTextOf(bytes) {
  return `${Math.round((bytes / MB) * 10) / 10} MB`;
}

// Summary: countTextOf shall return a whole number with the thousands marked, such as "50,000".
// @purity pure
export function countTextOf(count) {
  return count.toLocaleString("en-US");
}

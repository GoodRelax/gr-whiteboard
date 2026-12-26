"use strict";

// Summary: NpmTarball (Adapter) takes one package version from the npm registry, checks its integrity, and reads its files.
// Spec: IMPS-752, IMPS-753, IMPS-756
// Why: The registry gives `dist.integrity` (sha512) for each version; a tarball that differs is refused.

const crypto = require("node:crypto");
const zlib = require("node:zlib");

const REGISTRY = "https://registry.npmjs.org";
const BLOCK = 512;
// Why: The license files of a package stand in its top folder under these names (npm publishes them always).
const LICENSE_FILE_PATTERN = /^(?:licen[cs]e|copying|notice)(?:[.-][A-Za-z0-9.-]*)?$/i;

// Summary: tarEntriesOf shall return the regular files of an uncompressed tar archive as { name, data }.
// Why: npm tarballs use ustar headers, with the long names of pax headers ("x") for some files.
// @purity pure
function tarEntriesOf(archive) {
  const entries = [];
  let offset = 0;
  let longName = null;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const text = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(text(124, 12).trim() || "0", 8);
    const type = text(156, 1) || "0";
    const prefix = text(345, 155);
    const name = longName || (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    const data = archive.subarray(offset + BLOCK, offset + BLOCK + size);
    longName = null;
    if (type === "x") {
      const match = /\d+ path=([^\n]*)\n/.exec(data.toString("utf8"));
      if (match) longName = match[1];
    } else if (type === "0" || type === "\0") {
      entries.push({ name, data: Buffer.from(data) });
    }
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return entries;
}

// Summary: licenseEntriesOf shall return the license files in the top folder of a package of a tarball.
// @purity pure
function licenseEntriesOf(entries) {
  return entries.filter((entry) => {
    // @purity pure
    const parts = entry.name.split("/");
    return parts.length === 2 && LICENSE_FILE_PATTERN.test(parts[1]);
  });
}

// Summary: isIntegrityMet shall tell whether the bytes have the sha512 of an npm `dist.integrity` value.
// @purity pure
function isIntegrityMet(bytes, integrity) {
  const match = /^sha512-(.+)$/.exec(String(integrity || ""));
  if (!match) return false;
  return crypto.createHash("sha512").update(bytes).digest("base64") === match[1];
}

// Summary: fetchPackageVersion shall return the registry record of one version and the checked files of its tarball.
// @purity non-pure
async function fetchPackageVersion(name, version, fetchBytes) {
  const record = JSON.parse((await fetchBytes(`${REGISTRY}/${name.replace("/", "%2F")}/${encodeURIComponent(version)}`)).toString("utf8"));
  const tarball = await fetchBytes(record.dist.tarball);
  if (!isIntegrityMet(tarball, record.dist.integrity)) throw new Error(`integrity check failed: ${name}@${version}`);
  return { record, entries: tarEntriesOf(zlib.gunzipSync(tarball)) };
}

module.exports = { fetchPackageVersion, isIntegrityMet, licenseEntriesOf, tarEntriesOf };

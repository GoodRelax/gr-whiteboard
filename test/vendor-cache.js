"use strict";

// Summary: The cache of the libraries of the Page for the tests: the folder `.run/vendor-cache/<manifest ID>/`, which each Board
// Server of the tests takes through GRWB_VENDOR_COPIES_FOLDER in place of the internet (IMPS-758).
// Why: A test never fetches 48 MB. The cache comes once from the network, by the tool or by this file:
//   node tools/vendor-page-libraries/cli.js --copies-folder .run/vendor-cache   (also writes the list)
//   node test/vendor-cache.js                                            (only the cache, by the fetch of the Board Server)

const fs = require("fs");
const path = require("path");
const { fetchVendorCopies, manifestIdOf } = require("../skills/debug-board-server/scripts/lib/page-library-fetcher");

const REPO = path.join(__dirname, "..");
const MANIFEST_PATH = path.join(REPO, "skills", "debug-board-server", "vendor-manifest.json");
const CACHE_ROOT = path.join(REPO, ".run", "vendor-cache");

// Summary: readVendorCacheFolder shall return the folder of the cache for the list of the plugin.
// @purity semi-pure-mutable
function readVendorCacheFolder() {
  return path.join(CACHE_ROOT, manifestIdOf(fs.readFileSync(MANIFEST_PATH)));
}

// Summary: fillVendorCache shall fetch the libraries of the Page into the cache once, when the cache lacks them.
// @purity non-pure
async function fillVendorCache() {
  const manifestBytes = fs.readFileSync(MANIFEST_PATH);
  const manifestId = manifestIdOf(manifestBytes);
  if (fs.existsSync(path.join(CACHE_ROOT, manifestId))) return path.join(CACHE_ROOT, manifestId);
  await fetchVendorCopies({ manifest: JSON.parse(manifestBytes.toString("utf8")), manifestId, vendorRoot: CACHE_ROOT });
  return path.join(CACHE_ROOT, manifestId);
}

if (require.main === module) {
  fillVendorCache().then((folder) => process.stdout.write(`vendor cache: ${path.relative(REPO, folder)}\n`), (error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { fillVendorCache, readVendorCacheFolder };

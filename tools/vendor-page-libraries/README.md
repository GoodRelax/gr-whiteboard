# vendor-page-libraries

Walks the pinned libraries of the Page on esm.sh and in the npm registry, and writes the list
`skills/debug-board-server/vendor-manifest.json` with the license files in `skills/debug-board-server/vendor-licenses/`
(spec APR-8, IMPS-752, IMPS-753). The repository holds no copy of the libraries (R-332): at the first start the Board
Server fetches each file of the list, checks its SHA-256, and keeps it in `<Data Root>/vendor/<manifest ID>/`
(FR-1248, IMPS-754 to IMPS-760).

```bash
node tools/vendor-page-libraries/cli.js                                # walk, check, and write the list
node tools/vendor-page-libraries/cli.js --copies-folder .run/vendor-cache     # also write the copies (the cache of the tests)
node tools/vendor-page-libraries/cli.js --check                        # walk and check, write nothing
```

| Exit code | Meaning |
|:---|:---|
| 0 | Written (or checked with `--check`) |
| 1 | A check failed; nothing is written |
| 2 | A bad argument |

## Sources

`vendor-sources.json` (schema `docs/schema/vendor-sources.schema.json`) holds the pinned sources:

- `importMap`: each bare name of the import map of the Page and its esm.sh URL with the fixed version and
  `target=es2022`. The tool fetches each module and every module that it imports, and keeps the esm.sh path of each
  module as its path under `packages/`. An import of an esm.sh path becomes the relative path of the copy; a stub of
  esm.sh (only `export ... from` one module) counts as the module that it names. A template literal that starts with
  `https://esm.sh/` (the second source of each font of Excalidraw, `ASSETS_FALLBACK_URL`) starts with
  `${self.location.origin}/vendor/packages/` instead, so the Page names no other host; any other address of esm.sh in a
  module stops the run.
- `npmFiles`: files that come from an npm tarball (the CSS and the fonts of Excalidraw). The tool checks each tarball
  against `dist.integrity` of the registry.
- `esmShLicensePackage`: the npm package whose license covers the Node.js shims of esm.sh under `packages/node/`.

## The list

`vendor-manifest.json` (schema `docs/schema/vendor-manifest.schema.json`, format version 2) holds the import map, the
packages with their versions and licenses, the tarballs with their `integrity`, the `addressAliases` of the stubs and
the redirects, and each file with its path, its source (`esmShAddress`, or `tarballPackage` with `pathInTarball`), its
size, and the SHA-256 of the bytes that the Board Server serves (after the writing of the imports). The Board API serves
only the files of this list.

The rules of the writing live in `skills/debug-board-server/scripts/lib/esm-module-rules.js`, and the fetch in
`skills/debug-board-server/scripts/lib/page-library-fetcher.js`; the tool and the Board Server share both. Before the tool
writes the list, it runs the fetch of the Board Server from the bytes that it walked (no second request) and checks
every SHA-256, so a list that the Board Server cannot meet never leaves the tool.

The tool also takes the license files of every package from its npm tarball. For an MIT package whose tarball holds no
license file, it writes a note with the MIT text in their place, and a package with neither stops the run.

The tool sends a generic user agent and no data of the user. It reads only `registry.npmjs.org` and `esm.sh`.

## Taking a new version

1. Change the version in the URL of `vendor-sources.json` (and in `npmFiles` and in `excalidraw-asset-path.mjs` for
   Excalidraw). Keep the two-week rule of NFR-009.
2. Run the tool with `--copies-folder .run/vendor-cache`. It prints the new import map and the manifest ID.
3. Put the import map into `skills/debug-board-server/page/index.html`, and the path of the CSS of Excalidraw into its
   `<link>`. A unit test (`test/unit/page-lib.test.js`) fails while the import map and the list differ.
4. Write the versions into NFR-009, the README ("Libraries of the page"), and NOTICE.
5. Run the unit tests, the integration tests, and the Playwright tests; they take the copies from `.run/vendor-cache/`
   through `GRWB_VENDOR_COPIES_FOLDER` (`test/vendor-cache.js`). `test/e2e/library-hosts.spec.mjs` checks that a Page with every
   other host refused still opens.

esm.sh resolves the version ranges of the inner packages when the tool runs, so a new run may take newer inner
packages; the list shows them. If esm.sh later builds a listed file with other bytes, the fetch of the Board Server stops
with `PageLibrariesUnavailable` (L-1); a new run of the tool and a new version of the plugin fix it.

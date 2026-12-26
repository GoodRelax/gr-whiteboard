// Summary: ExcalidrawAssetPath (Framework) shall name the folder from which Excalidraw loads its fonts: the copy on the Board Server.
// Spec: IMPS-751, FR-1246
// Why: Without it, Excalidraw loads its fonts from esm.sh, which the Content Security Policy of the Page refuses.
window.EXCALIDRAW_ASSET_PATH = "/vendor/packages/@excalidraw/excalidraw@0.18.1/dist/prod/";

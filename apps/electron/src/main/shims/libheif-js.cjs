/**
 * Shim: `heic-decode` requires `libheif-js/wasm-bundle`; in main.cjs that require lands here instead, and this
 * loads libheif (LGPL-3.0) from its own file, dist/resources/libheif/libheif-bundle.js, which the build copies
 * there unmodified (apps/electron/scripts/copy-assets.ts). Kept out of main.cjs so a person can replace the
 * library, as the LGPL requires and the owner decided (DSK-14, #441; scripts/build/libheif.ts).
 *
 * Wired in with esbuild's `--alias:libheif-js/wasm-bundle=...` wherever main.cjs is built (package.json's
 * build:main and build:main:win, scripts/electron-build-main.ts, scripts/electron-dev.ts). The require below
 * takes a computed path, so esbuild leaves it for run time. A development build that has not copied the file
 * loads the installed package's own copy.
 */
const { existsSync } = require('fs')
const { join } = require('path')

const shipped = join(__dirname, 'resources', 'libheif', 'libheif-bundle.js')
const installed = ['libheif-js', 'libheif-wasm', 'libheif-bundle.js'].join('/')

// What libheif-js/wasm-bundle.js does with the same file
module.exports = require(existsSync(shipped) ? shipped : installed)()

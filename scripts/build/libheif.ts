/**
 * libheif-js (LGPL-3.0) in the desktop app: its own file, never part of main.cjs (DSK-14, #441).
 *
 * The owner approved libheif-js only as a separate file that a person can replace, as the LGPL requires. So:
 * - every build of main.cjs aliases `libheif-js/wasm-bundle` (what `heic-decode` requires) to
 *   apps/electron/src/main/shims/libheif-js.cjs, which loads the library at run time from
 *   dist/resources/libheif/libheif-bundle.js;
 * - apps/electron/scripts/copy-assets.ts copies the installed package's libheif-bundle.js and LICENSE there
 *   unmodified (electron-builder ships dist/**), and fails the build when main.cjs's metafile still has an
 *   input from libheif-js.
 *
 * Tested in scripts/__tests__/libheif-separate-file.test.ts, which bundles heic-decode with each build's
 * aliases and decodes a real HEIC through the copied file.
 */
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** What `heic-decode` requires, aliased to the shim in every build of main.cjs. */
export const LIBHEIF_IMPORT = 'libheif-js/wasm-bundle'
/** The shim, repository-relative. */
export const LIBHEIF_SHIM = 'apps/electron/src/main/shims/libheif-js.cjs'
/** The library's own file, relative to dist/resources (where the shim looks for it). */
export const LIBHEIF_RESOURCE = 'libheif/libheif-bundle.js'

const requireHere = createRequire(import.meta.url)

/** The installed package's file that `libheif-js/wasm-bundle` loads. */
export function installedLibheifBundle(): string {
  return requireHere.resolve('libheif-js/libheif-wasm/libheif-bundle.js')
}

/**
 * Copies libheif-bundle.js and its LICENSE, unmodified, into `<resourcesDir>/libheif/`. Returns the installed file
 * it copied, for the build's list of copied package files (THIRD_PARTY_LICENSES.txt lists libheif-js from it).
 */
export function copyLibheif(resourcesDir: string, from: string = installedLibheifBundle()): string {
  const to = join(resourcesDir, LIBHEIF_RESOURCE)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  copyFileSync(join(dirname(from), 'LICENSE'), join(dirname(to), 'LICENSE'))
  return from
}

/** The inputs of an esbuild metafile that come from libheif-js: none, unless the alias was lost. */
export function libheifInputs(metafile: { inputs: Record<string, unknown> }): string[] {
  return Object.keys(metafile.inputs).filter((input) => /(^|\/)node_modules\/libheif-js\//.test(input.replace(/\\/g, '/'))).sort()
}

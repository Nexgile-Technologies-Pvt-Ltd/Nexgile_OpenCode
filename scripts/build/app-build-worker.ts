/**
 * The app compiler's worker and wasm (ART-67, #309), written next to `main.cjs`.
 *
 * `packages/server-core/src/artifacts/app-build.ts` starts `app-build-worker.mjs` in a worker thread and
 * hands it `esbuild.wasm`; neither exists inside the bundled main process, so the build writes both into
 * `apps/electron/dist/` (packaged with `dist/**`). esbuild-wasm is pure JavaScript and WebAssembly, so
 * the same two files serve Linux, macOS and Windows. Tailwind (ART-71) is plain JavaScript too, and
 * its theme and reset, imported `with { type: 'text' }`, are bundled into the worker as strings by the
 * plugin below (esbuild 0.25 does not read that attribute itself).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build, type Plugin } from 'esbuild'
import { writeCopiedFilesMeta } from '../licenses/collect'

const ROOT_DIR = join(import.meta.dir, '..', '..')
const WORKER_SOURCE = join(ROOT_DIR, 'packages/server-core/src/artifacts/app-build-worker.ts')

export const APP_BUILD_WORKER_FILE = 'app-build-worker.mjs'
export const APP_BUILD_WASM_FILE = 'esbuild.wasm'

/** Loads a file imported `with { type: 'text' }` as a string (Tailwind's theme.css and preflight.css). */
export const textImportPlugin: Plugin = {
  name: 'nexgile-text-imports',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, args => {
      if (args.with?.type !== 'text') return undefined
      return { contents: readFileSync(args.path, 'utf8'), loader: 'text' }
    })
  },
}

/** Builds the worker into `distDir` and copies the esbuild.wasm it runs; throws when either is missing after. */
export async function buildAppBuildWorker(distDir: string): Promise<void> {
  mkdirSync(distDir, { recursive: true })
  const worker = join(distDir, APP_BUILD_WORKER_FILE)
  const result = await build({
    entryPoints: [WORKER_SOURCE],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: worker,
    logLevel: 'warning',
    plugins: [textImportPlugin],
    // The worker resolves workspace packages from the repo, like the main bundle
    absWorkingDir: ROOT_DIR,
    // DSK-14: the files it bundles, for the licence list (scripts/licenses/collect.ts)
    metafile: true,
  })
  const metaDir = join(distDir, 'meta')
  mkdirSync(metaDir, { recursive: true })
  writeFileSync(join(metaDir, 'app-build-worker.json'), JSON.stringify(result.metafile))
  const require = createRequire(join(ROOT_DIR, 'packages/server-core/package.json'))
  const wasm = join(distDir, APP_BUILD_WASM_FILE)
  const wasmSource = require.resolve('esbuild-wasm/esbuild.wasm')
  copyFileSync(wasmSource, wasm)
  writeCopiedFilesMeta(join(metaDir, 'copied-app-build.json'), ROOT_DIR, [wasmSource])
  if (!existsSync(worker) || !existsSync(wasm)) throw new Error(`The app compiler was not written to ${distDir}`)
}

if (import.meta.main) {
  await buildAppBuildWorker(process.argv[2] ?? join(ROOT_DIR, 'apps/electron/dist'))
  console.log('✅ App compiler worker built')
}

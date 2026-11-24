/**
 * The app compiler's worker and wasm (ART-67, #309), written next to `main.cjs`.
 *
 * `packages/server-core/src/artifacts/app-build.ts` starts `app-build-worker.mjs` in a worker thread and
 * hands it `esbuild.wasm`; neither exists inside the bundled main process, so the build writes both into
 * `apps/electron/dist/` (packaged with `dist/**`). esbuild-wasm is pure JavaScript and WebAssembly, so
 * the same two files serve Linux, macOS and Windows.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build } from 'esbuild'

const ROOT_DIR = join(import.meta.dir, '..', '..')
const WORKER_SOURCE = join(ROOT_DIR, 'packages/server-core/src/artifacts/app-build-worker.ts')

export const APP_BUILD_WORKER_FILE = 'app-build-worker.mjs'
export const APP_BUILD_WASM_FILE = 'esbuild.wasm'

/** Builds the worker into `distDir` and copies the esbuild.wasm it runs; throws when either is missing after. */
export async function buildAppBuildWorker(distDir: string): Promise<void> {
  mkdirSync(distDir, { recursive: true })
  const worker = join(distDir, APP_BUILD_WORKER_FILE)
  await build({
    entryPoints: [WORKER_SOURCE],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: worker,
    logLevel: 'warning',
    // The worker resolves workspace packages from the repo, like the main bundle
    absWorkingDir: ROOT_DIR,
  })
  const require = createRequire(join(ROOT_DIR, 'packages/server-core/package.json'))
  const wasm = join(distDir, APP_BUILD_WASM_FILE)
  copyFileSync(require.resolve('esbuild-wasm/esbuild.wasm'), wasm)
  if (!existsSync(worker) || !existsSync(wasm)) throw new Error(`The app compiler was not written to ${distDir}`)
}

if (import.meta.main) {
  await buildAppBuildWorker(process.argv[2] ?? join(ROOT_DIR, 'apps/electron/dist'))
  console.log('✅ App compiler worker built')
}

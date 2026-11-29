/**
 * The renderer's metafile (DSK-14, #441): every module and asset file the production build puts into
 * `dist/renderer`, workers included, written as `dist/meta/renderer.json` in esbuild's metafile shape
 * (`{ "inputs": { "<path relative to the repository root>": {} } }`). scripts/licenses/collect.ts reads
 * it with the main process's and the preloads' metafiles and lists the packages they come from in
 * THIRD_PARTY_LICENSES.txt; scripts/release/check-notices.ts compares it with the packaged list.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Rollup module ids as paths relative to `root`, sorted. Virtual modules (`\0...`, `vite/...`) have no
 * file and are left out, except a virtual wrapper of a real file (`\0/abs/file.js?commonjs-proxy`).
 */
export function moduleInputs(ids: Iterable<string>, root: string): string[] {
  const inputs = new Set<string>()
  for (const id of ids) {
    const path = id.replace(/^\0+/, '').replace(/[?#].*$/, '')
    if (!isAbsolute(path) && !/^[A-Za-z]:[\\/]/.test(path)) continue
    inputs.add(relative(root, path).replace(/\\/g, '/'))
  }
  return [...inputs].sort()
}

export interface BundledModules {
  /** For `plugins` */
  plugin: () => Plugin
  /** For `worker.plugins`: worker bundles are separate Rollup builds */
  workerPlugin: () => Plugin
}

/** One instance per build: the main build and its workers add to the same list, written once at the end. */
export function bundledModules(options: { root: string; outFile: string }): BundledModules {
  const ids = new Set<string>()
  const collect = (): Plugin => {
    let viteRoot = options.root
    return {
      name: 'nexgile-bundled-modules-collect',
      apply: 'build',
      configResolved(config) {
        viteRoot = config.root
      },
      generateBundle(_output, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type === 'chunk') for (const id of item.moduleIds) ids.add(id)
          // An emitted asset (a font, an image, a wasm file) names the files it was made from,
          // relative to Vite's root
          else for (const file of item.originalFileNames ?? []) ids.add(isAbsolute(file) ? file : resolve(viteRoot, file))
        }
      },
    }
  }
  return {
    workerPlugin: collect,
    plugin: () => ({
      ...collect(),
      name: 'nexgile-bundled-modules',
      closeBundle() {
        const inputs: Record<string, Record<string, never>> = {}
        for (const input of moduleInputs(ids, options.root)) inputs[input] = {}
        mkdirSync(dirname(options.outFile), { recursive: true })
        writeFileSync(options.outFile, JSON.stringify({ inputs }, null, 2) + '\n')
      },
    }),
  }
}

/**
 * The budget of the Console: `vite build` fails when a start needs more than this. Counted is what a browser loads until a page stands
 * there, compressed as the Runtime sends it: the document, its code and styles, and the code of the largest page.
 */
import { gzipSync } from 'node:zlib'
import type { Plugin, Rollup } from 'vite'

export const BUDGET_KB = 200

type Chunk = Pick<Rollup.OutputChunk, 'type' | 'code' | 'imports' | 'isEntry' | 'isDynamicEntry'> & { viteMetadata?: { importedCss: Set<string> } }
type Files = Record<string, Chunk | Pick<Rollup.OutputAsset, 'type' | 'source'>>

const zipped = (file: Files[string]): number => gzipSync(file.type === 'chunk' ? file.code : file.source, { level: 9 }).byteLength

/** The files that a chunk needs before it runs, with itself. */
function neededBy(name: string, files: Files, found = new Set<string>()): Set<string> {
  const file = files[name]
  if (!file || found.has(name)) return found
  found.add(name)
  if (file.type === 'chunk') {
    for (const css of file.viteMetadata?.importedCss ?? []) found.add(css)
    for (const other of file.imports) neededBy(other, files, found)
  }
  return found
}

export function startSize(files: Files): { bytes: number; page: string } {
  const start = new Set<string>()
  for (const [name, file] of Object.entries(files)) if (name.endsWith('.html') || (file.type === 'chunk' && file.isEntry)) neededBy(name, files, start)
  const sizeOf = (names: Iterable<string>): number => [...names].reduce((sum, name) => sum + (files[name] ? zipped(files[name]) : 0), 0)
  let largest = { bytes: 0, page: '' }
  for (const [name, file] of Object.entries(files)) {
    if (file.type !== 'chunk' || !file.isDynamicEntry) continue
    const bytes = sizeOf([...neededBy(name, files)].filter((one) => !start.has(one)))
    if (bytes > largest.bytes) largest = { bytes, page: name }
  }
  return { bytes: sizeOf(start) + largest.bytes, page: largest.page }
}

export function sizeBudget(kb = BUDGET_KB): Plugin {
  return {
    name: 'console-size-budget',
    apply: 'build',
    writeBundle(_, files) {
      const { bytes, page } = startSize(files as Files)
      const words = `A start needs ${(bytes / 1000).toFixed(1)} KB of ${kb} KB, compressed, with the largest page (${page})`
      if (bytes > kb * 1000) this.error(`${words}. Load what the first page does not show when it is needed.`)
      this.info(words)
    },
  }
}

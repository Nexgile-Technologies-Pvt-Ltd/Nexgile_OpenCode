/**
 * The budget of the Console: `vite build` fails when a start needs more than this. Counted is what a browser loads until a page stands
 * there, compressed as the Runtime sends it: the document, its code and styles, the texts of one language, the longest, and the code of the
 * largest page, with the late texts (`src/i18n/late.ts`) that it brings along.
 */
import { gzipSync } from 'node:zlib'
import type { Plugin, Rollup } from 'vite'
import { LATE } from '../src/i18n/late.ts'
import { LATE_FILE } from './late-texts.ts'

export const BUDGET_KB = 200

type Chunk = Pick<Rollup.OutputChunk, 'type' | 'code' | 'imports' | 'isEntry' | 'isDynamicEntry'> & Partial<Pick<Rollup.OutputChunk, 'facadeModuleId'>> & { viteMetadata?: { importedCss: Set<string> } }
type Files = Record<string, Chunk | Pick<Rollup.OutputAsset, 'type' | 'source'>>

const zipped = (file: Files[string]): number => gzipSync(file.type === 'chunk' ? file.code : file.source, { level: 9 }).byteLength

/** Whether a chunk has texts, and which: those of a start, or the beginning of late ones. */
const textsIn = ({ facadeModuleId }: Chunk): string | null => {
  const found = LATE_FILE.exec(facadeModuleId ?? '')
  return found && (found[1] ?? 'start')
}
/** A page that names a late text has asked for all with this beginning. */
const LATE_TEXT = new RegExp(`["'\`](?!\\w+\\.title["'\`])(${LATE.join('|').replaceAll('.', '\\.')})\\.[a-zA-Z]`, 'g')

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
  /** The longest language of each. */
  const texts = new Map<string, number>()
  const pages: Array<{ name: string; bytes: number; late: Set<string> }> = []
  for (const [name, file] of Object.entries(files)) {
    if (file.type !== 'chunk' || !file.isDynamicEntry) continue
    const needs = [...neededBy(name, files)].filter((one) => !start.has(one))
    const bytes = sizeOf(needs)
    const part = textsIn(file)
    if (part !== null) texts.set(part, Math.max(texts.get(part) ?? 0, bytes))
    else pages.push({ name, bytes, late: new Set(needs.flatMap((one) => { const part = files[one]; return part?.type === 'chunk' ? [...part.code.matchAll(LATE_TEXT)].map(([, beginning]) => beginning!) : [] })) })
  }
  const largest = pages.map(({ name, bytes, late }) => ({ name, bytes: [...late].reduce((sum, one) => sum + (texts.get(one) ?? 0), bytes) })).reduce((most, one) => (one.bytes > most.bytes ? one : most), { name: '', bytes: 0 })
  return { bytes: sizeOf(start) + (texts.get('start') ?? 0) + largest.bytes, page: largest.name }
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

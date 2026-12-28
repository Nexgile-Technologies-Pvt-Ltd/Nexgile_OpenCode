/**
 * The budget of the Console: `vite build` fails when a start needs more than this. Counted is what a browser loads until a page stands
 * there, compressed as the Runtime sends it: the document, its code and styles, the texts of one language, the longest, and the code of the
 * largest page, with the late texts (`src/i18n/late.ts`) when it brings them along.
 */
import { gzipSync } from 'node:zlib'
import type { Plugin, Rollup } from 'vite'
import { LATE } from '../src/i18n/late.ts'

export const BUDGET_KB = 200

type Chunk = Pick<Rollup.OutputChunk, 'type' | 'code' | 'imports' | 'isEntry' | 'isDynamicEntry'> & Partial<Pick<Rollup.OutputChunk, 'facadeModuleId'>> & { viteMetadata?: { importedCss: Set<string> } }
type Files = Record<string, Chunk | Pick<Rollup.OutputAsset, 'type' | 'source'>>

const zipped = (file: Files[string]): number => gzipSync(file.type === 'chunk' ? file.code : file.source, { level: 9 }).byteLength

const languageOf = ({ facadeModuleId }: Chunk): 'start' | 'late' | null => (/[\\/]i18n[\\/]locales[\\/]/.test(facadeModuleId ?? '') ? (facadeModuleId!.endsWith('?late') ? 'late' : 'start') : null)
/** A page that names one of them has asked for all of them. */
const LATE_TEXT = new RegExp(`["'\`](?:${LATE.join('|')})\\.(?!title["'\`])[a-zA-Z]`)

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
  const texts = { start: 0, late: 0 }
  const pages: Array<{ name: string; bytes: number; isLate: boolean }> = []
  for (const [name, file] of Object.entries(files)) {
    if (file.type !== 'chunk' || !file.isDynamicEntry) continue
    const needs = [...neededBy(name, files)].filter((one) => !start.has(one))
    const bytes = sizeOf(needs)
    const language = languageOf(file)
    if (language) texts[language] = Math.max(texts[language], bytes)
    else pages.push({ name, bytes, isLate: needs.some((one) => { const part = files[one]; return part?.type === 'chunk' && LATE_TEXT.test(part.code) }) })
  }
  const largest = pages.map(({ name, bytes, isLate }) => ({ name, bytes: bytes + (isLate ? texts.late : 0) })).reduce((most, one) => (one.bytes > most.bytes ? one : most), { name: '', bytes: 0 })
  return { bytes: sizeOf(start) + texts.start + largest.bytes, page: largest.name }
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

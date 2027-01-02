/**
 * Cuts each file of a language while the Console is built or served: with `?start&late` behind its name what a start needs, with a list of the files of all others of this language,
 * and with `?budgets&late` what a page brings along that shows texts with this beginning (`src/i18n/late.ts`).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Plugin, Rollup } from 'vite'
import { LATE, type LateTexts, lateOf } from '../src/i18n/late.ts'

export const LATE_FILE = /[\\/]i18n[\\/]locales[\\/]\w+\.json\?([\w.]+)&late$/
/** The name of the part that every start loads. No text of a page can begin with it. */
export const START = 'start'

type Texts = Record<string, string>
/** A language is cut once, not once for each of its hundreds of files. */
const CUT = new WeakMap<Texts, Map<LateTexts | null, Texts>>()

/** `late` null: the texts of a start. */
export function partOf(texts: Texts, late: LateTexts | null): Texts {
  const parts = CUT.get(texts) ?? new Map<LateTexts | null, Texts>()
  if (!CUT.has(texts)) {
    CUT.set(texts, parts)
    for (const [key, text] of Object.entries(texts)) {
      const name = lateOf(key)
      parts.set(name, Object.assign(parts.get(name) ?? {}, { [key]: text }))
    }
  }
  return parts.get(late) ?? {}
}

/** A new text gives the files of its language a new name, and so does another way of cutting them: a browser keeps a file for a year, and would miss in the old one what came into it. */
export const hashOf = (texts: string, late: readonly string[] = LATE): string => createHash('sha256').update(`${late.join()}\n${texts}`).digest('base64url').slice(0, 8)

/**
 * `assets/de.budgets.stop-3kXb9_aQ.js`, the file with the texts of a page; null for any other. Every start loads a list with the names of all of them. A hash of its own in each name cannot be
 * compressed, so all files of a language have the same one.
 */
export function lateFileName(id: string | null | undefined, hash: (file: string) => string): string | null {
  const name = LATE_FILE.exec(id ?? '')?.[1]
  if (name === undefined || name === START) return null
  const file = id!.replace(/\?.*$/, '')
  return `assets/${basename(file, '.json')}.${name}-${hash(file)}.js`
}

export function lateTexts(): Plugin {
  const last = new Map<string, { text: string; texts: Texts }>()
  const textsOf = (file: string): Texts => {
    const text = readFileSync(file, 'utf8')
    const before = last.get(file)
    if (before?.text === text) return before.texts
    const texts = JSON.parse(text) as Texts
    last.set(file, { text, texts })
    return texts
  }
  return {
    name: 'console-late-texts',
    enforce: 'pre',
    outputOptions(options) {
      const others = options.chunkFileNames ?? 'assets/[name]-[hash].js'
      const hashes = new Map<string, string>()
      const hash = (file: string): string => hashes.get(file) ?? hashes.set(file, hashOf(readFileSync(file, 'utf8'))).get(file)!
      return { ...options, chunkFileNames: (chunk: Rollup.PreRenderedChunk) => lateFileName(chunk.facadeModuleId, hash) ?? (typeof others === 'function' ? others(chunk) : others) }
    },
    load(id) {
      const found = LATE_FILE.exec(id)
      if (!found) return null
      const [, name] = found
      const file = id.replace(/\?.*$/, '')
      this.addWatchFile(file)
      const late = LATE.find((one) => one === name) ?? null
      if (late === null && name !== START) throw new Error(`No text of a page begins with "${name}." (src/i18n/late.ts).`)
      const code = `export default ${JSON.stringify(partOf(textsOf(file), late))}`
      const files = LATE.map((one) => `${JSON.stringify(one)}: () => import(${JSON.stringify(`./${basename(file)}?${one}&late`)})`)
      return late === null ? `${code}\nexport const late = { ${files.join(', ')} }` : code
    },
  }
}

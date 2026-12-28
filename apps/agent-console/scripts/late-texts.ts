/**
 * Cuts each file of a language while the Console is built or served: with `?start&late` behind its name what a start needs, with a list of the files of all others of this language,
 * and with `?budgets&late` what a page brings along that shows texts with this beginning (`src/i18n/late.ts`).
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Plugin } from 'vite'
import { LATE, type LateTexts, lateOf } from '../src/i18n/late.ts'

export const LATE_FILE = /[\\/]i18n[\\/]locales[\\/]\w+\.json\?([\w.]+)&late$/
/** The name of the part that every start loads. No text of a page can begin with it. */
export const START = 'start'

/** `late` null: the texts of a start. */
export function partOf(texts: Record<string, string>, late: LateTexts | null): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).filter(([key]) => lateOf(key) === late))
}

export function lateTexts(): Plugin {
  return {
    name: 'console-late-texts',
    enforce: 'pre',
    load(id) {
      const found = LATE_FILE.exec(id)
      if (!found) return null
      const [, name] = found
      const file = id.replace(/\?.*$/, '')
      this.addWatchFile(file)
      const late = LATE.find((one) => one === name) ?? null
      if (late === null && name !== START) throw new Error(`No text of a page begins with "${name}." (src/i18n/late.ts).`)
      const code = `export default ${JSON.stringify(partOf(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>, late))}`
      const files = LATE.map((one) => `${JSON.stringify(one)}: () => import(${JSON.stringify(`./${basename(file)}?${one}&late`)})`)
      return late === null ? `${code}\nexport const late = { ${files.join(', ')} }` : code
    },
  }
}

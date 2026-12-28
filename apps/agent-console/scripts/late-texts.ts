/** Cuts each file of a language while the Console is built or served: what a start needs, and, with `?budgets&late` behind its name, what a page brings along that shows texts with this beginning (`src/i18n/late.ts`). */
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { LATE, type LateTexts, lateOf } from '../src/i18n/late.ts'

export const LATE_FILE = /[\\/]i18n[\\/]locales[\\/]\w+\.json(?:\?([\w.]+)&late)?$/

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
      const file = id.replace(/\?.*$/, '')
      this.addWatchFile(file)
      const late = LATE.find((one) => one === found[1]) ?? null
      if (late === null && found[1] !== undefined) throw new Error(`No text of a page begins with "${found[1]}." (src/i18n/late.ts).`)
      const part = JSON.stringify(partOf(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>, late))
      // a name that ends with `.json` is read as JSON, and one with something behind it as code
      return late === null ? part : `export default ${part}`
    },
  }
}

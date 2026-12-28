/** Cuts each file of a language in two while the Console is built or served: what a start needs, and, with `?late` behind its name, what some pages bring along (`src/i18n/late.ts`). */
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { isLate } from '../src/i18n/late.ts'

const FILE = /[\\/]i18n[\\/]locales[\\/]\w+\.json(\?late)?$/

export function partOf(texts: Record<string, string>, late: boolean): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).filter(([key]) => isLate(key) === late))
}

export function lateTexts(): Plugin {
  return {
    name: 'console-late-texts',
    enforce: 'pre',
    load(id) {
      const found = FILE.exec(id)
      if (!found) return null
      const file = id.replace(/\?.*$/, '')
      this.addWatchFile(file)
      const late = found[1] !== undefined
      const part = JSON.stringify(partOf(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>, late))
      // a name that ends with `.json` is read as JSON, and one with something behind it as code
      return late ? `export default ${part}` : part
    },
  }
}

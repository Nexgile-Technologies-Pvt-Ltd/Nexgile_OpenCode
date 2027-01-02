/**
 * Cuts each file of a language while the Console is built or served: with `?start&late` behind its name what a start needs, with the way to the files of all others of this language,
 * and with `?budgets&late` what a page brings along that shows texts with this beginning (`src/i18n/late.ts`).
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { FETCHED_FIRST } from '@nexgile/ui/late-files'
import type { Plugin } from 'vite'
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

/** `de.budgets.stop-3kXb9_aQ.js`, the file with the texts of a page. All files of a language have the same hash, so that a start can say the name of each and needs no list of hundreds of them. */
export const lateFileName = (language: string, late: string, hash: string): string => `${language}.${late}-${hash}.js`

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
  let languages: readonly string[] | null = null
  return {
    name: 'console-late-texts',
    enforce: 'pre',
    configResolved({ command, root }) {
      const folder = resolve(root, 'i18n/locales')
      languages = command === 'build' ? readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => resolve(folder, name)) : null
    },
    // nothing in the program names these files, so the build hears of them here
    buildStart() {
      for (const file of languages ?? []) {
        const [language, hash] = [basename(file, '.json'), hashOf(readFileSync(file, 'utf8'))]
        for (const late of LATE) this.emitFile({ type: 'chunk', id: `${file}?${late}&late`, fileName: `assets/${lateFileName(language, late, hash)}`, preserveSignature: 'strict' })
      }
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
      if (late !== null) return code
      if (languages === null) return `${code}\nconst files = { ${LATE.map((one) => `${JSON.stringify(one)}: () => import(${JSON.stringify(`./${basename(file)}?${one}&late`)})`).join(', ')} }\nexport const late = (name) => files[name]()`
      const its = lateFileName(basename(file, '.json'), '\0', hashOf(readFileSync(file, 'utf8'))).split('\0').map((part) => JSON.stringify(part))
      // fetched first and then run, as every other part that comes later: Vite does that by itself only for a name that it can read
      return `import { byReading, fetchedFirst } from ${JSON.stringify(FETCHED_FIRST)}
${code}
const load = fetchedFirst(byReading, './', import.meta.url)
export const late = (name) => {
  const file = './' + ${its[0]} + name + ${its[1]}
  return load(() => import(/* @vite-ignore */ file), [file])
}`
    },
  }
}

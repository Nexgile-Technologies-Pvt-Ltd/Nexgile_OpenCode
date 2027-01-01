/**
 * The desktop app's English strings without those of the web pages.
 *
 * `en.json` holds the words of every product, and the window reads its strings before it draws anything. On 30 December 2026 the
 * file had grown to 5.1 MB, 4.2 MB of it the words of Specs, Studio and the web shell, which the desktop app has no page for: its
 * code at the start had passed the limit of `quality/budgets.json` because of them alone.
 *
 * So a built app leaves out each key that belongs to those three (`ownerOfKey`) and that no module of its windows names. A new
 * use of such a key in the shared app brings the key back by itself. The development server has every string.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { ownerOfKey, type KeyOwner } from '@nexgile/shared/i18n/prefixes'
import { keysNamed } from '../../../scripts/build/keys-in-code'

const STRINGS_ID = '\0nexgile-locale:en-desktop'
const PLACEHOLDER = '__NEXGILE_LOCALE_EN_DESKTOP__'
const OF_THE_WEB: ReadonlySet<KeyOwner | undefined> = new Set<KeyOwner>(['web', 'specs', 'studio'])

/** The file itself: Vite names a module by its real place, and the folder of the project may be reached through a link (`/tmp` on a Mac). */
const placeOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/** What the desktop app can show of `messages`, in the file's order; `code` is that of all of its windows. */
export function desktopMessages(messages: Readonly<Record<string, string>>, code: Iterable<string>): Record<string, string> {
  const isNamed = keysNamed(messages)(code)
  return Object.fromEntries(Object.entries(messages).filter(([key]) => !OF_THE_WEB.has(ownerOfKey(key)) || isNamed(key)))
}

/** The Vite plugin. Put it before the others: it takes the locale file's import from Vite's JSON plugin. */
export function desktopStrings(localeFile = resolve(__dirname, '../../../packages/shared/src/i18n/locales/en.json')): Plugin {
  return {
    name: 'nexgile:desktop-strings',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      return importer && source.endsWith('.json') && placeOf(resolve(dirname(importer), source)) === placeOf(localeFile) ? STRINGS_ID : null
    },
    load(id) {
      // Which keys are named is known when every module is there
      return id === STRINGS_ID ? `export default JSON.parse(${JSON.stringify(PLACEHOLDER)})` : null
    },
    renderChunk(code, chunk) {
      if (!chunk.moduleIds.includes(STRINGS_ID)) return null
      const messages = JSON.parse(readFileSync(localeFile, 'utf8')) as Record<string, string>
      const kept = desktopMessages(messages, [...this.getModuleIds()].filter((id) => id !== STRINGS_ID).map((id) => this.getModuleInfo(id)?.code ?? ''))
      const placeholder = new RegExp(`(["'\`])${PLACEHOLDER}\\1`)
      if (!placeholder.test(code)) this.error(`${chunk.fileName} has lost the place of its English strings`)
      // A string literal on one line: the chunk's source map stays right
      return { code: code.replace(placeholder, () => JSON.stringify(JSON.stringify(kept))), map: null }
    },
  }
}

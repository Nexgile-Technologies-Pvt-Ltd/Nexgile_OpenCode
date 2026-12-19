/**
 * The web build's English strings in two chunks (WEB-12, the 160 KB locale budget).
 *
 * `en.json` holds the words of the desktop app, the shared app and the web shell, 274 KB gzipped on 19 Dec 2026.
 * The web shell, which every page loads first, shows few of them. So the build splits the file in two:
 *
 * - `locale-en-<hash>.js`, loaded at start (FND-08's chunk, a modulepreload of the entry): every key a module of the
 *   shell names. The shell is everything the entry reaches, by static or lazy imports, before the shared app's mount
 *   modules (`APP_BOUNDARIES`). A key is named when a string in the module's code equals it, or starts it in a
 *   template or a concatenation (`web.titles.settings.${page}`, `'model.' + id`): then every key under that prefix
 *   goes in. A named key takes its plural forms and its other wordings (`<key>_personalSpace`, ADR 0014) with it:
 *   the code never names those, and i18next falls back to the key without asking for a chunk, so a wording left
 *   in the other chunk would silently not be shown.
 * - `locale-en-app-<hash>.js`, every other key. The workspace page loads it before it mounts the shared app
 *   (`src/app-strings.ts`), and a key the shell asks for that is not in its chunk loads it too (`setupWebI18n`).
 *
 * In the development server the file is not split: the shell gets all of `en.json` and the app chunk is empty.
 * `en.json` stays the one source, so the i18n lints are unchanged.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { KEY_CONTEXTS } from '@nexgile/shared/i18n/contexts'

/** What `src/app-strings.ts` imports: the strings the shell's chunk leaves out. */
export const APP_STRINGS_IMPORT = 'virtual:nexgile-locale-en-app'

const SHELL_ID = '\0nexgile-locale:en'
const APP_ID = '\0nexgile-locale:en-app'
const SHELL_TOKEN = '__NEXGILE_LOCALE_EN_SHELL__'
const APP_TOKEN = '__NEXGILE_LOCALE_EN_APP__'

/** The shared app's mount modules: what the workspace page and a creation's tab import to show the app. */
export const APP_BOUNDARIES: readonly string[] = [
  '/packages/app-ui/src/renderer/mount.tsx',
  '/packages/app-ui/src/renderer/artifact-web-mount.tsx',
]

const normalise = (id: string) => id.replace(/^\0/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')

/** The chunk of a module of this split (`locale-en`, `locale-en-app`), for `manualChunks`; `undefined` for any other. */
export function localeSplitChunk(id: string): string | undefined {
  if (id === SHELL_ID) return 'locale-en'
  if (id === APP_ID) return 'locale-en-app'
  return undefined
}

export interface GraphModule {
  importedIds: readonly string[]
  dynamicallyImportedIds: readonly string[]
}

/**
 * The shell's modules: those the entries reach by static or lazy imports without going through a boundary module.
 * The boundaries themselves, and what only they reach, are the app's.
 */
export function shellModules(graph: ReadonlyMap<string, GraphModule>, entries: Iterable<string>, boundaries: readonly string[] = APP_BOUNDARIES): Set<string> {
  const isBoundary = (id: string) => boundaries.some(boundary => normalise(id).endsWith(boundary))
  const seen = new Set<string>()
  const stack = [...entries]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (seen.has(id) || isBoundary(id)) continue
    seen.add(id)
    const module = graph.get(id)
    if (module) stack.push(...module.importedIds, ...module.dynamicallyImportedIds)
  }
  return seen
}

const PLURAL = /_(?:zero|one|two|few|many|other)$/
/** A key's context suffix (`_personalSpace`), which comes before a plural's. */
const CONTEXT = new RegExp(`_(?:${KEY_CONTEXTS.join('|')})$`)
/** The key a piece of code names for `key`: without its plural form and its context (`a.b_personalSpace_one` is `a.b`'s). */
export const namedAs = (key: string) => key.replace(PLURAL, '').replace(CONTEXT, '')
/** A dotted name in code: `web.account.tabs.profile` (keys hold no `$`, so a template's `${` ends one). */
const DOTTED = /[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+/g
/**
 * A dotted string that a template's expression or a concatenation continues: `` `projectIcon.${ ``,
 * `` `web.notifications.unsubscribe.question.type${ `` or `'model.' +`. Every key that starts with it is named.
 */
const PREFIX = /[`'"]([A-Za-z_][\w-]*(?:\.[\w-]*)+)(?=\$\{|[`'"]\s*\+)/g

/**
 * Splits `messages` into the keys the shell's code names (`shell`) and the rest (`app`), each in the file's order.
 * A name that is a plural's base (`chat.files` for `chat.files_one` and `chat.files_other`) takes its forms, and a
 * name takes its wordings for a context (`web.usage.intro_personalSpace`, also in plural forms).
 */
export function splitMessages(messages: Readonly<Record<string, string>>, shellCode: Iterable<string>): { shell: Record<string, string>; app: Record<string, string> } {
  const keys = Object.keys(messages)
  const byBase = new Map<string, string[]>()
  for (const key of keys) {
    const base = namedAs(key)
    byBase.set(base, [...(byBase.get(base) ?? []), key])
    // A plural with a context is asked for by the plural's own name too (`t('a.b', { count })` names `a.b`)
    const plural = key.replace(PLURAL, '')
    if (plural !== base && plural !== key) byBase.set(plural, [...(byBase.get(plural) ?? []), key])
  }
  const named = new Set<string>()
  const prefixes = new Set<string>()
  for (const code of shellCode) {
    for (const match of code.matchAll(DOTTED)) {
      for (const key of byBase.get(match[0]) ?? []) named.add(key)
    }
    for (const match of code.matchAll(PREFIX)) prefixes.add(match[1]!)
  }
  const sortedPrefixes = [...prefixes]
  const inShell = (key: string) => named.has(key) || sortedPrefixes.some(prefix => key.startsWith(prefix))
  const shell: Record<string, string> = {}
  const app: Record<string, string> = {}
  for (const key of keys) (inShell(key) ? shell : app)[key] = messages[key]!
  return { shell, app }
}

/** The JavaScript for a chunk's placeholder: `JSON.parse` of a string literal, which engines read faster than an object. */
const asModuleValue = (messages: Record<string, string>) => JSON.stringify(JSON.stringify(messages))

export interface LocaleSplitOptions {
  /** The locale file to split. Default: `packages/shared/src/i18n/locales/en.json`. */
  localeFile?: string
  /** Where the shell ends: `APP_BOUNDARIES` by default. */
  boundaries?: readonly string[]
}

/** The Vite plugin. Put it before the others: it takes the locale file's import from Vite's JSON plugin. */
export function webLocaleSplit(options: LocaleSplitOptions = {}): Plugin {
  const localeFile = options.localeFile ?? resolve(__dirname, '../../../packages/shared/src/i18n/locales/en.json')
  const boundaries = options.boundaries ?? APP_BOUNDARIES
  let build = false
  let split: { shell: Record<string, string>; app: Record<string, string> } | undefined
  return {
    name: 'nexgile:web-locale-split',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build'
      split = undefined
    },
    buildStart() {
      split = undefined
    },
    resolveId(source, importer) {
      if (source === APP_STRINGS_IMPORT) return APP_ID
      if (build && importer && source.endsWith('.json') && normalise(resolve(dirname(normalise(importer)), source)) === normalise(localeFile)) return SHELL_ID
      return null
    },
    load(id) {
      if (id === APP_ID) return build ? `export default JSON.parse(${JSON.stringify(APP_TOKEN)})` : 'export default {}'
      if (id === SHELL_ID) return `export default JSON.parse(${JSON.stringify(SHELL_TOKEN)})`
      return null
    },
    renderChunk(code, chunk) {
      const token = chunk.moduleIds.includes(SHELL_ID) ? SHELL_TOKEN : chunk.moduleIds.includes(APP_ID) ? APP_TOKEN : null
      if (!token) return null
      if (!split) {
        const graph = new Map<string, GraphModule>()
        const entries: string[] = []
        for (const id of this.getModuleIds()) {
          const info = this.getModuleInfo(id)
          if (!info) continue
          graph.set(id, info)
          if (info.isEntry) entries.push(id)
        }
        const shell = shellModules(graph, entries, boundaries)
        const sources = [...shell].filter(id => id !== SHELL_ID && id !== APP_ID).map(id => this.getModuleInfo(id)?.code ?? '')
        split = splitMessages(JSON.parse(readFileSync(localeFile, 'utf8')) as Record<string, string>, sources)
      }
      // The placeholder is a one-line string literal, in whichever quotes the printer chose: the chunk's source map is
      // otherwise unchanged
      const placeholder = new RegExp(`(["'\`])${token}\\1`)
      if (!placeholder.test(code)) this.error(`${chunk.fileName} has lost the placeholder ${token} of the locale split`)
      return { code: code.replace(placeholder, () => asModuleValue(token === SHELL_TOKEN ? split!.shell : split!.app)), map: null }
    },
  }
}

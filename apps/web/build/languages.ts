/**
 * EVR-5: the texts of the other languages in the web build (docs/translations.md). Each language has a chunk for each part that the English strings are split in
 * (`locale-split.ts`), loaded with the first page that needs it and only by whoever reads that language: `locale-lang-de-shell-<hash>.js`.
 *
 * Specs and Studio stay in English, so their parts have no chunk. What `translation-check.ts` finds something wrong with is left out, and i18next shows English there.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { TRANSLATED_LANGUAGES, type TranslatedLanguage } from '@nexgile/shared/i18n/app-languages'
import terms from '@nexgile/shared/i18n/terms.json' with { type: 'json' }
import { formsOf, hashOf, itemsOf, keyOf, MadeFrom } from '@nexgile/shared/i18n/translation-items'
import { englishOf, goodTranslations, pluralOf, shownTexts, withoutPlural } from '@nexgile/shared/i18n/translation-check'

/** What `src/app-strings.ts` imports: for each language, a loader for each part. */
export const LANGUAGES_IMPORT = 'virtual:nexgile-locales'
const LANGUAGES_ID = '\0nexgile-locales'
const PART_ID = '\0nexgile-locale-lang:'
export const LANGUAGE_PARTS = ['shell', 'app', 'cowork', 'map', 'settings'] as const
export type LanguagePart = (typeof LANGUAGE_PARTS)[number]
type Messages = Record<string, string>

const LOCALES = resolve(__dirname, '../../../packages/shared/src/i18n/locales')

export const languageModule = (source: string): string | null => (source === LANGUAGES_IMPORT ? LANGUAGES_ID : source.startsWith(`${LANGUAGES_IMPORT}/`) ? `${PART_ID}${source.slice(LANGUAGES_IMPORT.length + 1)}` : null)
export function partOfModule(id: string): { language: TranslatedLanguage; part: LanguagePart } | null {
  if (!id.startsWith(PART_ID)) return null
  const at = id.lastIndexOf('/')
  return { language: id.slice(PART_ID.length, at) as TranslatedLanguage, part: id.slice(at + 1) as LanguagePart }
}
export const languageChunk = (id: string): string | undefined => {
  const of = partOfModule(id)
  return of ? `locale-lang-${of.language.toLowerCase()}-${of.part}` : undefined
}
export const languageToken = ({ language, part }: { language: string; part: string }): string => `__NEXGILE_LOCALE_LANG_${language.toUpperCase().replace('-', '_')}_${part.toUpperCase()}__`

/** `export default { de: { shell: () => import(…), …, dates: () => … }, … }`: `dates` is how date-fns writes a date. */
export const languagesCode = (languages: readonly string[] = TRANSLATED_LANGUAGES): string =>
  `import {loadDateLocale} from '@nexgile/shared/i18n/date-locales';export default {${languages.map((language) => `${JSON.stringify(language)}:{${LANGUAGE_PARTS.map((part) => `${part}:()=>import(${JSON.stringify(`${LANGUAGES_IMPORT}/${language}/${part}`)})`).join(',')},dates:()=>loadDateLocale(${JSON.stringify(language)})}`).join(',')}}`

export function readTexts(language: TranslatedLanguage, english: Readonly<Messages>, folder = LOCALES): Messages {
  let messages: Messages = {}
  try { messages = JSON.parse(readFileSync(resolve(folder, `${language}.json`), 'utf8')) as Messages } catch { /* not translated yet: English */ }
  return shownTexts(english, messages, language)
}

/** The texts of a language for one part of the split of the English ones. A form that English does not have goes with `_other`. */
export function partOf(texts: Readonly<Messages>, english: Readonly<Messages>, part: Readonly<Messages>): Messages {
  return Object.fromEntries(Object.entries(texts).filter(([key]) => key in part || (!(key in english) && pluralOf(key) !== null && englishOf(english, key) !== null && `${withoutPlural(key)}_other` in part)))
}

/** What the page of the languages says (`settings/pages/LanguagesPage.tsx`). */
export const LANGUAGES_STATE_IMPORT = 'virtual:nexgile-locales-state'
export const LANGUAGES_STATE_ID = '\0nexgile-locales-state'
export const LANGUAGES_STATE_TOKEN = '__NEXGILE_LOCALE_LANG_STATE__'
export interface LanguageState {
  /** The texts that this app has outside of Specs and Studio, a plural counted once. */
  texts: number
  translated: number
  /** Translated from an English text that has changed since. */
  changed: number
  /** Refused by the check, and shown in English. */
  refused: number
}
export interface LanguagesState { stay: readonly string[]; languages: Record<string, LanguageState> }

/** `keys`: the texts of the parts that have a language; null in the development server, which does not split them: then what was translated once counts. */
export function languagesState(english: Readonly<Messages>, keys: ReadonlySet<string> | null, folder = LOCALES): LanguagesState {
  const read = (path: string): Messages => { try { return JSON.parse(readFileSync(resolve(folder, path), 'utf8')) as Messages } catch { return {} } }
  const madeFrom = new MadeFrom(read('../made-from.json'))
  const once = new Set(madeFrom.keys())
  // what the server writes into the files of Specs and Studio is in the app's part too, because no page names it
  const counted = Object.keys(english).filter((key) => once.has(key) || once.has(withoutPlural(key)) || (keys?.has(key) && !/^(?:specs|studio)\./.test(key)))
  const items = itemsOf(english, counted.filter((key) => keys === null || keys.has(key)))
  return {
    stay: terms.stay,
    languages: Object.fromEntries(TRANSLATED_LANGUAGES.map((language) => {
      const messages = read(`${language}.json`)
      const { good } = goodTranslations(english, messages, language)
      const state: LanguageState = { texts: items.length, translated: 0, changed: 0, refused: 0 }
      for (const item of items) {
        const names = formsOf(item, language).map((form) => keyOf(item, form))
        if (names.every((name) => name in good)) {
          state.translated++
          // none: a person wrote it, because no translation was good enough
          const from = madeFrom.get(language, item.key)
          if (from !== null && from !== hashOf(item)) state.changed++
        } else if (names.some((name) => name in messages)) state.refused++
      }
      return [language, state]
    })),
  }
}

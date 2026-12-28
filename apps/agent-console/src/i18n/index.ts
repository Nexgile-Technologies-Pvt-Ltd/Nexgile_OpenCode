/**
 * The texts of the Console. They are in files of its own (`locales/`), one for each language, because the Console is served by a Runtime in
 * a customer's network and speaks German too; the products of `packages/shared` speak English only.
 *
 * The files are written as theirs: flat keys in order, `{{value}}`, `_one` and `_other`. They are read by these few lines and not by
 * i18next, which puts one value into another when a name holds `{{…}}`: the names here come from packages and from people.
 *
 * A browser loads only the language that somebody reads, and the texts of some pages only with these pages (`late.ts`). Tests have all of them at once, from `all.ts`.
 */
import type en from './locales/en.json'
import { LATE, type LateTexts } from './late.ts'
import { LATE_FILES } from './late-files.ts'

export const LANGUAGES = ['en', 'de'] as const
export type Language = (typeof LANGUAGES)[number]
/** Each in its own language, so that somebody finds it who cannot read the other one. */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: 'English', de: 'Deutsch' }

type WithoutPlural<K> = K extends `${infer Base}_${'one' | 'other'}` ? Base : K
/** Every key of the English file; a missing one does not compile. */
export type TextKey = WithoutPlural<keyof typeof en>
export type TextValues = Record<string, string | number>

export interface Texts {
  language: Language
  /** The text of `key`, with the values in their places. `count` chooses the plural. */
  t(key: TextKey, values?: TextValues): string
}

export type Locale = Record<string, string>
const FILES: Readonly<Record<Language, () => Promise<{ default: Locale }>>> = { en: () => import('./locales/en.json'), de: () => import('./locales/de.json') }
interface Known {
  /** The late texts are put into it when they come, so that whoever holds `texts` has them too. */
  locale: Locale
  texts: Texts
  /** Those that are there. */
  late: Set<LateTexts>
}
const known = new Map<Language, Known>()
/** Those of the pages that somebody has opened. From then on every language comes with them. */
const wanted = new Set<LateTexts>()

/** Texts from any file. A key without a text or a place without its value is an error: nobody should read either on a page. */
export function makeTexts(language: Language, locale: Locale): Texts {
  const plural = new Intl.PluralRules(language)
  const number = new Intl.NumberFormat(language)
  return {
    language,
    t(key, values = {}) {
      const names = typeof values.count === 'number' ? [`${key}_${plural.select(values.count)}`, key] : [key]
      const name = names.find((one) => Object.hasOwn(locale, one))
      if (name === undefined) throw new Error(`There is no text ${names[0]} in ${language}`)
      return locale[name]!.replace(/\{\{(\w+)\}\}/g, (_, place: string) => {
        const value = values[place]
        if (value === undefined) throw new Error(`The text ${name} needs the value ${place}`)
        return typeof value === 'number' ? number.format(value) : value
      })
    },
  }
}

/** All texts of a language, or without the late ones. */
export function learn(language: Language, texts: Locale, hasLate = true): void {
  const locale = { ...texts }
  known.set(language, { locale, texts: makeTexts(language, locale), late: new Set(hasLate ? LATE : []) })
}

async function loadLate(language: Language): Promise<void> {
  const { locale, late } = known.get(language)!
  await Promise.all([...wanted].filter((one) => !late.has(one)).map(async (one) => {
    Object.assign(locale, (await LATE_FILES[language][one]()).default)
    late.add(one)
  }))
}

/** Before `textsOf`. It rejects when the Runtime is away, or has another version by now. */
export async function loadTexts(language: Language): Promise<void> {
  if (!known.has(language)) learn(language, (await FILES[language]()).default, false)
  await loadLate(language)
}

/** The code of a page that shows such late texts, once they are there too. It rejects like `loadTexts`. */
export async function withLateTexts<T>(page: Promise<T>, first: LateTexts, ...more: LateTexts[]): Promise<T> {
  for (const one of [first, ...more]) wanted.add(one)
  const [code] = await Promise.all([page, ...[...known.keys()].map(loadLate)])
  return code
}

/** The texts of a language that is loaded. */
export function textsOf(language: Language): Texts {
  const found = known.get(language)
  if (!found) throw new Error(`The texts of ${language} are not loaded. A test imports textsOf from i18n/all.ts`)
  return found.texts
}

/** The key with this name, for one that ends with a word of the Runtime. Null: there is no such text. Each language has the same ones. */
export const keyNamed = (name: string): TextKey | null => ([...known.values()].some(({ locale }) => Object.hasOwn(locale, name)) ? (name as TextKey) : null)

/** The language of the browser that the Console has, else English. */
export function languageOf(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const language = LANGUAGES.find((known) => known === tag.toLowerCase().split('-')[0])
    if (language) return language
  }
  return 'en'
}

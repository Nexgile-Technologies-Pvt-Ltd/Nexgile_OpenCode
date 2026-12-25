/**
 * The texts of the Console. They are in files of its own (`locales/`), one for each language, because the Console is served by a Runtime in
 * a customer's network and speaks German too; the products of `packages/shared` speak English only.
 *
 * The files are written as theirs: flat keys in order, `{{value}}`, `_one` and `_other`. They are read by these few lines and not by
 * i18next, which puts one value into another when a name holds `{{…}}`: the names here come from packages and from people.
 */
import de from './locales/de.json'
import en from './locales/en.json'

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

export const LOCALES: Readonly<Record<Language, Record<string, string>>> = { en, de }

/** Texts from any file. A key without a text or a place without its value is an error: nobody should read either on a page. */
export function makeTexts(language: Language, locale: Record<string, string>): Texts {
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

const made = new Map<Language, Texts>()

/** The texts of one language of the Console. */
export function textsOf(language: Language): Texts {
  const texts = made.get(language) ?? makeTexts(language, LOCALES[language])
  made.set(language, texts)
  return texts
}

/** The language of the browser that the Console has, else English. */
export function languageOf(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const language = LANGUAGES.find((known) => known === tag.toLowerCase().split('-')[0])
    if (language) return language
  }
  return 'en'
}

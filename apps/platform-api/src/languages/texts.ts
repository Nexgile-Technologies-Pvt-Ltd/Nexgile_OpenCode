/**
 * EVR-5: what the platform itself writes to people in their language: emails and messages on phones (docs/translations.md).
 *
 * The file of a language (2 MB) is read with the first message in it. A text is held to its English one when it is first asked for, as the build of the web app does
 * with all of them: one that does not fit it, and one that is missing, is in English.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { AppLanguageCode } from '@nexgile/platform-client'
import { i18n, LOCALE_REGISTRY, quantityFormatter } from '@nexgile/shared/i18n'
import type { TranslatedLanguage } from '@nexgile/shared/i18n/app-languages'
import { KEY_CONTEXTS } from '@nexgile/shared/i18n/contexts'
import type { TranslateFn } from '@nexgile/shared/i18n/html'
import { shownTexts } from '@nexgile/shared/i18n/translation-check'

type Messages = Readonly<Record<string, string>>
const ENGLISH = LOCALE_REGISTRY.en.messages as Messages
const FORMS = ['', '_zero', '_one', '_two', '_few', '_many', '_other']
const ENDINGS = ['', ...KEY_CONTEXTS.map((context) => `_${context}`)].flatMap((context) => FORMS.map((form) => `${context}${form}`))

const fileOf = (language: TranslatedLanguage): Messages => JSON.parse(readFileSync(fileURLToPath(import.meta.resolve(`@nexgile/shared/i18n/locales/${language}.json`)), 'utf8')) as Messages

export function makeTranslator(language: AppLanguageCode, read: (language: TranslatedLanguage) => Messages = fileOf): TranslateFn {
  const instance = i18n.createInstance().use(quantityFormatter)
  void instance.init({
    resources: { en: { translation: ENGLISH } },
    lng: language,
    fallbackLng: 'en',
    supportedLngs: false,
    load: 'currentOnly',
    interpolation: { escapeValue: false, alwaysFormat: true },
    initAsync: false,
  })
  const t = instance.t.bind(instance) as TranslateFn
  if (language === 'en') return t
  const messages = read(language)
  const asked = new Set<string>()
  return (key, options) => {
    if (!asked.has(key)) {
      asked.add(key)
      const names = ENDINGS.map((ending) => `${key}${ending}`)
      const of = (all: Messages) => Object.fromEntries(names.filter((name) => Object.hasOwn(all, name)).map((name) => [name, all[name]!]))
      instance.addResourceBundle(language, 'translation', shownTexts(of(ENGLISH), of(messages), language), true, true)
    }
    return t(key, options)
  }
}

const made = new Map<AppLanguageCode, TranslateFn>()
/** One for each language and process. A file that cannot be read leaves its people with English, and is tried again with the next message. */
export function translatorFor(language: AppLanguageCode): TranslateFn {
  const there = made.get(language)
  if (there) return there
  try {
    const t = makeTranslator(language)
    made.set(language, t)
    return t
  } catch {
    return translatorFor('en')
  }
}

/** The same as a plain text, for what is not put into HTML by `i18n/html`. */
export function wordsIn(language: AppLanguageCode): (key: string, values?: Record<string, unknown>) => string {
  const t = translatorFor(language)
  return (key, values) => String(t(key, values))
}

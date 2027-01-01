interface LanguageNames { nativeName: string; englishName: string; read: 'no' | 'agent' | 'person' }

/**
 * EVR-5: the languages of the app beside English (docs/translations.md). This list is small, because every page loads it. The texts of a language are in
 * `./locales/<code>.json` and are loaded in parts when somebody uses it; `./terms.json` says how it speaks. English is the source and is in `./registry.ts`.
 *
 * `read` says who has read the texts: nobody yet after they were translated by a machine (`no`), an agent as a whole and on real pages (`agent`), or a person who
 * speaks the language (`person`). The page of the languages shows it.
 *
 * To add one: a line here, its part in `terms.json`, then `bun run i18n:translate <code>`.
 */
const LANGUAGES = {
  de: { nativeName: 'Deutsch', englishName: 'German', read: 'agent' },
  fr: { nativeName: 'Français', englishName: 'French', read: 'no' },
  es: { nativeName: 'Español', englishName: 'Spanish', read: 'no' },
  'pt-BR': { nativeName: 'Português (Brasil)', englishName: 'Portuguese (Brazil)', read: 'no' },
  it: { nativeName: 'Italiano', englishName: 'Italian', read: 'no' },
  ja: { nativeName: '日本語', englishName: 'Japanese', read: 'no' },
  ko: { nativeName: '한국어', englishName: 'Korean', read: 'no' },
  'zh-Hans': { nativeName: '简体中文', englishName: 'Chinese (Simplified)', read: 'no' },
} as const satisfies Record<string, LanguageNames>

export type TranslatedLanguage = keyof typeof LANGUAGES
export const APP_LANGUAGES: Readonly<Record<TranslatedLanguage, LanguageNames>> = LANGUAGES
export type AppLanguage = 'en' | TranslatedLanguage

export const TRANSLATED_LANGUAGES = Object.keys(APP_LANGUAGES) as TranslatedLanguage[]
export const APP_LANGUAGE_CODES: readonly AppLanguage[] = ['en', ...TRANSLATED_LANGUAGES]

export const isAppLanguage = (code: unknown): code is AppLanguage => typeof code === 'string' && (code === 'en' || Object.hasOwn(APP_LANGUAGES, code))

/**
 * The first of `wanted` (as a browser says them: `de-AT`, `zh-CN`, `pt`) that the app speaks. Chinese that is written with traditional characters is no simplified
 * Chinese, so its readers get their next language.
 */
export function bestLanguage(wanted: readonly string[]): AppLanguage | null {
  for (const one of wanted) {
    const [language = '', ...rest] = one.toLowerCase().split(/[-_]/)
    if (language === 'zh') {
      if (!rest.includes('hans') && rest.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part))) continue
      return 'zh-Hans'
    }
    const found = APP_LANGUAGE_CODES.find((code) => code.toLowerCase().split('-')[0] === language)
    if (found) return found
  }
  return null
}

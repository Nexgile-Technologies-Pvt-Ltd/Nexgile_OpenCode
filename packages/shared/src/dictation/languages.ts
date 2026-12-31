/** The languages that one can dictate in (EVR-3). Every service and each model that runs in the browser hears them. */

/** ISO 639-1. Their names come from the browser, each in its own language. */
export const DICTATION_LANGUAGES = [
  'ar', 'cs', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sv', 'th', 'tr', 'uk', 'vi', 'zh',
] as const
export type DictationLanguage = (typeof DICTATION_LANGUAGES)[number]
/** `auto`: whoever turns the sound into words finds the language out. */
export type DictationLanguageChoice = DictationLanguage | 'auto'

const KNOWN: ReadonlySet<string> = new Set(DICTATION_LANGUAGES)

/** A code (`de`, `de-AT`) or an English name (`german`, as some services answer it) as a language of the list, else null. */
export function dictationLanguage(value: string | null | undefined): DictationLanguage | null {
  const said = value?.trim().toLowerCase() ?? ''
  const code = said.split(/[-_]/)[0]!
  if (KNOWN.has(code)) return code as DictationLanguage
  if (code === 'nb' || code === 'nn') return 'no'
  return DICTATION_LANGUAGES.find(language => englishName(language) === said) ?? null
}

function nameIn(language: string, reader: string): string {
  try {
    return new Intl.DisplayNames([reader], { type: 'language' }).of(language) ?? language
  } catch {
    return language
  }
}

const englishName = (language: string): string => nameIn(language, 'en').toLowerCase()

/** The language as its speakers write it: Deutsch, 日本語. */
export function languageName(language: DictationLanguage): string {
  const name = nameIn(language, language)
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1)
}

/** Written without spaces between the words. */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー、。，！？「」]/u

/** What was said so far with the next piece after it. */
export function joinSpoken(before: string, next: string): string {
  const words = next.trim()
  if (!words) return before
  if (!before || /\s$/.test(before)) return before + words
  const isDense = WITHOUT_SPACES.test(before.at(-1)!) && WITHOUT_SPACES.test(words[0]!)
  return isDense ? before + words : `${before} ${words}`
}

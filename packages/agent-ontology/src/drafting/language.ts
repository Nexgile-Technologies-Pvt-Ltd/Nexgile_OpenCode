/**
 * In which language a draft is written. A model gets the name of the language and not its code: a small one took "the language with the code "ja"" for German, where "ja" is a word, and wrote a
 * whole draft for people in Japan in German.
 */
import { languageOf } from '@nexgile/agent-spec/judges'

/** "German", "Simplified Chinese", "Brazilian Portuguese", for a prompt. A code that nobody knows stays as it is. */
export function nameOfLanguage(code: string): string {
  try { return new Intl.DisplayNames('en', { type: 'language' }).of(code) ?? code } catch { return code }
}
/** The code without its country or its script: `zh-Hans` is `zh`. */
export const shortCode = (code: string): string => code.split(/[-_]/)[0]!.toLowerCase()

/** The language of these texts when it is surely another one than `code`. Null: it is that one, or they say too little. */
export function otherLanguageOf(texts: readonly string[], code: string): string | null {
  const [found, wanted] = [languageOf(texts.join('\n')), shortCode(code)]
  // a few words of Japanese can be Chinese signs alone
  return found === null || found === wanted || (found === 'zh' && wanted === 'ja') ? null : found
}

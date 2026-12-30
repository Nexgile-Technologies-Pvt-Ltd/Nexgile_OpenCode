/**
 * LNG-3: the language an agent is told to write a document in. The writing standard knows the languages that criteria
 * are checked in (English, German, French); a document can be in any other, and what is added to it is written in that.
 */
import { EARS_LANGUAGES, isSpecLanguage, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { detectLanguage } from '@nexgile/spec-model/text-language'

const NAMES = new Intl.DisplayNames('en', { type: 'language' })

/** The English name of a language by its code (`de`); null for what is none. */
export function languageName(code: string): string | null {
  try {
    const name = NAMES.of(code)
    return name && name !== code ? name : null
  } catch {
    return null
  }
}

/** The English name of the language `markdown` is in; of the project's language when the text does not say. */
export function languageToWrite(markdown: string, project: SpecLanguage): string {
  const found = detectLanguage(markdown)
  if (found && !isSpecLanguage(found)) return NAMES.of(found) ?? found
  return EARS_LANGUAGES[writingLanguageOf({ kind: 'feature', markdown }, [], project)].englishName
}

/**
 * EVR-5: how the reader of an email writes dates and numbers. The templates make their dates in many small functions that know no context; making an email is one
 * piece of work without a pause, so the language is set here for as long as it takes, and is what it was before at its end.
 */
import type { RenderContext } from './layout.ts'

let language = 'en'

export function asReadBy<T>(ctx: Pick<RenderContext, 'language'>, make: () => T): T {
  const before = language
  language = ctx.language ?? 'en'
  try {
    return make()
  } finally {
    language = before
  }
}
/** `inEnglish`: how English is written there (`en-GB` for the order of a date). */
export const readerLocale = (inEnglish = 'en'): string => (language === 'en' ? inEnglish : language)

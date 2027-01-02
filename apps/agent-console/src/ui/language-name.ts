/** What a language is called in the language of the page. */
import type { Language } from '../i18n/index.ts'
import { visible } from './outside.ts'

/** `German` */
export function languageName(language: Language, tag: string): string {
  try {
    return new Intl.DisplayNames([language === 'en' ? 'en-GB' : 'de-DE'], { type: 'language' }).of(tag) ?? tag
  } catch {
    return visible(tag)
  }
}

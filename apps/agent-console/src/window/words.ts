/** The words of the page of a talk around those of the package. Both languages come with it: they are a few lines. */
import de from './locales/page.de.json'
import en from './locales/page.en.json'

export type Word = keyof typeof en
export type Language = 'en' | 'de'
export type Words = (word: Word, values?: Record<string, string | number>) => string

const ALL: Record<Language, Record<Word, string>> = { en, de }

/** A page that somebody opened before the Runtime was replaced can hear a word that it has no text for. */
export const hasWord = (word: string): word is Word => Object.hasOwn(en, word)

export function wordsIn(language: Language): Words {
  return (word, values = {}) => ALL[language][word].replace(/\{\{(\w+)\}\}/g, (place, name: string) => String(values[name] ?? place))
}

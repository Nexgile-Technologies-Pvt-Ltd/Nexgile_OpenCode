import { plainWord, type TextKey, type Texts, type TextValues } from './index.ts'

/**
 * The text for a word of the Runtime, out of a list that the page has. A page that was opened before the Runtime was replaced meets words that are newer than
 * its list: then the word itself stands there.
 */
export const inWords = <Word extends string>(t: Texts['t'], list: Readonly<Partial<Record<Word, TextKey>>>, word: Word, values?: TextValues): string =>
  (Object.hasOwn(list, word) ? t(list[word]!, values) : plainWord(word))

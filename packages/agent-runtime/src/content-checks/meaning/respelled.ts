/**
 * A name in small letters, or all in capitals, is hard to see for the model that looks for names: it learned them as people write them. Where nobody may be
 * named at all (`ContentRequest.refuses`), a text of that kind is looked at once more, as if its words began with a capital.
 *
 * `names-for-pictures.test.ts` holds 85 texts for pictures: all 35 that name a person are found, 10 of them in such a spelling, and none of the 50 others.
 */
import type { FoundMeaning } from './find-meanings.ts'

/** A capital that stands there because a sentence begins. */
const AT_THE_BEGINNING = /(^|[.!?:;\n"“„(]\s*)\p{Lu}/gu
const IN_CAPITALS = /\p{Lu}{3,}/gu
const WORD = /\p{L}+/gu

const withCapital = (word: string): string => `${word[0]!.toUpperCase()}${word.slice(1).toLowerCase()}`

/** The text in the other spelling, letter for letter in the same places. Null: its names already stand as people write them. */
export function respelled(text: string): string | null {
  const other = !/\p{Lu}/u.test(text.replace(AT_THE_BEGINNING, '$1')) ? text.replace(WORD, withCapital) : text.replace(IN_CAPITALS, withCapital)
  // a few letters become two in capitals, and then no place is right any more
  return other === text || other.length !== text.length ? null : other
}

/**
 * Whether a find names a person where nobody may be named: "Hands on a table" begins with a word that a few people are called, and with a capital at each word
 * "Hold A Letter" looks like a name. So a word of the language alone is nobody, and in the other spelling only several words are somebody.
 */
export function namesSomebody({ areWords }: Pick<FoundMeaning, 'areWords'>, found: string, isOtherSpelling: boolean): boolean {
  const isWhole = /^\p{L}[\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}'’.-]+)+$/u.test(found.trim())
  return isOtherSpelling ? isWhole && !areWords : isWhole || !areWords
}

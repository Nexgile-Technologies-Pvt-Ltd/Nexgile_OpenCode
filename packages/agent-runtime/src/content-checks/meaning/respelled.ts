/**
 * A name in small letters, or all in capitals, is hard to see for the model that looks for names: it learned them as people write them. Where nobody may be
 * named at all (`ContentRequest.refuses`), a text of that kind is looked at once more, as if its words began with a capital, but for the small ones.
 *
 * Measured with 2,914 descriptions that a real model wrote for training pages, in German and English. Of those that name a made-up person: 798 of 800 with a
 * first name and a surname or with a title are refused, and 509 of 574 with one name alone. Of the 1,540 that name nobody: 38 (2.5 %).
 * `names-for-pictures.test.ts` holds texts of that kind.
 */
import type { FoundMeaning } from './find-meanings.ts'

/** A capital that stands there because a sentence begins. */
const AT_THE_BEGINNING = /\p{Lu}(?<=(?:^|[.!?:;\n"“„(]\s*)\p{Lu})/gu
const IN_CAPITALS = /\p{Lu}{3,}/gu
const WORD = /\p{L}+/gu
/** `Ilka Brandtner`, `Leopold von Arnswald`, and not `Iris under Glass`. */
const SEVERAL_WORDS = /^\p{Lu}[\p{L}\p{M}'’.-]*(?:(?:\s+(?:v[ao]n|zu[mr]?|de[nrl]?|d[iu]|d[aeo]s?|la|le|al|el|bin|ibn))*\s+\p{Lu}[\p{L}\p{M}'’.-]*)+$/u

/** They stand beside a name and are none, also in a heading: `Iris under Glass`. */
const SMALL_WORDS = new Set(
  `a an the and or but as at by for from in into near of off on onto out over to under up with between behind beside above below before after around through is are was be has have who that which this it its his her their our no not
  ein eine einen einem einer eines für der die das den dem des und oder als an am auf aus bei beim im ins mit nach neben ohne um unter über vom von vor zu zum zur zwischen hinter ist sind war hat steht kein keine keinen sein seine ihr ihre unser unsere
  un une des du de la le les et ou au aux dans sur sous avec sans par pour en est devant derrière entre
  una unos unas el los las y o del al con sin por para sobre bajo es son delante detrás`.split(/\s+/),
)

const withCapital = (word: string): string => {
  const small = word.toLowerCase()
  const begin = SMALL_WORDS.has(small) && word !== `${word[0]!.toUpperCase()}${small.slice(1)}` ? word[0]!.toLowerCase() : word[0]!.toUpperCase()
  return `${begin}${small.slice(1)}`
}

/** The text in the other spelling, letter for letter in the same places. Null: its names already stand as people write them. */
export function respelled(text: string): string | null {
  const other = !/\p{Lu}/u.test(text.replace(AT_THE_BEGINNING, '')) ? text.replace(WORD, withCapital) : text.replace(IN_CAPITALS, withCapital)
  // a few letters become two in capitals, and then no place is right any more
  return other === text || other.length !== text.length ? null : other
}

/** Whether a find names a person where nobody may be named: in the other spelling, where each word has a capital, only several words are somebody. */
export function namesSomebody({ isHardlyAName }: Pick<FoundMeaning, 'isHardlyAName'>, found: string, isOtherSpelling: boolean): boolean {
  return !isHardlyAName && (!isOtherSpelling || SEVERAL_WORDS.test(found.trim()))
}

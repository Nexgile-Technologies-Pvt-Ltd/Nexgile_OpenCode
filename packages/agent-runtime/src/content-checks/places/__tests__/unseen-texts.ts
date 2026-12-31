/**
 * GRD-7: the second, the third and the fourth set for the small model of towns and jobs.
 *
 * The second one, 100 letters and notes in English and 100 in German with one of each kind in each, and 100 texts of each language with none, was written when a first model
 * was ready. That one found 82 and 59 of 100 organisations in it, although it had found 99 and 96 in the first set: so the model learned more, and this set was
 * read while it did. The third one (`last-texts.ts`) was read once by the model that came out of that: 85 of 100 organisations and 84 of 100 jobs. The model
 * of today learned more because of it, and the fourth one (`newest-texts.ts`), twice as long, was written before that and read when it was ready.
 * Whoever trains the model again has read them all, and needs a fifth.
 */
import type { PlaceKind, PlaceLanguage, PlaceText } from './place-texts.ts'
import { LAST_DE, LAST_EN, LAST_NOTHING_DE, LAST_NOTHING_EN } from './last-texts.ts'
import { NEWEST_DE, NEWEST_EN, NEWEST_NOTHING_DE, NEWEST_NOTHING_EN } from './newest-texts.ts'
import { LETTERS_DE, NOTHING_DE } from './unseen-de.ts'
import { LETTERS_EN, NOTHING_EN } from './unseen-en.ts'

const KIND: Readonly<Record<string, PlaceKind>> = { t: 'town', c: 'country', r: 'region', o: 'organisation', j: 'job' }

type OfLanguages = ReadonlyArray<readonly [PlaceLanguage, readonly string[]]>
/** One for each value: the letters hold five and more. */
const marked = (all: OfLanguages): PlaceText[] => all.flatMap(([language, letters]) => letters.flatMap((letter) => valuesOf(letter, language)))
const plain = (all: OfLanguages): Array<{ language: PlaceLanguage; text: string }> => all.flatMap(([language, texts]) => texts.map((text) => ({ language, text })))

export const unseenTexts = () => marked([['en', LETTERS_EN], ['de', LETTERS_DE]])
export const unseenWithNothing = () => plain([['en', NOTHING_EN], ['de', NOTHING_DE]])
export const lastTexts = () => marked([['en', LAST_EN], ['de', LAST_DE]])
export const lastWithNothing = () => plain([['en', LAST_NOTHING_EN], ['de', LAST_NOTHING_DE]])
export const newestTexts = () => marked([['en', NEWEST_EN], ['de', NEWEST_DE]])
export const newestWithNothing = () => plain([['en', NEWEST_NOTHING_EN], ['de', NEWEST_NOTHING_DE]])

function valuesOf(letter: string, language: PlaceLanguage): PlaceText[] {
  let [text, at] = ['', 0]
  const values: Array<Pick<PlaceText, 'kind' | 'value'>> = []
  for (const { 0: all, 1: kind, 2: words, index } of letter.matchAll(/\{([a-z])\d?:([^}]+)\}/g)) {
    text += letter.slice(at, index)
    // `Bayerischen Wald`, `the Cotswolds`: the article is none of it
    const article = /^(?:the|der|die|das|den) (?=\p{Lu})/u.exec(words!)?.[0].length ?? 0
    values.push({ kind: KIND[kind!]!, value: { start: text.length + article, end: text.length + words!.length } })
    text += words
    at = index + all.length
  }
  text += letter.slice(at)
  return values.map((one) => ({ ...one, language, text }))
}

/**
 * The words of a text, whatever it is written in. Japanese, Chinese and Thai have no spaces between words, Korean writes "of" and "is" on the end of a word, Arabic writes "the" at the front of it,
 * and the vowel signs of Hindi are no accents: without them "day" and "gift" are one word. Everything that asks whether two texts of a company say the same word starts here.
 * Browser-safe: no Node imports.
 */

import { lookedFor } from '../signs/looked.ts'

export { GREEK_AND_CYRILLIC, GREEK_PAIRS, inLatin } from './latin.ts'

/** Letters of a writing without spaces between words. */
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`
const IS_UNSPACED = new RegExp(`[${UNSPACED}]`, 'u')
/** A run of such letters, or one of letters and digits of any other writing: "APIの設定" is two. */
const RUN = new RegExp(String.raw`[${UNSPACED}\p{M}]*[${UNSPACED}][${UNSPACED}\p{M}]*|(?:(?![${UNSPACED}])[\p{L}\p{M}\p{N}])+`, 'gu')
const SPACED_RUN = /[\p{L}\p{M}\p{N}]+/gu
/** None of the writings that need a look of their own. */
const IS_PLAIN = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Common}]*$/u
const LETTER = /[\p{L}\p{M}\p{N}]/u

/** The short vowels of Arabic and Hebrew, which most people leave out. */
const SHORT_VOWELS = /(?=\p{M})[\p{Script=Inherited}\p{Script=Arabic}\p{Script=Hebrew}]/gu
/**
 * Small letters without accents, as the searches of the product compare them (`lookedFor`): "CAFÉ" is "cafe". The signs of India and Thailand stay, and so do the two strokes that make か into が: they
 * are put together with their letter again.
 */
export const plainForm = (text: string): string => (/^[\0-\x7f]*$/.test(text) ? text.toLowerCase() : lookedFor(text).normalize('NFC').replace(SHORT_VOWELS, ''))

/** What Korean writes on the end of a word: "매출은" is "turnover" and that the sentence is about it, "지역별" is "for each region". */
const PARTICLE = /(?<=^\p{Script=Hangul}{2,})(?:들?(?:(?:으로|에서|에게서?|께서|부터|까지|보다|처럼|마다|[에와과로])[는도만의]?|이나|이란|입니다|이다|이며|이?라(?:고|는)[도는]?|[은는이가을를의도만])|들|별|당)$/u
/** "The" of Arabic, with what is written in front of it: "المبيعات" and "بالمبيعات" are "sales". */
const ARTICLE = /^(?:[وفبك]?ال|لل)(?=\p{Script=Arabic}{3})/u
/** A word without what its language writes onto it and others write beside it. */
export const bareWord = (word: string): string => (IS_PLAIN.test(word) ? word : word.replace(PARTICLE, '').replace(ARTICLE, ''))

const ARABIC_ENDING = /(?:ات|ين|ون|ان|ية|ه|ة|ا)$/u
/** Plurals of Arabic that are made inside of the word, and the singulars that each can have: "عملاء" is "عميل", "فواتير" is "فاتورة". The signs of a hamza are gone already, as `plainForm` leaves them out. */
const ARABIC_PLURALS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/^(.)(.)(.)اء$/u, ['$1$2ي$3']], [/^(.)وا(.)ي(.)$/u, ['$1ا$2و$3']], [/^(.)وا(.)(.)$/u, ['$1ا$2$3']], [/^(.)(.)ا(.)ي(.)$/u, ['$1$2$3ي$4', '$1$2$3ا$4', '$1$2$3و$4']], [/^(.)(.)ا[يئ](.)$/u, ['$1$2ا$3', '$1$2ي$3']],
  [/^(.)(.)ا(.)(.)$/u, ['$1$2$3$4']], [/^[اأ](.)(.)ا(.)$/u, ['$1$2$3']], [/^[اأ](.)(.)(.)$/u, ['$1$2$3']], [/^(.)(.)و(.)$/u, ['$1$2$3']],
]
export const isArabic = (word: string): boolean => /^\p{Script=Arabic}{3,}$/u.test(word)
/** Kept for a moment: a question is held against every name of a map. */
const formsOf = new Map<string, ReadonlySet<string>>()
function arabicForms(word: string): ReadonlySet<string> {
  const known = formsOf.get(word)
  if (known) return known
  const ends = [word, ...(word.replace(ARABIC_ENDING, '').length >= 3 ? [word.replace(ARABIC_ENDING, '')] : [])]
  const forms = new Set(ends.flatMap((one) => [one, ...ARABIC_PLURALS.flatMap(([plural, singulars]) => (plural.test(one) ? singulars.map((singular) => one.replace(plural, singular)) : []))]))
  if (formsOf.size >= 2_000) formsOf.clear()
  formsOf.set(word, forms)
  return forms
}
/** Whether two words are one, in a language whose plural is no ending alone: Arabic. Both in their plain form, and without the article. */
export function isArabicFormOf(one: string, other: string): boolean {
  if (one === other) return true
  if (!isArabic(one) || !isArabic(other)) return false
  const forms = arabicForms(other)
  for (const form of arabicForms(one)) if (forms.has(form)) return true
  return false
}

const segmenter = new Intl.Segmenter('en', { granularity: 'word' })
const isWord = ({ isWordLike }: Intl.SegmentData): boolean => isWordLike === true
/** The words of a text in their order, as they are written but for what `bareWord` leaves out. */
export function writtenWords(text: string): string[] {
  if (IS_PLAIN.test(text)) return text.match(SPACED_RUN) ?? []
  return (text.match(RUN) ?? []).flatMap((run) => (IS_UNSPACED.test(run) ? [...segmenter.segment(run)].filter(isWord).map(({ segment }) => segment) : [bareWord(run)]))
}

/** A word of two signs says as much in these writings as one of five letters in Latin ones: 売上, 客户, 매출. One sign alone does in Chinese and Japanese: 人. */
const IS_DENSE = /^(?:\p{Script=Han}+|(?=.*[\p{Script=Han}\p{Script=Katakana}\p{Script=Hangul}])[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Hangul}]{2,})$/u
export const isDense = (word: string): boolean => !IS_PLAIN.test(word) && IS_DENSE.test(word)
/** The words of a text that say something by themselves, in one form: those of three letters and more, and those that say as much with fewer. */
export const tellingWords = (text: string): string[] => writtenWords(plainForm(text)).filter((word) => word.length >= 3 || isDense(word))

const ENDS_OF_WORD = new RegExp(String.raw`^(?:$|[^\p{L}\p{M}\p{N}]|[${UNSPACED}])`, 'u')
const AFTER_KOREAN = /^\p{Script=Hangul}+/u
const BEFORE_ARABIC = /(?<![\p{L}\p{M}\p{N}])(?:[وفبك]?ال|لل|[وفبكل])$/u
/** Whether a word of a text can begin here, after these signs. */
function beginsAfter(before: string, word: string): boolean {
  const last = before.at(-1)
  // "10000원": a number and what it counts
  return last === undefined || !LETTER.test(last) || (/\d/.test(last) && /\p{Script=Hangul}/u.test(word[0]!)) || !LETTER.test(word[0]!) || IS_UNSPACED.test(last) || IS_UNSPACED.test(word[0]!) || BEFORE_ARABIC.test(before)
}
function endsBefore(word: string, after: string): boolean {
  if (!LETTER.test(word.at(-1)!) || IS_UNSPACED.test(word.at(-1)!) || ENDS_OF_WORD.test(after)) return true
  const [more] = AFTER_KOREAN.exec(after) ?? []
  return more !== undefined && bareWord(`${word.slice(-2).padStart(2, '가')}${more}`).length <= 2
}
/** Where these words stand in a text as whole words, or -1. Both have to be written alike already. */
export function placeOfWords(text: string, words: string): number {
  if (words === '') return -1
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    if (beginsAfter(text.slice(Math.max(0, at - 4), at), words) && endsBefore(words, text.slice(at + words.length, at + words.length + 12))) return at
  }
  return -1
}

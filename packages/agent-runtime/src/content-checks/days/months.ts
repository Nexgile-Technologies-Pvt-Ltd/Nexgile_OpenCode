/** The names of the months, as a letter writes them: whole and short, in the languages of `@nexgile/agent-spec/expr` and in Russian and Arabic. */
import { LANGUAGE_NAMES, namesInLanguage } from '@nexgile/agent-spec/expr'

/** One way to write the twelve of them. Whoever writes another month in the place of one takes it from the same list. */
type MonthNames = readonly string[]

const MORE = [
  'января февраля марта апреля мая июня июля августа сентября октября ноября декабря',
  'يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر',
  // as people write them where the lists have another word
  'Jan Feb Mar Apr May June July Aug Sept Oct Nov Dec', 'Jan Feb Mrz Apr Mai Jun Jul Aug Sep Okt Nov Dez', 'Jan Feb Mär Apr Mai Jun Jul Aug Sept Okt Nov Dez', 'Jan Feber März April Mai Juni Juli August September Oktober November Dezember',
  'enero febrero marzo abril mayo junio julio agosto setiembre octubre noviembre diciembre', 'styczeń luty marzec kwiecień maj czerwiec lipiec sierpień wrzesień październik listopad grudzień',
  'janv fevr mars avr mai juin juil aout sept oct nov dec', 'janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre',
].map((names) => names.split(' '))

const WHOLE: readonly MonthNames[] = [...LANGUAGE_NAMES.map((language) => namesInLanguage(language, 'months')), ...MORE.filter((names) => names[0]!.length > 4)]
const SHORT: readonly MonthNames[] = [...LANGUAGE_NAMES.map((language) => namesInLanguage(language, 'short months')), ...MORE.filter((names) => names[0]!.length <= 4)]
/** In English, French, German and Dutch a short name is no other word. In others it is: `set`, `out`, `ago`, `lip`. */
const SHORT_ALONE = new Set(['en', 'de', 'de-AT', 'fr', 'nl'].flatMap((language) => namesInLanguage(language, 'short months')).concat(MORE.filter((names) => names[0]!.length <= 4).flat()).map((name) => bare(name)))

function bare(name: string): string {
  return name.toLowerCase().replace(/\.$/, '')
}

const GERMAN = new Set(['Mai'])
const LISTS = [...WHOLE, ...SHORT]
/** From 1 to 12. Two languages never write two months with one word, but for `may`, which is May, and `mar`, which is March. */
const NUMBERS = new Map<string, number>()
for (const names of LISTS) for (const [index, name] of names.entries()) if (!NUMBERS.has(bare(name))) NUMBERS.set(bare(name), index + 1)

const WHOLE_NAMES = new Set(WHOLE.flat().map(bare))
/** A pattern for one of these words, the longest first. Letter by letter: 150 names one after the other would be tried in front of every word of a text. */
function written(words: Iterable<string>): string {
  const behind = new Map<string, string[]>()
  let mayEnd = false
  for (const word of new Set(words)) {
    if (word === '') mayEnd = true
    else behind.set(word[0]!, [...(behind.get(word[0]!) ?? []), word.slice(1)])
  }
  if (behind.size === 0) return ''
  const parts = [...behind].map(([letter, rest]) => (/[.\\]/.test(letter) ? `\\${letter}` : letter) + written(rest))
  return parts.length === 1 && !mayEnd ? parts[0]! : `(?:${parts.join('|')})${mayEnd ? '?' : ''}`
}
/** The full stop of a short name, and not the one that ends the sentence: something of the day stands behind it. */
const STOP = String.raw`(?:\.(?=[-/, ]{0,2}['’]?\d| ?- ?\d| (?:to|till|until|bis|and|und|et|au|y|al|e|o|do|i|der|de|the|of) ))?`
/** A pattern for each of these names, with the full stop of a short one. For the flags `iu`. */
export const MONTH = String.raw`(?:(?:${written([...WHOLE_NAMES, ...SHORT_ALONE])})(?!\p{L})${STOP})`
/** The same with the short names that are other words too: they count only beside a year. */
export const ANY_MONTH = String.raw`(?:(?:${written(NUMBERS.keys())})(?!\p{L})${STOP})`
export const WHOLE_MONTH = String.raw`(?:(?:${written(WHOLE_NAMES)})(?!\p{L}))`

/** Each of them without its full stop, for a text that is a day already. */
export const MONTH_WORDS = `(?:${written(NUMBERS.keys())})`

export const monthOf = (word: string): number | undefined => NUMBERS.get(bare(word))

/** Another month in the way of `word`: `Mai` gives `April`, `mai` gives `avril`, `Sept.` gives `Aug.`, and `MAY` gives `APRIL`. `isGerman`: `12. April` has a full stop in it. */
export function likeMonth(word: string, month: number, isGerman = false): string {
  const [name, stop] = [bare(word), word.endsWith('.')]
  const isLarge = /^\p{Lu}/u.test(word)
  const fitting = LISTS.filter((names) => names.some((one) => bare(one) === name))
  // `Mai` is German and `mai` French, and what is left is told by the order of the lists
  const names = fitting.find((one) => isGerman && GERMAN.has(one[4]!)) ?? fitting.find((one) => /^\p{Lu}/u.test(one[0]!) === isLarge) ?? fitting[0]!
  const other = names[month - 1]!.replace(/\.$/, '')
  const isShort = other.length < 5 && !WHOLE_NAMES.has(bare(other))
  const text = isLarge ? `${other[0]!.toUpperCase()}${other.slice(1)}` : other
  return `${word.length > 1 && word === word.toUpperCase() && isLarge ? text.toUpperCase() : text}${stop && (isShort || names[month - 1]!.endsWith('.')) ? '.' : ''}`
}

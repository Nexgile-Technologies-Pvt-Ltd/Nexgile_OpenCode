/** The words of a question, and what they fit: a table, a column, or an example of a right answer. No language of its own, only letters and endings. */
import type { ObjectField } from '../schema/objects.ts'
import { isArabic, isArabicFormOf, isDense, plainForm, writtenWords } from '../writing/index.ts'

export const fold = (text: string): string => plainForm(text).trim()
export const wordsOf = (text: string): string[] => writtenWords(fold(text))
/** `month_end` and `monthEnd` as a person writes them. */
export const spaced = (name: string): string => name.replaceAll('_', ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
/** `words` of a column of an answer: the word of each value that has one for itself. Of several the first one that somebody wrote counts. */
export function wordsFor(field: ObjectField): { words?: Record<string, string> } {
  const own = ('value_words' in field ? (field.value_words ?? []) : []).flatMap(({ word, values }) => (values.length === 1 ? [[String(values[0]), word] as const] : []))
  return own.length === 0 ? {} : { words: Object.fromEntries(own.reverse()) }
}

/** So many values of one column, and each has its word. With more of them nobody reads a list. */
const MOST_VALUES = 30
type Lines = ReadonlyArray<ReadonlyArray<string | null>>
/** For each column what people call the values in these lines. Null: only some of them have a word, and a list of both would be read as two kinds of things. */
export const wordsIn = (columns: ReadonlyArray<{ words?: Readonly<Record<string, string>> }>, lines: Lines): Array<Readonly<Record<string, string>> | null> =>
  columns.map(({ words }, at) => (words && lines.every((line) => line[at] == null || Object.hasOwn(words, line[at])) ? words : null))
/** The lines as people read them: "web" for 10. */
export const inWords = (columns: Parameters<typeof wordsIn>[0], lines: Lines): Array<Array<string | null>> => {
  const words = wordsIn(columns, lines)
  return lines.map((line) => line.map((value, at) => (value === null ? null : (words[at]?.[value] ?? value))))
}
/** `Channel: 10 is web, 20 is shop.` Whoever works on with the values needs them as the system writes them, and says them to a person in words. */
export const sayWords = (columns: ReadonlyArray<{ title: string; words?: Readonly<Record<string, string>> }>, lines: Lines): string[] =>
  wordsIn(columns, lines).flatMap((words, at) => {
    const values = [...new Set(lines.flatMap((line) => line[at] ?? []))].filter((value) => words !== null && words[value] !== value)
    return words === null || values.length === 0 || values.length > MOST_VALUES ? [] : [`${columns[at]!.title}: ${values.map((value) => `${value} is ${words[value]}`).join(', ')}.`]
  })

/** The same word in another form: "orders" and "order", "Umsätze" and "Umsatz", and "Quartalsumsatz" with "Umsatz" at its end. */
export function isWordFor(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return isFormOf(a, b) || ((short.length >= 5 || isHangul(short)) && (long.startsWith(short) || (long.endsWith(short) && (long.length - short.length > 2 || isHangul(short)))))
}
/** Two signs of Korean are a word, and it writes its words together as German does. */
const isHangul = (word: string): boolean => /^\p{Script=Hangul}{2,}$/u.test(word)
/** With no more than another ending: "order" and "orders", Italian "fattura" and "fatture", Portuguese "devolução" and "devoluções". */
export function isFormOf(a: string, b: string): boolean {
  if (isArabicFormOf(a, b)) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length < 3 || long.length - short.length > 2 || isHangul(short)) return false
  return long.startsWith(short) || (short.length >= 5 && ((long.length === short.length && VOWEL_AT_END.test(a) && VOWEL_AT_END.test(b) && a.slice(0, -1) === b.slice(0, -1)) || (short.endsWith('ao') && /(?:oes|aes|aos)$/.test(long) && short.slice(0, -2) === long.slice(0, -3))))
}
const VOWEL_AT_END = /[aeio]$/
const WAS_DONE = new Set('ed ing iert ierte ierten ieren ado ada ados adas ato ata aron arono aram'.split(' '))
const NAME_OF_IT = new Set('t ts y ion ions ation ations al als ment ments ement ements ance ances ing ings ung ungen acion aciones azione azioni acao acoes o os'.split(' '))
/** So many letters of both are the same, at least. Shorter ones begin many words that have nothing to do with each other. */
const SAME_STEM = 5
/**
 * What somebody did, and the name of it: "complained" and "complaint", "inspected" and "inspection", "reklamiert" and "Reklamation". People ask with the one, and a source keeps the other. "Products"
 * and "production" are two things, so only the forms that say that something was done count.
 */
export function wasDone(said: string, name: string): boolean {
  let same = 0
  while (same < said.length && said[same] === name[same]) same++
  for (let stem = same; stem >= SAME_STEM; stem--) if (WAS_DONE.has(said.slice(stem)) && NAME_OF_IT.has(name.slice(stem))) return true
  return false
}
const beginOf = (word: string): string => (isArabic(word) ? '' : word.slice(0, 3))

export interface Term {
  words: string[]
  weight: number
}
export class Question {
  private readonly words: ReadonlySet<string>
  /** All words in their order, and where those stand that begin with the same three letters: a form of a word does, but not in Arabic. */
  private readonly all: readonly string[]
  private readonly at = new Map<string, number[]>()

  constructor(said: readonly string[]) {
    // "DE" is a value and "in" is none
    this.words = new Set(said.flatMap(writtenWords).filter((word) => word.length > 2 || /^[\p{Lu}\p{N}]{2}$/u.test(word) || isDense(word)).map(fold))
    this.all = said.flatMap(wordsOf)
    for (const [at, word] of this.all.entries()) { const begin = beginOf(word); const places = this.at.get(begin); if (places) places.push(at); else this.at.set(begin, [at]) }
  }

  /** The word itself, and not one that is only made with it. Of several words each may have another ending: "active customers", "clients actifs". */
  has(word: string): boolean {
    const parts = wordsOf(word)
    if (parts.length === 0) return false
    if (parts.length === 1) return [...this.words].some((one) => isFormOf(one, parts[0]!))
    return (this.at.get(beginOf(parts[0]!)) ?? []).some((from) => parts.every((part, at) => { const said = this.all[from + at]; return said !== undefined && isFormOf(said, part) }))
  }

  /** Of one word that is made of several, the last one: "Jahresumsatz" is an "Umsatz", and "Umsatzsteuer" is none. */
  hasHead(word: string): boolean {
    const [head, ...others] = wordsOf(word)
    return head !== undefined && others.length === 0 && head.length >= 5 && [...this.words].some((one) => one.length - head.length > 2 && one.endsWith(head))
  }

  /** How well each of them fits. A word that all of them have tells them not apart. `isEnough`: it says all the same that they are about the same thing as the question. */
  fits(all: ReadonlyArray<readonly Term[]>, isEnough = all.length === 1): number[] {
    const sums = all.map(() => 0)
    for (const word of this.words) {
      const weights = all.map((terms) => weightOf(word, terms))
      const having = weights.filter((weight) => weight > 0).length
      if (having === 0) continue
      const says = Math.log(1 + all.length / having) - (having === all.length && !isEnough ? Math.log(2) : 0)
      weights.forEach((weight, index) => { sums[index]! += weight * says })
    }
    return sums
  }

  fitsColumn(name: string, field: ObjectField): boolean {
    const texts = [name.replaceAll('_', ' '), field.title ?? '', ...(field.also ?? []), ...(field.value_words ?? []).map(({ word }) => word), ...(field.type === 'string' ? [...(field.enum ?? []), ...(field.examples ?? [])].map(String) : [])]
    return texts.some((text) => wordsOf(text).some((own) => own.length > 1 && [...this.words].some((word) => isWordFor(word, own))))
  }
}
const weightOf = (word: string, terms: readonly Term[]): number =>
  Math.max(0, ...terms.map(({ words, weight }) => (words.some((own) => isWordFor(word, own)) ? weight / Math.sqrt(weight === 1 ? 1 : words.length) : 0)))

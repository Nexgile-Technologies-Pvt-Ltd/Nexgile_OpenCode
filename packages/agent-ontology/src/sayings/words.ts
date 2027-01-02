/** Whether two texts use the same word: "customers" and "customer", "aktiver Kunde" and "aktive Kunden", `ordersOld` and `orders_old`. */

import { startOf } from '@nexgile/agent-spec/cut'
import { bareWord, isArabicFormOf, plainForm } from '@nexgile/agent-spec/writing'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
/** The words of a text, small and without accents, `ordersOld` and `orders_old` as two. */
export function wordsOf(text: string): string[] {
  const apart = startOf(text, 4_000).replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').replaceAll('_', ' ')
  return [...segmenter.segment(apart)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => bareWord(plainForm(segment))).filter(Boolean)
}

const ENDINGS = ['s', 'n', 'r', 'e', 'es', 'en', 'er', 'em'] as const
/** A word as it stands, and without what a plural or a case adds: "customers" is "customer", "aktiver" is "aktive", "countries" is "country". */
const formsOf = (word: string): string[] => [
  word, ...(word.length > 4 && word.endsWith('ies') ? [`${word.slice(0, -3)}y`] : []), ...ENDINGS.filter((end) => word.endsWith(end) && word.length - end.length >= (end === 's' ? 3 : 4)).map((end) => word.slice(0, -end.length)),
]
export function isSameWord(one: string, other: string): boolean {
  if (isArabicFormOf(one, other)) return true
  const forms = formsOf(other)
  return formsOf(one).some((form) => forms.includes(form))
}

/** "Active customers" is "active customer", and "customer, active" is another one. */
export function isSameTerm(one: string, other: string): boolean {
  const [left, right] = [wordsOf(one), wordsOf(other)]
  return left.length > 0 && left.length === right.length && left.every((word, at) => isSameWord(word, right[at]!))
}

/** The words of short texts that were looked at last: a map has the same ten thousand names each time that somebody looks at it, and to take them apart is the slow part. */
const KEPT = new Map<string, readonly string[]>()
const MOST_KEPT = 30_000
function wordsKept(text: string): readonly string[] {
  if (text.length > 200) return wordsOf(text)
  const kept = KEPT.get(text)
  if (kept) return kept
  const words = wordsOf(text)
  if (KEPT.size >= MOST_KEPT) KEPT.delete(KEPT.keys().next().value!)
  KEPT.set(text, words)
  return words
}

/** Many terms, and which of them are the same as another one (`isSameTerm`), without a look at each of them. */
export class Terms<Of> {
  private readonly at = new Map<string, Array<{ words: readonly string[]; of: Of }>>()

  add(text: string, of: Of): void {
    const words = wordsKept(text)
    const one = { words, of }
    for (const [place, word] of words.entries()) for (const form of formsOf(word)) {
      const key = `${words.length} ${place} ${form}`
      const there = this.at.get(key)
      if (there) there.push(one)
      else this.at.set(key, [one])
    }
  }

  same(text: string): Of[] {
    const words = wordsKept(text)
    let few: Array<{ words: readonly string[]; of: Of }> | null = null
    // those that have the word of this place too. The place where the fewest do is enough to look at
    for (const [place, word] of words.entries()) {
      const there = formsOf(word).flatMap((form) => this.at.get(`${words.length} ${place} ${form}`) ?? [])
      if (there.length === 0) return []
      if (few === null || there.length < few.length) few = there
    }
    return [...new Set((few ?? []).filter((one) => one.words.every((word, place) => isSameWord(word, words[place]!))).map(({ of }) => of))]
  }
}

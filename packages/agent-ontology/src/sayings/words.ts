/** Whether two texts use the same word: "customers" and "customer", "aktiver Kunde" and "aktive Kunden", `ordersOld` and `orders_old`. */

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const MARKS = /\p{M}+/gu
/** The words of a text, small and without accents, `ordersOld` and `orders_old` as two. */
export function wordsOf(text: string): string[] {
  const apart = text.slice(0, 4_000).replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').replaceAll('_', ' ')
  return [...segmenter.segment(apart)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment.normalize('NFKD').replace(MARKS, '').toLowerCase()).filter(Boolean)
}

const ENDINGS = ['s', 'n', 'r', 'e', 'es', 'en', 'er', 'em'] as const
/** A word as it stands, and without what a plural or a case adds: "customers" is "customer", "aktiver" is "aktive", "countries" is "country". */
const formsOf = (word: string): string[] => [
  word, ...(word.length > 4 && word.endsWith('ies') ? [`${word.slice(0, -3)}y`] : []), ...ENDINGS.filter((end) => word.endsWith(end) && word.length - end.length >= (end === 's' ? 3 : 4)).map((end) => word.slice(0, -end.length)),
]
export function isSameWord(one: string, other: string): boolean {
  if (one === other) return true
  const forms = formsOf(other)
  return formsOf(one).some((form) => forms.includes(form))
}

/** "Active customers" is "active customer", and "customer, active" is another one. */
export function isSameTerm(one: string, other: string): boolean {
  const [left, right] = [wordsOf(one), wordsOf(other)]
  return left.length > 0 && left.length === right.length && left.every((word, at) => isSameWord(word, right[at]!))
}

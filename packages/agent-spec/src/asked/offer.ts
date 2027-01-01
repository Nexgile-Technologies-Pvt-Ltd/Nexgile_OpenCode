/** What the map has for the words that somebody types, while they type them (#2465): numbers, things, and tables that are a part of none. */
import { withoutStrange } from '../signs/index.ts'
import type { Askable } from './askable.ts'
import { byName, type Called, type Meaning, meantBy, numbersOf, tablesOf } from './meant.ts'
import { fold, wordsOf } from './words.ts'

export interface Offer extends Meaning {
  /** What goes into the question: its title, with its name in a query where the title alone could also mean something else. */
  says: string
}

/** How well a name fits what was typed: 0 is best, and null not at all. Each typed word begins a word of it, or stands in the middle of one. */
function fits(name: string, typed: string, words: readonly string[]): number | null {
  const own = wordsOf(name)
  if (words.length === 0 || fold(name).startsWith(typed)) return 0
  if (words.every((word) => own.some((one) => one.startsWith(word)))) return 1
  return words.every((word) => word.length > 2 && own.some((one) => one.includes(word))) ? 2 : null
}
const KINDS = ['number', 'thing', 'object'] as const
const oneBefore = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
// a title cannot bring a mention of its own into the question, such as [skill:x]
const plain = (title: string): string => withoutStrange(title).replace(/[\s[\]]+/g, ' ').trim()

/** The best ones first. Its own title goes before the other words that people say for it. */
export function offersFor(askable: Askable, typed: string, most: number): Offer[] {
  const [whole, words] = [fold(typed), wordsOf(typed)]
  if (whole !== '' && words.length === 0) return []
  const rank = ({ meaning, words: names }: Called): number | null => {
    const title = fits(meaning.title, whole, words)
    if (title !== null && title < 2) return title
    const other = [...names, meaning.name].flatMap((name) => fits(name, whole, words) ?? [])
    return other.length > 0 ? 2 + Math.min(...other) : title === null ? null : 4
  }
  const found = [...numbersOf(askable), ...tablesOf(askable)].flatMap((one) => { const at = rank(one); return at === null ? [] : [{ at, one }] })
  found.sort((a, b) => a.at - b.at || KINDS.indexOf(a.one.meaning.kind) - KINDS.indexOf(b.one.meaning.kind) || oneBefore(fold(a.one.meaning.title), fold(b.one.meaning.title)) || oneBefore(a.one.meaning.id, b.one.meaning.id))
  return found.slice(0, most).map(({ one: { meaning } }) => {
    const title = plain(meaning.title)
    return { ...meaning, says: title === '' ? meaning.name : meantBy(askable, [title]).several.length === 0 ? title : `${title} ${byName(meaning.name)}` }
  })
}

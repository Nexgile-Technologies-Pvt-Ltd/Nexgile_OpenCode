/**
 * What it means that a search has found the right part (KBS-5), and the numbers that come of it. All of it is pure, and each number can be counted again
 * by hand from the list that a person saves as a table.
 */
import { wordsOf } from '@nexgile/agent-spec/documents'
import type { Mark, MeasuredRow, MeasuredShort } from '../store/index.ts'

/** "Among the first five": so far a person looks, and so many parts an agent usually gets. */
export const AMONG = 5
/** So much of the shorter text has to stand in the longer one. */
const SAME_SHARE = 0.5

/** Two words that follow each other, so that texts about the same thing are not taken for the same text. */
const pairsOf = (words: readonly string[]): Set<string> => new Set(words.slice(1).map((word, i) => `${words[i]} ${word}`))

/**
 * Whether this is the text that somebody has marked. It is also when somebody has corrected some words since, or when the document was cut into longer
 * or shorter parts: then one of the two texts has at least half of the other.
 */
export function isSameText(marked: string, text: string): boolean {
  const [a, b] = [wordsOf(marked), wordsOf(text)]
  if (a.length === 0 || b.length === 0) return marked.trim() === text.trim()
  if (` ${b.join(' ')} `.includes(` ${a.join(' ')} `) || ` ${a.join(' ')} `.includes(` ${b.join(' ')} `)) return true
  const [one, other] = [pairsOf(a), pairsOf(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>]
  if (one.size === 0) return false
  return [...one].filter((pair) => other.has(pair)).length >= SAME_SHARE * one.size
}

export interface PartOfDocument {
  /** The names of all documents that have this part: two with the same text are one source. */
  names: readonly string[]
  text: string
}

const isMarked = ({ name, passage }: Mark, { names, text }: PartOfDocument): boolean => names.includes(name) && (passage === null || isSameText(passage, text))

/** What somebody has said about this part. What they said of its text wins over what they said of the whole document. */
export function saidOfPart(marks: readonly Mark[], part: PartOfDocument): 'right' | 'wrong' | null {
  const those = marks.filter((mark) => isMarked(mark, part))
  const own = those.filter(({ passage }) => passage !== null)
  const said = own.length > 0 ? own : those
  return said.length === 0 ? null : said.some(({ isRight }) => isRight) ? 'right' : 'wrong'
}

/** The places of the first right and of the first wrong part, from 1. Null: there is none among them. */
export function placesOf(said: ReadonlyArray<'right' | 'wrong' | null>): Pick<MeasuredRow, 'place' | 'wrongPlace'> {
  const placeOf = (what: 'right' | 'wrong') => (said.indexOf(what) === -1 ? null : said.indexOf(what) + 1)
  return { place: placeOf('right'), wrongPlace: placeOf('wrong') }
}

export interface Numbers {
  /** Questions that count: a right part of them is in this version. All shares are of these. */
  counted: number
  /** Of them, those with a right part among the first five. */
  among: number
  /** Those with a right part in the first place. */
  first: number
  /** Those that have a part marked as wrong among the first five, of all that were asked. */
  wrong: number
  /** Those that do not count, because no right part of them is in this version any more. */
  gone: number
  /** Nobody has marked a right part of them. */
  notMarked: number
  /** Those for which something was missing, such as the model for the meaning. They count. */
  lacking: number
  /** Milliseconds: half of all searches took no longer than the first number, and 95 of 100 no longer than the second. Null: nothing was asked yet. */
  p50: number | null
  p95: number | null
}

/** The time that so many of all searches did not exceed: the one with this place in the list of all times, from the shortest on. */
export function timeOf(times: readonly number[], share: number): number | null {
  if (times.length === 0) return null
  return times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(share * times.length) - 1)]!
}

const isAmong = (place: number | null): boolean => place !== null && place <= AMONG

/** Of the rows of one way. */
export function numbersOf(rows: ReadonlyArray<Pick<MeasuredShort, 'place' | 'wrongPlace' | 'why' | 'lacks' | 'ms'>>): Numbers {
  const counted = rows.filter(({ why }) => why === null)
  const times = rows.map(({ ms }) => ms)
  return {
    counted: counted.length,
    among: counted.filter(({ place }) => isAmong(place)).length,
    first: counted.filter(({ place }) => place === 1).length,
    wrong: rows.filter(({ wrongPlace }) => isAmong(wrongPlace)).length,
    gone: rows.filter(({ why }) => why === 'gone' || why === 'text_gone').length,
    notMarked: rows.filter(({ why }) => why === 'not_marked').length,
    lacking: rows.filter(({ lacks }) => lacks !== null).length,
    p50: timeOf(times, 0.5),
    p95: timeOf(times, 0.95),
  }
}

/**
 * Which questions found their right part among the first five before and not now, and the other way round. Only questions are compared that both have
 * asked in full: one whose document is gone, or that was asked while a model was away, says nothing about the search. `isSame`: nobody has changed the
 * question or its marks in the meantime.
 */
export function comparedWith(before: ReadonlyArray<Pick<MeasuredShort, 'question' | 'place' | 'why' | 'lacks'>>, now: ReadonlyArray<Pick<MeasuredShort, 'question' | 'place' | 'why' | 'lacks'>>, isSame: (question: string) => boolean): { lost: string[]; won: string[] } {
  const isWhole = ({ why, lacks }: Pick<MeasuredShort, 'why' | 'lacks'>) => why === null && lacks === null
  const was = new Map(before.filter(isWhole).map(({ question, place }) => [question, isAmong(place)]))
  const both = now.filter((row) => isWhole(row) && was.has(row.question) && isSame(row.question))
  return {
    lost: both.filter(({ question, place }) => was.get(question)! && !isAmong(place)).map(({ question }) => question),
    won: both.filter(({ question, place }) => !was.get(question)! && isAmong(place)).map(({ question }) => question),
  }
}

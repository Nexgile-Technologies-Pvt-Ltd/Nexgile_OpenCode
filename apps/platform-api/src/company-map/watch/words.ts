/**
 * Words by which numbers choose their rows (CMP-8, docs/cloud/company-map-changes.md): "Open complaints" counts where the state is `open`. When the source begins to write `offen`, by a new release or
 * because another system took its place, no column is gone and no type is another one, and the number is 0 and looks right. So it is counted again each night how many rows have each of these words
 * (count-words.ts), and one that no row has any more, while others came, is a change of the source like any other.
 *
 * Without a database. Kept are the words of the map itself, how many rows have them, and how many other words there are. What else stands in a source is never kept, so nothing here names a new word.
 */
import { createHash } from 'node:crypto'
import type { ChosenWord, SourceChange } from '@nexgile/agent-ontology/evidence'
import type { TableName } from '@nexgile/agent-ontology/from-sql'
import type { Shares } from './partners.ts'

/** What is to be counted in one column of an object. */
export interface WordsToCount { field: string; words: string[]; isNumber?: true }
export interface CountedWords {
  field: string
  table: TableName
  column: string
  /** How many rows have each of them, in the order of `words`. */
  words: string[]
  rows: number[]
  /** How many different values the other rows have. */
  others: number
}
/** One object with the words that its numbers look for. */
export interface ObjectWords {
  /** The digest of the object: one that says something else can lie in another table. */
  of: string
  wanted: WordsToCount[]
  /** Null: nobody has counted yet. */
  found: CountedWords[] | null
}
/** How it was with a word when the entry was right last. */
export interface WordWas {
  /** It stood in a row. */
  had: boolean
  /** How many other values there were while it did. */
  others: number
  /** In which column of which table. */
  at: string
}

/** One question to the source has no more of them. Who counts by more than these has an object that is not about states and sorts. */
const MOST_WORDS = 40
/** A column with more different values holds names or numbers, and no states: there the last row of a customer goes by itself. */
export const MOST_OTHERS = 50

const PLACE = 'word '
export const placeOfWord = ({ object, field, word }: Pick<ChosenWord, 'object' | 'field' | 'word'>): string => `${PLACE}${object}.${field} ${JSON.stringify(word)}`
export const isOfWords = ({ place }: { place: string }): boolean => place.startsWith(PLACE)
const placeIn = ({ table, column }: Pick<CountedWords, 'table' | 'column'>): string => JSON.stringify([table.schema, table.name, column])

/** What is to be counted for each object, always in the same order. */
export function wordsToCount(chosen: readonly ChosenWord[]): Map<string, WordsToCount[]> {
  const sorted = [...new Map(chosen.map((one) => [placeOfWord(one), one])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, one]) => one)
  return new Map([...Map.groupBy(sorted, ({ object }) => object)].map(([object, words]) => [
    object,
    [...Map.groupBy(words.slice(0, MOST_WORDS), ({ field }) => field)].map(([field, all]) => ({ field, words: all.map(({ word }) => word), ...(all.every(({ isNumber }) => isNumber) && { isNumber: true as const }) })),
  ]))
}
/** Of an object and what is wanted of it: another word is counted at once, and so is an object that lies somewhere else now. */
export const digestOfWords = (object: string, wanted: readonly WordsToCount[]): string => `sha256:${createHash('sha256').update(JSON.stringify([object, wanted])).digest('hex')}`

/** What was counted for a word. Null: nobody knows it today. */
export interface WordNow { rows: number; others: number; table: TableName; column: string }
export function countOf({ object, field, word }: ChosenWord, counted: ReadonlyMap<string, readonly CountedWords[]>): WordNow | null {
  const found = counted.get(object)?.find((one) => one.field === field)
  const rows = found?.rows[found.words.indexOf(word)]
  return found === undefined || rows === undefined ? null : { rows, others: found.others, table: found.table, column: found.column }
}

const inWords = ({ schema, name }: TableName): string => (schema === '' ? name : `${schema}.${name}`)
function goneFrom({ word }: ChosenWord, place: string, { table, column }: WordNow): SourceChange {
  const said = `No row of the table "${inWords(table)}" has "${word}" in the column "${column}" any more. The source may write it in another way now.`
  return { effect: 'maybe', code: 'word', place, text: said, fact: said, table, column, was: word, is: null, fits: [], isLikely: false }
}

/**
 * Which words of an entry no row has any more, and how it is with each of them from now on. That the last complaint was closed is no change of the source: either other words came, or the rows lie in
 * another column than before. `before` null: there is nothing to compare with. `isRight`: somebody said that it is right as it is.
 */
export function wordsGone(chosen: readonly ChosenWord[], counted: ReadonlyMap<string, readonly CountedWords[]>, before: Shares | null, { digest, earlier, isRight }: { digest: string; earlier: readonly SourceChange[]; isRight: (place: string) => boolean }): { changes: SourceChange[]; words: Record<string, WordWas> } {
  const old = before?.digest === digest ? before.words ?? {} : {}
  const changes: SourceChange[] = []
  const words: Record<string, WordWas> = {}
  for (const [place, one] of new Map(chosen.map((word) => [placeOfWord(word), word]))) {
    const was = Object.hasOwn(old, place) ? old[place]! : null
    const said = earlier.find((change) => change.code === 'word' && change.place === place)
    const now = countOf(one, counted)
    // an empty table says nothing of how the source writes its words
    if (now === null || (now.rows === 0 && now.others === 0)) {
      if (was) words[place] = was
      if (said && !isRight(place)) changes.push(said)
      continue
    }
    const at = placeIn(now)
    const isGone = now.rows === 0 && !isRight(place) && (said !== undefined || (was !== null && was.had && now.others <= MOST_OTHERS && (was.at !== at || now.others > was.others)))
    if (isGone) changes.push(goneFrom(one, place, now))
    words[place] = was !== null && (isGone || (now.rows === 0 && was.had && !isRight(place))) ? was : { had: now.rows > 0, others: now.rows > 0 && was?.had && was.at === at ? was.others : now.others, at }
  }
  return { changes, words }
}

/** Whether a look at the source would find something else than the last one did. */
export function areOthers(now: readonly CountedWords[], before: readonly CountedWords[] | null): boolean {
  const gist = (all: readonly CountedWords[]): string => JSON.stringify(all.map((one) => [one.field, placeIn(one), one.others, one.words.map((word, at) => [word, one.rows[at]! > 0])]))
  return before === null || gist(now) !== gist(before)
}

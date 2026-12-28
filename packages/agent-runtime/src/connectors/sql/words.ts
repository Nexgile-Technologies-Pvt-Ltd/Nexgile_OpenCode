/**
 * The third of the three things that hold a read, beside an account that can only read and a transaction that may only read: a look at the
 * text of a query that a person wrote. It is the weakest one, because it reads SQL without knowing it, and it is there to say early and in
 * plain words what the database would refuse anyway, or what a system lets pass that has no transaction for reading.
 */
import { SqlFailure } from './failure.ts'

export interface Words {
  /** What stands in quotes or in a comment: no word of the language is in it. */
  skipped: RegExp
  /** What begins or is a part of a statement that changes something. The first group is the word. */
  changes: RegExp
  /** With what a read begins, for a system without a transaction that may only read. */
  begins?: RegExp
  /** Signs that this system reads in a way that we do not, with the reason. `inTexts`: also where they stand in quotes. */
  refused?: ReadonlyArray<{ sign: RegExp; why: string; inTexts?: true }>
  /** How a column with such a name is written: `"update"`. */
  quoted(name: string): string
}

type Parts = ReadonlyArray<string | { parameter: string }>

/** The text without what is in quotes and in comments. A parameter is one letter there. */
export const bareText = (parts: Parts, skipped: RegExp): string => parts.map((part) => (typeof part === 'string' ? part : ' x ')).join('').replace(skipped, ' x ')

const isComment = (text: string): boolean => /^(?:\/\*|--|\/\/|#)/.test(text)

export function checkWords(parts: Parts, { skipped, changes, begins, refused = [], quoted }: Words): void {
  const whole = parts.map((part) => (typeof part === 'string' ? part : ' x ')).join('')
  // first of all, because such a sign can hide a text from the look at the words
  const withoutTexts = whole.replace(skipped, (all) => (isComment(all) ? all : ' x '))
  for (const { sign, why, inTexts } of refused) if (sign.test(inTexts ? whole : withoutTexts)) throw new SqlFailure('refused', 'bad_query', why)
  const word = changes.exec(bareText(parts, skipped))?.[1]?.toLowerCase()
  if (word === undefined) {
    if (!begins || begins.test(whole.replace(skipped, (all) => (isComment(all) ? ' ' : ' x ')))) return
    throw new SqlFailure('refused', 'bad_query', 'A read begins with "select" or "with".')
  }
  throw new SqlFailure('refused', 'read_only', `The query has the word "${word}". A read can change nothing. A column with this name stands in quotes: ${quoted(word)}.`)
}

/** The tables and views that a query names after "from" and "join". `name`: what one part of a name can be there. */
export function tablesIn(parts: Parts, { skipped }: Words, name: string): string[] {
  const text = parts.map((part) => (typeof part === 'string' ? part : '0')).join('').replace(skipped, (all) => (/^["`]/.test(all) ? all : ' '))
  const one = `${name}(?:\\s*\\.\\s*${name}){0,2}`
  const lists = [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_$#@])(?:from|join|apply)[\\s(]+(${one}(?:(?:\\s+(?:as\\s+)?${name})?\\s*,\\s*${one})*)`, 'giu'))]
  // "from a x, b y": each part of the list
  return [...new Set(lists.flatMap(([, list]) => list!.split(',').map((part) => new RegExp(`^\\s*(${one})`, 'u').exec(part)?.[1] ?? '')).filter((found) => found !== ''))]
}

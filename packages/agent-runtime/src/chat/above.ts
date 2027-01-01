/** What stands above a message in a thread of a chat program, as much of it as an agent reads. */
import type { ReceivedFile, SaidBefore } from './channel.ts'

/** The first one says what it is about, and the newest are worth most. */
const MOST = 50
const MOST_CHARACTERS = 20_000
const MOST_CHARACTERS_OF_ONE = 4000

export interface Above {
  by: string
  /** ISO 8601 */
  at: string
  text: string
  key?: string
  /** `names`: also of files that nobody can fetch. */
  files?: { names: readonly string[]; fetched?: ReceivedFile[] }
}

/** Those that are shown of all, the oldest first: `[first, …the newest]`, and how many are left out between them. */
export function newestOf<T>(all: readonly T[], textOf: (one: T) => string): { shown: T[]; leftOut: number } {
  const [first, ...others] = all
  if (first === undefined) return { shown: [], leftOut: 0 }
  const sizeOf = (one: T): number => Math.min(textOf(one).length, MOST_CHARACTERS_OF_ONE)
  const newest: T[] = []
  let room = MOST_CHARACTERS - sizeOf(first)
  for (const one of others.slice(-(MOST - 1)).toReversed()) {
    room -= sizeOf(one)
    if (room < 0) break
    newest.unshift(one)
  }
  return { shown: [first, ...newest], leftOut: others.length - newest.length }
}

export const cutOne = (text: string): string => ([...text].length > MOST_CHARACTERS_OF_ONE ? `${[...text].slice(0, MOST_CHARACTERS_OF_ONE).join('')} …` : text)

/** `shown` as an agent reads it. `title`: who says that some are left out. */
export function saidAbove(shown: readonly Above[], leftOut: number, title: string): SaidBefore[] {
  const said = shown.map(({ by, at, text, key, files }): SaidBefore => ({
    ...(key !== undefined && { key }), ...(files?.fetched && { files: files.fetched }), by, at,
    text: [cutOne(text), ...(files?.names ?? []).map((name) => `[File: ${name || 'without a name'}]`)].filter((part) => part !== '').join('\n'),
  }))
  return leftOut === 0 ? said : [said[0]!, { by: title, at: said[0]!.at, text: `[${leftOut} messages are left out here.]` }, ...said.slice(1)]
}

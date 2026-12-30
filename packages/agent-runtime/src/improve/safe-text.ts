/**
 * What a model writes after it has read real cases leaves the Runtime only when it holds nothing of them (QUA-5): no piece of a sentence, no number,
 * no address and no data of a person. Whatever the model was told, a program looks.
 */
import type { WentWrong } from '@nexgile/agent-spec/improve'
import type { Finder } from '../case-tests/finder.ts'
import { NotLookedAt } from '../case-tests/finder.ts'
import { MeaningsAway } from '../content-checks/index.ts'
import { signsIn } from '../content-checks/signs.ts'

/** So many words one after the other are a piece of a sentence. Fewer are how people talk about a subject. */
const IN_A_ROW = 5
/** Of a text that speaks to a model, less is too much. */
const OF_AN_ORDER = 3

export const wordsIn = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const rowsOf = (text: string, length: number): string[] => {
  const words = wordsIn(text)
  return words.length < length ? [] : words.slice(length - 1).map((_, at) => words.slice(at, at + length).join(' '))
}

/** The pieces of sentences that stand in these texts. `orders`: texts that speak to a model. */
export class Pieces {
  private readonly rows = new Set<string>()
  private readonly orders = new Set<string>()

  /** `known`: what the package says itself, which is no secret and may be said again. */
  constructor(texts: readonly string[], orders: readonly string[] = [], known: readonly string[] = []) {
    for (const text of [...texts, ...orders]) for (const row of rowsOf(text, IN_A_ROW)) this.rows.add(row)
    for (const text of orders) for (const row of rowsOf(text, OF_AN_ORDER)) this.orders.add(row)
    for (const text of known) {
      for (const row of rowsOf(text, IN_A_ROW)) this.rows.delete(row)
      for (const row of rowsOf(text, OF_AN_ORDER)) this.orders.delete(row)
    }
  }

  isIn(text: string): boolean {
    return this.pieceIn(text) !== null
  }

  /** The words that stand in a case, for a model that has to say it in other ones. Null: none. */
  pieceIn(text: string): string | null {
    return rowsOf(text, IN_A_ROW).find((row) => this.rows.has(row)) ?? rowsOf(text, OF_AN_ORDER).find((row) => this.orders.has(row)) ?? null
  }
}

/** A number of something, an address, or a sign that stands for a hidden value. */
const NUMBER_OR_ADDRESS = /\d[\d .,/-]{2,}\d|\d{4}|@|:\/\/|www\./
export const looksLikeData = (text: string): boolean => NUMBER_OR_ADDRESS.test(text) || signsIn(text).length > 0

/** Whether a text holds no data of a person, as strictly as a test out of a real case is looked at. A text that could not be looked at does. */
export async function isClean(text: string, find: Finder, signal: AbortSignal): Promise<boolean> {
  try {
    const { values, value } = await find(text, signal)
    return values.size === 0 && value === text
  } catch (error) {
    if (error instanceof NotLookedAt || error instanceof MeaningsAway) return false
    throw error
  }
}

const MOST_CHARS = 160

/** The name of a group as it may leave. Null: something of a case stands in it. */
export async function safeName(name: string, pieces: Pieces, find: Finder, signal: AbortSignal): Promise<string | null> {
  const plain = name.replace(/\s+/g, ' ').trim().replace(/(?<![.:;,])[.:;,]+$/, '')
  if (plain.length > MOST_CHARS || !/\p{L}{2}/u.test(plain) || looksLikeData(plain) || pieces.isIn(plain)) return null
  return (await isClean(plain, find, signal)) ? plain : null
}

/** For those whose name may not leave. They stand together, and their cases are in the Console of the Runtime. */
export const PLAIN_NAME: Record<WentWrong, string> = {
  low_score: 'A judge was not content',
  mark: 'A person was not content',
  repair: 'Something had to be repaired by hand',
  said_no: 'A person said no to what the agent wanted to do',
  test: 'A test of the package failed',
  error: 'The work ended with an error',
  asked_again: 'Somebody asked the same once more',
  handed_over: 'Somebody wanted a person in place of the agent',
}

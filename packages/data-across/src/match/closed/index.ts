/** Two lists are matched in a closed process, so that their rows never lie open in the program that asked for them, and are gone with the process. */
import { fileURLToPath } from 'node:url'
import { type Borders, BORDERS } from '../decide.ts'
import type { Learned } from '../learn.ts'
import type { Lessons } from '../teach.ts'
import { answerOf, givenOf, type MatchAnswer, type RowsForMatch, type SaidOfPair } from './lines.ts'

export { type AnsweredPair, type MatchAnswer, type MatchedPair, type MatchNumbers, RowsForMatch, type SaidOfPair } from './lines.ts'

/** What the one who starts it gives to `ownProcess` of the agent Runtime, which has the walls. This package may not import it. */
export const MATCH_PROCESS = {
  child: fileURLToPath(new URL('./child.ts', import.meta.url)),
  atOnce: 1,
  mostMs: 3 * 60_000,
  mostMemory: 2.5 * 1024 ** 3,
} as const
/** What a match of so many records takes, measured on the made-up lists: 500 MB for 50,000 and 50,000. Whoever starts it can say before whether this machine has room for it. */
export const memoryFor = (records: number): number => 100 * 1024 ** 2 + records * 4_500

/** `ownProcess(MATCH_PROCESS)`. */
export interface ClosedProcess {
  run(bytes: Uint8Array, options?: { signal?: AbortSignal }): Promise<{ ok: true; said: string } | { ok: false; why: 'too_much' | 'no_room' | 'broken' }>
}

/** Records of one side. More are refused before anything is read. */
export const MATCH_LIMITS = {
  /** A match whose pairs are not kept is made for each question, and somebody waits for it. */
  rowsAnew: 50_000,
  rowsKept: 200_000,
} as const

export interface GivenLists {
  left: RowsForMatch
  right: RowsForMatch
  borders?: Borders
  learned?: Learned | null
  lessons?: Lessons | null
  said?: readonly SaidOfPair[]
}
export type ClosedAnswer = ({ ok: true } & MatchAnswer) | { ok: false; why: 'too_much' | 'no_room' | 'broken' }

/** The rows are forgotten here when it is over, whatever came out. */
export async function matchClosed(own: ClosedProcess, { left, right, borders = BORDERS, learned = null, lessons = null, said = [] }: GivenLists, signal?: AbortSignal): Promise<ClosedAnswer> {
  let given: Uint8Array | null = null
  try {
    given = givenOf({ lefts: left.count, rights: right.count, borders, learned, lessons, said }, left, right)
    left.forget()
    right.forget()
    const answer = await own.run(given, { signal })
    return answer.ok ? { ok: true, ...answerOf(answer.said) } : { ok: false, why: answer.why }
  } finally {
    left.forget()
    right.forget()
    given?.fill(0)
  }
}

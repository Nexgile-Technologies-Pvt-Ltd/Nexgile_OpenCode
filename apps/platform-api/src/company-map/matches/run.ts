/**
 * ONE-3 (#2443): one match, from the two lists in their sources to pairs of keys. Nothing is kept here: `keep.ts` does that, when a person wants it.
 *
 * Everything that can be known before the first record is read is asked first: whether both lists are still there and may be asked, how many records they have, whether that is
 * inside the limits, and whether this machine has the memory for it. Then both are read, matched in a closed process, and forgotten.
 */
import { createHash } from 'node:crypto'
import { ownProcess, roomInContainer } from '@nexgile/agent-runtime/own-process'
import {
  type AnsweredPair, type Borders, bordersNow, type ClosedProcess, type Learned, type Lessons, MATCH_LIMITS, MATCH_PROCESS, matchClosed, type MatchedPair, memoryFor, type MatchNumbers, RowsForMatch, type SaidOfPair,
} from '@nexgile/data-across/match'
import type { DataEnv } from '../../data-connections/env.ts'
import { countChanged, fitsIntoLimits, type ListOf, type ListState, type OpenList, openList, type Reader, readList, stateOf } from './lists.ts'
import type { MadePairs } from './made.ts'
import { NoMatch } from './why.ts'

export interface MatchOf {
  from: ListOf
  to: ListOf
  borders: Borders
  /** Somebody wrote into the match from where on a pair is sure, and somebody approved it. Then no answer moves it. */
  isSureWritten: boolean
}
/** What the last match of these lists left for the next one. */
export interface Before {
  from: ListState
  to: ListState
  learned: Learned
}
export type Step = { at: 'looking' } | { at: 'reading'; from: number; to: number; of: number } | { at: 'matching' }

export interface RunOptions {
  /** Its pairs are kept, so nobody waits for it, and it may be larger. */
  isKept: boolean
  /** With it only what is new is read, where that is enough. */
  before?: Before | null
  /** What people said about pairs of these lists, which holds, and what it taught (ONE-4). */
  said?: readonly SaidOfPair[]
  lessons?: Lessons | null
  onStep?: (step: Step) => void
  /** What was compared a moment ago: for a match that is made for a question (`made.ts`). */
  made?: Pick<MadePairs, 'compare'>
  own?: ClosedProcess
  room?: () => Promise<number | null>
}
export type Ran = {
  /** Of both lists, asked before they were read: what the next match compares with. */
  states: { from: ListState; to: ListState }
  /** Records that came or changed since the last match. Null: this was the first one, or nobody can say. */
  news: { from: number; to: number } | null
} & (
  /** Nothing is new in either list, so what was found before still holds. No record was read. */
  | { kind: 'nothing' }
  /** `again`: the keys of the records on the side "from" that were matched again. Of the others, what was found before still holds. */
  | { kind: 'new'; again: ReadonlySet<string>; numbers: MatchNumbers; learned: Learned; pairs: MatchedPair[]; answered: AnsweredPair[] }
  | { kind: 'all'; numbers: MatchNumbers; learned: Learned; pairs: MatchedPair[]; answered: AnsweredPair[] }
)

let here: ClosedProcess | null = null

/** Throws `NoMatch` with a sentence, or what stopped it. */
export async function runMatch(env: DataEnv, reader: Reader, match: MatchOf, { isKept, before = null, said = [], lessons = null, onStep, made, own = (here ??= ownProcess(MATCH_PROCESS)), room = roomInContainer }: RunOptions, signal: AbortSignal): Promise<Ran> {
  onStep?.({ at: 'looking' })
  const [from, to] = await both(openList(env, reader, match.from), openList(env, reader, match.to))
  const [fromState, toState] = await both(stateOf(env, reader, from, signal), stateOf(env, reader, to, signal))
  const states = { from: fromState, to: toState }
  const most = isKept ? MATCH_LIMITS.rowsKept : MATCH_LIMITS.rowsAnew
  for (const [{ list }, { rows }] of [[from, fromState], [to, toState]] as const) if (rows > most) throw new NoMatch(isKept || rows > MATCH_LIMITS.rowsKept ? 'too_many' : 'too_many_anew', { list: list.title, rows, most: isKept ? most : rows > MATCH_LIMITS.rowsKept ? MATCH_LIMITS.rowsKept : most })

  const news = before && (await whatIsNew(env, reader, { from, to }, before, states, signal))
  if (news?.from === 0 && news.to === 0) return { states, news, kind: 'nothing' }
  // what is new on the side "to" can take a partner away from any record of the other side, so then all of them are matched again
  const onlyNew = news !== null && news.to === 0
  // those of the last moment of then are read once more, because others of the same moment could have come after them
  const fromRows = onlyNew ? news.from + before!.from.newest!.rows : fromState.rows
  const free = await room()
  if (free !== null && free < memoryFor(fromRows + toState.rows)) throw new NoMatch('no_room', { rows: fromRows + toState.rows })
  await both(fitsIntoLimits(env, reader, from, fromRows, signal), fitsIntoLimits(env, reader, to, toState.rows, signal))

  const [left, right] = [new RowsForMatch(), new RowsForMatch()]
  const again = new Set<string>()
  const read = { from: 0, to: 0 }
  const says = (side: 'from' | 'to') => (rows: number) => { read[side] = rows; onStep?.({ at: 'reading', ...read, of: fromRows + toState.rows }) }
  says('from')(0)
  // when one of them fails, the other one is not read to its end
  const stop = new AbortController()
  const stopped = AbortSignal.any([signal, stop.signal])
  const reading = <T>(one: Promise<T>): Promise<T> => one.catch((error: unknown) => { stop.abort(error); throw error })
  try {
    await both(
      reading(readList(env, reader, from, left, { most, onRead: says('from'), ...(onlyNew && { since: before!.from.newest!.at, onKey: (key) => again.add(key) }) }, stopped)),
      reading(readList(env, reader, to, right, { most, onRead: says('to') }, stopped)),
    )
    onStep?.({ at: 'matching' })
    const given = { borders: bordersNow(match.borders, lessons, { isWritten: match.isSureWritten }), learned: onlyNew ? before!.learned : null, lessons, said }
    const compared = (until: AbortSignal) => matchClosed(own, { left, right, ...given }, until)
    const answer = await (made ? made.compare(gistOf(reader, given, left, right), compared, env.now, signal) : compared(signal))
    if (!answer.ok) throw answer.why === 'no_room' ? new NoMatch('no_room', { rows: fromRows + toState.rows }) : answer.why === 'too_much' ? new NoMatch('too_long', {}) : new NoMatch('broken', {})
    const { numbers, learned, pairs, answered } = answer
    return onlyNew ? { states, news, kind: 'new', again, numbers, learned: before!.learned, pairs, answered } : { states, news, kind: 'all', numbers, learned, pairs, answered }
  } finally {
    left.forget()
    right.forget()
  }
}

/** A digest of everything that goes into a match, with each letter of both lists. Nobody can read a record out of it. */
function gistOf({ orgId }: Reader, given: object, left: RowsForMatch, right: RowsForMatch): string {
  const hash = createHash('sha256').update(JSON.stringify([orgId, left.count, right.count, given]))
  for (const { pieces } of [left, right]) { hash.update('\0'); for (const piece of pieces) hash.update(piece) }
  return hash.digest('hex')
}

/** Both end before anything is thrown, so that no question goes on that nobody waits for. */
async function both<A, B>(one: Promise<A>, other: Promise<B>): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled([one, other])
  // what stopped the other one is the reason, and not that it was stopped
  const failed = [a, b].filter((it) => it.status === 'rejected').map(({ reason }) => reason as unknown)
  if (failed.length > 0) throw failed.find((reason) => reason instanceof NoMatch) ?? failed[0]
  return [(a as PromiseFulfilledResult<A>).value, (b as PromiseFulfilledResult<B>).value]
}

/** How many records are new or changed on each side since then. Null: nobody can say, so all of them are read. */
async function whatIsNew(env: DataEnv, reader: Reader, open: { from: OpenList; to: OpenList }, before: Before, now: { from: ListState; to: ListState }, signal: AbortSignal): Promise<{ from: number; to: number } | null> {
  const [from, to] = await both(newIn(env, reader, open.from, before.from, now.from, signal), newIn(env, reader, open.to, before.to, now.to, signal))
  return from === null || to === null ? null : { from, to }
}
async function newIn(env: DataEnv, reader: Reader, open: OpenList, before: ListState, now: ListState, signal: AbortSignal): Promise<number | null> {
  if (before.newest === null || now.newest === null) return null
  const isSameTime = now.newest.at === before.newest.at
  // nothing came, went or changed
  if (isSameTime && now.rows === before.rows && now.newest.rows === before.newest.rows) return 0
  const changed = isSameTime ? now.newest.rows - before.newest.rows : await countChanged(env, reader, open, before.newest.at, 'later', signal)
  // fewer records than before, or more that came than changed: the time of a change does not say everything here
  return changed === null || changed < 0 || now.rows < before.rows || now.rows - before.rows > changed ? null : Math.max(1, changed)
}

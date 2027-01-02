/**
 * ONE-3 (#2443): the work on matches that nobody waits for (docs/agents/matching.md).
 *
 * - `company_map.match_due`, once a minute, orders the match of each night, once, hands on what waits for another try, and what a worker that was stopped has left behind.
 * - `company_map.match` does one of them, with the rights that its person has now. What came out, the pairs that are kept and the end of the run are written in one
 *   transaction, and only by the worker that still holds the run: so nothing is done twice and nothing is lost, wherever a program is stopped.
 *
 * Pairs are kept only where a person switched it on, and made with the rights of that person. When they may not ask both sources any more, or the match does not count in the map
 * any more, the pairs go at once, and the page says why.
 */
import { createHash, randomUUID } from 'node:crypto'
import { type AnsweredPair, asksAgain, bordersNow, type Learned, type Lessons, type MatchedPair, resorted, untaught } from '@nexgile/data-across/match'
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { factsOf } from '../../data-connections/rows-of-person.ts'
import { connectionFor } from '../../data-connections/store.ts'
import { type AnswerOfPair, answersOf, type Asks, saidOf, setAsks, withAnswers } from './answers.ts'
import { closedFor, type Reader } from './lists.ts'
import { madePairs } from './made.ts'
import { dropPairs, type KeptPair, keptPairs, putPairs } from './pairs.ts'
import { digestOf, listsOf } from './resolve.ts'
import { type MatchOf, type Ran, type RunOptions, runMatch, type Step } from './run.ts'
import * as store from './store.ts'
import { isForLater, NoMatch } from './why.ts'

export const MATCH_JOB = 'company_map.match'
export const MATCH_DUE_JOB = 'company_map.match_due'
/** A worker says so often that it is still at it. Another one takes the run when it was silent for so long. */
const SEEN_EVERY_MS = 10_000
const HELD_MS = 60_000
/** A match that ended its program so often is not tried again. */
const MOST_TRIES = 5
/** At night a source that is away is asked again after so many minutes, until the morning. */
const PAUSES_MIN = [5, 10, 20, 40, 60] as const
const NIGHT_MS = 6 * 3600_000
/** So often everything is read again, also when each side says what is new: a record that is gone says nothing. */
export const FULL_AGAIN_MS = 7 * 86_400_000
export const RUNS_KEPT_MS = 90 * 86_400_000
const IN_A_LOOK = 200

/** What the map says about a match, for somebody: dev200's store of CMP-1 behind it. */
export interface MatchEntries {
  /** `counts`: the text that somebody approved. `now`: the newest one. Null: there is none, or this person may not see it. Throws `NoMatch` when it does not fit the map any more. */
  find(tx: OrgTx, reader: Reader, entryId: string, which: 'counts' | 'now'): Promise<{ title: string; match: MatchOf } | null>
}
export interface MatchEnv extends DataEnv {
  entries: MatchEntries
  matchesOn: (orgId: string) => boolean
  /** For tests: another closed process, another machine. */
  matching?: Pick<RunOptions, 'own' | 'room'>
  heldMs?: number
  matchSeenEveryMs?: number
}

const enqueue = (env: Pick<MatchEnv, 'queue'>, tx: OrgTx, runId: string, at: Date) =>
  env.queue.enqueue({ kind: MATCH_JOB, orgId: tx.orgId, payload: { runId }, dedupeKey: `${MATCH_JOB}:${runId}:${Math.floor(at.getTime() / 60_000)}` }, tx)

/** What somebody may do now, or null when they may ask no database at all. */
export async function readerNow(tx: OrgTx, userId: string): Promise<Reader | null> {
  const standing = await memberNow(tx, userId)
  return standing !== null && memberAllows(standing, 'data.ask') ? { orgId: tx.orgId, userId, manages: memberAllows(standing, 'data.manage'), isProgram: true } : null
}

/** Orders a match, or gives the one that is on its way already. */
export async function orderMatch(env: MatchEnv, tx: OrgTx, order: Omit<store.NewRun, 'at' | 'gist'>): Promise<store.RunRow> {
  const at = new Date(env.now())
  const id = await store.insertRun(tx, { ...order, gist: digestOf(order.match), at })
  if (id === null) return (await store.waitingRunOf(tx, order.entryId)) ?? orderMatch(env, tx, order)
  await enqueue(env, tx, id, at)
  return (await store.runById(tx, id))!
}

// ── one match ────────────────────────────────────────────────────────────────

interface Taken {
  run: store.RunRow
  reader: Reader
  match: MatchOf
  keep: store.KeepRow | null
  /** What people said about these lists, and what it taught: it holds also in a match whose pairs nobody keeps. */
  answers: AnswerOfPair[]
  lessons: Lessons | null
  holder: string
}
type Nothing = { ends: 'no_right' | 'no_entry' | 'lost' | NoMatch; run: store.RunRow; holder: string }

/** For one worker. Null: there is nothing to do any more, or another one has it. */
async function take(env: MatchEnv, orgId: string, runId: string): Promise<Taken | Nothing | null> {
  return env.db.withOrg(orgId, async (tx) => {
    const run = await store.runById(tx, runId, { lock: true })
    const at = new Date(env.now())
    if (!run || run.state !== 'waiting' || run.nextTryAt! > at || (run.heldUntil !== null && run.heldUntil > at)) return null
    const holder = `match:${randomUUID()}`
    await store.holdRun(tx, runId, holder, new Date(at.getTime() + (env.heldMs ?? HELD_MS)), at)
    const nothing = (ends: Nothing['ends']): Nothing => ({ ends, run, holder })
    if (run.tries >= MOST_TRIES && run.heldBy !== null) return nothing('lost')
    const reader = run.person.id === null ? null : await readerNow(tx, run.person.id)
    if (!reader) return nothing('no_right')
    try {
      // the text that was ordered, whatever somebody has written or approved since. At night only one that counts
      for (const which of run.why === 'night' ? (['counts'] as const) : (['counts', 'now'] as const)) {
        const found = await env.entries.find(tx, reader, run.entryId, which)
        if (!found || digestOf(found.match) !== run.gist) continue
        const closed = await closedList(tx, reader, found.match)
        if (closed?.reason === 'some_rows') return nothing(closed)
        const known = await store.keepOf(tx, run.entryId)
        const keep = which === 'counts' && known?.paused === null ? known : null
        return { run, reader, match: found.match, keep, answers: await answersOf(env, tx, run.entryId, listsOf(found.match)), lessons: known?.lessons ?? null, holder }
      }
    } catch (error) {
      if (error instanceof NoMatch) return nothing(error)
      throw error
    }
    return nothing('no_entry')
  }, { name: 'company_map.match_take' })
}

/** `waiting`: it is tried again later, or another worker goes on. */
export async function workOnMatch(env: MatchEnv, orgId: string, runId: string, signal: AbortSignal): Promise<'nothing' | store.RunState> {
  const taken = await take(env, orgId, runId)
  if (!taken) return 'nothing'
  if ('ends' in taken) return env.db.withOrg(orgId, (tx) => end(env, tx, taken, taken.ends), { name: 'company_map.match_end' })
  const { run, reader, match, keep, answers, lessons, holder } = taken
  const stop = new AbortController()
  let step: Step | null = null
  const seen = setInterval(() => {
    env.db.withOrg(orgId, (tx) => store.goesOn(tx, runId, holder, new Date(env.now() + (env.heldMs ?? HELD_MS)), step), { name: 'company_map.match_seen' })
      .then((goesOn) => { if (!goesOn) stop.abort(new Error('Another worker has this match, or somebody stopped it.')) })
      // the database of the platform is away for a moment: the match goes on
      .catch(() => undefined)
  }, env.matchSeenEveryMs ?? SEEN_EVERY_MS)
  let outcome: Ran | NoMatch
  try {
    const mayBeNews = run.why === 'night' && keep !== null && keep.gist === run.gist && keep.fullAt !== null && env.now() - keep.fullAt.getTime() < FULL_AGAIN_MS
    outcome = await runMatch(env, reader, match, { ...env.matching, isKept: keep !== null, before: mayBeNews ? keep.before : null, said: saidOf(answers), lessons, onStep: (now) => { step = now } }, AbortSignal.any([signal, stop.signal]))
  } catch (error) {
    // the program is being stopped, or the run is not ours any more: whoever finds it goes on
    if (signal.aborted) throw error
    // the database of the platform is away for a moment: with the one that holds the match gone quiet, it is taken again like one whose program was stopped
    if (stop.signal.aborted || isDbUnavailable(error)) return 'waiting'
    if (!(error instanceof NoMatch)) {
      env.log.error('A match of the company map failed', { event: MATCH_JOB, run_id: runId, err: error instanceof Error ? error : new Error(String(error)) })
      outcome = new NoMatch('broken', {})
    } else outcome = error
  } finally {
    clearInterval(seen)
  }
  return env.db.withOrg(orgId, (tx) => end(env, tx, taken, outcome), { name: 'company_map.match_end' })
}

/** What became of it, and what is kept, in one transaction. */
async function end(env: MatchEnv, tx: OrgTx, { run: before, holder, ...taken }: Taken | Nothing, outcome: Ran | Nothing['ends']): Promise<'nothing' | store.RunState> {
  const at = new Date(env.now())
  // the kept pairs first, as whoever switches them on or off does
  const keep = await store.keepOf(tx, before.entryId, { lock: true })
  const run = await store.runById(tx, before.id, { lock: true })
  if (!run || run.state !== 'waiting' || run.heldBy !== holder) return 'nothing'
  const fails = async (reason: store.RunRow['reason'], details: object, state: 'failed' | 'stopped' = 'failed'): Promise<store.RunState> => {
    await store.runEnds(tx, run.id, { state, reason, details }, at)
    return state
  }
  /** The night of a person who may not ask any more, or of a match that nobody approved any more. */
  const stopsKeeping = async (why: 'no_right' | 'entry') => {
    if (run.why !== 'night' || !keep || keep.person.id !== run.person.id) return
    await dropPairs(tx, run.entryId)
    await store.pauseKeep(tx, run.entryId, why)
    await env.audit.record({ action: 'company_map.match_forgotten', orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'company_map_entry', id: run.entryId }, outcome: 'success', details: { person: keep.person.id, why } }, tx)
  }
  if (outcome === 'lost') return fails('lost', {})
  if (outcome === 'no_right') {
    await stopsKeeping('no_right')
    return fails('no_right', {})
  }
  if (outcome === 'no_entry') {
    await stopsKeeping('entry')
    return fails('no_entry', {}, 'stopped')
  }
  if (outcome instanceof NoMatch) {
    const next = new Date(at.getTime() + PAUSES_MIN[Math.min(run.tries, PAUSES_MIN.length) - 1]! * 60_000)
    if (isForLater(outcome.reason) && run.why === 'night' && next.getTime() < run.createdAt.getTime() + NIGHT_MS) {
      await store.runWaits(tx, run.id, { next, reason: outcome.reason, details: outcome.details })
      return 'waiting'
    }
    if (outcome.reason === 'no_source' || outcome.reason === 'some_rows' || outcome.reason === 'no_object') await stopsKeeping('no_right')
    return fails(outcome.reason, outcome.details)
  }

  const { match } = taken as Taken
  // somebody switched it off or on meanwhile, or approved another text: then these are numbers, and no pair is kept
  const isKept = keep !== null && keep.paused === null && (taken as Taken).keep !== null && keep.since.getTime() === (taken as Taken).keep!.since.getTime()
  const old = isKept && keep.gist === run.gist && keep.matchedAt !== null ? await keptPairs(env, tx, run.entryId) : []
  if (outcome.kind === 'nothing') {
    await store.keepFound(tx, run.entryId, { gist: run.gist, match, before: { ...keep!.before!, ...outcome.states }, numbers: keep!.numbers!, at })
    await store.runEnds(tx, run.id, { state: 'done', kind: 'nothing', numbers: keep!.numbers!, news: { from: 0, to: 0, gone: 0 } }, at)
    return 'done'
  }
  // a match of new records alone goes on with the pairs of before. When they are not there any more, everything has to be read
  if (outcome.kind === 'new' && (!isKept || keep.gist !== run.gist || keep.matchedAt?.getTime() !== (taken as Taken).keep!.matchedAt?.getTime())) {
    await store.runWaits(tx, run.id, { next: at, reason: null, details: {} })
    await enqueue(env, tx, run.id, new Date(at.getTime() + 60_000))
    return 'waiting'
  }
  const isOfMatch = (left: string): boolean => outcome.kind === 'all' || outcome.again.has(left)
  const { pairs, isNews }: { pairs: MatchedPair[]; isNews: boolean } = isKept ? await asPeopleSay(env, tx, { ...(taken as Taken), run }, keep, outcome, old, isOfMatch) : { pairs: outcome.pairs, isNews: false }
  const now = new Map(pairs.map((pair) => [pair.left, pair]))
  const gone = old.filter((pair) => now.get(pair.left)?.right !== pair.right).length
  const same = pairs.filter(({ result }) => result === 'same').length
  const { ms, without } = outcome.numbers
  const numbers: store.Numbers = outcome.kind === 'all'
    ? { lefts: outcome.numbers.lefts, rights: outcome.numbers.rights, without, same, look: pairs.length - same, none: Math.max(0, outcome.numbers.lefts - pairs.length), ms }
    : { lefts: outcome.states.from.rows - keep!.numbers!.without.lefts, rights: keep!.numbers!.rights, without: keep!.numbers!.without, same, look: pairs.length - same, none: Math.max(0, outcome.states.from.rows - keep!.numbers!.without.lefts - pairs.length), ms }
  if (isKept) {
    await putPairs(env, tx, run.entryId, pairs as KeptPair[])
    await store.keepFound(tx, run.entryId, { gist: run.gist, match, before: { ...outcome.states, learned: outcome.learned }, numbers, at, ...(outcome.kind === 'all' && { readAll: isNews ? null : at }) })
  }
  await store.runEnds(tx, run.id, { state: 'done', kind: outcome.kind, numbers, news: isKept && old.length > 0 ? { from: outcome.news?.from ?? null, to: outcome.news?.to ?? null, gone } : null }, at)
  return 'done'
}

/**
 * The pairs of a match that is over, as people see them (ONE-4): what somebody has answered or taken back while it was on its way counts too, and what was learned meanwhile. When the
 * records speak against an answer now, it is written down that somebody has to be asked once more; until then the answer holds. `isNews`: since the match began somebody said that two records
 * are two things, or took an answer back. Each of them may have another partner, which only the next match finds.
 */
async function asPeopleSay(env: MatchEnv, tx: OrgTx, { run, match, answers: given, lessons }: Taken, keep: store.KeepRow, outcome: { pairs: MatchedPair[]; answered: AnsweredPair[]; learned: Learned }, old: readonly KeptPair[], isOfMatch: (left: string) => boolean): Promise<{ pairs: KeptPair[]; isNews: boolean }> {
  const now = await answersOf(env, tx, run.entryId, listsOf(match))
  const alone = <P extends { sure: number; pattern: number }>(pair: P): P => ({ ...pair, sure: untaught(pair.sure, pair.pattern, lessons) })
  const isTaughtSince = keep.lessons !== null && JSON.stringify(keep.lessons) !== JSON.stringify(lessons)
  const found = isTaughtSince ? resorted(outcome.pairs.map(alone), outcome.learned, keep.lessons!, bordersNow(match.borders, keep.lessons, { isWritten: match.isSureWritten })) : outcome.pairs
  const pairs = withAnswers([...old.filter(({ left }) => !isOfMatch(left)), ...found], { given: saidOf(given), answered: outcome.answered, now, isOfMatch, old })

  const byItself = new Map(outcome.answered.map((pair) => [JSON.stringify([pair.left, pair.right]), pair]))
  const asks: Array<{ id: string; asks: Asks | null }> = []
  for (const answer of now) {
    const own = byItself.get(JSON.stringify([answer.left, answer.right]))
    if (!own) continue
    const next: Asks | null = asksAgain(answer.said, answer, own) ? { sure: alone(own).sure, pattern: own.pattern, result: own.result } : null
    if (next !== null || answer.asks !== null) asks.push({ id: answer.id, asks: next })
  }
  await setAsks(tx, asks)
  const [began, holds] = [new Set(given.map(({ id }) => id)), new Set(now.map(({ id }) => id))]
  return { pairs, isNews: isTaughtSince || now.some(({ id, said }) => said === 'other' && !began.has(id)) || given.some(({ id }) => !holds.has(id)) }
}

// ── the pairs for a question ─────────────────────────────────────────────────

export interface PairsNow {
  pairs: readonly MatchedPair[]
  /** When the pairs were found, for those that were there already. Null: now. */
  at: Date | null
}
/**
 * The pairs of a match for somebody who asks now: the kept ones, those that were made for them a moment ago (`made.ts`), or made anew. Null: one of the two sources is not open for this person, and
 * they hear of no pair, also not how many there are. Whoever gets only some rows of a list (ACR-5) gets no kept pair either, because it can name a record that they may not see: theirs are made of
 * the rows that they may see. Throws `NoMatch`.
 */
export async function pairsFor(env: DataEnv & Pick<MatchEnv, 'matching'>, reader: Reader, entryId: string, match: MatchOf, signal: AbortSignal, onStep?: (step: Step) => void): Promise<PairsNow | null> {
  const kept = await env.db.withOrg(reader.orgId, async (tx): Promise<'closed' | PairsNow | { given: Required<Pick<RunOptions, 'said' | 'lessons'>>; key: string | null }> => {
    const closed = await closedList(tx, reader, match)
    if (closed?.reason === 'no_source') return 'closed'
    const keep = await store.keepOf(tx, entryId)
    if (!closed && keep && keep.paused === null && keep.matchedAt !== null && keep.gist === digestOf(match)) {
      return { pairs: (await keptPairs(env, tx, entryId)).map(({ left, right, sure, result, pattern, others }) => ({ left, right, sure, result, pattern, others })), at: keep.matchedAt }
    }
    // what people said holds here too. Of a record that this person does not see, the match says nothing
    const given = { said: saidOf(await answersOf(env, tx, entryId, listsOf(match))), lessons: keep?.lessons ?? null }
    // another database behind a connection, or other rows of it for this person, and the pairs are others. Of an account of their own nobody knows what it may see since a moment ago
    const sides = await Promise.all([match.from, match.to].map(async ({ connectionId }) => connectionFor(tx, connectionId, reader)))
    const who = closed ? (await factsOf(tx, [reader.userId])).get(reader.userId) : null
    const key = JSON.stringify([reader.orgId, reader.userId, entryId, digestOf(match), sides.map((row) => [row?.version, row?.placeVersion]), who, given])
    return { given, key: sides.some((row) => row?.rowRules.by === 'own_account') ? null : createHash('sha256').update(key).digest('hex') }
  }, { name: 'company_map.match_pairs_for' })
  if (kept === 'closed') return null
  if ('pairs' in kept) return kept
  const made = madePairs(env.db)
  const before = kept.key === null ? null : made.find(kept.key, env.now())
  if (before) return { pairs: before.pairs, at: new Date(before.at) }
  const ran = await runMatch(env, reader, match, { ...env.matching, ...kept.given, isKept: false, onStep, ...(kept.key !== null && { made }) }, signal)
  if (ran.kind === 'nothing') return null
  if (kept.key !== null) made.put(kept.key, ran.pairs, env.now())
  return { pairs: ran.pairs, at: null }
}
/**
 * The first list of a match that somebody may not know as a whole at this moment: its source is not open for them, or they get only some of its rows (ACR-5). Null: both are theirs. The numbers
 * and the pairs of a match are about all of its records, so they are for nobody else.
 */
export async function closedList(tx: OrgTx, reader: Reader, { from, to }: Pick<MatchOf, 'from' | 'to'>): Promise<NoMatch<'no_source' | 'some_rows'> | null> {
  for (const { connectionId, table, title } of [from, to]) {
    const why = await closedFor(tx, reader, { connectionId, table })
    if (why) return new NoMatch(why, { list: title })
  }
  return null
}
export const seesBoth = async (tx: OrgTx, reader: Reader, match: Pick<MatchOf, 'from' | 'to'>): Promise<boolean> => (await closedList(tx, reader, match)) === null
/** The same for a match of before, of which only its two sources are known. */
export const seesAllOf = async (tx: OrgTx, reader: Reader, connectionIds: readonly string[]): Promise<boolean> => {
  for (const connectionId of connectionIds) if ((await closedFor(tx, reader, { connectionId, table: null })) !== null) return false
  return true
}

// ── by the clock ─────────────────────────────────────────────────────────────

/** Orders what is due this night, and hands on what waits. */
export async function lookForMatches(env: MatchEnv): Promise<{ due: number; again: number; dropped: number }> {
  const at = new Date(env.now())
  const found = await env.db.system('company_map.match_due', async (tx) => {
    const on = (await store.organisationsWithMatches(tx)).filter((orgId) => env.isOn(orgId) && env.matchesOn(orgId))
    const before = new Date(at.getTime() - RUNS_KEPT_MS)
    const dropped = (await store.dropOldRuns(tx, before, 5_000)) + (await store.dropLeftAnswers(tx, before, 5_000))
    return on.length === 0 ? { due: [], waiting: [], dropped } : { due: await store.dueKeeps(tx, on, at, IN_A_LOOK), waiting: await store.waitingRuns(tx, on, at, IN_A_LOOK), dropped }
  }, { name: 'company_map.match_clock' })
  let due = 0
  for (const { orgId, id, isGone } of found.due) {
    await env.db.withOrg(orgId, async (tx) => {
      const keep = await store.keepOf(tx, id, { lock: true })
      // another worker was here first, or somebody has just changed it
      if (!keep || keep.nextAt === null || (keep.nextAt > at && !isGone)) return
      await store.setNext(tx, id, await store.nextNight(tx, id, at))
      if (await orderNight(env, tx, keep, at)) due += 1
    }, { name: 'company_map.match_night' })
  }
  for (const { orgId, id } of found.waiting) await env.db.withOrg(orgId, (tx) => enqueue(env, tx, id, at), { name: 'company_map.match_again' })
  return { due, again: found.waiting.length, dropped: found.dropped }
}

async function orderNight(env: MatchEnv, tx: OrgTx, keep: store.KeepRow, at: Date): Promise<boolean> {
  const reader = await readerNow(tx, keep.person.id)
  let found: { match: MatchOf } | null = null
  try {
    found = reader && (await env.entries.find(tx, reader, keep.entryId, 'counts'))
  } catch (error) {
    if (!(error instanceof NoMatch)) throw error
  }
  // without the right, or without a match that counts, it is ordered as the one of before: the run says why it ends, and the pairs go
  const match = found?.match ?? { from: { connectionId: keep.from }, to: { connectionId: keep.to } }
  const id = await store.insertRun(tx, { entryId: keep.entryId, match: match as MatchOf, gist: found ? digestOf(found.match) : keep.gist, why: 'night', personId: keep.person.id, at })
  if (id !== null) await enqueue(env, tx, id, at)
  return id !== null
}

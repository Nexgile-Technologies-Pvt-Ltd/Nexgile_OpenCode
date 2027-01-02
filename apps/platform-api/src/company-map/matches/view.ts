/**
 * ONE-3 (#2443): a match as a person sees it on the page of the map, and what they do there: make it now, stop it, keep its pairs or forget them (docs/agents/matching.md). Each function
 * runs in the transaction of who calls it. What somebody may not see of the map is not there for them, and without both sources they hear of no number and no pair.
 */
import { bordersNow, outcomesOf } from '@nexgile/data-across/match'
import type { OrgTx } from '@nexgile/db'
import { MAP_MATCH_LIMITS as L, type MapMatch, type MapMatchAnswered, type MapMatchAnswers, type MapMatchLook, type MapMatchPairs, type MapMatchRun, type MapMatchWhy } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { answersLeft, answersPage, dropAnswers } from './answers.ts'
import { answersView, type Audit, conflict, decidePair, type Kept, keptMatch, nextPairs, takeBack } from './deciding.ts'
import type { Reader } from './lists.ts'
import { answerView, keysOf, lookAt, placeIn } from './looking.ts'
import { keptPage } from './pairs.ts'
import { digestOf, listsOf } from './resolve.ts'
import type { MatchOf } from './run.ts'
import * as store from './store.ts'
import { closedList, type MatchEnv, orderMatch, seesAllOf, seesBoth } from './work.ts'
import { NoMatch } from './why.ts'

/** Who looks: what they may ask, and what they may do in the map. */
export interface Viewer {
  reader: Reader
  write: boolean
  approve: boolean
}

const iso = (at: Date | null): string | null => at?.toISOString() ?? null
const personOf = (person: { id: string | null; name: string | null }) => (person.id === null ? null : { id: person.id, name: person.name })

/** The newest text of a match that somebody sees, the approved one that is in use, and what keeps the newest one from being made, which is also a source that is closed for them. */
type Found = { counts: MatchOf | null } & ({ match: MatchOf; why: null } | { match: null; why: NoMatch })
/** Throws 404 when there is none for them. */
async function look(env: MatchEnv, tx: OrgTx, { reader }: Viewer, entryId: string): Promise<Found> {
  const find = async (which: 'counts' | 'now'): Promise<MatchOf | NoMatch | null> => {
    try {
      return (await env.entries.find(tx, reader, entryId, which))?.match ?? null
    } catch (error) {
      if (error instanceof NoMatch) return error
      throw error
    }
  }
  const [counts, now] = [await find('counts'), await find('now')]
  const newest = now ?? counts
  if (newest === null) throw new ApiError('not_found')
  const why = newest instanceof NoMatch ? newest : await closedList(tx, reader, newest)
  const inUse = { counts: counts instanceof NoMatch ? null : counts }
  return why ? { ...inUse, match: null, why } : { ...inUse, match: newest as MatchOf, why: null }
}

const whyOf = (reason: store.RunRow['reason'], details: store.RunRow['details']): MapMatchWhy | null => (reason === null ? null : { reason, details: details ?? {} })
const runView = (run: store.RunRow, gist: string | null): MapMatchRun => ({
  id: run.id, state: run.state, by: run.why, person: personOf(run.person), isOfNow: run.gist === gist, step: run.step, kind: run.kind, numbers: run.numbers, news: run.news, why: whyOf(run.reason, run.details),
  at: run.createdAt.toISOString(), endedAt: iso(run.endedAt), nextAt: iso(run.nextTryAt),
})

export async function matchView(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string): Promise<MapMatch> {
  const { match, counts, why } = await look(env, tx, viewer, entryId)
  // without both of its sources nobody hears that there are numbers, or that somebody keeps pairs. An older match can have asked others than this one
  const seen = new Map<string, Promise<boolean>>()
  const isOpen = async ({ from, to, gist }: { from: string; to: string; gist: string }): Promise<boolean> => {
    if (!seen.has(gist)) {
      const known = [match, counts].find((one) => one !== null && digestOf(one) === gist)
      seen.set(gist, known ? seesBoth(tx, viewer.reader, known) : seesAllOf(tx, viewer.reader, [from, to]))
    }
    return seen.get(gist)!
  }
  const runs: MapMatchRun[] = []
  for (const run of await store.runsOf(tx, entryId, L.runs)) if (await isOpen(run)) runs.push(runView(run, match && digestOf(match)))
  const keep = await store.keepOf(tx, entryId)
  const kept = keep && (await isOpen(keep)) ? keep : null
  const known = match ?? counts
  // also when nobody keeps the pairs any more: answers hold in every match of these lists, until somebody has them forgotten
  const said = known && (await answersLeft(tx, entryId)).some(({ lists }) => lists === listsOf(known)) && (await seesBoth(tx, viewer.reader, known)) ? await answersView(tx, { entryId, match: known, lists: listsOf(known), keep: kept }) : null
  const isKept = kept !== null && kept.matchedAt !== null && counts !== null && kept.gist === digestOf(counts)
  return {
    entryId, borders: match && bordersIn(match, kept), answers: said, counts: counts !== null, why: why && { reason: why.reason, details: why.details }, runs,
    kept: kept && { person: { id: kept.person.id, name: kept.person.name }, since: kept.since.toISOString(), paused: kept.paused, matchedAt: iso(kept.matchedAt), nextAt: iso(kept.nextAt), numbers: kept.numbers },
    may: { run: viewer.write && why === null, keep: viewer.approve && (kept !== null || said !== null || (counts !== null && why === null)), decide: viewer.approve && why === null && isKept },
  }
}

const bordersIn = (match: MatchOf, keep: store.KeepRow | null) => {
  const { sure, look } = bordersNow(match.borders, keep?.lessons ?? null, { isWritten: match.isSureWritten })
  return { sure, look }
}

/** Of a match that this person may make: both sources are open for them, and everything that it names is there. */
async function ready(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string): Promise<{ match: MatchOf; counts: MatchOf | null }> {
  const { match, counts, why } = await look(env, tx, viewer, entryId)
  if (why) throw conflict('no_match', why.message, { why: why.reason })
  return { match, counts }
}

/** Makes it now. Is it on its way already, that one goes on. One that waits for another try, or for an older text, makes room. */
export async function startMatch(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, audit: Audit): Promise<void> {
  const { match } = await ready(env, tx, viewer, entryId)
  await order(env, tx, viewer, entryId, match, audit, (waiting) => waiting.gist === digestOf(match) && (waiting.heldBy !== null || waiting.nextTryAt!.getTime() <= env.now()))
}
async function order(env: MatchEnv, tx: OrgTx, { reader }: Viewer, entryId: string, match: MatchOf, audit: Audit, goesOn: (waiting: store.RunRow) => boolean): Promise<void> {
  const waiting = await store.waitingRunOf(tx, entryId)
  if (waiting && goesOn(waiting)) return
  if (waiting) await store.runEnds(tx, waiting.id, { state: 'stopped', reason: 'stopped', details: {} }, new Date(env.now()))
  const run = await orderMatch(env, tx, { entryId, match, why: 'person', personId: reader.userId })
  await env.audit.record({ action: 'company_map.match_started', orgId: tx.orgId, actor: { type: 'user', id: reader.userId }, target: { type: 'company_map_entry', id: entryId }, outcome: 'success', details: { run: run.id }, ...audit }, tx)
}

/** Ends the one on its way. Another one that began since is left alone. */
export async function stopMatch(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, runId: string): Promise<void> {
  await ready(env, tx, viewer, entryId)
  const run = await store.runById(tx, runId, { lock: true })
  if (run?.entryId === entryId && run.state === 'waiting') await store.runEnds(tx, run.id, { state: 'stopped', reason: 'stopped', details: {} }, new Date(env.now()))
}

/**
 * Keeps the pairs of this match from now on, with the rights of this person, and finds them at once. They are kept already: nothing changes, unless they wait because somebody lost
 * their right. `keep` false: every pair is forgotten in this moment, and every answer that somebody gave about one.
 */
export async function keepMatch(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, keep: boolean, audit: Audit): Promise<void> {
  const { reader } = viewer
  const { counts } = keep ? await ready(env, tx, viewer, entryId) : await look(env, tx, viewer, entryId)
  const was = await store.keepOf(tx, entryId, { lock: true })
  const actor = { type: 'user', id: reader.userId } as const
  const target = { type: 'company_map_entry', id: entryId } as const
  if (!keep) {
    // also when the match does not fit the map any more. Whoever may not ask both sources hears of no pair, and forgets none
    if (was && !(await (counts && digestOf(counts) === was.gist ? seesBoth(tx, reader, counts) : seesAllOf(tx, reader, [was.from, was.to])))) return
    for (const { from, to, lists } of await answersLeft(tx, entryId)) if (!(await (counts && listsOf(counts) === lists ? seesBoth(tx, reader, counts) : seesAllOf(tx, reader, [from, to])))) return
    const answers = await dropAnswers(tx, entryId)
    if (was) await store.dropKeep(tx, entryId)
    if (!was && answers === 0) return
    await env.audit.record({ action: 'company_map.match_forgotten', orgId: tx.orgId, actor, target, outcome: 'success', details: { person: was?.person.id ?? null, why: 'person', ...(answers > 0 && { answers }) }, ...audit }, tx)
    return
  }
  if (!counts || !(await seesBoth(tx, reader, counts))) throw conflict('not_approved', 'Nobody has approved this match yet. Its pairs can be kept as soon as somebody did.')
  if (was && was.paused === null) return
  const at = new Date(env.now())
  await store.putKeep(tx, { entryId, match: counts, gist: digestOf(counts), personId: reader.userId, at, nextAt: await store.nextNight(tx, entryId, at) })
  await env.audit.record({ action: 'company_map.match_kept', orgId: tx.orgId, actor, target, outcome: 'success', details: { from: counts.from.connectionId, to: counts.to.connectionId }, ...audit }, tx)
  // one that a worker has already began before, and would only count
  await order(env, tx, viewer, entryId, counts, audit, (waiting) => waiting.gist === digestOf(counts) && waiting.heldBy === null && waiting.person.id === reader.userId && waiting.nextTryAt!.getTime() <= at.getTime())
}

/** The kept pairs, a page of them, with what agrees and what does not. */
async function keptFor(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, { lock = false } = {}): Promise<Kept> {
  const { counts } = await ready(env, tx, viewer, entryId)
  return keptMatch(tx, viewer.reader, entryId, counts, { lock })
}
export async function pairsView(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, { result, after }: { result: 'same' | 'look'; after: number }): Promise<MapMatchPairs> {
  const kept = await keptFor(env, tx, viewer, entryId)
  const { pairs, total } = await keptPage(env, tx, entryId, { result, after, limit: L.pairs })
  return {
    pairs: pairs.map((pair) => ({ ...keysOf(kept, pair), result: pair.result, sure: pair.sure, outcomes: outcomesOf(pair.pattern), isSaid: pair.answer !== null })),
    next: after + pairs.length < total ? after + pairs.length : null, total, at: kept.keep.matchedAt.toISOString(),
  }
}

// ── what people say about them (ONE-4) ───────────────────────────────────────

type Pair = { from: string[]; to: string[] }

/** The next ones to look at, with their records. It opens its own transaction, which is over before a source is asked. */
export async function lookView(env: MatchEnv, viewer: Viewer, entryId: string, { has, later }: { has: readonly Pair[]; later: boolean }, signal: AbortSignal): Promise<MapMatchLook> {
  const { kept, next } = await env.db.withOrg(viewer.reader.orgId, async (tx) => {
    const kept = await keptFor(env, tx, viewer, entryId)
    return { kept, next: await nextPairs(env, tx, kept, { has: has.flatMap((pair) => placeIn(kept.match, pair) ?? []), withLater: later }) }
  }, { name: 'company_map.match_look' })
  return lookAt(env, viewer, kept, next, signal)
}
export async function answerPair(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, { answer, instead, waits, ...pair }: Pair & { answer: 'same' | 'other' | 'later'; instead: string | null; waits: readonly Pair[] }, audit: Audit): Promise<MapMatchAnswered> {
  const kept = await keptFor(env, tx, viewer, entryId, { lock: true })
  const place = placeIn(kept.match, pair)
  if (!place) throw conflict('gone', 'This pair is not there any more: the lists have another key now.')
  return decidePair(env, tx, kept, viewer.reader.userId, { ...place, answer, instead, waits: waits.flatMap((one) => placeIn(kept.match, one) ?? []) }, audit)
}
export async function takeAnswerBack(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, id: string, audit: Audit): Promise<MapMatchAnswered> {
  return takeBack(env, tx, await keptFor(env, tx, viewer, entryId, { lock: true }), viewer.reader.userId, id, audit)
}
/** What people said, the newest first. Also while no pair is kept: an answer holds until somebody has it forgotten. */
export async function answersList(env: MatchEnv, tx: OrgTx, viewer: Viewer, entryId: string, { after }: { after: number }): Promise<MapMatchAnswers> {
  const { match: now, counts } = await ready(env, tx, viewer, entryId)
  const match = counts ?? now
  if (!(await seesBoth(tx, viewer.reader, match))) throw conflict('no_match', 'One of the two lists is not open for you.', { why: 'no_source' })
  const { answers, total } = await answersPage(env, tx, entryId, listsOf(match), { after, limit: L.pairs })
  return { answers: answers.map((answer) => answerView({ match }, answer)), next: after + answers.length < total ? after + answers.length : null, total }
}

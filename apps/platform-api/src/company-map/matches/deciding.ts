/**
 * ONE-4 (#2444): what a person does with a doubtful pair (docs/agents/matching.md): they say that the two are one thing, or two, or that they look later, and they take an answer back.
 *
 * An answer changes the kept pairs at once, in one transaction under the lock of the match, so every question after it has it already. After each `TEACHES_EVERY` answers the program works
 * out again from where on a pair is sure, and sorts the kept pairs anew: the two sources are not asked for that. Each answer stands in the audit log, without the keys.
 *
 * Who may say it: whoever approves entries of the map and may ask both lists as a whole, looked up anew for each answer.
 */
import { bordersNow, doubtOf, inOrder, resorted, taughtSure, teach, TEACHES_EVERY, untaught } from '@nexgile/data-across/match'
import type { OrgTx } from '@nexgile/db'
import { MAP_MATCH_LIMITS as L, type MapMatchAnswered } from '@nexgile/platform-client'
import type { AuditEventInput } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { type AnswerOfPair, type AnswerRow, answerById, answersOf, deleteAnswer, insertAnswer, taughtBy } from './answers.ts'
import { addPair, dropPairs, type KeptPair, keptPairs, pairOf, type PlaceOfPair, putPairs, putPiece } from './pairs.ts'
import { digestOf, listsOf } from './resolve.ts'
import type { MatchOf } from './run.ts'
import * as store from './store.ts'
import { type MatchEnv, seesBoth } from './work.ts'

export type Audit = Pick<AuditEventInput<'company_map.match_answered'>, 'ip' | 'userAgent' | 'requestId'>
export const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** A match whose pairs are kept, and which this person may ask as a whole. */
export interface Kept { entryId: string; match: MatchOf; keep: store.KeepRow & { matchedAt: Date; numbers: store.Numbers }; lists: string }
export async function keptMatch(tx: OrgTx, reader: Parameters<typeof seesBoth>[1], entryId: string, counts: MatchOf | null, { lock = false } = {}): Promise<Kept> {
  const sees = counts !== null && (await seesBoth(tx, reader, counts))
  const keep = sees ? await store.keepOf(tx, entryId, { lock }) : null
  if (!counts || !keep || keep.matchedAt === null || keep.numbers === null || keep.gist !== digestOf(counts)) throw conflict('not_kept', 'No pair of this match is kept. Keep its pairs, and they are here after the next match.')
  return { entryId, match: counts, keep: { ...keep, matchedAt: keep.matchedAt, numbers: keep.numbers }, lists: listsOf(counts) }
}

export interface Decision {
  left: string
  right: string
  answer: 'same' | 'other' | 'later'
  /** The answer that this person has seen beside the pair and wants to replace. Without it nobody overwrites what somebody else said. */
  instead: string | null
  /** What this person has before them, or has decided and not sent yet: no lesson takes it away from under their answer. */
  waits: ReadonlyArray<{ left: string; right: string }>
}

/** Under the lock of the match, which the caller holds. */
export async function decidePair(env: MatchEnv, tx: OrgTx, kept: Kept, personId: string, { left, right, answer, instead, waits }: Decision, audit: Audit): Promise<MapMatchAnswered> {
  const { entryId, match, lists } = kept
  const place = await pairOf(env, tx, entryId, left)
  const here = place?.pair.right === right ? place : null
  const before: AnswerOfPair | null | undefined = here ? (here.pair.answer === null ? null : await answerById(env, tx, entryId, here.pair.answer)) : (await answersOf(env, tx, entryId, lists, { said: 'other' })).find((one) => one.left === left && one.right === right)
  if (!before && !here) throw conflict('gone', 'This pair is not there any more: a match was made since, and it found something else.')
  if (answer === 'later') {
    if (here && !before && !here.pair.later) await change(env, tx, kept, here, { ...here.pair, later: true })
    return answered(tx, kept, before ? before.id : null)
  }
  // the same press twice, or the same answer by two people: one of them counts
  if (before && before.said === answer && before.asks === null) return answered(tx, kept, before.id)
  if (before && before.id !== instead) throw conflict('answered', 'Somebody has answered this pair meanwhile.', { answer: before.said, by: before.person.name, at: before.at.toISOString(), id: before.id })

  const at = new Date(env.now())
  const { lessons } = kept.keep
  const now = before?.asks ?? (here ? { sure: untaught(here.pair.sure, here.pair.pattern, lessons), pattern: here.pair.pattern } : { sure: before!.sure, pattern: before!.pattern })
  const was = before?.was ?? here!.pair.result
  if (before) await deleteAnswer(tx, before.id)
  const id = await insertAnswer(env, tx, { entryId, match, lists, left, right, said: answer, was, sure: now.sure, pattern: now.pattern, personId, at })
  const one: KeptPair = { left, right, sure: taughtSure(now.sure, now.pattern, lessons), pattern: now.pattern, others: here?.pair.others ?? 0, result: 'same', answer: id, later: false }
  if (here) await change(env, tx, kept, here, answer === 'same' ? one : null)
  else if (answer === 'same') {
    // it was two things until now, and the record may have got another partner
    if (place) await change(env, tx, kept, place, one)
    else await add(env, tx, kept, one)
  }
  const taught = await afterAnswer(env, tx, kept, { readsAll: answer === 'other', waits })
  await env.audit.record({
    action: 'company_map.match_answered', orgId: tx.orgId, actor: { type: 'user', id: personId }, target: { type: 'company_map_entry', id: entryId }, outcome: 'success',
    details: { answer, id, ...(before && { instead: before.id }), ...(taught && { taught: kept.keep.lessons!.sure }) }, ...audit,
  }, tx)
  return answered(tx, kept, id, taught)
}

/** The pair is again as the program sees it, and somebody can be asked about it once more. */
export async function takeBack(env: MatchEnv, tx: OrgTx, kept: Kept, personId: string, id: string, audit: Audit): Promise<MapMatchAnswered> {
  const { entryId, lists } = kept
  const answer = await answerById(env, tx, entryId, id)
  // taken back already, by this press or by somebody else: there is nothing left to do
  if (!answer || answer.lists !== lists) return answered(tx, kept, null)
  await deleteAnswer(tx, id)
  const { lessons } = kept.keep
  const place = await pairOf(env, tx, entryId, answer.left)
  // nobody is sure of it, or they would not have taken it back: so somebody looks, also where the program would be sure
  const open = (pair: KeptPair): KeptPair => ({ ...pair, result: 'look', answer: null, later: false })
  if (answer.said === 'same') {
    if (place?.pair.right === answer.right) await change(env, tx, kept, place, open(place.pair))
  } else if (!place) {
    const now = answer.asks ?? answer
    await add(env, tx, kept, open({ left: answer.left, right: answer.right, sure: taughtSure(now.sure, now.pattern, lessons), pattern: now.pattern, others: 0, result: 'look', answer: null, later: false }))
  }
  await afterAnswer(env, tx, kept, { readsAll: true, waits: [] })
  await env.audit.record({
    action: 'company_map.match_answer_back', orgId: tx.orgId, actor: { type: 'user', id: personId }, target: { type: 'company_map_entry', id: entryId }, outcome: 'success',
    details: { answer: answer.said, id, person: answer.person.id }, ...audit,
  }, tx)
  return answered(tx, kept, null)
}

// ── the kept pairs, and the numbers with them ────────────────────────────────

/** Another one in its place, or none. */
async function change(env: MatchEnv, tx: OrgTx, { entryId, keep }: Kept, { pair, piece, among }: PlaceOfPair, next: KeptPair | null): Promise<void> {
  const stays = next?.result === pair.result
  await putPiece(env, tx, entryId, piece, pair.result, among.flatMap((one) => (one !== pair ? [one] : stays ? [next!] : [])))
  if (next && !stays) await addPair(env, tx, entryId, next)
  keep.numbers = { ...keep.numbers, [pair.result]: keep.numbers[pair.result] - 1 }
  keep.numbers = next ? { ...keep.numbers, [next.result]: keep.numbers[next.result] + 1 } : { ...keep.numbers, none: keep.numbers.none + 1 }
}
async function add(env: MatchEnv, tx: OrgTx, { entryId, keep }: Kept, pair: KeptPair): Promise<void> {
  await addPair(env, tx, entryId, pair)
  keep.numbers = { ...keep.numbers, [pair.result]: keep.numbers[pair.result] + 1, none: Math.max(0, keep.numbers.none - 1) }
}

const placeOf = ({ left, right }: { left: string; right: string }): string => JSON.stringify([left, right])
/** Writes the numbers, and after enough answers works out what they teach. True: it did. */
async function afterAnswer(env: MatchEnv, tx: OrgTx, kept: Kept, { readsAll, waits }: { readsAll: boolean } & Pick<Decision, 'waits'>): Promise<boolean> {
  const { entryId, keep, match, lists } = kept
  const at = new Date(env.now())
  const answersSince = keep.answersSince + 1
  const learned = keep.before?.learned
  if (answersSince < TEACHES_EVERY || !learned) {
    kept.keep = { ...keep, answersSince, fullAt: readsAll ? null : keep.fullAt }
    await store.keepAnswered(tx, entryId, { numbers: keep.numbers, answersSince, at, readsAll })
    return false
  }
  const pairs = await keptPairs(env, tx, entryId)
  const open = pairs.flatMap((pair) => (pair.answer === null ? [{ ...pair, sure: untaught(pair.sure, pair.pattern, keep.lessons) }] : []))
  const lessons = teach(await taughtBy(tx, entryId, lists), open, learned)
  const sorted = resorted(open, learned, lessons, bordersNow(match.borders, lessons, { isWritten: match.isSureWritten })).map((pair) => ({ ...pair, later: pair.later && pair.result === 'look' }))
  const [there, waiting] = [new Set(sorted.map(placeOf)), new Set(waits.map(placeOf))]
  const stay = open.filter((pair) => waiting.has(placeOf(pair)) && !there.has(placeOf(pair))).map((pair): KeptPair => ({ ...pair, sure: taughtSure(pair.sure, pair.pattern, lessons), result: 'look' }))
  const next = [...pairs.filter(({ answer }) => answer !== null), ...sorted, ...stay]
  if (next.length > 0) await putPairs(env, tx, entryId, next)
  else await dropPairs(tx, entryId)
  const same = next.filter(({ result }) => result === 'same').length
  const numbers = { ...keep.numbers, same, look: next.length - same, none: keep.numbers.none + pairs.length - next.length }
  kept.keep = { ...keep, numbers, lessons, taughtAt: at, answersSince: 0, fullAt: null }
  // a pair that was two things before can be worth a look now, and only the records say which
  await store.keepAnswered(tx, entryId, { numbers, answersSince: 0, lessons, at, readsAll: true })
  return true
}

async function answered(tx: OrgTx, kept: Kept, id: string | null, taught = false): Promise<MapMatchAnswered> {
  const { same, look, none } = kept.keep.numbers
  return { id, taught, same, look, none, answers: await answersView(tx, kept) }
}

/** What the page says of the answers: how many, how many until the next lesson, and how many of those pairs that the program would take by itself now are right. */
export async function answersView(tx: OrgTx, kept: Pick<Kept, 'entryId' | 'match' | 'lists'> & { keep: store.KeepRow | null }): Promise<MapMatchAnswered['answers']> {
  const { entryId, keep, match, lists } = kept
  const all = await taughtBy(tx, entryId, lists)
  const learned = keep?.before?.learned
  const borders = bordersNow(match.borders, keep?.lessons ?? null, { isWritten: match.isSureWritten })
  const sure = learned ? all.filter(({ sure, pattern }) => doubtOf(pattern, taughtSure(sure, pattern, keep!.lessons), learned, borders) === null) : []
  return {
    said: all.length, until: Math.max(1, TEACHES_EVERY - (keep?.answersSince ?? 0)), taughtAt: keep?.taughtAt?.toISOString() ?? null,
    sure: sure.length, sureRight: sure.filter(({ said }) => said === 'same').length,
  }
}

// ── the next ones ────────────────────────────────────────────────────────────

export interface NextPair { left: string; right: string; result: 'same' | 'look'; sure: number; pattern: number; others: number; later: boolean; before: AnswerRow | null }
/**
 * Those at which somebody should look next, without the ones in `has`: first answers against which the records speak now, then those that teach the most. What somebody put off comes only
 * `withLater`, and then before the others. `left` (without those that were put off) and `later` count all of them, also those in `has`.
 */
export async function nextPairs(env: MatchEnv, tx: OrgTx, kept: Kept, { has, withLater }: { has: ReadonlyArray<{ left: string; right: string }>; withLater: boolean }, most = L.looks): Promise<{ pairs: NextPair[]; left: number; later: number }> {
  const { entryId, lists, keep } = kept
  const places = new Set(has.map(placeOf))
  const isNew = (pair: { left: string; right: string }): boolean => !places.has(placeOf(pair))
  const again = await answersOf(env, tx, entryId, lists, { asks: true })
  const open = (await keptPairs(env, tx, entryId)).filter((pair) => pair.answer === null)
  const first = again.filter(isNew).slice(0, most).map((answer: AnswerOfPair): NextPair => {
    const { left, right, asks, ...before } = answer
    return { left, right, result: 'look', sure: taughtSure(asks!.sure, asks!.pattern, keep.lessons), pattern: asks!.pattern, others: 0, later: false, before: { ...before, asks } }
  })
  const putOff = withLater ? open.filter((pair) => pair.later && isNew(pair)).slice(0, most - first.length) : []
  const rest = most - first.length - putOff.length
  const next = [...putOff, ...(rest === 0 ? [] : inOrder(open.filter((pair) => !pair.later && isNew(pair)), await taughtBy(tx, entryId, lists), rest))]
  return {
    pairs: [...first, ...next.map(({ answer: _answer, ...pair }) => ({ ...pair, before: null }))],
    left: open.filter(({ result, later }) => result === 'look' && !later).length + again.length, later: open.filter(({ later }) => later).length,
  }
}

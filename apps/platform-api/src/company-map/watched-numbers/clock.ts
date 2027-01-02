/**
 * USE-6 (#2470): numbers of the company map that somebody watches (docs/cloud/company-map-watched-numbers.md).
 *
 * - `company_map.number_due`, once a minute, writes down each look that is due, once, together with the next one, and hands it on. It also hands on what waits for another try, and what a worker
 *   that was stopped has left behind.
 * - `company_map.number_look` asks the number with the rights that whoever made the watch has now. What came of it, and that it was told, are written in one transaction: the messages, the task
 *   that starts (`cowork.task_numbers`) and what the next look needs. So nothing is told twice and nothing is lost, wherever a program is stopped.
 *
 * A source that does not answer is no fall: it is asked again (at most `LATER_MS`, and never into the next look), and then this look is left out. Whoever made the watch hears once that no answer comes.
 * Who may not ask any more is told without a number, and the watch stops. So does one whose number means something else than when its limit was set.
 *
 * Who hears a value may ask for it. Another person hears that it is not as it should be, without the name of the number, and a channel hears the name and no value.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapNumberValue, NUMBER_WATCH_LIMITS as L, type NumberWatchPause } from '@nexgile/platform-client'
import { isBesideNote, isOfEnd, notesForReaders } from '@nexgile/shared/databases/answer-notes'
import { isBeside } from '@nexgile/shared/databases/missing'
import { unlessHalted } from '../../authz/halted.ts'
import { memberAllows } from '../../authz/policy.ts'
import { memberNow } from '../../authz/own-roles.ts'
import { enqueueSend } from '../../cowork/chat/queue.ts'
import { wantMessage } from '../../cowork/chat/store.ts'
import { tellNumber } from '../../cowork/task-triggers/numbers-queue.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { roomsFor } from '../../data-connections/pages.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { openMap } from '../across/map.ts'
import { seenEntries } from '../counting.ts'
import { numberAsker, tokensOf } from '../numbers/chosen.ts'
import { type GivenNumber, giveNumber, NoValue } from '../numbers/give.ts'
import { type Hearing, hearingOf, hearingsOf } from './hearing.ts'
import { changeOf, holds, judge } from './judge.ts'
import { channelHears } from './says.ts'
import * as store from './store.ts'

export const DUE_JOB = 'company_map.number_due'
export const LOOK_JOB = 'company_map.number_look'
const DUE_EVERY_SECONDS = 60
const IN_A_LOOK = 500
/** Longer than a question takes, with all its waiting. */
const HELD_MS = 300_000
const ASK_MS = 200_000
/** So long after its time a look is still made. */
export const LATER_MS = 12 * 3600_000
const PAUSES_MIN = [5, 10, 20, 40, 60] as const
/** A number that is asked each hour has no answer for so long before somebody hears of it. */
const BLIND_MS = 24 * 3600_000
/** Nobody fills the table any more: a week, so that neither a weekend nor a holiday is told. */
const NOT_FILLED_MS = 7 * 24 * 3600_000
const SOURCES_SAID = 5

export type WatchEnv = DataEnv
/** Databases can be asked, and there is a map. */
export const isWatching = (env: Pick<DataEnv, 'isOn' | 'mapIsOn'>, orgId: string): boolean => env.isOn(orgId) && env.mapIsOn(orgId)

const enqueueLook = async (env: Pick<DataEnv, 'queue'>, tx: OrgTx, lookId: string, at: Date): Promise<void> => {
  // two workers that look in the same minute ask for the same one
  await env.queue.enqueue({ kind: LOOK_JOB, orgId: tx.orgId, payload: { lookId }, dedupeKey: `${LOOK_JOB}:${lookId}:${Math.floor(at.getTime() / 60_000)}` }, tx)
}

/** After a long break: the last of its times that is not too long ago, so that this morning is not left out with last week. Without one, the next. */
function latestLook(row: store.WatchRow, at: Date): Date {
  let next = store.nextLook(row, new Date(at.getTime() - LATER_MS))
  for (let after = store.nextLook(row, next); after <= at; after = store.nextLook(row, after)) next = after
  return next
}

/** Writes down what is due, for each time once. */
export async function numbersDue(env: WatchEnv, most = IN_A_LOOK, signal?: AbortSignal): Promise<{ due: number; again: number; dropped: number }> {
  const at = new Date(env.now())
  const found = await env.db.system('company_map.number_due', async (tx) => {
    const on = (await store.organisationsThatWatch(tx)).filter((orgId) => isWatching(env, orgId))
    const dropped = await store.dropOldLooks(tx, new Date(at.getTime() - L.looksKeptDays * 86_400_000), 5_000)
    return { dropped, due: on.length === 0 ? [] : await store.dueWatches(tx, on, at, most), waiting: on.length === 0 ? [] : await store.waitingLooks(tx, on, at, most) }
  }, { name: 'company_map.numbers_clock' })
  let due = 0
  for (const { orgId, id } of found.due) {
    if (signal?.aborted) break
    await env.db.withOrg(orgId, async (tx) => {
      const row = await store.watchById(tx, id, { lock: true })
      // another worker was here first, or somebody has just changed it
      if (!row || row.nextAt === null || row.nextAt > at) return
      const isLate = at.getTime() - row.nextAt.getTime() > LATER_MS
      const lookId = await store.insertLook(tx, { watchId: id, dueAt: row.nextAt, at, isLeftOut: isLate, ...(isLate && { message: 'The service was away at that time.' }) })
      await store.setNext(tx, id, isLate ? latestLook(row, at) : store.nextLook(row, at))
      if (lookId === null || isLate) return
      await enqueueLook(env, tx, lookId, at)
      due += 1
    }, { name: 'company_map.numbers_due' })
  }
  for (const { orgId, id } of found.waiting) {
    if (signal?.aborted) break
    await env.db.withOrg(orgId, (tx) => enqueueLook(env, tx, id, at), { name: 'company_map.numbers_again' })
  }
  return { due, again: found.waiting.length, dropped: found.dropped }
}

/** Looks now, beside its times. One that is still under way is not made twice. */
export async function lookNow(env: WatchEnv, tx: OrgTx, watchId: string): Promise<void> {
  const at = new Date(env.now())
  const [last] = (await store.looksOf(tx, [watchId], 1)).get(watchId) ?? []
  if (last?.state === 'waiting') {
    // one that waits for its source is tried now, and stays the same one
    if (last.nextTryAt! > at) await store.lookWaits(tx, last.id, { next: at, message: last.message })
    return enqueueLook(env, tx, last.id, at)
  }
  const lookId = await store.insertLook(tx, { watchId, dueAt: at, at })
  if (lookId !== null) await enqueueLook(env, tx, lookId, at)
}

// ── who may hear a value ─────────────────────────────────────────────────────

/** Why a watch can tell nobody but whoever made it: a source shows each person their own rows. Null: it can. */
export const ownRowsIn = async (env: DataEnv, tx: OrgTx, { who, offer }: Hearing): Promise<string | null> => tokensOf(env, tx, who, await openMap(tx, who, env.now()))(offer)

/** Somebody else than whoever made it hears it, or a task does, in which others read. */
export async function hasOthers(tx: OrgTx, { id, personId }: Pick<store.WatchRow, 'id' | 'personId'>): Promise<boolean> {
  const { people, rooms } = (await store.hearersOf(tx, [id])).get(id)!
  return rooms.length > 0 || people.some((one) => one !== personId) || (await store.tasksOf(tx, [id])).length > 0
}

/** Why there is nothing to ask for whoever made it. `no_answer`: the number is there and theirs, and gives no answer at the moment (CMP-8). */
export async function whyNothing(tx: OrgTx, personId: string, numberId: string): Promise<'no_right' | 'not_there' | 'no_answer'> {
  const who = await numberAsker(tx, personId)
  if (!who) return 'no_right'
  if ((await store.meaningOf(tx, numberId)) === null) return 'not_there'
  return (await seenEntries(tx, who, [{ kind: 'number', id: numberId }])).length > 0 ? 'no_answer' : 'no_right'
}

// ── one look ─────────────────────────────────────────────────────────────────

interface Taken {
  watch: store.WatchRow
  look: store.LookRow
  days: { from: string; to: string } | null
  isForOthers: boolean
  /** Why nothing is asked at all. */
  stops: 'no_right' | 'not_there' | 'meaning' | 'no_answer' | null
  /** Of this one try: whoever finds another one there has lost it. */
  holder: string
}

/** For one worker. Null: there is nothing to do any more, or another one has it. */
async function take(env: WatchEnv, orgId: string, lookId: string): Promise<Taken | null> {
  return env.db.withOrg(orgId, async (tx) => {
    const look = await store.lookById(tx, lookId, { lock: true })
    const at = new Date(env.now())
    if (!look || look.state !== 'waiting' || look.nextTryAt! > at || (look.heldUntil !== null && look.heldUntil > at)) return null
    if (at.getTime() - look.dueAt.getTime() > LATER_MS + HELD_MS) {
      // no try has come to an end, and the next looks have their own times
      await store.lookEnds(tx, lookId, { state: 'left_out', message: look.message ?? 'No try has come to an end.' }, at)
      return null
    }
    const watch = (await store.watchById(tx, look.watchId))!
    const days = store.daysOf(watch, look.dueAt)
    const holder = `number:${randomUUID()}`
    await store.holdLook(tx, lookId, holder, new Date(at.getTime() + HELD_MS), days)
    const hearing = await hearingOf(env, tx, watch.personId, watch.numberId)
    const stops = hearing === null ? await whyNothing(tx, watch.personId, watch.numberId) : (await store.meaningOf(tx, watch.numberId)) === watch.meaning ? null : 'meaning'
    return { watch, look: { ...look, tries: look.tries + 1 }, days, isForOthers: await hasOthers(tx, watch), stops, holder }
  }, { name: 'company_map.numbers_take' })
}

type Outcome = { given: GivenNumber } | { no: 'away' | 'closed' | 'failed'; message: string } | { stops: NonNullable<Taken['stops']> }

async function asks(env: WatchEnv, orgId: string, { watch, days, isForOthers, stops }: Taken, signal: AbortSignal): Promise<Outcome> {
  if (stops !== null) return { stops }
  try {
    const wanted = { ...(days && { from: days.from, to: days.to }), by: [], withRows: watch.leastRows !== null }
    return { given: await giveNumber(env, { orgId, userId: watch.personId, token: null, isForOthers, isProgram: true }, watch.numberId, wanted, signal, async () => {}, ASK_MS) }
  } catch (error) {
    if (signal.aborted || !(error instanceof ApiError) || error.code === 'internal') throw error
    if (!(error instanceof NoValue)) return error.code === 'forbidden' ? { stops: 'no_right' } : { no: 'failed', message: whyOf(error) }
    const { reason, message } = error
    if (reason === 'away' || reason === 'limit' || reason === 'changed') return { no: 'away', message }
    return { no: reason === 'closed' || reason === 'not_there' || reason === 'nobody' ? 'closed' : 'failed', message }
  }
}
/** Days that a number does not have any more: the sentence names a field of a question that nobody has asked. */
export const whyOf = ({ details, message }: ApiError): string => (Array.isArray(details) ? details.map((one) => String((one as { message?: unknown }).message ?? '')).join(' ') : message)

export type LookedState = store.LookRow['state'] | 'nothing'

export async function lookAtNumber(env: WatchEnv, orgId: string, lookId: string, signal: AbortSignal): Promise<LookedState> {
  const taken = await take(env, orgId, lookId)
  if (!taken) return 'nothing'
  const outcome = await asks(env, orgId, taken, signal)
  if (signal.aborted) return 'waiting'
  const state = await env.db.withOrg(orgId, (tx) => end(env, tx, taken, outcome), { name: 'company_map.numbers_end' })
  if (state !== 'nothing') env.log.info('A watched number was looked at', { event: 'company_map.number_looked', org_id: orgId, watch_id: taken.watch.id, state, tries: taken.look.tries })
  return state
}

/** What became of it, and what is said, in one transaction. */
async function end(env: WatchEnv, tx: OrgTx, { watch: before, look, days, holder, isForOthers }: Taken, outcome: Outcome): Promise<LookedState> {
  const at = new Date(env.now())
  // the watch first, as whoever changes it does
  const watch = await store.watchById(tx, before.id, { lock: true })
  const now = await store.lookById(tx, look.id, { lock: true })
  if (!watch || !now || now.state !== 'waiting' || now.heldBy !== holder) return 'nothing'
  if (watch.version !== before.version || (await hasOthers(tx, watch)) !== isForOthers) {
    // somebody has changed it meanwhile, and wants to know it of what stands there now
    await store.lookWaits(tx, look.id, { next: at, message: null })
    await enqueueLook(env, tx, look.id, new Date(at.getTime() + 60_000))
    return 'waiting'
  }
  const ends = async (to: store.LookEnds): Promise<LookedState> => { await store.lookEnds(tx, look.id, to, at); return to.state }
  const stops = async (why: Exclude<NumberWatchPause, 'person'>, message: string | null = null): Promise<LookedState> => {
    await store.pauseWatch(tx, watch.id, why, at)
    await tellMaker(env, tx, watch, why, message, look.id)
    await noted(env, tx, watch, 'company_map.watch_stopped', { why })
    return ends({ state: 'failed', message })
  }
  /** There is no value this time, and the next look comes at its time. */
  const blind = async (state: 'left_out' | 'failed' | 'few', message: string, seen: Partial<store.LookEnds> = {}, after = watch.hourly ? BLIND_MS : 0): Promise<LookedState> => {
    // from the last answer on, and not over a break: nobody was asked then, and one look without an answer after three weeks is no three weeks without one
    const since = Math.max((watch.answeredAt ?? watch.createdAt).getTime(), watch.updatedAt.getTime())
    if (watch.blindAt === null && at.getTime() - since >= after) {
      await tellMaker(env, tx, watch, 'no_answer', message, look.id)
      await store.toldBlind(tx, watch.id, at)
    }
    return ends({ ...seen, state, message })
  }
  // the rights and the map of this moment, and not of when it was asked
  const hearing = await hearingOf(env, tx, watch.personId, watch.numberId)
  const why = 'stops' in outcome && outcome.stops !== 'meaning' ? outcome.stops : hearing === null ? await whyNothing(tx, watch.personId, watch.numberId) : null
  if (why === 'no_answer') return blind('failed', NO_ANSWER_NOW)
  if (why !== null) return stops(why)
  if ((await store.meaningOf(tx, watch.numberId)) !== watch.meaning) return stops('meaning')
  if ('stops' in outcome) {
    // it was something else a moment ago, and is again what it was
    await store.lookWaits(tx, look.id, { next: at, message: null })
    return 'waiting'
  }
  if ('no' in outcome) {
    const { no, message } = outcome
    if (no === 'closed') {
      const ownRows = isForOthers ? await ownRowsIn(env, tx, hearing!) : null
      return ownRows === null ? stops('no_right', message) : stops('own_rows', ownRows)
    }
    if (no === 'failed') return blind('failed', message)
    const until = Math.min(look.dueAt.getTime() + LATER_MS, watch.nextAt?.getTime() ?? Infinity)
    const next = new Date(at.getTime() + PAUSES_MIN[Math.min(look.tries, PAUSES_MIN.length) - 1]! * 60_000)
    if (next.getTime() > until) return blind('left_out', message)
    await store.lookWaits(tx, look.id, { next, message })
    return 'waiting'
  }
  const { given: { value, sources, number, missing, notes }, rows } = outcome.given
  const seen = { value, before: watch.lastValue, rows, sources }
  const stands = { inARow: watch.inARow, isTold: watch.isTold, lastValue: value ?? watch.lastValue, toldDue: watch.toldDue, toldAt: watch.toldAt }
  if (watch.leastRows !== null && rows !== null && rows < watch.leastRows) {
    // none at all, because nobody fills the table any more: a watch that is silent about it for weeks would be taken for a number that is well
    const ended = rows === 0 ? notes.find(isOfEnd) : undefined
    if (ended !== undefined) return blind('few', ended, seen, NOT_FILLED_MS)
    // so few rows say nothing, neither that it is well nor that it is not, and no change is held against them
    await store.lookedAt(tx, watch.id, { ...stands, lastValue: watch.lastValue }, at)
    return ends({ state: 'few', ...seen })
  }
  const judged = judge(holds(watch, value, watch.lastValue), watch, watch, look.dueAt)
  const isTold = judged.state === 'told'
  await store.lookedAt(tx, watch.id, { ...stands, inARow: judged.inARow, isTold: judged.isTold, ...(isTold && { toldDue: look.dueAt, toldAt: at }) }, at)
  if (isTold) await tell(env, tx, { watch, look: { ...look, ...seen }, days, hearing: hearing!, title: number.title, unit: number.unit, missing: missing.filter(isBeside), says: notesForReaders(notes).filter(isBesideNote), at })
  return ends({ state: judged.state, ...seen })
}
const NO_ANSWER_NOW = 'The number gives no answer at the moment: something that it is worked out of has changed or was stopped. Its page in the map says what.'

interface Telling {
  watch: store.WatchRow
  look: store.LookRow
  days: { from: string; to: string } | null
  hearing: Hearing
  title: string
  unit: string | null
  /** Rows without a partner in another source, where so many have none that it stands beside the number (ACR-6). */
  missing: CompanyMapNumberValue['missing']
  /** What the number means another thing without, such as the day up to which its table goes. */
  says: string[]
  at: Date
}
const short = (text: string, most = 200): string => (text.length > most ? `${text.slice(0, most - 1).toWellFormed()}…` : text)

/** Everybody who is to hear it hears what they may, and the tasks that wait for it start. */
async function tell(env: WatchEnv, tx: OrgTx, { watch, look, days, title, unit, missing, says, at }: Telling): Promise<void> {
  const { people, rooms } = (await store.hearersOf(tx, [watch.id])).get(watch.id)!
  const [maker] = await tx.named('company_map.watched_by')<{ name: string | null }>`select display_name as name from users where id = ${watch.personId}`
  const by = short(maker?.name ?? '')
  const open = {
    watchId: watch.id, is: watch.is, isStill: watch.isTold, lookedAt: at.toISOString(), timeZone: watch.timeZone,
    numberId: watch.numberId, title: short(title), unit: unit && short(unit, 40), limit: watch.limit, value: look.value && short(look.value, 100), before: look.before && short(look.before, 100), change: watch.is === 'changes' ? changeOf(look.value, look.before) : null,
    from: days?.from ?? null, to: days?.to ?? null, sources: look.sources.slice(0, SOURCES_SAID).map((name) => short(name)),
    ...(missing.length > 0 && { missing }), ...(says.length > 0 && { says }),
  }
  const closed = { ...open, numberId: null, title: null, unit: null, limit: null, value: null, before: null, change: null, from: null, to: null, sources: [], missing: undefined, says: undefined }
  const heard = { people: 0, closed: 0, rooms: 0 }
  const hearings = hearingsOf(env, tx, [watch.numberId])
  for (const person of new Set([...(watch.me ? [watch.personId] : []), ...people])) {
    const isMaker = person === watch.personId
    const mayAsk = isMaker || (await hearings(person))(watch.numberId) !== null
    // whoever is in the organisation no more hears nothing
    if (!isMaker && !mayAsk && (await memberNow(tx, person)) === null) continue
    await env.notifier.notify(tx, { type: 'company_map.number_told', orgId: tx.orgId, recipients: [person], payload: { ...(mayAsk ? open : closed), by: isMaker ? null : by }, dedupeKey: `watched-number:${look.id}` })
    heard[mayAsk ? 'people' : 'closed'] += 1
  }
  if (rooms.length > 0 && env.chatsOn(tx.orgId)) {
    const standing = await memberNow(tx, watch.personId)
    const [org] = await tx.named('company_map.watched_org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    const link = `${env.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(org!.slug)}/map/entries?entry=${encodeURIComponent(`number/${watch.numberId}`)}`
    for (const id of rooms) {
      // one that is gone, or that whoever made the watch may not see any more, hears nothing
      const [room] = await roomsFor(tx, { seesPrivate: standing !== null && memberAllows(standing, 'knowledge.connect'), id, limit: 1 })
      if (!room) continue
      const place = { programId: room.programId, place: room.outsideId, accountId: null }
      await wantMessage(tx, { ...place, slot: `watched-number:${look.id}:${id}`, kind: 'say', content: { text: channelHears(title, watch.is, by, watch.isTold), buttons: [{ label: 'Open the number', link }] } }, at)
      await enqueueSend(tx, place)
      heard.rooms += 1
    }
  }
  const tasks = await tellNumber(tx, { watchId: watch.id, lookId: look.id })
  await noted(env, tx, watch, 'company_map.watch_told', { ...heard, tasks })
}

/** Only whoever made it hears why it does not go on. */
async function tellMaker(env: WatchEnv, tx: OrgTx, { id, personId, numberId }: store.WatchRow, why: Exclude<NumberWatchPause, 'person'> | 'no_answer', message: string | null, lookId: string): Promise<void> {
  if ((await memberNow(tx, personId)) === null) return
  // the name of a number that is not for them any more is not said
  const hearing = why === 'no_right' ? null : await hearingOf(env, tx, personId, numberId)
  await env.notifier.notify(tx, {
    type: 'company_map.watch_stopped', orgId: tx.orgId, recipients: [personId], dedupeKey: `watched-number:${lookId}:${why}`,
    payload: { watchId: id, numberId: hearing && numberId, title: hearing && short(hearing.offer.title), why, message: why === 'no_right' ? null : message && short(message, 500) },
  })
}

type Notes = 'company_map.watch_told' | 'company_map.watch_stopped'
const noted = (env: WatchEnv, tx: OrgTx, { id, numberId, personId }: store.WatchRow, action: Notes, details: Record<string, unknown>): Promise<void> => env.audit.record({
  action, orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'company_map_entry', id: `number/${numberId}` }, outcome: 'success', details: { watch: id, person: personId, ...details } as never,
}, tx)

export function registerWatchedNumberJobs(registry: JobRegistry, envOf: () => WatchEnv): void {
  if (registry.has(DUE_JOB)) return
  registry.register(LOOK_JOB, {
    samplePayload: { lookId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    // the sources of a hundred watches of the same minute are asked some at a time
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async ({ lookId }, ctx) => {
      if (!ctx.orgId || typeof lookId !== 'string') throw new Error(`${LOOK_JOB} needs the job's organisation and a look`)
      const env = envOf()
      if (isWatching(env, ctx.orgId)) await lookAtNumber(env, ctx.orgId, lookId, ctx.signal)
    }),
  })
  registry.register(DUE_JOB, {
    samplePayload: {}, schedule: { everySeconds: DUE_EVERY_SECONDS }, maxAttempts: 1,
    async handler(_payload, ctx) {
      const { due, again } = await numbersDue(envOf(), IN_A_LOOK, ctx.signal)
      if (due + again > 0) ctx.log.info('Watched numbers are looked at', { event: DUE_JOB, due, again })
    },
  })
}

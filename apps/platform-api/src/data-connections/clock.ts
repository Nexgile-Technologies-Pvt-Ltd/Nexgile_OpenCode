/**
 * WIS-5 (#2367): questions that are asked by the clock (docs/cloud/data-questions.md). Somebody orders that a kept page is asked "each Monday at 8", and where the answer goes:
 * to them in the app and by email, to their own chat with the bot, or to a channel.
 *
 * - `data.due` (jobs.ts), once a minute, writes down each time that is due, once, together with the next one, and hands it on. It also hands on what waits for another
 *   try, and what a worker that was stopped has left behind.
 * - `data.by_clock` asks with the rights that this person has now. What it says, and that it was said, are written in one transaction, so nothing is said twice and
 *   nothing is lost, wherever a program is stopped.
 *
 * A database that does not answer is said once. Then the answer comes later (at most `LATER_MS`, and never into the next time), or is left out, as the order says. Who may not
 * ask any more is told without a number, and the order stops.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { DataAnswerCard, DataAnswerLook, DataNoAnswer } from '@nexgile/platform-client'
import { memberAllows } from '../authz/policy.ts'
import { enqueueSend } from '../cowork/chat/queue.ts'
import { privatePlaceOf } from '../cowork/chat/say.ts'
import { wantMessage } from '../cowork/chat/store.ts'
import { askKept, auditOf, pageAsker, rulesOfKept, wasAsked, type WentBy } from '../company-map/kept/ask.ts'
import { changesSince, type Changed } from '../company-map/kept/changes.ts'
import { memberNow } from '../authz/own-roles.ts'
import { usedVersions } from '../company-map/versions/store.ts'
import { ApiError } from '../http/errors.ts'
import { askForAnswer, lookFor } from './answers.ts'
import { answerInChat, changesPayload, channelMissing, missingInChat, payloadOf } from './answer-says.ts'
import { rulesOf } from './ask.ts'
import { type DataEnv, isThere } from './env.ts'
import * as pages from './pages.ts'
import { connectionFor } from './store.ts'

export const CLOCK_JOB = 'data.by_clock'
/** Longer than a question takes, with all its waiting. */
const HELD_MS = 300_000
const ASK_MS = 240_000
/** So long after its time an answer still comes. */
export const LATER_MS = 12 * 3600_000
const PAUSES_MIN = [5, 10, 20, 40, 60] as const

/** Why somebody gets no answer. `later`: it is tried again. */
export type Missing = { why: 'later' | 'left_out' | 'no_right' | 'no_place'; message?: undefined; /** Which one of several sources did not answer. */ source?: string | undefined } | { why: 'no_rows' | 'no_value' | 'failed'; message: string; source?: undefined }

const enqueueRun = async (env: Pick<DataEnv, 'queue'>, tx: OrgTx, runId: string, at: Date): Promise<void> => {
  // two workers that look in the same minute ask for the same one
  await env.queue.enqueue({ kind: CLOCK_JOB, orgId: tx.orgId, payload: { runId }, dedupeKey: `${CLOCK_JOB}:${runId}:${Math.floor(at.getTime() / 60_000)}` }, tx)
}

/** Writes down what is due, for each time once. */
export async function lookAtTheClock(env: DataEnv, most: number): Promise<{ due: number; again: number }> {
  const at = new Date(env.now())
  const found = await env.db.system('data.due', async (tx) => {
    const all = (await pages.organisationsWithOrders(tx)).filter(env.isOn)
    const on = { all, map: all.filter(env.mapIsOn) }
    return all.length === 0 ? { due: [], waiting: [] } : { due: await pages.dueSchedules(tx, on, at, most), waiting: await pages.waitingRuns(tx, on, at, most) }
  }, { name: 'data.clock' })
  let due = 0
  for (const { orgId, id } of found.due) {
    await env.db.withOrg(orgId, async (tx) => {
      const row = await pages.scheduleById(tx, id, { lock: true })
      // another worker was here first, or somebody has just changed it
      if (!row || row.nextAt === null || row.nextAt > at) return
      const isLate = at.getTime() - row.nextAt.getTime() > LATER_MS
      const runId = await pages.insertRun(tx, { scheduleId: id, dueAt: row.nextAt, at, ...(isLate ? { leftOut: 'late' } : {}) })
      await pages.setNext(tx, id, pages.nextTime(row, at))
      if (runId === null || isLate) return
      await enqueueRun(env, tx, runId, at)
      due += 1
    }, { name: 'data.clock_due' })
  }
  for (const { orgId, id } of found.waiting) await env.db.withOrg(orgId, (tx) => enqueueRun(env, tx, id, at), { name: 'data.clock_again' })
  return { due, again: found.waiting.length }
}

/** Asks now and sends it to where the order says, beside its times. One that is still under way is not asked twice. */
export async function askNow(env: DataEnv, tx: OrgTx, scheduleId: string): Promise<void> {
  const at = new Date(env.now())
  const [last] = (await pages.runsOf(tx, [scheduleId], 1)).get(scheduleId) ?? []
  if (last?.state === 'waiting' && last.nextTryAt !== null && last.nextTryAt <= at) return
  // one that waits for its database is tried now, and stays the same one
  if (last?.state === 'waiting') {
    await pages.runWaits(tx, last.id, { next: at, reason: last.reason ?? 'away', message: last.message, told: null })
    return enqueueRun(env, tx, last.id, at)
  }
  const runId = await pages.insertRun(tx, { scheduleId, dueAt: at, at })
  if (runId !== null) await enqueueRun(env, tx, runId, at)
}

interface Taken {
  schedule: pages.ScheduleRow
  run: pages.RunRow
  page: pages.PageRow | null
  manages: boolean
  look: DataAnswerLook | null
  /** Of a page over the map, when this person may see them. */
  kept: pages.KeptCard | null
  ids: { asked: string; checked: string }
  /** Of this one try: whoever finds another one there has lost it. */
  holder: string
}

/** For one worker. Null: there is nothing to do any more, or another one has it. */
async function take(env: DataEnv, orgId: string, runId: string): Promise<Taken | null> {
  return env.db.withOrg(orgId, async (tx) => {
    const run = await pages.runById(tx, runId, { lock: true })
    const at = new Date(env.now())
    if (!run || run.state !== 'waiting' || run.nextTryAt! > at || (run.heldUntil !== null && run.heldUntil > at)) return null
    const schedule = (await pages.scheduleById(tx, run.scheduleId))!
    const isOfMap = await pages.isOfMap(tx, schedule.pageId)
    // the company map was switched off since somebody looked at the clock: it waits until it is there again
    if (isOfMap && !env.mapIsOn(orgId)) return null
    // nobody took it in that time, as after days with a release that does not know the map: each of its days would come now, all at once
    if (run.tries === 0 && at.getTime() - run.dueAt.getTime() > LATER_MS) {
      await pages.runEnds(tx, run.id, { state: 'left_out', reason: 'late', message: null, at })
      return null
    }
    const standing = await memberNow(tx, schedule.personId)
    const manages = standing !== null && memberAllows(standing, 'data.manage')
    const page = standing && memberAllows(standing, 'data.ask') ? await pages.pageById(tx, schedule.pageId, await pageAsker(env, tx, { userId: schedule.personId, manages })) : null
    // new ones for each try: those of a worker that was stopped are in the record, and their rows are lost
    const ids = { asked: Bun.randomUUIDv7(), checked: Bun.randomUUIDv7() }
    // a release that does not know the map cannot take one of its runs (data_schedule_runs_map_guard, 0850)
    const holder = `${isOfMap ? 'map' : 'data'}:${randomUUID()}`
    await pages.holdRun(tx, runId, holder, new Date(at.getTime() + HELD_MS), { ...ids, mapVersion: page && ((await usedVersions(tx, 'answer', [page.id])).get(page.id) ?? null) })
    const asker = { userId: schedule.personId, manages }
    const found = page?.connection ? await connectionFor(tx, page.connection.id, asker) : null
    const connection = found && isThere(env, orgId, found) ? found : null
    const statements = page ? [page.statement, ...(page.checkStatement === null ? [] : [page.checkStatement])] : []
    const keptRules = page && !page.connection ? await rulesOfKept(tx, env, page.keptAsked ?? {}, asker) : null
    const look = page && connection ? lookFor(page.look, { ...connection, keptRules: page.keptRules, rules: await rulesOf(tx, connection, statements, asker) })
      : page && !page.connection ? lookFor(page.look, { keptRules: page.keptRules, rules: keptRules }) : null
    return { schedule, run: { ...run, tries: run.tries + 1 }, page, manages, look, kept: page && keptRules !== null && keptRules === page.keptRules ? page.kept : null, ids, holder }
  }, { name: 'data.clock_take' })
}

type Outcome = { card: DataAnswerCard; by?: WentBy } | { no: DataNoAnswer } | { closed: true }

export async function askByTheClock(env: DataEnv, orgId: string, runId: string, signal: AbortSignal): Promise<'nothing' | pages.RunState> {
  const taken = await take(env, orgId, runId)
  if (!taken) return 'nothing'
  const { page, schedule } = taken
  let outcome: Outcome = { closed: true }
  if (page) {
    try {
      const asking = { orgId, userId: schedule.personId, manages: taken.manages, isAgain: true, isProgram: true, isForOthers: schedule.goesTo === 'channel', ids: taken.ids }
      const question = { title: page.title, statement: page.statement, checkStatement: page.checkStatement, look: taken.look ?? page.look, noteIds: page.noteIds }
      const until = AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)])
      outcome = page.connection ? await askForAnswer(env, { ...asking, ...question, connectionId: page.connection.id }, until) : await askKept(env, { ...asking, kept: taken.kept }, question, until)
    } catch (error) {
      // the program is being stopped: the next one goes on when this one no longer holds it
      if (signal.aborted) throw error
      // `forbidden`: nobody of this organisation any more, or without the right to ask
      if (!(error instanceof ApiError && (error.code === 'not_found' || (page.connection === null && error.code === 'forbidden')))) throw error
    }
  }
  if (signal.aborted) return 'waiting'
  const state = await env.db.withOrg(orgId, (tx) => end(env, tx, taken, outcome), { name: 'data.clock_end' })
  if (state !== 'nothing') env.metrics.clockRuns.inc({ state })
  return state
}

/** What became of it, and what is said, in one transaction. */
async function end(env: DataEnv, tx: OrgTx, { schedule: before, run, page, holder }: Taken, outcome: Outcome): Promise<'nothing' | pages.RunState> {
  const at = new Date(env.now())
  // the order first, as whoever changes it does
  const schedule = await pages.scheduleById(tx, before.id, { lock: true })
  const now = await pages.runById(tx, run.id, { lock: true })
  if (!schedule || !now || now.state !== 'waiting' || now.heldBy !== holder) return 'nothing'
  const to: SendTo = { schedule, title: page?.title ?? null, pageId: schedule.pageId, runId: run.id }
  const by = 'by' in outcome ? outcome.by : undefined
  const ends = async (state: Exclude<pages.RunState, 'waiting'>, reason: string | null, message: string | null = null, source?: string) => {
    await pages.runEnds(tx, run.id, { state, reason, message, at, source, ...(by && { mapVersion: by.versionAt }) })
    return state
  }
  const stops = async (why: 'no_right' | 'no_place') => {
    await pages.pauseSchedule(tx, schedule.id, why, at)
    await tellMissing(env, tx, to, { why }, at)
    return ends('failed', why)
  }
  if ('closed' in outcome || !page) return stops('no_right')
  if ('card' in outcome) {
    const changed = by ? await changesToTell(tx, schedule, page, by) : NO_CHANGES
    if (!(await sendAnswer(env, tx, to, outcome.card, changed, at))) return stops('no_place')
    if (by) {
      await wasAsked(env, tx, page, by, { userId: schedule.personId, isKept: false, at })
      // in the transaction of the message: it is said once, wherever a program is stopped
      if (by.versionAt !== null) await pages.toldOfMap(tx, schedule.id, by.versionAt)
    }
    const [target, about] = auditOf(page)
    await env.audit.record({
      action: 'data.answer_sent', orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'data_connection', id: target }, outcome: 'success',
      details: { ...about, page: page.id, schedule: schedule.id, person: schedule.personId, to: schedule.goesTo, place: schedule.roomId ?? schedule.programId },
    }, tx)
    return ends('sent', null)
  }
  const { no } = outcome
  if (no.why !== 'away') {
    const missing: Missing = no.why === 'no_rows' || no.why === 'no_value' ? { why: no.why, message: no.message } : { why: 'failed', message: no.message }
    if (!(await tellMissing(env, tx, to, missing, at))) return stops('no_place')
    return missing.why === 'failed' ? ends('failed', no.why, no.message) : ends('sent', no.why, no.message)
  }
  const until = Math.min(run.dueAt.getTime() + LATER_MS, schedule.nextAt?.getTime() ?? Infinity)
  const next = new Date(at.getTime() + PAUSES_MIN[Math.min(run.tries, PAUSES_MIN.length) - 1]! * 60_000)
  if (schedule.whenAway === 'left_out' || next.getTime() > until) {
    if (!(await tellMissing(env, tx, to, { why: 'left_out', source: no.source }, at))) return stops('no_place')
    return ends('left_out', 'away', no.message, no.source)
  }
  if (now.toldAwayAt === null && !(await tellMissing(env, tx, to, { why: 'later', source: no.source }, at))) return stops('no_place')
  await pages.runWaits(tx, run.id, { next, reason: 'away', message: no.message, told: at, source: no.source })
  return 'waiting'
}

export interface ToldChanges { changes: Changed[]; more: number }
const NO_CHANGES: ToldChanges = { changes: [], more: 0 }
/** What the page goes by and means something else since whoever gets the answer heard of it last. */
async function changesToTell(tx: OrgTx, { personId, mapToldAt }: pages.ScheduleRow, { mapVersionAt }: pages.PageRow, { entries, versionAt }: WentBy): Promise<ToldChanges> {
  const since = mapToldAt ?? mapVersionAt
  const standing = await memberNow(tx, personId)
  return since === null || !standing ? NO_CHANGES : changesSince(tx, { userId: personId, standing, isPerson: true }, { entries, since: since.toISOString(), upTo: versionAt })
}

interface SendTo {
  schedule: pages.ScheduleRow
  title: string | null
  pageId: string
  runId: string
}

/** Where a message goes in a chat program. Null: nowhere any more. */
async function placeIn(env: DataEnv, tx: OrgTx, { goesTo, programId, roomId, personId }: pages.ScheduleRow): Promise<{ programId: string; place: string; accountId: string | null } | null> {
  if (!env.chatsOn(tx.orgId)) return null
  if (goesTo === 'chat') {
    const chat = (await pages.chatsOf(tx, personId)).chats.find((one) => one.programId === programId)
    return chat ? { programId: chat.programId, place: privatePlaceOf(chat.accountId), accountId: chat.accountId } : null
  }
  if (roomId === null) return null
  const standing = await memberNow(tx, personId)
  const [room] = await pages.roomsFor(tx, { seesPrivate: standing !== null && memberAllows(standing, 'knowledge.connect'), id: roomId, limit: 1 })
  return room ? { programId: room.programId, place: room.outsideId, accountId: null } : null
}

export const linkOfPage = (env: Pick<DataEnv, 'publicUrl'>, orgSlug: string, pageId: string): string => `${env.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(orgSlug)}/agents/data/${pageId}`

async function say(env: DataEnv, tx: OrgTx, to: SendTo, slot: string, text: string, at: Date): Promise<boolean> {
  const place = await placeIn(env, tx, to.schedule)
  if (!place) return false
  const [org] = await tx.named('data.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  await wantMessage(tx, { ...place, slot: `data:${to.runId}:${slot}`, kind: 'say', content: { text, buttons: [{ label: 'Open the page', link: linkOfPage(env, org!.slug, to.pageId) }] } }, at)
  await enqueueSend(tx, place)
  return true
}

/** False: there is no such place any more. */
async function sendAnswer(env: DataEnv, tx: OrgTx, to: SendTo, card: DataAnswerCard, changed: ToldChanges, at: Date): Promise<boolean> {
  const { schedule } = to
  if (schedule.goesTo !== 'me') return say(env, tx, to, 'answer', answerInChat(to.title!, card, schedule.timeZone, changed, { isForOthers: schedule.goesTo === 'channel' }), at)
  await env.notifier.notify(tx, { type: 'data.answer', orgId: tx.orgId, recipients: [schedule.personId], payload: { pageId: to.pageId, title: to.title!, ...payloadOf(card), ...changesPayload(changed), timeZone: schedule.timeZone }, dedupeKey: `data:${to.runId}:answer` })
  return true
}

/** A channel reads that there is no answer, and only whoever ordered it reads why. False: there is no such place any more. */
async function tellMissing(env: DataEnv, tx: OrgTx, to: SendTo, missing: Missing, at: Date): Promise<boolean> {
  const { schedule, title } = to
  const slot = missing.why
  const own = () => env.notifier.notify(tx, { type: 'data.answer_missing', orgId: tx.orgId, recipients: [schedule.personId], payload: { pageId: to.pageId, title: title ?? '', why: missing.why, message: missing.message?.slice(0, 500) ?? null, ...(missing.source !== undefined && { source: missing.source.slice(0, 200) }) }, dedupeKey: `data:${to.runId}:${slot}` })
  if (missing.why === 'no_place') {
    await own()
    return true
  }
  if (schedule.goesTo === 'me') {
    await own()
    return true
  }
  // whoever may not ask any more hears it from us and not in a chat, and the name of the page is not said
  if (missing.why === 'no_right') {
    await own()
    if (schedule.goesTo === 'channel') await say(env, tx, to, slot, channelMissing(null, missing), at)
    return true
  }
  const isTold = await say(env, tx, to, slot, schedule.goesTo === 'channel' ? channelMissing(title, missing) : missingInChat(title!, missing), at)
  if (isTold && schedule.goesTo === 'channel' && missing.why === 'failed') await own()
  return isTold
}

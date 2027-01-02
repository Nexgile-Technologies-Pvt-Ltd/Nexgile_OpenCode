/**
 * KNW-6 (#1945): the look for meetings that ended, every 5 minutes for each person who chose some and is signed in
 * (`knowledge.meetings_look`, queued by `knowledge.meetings_due`; docs/specs/meetings-arrive.md).
 *
 * One look asks the place once for the person's meetings since the last one, and a little further back, as some places list a meeting late.
 * After a sign-in that had ended, or a place that did not answer, that is at most the last 14 days, so nothing is lost in between.
 *
 * - **Which.** Only what ended after the person chose. For each project a series they chose comes first, then the words in a name, then
 *   **ask me after each**. What none of them is for is written nowhere, in no table and no log line.
 * - **Whom it is told to.** A meeting with somebody from outside waits for the person's word, unless they gave it with the choice. So does
 *   one in which somebody spoke who was not invited, as anybody with the address can join (who.ts).
 *   Of a meeting that is marked as private there, words in its name are not enough: it asks.
 * - **When.** Once its transcript is there. It is asked for with every look, for 24 hours; a meeting that nobody wrote down is said to have none.
 *   One that was moved after it was found comes as the meeting that it is then, and is forgotten as the one that it was.
 * - **Then** it is taken (take.ts), and once its file can be read, an agent finds what it decided (KNW-4), as if the person had pressed the
 *   button beside it. Its cards wait where everything waits for that person.
 *
 * One person's look never stops another's. A place that asks for time gets it.
 *
 * SWI-3 (#2273): one meeting never keeps the others back. When a place answers with an error about it, it is asked for again a little later, and
 * after a day the list says so. What somebody there can still mend (`ARRIVING_MEETING_MENDED`), such as a company that does not let programs read
 * transcripts yet, is asked for again for two weeks, less and less often. Three such errors in a row are the place's own trouble: the look ends,
 * and the next one begins where the last one that worked did.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ARRIVING_MEETING_LIMITS, isMeetingKind, type MeetingConnectionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { isReadOnly } from '../../specs/authz.ts'
import { BusyProblem, ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { findConnection } from '../connections/store.ts'
import type { KnowledgeContext } from '../files.ts'
import { lockKnowledge } from '../lock.ts'
import { enqueueMeetingsLook, MEETINGS_DUE_JOB, MEETINGS_LOOK_JOB } from '../queue.ts'
import { SignInNeeded } from '../systems/people.ts'
import { digestOf, type MeetingsOfPerson, type MeetingThere, type Participant, type TranscriptPart } from './place.ts'
import { withMeetingsOf } from './places.ts'
import { transcriptOf } from './render.ts'
import { type ArrivalChange, type ArrivalRow, broughtToday, changeArrival, type ChoiceRow, choicesOf, forgetArrival, forgetOld, hasRestingChoice, insertArrival, knownArrivals, lockArrival, lookOf, markTold, nextLookAt, projectKeyOf, renameChoice, storeLook, toHaveRead, waitingArrivals } from './store.ts'
import { takeForOneself, takeIntoProject } from './take.ts'
import { TranscriptsOff } from './teams.ts'
import { isOutside, type Ours, oursOf, type Outside, outsideAmong, uninvited } from './who.ts'

const L = ARRIVING_MEETING_LIMITS
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const EVERY = L.everyMinutes * MINUTE
/** Zoom lists a meeting once its recording is there, which can take a day; and a clock there may be another. */
const AGAIN_BACK = 26 * HOUR
/** A file is on its way: whether it can be read is looked at sooner. */
const SOON = MINUTE
/** A look that failed is tried again a little later each time a place asks for it, and never later than this. */
const LATEST = HOUR
/** When a place is asked again that did not answer, or that asked for time (`retryAfter`, seconds or a date). */
export function againAt(retryAfter: string | null, now: Date): Date {
  const wait = retryAfter === null ? EVERY : Number(retryAfter) * 1000 || Date.parse(retryAfter) - now.getTime()
  return new Date(now.getTime() + Math.min(Math.max(Number.isFinite(wait) ? wait : EVERY, EVERY), LATEST))
}
/** A look that was queued has this long. */
const AWAITED = 15 * MINUTE
/** Of one look: what is left comes with the next one. */
const PER_LOOK = 25
/** So many errors about one meeting after the other are no longer about the meetings. */
const IN_A_ROW = 3
/** A place counts who was there once the meeting is over. After this time it does not say it. */
const COUNTED_AFTER = 2 * HOUR
/** Of a meeting that a place lists late its transcript is waited for as long as this, also when its day is over. */
const AFTER_FOUND = 6 * HOUR
/** People whose look is queued in one minute. */
const BATCH = 1000

export interface LookDeps {
  db: Db
  connections: ConnectionDeps
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  knowledge: KnowledgeContext
  notifier: Pick<Notifier, 'notify'>
  /** KNW-4: has an agent find what the meeting decided, as the person. `refused`: it does not start, and the button beside the meeting says why. */
  haveRead(asked: { orgId: string; projectId: string; fileId: string; userId: string }): Promise<'started' | 'refused' | 'later'>
}

export interface Who {
  orgId: string
  connectionId: string
  userId: string
}
/** For the log line: numbers and codes alone. */
export interface Looked {
  result: 'ok' | 'nothing_to_do' | 'signed_out' | 'paused' | 'busy' | 'failed'
  found: number
  taken: number
  read: number
}

/** Zoom and Google say in which second a meeting ended: one that ended in that of the choice is for it. */
const sinceOf = ({ createdAt }: Pick<ChoiceRow, 'createdAt'>): number => Math.floor(createdAt.getTime() / 1000) * 1000

/** The choice that a meeting comes by to a project; null: none is for it. */
export function choiceFor(meeting: Pick<MeetingThere, 'name' | 'series' | 'endedAt'>, choices: readonly ChoiceRow[]): ChoiceRow | null {
  const open = choices.filter((c) => sinceOf(c) <= meeting.endedAt.getTime())
  const name = meeting.name.normalize('NFKC').toLowerCase()
  return (
    open.find((c) => c.kind === 'series' && c.seriesKey === meeting.series?.key) ??
    open.find((c) => c.kind === 'words' && c.name !== null && name.includes(c.name.normalize('NFKC').toLowerCase())) ??
    open.find((c) => c.kind === 'ask') ??
    null
  )
}

/** An error about one meeting: the place answers, or did a moment ago. One that names a time is about them all. */
const isAboutOne = (err: unknown): boolean => err instanceof ConnectionProblem && err.code === 'unreachable' && !(err instanceof BusyProblem && err.retryAfter !== null)

/** When something is asked for again that somebody there can mend: often on the first day, twice a day in the end. Null: the meeting is too old. */
export function mendedAt(endedAt: Date, now: Date): Date | null {
  const age = now.getTime() - endedAt.getTime()
  return age > L.lookBackDays * DAY ? null : new Date(now.getTime() + Math.min(Math.max(age / 8, 2 * EVERY), 12 * HOUR) - SOON)
}

/** The transcript is there: a meeting that ended before its time is over. */
const isReady = async (meetings: MeetingsOfPerson, meeting: MeetingThere): Promise<boolean> => typeof (await meetings.transcript(meeting)) !== 'string'

export async function lookFor(deps: LookDeps, who: Who, signal: AbortSignal): Promise<Looked> {
  const { orgId, connectionId, userId } = who
  const now = () => new Date(deps.connections.now())
  const looked: Looked = { result: 'ok', found: 0, taken: 0, read: 0 }
  const own = { userId, files: { userId } }
  const begun = now()

  /** Once for each sign-in that ended, to somebody who still has meetings come. */
  async function tell(tx: OrgTx, kind: MeetingConnectionKind, choices: readonly ChoiceRow[]): Promise<void> {
    const projectId = choices[0]?.projectId
    if (!projectId || !(await markTold(tx, connectionId, userId, begun))) return
    await deps.notifier.notify(tx, {
      type: 'specs.meeting.sign_in',
      orgId,
      recipients: [userId],
      payload: { projectId, projectKey: await projectKeyOf(tx, projectId), system: kind, on: begun.toISOString() },
      dedupeKey: `specs-meeting-sign-in:${connectionId}:${begun.getTime()}`,
    })
  }

  const start = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const [connection, look, choices] = [await findConnection(tx, connectionId), await lookOf(tx, connectionId, userId), await choicesOf(tx, userId, { connectionId })]
      const off = !connection || !isMeetingKind(connection.kind) || !deps.connections.enabled(orgId) || deps.connections.meetings?.(orgId, connection.kind) !== true
      const result = !look?.signedIn ? ('signed_out' as const) : off || connection.state === 'paused' ? ('paused' as const) : null
      const waiting = result ? [] : await waitingArrivals(tx, userId, connectionId, begun, PER_LOOK)
      // whoever stopped the last choice is looked for no more, except for what is on its way
      if (result || (choices.length === 0 && waiting.length === 0 && !(await toHaveRead(tx, userId, connectionId, 1)).coming)) {
        // a project that is opened again says nothing to this job, so somebody who chose for one is looked at now and then (RPL-9)
        const isAgain = result === 'paused' || (result === null && (await hasRestingChoice(tx, userId, connectionId)))
        const isStored = await storeLook(tx, connectionId, userId, { at: begun, nextAt: look?.nextAt ?? null, problem: result === 'signed_out' ? 'sign_in' : null, next: isAgain ? new Date(begun.getTime() + LATEST) : null })
        // a sync, or the page, found out before this look
        if (isStored && result === 'signed_out' && connection && isMeetingKind(connection.kind)) await tell(tx, connection.kind, choices)
        return { result: result ?? ('nothing_to_do' as const) }
      }
      return { result: null, kind: connection!.kind as MeetingConnectionKind, choices, lookedTo: look!.lookedTo, nextAt: look!.nextAt, ours: await oursOf(tx, userId) }
    },
    { name: 'knowledge.meetings.look_begin', ...own },
  )
  if (start.result !== null) return { ...looked, result: start.result }
  const { kind, choices, ours, lookedTo, nextAt } = start
  const place = { connectionId, kind }

  try {
    await withMeetingsOf(deps.connections, { orgId, connectionId, userId, kind }, signal, async (meetings) => {
      looked.found += await find(meetings)
      looked.taken += await take(meetings)
    })
  } catch (err) {
    return failed(err)
  }
  const reading = await deps.db.withOrg(orgId, (tx) => toHaveRead(tx, userId, connectionId, PER_LOOK), { name: 'knowledge.meetings.to_have_read', ...own })
  for (const file of reading.ready) {
    const read = await deps.haveRead({ orgId, projectId: file.projectId, fileId: file.fileId!, userId })
    if (read === 'later' && begun.getTime() < file.endedAt.getTime() + 2 * DAY) continue
    if (read === 'started') looked.read += 1
    await deps.db.withOrg(orgId, (tx) => changeArrival(tx, file, { at: now(), readAt: now() }), { name: 'knowledge.meetings.have_read', ...own })
  }
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      await forgetOld(tx, userId, connectionId, begun)
      const more = (await waitingArrivals(tx, userId, connectionId, now(), 1)).length > 0
      await storeLook(tx, connectionId, userId, { at: begun, nextAt, lookedTo: begun, problem: null, next: new Date(now().getTime() + (more || looked.taken > 0 || reading.coming ? SOON : EVERY)) })
    },
    { name: 'knowledge.meetings.look_end', ...own },
  )
  return looked

  /** Writes down the meetings that a choice is for, and what becomes of each. */
  async function find(meetings: MeetingsOfPerson): Promise<number> {
    if (choices.length === 0) return 0
    const since = Math.min(...choices.map(sinceOf))
    const from = new Date(Math.max(begun.getTime() - L.lookBackDays * DAY, since, (lookedTo?.getTime() ?? 0) - AGAIN_BACK))
    const there = await meetings.between(from, begun)
    const byProject = Map.groupBy(choices, (c) => c.projectId)
    const wanted = there.flatMap((meeting) => [...byProject.values()].flatMap((of) => {
      const choice = choiceFor(meeting, of)
      return choice ? [{ meeting, choice }] : []
    }))
    const known = await deps.db.withOrg(orgId, (tx) => knownArrivals(tx, userId, connectionId, [...new Set(wanted.map((w) => w.meeting.externalId))]), { name: 'knowledge.meetings.known', ...own })
    const people = new Map<string, Participant[] | null>()
    let count = 0
    const oneByOne = errorsOfOne()
    for (const { meeting, choice } of wanted) {
      if (known.has(`${choice.projectId}/${meeting.externalId}`)) continue
      // whoever is left out here is found by the next look, which goes a day back
      await oneByOne(async () => {
        if (meeting.endedAt > begun && !(await isReady(meetings, meeting))) return
        if (!people.has(meeting.externalId)) people.set(meeting.externalId, await whoWas(meetings, meeting))
        const outside = outsideAmong(people.get(meeting.externalId)!, ours)
        // nobody is asked whether people from outside know about a transcript that cannot be had
        const there = outside.count === null && choice.kind !== 'ask' && !choice.outsideAgreedAt ? await meetings.transcript(meeting) : null
        if (await store(meeting, choice, outside, there === 'closed' ? 'closed_there' : there === 'off' ? 'not_allowed_there' : null)) count += 1
      })
    }
    return count
  }

  /** Whether the meeting is new: the person may have stopped the choice since this look began. `reason`: why its transcript cannot be had yet. */
  function store(meeting: MeetingThere, choice: ChoiceRow, outside: Outside, reason: ArrivalRow['reason']): Promise<boolean> {
    const state = reason ? 'refused' : choice.kind === 'ask' || (choice.kind === 'words' && meeting.isPrivate) ? 'asked' : isOutside(outside) && !choice.outsideAgreedAt ? 'outside' : 'waiting'
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await choicesOf(tx, userId, { connectionId })).some((c) => c.id === choice.id)) return false
        await insertArrival(tx, userId, {
          projectId: choice.projectId,
          connectionId,
          externalId: meeting.externalId,
          ref: meeting.ref,
          url: meeting.url,
          name: meeting.name,
          seriesKey: meeting.series?.key ?? null,
          series: meeting.series?.name ?? null,
          startedAt: meeting.startedAt,
          endedAt: meeting.endedAt,
          outsideCount: outside.count,
          outsideNames: outside.names,
          state,
          reason,
          isPrivate: choice.isPrivate,
          agreedAt: choice.agreedAt,
          outsideAgreedAt: choice.outsideAgreedAt,
          foundAt: begun,
          nextTryAt: state === 'waiting' ? begun : reason ? mendedAt(meeting.endedAt, now()) : null,
        })
        if (choice.kind === 'series' && meeting.name) await renameChoice(tx, choice.id, meeting.name)
        if (state === 'asked' || state === 'outside') await ask(tx, choice.projectId, state, meeting)
        return true
      },
      { name: 'knowledge.meetings.found', ...own },
    )
  }

  /** Who was in the meeting; null: the place does not say, or has not for two hours. */
  async function whoWas(meetings: MeetingsOfPerson, meeting: Pick<MeetingThere, 'externalId' | 'ref' | 'startedAt' | 'endedAt'>): Promise<Participant[] | null> {
    try {
      return await meetings.participants(meeting)
    } catch (err) {
      if (!isAboutOne(err) || now().getTime() < meeting.endedAt.getTime() + COUNTED_AFTER) throw err
      return null
    }
  }

  /** Does the work for one meeting after the other. An error about one of them is told to `failed`, and the third in a row ends the look. */
  function errorsOfOne(): (work: () => Promise<void>, failed?: () => Promise<void>) => Promise<void> {
    let inARow = 0
    return async (work, failed) => {
      try {
        await work()
        inARow = 0
      } catch (err) {
        if (!isAboutOne(err) || ++inARow >= IN_A_ROW) throw err
        await failed?.()
      }
    }
  }

  /** Tells the person that a meeting waits for them, once. */
  async function ask(tx: OrgTx, projectId: string, state: 'asked' | 'outside', meeting: Pick<MeetingThere, 'externalId' | 'startedAt'>): Promise<void> {
    await deps.notifier.notify(tx, {
      type: 'specs.meeting.waits',
      orgId,
      recipients: [userId],
      payload: { projectId, projectKey: await projectKeyOf(tx, projectId), kind: state, on: meeting.startedAt.toISOString() },
      dedupeKey: `specs-meeting-waits:${projectId}:${state}:${digestOf(meeting.externalId)}`,
    })
  }

  /** Takes the meetings whose transcript is there now; the others are asked for again. */
  async function take(meetings: MeetingsOfPerson): Promise<number> {
    const waiting = await deps.db.withOrg(orgId, (tx) => waitingArrivals(tx, userId, connectionId, begun, PER_LOOK), { name: 'knowledge.meetings.waiting', ...own })
    let taken = 0
    const oneByOne = errorsOfOne()
    for (const meeting of waiting) {
      const again = { nextTryAt: mendedAt(meeting.endedAt, now()) }
      await oneByOne(
        async () => {
          const found = await meetings.transcript(meeting)
          if (typeof found !== 'string') {
            const one = await takeOne(meetings, meeting, found.parts, found.url ?? null)
            if (one === 'taken') taken += 1
            if (one !== 'nothing_said') return
          }
          if (found === 'gone') return settle(meeting, { state: 'refused', reason: 'gone' })
          if (found === 'closed') return settle(meeting, { state: 'refused', reason: 'closed_there', ...again })
          if (found === 'off') return settle(meeting, { state: 'refused', reason: 'not_allowed_there', ...again })
          if (!isLate(meeting, found === 'open' ? DAY : AFTER_FOUND)) return settle(meeting, { state: 'waiting', nextTryAt: new Date(now().getTime() + EVERY - SOON) })
          if (await meetings.isAtItsTime(meeting)) return settle(meeting, { state: 'none' })
          await deps.db.withOrg(orgId, (tx) => forgetArrival(tx, meeting), { name: 'knowledge.meetings.moved', ...own })
        },
        () => settle(meeting, isLate(meeting, AFTER_FOUND) ? { state: 'refused', reason: 'unreadable', ...again } : { state: 'waiting', ...again }),
      )
    }
    return taken
  }

  /** Nobody waits any longer. A place may list a meeting only a day after its end: from then on it has `sinceFound`. */
  function isLate({ endedAt, foundAt }: Pick<ArrivalRow, 'endedAt' | 'foundAt'>, sinceFound: number): boolean {
    return now().getTime() > Math.max(endedAt.getTime() + L.transcriptHours * HOUR, foundAt.getTime() + sinceFound)
  }

  /** Changes the meeting unless its person did so meanwhile, or its project became read only: then it waits as it is until that is opened again (RPL-9). */
  async function settle(meeting: ArrivalRow, change: Omit<ArrivalChange, 'at'>): Promise<void> {
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        const row = await lockArrival(tx, userId, meeting.id)
        if (row?.state !== meeting.state || (await isReadOnly(tx, row.projectId))) return
        await changeArrival(tx, row, { ...change, at: now() })
        if (change.state === 'outside') await ask(tx, row.projectId, 'outside', row)
      },
      { name: 'knowledge.meetings.settle', ...own },
    )
  }

  /** `nothing_said`: the place has a transcript of it in which nobody said a word, or not yet. */
  async function takeOne(meetings: MeetingsOfPerson, meeting: ArrivalRow, parts: readonly TranscriptPart[], url: string | null): Promise<'taken' | 'not_taken' | 'nothing_said'> {
    const actor = { userId }
    const read = await transcriptOf(parts).catch((err: unknown) => {
      if (err instanceof TranscriptsOff) return null
      throw err
    })
    if (!read) {
      await settle(meeting, { state: 'refused', reason: 'not_allowed_there', nextTryAt: mendedAt(meeting.endedAt, now()) })
      return 'not_taken'
    }
    if (read.lines === 0) return 'nothing_said'
    if (!meeting.outsideAgreedAt) {
      const strangers = strangersIn(read.speakers, await whoWas(meetings, meeting))
      if (isOutside(strangers)) {
        await settle(meeting, { state: 'outside', outsideCount: strangers.count, outsideNames: strangers.names })
        return 'not_taken'
      }
    }
    if (await deps.db.withOrg(orgId, async (tx) => (await broughtToday(tx, userId, now())) >= L.perPersonDay, { name: 'knowledge.meetings.today', ...own })) {
      await settle(meeting, { state: 'refused', reason: 'too_many' })
      return 'not_taken'
    }
    if (meeting.isPrivate) {
      const refused = await takeForOneself({ objects: deps.objects, ctx: deps.knowledge, now }, orgId, actor, place, meeting, read.vtt)
      if (refused) await settle(meeting, { state: 'refused', reason: refused })
      return refused === null ? 'taken' : 'not_taken'
    }
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        await lockKnowledge(tx)
        const row = await lockArrival(tx, userId, meeting.id)
        if (row?.state !== meeting.state || row.isPrivate || (await isReadOnly(tx, row.projectId))) return 'not_taken'
        const refused = await tx.readFilesAs('platform', () => takeIntoProject(tx, deps.knowledge, actor, place, row, url, now()))
        await changeArrival(tx, row, refused ? { state: 'refused', reason: refused, at: now() } : { state: 'taken', at: now() })
        return refused === null ? 'taken' : 'not_taken'
      },
      { name: 'knowledge.meetings.take', ...own },
    )
  }

  /**
   * Somebody from outside may have come after the meeting was found, or into one that went on longer. Teams says who was invited, and the
   * transcript who spoke; where the company there does not let us know who spoke, nobody can say it.
   */
  function strangersIn(speakers: readonly string[], people: readonly Participant[] | null): Outside {
    if (kind !== 'teams_meetings') return outsideAmong(people, ours)
    if (speakers.length === 0) return { count: null, names: [] }
    const names = uninvited(speakers, people, ours)
    return { count: names.length, names }
  }

  /** `looked_to` stays, so that the next look that works begins where the last one that did ended. */
  async function failed(err: unknown): Promise<Looked> {
    if (err instanceof SignInNeeded) {
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          // unless they signed in again meanwhile
          if (await storeLook(tx, connectionId, userId, { at: begun, nextAt, problem: 'sign_in', next: null })) await tell(tx, kind, choices)
        },
        { name: 'knowledge.meetings.signed_out', ...own },
      )
      return { ...looked, result: 'signed_out' }
    }
    if (!(err instanceof ConnectionProblem) && !(err instanceof ApiError)) throw err
    const busy = err instanceof BusyProblem
    await deps.db.withOrg(orgId, (tx) => storeLook(tx, connectionId, userId, { at: begun, nextAt, problem: err.code, next: againAt(busy ? err.retryAfter : null, now()), waits: busy }), { name: 'knowledge.meetings.look_failed', ...own })
    return { ...looked, result: busy ? 'busy' : 'failed' }
  }
}

/** `knowledge.meetings_due`, every minute: one look for each person whose time it is. */
export async function lookForDue(deps: Pick<LookDeps, 'db' | 'connections'>): Promise<number> {
  const now = new Date(deps.connections.now())
  const due = await deps.db.system(
    'knowledge.sync',
    (tx) => tx.named('knowledge.meetings.due_looks')<Who>`
      select p.org_id as "orgId", p.connection_id as "connectionId", p.user_id as "userId" from connected_system_people p join organizations o on o.id = p.org_id
      where p.next_look_at <= ${now} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null order by p.next_look_at limit ${BATCH}`,
    { name: 'knowledge.meetings.due' },
  )
  let queued = 0
  for (const { orgId, connectionId, userId } of due) {
    if (deps.connections.meetings?.(orgId) !== true || !deps.connections.enabled(orgId)) continue
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        // the look says itself when the next one is; if it never ends, there is another one then
        await nextLookAt(tx, connectionId, userId, new Date(now.getTime() + AWAITED))
        await enqueueMeetingsLook(tx, { connectionId, userId }, now)
      },
      { name: 'knowledge.meetings.queue_look' },
    )
    queued += 1
  }
  return queued
}

export function registerMeetingJobs(registry: JobRegistry, deps: Omit<LookDeps, 'db'>): void {
  if (registry.has(MEETINGS_LOOK_JOB)) return
  registry.register(MEETINGS_LOOK_JOB, {
    samplePayload: { connectionId: '0195d8a4-6c1e-7a00-8000-000000000001', userId: '0195d8a4-6c1e-7a00-8000-000000000002' },
    maxAttempts: 1,
    async handler({ connectionId, userId }, ctx) {
      if (!ctx.orgId || typeof connectionId !== 'string' || typeof userId !== 'string') throw new TypeError(`${MEETINGS_LOOK_JOB}: payload needs connectionId and userId`)
      const looked = await lookFor({ ...deps, db: ctx.db, connections: { ...deps.connections, db: ctx.db } }, { orgId: ctx.orgId, connectionId, userId }, ctx.signal)
      ctx.log.info('Meetings looked for', { event: 'knowledge.meetings_looked', connection_id: connectionId, ...looked })
    },
  })
  registry.register(MEETINGS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await lookForDue({ ...deps, db: ctx.db })
    },
  })
}

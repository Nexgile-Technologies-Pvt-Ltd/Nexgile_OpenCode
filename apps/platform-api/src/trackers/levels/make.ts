/**
 * The job `trackers.levels` `{ trackerId, specId, failures }` makes the tickets of a spec that are missing in a tracker: the
 * epic, its stories and their tasks, each after the one it is put under.
 *
 * - **What is next is worked out before each ticket**, from the spec and its work items as they are at that moment
 *   (`toMake`), so a job that ends in between is gone on with, and nothing is made twice.
 * - **An answer that was lost**: the ticket is noted before the tracker is asked (`plan_tickets`, and `making` for a work item).
 *   It is found by its title once it is in the copy. Ten minutes later, and once the copy was read whole since, it counts as not
 *   made. What would be under it waits.
 * - **What the tracker refuses** is kept with its words, and the others are made without it and without what would be below
 *   it. Without the epic nothing is made, and after five refusals more than tickets made it stops: the reason is the same
 *   for all of them then.
 * - **The tickets are the person's who asked**: who may not change the project's work items any more makes none.
 * - Stop, the kill switches, "please wait" and a token that has ended count as for the sending (send/send.ts).
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { openConnection } from '../../knowledge/connections/service.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { findOpenProject, type SpecsCheck } from '../../specs/authz.ts'
import { readItem } from '../../specs/work-items/records.ts'
import { addLink, requireRoomForLink, type WorkItemActor, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { ticketAddress } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { mappingOf } from '../mappings.ts'
import { rememberWants } from '../new-fields.ts'
import { clientOf as productClient, productOf, READ_NOW } from '../products.ts'
import { connectionProblem, PASSES, waitUntil } from '../read.ts'
import { finishMade, noteMade, startMaking } from '../send/making.ts'
import { sendSoon } from '../send/queue.ts'
import { titleThere } from '../send/rules.ts'
import { madeNothing } from '../send/make.ts'
import { openWriter, readAgain, type SendDeps, type SendOptions } from '../send/send.ts'
import { writerOf } from '../send/store.ts'
import { findTracker, heldUntil, holdTracker, isUuid, type TrackerRow } from '../store.ts'
import { syncOf } from '../sync/store.ts'
import type { NewTicket } from '../writer.ts'
import { enqueueFollow, enqueueLevels, TRACKER_LEVELS_JOB } from './queue.ts'
import { aboveOf, EPIC, levelOptions, refOf, taskType, toMake, type LevelOptions, type Next } from './rules.ts'
import { countMade, endRun, findLost, keepRun, levelsOf, noteAnswer, noteAsked, postponeRun, runOf, takeRun } from './store.ts'

const TURN_MS = 20_000
/** An answer that was lost: the copy is looked at again so often. */
const LOOK_MS = 60_000
/** So many refusals more than tickets made say that the next one is refused too. */
const REFUSED_MAX = 5
const WORDS_CHARS = 400

export type LevelsOutcome = 'done' | 'went_on' | 'waiting' | 'stopped' | 'off'
export interface LevelsDeps extends SendDeps {
  /** Whether a person may do something in a project now. */
  check: SpecsCheck
  /** Whether requirements can be "not now" (`specs.scope`). */
  scope(orgId: string, userId: string | null): boolean
}
export type LevelsContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'attempt' | 'maxAttempts'>

/** The page of a spec with its stories and tasks. */
export async function planAddress(tx: OrgTx, publicUrl: string, projectId: string): Promise<(specSlug: string) => string> {
  const [row] = await tx.named('trackers.levels.address')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  const base = publicUrl.replace(/\/+$/, '')
  return (specSlug) => (row ? `${base}/o/${encodeURIComponent(row.slug)}/specs/${encodeURIComponent(row.key)}/s/${encodeURIComponent(specSlug)}/plan` : base)
}

/** Whether tickets of the project can be made and changed now. */
export async function takesTickets(tx: OrgTx, tracker: TrackerRow): Promise<boolean> {
  if (tracker.state !== 'active' || !tracker.connectionId || !(await findOpenProject(tx, tracker.projectId))) return false
  const sync = await syncOf(tx, tracker.id)
  return sync.on && sync.sending && (await writerOf(tx, tracker.connectionId)) !== null
}

export const levelTypesOf = async (tx: OrgTx, tracker: TrackerRow): Promise<LevelOptions> => {
  // a type that the project had once has no level that is known, and no new ticket can be of it
  const now = new Set((tracker.shape.types ?? []).map((t) => t.id))
  return levelOptions((await mappingOf(tx, tracker)).mapping.types.filter((t) => now.has(t.id)))
}

interface Step {
  next: Next
  ticket: NewTicket
  /** The row of an epic or a story. */
  row: string | null
}

export function createLevelsHandler(deps: LevelsDeps, options: SendOptions = {}) {
  const random = options.random ?? Math.random
  const clientOf = options.client ?? productClient

  return async function levels(payload: Record<string, unknown>, ctx: LevelsContext): Promise<LevelsOutcome> {
    const { trackerId, specId, failures } = payload
    if (!ctx.orgId || !isUuid(trackerId) || !isUuid(specId) || typeof failures !== 'number' || !Number.isInteger(failures) || failures < 0) throw new TypeError(`${TRACKER_LEVELS_JOB}: payload needs trackerId, specId and failures`)
    const orgId = ctx.orgId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `trackers.${name}` })
    if (!deps.enabled(orgId)) {
      await inTx('levels_postpone', (tx) => postponeRun(tx, trackerId, specId, new Date(ctx.now().getTime() + LOOK_MS)))
      return 'off'
    }
    const c: WorkItemsContext = { audit: deps.auditSink, now: () => ctx.now().getTime(), ...(deps.onActivityJob ? { onActivityJob: deps.onActivityJob } : {}), logger: ctx.log }
    const until = performance.now() + (options.turnMs ?? TURN_MS)
    const holder = Bun.randomUUIDv7()

    const ready = await inTx('levels_take', async (tx) => {
      const tracker = await findTracker(tx, trackerId)
      if (!tracker || !(await takeRun(tx, trackerId, specId, true, holder, ctx.now()))) return null
      const run = (await runOf(tx, trackerId, specId))!
      const stopped = async (problem: string) => {
        await endRun(tx, trackerId, specId, holder, { state: 'stopped', problem })
        await record(tx, tracker, run.askedBy, 'stopped')
        return 'stopped' as const
      }
      if (!(await takesTickets(tx, tracker))) return stopped('sending_off')
      const by = run.askedBy
      if (!by || !(await deps.check(tx, { userId: by, source: 'person' }, 'workItem.write', { projectId: tracker.projectId, specId }).then(() => true, refusedToPerson))) return stopped('person_gone')
      const held = await heldUntil(tx, tracker, ctx.now(), null)
      if (held) {
        await endRun(tx, trackerId, specId, holder, { nextAt: held, problem: 'too_many_requests' })
        await enqueueLevels(tx, trackerId, specId, failures, held)
        return 'waiting' as const
      }
      return { tracker, by, types: run.types, fields: run.fields, kinds: await levelTypesOf(tx, tracker), planUrl: await planAddress(tx, deps.publicUrl, tracker.projectId), policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null }
    })
    if (ready === null) return 'off'
    if (typeof ready === 'string') return ready
    const { tracker, by, types, fields, kinds, planUrl, policy } = ready
    const actor: WorkItemActor = { userId: by, source: 'person' }
    const { nests } = productOf(tracker.kind).levels
    /** Tickets that are not in the copy yet. */
    let unread: string[] = []

    const end = async (of: { outcome: Exclude<LevelsOutcome, 'off'>; until?: Date; problem?: string; failures?: number }): Promise<LevelsOutcome> => {
      await inTx('levels_end', async (tx) => {
        const over = of.outcome === 'done' || of.outcome === 'stopped'
        if (!(await endRun(tx, trackerId, specId, holder, { ...(over ? { state: of.outcome as 'done' | 'stopped' } : {}), nextAt: of.until ?? null, problem: of.problem ?? null }))) return
        if (!over) return enqueueLevels(tx, trackerId, specId, of.failures ?? 0, of.until)
        await record(tx, tracker, by, of.outcome as 'done' | 'stopped')
        await enqueueFollow(tx, trackerId, specId)
      })
      ctx.log.info('Tickets of a spec made in a tracker', { event: 'trackers.levels', org_id: orgId, tracker_id: trackerId, spec_id: specId, outcome: of.outcome, reason: of.problem })
      return of.outcome
    }

    try {
      const writer = await openWriter(deps.connections, orgId, tracker, ctx.signal)
      const reader = clientOf(tracker.kind, await openConnection(deps.connections, orgId, tracker.connectionId!, ctx.signal))
      while (!ctx.signal.aborted && performance.now() < until) {
        const step = await inTx('levels_next', nextStep)
        if (typeof step === 'string') {
          await readMade(reader)
          if (step === 'waits') return await end({ outcome: 'waiting', until: new Date(ctx.now().getTime() + LOOK_MS), problem: 'unreachable' })
          return await end(step === 'done' ? { outcome: 'done' } : { outcome: 'stopped', problem: step })
        }
        await make(writer, step)
        if (unread.length >= READ_NOW) await readMade(reader)
      }
      await readMade(reader)
      return await end({ outcome: 'went_on' })
    } catch (err) {
      const problem = connectionProblem(err)
      if (problem && PASSES.has(problem.code)) return end({ outcome: 'waiting', until: waitUntil(problem, failures, ctx.now(), random), problem: problem.code, failures: Math.min(failures + 1, 1_000) })
      if (problem) return end({ outcome: 'stopped', problem: problem.code })
      ctx.log.warn('Tickets of a spec could not be made', { event: 'trackers.levels_error', tracker_id: trackerId, spec_id: specId, attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })
      if (ctx.attempt >= ctx.maxAttempts) return end({ outcome: 'stopped', problem: 'internal' })
      await inTx('levels_end', (tx) => endRun(tx, trackerId, specId, holder, {}))
      throw new TrackerError('internal')
    }

    /** The next ticket, noted as asked for. `done`: nothing is missing; `waits`: only what an answer is awaited for; else why it stops. */
    async function nextStep(tx: OrgTx): Promise<Step | 'done' | 'waits' | 'sending_off' | 'refused'> {
      const now = ctx.now()
      if (!deps.enabled(orgId) || !(await keepRun(tx, tracker.id, specId as string, holder, now)) || !(await takesTickets(tx, tracker))) return 'sending_off'
      await findLost(tx, tracker.id, specId as string)
      const [here, run] = [await levelsOf(tx, tracker, specId as string, { scope: deps.scope(orgId, by), now, planUrl }), (await runOf(tx, tracker.id, specId as string))!]
      if (!here) return 'done'
      const without = new Set(run.refused.map((r) => r.ref))
      if (without.has(EPIC) || run.refused.length - run.made >= REFUSED_MAX) return 'refused'
      const { next: all, waits } = toMake(here, types, without)
      const next = all[0]
      if (!next) return waits ? 'waits' : 'done'

      const type = next.level === 'task' ? taskType(kinds, types.task!, next.task.type, Boolean(next.story?.ticket)) : kinds[next.level].find((t) => t.id === types[next.level])
      const title = titleThere(next.level === 'epic' ? here.spec.title : next.level === 'story' ? next.story.title || `Requirement ${next.story.id}` : next.task.title)
      const refuse = async (words: string) => {
        await countMade(tx, tracker.id, specId as string, { ref: refOf(next), level: next.level, title, words })
        return nextStep(tx)
      }
      if (!type) return refuse('The project has no such type any more.')
      const ticket = { project: tracker.externalId, type: type.id, title, epic: next.level === 'epic', above: aboveOf(next, here, type, nests), epicField: tracker.shape.epicField ?? null, fields: Object.hasOwn(fields, type.id) ? fields[type.id]! : {} }
      if (next.level !== 'task') {
        const row = here.rows.get(next.level === 'epic' ? EPIC : next.story.id)
        const id = await noteAsked(tx, { trackerId: tracker.id, specId: here.spec.id, level: next.level, storyId: next.level === 'epic' ? '' : next.story.id, title: next.level === 'epic' ? '' : next.story.title, ticketTitle: title, instead: row?.id ?? null }, now)
        return { next, row: id, ticket: { ...ticket, purpose: next.level === 'epic' ? here.epicText : (here.storyTexts.get(next.story.id) ?? '') } }
      }
      const item = (await readItem(tx, next.task.itemId, { forUpdate: true }))!
      const full = await requireRoomForLink(tx, c, item.id, 'external').then(() => null, (err: unknown) => {
        if (err instanceof ApiError) return err.message
        throw err
      })
      if (full !== null) return refuse(full)
      // too many tickets are on their way: their answers come first
      if ((await startMaking(tx, tracker, item.id, title, now)) !== null) return 'waits'
      return { next, row: null, ticket: { ...ticket, purpose: item.purpose } }
    }

    async function make(writer: Awaited<ReturnType<typeof openWriter>>, { next, row, ticket }: Step): Promise<void> {
      const noted = (tx: OrgTx, made: { id: string; key: string } | null) => (next.level === 'task' ? noteMade(tx, tracker.id, next.task.itemId, made?.id ?? null) : noteAnswer(tx, row!, made))
      const answer = await writer.create(ticket).catch(async (err: unknown) => {
        const problem = connectionProblem(err)
        if (problem && madeNothing(problem)) await inTx('levels_not_made', (tx) => noted(tx, null))
        throw err
      })
      await inTx('levels_made', async (tx) => {
        const made = 'id' in answer ? answer : null
        // the making first, as the next step of it and a person who asks for the tickets have it
        await runOf(tx, tracker.id, specId as string, { lock: true })
        const item = next.level === 'task' ? await readItem(tx, next.task.itemId, { forUpdate: true }) : null
        await noted(tx, made)
        // what no description of the project told: the next one who asks is asked for it
        if ('wants' in answer && answer.wants) await rememberWants(tx, tracker.id, ticket.type, answer.wants)
        if (made && item) await addLink(tx, c, actor, item.id, { kind: 'external', url: ticketAddress(tracker.address, made.key) })
        await countMade(tx, tracker.id, specId as string, made ? null : { ref: refOf(next), level: next.level, title: ticket.title, words: ('words' in answer ? answer.words : '').slice(0, WORDS_CHARS) })
      })
      if ('id' in answer) unread.push(answer.id)
    }

    /** Brings the new tickets into the copy, and joins those of work items with their items: these then get the items' other values. */
    async function readMade(reader: ReturnType<typeof productClient>): Promise<void> {
      if (unread.length === 0) return
      await readAgain(ctx.db, orgId, tracker, reader, unread, policy, ctx.now)
      unread = []
      await inTx('levels_join', async (tx) => {
        await holdTracker(tx, tracker.id)
        if ((await finishMade(tx, c, tracker)) > 0) await sendSoon(tx, tracker.id)
      })
    }

    async function record(tx: OrgTx, of: TrackerRow, person: string | null, outcome: 'done' | 'stopped'): Promise<void> {
      const run = await runOf(tx, of.id, specId as string)
      await deps.auditSink.record(
        { action: 'specs.tracker.spec_tickets_made', orgId, actor: person ? { type: 'user', id: person } : { type: 'system', id: null }, target: { type: 'tracker_project', id: of.id }, outcome: 'success', details: { project_id: of.projectId, spec_id: specId as string, made: run?.made ?? 0, refused: run?.refused.length ?? 0, stopped: outcome === 'stopped' }, requestId: null, ip: null, userAgent: null },
        tx,
      )
    }
  }
}

/** The person may not any more; anything else is a fault. */
const refusedToPerson = (err: unknown): false => {
  if (err instanceof ApiError) return false
  throw err
}

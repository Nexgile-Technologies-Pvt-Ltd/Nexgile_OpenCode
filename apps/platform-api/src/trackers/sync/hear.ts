/**
 * JSY-2.1 (#1090): the job `trackers.hear` `{ trackerId, failures }` reads the tickets that a webhook named (webhook.ts), 50
 * at a time, stores them in the copy like a run does and applies them. It asks for a ticket once, however many messages
 * named it. A ticket that the tracker does not show in the project any more is marked as gone, after a look that the project
 * itself is still shown. When the tracker wants us to wait, the job waits as long as a run would; when that does not help, or
 * only a person can, the names are dropped: the runs go on, and they find every change.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { PersonalDataPolicy, TrackerConnectionKind } from '@nexgile/platform-client'
import { noteGone } from '../../automations/ticket-starts/news.ts'
import { noteRead } from '../../automations/ticket-starts/seen.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { noteConnection, openConnection, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { findOpenProject } from '../../specs/authz.ts'
import type { LabelsPutOn, TrackerClient } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { commentRuleOf, readingOf } from '../comments.ts'
import { markTheseGone, rowOf, storeTickets } from '../items.ts'
import { withFormerKeys } from '../keys.ts'
import { mayReadProject } from '../places.ts'
import { clientOf as productClient, READ_NOW } from '../products.ts'
import { connectionProblem, NOT_THE_CONNECTION, PASSES, waitUntil, type TrackerMetrics } from '../read.ts'
import { commentsMissed, copiedFieldsOf, findTracker, heldUntil, holdTracker, isUuid, type TrackerRow } from '../store.ts'
import { applyTickets, type ApplyDeps } from './apply.ts'
import { answerLabeled, labelsToAsk, type LabelToAsk } from './labeled.ts'
import { enqueueHear, TRACKER_HEAR_JOB } from './queue.ts'
import { forgetHints, hearNext, hints, moreToHear, stopHearing, syncOf } from './store.ts'

const HEAR_TURN_MS = 20_000
/** Tries in a row that came to nothing: some minutes, within which a run has found the changes. */
const FAILURES_MAX = 8

export interface HearDeps {
  connections: ConnectionDeps
  apply: ApplyDeps
  /** JSY-3: the kill switch `specs.tracker_comments`. */
  comments(orgId: string): boolean
  metrics?: TrackerMetrics
}
export interface HearOptions {
  turnMs?: number
  random?: () => number
  client?: (kind: TrackerConnectionKind, session: ConnectionSession) => TrackerClient
}

export type HearOutcome = 'done' | 'went_on' | 'waiting' | 'stopped'

type HearContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'attempt' | 'maxAttempts'>

export function createHearHandler(deps: HearDeps, options: HearOptions = {}) {
  const random = options.random ?? Math.random
  const clientOf = options.client ?? productClient

  return async function hear(payload: Record<string, unknown>, ctx: HearContext): Promise<HearOutcome> {
    const { trackerId, failures } = payload
    if (!ctx.orgId || !isUuid(trackerId) || typeof failures !== 'number' || !Number.isInteger(failures) || failures < 0) throw new TypeError(`${TRACKER_HEAR_JOB}: payload needs trackerId and failures`)
    const orgId = ctx.orgId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `trackers.${name}` })
    const until = performance.now() + (options.turnMs ?? HEAR_TURN_MS)

    const stop = async (reason: string): Promise<HearOutcome> => {
      await inTx('hear_stop', (tx) => stopHearing(tx, trackerId))
      ctx.log.info('Tickets that a webhook named are left to the next run', { event: 'trackers.hear_stopped', org_id: orgId, tracker_id: trackerId, reason })
      return 'stopped'
    }
    /** The job once more, now or later. */
    const again = (at: Date, tries: number, wait: boolean) =>
      inTx('hear_again', async (tx) => {
        await hearNext(tx, trackerId, at)
        await enqueueHear(tx, trackerId, tries, wait ? at : undefined)
      })
    const waiting = async (code: string, at: Date, tries: number): Promise<HearOutcome> => {
      await again(at, tries, true)
      deps.metrics?.waits.inc({ reason: code })
      return 'waiting'
    }

    const ready = await inTx('hear_take', async (tx) => {
      const tracker = await findTracker(tx, trackerId)
      if (!tracker || tracker.state !== 'active' || !tracker.connectionId || !(await syncOf(tx, trackerId)).on || !(await findOpenProject(tx, tracker.projectId))) return null
      return { tracker, held: await heldUntil(tx, tracker, ctx.now(), null), policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null }
    })
    if (!ready || !deps.apply.enabled(orgId)) return stop('off')
    const { tracker, held, policy } = ready
    if (held) return waiting('connection_waits', held, failures)

    try {
      const client = await openClient(tracker)
      for (;;) {
        const named = await inTx('hints', (tx) => hints(tx, trackerId, READ_NOW))
        if (named.length > 0 && !(await readThese(client, tracker, named, policy))) return stop('off')
        const applied = await applyTickets(deps.apply, { ...ctx, orgId }, trackerId)
        if (applied.results.failed > 0) ctx.log.warn('Work items could not be changed as their tickets say', { event: 'trackers.hear_failed', tracker_id: trackerId, pairs: applied.results.failed })
        const over = ctx.signal.aborted || performance.now() >= until
        const more = await inTx('hear_end', async (tx) => {
          const left = await moreToHear(tx, trackerId)
          await hearNext(tx, trackerId, left ? ctx.now() : null)
          if (left && over) await enqueueHear(tx, trackerId)
          return left
        })
        if (!more) return 'done'
        if (over) return 'went_on'
      }
    } catch (err) {
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      if (!problem) {
        ctx.log.warn('Tickets that a webhook named could not be read', { event: 'trackers.hear_error', tracker_id: trackerId, attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })
        if (ctx.attempt < ctx.maxAttempts) throw new TrackerError('internal')
        return stop('internal')
      }
      if (problem instanceof ConnectionProblem) {
        if (PASSES.has(problem.code) && failures + 1 < FAILURES_MAX) return waiting(problem.code, waitUntil(problem, failures, ctx.now(), random), failures + 1)
        if (!NOT_THE_CONNECTION.has(problem.code)) await noteConnection(deps.connections, orgId, tracker.connectionId!, problem.code)
      }
      return stop(problem.code)
    }

    async function openClient(of: TrackerRow) {
      const session = await openConnection(deps.connections, orgId, of.connectionId!, ctx.signal)
      const client = clientOf(of.kind, session)
      return {
        some: client.some,
        labelsPut: client.labelsPut,
        /** Whether the tracker shows the project, and the connection may read it: no ticket of another is marked. */
        async shows(): Promise<boolean> {
          const project = await client.project(of.externalId)
          return project !== null && mayReadProject(session.config, project)
        },
      }
    }

    /** False when the project was closed while the tracker was asked: nothing is stored then. */
    async function readThese(client: Awaited<ReturnType<typeof openClient>>, of: TrackerRow, named: Awaited<ReturnType<typeof hints>>, hide: PersonalDataPolicy | null): Promise<boolean> {
      const asked = ctx.now()
      const on = deps.comments(orgId)
      const comments = on && readingOf(of.config) !== 'none'
      const ids = named.map((h) => h.externalId)
      const tickets = await client.some(ids, { project: of.externalId, fields: copiedFieldsOf(of).map((f) => f.id), epicField: of.shape.epicField ?? null, sprintField: of.shape.sprintField ?? null, comments })
      const found = new Set(tickets.map((t) => t.externalId))
      const missing = ids.filter((id) => !found.has(id))
      if (missing.length > 0 && !(await client.shows())) throw new TrackerError('project_gone')
      const asks = client.labelsPut ? Map.groupBy(await inTx('labels_to_ask', (tx) => labelsToAsk(tx, of.id, [...found])), (l) => l.externalId) : new Map<string, LabelToAsk[]>()
      const histories = new Map<string, LabelsPutOn[]>()
      for (const id of asks.keys()) histories.set(id, await client.labelsPut!(of.externalId, id))
      const rows = tickets.map((t) => rowOf(withFormerKeys(t, of), hide, commentRuleOf(of.config)))
      const stored = await inTx('heard', async (tx) => {
        await holdTracker(tx, of.id)
        if (!(await findOpenProject(tx, of.projectId))) return null
        for (const [id, asked] of asks) await answerLabeled(tx, of.id, id, asked, histories.get(id)!)
        const counts = await storeTickets(tx, of.id, rows, ctx.now())
        await noteRead(tx, of, tickets, ctx.now())
        if (!on) await commentsMissed(tx, of.id)
        const gone = missing.length > 0 ? await markTheseGone(tx, of.id, missing, asked, ctx.now()) : 0
        if (gone > 0) await noteGone(tx, of.id, ctx.now())
        await forgetHints(tx, of.id, named)
        return { ...counts, gone }
      })
      if (!stored) return false
      for (const result of ['added', 'changed', 'unchanged', 'refused', 'gone'] as const) if (stored[result] > 0) deps.metrics?.tickets.inc({ result }, stored[result])
      return true
    }
  }
}

/**
 * JSY-1.1 (#1087): reading a tracker's project into the copy, by jobs, after the pattern of the sync of document sources
 * (SRC-5, knowledge/sync.ts). It knows runs, pages and tickets; how a tracker is asked is its client's (client.ts).
 *
 * - **A run** goes through three phases. `preparing` reads the project's name, its types, statuses, fields and links, and
 *   how many tickets there are; `reading` the tickets, page after page in the order of their ids; `checking` compares the
 *   ids: a ticket that is missing here is read, one that the tracker does not show any more is marked `gone`.
 *   Every run that reads everything ends with the check, one that a person asked for, one a day, and one after which the
 *   number of tickets is not the tracker's.
 * - **A turn** (`trackers.read`) lasts about `READ_TURN_MS`, then the job goes to the end of the line. Each page is stored in one
 *   transaction with the bookmark behind it, so a stop loses at most the page that was being read, and a ticket is known
 *   by its id, so none is there twice.
 * - **No transaction is open while the tracker is asked**, so a slow tracker holds no database connection.
 * - **Waiting**: a tracker that says it is asked too much, or that does not answer, gets no request before the time it
 *   named (`Retry-After`), or for 2 seconds, 4 seconds and so on up to 5 minutes, with some chance in it so that runs do not
 *   come back together. The other runs through the same connection wait with it. The run says why it waits and until when.
 * - **What only a person can mend** (a refused token, a project that is closed or gone) ends the run at once with its reason,
 *   and the connection says so too. The next run goes on at the bookmark.
 * - **A project that is not there marks no ticket as gone**: a lost right looks the same as a deleted project.
 * - **Schedule** (`trackers.due`, every minute): each active project once an hour, at a minute of its own, or every five
 *   minutes while its work items are kept in step with it (sync/, JSY-2.1), which each page that changes a ticket starts.
 *
 * Kill switch `specs.trackers`: while off no run starts and an open one waits. Logs and audit rows hold ids, kinds, counts
 * and codes, never a key, a name or a ticket's words.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { KnowledgeConnectionProblem, PersonalDataPolicy, TrackerConnectionKind } from '@nexgile/platform-client'
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { noteGone } from '../automations/ticket-starts/news.ts'
import { noteAtWork, noteRead } from '../automations/ticket-starts/seen.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { BusyProblem, ConnectionProblem } from '../knowledge/connections/kinds.ts'
import { noteConnection, openConnection, type ConnectionDeps } from '../knowledge/connections/service.ts'
import { problemOf, TOO_LARGE, type ConnectionSession } from '../knowledge/connections/session.ts'
import { personalDataOn, personalDataPolicy } from '../knowledge/personal-data/policy.ts'
import { retryAfterAt } from '../knowledge/sync-rules.ts'
import { SYNC_PLACES } from '../knowledge/sync.ts'
import type { Counter } from '../observability/metrics.ts'
import { findOpenProject, readOnlyRow } from '../specs/authz.ts'
import type { TrackerClient } from './client.ts'
import { commentRuleOf } from './comments.ts'
import { TrackerError } from './errors.ts'
import { withFormerKeys } from './keys.ts'
import { countHere, markGone, markTheseGone, missingOf, outsideHere, rowOf, storeTickets, type StoredCounts } from './items.ts'
import { mayReadProject } from './places.ts'
import { clientOf as productClient } from './products.ts'
import { TRACKER_DUE_JOB, TRACKER_READ_JOB } from './queue.ts'
import { applySoon } from './sync/queue.ts'
import { lookAgain } from './sync/store.ts'
import { copiedFieldsOf, endLost, endRun, goOn, hold, holdTracker, isUuid, moveTo, setNextRead, startRun, StepLost, storeShape, takeStep, type RunEnd, type Step } from './store.ts'

export const TRACKERS_FLAG = 'specs.trackers'
/** Tickets of one page, unless an answer with that many is too long. */
export const TICKETS_PER_PAGE = 100
export const READ_TURN_MS = 10_000
const WAIT_FIRST_MS = 2_000
const WAIT_MAX_MS = 5 * 60_000
/** The longest time a tracker can ask for. */
const WAIT_ASKED_MAX_MS = 24 * 3_600_000
/** While the kill switch is off. */
const OFF_WAIT_MS = 10 * 60_000
/** Tries in a row that came to nothing: about eight hours. */
const FAILURES_MAX = 100
/** A run whose next step is this late has none any more. */
export const LOST_AFTER_MS = 2 * 3_600_000
/** Projects one pass of the schedule starts; more wait for the next minute. */
const DUE_BATCH = 500

export interface TrackerMetrics {
  /** `tracker_tickets_total{result}` */
  tickets: Counter
  /** `tracker_waits_total{reason}` */
  waits: Counter
  /** `tracker_runs_total{state}` */
  runs: Counter
}

export interface TrackerReadDeps {
  connections: ConnectionDeps
  /** The kill switch `specs.trackers` for the organisation. */
  enabled(orgId: string): boolean
  /** JSY-3: the kill switch `specs.tracker_comments`. */
  comments(orgId: string): boolean
  metrics?: TrackerMetrics
}

export interface ReadOptions {
  turnMs?: number
  pageSize?: number
  /** 0 to 1: the chance in a wait. */
  random?: () => number
  client?: (kind: TrackerConnectionKind, session: ConnectionSession) => TrackerClient
}

export type TurnOutcome = 'went_on' | 'waiting' | 'lost' | 'skipped' | RunEnd

/** What waiting can mend; everything else needs a person. */
export const PASSES: ReadonlySet<string> = new Set<KnowledgeConnectionProblem>(['too_many_requests', 'unreachable', 'relay_away'])
/** A closed or missing project, or one that a relay lets nobody change, says nothing about the connection. */
export const NOT_THE_CONNECTION: ReadonlySet<string> = new Set<KnowledgeConnectionProblem>(['places_closed', 'place_invalid', 'relay_writes_off'])

/** The project cannot be changed any more. */
class ProjectClosed extends Error {}

type ReadContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'jobId' | 'attempt' | 'maxAttempts'>

const isTooLarge = (err: unknown) => err instanceof ConnectionProblem && err.code === 'unreachable' && err.detail === TOO_LARGE

/** When the tracker may be asked again after `failures` tries that came to nothing before this one. */
export function waitUntil(problem: ConnectionProblem, failures: number, now: Date, random: () => number): Date {
  const asked = problem instanceof BusyProblem ? retryAfterAt(problem.retryAfter, now) : null
  const growing = Math.min(WAIT_MAX_MS, WAIT_FIRST_MS * 2 ** Math.min(20, failures))
  if (asked) return new Date(Math.min(asked.getTime(), now.getTime() + WAIT_ASKED_MAX_MS) + Math.round(random() * WAIT_FIRST_MS))
  return new Date(now.getTime() + Math.round(growing * (0.5 + random() / 2)))
}

export function createReadHandler(deps: TrackerReadDeps, options: ReadOptions = {}) {
  const turnMs = options.turnMs ?? READ_TURN_MS
  const pageSize = options.pageSize ?? TICKETS_PER_PAGE
  const random = options.random ?? Math.random
  const clientOf = options.client ?? productClient

  return async function read(payload: Record<string, unknown>, ctx: ReadContext): Promise<TurnOutcome> {
    const { runId, step: number } = payload
    if (!ctx.orgId || !isUuid(runId) || typeof number !== 'number' || !Number.isInteger(number) || number < 1) throw new TypeError(`${TRACKER_READ_JOB}: payload needs runId and step`)
    const orgId = ctx.orgId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `trackers.${name}` })
    const taken = await inTx('take', async (tx) => {
      const step = await takeStep(tx, runId, number, `${ctx.jobId}:${ctx.attempt}`, ctx.now(), deps.comments(orgId))
      return step && { step, policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null }
    })
    if (!taken) {
      ctx.log.debug('Tracker step skipped', { event: 'trackers.step_skipped', run_id: runId, step: number })
      return 'skipped'
    }
    const { step, policy } = taken
    const { tracker } = step
    const store: InTx = (name, work) =>
      inTx(name, async (tx) => {
        await holdTracker(tx, tracker.id)
        return work(tx)
      })
    /** What is read comes into an open project only: one that was archived, or whose system was switched off meanwhile (RPL-9), takes not even the page that is on its way. */
    const storeRead: InTx = (name, work) =>
      store(name, async (tx) => {
        if (!(await findOpenProject(tx, tracker.projectId))) throw new ProjectClosed()
        return work(tx)
      })

    const end = async (state: RunEnd, code: string | null, checked = false): Promise<TurnOutcome> => {
      await store('end', async (tx) => {
        await endRun(tx, step, { state, code, checked }, ctx.now())
        // JSY-2.1: what could not be applied is tried again, and new pairs are made, whether a ticket changed or not; what
        // Jira refused (JSY-2.2) once a day, with the run that reads everything
        if (state !== 'done') return
        await lookAgain(tx, tracker.id, step.kind === 'full' ? 'refused' : 'problems')
        await applySoon(tx, tracker.id)
        await noteAtWork(tx, tracker, ctx.now())
      })
      deps.metrics?.runs.inc({ state })
      ctx.log.info('Tracker run ended', { event: 'trackers.run_ended', org_id: orgId, tracker_id: tracker.id, run_id: runId, run: step.kind, state, code })
      return state
    }
    const wait = async (code: string, until: Date, failed: boolean): Promise<TurnOutcome> => {
      await store('wait', (tx) => goOn(tx, step, ctx.now(), { code, until, failed }))
      deps.metrics?.waits.inc({ reason: code })
      ctx.log.info('Tracker run waits', { event: 'trackers.run_waiting', org_id: orgId, tracker_id: tracker.id, run_id: runId, step: number, reason: code, wait_ms: until.getTime() - ctx.now().getTime() })
      return 'waiting'
    }

    try {
      if (!deps.enabled(orgId)) return await wait('turned_off', new Date(ctx.now().getTime() + OFF_WAIT_MS), false)
      if (tracker.state !== 'active' || !tracker.connectionId || !(await inTx('open', (tx) => findOpenProject(tx, tracker.projectId)))) return await end('stopped', 'stopped')
      if (step.heldUntil) return await wait('connection_waits', new Date(step.heldUntil.getTime() + Math.round(random() * WAIT_FIRST_MS)), false)
      const session = await openConnection(deps.connections, orgId, tracker.connectionId, ctx.signal)
      const client = clientOf(tracker.kind, session)
      const came = await turn(step, client, session, policy, { inTx, store: storeRead }, ctx)
      if (ctx.signal.aborted) throw new StepLost()
      if (came === 'more') {
        await store('go_on', (tx) => goOn(tx, step, ctx.now()))
        return 'went_on'
      }
      await noteConnection(deps.connections, orgId, tracker.connectionId, null, MENDED)
      return await end('done', null, came === 'checked')
    } catch (err) {
      const ours = !(err instanceof StepLost) && !ctx.signal.aborted && (await stillOurs(inTx, step))
      if (!ours) {
        ctx.log.info('Tracker step stopped: another job has the run, or it ended', { event: 'trackers.step_lost', run_id: runId, step: number })
        return 'lost'
      }
      if (err instanceof ProjectClosed) return await end('stopped', 'stopped')
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      if (!problem) {
        ctx.log.warn('Tracker step failed', { event: 'trackers.step_failed', tracker_id: tracker.id, run_id: runId, step: number, attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })
        // the queue tries the same step again: the bookmark says where
        if (ctx.attempt < ctx.maxAttempts) throw new TrackerError('internal')
        return await end('failed', 'internal')
      }
      if (problem instanceof ConnectionProblem && PASSES.has(problem.code)) {
        const failures = await inTx('failures', (tx) => failuresOf(tx, runId))
        if (failures + 1 < FAILURES_MAX) return await wait(problem.code, waitUntil(problem, failures, ctx.now(), random), true)
      }
      if (problem instanceof ConnectionProblem && !NOT_THE_CONNECTION.has(problem.code)) await noteConnection(deps.connections, orgId, tracker.connectionId!, problem.code)
      return await end('failed', problem.code)
    }
  }

  /** Reads until the turn is over (`more`) or the run has nothing left to do. */
  async function turn(step: Step, client: TrackerClient, session: ConnectionSession, policy: PersonalDataPolicy | null, { inTx, store }: { inTx: InTx; store: InTx }, ctx: ReadContext): Promise<'more' | 'checked' | 'read'> {
    const until = performance.now() + turnMs
    const over = () => ctx.signal.aborted || performance.now() >= until
    const { tracker } = step
    const lost = () => {
      if (ctx.signal.aborted) throw new StepLost()
    }
    const count = (stored: StoredCounts) => {
      for (const result of ['added', 'changed', 'unchanged', 'refused'] as const) if (stored[result] > 0) deps.metrics?.tickets.inc({ result }, stored[result])
    }
    await client.open()
    let { phase, after } = step
    let size = pageSize
    let special = { epicField: tracker.shape.epicField ?? null, sprintField: tracker.shape.sprintField ?? null }
    let fields = copiedFieldsOf(tracker).map((f) => f.id)
    /** The same page with fewer tickets while the answer is too long. */
    const fitting = async <T>(ask: (size: number) => Promise<T>): Promise<T> => {
      for (;;) {
        try {
          return await ask(size)
        } catch (err) {
          if (!isTooLarge(err)) throw err
          if (size === 1) throw new TrackerError('not_understood')
          size = Math.max(1, Math.floor(size / 4))
        }
      }
    }

    if (phase === 'preparing') {
      const project = await client.project(tracker.externalId)
      if (!project) throw new TrackerError('project_gone')
      if (!mayReadProject(session.config, project)) throw new ConnectionProblem('places_closed', 'This project is not one of those that the connection may read.')
      const [shape, expected] = [await client.shape(tracker.externalId), await client.count(tracker.externalId)]
      if (expected !== null && expected > TRACKER_LIMITS.tickets) throw new TrackerError('too_many_tickets')
      lost()
      await store('shape', async (tx) => {
        await hold(tx, step)
        await storeShape(tx, step, { project, shape, expected }, ctx.now())
        after = step.after
        await moveTo(tx, step, { phase: 'reading', after })
      })
      step.expected = expected
      phase = 'reading'
      special = { epicField: shape.epicField, sprintField: shape.sprintField }
      fields = copiedFieldsOf({ config: tracker.config, shape }).map((f) => f.id)
      if (over()) return 'more'
    }
    const { comments } = step
    const outside = client.outside ? { outside: await inTx('outside', (tx) => outsideHere(tx, tracker.id)) } : {}
    // a project that reads none keeps none; while the kill switch is off, or a run began without them, those that are there stay
    const rule = commentRuleOf(tracker.config)

    if (phase === 'reading') {
      let from = after === null ? null : { after, token: step.phase === 'reading' ? step.pageToken : null }
      let read = step.read
      for (;;) {
        const asked = ctx.now()
        const page = await fitting((n) => client.tickets({ project: tracker.externalId, from, since: step.since, fields, ...special, ...outside, comments, size: n }))
        const { next } = page
        if (next && BigInt(next.after) <= BigInt(from?.after ?? -1)) throw new TrackerError('not_understood')
        const rows = page.tickets.map((t) => rowOf(withFormerKeys(t, tracker), policy, rule))
        read += rows.length
        if (read > TRACKER_LIMITS.tickets * 2) throw new TrackerError('too_many_tickets')
        lost()
        const { stored, checks } = await store('page', async (tx) => {
          const stored = await storeTickets(tx, tracker.id, rows, ctx.now())
          await hold(tx, step, stored)
          if (stored.changed > 0) await applySoon(tx, tracker.id)
          await noteRead(tx, tracker, page.tickets, ctx.now())
          const gone = page.gone?.length ? await markTheseGone(tx, tracker.id, page.gone, asked, ctx.now()) : 0
          if (gone > 0) {
            await noteGone(tx, tracker.id, ctx.now())
            await hold(tx, step, { gone })
          }
          if (next) await moveTo(tx, step, { phase: 'reading', after: next.after, pageToken: next.token })
          const look = !next && (step.checks || (!client.countsDeleted && step.expected !== null && step.expected !== (await countHere(tx, tracker.id))))
          if (look) await moveTo(tx, step, { phase: 'checking', after: null })
          return { stored, checks: look }
        })
        count(stored)
        if (!next) {
          if (!checks) return 'read'
          after = null
          break
        }
        from = next
        if (over()) return 'more'
      }
      if (over()) return 'more'
    }

    for (;;) {
      const asked = ctx.now()
      const page = await client.ids(tracker.externalId, after, client.outside && (await inTx('outside', (tx) => outsideHere(tx, tracker.id))))
      const { ids, next } = page
      if (next !== null && BigInt(next) <= BigInt(after ?? -1)) throw new TrackerError('not_understood')
      const missing = await inTx('missing', (tx) => missingOf(tx, tracker.id, ids))
      let found = 0
      for (let i = 0; i < missing.length; i += size) {
        const some = missing.slice(i, i + size)
        const tickets = await fitting(async (n) => {
          const all = []
          for (let j = 0; j < some.length; j += n) all.push(...(await client.some(some.slice(j, j + n), { project: tracker.externalId, fields, ...special, comments })))
          return all
        })
        const rows = tickets.map((t) => rowOf(withFormerKeys(t, tracker), policy, rule))
        lost()
        count(
          await store('some', async (tx) => {
            const stored = await storeTickets(tx, tracker.id, rows, ctx.now())
            await hold(tx, step, stored)
            if (stored.changed > 0) await applySoon(tx, tracker.id)
            await noteRead(tx, tracker, tickets, ctx.now())
            return stored
          }),
        )
        found += rows.length
        // what is missing still is asked for in the next turn
        if (over() && found > 0 && i + size < missing.length) return 'more'
      }
      lost()
      const gone = await store('gone', async (tx) => {
        const n = await markGone(tx, tracker.id, { after, until: next, ids, asked }, ctx.now())
        if (n > 0) await noteGone(tx, tracker.id, ctx.now())
        await hold(tx, step, { gone: n, counted: ids.length })
        if (next !== null) await moveTo(tx, step, { phase: 'checking', after: next })
        return n
      })
      if (gone > 0) deps.metrics?.tickets.inc({ result: 'gone' }, gone)
      if (next === null) return 'checked'
      after = next
      if (over()) return 'more'
    }
  }
}

type InTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>

/** Reasons a good run shows to be over; what a check found of the connection's rights and projects stays. */
const MENDED: readonly KnowledgeConnectionProblem[] = ['credential_refused', 'relay_credential_refused', 'credential_expired', 'client_credentials_off', 'unreachable', 'too_many_requests', 'relay_away', 'relay_unpaired', 'relay_outdated', 'not_on_relay', 'host_not_listed', 'address_unknown', 'address_invalid', 'not_jira']

const stillOurs = (inTx: InTx, step: Step): Promise<boolean> =>
  inTx('check', (tx) => hold(tx, step)).then(
    () => true,
    (err: unknown) => !(err instanceof StepLost),
  )

/** The error as a problem of the connection; null when it is something else, such as our database. */
export function connectionProblem(err: unknown): ConnectionProblem | null {
  try {
    return problemOf(err)
  } catch {
    return null
  }
}

async function failuresOf(tx: OrgTx, runId: string): Promise<number> {
  const [run] = await tx.named('trackers.failures')<{ failures: number }>`select failures from tracker_runs where id = ${runId} and org_id = ${tx.orgId}`
  return run?.failures ?? 0
}

// ── the schedule ─────────────────────────────────────────────────────────────

/** `trackers.due`: starts the runs that are due, and ends the ones that lost their job. */
export async function startDueReads(deps: Pick<TrackerReadDeps, 'enabled' | 'comments' | 'metrics'>, ctx: Pick<JobContext, 'db' | 'now' | 'log'>): Promise<{ started: number; lost: number }> {
  const now = ctx.now()
  const lostBefore = new Date(now.getTime() - LOST_AFTER_MS)
  const { due, overdue } = await ctx.db.system(
    'trackers.due',
    async (tx) => ({
      overdue: await tx.named('trackers.lost')<{ orgId: string; id: string }>`
        select org_id as "orgId", id from tracker_runs where finished_at is null and next_step_at < ${lostBefore} order by next_step_at limit ${DUE_BATCH}`,
      due: await tx.named('trackers.due')<{ orgId: string; id: string }>`
        select p.org_id as "orgId", p.id from tracker_projects p join organizations o on o.id = p.org_id join spec_projects s on s.org_id = p.org_id and s.id = p.project_id
        where p.next_read_at <= ${now} and p.state = 'active' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and s.archived_at is null and not ${readOnlyRow(tx, tx.fragment`s`)}
        order by p.next_read_at limit ${DUE_BATCH}`,
    }),
    { name: 'trackers.due' },
  )
  let lost = 0
  for (const run of overdue) {
    if (!(await ctx.db.withOrg(run.orgId, (tx) => endLost(tx, run.id, lostBefore, now), { name: 'trackers.lost' }))) continue
    lost++
    deps.metrics?.runs.inc({ state: 'failed' })
  }
  let started = 0
  for (const { orgId, id } of due) {
    const run = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        // two instances may run this at once: the row's lock and a second look decide
        const [still] = await tx.named('trackers.due_one')`
          select 1 from tracker_projects where id = ${id} and org_id = ${orgId} and next_read_at <= ${now} and state = 'active' for no key update skip locked`
        if (!still) return null
        await setNextRead(tx, id, now)
        return deps.enabled(orgId) ? startRun(tx, id, { now, comments: deps.comments(orgId) }) : null
      },
      { name: 'trackers.start' },
    )
    if (!run) continue
    started++
    ctx.log.info('Tracker run started', { event: 'trackers.run_started', org_id: orgId, tracker_id: id, run_id: run.id, run: run.kind })
  }
  if (lost > 0) ctx.log.warn('Tracker runs lost their job and were ended', { event: 'trackers.runs_lost', runs: lost })
  return { started, lost }
}

export function registerTrackerJobs(registry: JobRegistry, deps: TrackerReadDeps, options: ReadOptions = {}): void {
  if (registry.has(TRACKER_READ_JOB)) return
  const read = createReadHandler(deps, options)
  registry.register(TRACKER_READ_JOB, {
    samplePayload: { runId: '01a2273d-97a2-7000-9e62-918f72541c90', step: 3 },
    places: SYNC_PLACES,
    async handler(payload, ctx) {
      await read(payload, ctx)
    },
  })
  registry.register(TRACKER_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueReads(deps, ctx)
    },
  })
}

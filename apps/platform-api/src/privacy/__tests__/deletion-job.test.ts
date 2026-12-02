/**
 * OPS-07 step 4: the deletion job's step order, resuming (idempotency), retries and their tickets, waiting and
 * cancellation, without PostgreSQL. The request row lives in a scripted fake `Db` that answers only the statements
 * `runRequest` and `updateGauges` send by name; the steps themselves against a real database are in
 * privacy.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import { createLogger, type Logger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import {
  DELETION_JOB,
  LEASE_MS,
  OVERDUE_DAYS,
  registerDeletionStep,
  runRequest,
  STEP_TICKET_MS,
  stepsFor,
  StepWaiting,
  updateGauges,
  type DeletionDeps,
  type DeletionStepFn,
  type StepDef,
} from '../deletion-job.ts'
import { privacyMetricsFor, type PrivacyMetrics } from '../metrics.ts'
import { DAY_MS, type DeletionRequest, type StepRecord } from '../requests.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541ca1'
const ORG = '01a2273d-97a2-7000-9e62-918f72541c93'
const T0 = new Date('2026-12-08T10:00:00.000Z')

interface Row {
  status: string
  steps: Record<string, StepRecord>
  lease: boolean
  completedAt: Date | null
  cancelledAt: Date | null
}

/** A `Db` holding one request row, answering the named statements of runRequest and updateGauges. */
function scriptedDb(row: Row, options: { workspaceDeleted?: boolean; gauges?: { counts: Array<{ status: string; subject_type: string; n: number }>; newlyOverdue: Array<{ id: string; subject_type: string; requested_at: Date }>; overdue: number; failing: number } } = {}) {
  const statements: string[] = []
  const answer = (name: string, values: unknown[]): unknown[] => {
    statements.push(name)
    switch (name) {
      case 'privacy.request_status':
        return [{ status: row.status }]
      case 'privacy.step_record': {
        const [step, record] = values as [string, StepRecord]
        row.steps[step] = JSON.parse(JSON.stringify(record)) as StepRecord
        return []
      }
      case 'privacy.request_release':
        if (row.status === 'running') row.lease = false
        return []
      case 'privacy.request_finish': {
        if (row.status !== 'running') return []
        const status = values[0] as string
        row.status = status
        row.lease = false
        // set status = $0, completed_at = case when $1 = 'done' then $2, cancelled_at = case when $3 = 'cancelled' then $4
        if (status === 'done') row.completedAt = values[2] as Date
        else row.cancelledAt = values[4] as Date
        return []
      }
      case 'privacy.ws_deleted':
        return [{ deleted: options.workspaceDeleted ?? true }]
      case 'privacy.request_counts':
        return options.gauges?.counts ?? []
      case 'privacy.request_overdue_mark':
        return options.gauges?.newlyOverdue ?? []
      case 'privacy.request_overdue_count':
        return [{ n: options.gauges?.overdue ?? 0 }]
      case 'privacy.request_failing_count':
        return [{ n: options.gauges?.failing ?? 0 }]
      default:
        throw new Error(`scriptedDb: unexpected statement ${name}`)
    }
  }
  const tx = {
    orgId: ORG,
    named: (name: string) => (_strings: TemplateStringsArray, ...values: unknown[]) => Promise.resolve(answer(name, values)),
    sql: () => {
      throw new Error('scriptedDb: unnamed statement')
    },
  } as unknown as Tx
  const db = {
    system: (_task: string, fn: (t: Tx) => Promise<unknown>) => fn(tx),
    withOrg: (_org: string, fn: (t: Tx) => Promise<unknown>) => fn(tx),
  } as unknown as Db
  return { db, statements }
}

function captureLogger(): { log: Logger; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = []
  const log = createLogger({ env: 'test', version: 'test', level: 'debug', format: 'json', write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) })
  return { log, lines }
}

function request(over: Partial<DeletionRequest> = {}): DeletionRequest {
  return {
    id: ID,
    subjectType: 'org',
    subjectId: ORG,
    subjectOrgId: ORG,
    requestedBy: null,
    source: 'api',
    requestedAt: new Date(T0.getTime() - 7 * DAY_MS),
    hardDeleteAfter: T0,
    status: 'running',
    targets: {},
    steps: {},
    startedAt: T0,
    leaseUntil: new Date(T0.getTime() + LEASE_MS),
    completedAt: null,
    cancelledAt: null,
    overdueAt: null,
    ...over,
  }
}

function freshRow(steps: Record<string, StepRecord> = {}): Row {
  return { status: 'running', steps: { ...steps }, lease: true, completedAt: null, cancelledAt: null }
}

function deps(db: Db, metrics: PrivacyMetrics): DeletionDeps {
  return { db, metrics } as unknown as DeletionDeps
}

/** Steps that record the order they ran in; `fail` and `wait` make one throw. */
function steps(names: string[], ran: string[], behaviour: Record<string, DeletionStepFn> = {}): StepDef[] {
  return names.map((name) => ({ name, run: behaviour[name] ?? (async () => (ran.push(name), { n: 1 })) }))
}

let removers: Array<() => void> = []
afterEach(() => {
  for (const r of removers) r()
  removers = []
})

describe('the steps of a request', () => {
  test('an organisation, a workspace and a person each have their steps in order, tombstone last', () => {
    expect(stepsFor('org').map((s) => s.name)).toEqual(['runners', 'objects', 'credentials', 'github', 'secrets', 'rows', 'tombstone'])
    expect(stepsFor('workspace').map((s) => s.name)).toEqual(['runners', 'objects', 'credentials', 'secrets', 'rows', 'tombstone'])
    expect(stepsFor('user').map((s) => s.name)).toEqual(['objects', 'credentials', 'workspaces', 'memberships', 'authors', 'rows', 'tombstone'])
  })

  test('a registered step runs after credentials, for the subjects it names, in registration order', () => {
    removers.push(registerDeletionStep('oauth.person', async () => ({}), { subjects: ['user'] }))
    removers.push(registerDeletionStep('agent_chats.person', async () => ({}), { subjects: ['user', 'org'] }))
    expect(stepsFor('user').map((s) => s.name)).toEqual(['objects', 'credentials', 'oauth.person', 'agent_chats.person', 'workspaces', 'memberships', 'authors', 'rows', 'tombstone'])
    expect(stepsFor('org').map((s) => s.name)).toEqual(['runners', 'objects', 'credentials', 'agent_chats.person', 'github', 'secrets', 'rows', 'tombstone'])
    expect(stepsFor('workspace').map((s) => s.name)).not.toContain('oauth.person')
  })

  test('a step name must look like area.subject, not be built in, and be registered once', () => {
    for (const bad of ['oauth', 'rows', 'Oauth.person', 'oauth.', 'oauth person']) expect(() => registerDeletionStep(bad, async () => ({}))).toThrow('a deletion step name must look like "area.subject"')
    removers.push(registerDeletionStep('chats.person', async () => ({})))
    expect(() => registerDeletionStep('chats.person', async () => ({}))).toThrow('already registered')
  })

  test('removing a registered step takes it out again', () => {
    const remove = registerDeletionStep('views.person', async () => ({}))
    expect(stepsFor('user').map((s) => s.name)).toContain('views.person')
    remove()
    expect(stepsFor('user').map((s) => s.name)).not.toContain('views.person')
  })

  test('the job kind is privacy.deletion', () => {
    expect(DELETION_JOB).toBe('privacy.deletion')
  })
})

describe('runRequest', () => {
  test('runs every step in order, records each with its counts, and finishes done with one done log line', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row)
    const metrics = privacyMetricsFor(new MetricsRegistry())
    const { log, lines } = captureLogger()
    const ran: string[] = []
    const outcome = await runRequest(deps(db, metrics), request(), T0, log, steps(['runners', 'objects', 'rows', 'tombstone'], ran))
    expect(outcome).toBe('done')
    expect(ran).toEqual(['runners', 'objects', 'rows', 'tombstone'])
    expect(row.status).toBe('done')
    expect(row.completedAt).toEqual(T0)
    expect(Object.keys(row.steps)).toEqual(['runners', 'objects', 'rows', 'tombstone'])
    expect(row.steps.objects).toEqual({ status: 'done', at: T0.toISOString(), attempts: 1, result: { n: 1 } })
    expect(metrics.steps.get({ step: 'rows', result: 'done' })).toBe(1)
    const done = lines.filter((l) => l.event === 'privacy.deletion.done')
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({ deletion_request_id: ID, subject_type: 'org', subject_id: ORG, steps: { runners: { n: 1 }, tombstone: { n: 1 } } })
  })

  test('resuming skips the steps already done (a crash after a step was recorded does not run it again)', async () => {
    const done: StepRecord = { status: 'done', at: T0.toISOString(), attempts: 1, result: { n: 3 } }
    const row = freshRow({ runners: done, objects: done })
    const { db } = scriptedDb(row)
    const ran: string[] = []
    const outcome = await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request({ steps: { runners: done, objects: done } }), T0, captureLogger().log, steps(['runners', 'objects', 'rows'], ran))
    expect(outcome).toBe('done')
    expect(ran).toEqual(['rows'])
    expect(row.steps.runners).toEqual(done)
  })

  test("a step that was running when the worker died runs again, keeping what it recorded first (objects' count)", async () => {
    const running: StepRecord = { status: 'running', at: T0.toISOString(), attempts: 1, result: { objects_before: 12 } }
    const row = freshRow({ objects: running })
    const { db } = scriptedDb(row)
    const outcome = await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request({ steps: { objects: running } }), T0, captureLogger().log, [{ name: 'objects', run: async () => ({ deleted: 5 }) }])
    expect(outcome).toBe('done')
    expect(row.steps.objects).toEqual({ status: 'done', at: T0.toISOString(), attempts: 2, result: { objects_before: 12, deleted: 5 } })
  })

  test('a failing step stops the request, is recorded with its error (secrets redacted) and released for the next sweep', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row)
    const metrics = privacyMetricsFor(new MetricsRegistry())
    const { log, lines } = captureLogger()
    const ran: string[] = []
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
    const outcome = await runRequest(deps(db, metrics), request(), T0, log, steps(['runners', 'github', 'rows'], ran, { github: async () => Promise.reject(new Error(`GitHub said 500 with ${token}`)) }))
    expect(outcome).toBe('failed')
    expect(ran).toEqual(['runners'])
    expect(row.status).toBe('running')
    expect(row.lease).toBe(false)
    expect(row.steps.github).toMatchObject({ status: 'failed', attempts: 1, failingSince: T0.toISOString() })
    expect(row.steps.github?.error).toStartWith('GitHub said 500 with ')
    expect(row.steps.github?.error).not.toContain(token)
    expect(row.steps.rows).toBeUndefined()
    expect(metrics.steps.get({ step: 'github', result: 'failed' })).toBe(1)
    expect(lines.find((l) => l.event === 'privacy.deletion.step_failed')).toMatchObject({ step: 'github', attempts: 1 })
    expect(JSON.stringify(lines)).not.toContain(token)
  })

  test('a retry counts its attempts and keeps when the step first failed; after 24 hours it logs a ticket', async () => {
    const since = new Date(T0.getTime() - STEP_TICKET_MS - 60_000)
    const failed: StepRecord = { status: 'failed', at: since.toISOString(), attempts: 3, error: 'x', failingSince: since.toISOString() }
    const row = freshRow({ github: failed })
    const { db } = scriptedDb(row)
    const { log, lines } = captureLogger()
    const outcome = await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request({ steps: { github: failed } }), T0, log, [{ name: 'github', run: async () => Promise.reject(new Error('still down')) }])
    expect(outcome).toBe('failed')
    expect(row.steps.github).toMatchObject({ status: 'failed', attempts: 4, failingSince: since.toISOString(), error: 'still down' })
    const ticket = lines.find((l) => l.event === 'privacy.deletion.step_failing')
    expect(ticket).toMatchObject({ level: 'error', ticket: true, step: 'github', attempts: 4, deletion_request_id: ID })
    expect(lines.some((l) => l.event === 'privacy.deletion.step_failed')).toBe(false)
  })

  test('a retry that succeeds is done with its attempts counted, and the request goes on', async () => {
    const failed: StepRecord = { status: 'failed', at: T0.toISOString(), attempts: 2, error: 'x', failingSince: T0.toISOString() }
    const row = freshRow({ github: failed })
    const { db } = scriptedDb(row)
    const ran: string[] = []
    const outcome = await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request({ steps: { github: failed } }), T0, captureLogger().log, steps(['github', 'rows'], ran))
    expect(outcome).toBe('done')
    expect(row.steps.github).toEqual({ status: 'done', at: T0.toISOString(), attempts: 3, result: { n: 1 } })
    expect(ran).toEqual(['github', 'rows'])
  })

  test('a step that must wait is recorded as running with what it waits for, released, and is not a failure', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row)
    const metrics = privacyMetricsFor(new MetricsRegistry())
    const { log, lines } = captureLogger()
    const ran: string[] = []
    const outcome = await runRequest(deps(db, metrics), request({ subjectType: 'user', subjectOrgId: null }), T0, log, steps(['authors', 'rows', 'tombstone'], ran, { rows: async () => Promise.reject(new StepWaiting('workspaces')) }))
    expect(outcome).toBe('waiting')
    expect(ran).toEqual(['authors'])
    expect(row.steps.rows).toEqual({ status: 'running', at: T0.toISOString(), attempts: 0, result: { waiting_for: 'workspaces' } })
    expect(row.lease).toBe(false)
    expect(row.status).toBe('running')
    expect(metrics.steps.get({ step: 'rows', result: 'waiting' })).toBe(1)
    expect(lines.find((l) => l.event === 'privacy.deletion.waiting')).toMatchObject({ step: 'rows', waiting_for: 'workspaces' })
  })

  test('a request cancelled meanwhile (a restore) stops before its next step and changes nothing more', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row)
    const ran: string[] = []
    const run = steps(['runners', 'objects', 'rows'], ran, {
      runners: async () => {
        ran.push('runners')
        row.status = 'cancelled'
        return {}
      },
    })
    const { log, lines } = captureLogger()
    expect(await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request(), T0, log, run)).toBe('cancelled')
    expect(ran).toEqual(['runners'])
    expect(row.status).toBe('cancelled')
    expect(lines.find((l) => l.event === 'privacy.deletion.cancelled')).toMatchObject({ step: 'objects' })
  })

  test('a workspace request whose workspace is no longer deleted is cancelled before anything is deleted', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row, { workspaceDeleted: false })
    const ran: string[] = []
    const outcome = await runRequest(deps(db, privacyMetricsFor(new MetricsRegistry())), request({ subjectType: 'workspace', subjectId: ID.replace('ca1', 'ca2') }), T0, captureLogger().log, steps(['runners', 'rows'], ran))
    expect(outcome).toBe('cancelled')
    expect(ran).toEqual([])
    expect(row.status).toBe('cancelled')
    expect(row.cancelledAt).toEqual(T0)
  })

  test('registered steps are counted under one metric label, so labels stay bounded', async () => {
    const row = freshRow()
    const { db } = scriptedDb(row)
    const metrics = privacyMetricsFor(new MetricsRegistry())
    await runRequest(deps(db, metrics), request(), T0, captureLogger().log, steps(['oauth.person', 'rows'], []))
    expect(metrics.steps.get({ step: 'registered', result: 'done' })).toBe(1)
    expect(metrics.steps.get({ step: 'oauth.person', result: 'done' })).toBe(0)
  })
})

describe('updateGauges', () => {
  test('sets every status and subject (0 where there is none), the overdue and failing counts, and logs each newly overdue request once', async () => {
    const metrics = privacyMetricsFor(new MetricsRegistry())
    const requestedAt = new Date(T0.getTime() - (OVERDUE_DAYS + 1) * DAY_MS)
    const { db } = scriptedDb(freshRow(), {
      gauges: {
        counts: [
          { status: 'scheduled', subject_type: 'org', n: 2 },
          { status: 'done', subject_type: 'user', n: 5 },
        ],
        newlyOverdue: [{ id: ID, subject_type: 'org', requested_at: requestedAt }],
        overdue: 1,
        failing: 3,
      },
    })
    const { log, lines } = captureLogger()
    expect(await updateGauges({ db, metrics }, T0, log)).toEqual({ overdue: 1, failing: 3 })
    expect(metrics.requests.get({ status: 'scheduled', subject_type: 'org' })).toBe(2)
    expect(metrics.requests.get({ status: 'done', subject_type: 'user' })).toBe(5)
    expect(metrics.requests.get({ status: 'failed', subject_type: 'workspace' })).toBe(0)
    expect(metrics.overdue.get()).toBe(1)
    expect(metrics.failing.get()).toBe(3)
    const overdue = lines.filter((l) => l.event === 'privacy.deletion.overdue')
    expect(overdue).toEqual([expect.objectContaining({ level: 'error', ticket: true, deletion_request_id: ID, subject_type: 'org', requested_at: requestedAt.toISOString() })])
  })
})

/**
 * The runner event intake (PLT-15 steps 2 and 7) over a fake database: per-event validation, size limits,
 * idempotency, the `userId` rule and sinks. The same against PostgreSQL, through the route, is in
 * test/runner-control.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { DbStatementTimeoutError, DbUnavailableError, type Db, type OrgTx } from '@nexgile/db'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES, runnerEventDataBytes } from '@nexgile/platform-client/internal'
import type { RunnerPrincipal } from '../../http/context.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { registerRunnerEventSink, RunnerEventSinks, type RunnerEvent } from './event-sinks.ts'
import { createRunnerEventIntake, EVENT_TRIES, REJECTIONS_LOGGED_PER_CALL, RESENT_FOR_MS } from './events.ts'

const ORG = '0193a000-0000-7000-8000-000000000002'
const WS = '0193a000-0000-7000-8000-000000000003'
const OTHER_WS = '0193a000-0000-7000-8000-000000000013'
const INSTANCE = '0193a000-0000-7000-8000-000000000004'
const EDITOR = '0193a000-0000-7000-8000-0000000000e1'
const OUTSIDER = '0193a000-0000-7000-8000-0000000000e2'

const principal = (workspaceId = WS): RunnerPrincipal => ({ kind: 'runner', runnerInstanceId: INSTANCE, orgId: ORG, workspaceId, homeWorkspaceId: workspaceId, credentialId: 'c1', credential: 'session' })

/** A database of one organisation: `runner_events` by (workspace, id), and the access rows `placeFor` reads. */
function fakeDb(access: Record<string, 'owner' | 'editor' | 'viewer'> = { [EDITOR]: 'editor' }) {
  const stored = new Map<string, { type: string; userId: string | null; payload: Record<string, unknown> }>()
  let pending: Array<[string, { type: string; userId: string | null; payload: Record<string, unknown> }]> = []
  const tx = {
    orgId: ORG,
    // a part of a statement is what was put into it: the person stands in one
    fragment: (_strings: TemplateStringsArray, ...values: unknown[]) => values,
    named: (name: string) => async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      if (name === 'runners.access_role') {
        const userId = values.flat(9).find((v) => typeof v === 'string' && v in access)
        const role = userId === undefined ? null : access[String(userId)]!
        return [{ kind: 'interactive', is_deleted: false, is_going: false, role, who: role ? { role: 'editor' } : null }]
      }
      if (name === 'runners.event_insert') {
        const [id, , workspaceId, , type, , , userId, payload] = values as [string, string, string, string, string, Date, Date, string | null, Record<string, unknown>]
        const key = `${workspaceId}:${id}`
        if (stored.has(key) || pending.some(([k]) => k === key)) return []
        pending.push([key, { type, userId, payload }])
        return [{ id }]
      }
      throw new Error(`unexpected query ${name}`)
    },
  } as unknown as OrgTx
  const db = {
    async withOrg<T>(orgId: string, fn: (t: OrgTx) => Promise<T>): Promise<T> {
      expect(orgId).toBe(ORG)
      pending = []
      try {
        const out = await fn(tx)
        for (const [k, v] of pending) stored.set(k, v)
        return out
      } finally {
        pending = []
      }
    },
  } as unknown as Db
  return { db, stored }
}

const event = (type: string, data: unknown, extra: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), type, at: '2026-11-29T12:00:00.000Z', data, ...extra })
const finished = (extra: Record<string, unknown> = {}) => event('thread.finished', { messages: 4, toolCalls: 2, durationMs: 9000 }, { threadId: 'thr_1', title: 'Fix the build', ...extra })

function intake(options: { access?: Record<string, 'owner' | 'editor' | 'viewer'>; sinks?: RunnerEventSinks } = {}) {
  const { db, stored } = fakeDb(options.access)
  const metrics = createHttpMetrics()
  const { logger, entries } = createCapturingLogger({ level: 'debug' })
  const take = createRunnerEventIntake({ db, sinks: options.sinks ?? new RunnerEventSinks(), metrics, now: () => Date.parse('2026-11-29T12:00:01.000Z'), sleep: async () => {} })
  return { take: (events: unknown[], p = principal()) => take(p, events, logger), stored, metrics, entries }
}

const removers: Array<() => void> = []
afterEach(() => {
  for (const remove of removers.splice(0)) remove()
})

describe('what is kept', () => {
  test('the report and the question of a thread from outside go to the sink, and only what is no text of the chat stays', async () => {
    const sinks = new RunnerEventSinks()
    const heard: RunnerEvent[] = []
    sinks.add(['outside_thread.changed'], async (e) => void heard.push(e))
    const { take, stored } = intake({ sinks })
    const data = {
      outsideId: 'o1', projectId: 'proj_1', projectSlug: 'shop', threadId: 'thr_1', state: 'needs_you', at: '2026-11-29T12:00:00.000Z', spentUsd: 0.62, branch: 'nexgile/thread-1/build',
      report: 'The test expects the old rounding.', question: { needs: 'question', text: 'Keep the old rounding?', choices: ['Yes', 'No'] },
    }
    expect(await take([event('outside_thread.changed', data, { threadId: 'thr_1' })])).toEqual({ accepted: 1, rejected: [] })
    expect(heard.map((e) => e.data)).toEqual([data] as never)
    const { report: _report, ...rest } = data
    expect([...stored.values()].map((row) => row.payload)).toEqual([{ threadId: 'thr_1', data: { ...rest, question: { needs: 'question' } } }])
  })

  test('what a workstream tells its channel goes to the sink, and only what it was about stays', async () => {
    const sinks = new RunnerEventSinks()
    const heard: RunnerEvent[] = []
    sinks.add(['workstream.news'], async (e) => void heard.push(e))
    const { take, stored } = intake({ sinks })
    const thread = { threadId: 'thr_1', title: 'Secret title', state: 'needs_you', at: '2026-11-29T12:00:00.000Z', since: '2026-11-29T12:00:00.000Z', startedAt: '2026-11-29T11:00:00.000Z', spentUsd: 0.62, report: 'Secret report', question: { needs: 'question', text: 'Secret question?', choices: ['Secret yes'] } }
    const now = { projectId: 'prj_1', slug: 'faster-builds', name: 'Secret name', isPaused: false, isArchived: false, goal: null, spentUsd: 1, homes: [] }
    const news = [
      { kind: 'now', now }, { kind: 'thread', thread }, { kind: 'said', id: 'm1', conversation: 'c1', text: 'Secret answer' }, { kind: 'card', card: { id: 'k1', what: 'choice', text: 'Secret choice?', options: ['Secret one'] } },
      { kind: 'goal', id: 'g1', what: 'reached', title: 'Secret goal' },
    ]
    expect(await take(news.map((one) => event('workstream.news', { projectId: 'prj_1', news: one })))).toEqual({ accepted: 5, rejected: [] })
    expect(heard.map((e) => (e.data as { news: unknown }).news)).toEqual(news as never)
    const kept = [...stored.values()].map((row) => (row.payload as { data: { news: unknown } }).data.news)
    expect(kept).toEqual([{ kind: 'now' }, { kind: 'thread', threadId: 'thr_1', state: 'needs_you' }, { kind: 'said', id: 'm1' }, { kind: 'card', id: 'k1' }, { kind: 'goal', id: 'g1' }])
    expect(JSON.stringify([...stored.values()])).not.toContain('Secret')
  })
})

describe('validation, one event at a time', () => {
  test('a batch with one unknown type accepts the others and lists the bad one', async () => {
    const { take, stored } = intake()
    const bad = event('thread.renamed', {})
    const answer = await take([finished(), bad, finished()])
    expect(answer).toEqual({ accepted: 2, rejected: [{ id: bad.id, reason: 'unknown_type' }] })
    expect(stored.size).toBe(2)
  })

  test('an event of a later release is taken without what this one does not know of it: nobody stores it, hears it or logs more than its name', async () => {
    const sinks = new RunnerEventSinks()
    const heard: RunnerEvent[] = []
    sinks.add(['outside_thread.changed'], async (e) => void heard.push(e))
    const { take, stored, entries } = intake({ sinks })
    const data = { outsideId: 'o1', projectId: 'proj_1', projectSlug: 'shop', threadId: 'thr_1', state: 'finished', at: '2026-11-29T12:00:00.000Z', spentUsd: 0.62, branch: 'nexgile/thread-1/build' }
    expect(await take([event('outside_thread.changed', { ...data, mood: 'Secret words' }, { threadId: 'thr_1' })])).toEqual({ accepted: 1, rejected: [] })
    expect(heard.map((e) => e.data)).toEqual([data] as never)
    expect(JSON.stringify([...stored.values()])).not.toContain('mood')
    expect(entries().filter((e) => e.event === 'runner_event_later_fields')).toMatchObject([{ type: 'outside_thread.changed', fields: ['data.mood'], runner_instance_id: INSTANCE }])
    expect(JSON.stringify(entries())).not.toContain('Secret words')
  })

  test('an extra orgId or workspaceId on the event is invalid_data, and nothing of it is stored', async () => {
    const { take, stored } = intake()
    const a = finished({ orgId: ORG })
    const b = finished({ workspaceId: OTHER_WS })
    expect(await take([a, b])).toEqual({ accepted: 0, rejected: [{ id: a.id, reason: 'invalid_data' }, { id: b.id, reason: 'invalid_data' }] })
    expect(stored.size).toBe(0)
  })

  test('more than 8 KiB of data is too_large before its schema is read; 8 KiB or less goes on to the schema', async () => {
    const { take } = intake()
    const big = event('runner.warning', { code: 'disk_low', detail: 'x'.repeat(9 * 1024) })
    const small = event('runner.warning', { code: '' })
    const files = Array.from({ length: 15 }, (_, i) => `.nexgile/agents/${String(i).padStart(2, '0')}${'a'.repeat(480)}.md`)
    const near = event('repository.trust_files_changed', { repository: 'acme/app', files, fileCount: 15, truncated: false })
    expect(runnerEventDataBytes(near.data)).toBeGreaterThan(7 * 1024)
    expect(runnerEventDataBytes(near.data)).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    const answer = await take([big, small, near])
    expect(answer).toEqual({ accepted: 1, rejected: [{ id: big.id, reason: 'too_large' }, { id: small.id, reason: 'invalid_data' }] })
  })

  test('a negative token count, a wrong connection kind or a missing field of usage.ai_tokens is invalid_data', async () => {
    const { take } = intake()
    const usage = { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.0123 }
    const good = event('usage.ai_tokens', usage, { userId: EDITOR })
    const negative = event('usage.ai_tokens', { ...usage, outputTokens: -1 })
    const kind = event('usage.ai_tokens', { ...usage, connectionKind: 'free' })
    const missing = event('usage.ai_tokens', (({ costUsd: _c, ...rest }) => rest)(usage))
    const answer = await take([good, negative, kind, missing])
    expect(answer.accepted).toBe(1)
    expect(answer.rejected.map((r) => [r.id, r.reason])).toEqual([negative.id, kind.id, missing.id].map((id) => [id, 'invalid_data']))
  })

  test('something that is not an event at all is rejected with an empty id; a long id is not echoed', async () => {
    const { take } = intake()
    const answer = await take([null, 'thread.finished', 42, { ...finished(), id: 'x'.repeat(500) }])
    expect(answer).toEqual({ accepted: 0, rejected: [{ id: '', reason: 'invalid_data' }, { id: '', reason: 'invalid_data' }, { id: '', reason: 'invalid_data' }, { id: '', reason: 'invalid_data' }] })
  })

  test('no registered type keeps a data field that is not in its schema', async () => {
    const { take, stored } = intake()
    for (const type of Object.keys(RUNNER_EVENT_TYPES)) await take([event(type, { surprise: 'content' })])
    expect(stored.size).toBeGreaterThan(0)
    expect(JSON.stringify([...stored.values()])).not.toContain('surprise')
  })

  test('metrics count stored events by type and rejections by type and reason; an unknown type is counted as unknown', async () => {
    const { take, metrics } = intake()
    await take([finished(), event('made.up', {}), finished({ orgId: ORG })])
    const text = await metrics.registry.render()
    expect(text).toContain('runner_events_total{type="thread.finished"} 1')
    expect(text).toContain('runner_events_rejected_total{type="unknown",reason="unknown_type"} 1')
    expect(text).toContain('runner_events_rejected_total{type="thread.finished",reason="invalid_data"} 1')
    expect(text).not.toContain('made.up')
  })

  test('rejections are logged one by one up to the cap, then counted in one line', async () => {
    const { take, entries } = intake()
    await take(Array.from({ length: REJECTIONS_LOGGED_PER_CALL + 5 }, () => event('made.up', {})))
    expect(entries().filter((e) => e.event === 'runner_event_rejected')).toHaveLength(REJECTIONS_LOGGED_PER_CALL)
    expect(entries().find((e) => e.event === 'runner_event_rejected_more')?.count).toBe(5)
  })
})

describe('idempotency', () => {
  test('the same id twice stores one event and runs its sinks once; the second is still accepted', async () => {
    const seen: string[] = []
    const sinks = new RunnerEventSinks().add(['thread.finished'], async (e) => void seen.push(e.id))
    const { take, stored } = intake({ sinks })
    const once = finished()
    expect(await take([once])).toEqual({ accepted: 1, rejected: [] })
    expect(await take([once, once])).toEqual({ accepted: 2, rejected: [] })
    expect(stored.size).toBe(1)
    expect(seen).toEqual([once.id])
  })

  test('the same id in another workspace is another event', async () => {
    const { take, stored } = intake()
    const e = finished()
    await take([e])
    await take([e], principal(OTHER_WS))
    expect(stored.size).toBe(2)
  })
})

describe('the userId rule', () => {
  test("an editor's userId is kept; a member without access, or a userId that is not an id, is stored as null and logged", async () => {
    const got: Array<string | null | undefined> = []
    const sinks = new RunnerEventSinks().add(['thread.finished'], async (e) => void got.push(e.userId))
    const { take, stored, entries } = intake({ sinks })
    const kept = finished({ userId: EDITOR })
    const outsider = finished({ userId: OUTSIDER })
    const name = finished({ userId: 'alice@example.com' })
    await take([kept, outsider, name])
    expect(got).toEqual([EDITOR, null, null])
    expect(stored.get(`${WS}:${kept.id}`)?.userId).toBe(EDITOR)
    expect(stored.get(`${WS}:${outsider.id}`)?.userId).toBeNull()
    const dropped = entries().filter((e) => e.event === 'runner_event_user_dropped')
    expect(dropped.map((e) => e.runner_event_id)).toEqual([outsider.id, name.id])
    expect(dropped[0]?.user_id).toBe(OUTSIDER)
    // Text that is not an id is never logged
    expect(JSON.stringify(entries())).not.toContain('alice@example.com')
  })
})

describe('sinks', () => {
  test('a sink that throws rejects its event with invalid_data and a runner_event_rejected line; the batch goes on', async () => {
    const sinks = new RunnerEventSinks().add(['thread.finished'], async (e) => {
      if (e.title === 'boom') throw new Error('notifications are down: token=ghs_abcdefghijklmnopqrstuvwxyz0123456789')
    })
    const { take, stored, entries } = intake({ sinks })
    const boom = finished({ title: 'boom' })
    const answer = await take([finished(), boom, finished()])
    expect(answer).toEqual({ accepted: 2, rejected: [{ id: boom.id, reason: 'invalid_data' }] })
    expect(stored.has(`${WS}:${boom.id}`)).toBe(false)
    const line = entries().find((e) => e.event === 'runner_event_rejected')
    expect(line).toMatchObject({ type: 'thread.finished', reason: 'invalid_data', sink_failed: true, runner_instance_id: INSTANCE })
    expect(String(line?.error_message)).not.toContain('ghs_abcdefghijklmnopqrstuvwxyz0123456789')
  })

  test('a sink that gave way to another transaction is asked again at once, and the event counts once', async () => {
    let calls = 0
    const sinks = new RunnerEventSinks().add(['thread.finished'], async () => {
      calls++
      if (calls < EVENT_TRIES) throw Object.assign(new Error('deadlock detected'), { code: 'ERR_POSTGRES_SERVER_ERROR', errno: calls === 1 ? '40P01' : '40001' })
    })
    const { take, stored, metrics, entries } = intake({ sinks })
    expect(await take([finished(), event('task.finished', { taskId: 'task_1', outcome: 'succeeded', durationMs: 5 })])).toEqual({ accepted: 2, rejected: [] })
    expect([calls, stored.size]).toEqual([EVENT_TRIES, 2])
    expect(await metrics.registry.render()).toContain('runner_events_total{type="thread.finished"} 1')
    expect(entries().filter((e) => e.event === 'runner_event_again').map((e) => [e.attempt, e.sql_state])).toEqual([[1, '40P01'], [2, '40001'], [3, '40001']])
    expect(entries().some((e) => e.event === 'runner_event_rejected')).toBe(false)
  })

  test.each([
    ['gives way each time', () => Object.assign(new Error('deadlock detected'), { errno: '40P01' }), EVENT_TRIES],
    ['finds the database away', () => new DbUnavailableError('connection', 'The database connection failed', 'handoff.runs.lock'), 1],
  ] as const)('a sink that %s fails the whole call: the runner sends the events again, and those before it count once', async (_what, failure, tries) => {
    let away = true
    let calls = 0
    const sinks = new RunnerEventSinks().add(['thread.finished'], async (e) => {
      if (e.title !== 'second') return
      calls++
      if (away) throw failure()
    })
    const { take, stored, metrics } = intake({ sinks })
    const batch = [finished(), finished({ title: 'second' }), finished()]
    await expect(take(batch)).rejects.toThrow(failure().message)
    expect([calls, stored.size]).toEqual([tries, 1])
    away = false
    expect(await take(batch)).toEqual({ accepted: 3, rejected: [] })
    expect(stored.size).toBe(3)
    expect(await metrics.registry.render()).toContain('runner_events_total{type="thread.finished"} 3')
  })

  test('an event that fails so for an hour is refused, and those behind it go on', async () => {
    const sinks = new RunnerEventSinks().add(['thread.finished'], async (e) => {
      if (e.title === 'never') throw new DbStatementTimeoutError('handoff.runs.lock')
    })
    const { take } = intake({ sinks })
    const never = finished({ title: 'never', at: new Date(Date.parse('2026-11-29T12:00:01.000Z') - RESENT_FOR_MS).toISOString() })
    expect(await take([never, finished()])).toEqual({ accepted: 1, rejected: [{ id: never.id, reason: 'invalid_data' }] })
  })

  test('a registered sink gets its types only, with the credential’s organisation, workspace and instance', async () => {
    const got: Array<[string, string, string, string]> = []
    removers.push(registerRunnerEventSink(['task.finished'], async (e: RunnerEvent, ctx) => void got.push([e.type, ctx.orgId, ctx.workspaceId, ctx.runnerInstanceId])))
    const { take } = intake()
    await take([finished(), event('task.finished', { taskId: 'task_1', outcome: 'succeeded', durationMs: 5 })])
    expect(got).toEqual([['task.finished', ORG, WS, INSTANCE]])
  })

  test('a removed sink is not called again', async () => {
    let calls = 0
    const remove = registerRunnerEventSink(['thread.finished'], async () => void calls++)
    const { take } = intake()
    await take([finished()])
    remove()
    await take([finished()])
    expect(calls).toBe(1)
  })
})

describe('a database failure outside the sinks', () => {
  test('fails the whole call, so the runner resends the batch', async () => {
    const db = { withOrg: async () => Promise.reject(new Error('connection lost')) } as unknown as Db
    const take = createRunnerEventIntake({ db, sinks: new RunnerEventSinks(), metrics: createHttpMetrics(), now: Date.now })
    await expect(take(principal(), [finished()], createCapturingLogger().logger)).rejects.toThrow('connection lost')
  })
})

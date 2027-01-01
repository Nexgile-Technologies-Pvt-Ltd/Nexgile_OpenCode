/**
 * The page's store of one document's agent job (SAG-01 step 8) with a scripted client and timers run by hand: the
 * newest job on load, a press sends one create with its Idempotency-Key, the job is read every 2 seconds until it is
 * final (slower after failed reads, never after it ended or the page closed), a refusal's sentence, cancel, and an
 * older answer never replacing a newer job.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentJob } from '@nexgile/platform-client'
import { createAgentJobStore, POLL_MAX_MS, POLL_MS } from '../store'
import { isJobEventOf } from '../useJobEvents'

const ORG = '01a2273d-97a2-7000-9e62-0000000000f1'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'

const job = (n: number, o: Partial<AgentJob> = {}): AgentJob => ({
  id: `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`,
  projectId: PROJECT,
  specId: SPEC,
  documentId: DOC,
  kind: 'draft',
  target: 'requirements',
  source: 'person',
  requestedBy: 'u1',
  requestedByName: 'Ann Owner',
  automationId: null,
  status: 'queued',
  instruction: null,
  hasSelection: false,
  model: null,
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  maxCostUsd: 1,
  suggestionCount: 0,
  guessCount: 0,
  skippedCount: 0,
  errorCode: null,
  errorDetail: null,
  createdAt: `2026-12-02T10:00:${String(n).padStart(2, '0')}.000Z`,
  startedAt: null,
  finishedAt: null,
  ...o,
})

interface Call {
  id: string
  input: Record<string, unknown>
  opts?: { idempotencyKey?: string }
}

/** A client that answers each route from a queue of answers (a function may throw), and records each call. */
function scripted(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const calls: Call[] = []
  const client = {
    async call(id: string, input: Record<string, unknown>, opts?: { idempotencyKey?: string }) {
      calls.push({ id, input, ...(opts ? { opts } : {}) })
      const next = answers[id]?.shift()
      if (next === undefined) throw Object.assign(new Error(`no answer scripted for ${id}`), { code: 'internal', status: 500 })
      return typeof next === 'function' ? (next as () => unknown)() : next
    },
  }
  return { client: client as never, calls }
}

/** Timers run by hand. */
function clock() {
  const timers: Array<{ fn: () => void; ms: number; id: number }> = []
  let ids = 0
  return {
    timers,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++ids
      timers.push({ fn, ms, id })
      return id
    },
    clearTimer: (id: unknown) => {
      const at = timers.findIndex((t) => t.id === id)
      if (at >= 0) timers.splice(at, 1)
    },
    /** Runs the next timer and waits for what it started. */
    async tick() {
      const next = timers.shift()
      if (!next) throw new Error('no timer')
      next.fn()
      await flush()
      return next.ms
    },
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const refused = (code: string, status: number, details?: unknown) => () => {
  throw Object.assign(new Error(code), { code, status, details })
}

function storeWith(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const s = scripted(answers)
  const c = clock()
  let keys = 0
  const store = createAgentJobStore({ client: s.client, orgId: ORG, projectId: PROJECT, documentId: DOC, setTimer: c.setTimer, clearTimer: c.clearTimer, newKey: () => `key-${++keys}` })
  return { store, calls: s.calls, clock: c }
}

describe('the agent job store', () => {
  test("load: the document's newest job; none answers null; a job not final is read every 2 seconds", async () => {
    const { store, calls, clock } = storeWith({ 'specs.agentJobs.list': [{ jobs: [], next: null }, { jobs: [job(1, { status: 'running' })], next: null }], 'specs.agentJobs.get': [{ job: job(1, { status: 'running' }) }] })
    expect(store.snapshot().job).toBeUndefined()
    await store.load()
    expect(store.snapshot().job).toBeNull()
    expect(calls[0]).toEqual({ id: 'specs.agentJobs.list', input: { params: { orgId: ORG, projectId: PROJECT }, query: { documentId: DOC, limit: 1 } } })
    expect(clock.timers).toHaveLength(0)
    await store.load()
    expect(store.snapshot().job?.status).toBe('running')
    expect(clock.timers.map((t) => t.ms)).toEqual([POLL_MS])
    expect(await clock.tick()).toBe(POLL_MS)
    expect(calls.at(-1)).toEqual({ id: 'specs.agentJobs.get', input: { params: { orgId: ORG, jobId: job(1).id } } })
  })

  test('a press sends one create with its own Idempotency-Key; a second press while it is on its way sends nothing', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store, calls } = storeWith({ 'specs.agentJobs.create': [() => pending] })
    const first = store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    expect(await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })).toBe(false)
    expect(store.snapshot().busy).toBe(true)
    answer({ job: job(2) })
    expect(await first).toBe(true)
    expect(calls).toEqual([{ id: 'specs.agentJobs.create', input: { params: { orgId: ORG, projectId: PROJECT }, body: { kind: 'draft', target: 'requirements', specId: SPEC } }, opts: { idempotencyKey: 'key-1' } }])
    expect(store.snapshot()).toMatchObject({ busy: false, problem: null, composing: null })
    expect(store.snapshot().job?.id).toBe(job(2).id)
  })

  test('read until final: queued, running, succeeded; then no more reads, and finishedVersion moves once', async () => {
    const { store, calls, clock } = storeWith({
      'specs.agentJobs.create': [{ job: job(3) }],
      'specs.agentJobs.get': [{ job: job(3, { status: 'running', startedAt: '2026-12-02T10:00:04.000Z' }) }, { job: job(3, { status: 'succeeded', suggestionCount: 3, finishedAt: '2026-12-02T10:00:40.000Z' }) }],
    })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    const seen: string[] = []
    store.subscribe(() => seen.push(store.snapshot().job?.status ?? 'none'))
    await clock.tick()
    expect(store.snapshot().finishedVersion).toBe(0)
    await clock.tick()
    expect(store.snapshot().job).toMatchObject({ status: 'succeeded', suggestionCount: 3 })
    expect(store.snapshot().finishedVersion).toBe(1)
    expect(clock.timers).toHaveLength(0)
    expect(seen).toEqual(['running', 'succeeded'])
    expect(calls.filter((c) => c.id === 'specs.agentJobs.get')).toHaveLength(2)
  })

  test('failed reads wait twice as long each time, at most 30 s, and 2 s again after one answers', async () => {
    const down = refused('network', 0)
    const { store, clock } = storeWith({ 'specs.agentJobs.create': [{ job: job(4) }], 'specs.agentJobs.get': [down, down, down, down, down, down, { job: job(4, { status: 'running' }) }] })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    const waits: number[] = []
    for (let i = 0; i < 7; i++) waits.push(await clock.tick())
    expect(waits).toEqual([POLL_MS, 4000, 8000, 16000, POLL_MAX_MS, POLL_MAX_MS, POLL_MAX_MS])
    expect(clock.timers.map((t) => t.ms)).toEqual([POLL_MS])
    expect(store.snapshot().problem).toBeNull()
  })

  test('a job that is gone (404) stops the reads and says so', async () => {
    const { store, clock } = storeWith({ 'specs.agentJobs.create': [{ job: job(5) }], 'specs.agentJobs.get': [refused('not_found', 404)] })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    await clock.tick()
    expect(store.snapshot().job).toBeNull()
    expect(store.snapshot().problem?.key).toBe('specs.agent.errors.gone')
    expect(clock.timers).toHaveLength(0)
  })

  test('a refusal shows its sentence and keeps the instruction box; a 401 shows nothing', async () => {
    const { store } = storeWith({ 'specs.agentJobs.create': [refused('job_running', 409, { requestedByName: 'Ben Editor' }), refused('unauthenticated', 401)] })
    store.compose({ selection: { exact: 'End idle sessions' } })
    expect(await store.start({ kind: 'refine', target: 'requirements', specId: SPEC, instruction: 'Shorter' })).toBe(false)
    expect(store.snapshot().problem).toEqual({ key: 'specs.agent.errors.jobRunningBy', values: { name: 'Ben Editor' } })
    expect(store.snapshot().composing).toEqual({ selection: { exact: 'End idle sessions' } })
    expect(await store.start({ kind: 'refine', target: 'requirements', specId: SPEC })).toBe(false)
    expect(store.snapshot().problem).toBeNull()
  })

  test("somebody else's job: a quiet read shows it and follows it; a quiet read that fails changes nothing on the page", async () => {
    const theirs = job(8, { status: 'running', requestedByName: 'Ben Editor' })
    const { store, clock } = storeWith({ 'specs.agentJobs.list': [{ jobs: [job(7, { status: 'succeeded' })], next: null }, { jobs: [theirs], next: null }, refused('internal', 500)] })
    await store.load()
    expect(store.snapshot().job?.status).toBe('succeeded')
    expect(clock.timers).toHaveLength(0)
    store.compose({ selection: null })
    await store.load(true)
    expect(store.snapshot()).toMatchObject({ job: { id: theirs.id, status: 'running' }, composing: { selection: null }, problem: null })
    expect(clock.timers).toHaveLength(1)
    await store.load(true)
    expect(store.snapshot()).toMatchObject({ job: { id: theirs.id }, problem: null })
  })

  test("a start refused because somebody else's job runs shows that job under the sentence", async () => {
    const theirs = job(8, { status: 'running', requestedByName: 'Ben Editor' })
    const { store } = storeWith({
      'specs.agentJobs.create': [refused('job_running', 409, { requestedByName: 'Ben Editor' })],
      'specs.agentJobs.list': [{ jobs: [theirs], next: null }],
    })
    expect(await store.start({ kind: 'refine', target: 'requirements', specId: SPEC })).toBe(false)
    await flush()
    expect(store.snapshot().job?.id).toBe(theirs.id)
    expect(store.snapshot().problem).toEqual({ key: 'specs.agent.errors.jobRunningBy', values: { name: 'Ben Editor' } })
  })

  test('"Wait for it to finish" goes once that job finished; any other sentence stays', async () => {
    const theirs = job(8, { status: 'running', requestedByName: 'Ben Editor' })
    const ended = job(8, { status: 'failed', errorCode: 'turn_failed', finishedAt: '2026-12-02T10:00:30.000Z' })
    const { store } = storeWith({
      'specs.agentJobs.create': [refused('job_running', 409, { requestedByName: 'Ben Editor' })],
      'specs.agentJobs.list': [{ jobs: [theirs], next: null }, { jobs: [ended], next: null }],
    })
    await store.start({ kind: 'refine', target: 'requirements', specId: SPEC })
    await flush()
    await store.load(true)
    expect(store.snapshot()).toMatchObject({ job: { id: theirs.id, status: 'failed' }, problem: null })

    const other = storeWith({ 'specs.agentJobs.list': [{ jobs: [theirs], next: null }, { jobs: [ended], next: null }] }).store
    await other.load()
    other.showProblem({ key: 'specs.agent.errors.selectionTooLong' })
    await other.load(true)
    expect(other.snapshot().problem).toEqual({ key: 'specs.agent.errors.selectionTooLong' })
  })

  test('the page reads again for an event of a job of its document, or of a job without one, and for no other event', () => {
    const other = '01a2273d-97a2-7000-9e62-0000000000d2'
    expect(isJobEventOf({ type: 'agent_job.changed', documentId: DOC }, DOC)).toBe(true)
    expect(isJobEventOf({ type: 'agent_job.changed' }, DOC)).toBe(true)
    expect(isJobEventOf({ type: 'agent_job.changed', documentId: other }, DOC)).toBe(false)
    expect(isJobEventOf({ type: 'comment.changed', documentId: DOC }, DOC)).toBe(false)
  })

  test('cancel: the answer shows at once, the reads stop; a refused cancel says why', async () => {
    const { store, calls, clock } = storeWith({
      'specs.agentJobs.create': [{ job: job(6, { status: 'running' }) }, { job: job(7, { status: 'running' }) }],
      'specs.agentJobs.cancel': [{ job: job(6, { status: 'canceled', errorCode: 'canceled', finishedAt: '2026-12-02T10:00:30.000Z' }) }, refused('forbidden', 403)],
    })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    await store.cancel()
    expect(calls.at(-1)).toEqual({ id: 'specs.agentJobs.cancel', input: { params: { orgId: ORG, jobId: job(6).id } } })
    expect(store.snapshot().job).toMatchObject({ status: 'canceled' })
    expect(store.snapshot().finishedVersion).toBe(1)
    expect(clock.timers).toHaveLength(0)
    // a final job is not cancelled again
    await store.cancel()
    expect(calls.filter((c) => c.id === 'specs.agentJobs.cancel')).toHaveLength(1)
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    await store.cancel()
    expect(store.snapshot().problem?.key).toBe('specs.agent.errors.forbidden')
    expect(store.snapshot().job?.status).toBe('running')
  })

  test('cancel, while the start is not answered yet and the stream showed its job: it goes out with that answer, once', async () => {
    let answer!: (v: unknown) => void
    const slow = new Promise((resolve) => (answer = resolve))
    const { store, calls } = storeWith({
      'specs.agentJobs.create': [() => slow],
      'specs.agentJobs.list': [{ jobs: [job(6)] }],
      'specs.agentJobs.cancel': [{ job: job(6, { status: 'canceled', errorCode: 'canceled', finishedAt: '2026-12-02T10:00:30.000Z' }) }],
    })
    const started = store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    await store.load(true)
    expect(store.snapshot()).toMatchObject({ job: { id: job(6).id }, busy: true })
    const canceled = [store.cancel(), store.cancel()]
    await flush()
    expect(calls.filter((c) => c.id === 'specs.agentJobs.cancel')).toHaveLength(0)
    answer({ job: job(6) })
    expect(await started).toBe(true)
    await Promise.all(canceled)
    expect(calls.filter((c) => c.id === 'specs.agentJobs.cancel')).toHaveLength(1)
    expect(store.snapshot()).toMatchObject({ job: { status: 'canceled' }, busy: false, problem: null })
  })

  test('a load that answers after a press never puts the older job back', async () => {
    let answer!: (v: unknown) => void
    const slow = new Promise((resolve) => (answer = resolve))
    const { store } = storeWith({ 'specs.agentJobs.list': [() => slow], 'specs.agentJobs.create': [{ job: job(9) }] })
    const loading = store.load()
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    answer({ jobs: [job(8, { status: 'succeeded' })], next: null })
    await loading
    expect(store.snapshot().job?.id).toBe(job(9).id)
  })

  test('stop: no more reads, and an answer that arrives after it changes nothing', async () => {
    let answer!: (v: unknown) => void
    const slow = new Promise((resolve) => (answer = resolve))
    const { store, clock } = storeWith({ 'specs.agentJobs.create': [{ job: job(10) }], 'specs.agentJobs.get': [() => slow] })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    void clock.tick()
    store.stop()
    answer({ job: job(10, { status: 'running' }) })
    await flush()
    expect(store.snapshot().job?.status).toBe('queued')
    expect(clock.timers).toHaveLength(0)
  })

  test('a passage too long for Ask agent: the sentence without a request; the box closes', () => {
    const { store, calls } = storeWith({})
    store.showProblem({ key: 'specs.agent.errors.selectionTooLong' })
    expect(store.snapshot().problem?.key).toBe('specs.agent.errors.selectionTooLong')
    store.compose({ selection: null })
    expect(store.snapshot().problem).toBeNull()
    store.closeComposer()
    expect(store.snapshot().composing).toBeNull()
    expect(calls).toHaveLength(0)
  })

  test('what was written for the job: another tab of the panel and the same button again leave it, another box, Cancel and a job that began do not', async () => {
    const nothing = { instruction: '', picked: [] }
    const { store } = storeWith({ 'specs.agentJobs.create': [refused('job_running', 409, {}), { job: job(3) }] })
    store.compose({ kind: 'refine', selection: null })
    store.write({ instruction: 'Say it shorter' })
    store.compose({ selection: null })
    expect(store.snapshot().begun).toEqual({ instruction: 'Say it shorter', picked: [] })
    store.compose({ selection: { exact: 'End idle sessions' } })
    expect(store.snapshot().begun).toEqual(nothing)
    store.write({ instruction: 'In plain words' })
    store.closeComposer()
    expect(store.snapshot().begun).toEqual(nothing)
    store.compose({ kind: 'draft', selection: null })
    store.write({ instruction: 'Ten requirements' })
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    expect(store.snapshot().begun.instruction).toBe('Ten requirements')
    await store.start({ kind: 'draft', target: 'requirements', specId: SPEC })
    expect(store.snapshot().begun).toEqual(nothing)
  })
})

/**
 * Suggest themes' store on the inbox (SAG-05 step 6) with a scripted client and timers run by hand: the newest
 * `group_feedback` job on load (and its proposals once it succeeded), one start per press with its Idempotency-Key,
 * reads every 2 seconds until the run is final (slower after failed reads), accept, reject and Accept all replacing
 * the proposals they name, a stale proposal read back as stale, no new items, cancel, and nothing after the page closed.
 */
import { describe, expect, test } from 'bun:test'
import { createSuggestStore, POLL_MAX_MS, POLL_MS } from '../suggest-store'
import { en } from '../../__tests__/fixtures'
import { clock, flush, job, ORG, PROJECT, proposal, refused, scripted, uuid } from './fixtures'

function storeWith(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const s = scripted(answers)
  const c = clock()
  let keys = 0
  let changed = 0
  const store = createSuggestStore({ client: s.client, orgId: ORG, projectId: PROJECT, setTimer: c.setTimer, clearTimer: c.clearTimer, newKey: () => `key-${++keys}`, onChanged: () => changed++ })
  return { store, calls: s.calls, clock: c, changed: () => changed }
}

const succeeded = (n: number) => job(n, { status: 'succeeded', result: { kind: 'group_feedback', counts: { items: 3, more: 0, proposals: 2, newThemes: 1, skipped: 0 } } } as never)

describe("Suggest themes' store", () => {
  test('load: no run yet answers null and reads nothing more; the list asks for the newest group_feedback job only', async () => {
    const { store, calls, clock } = storeWith({ 'specs.agentJobs.list': [{ jobs: [], next: null }] })
    expect(store.snapshot().job).toBeUndefined()
    await store.load()
    expect(store.snapshot()).toMatchObject({ job: null, proposals: null, problem: null })
    expect(calls).toEqual([{ id: 'specs.agentJobs.list', input: { params: { orgId: ORG, projectId: PROJECT }, query: { kind: 'group_feedback', limit: 1 } } }])
    expect(clock.timers).toHaveLength(0)
  })

  test("load: a finished run is read whole (the list leaves its report out), then its proposals", async () => {
    const { store, calls } = storeWith({
      'specs.agentJobs.list': [{ jobs: [job(1, { status: 'succeeded' })], next: null }],
      'specs.agentJobs.get': [{ job: succeeded(1) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1), proposal(2)] }],
    })
    await store.load()
    expect(calls.map((c) => c.id)).toEqual(['specs.agentJobs.list', 'specs.agentJobs.get', 'specs.themeProposals.list'])
    expect(calls[2]!.input).toEqual({ params: { orgId: ORG, jobId: job(1).id } })
    expect(store.snapshot().proposals?.map((p) => p.item.key)).toEqual(['FB-1', 'FB-2'])
    expect(store.snapshot().job?.result).toMatchObject({ counts: { proposals: 2 } })
  })

  test('a list that holds another kind (a server without the filter) is not taken for a Suggest themes run', async () => {
    const { store, calls } = storeWith({ 'specs.agentJobs.list': [{ jobs: [job(1, { kind: 'draft' })], next: null }] })
    await store.load()
    expect(store.snapshot().job).toBeNull()
    expect(calls).toHaveLength(1)
  })

  test('a press sends one start with its own Idempotency-Key; a second press while it is on its way, or while the run is going, sends nothing', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store, calls, clock } = storeWith({ 'specs.feedback.suggestThemes': [() => pending] })
    const first = store.start()
    expect(await store.start()).toBe(false)
    expect(store.snapshot().busy).toBe(true)
    answer({ job: job(2) })
    expect(await first).toBe(true)
    expect(calls).toEqual([{ id: 'specs.feedback.suggestThemes', input: { params: { orgId: ORG, projectId: PROJECT } }, opts: { idempotencyKey: 'key-1' } }])
    expect(store.snapshot()).toMatchObject({ busy: false, problem: null, proposals: null })
    expect(await store.start()).toBe(false)
    expect(calls).toHaveLength(1)
    expect(clock.timers.map((t) => t.ms)).toEqual([POLL_MS])
  })

  test('an agent that cannot work: the reason and what to do, not "Something went wrong"; other refusals keep their words', async () => {
    const said = async (status: number, code: string, details: Record<string, unknown>) => {
      const { store } = storeWith({ 'specs.feedback.suggestThemes': [refused(code, status, details)] })
      expect(await store.start()).toBe(false)
      expect(store.snapshot().busy).toBe(false)
      return store.snapshot().problem?.key
    }
    expect(await said(409, 'agent_not_ready', { reason: 'no_default_connection' })).toBe('specs.agent.errors.agentNotReady')
    expect(await said(409, 'agent_not_ready', { reason: 'connection_not_shared' })).toBe('specs.agent.errors.agentNotShared')
    expect(await said(409, 'agent_not_ready', { reason: 'connection_failing' })).toBe('specs.agent.errors.agentConnectionFailing')
    expect(await said(402, 'quota_exceeded', { limitKey: 'specs.agent_jobs.daily' })).toBe('specs.agent.errors.jobsDaily')
    expect(await said(402, 'quota_exceeded', { limitKey: 'specs.agent.daily_cost' })).toBe('specs.agent.errors.dailyCost')
    expect(await said(422, 'invalid_target', { reason: 'no_new_items' })).toBe('specs.feedback.suggest.errors.noNewItems')
    expect(en('specs.agent.errors.agentNotReady')).toContain('no AI connection')
  })

  test('read until final: queued, running, succeeded; then its proposals and no more reads', async () => {
    const { store, calls, clock } = storeWith({
      'specs.feedback.suggestThemes': [{ job: job(3) }],
      'specs.agentJobs.get': [{ job: job(3, { status: 'running' }) }, { job: succeeded(3) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1)] }],
    })
    await store.start()
    await clock.tick()
    expect(store.snapshot().job?.status).toBe('running')
    expect(store.snapshot().proposals).toBeNull()
    await clock.tick()
    expect(store.snapshot().job?.status).toBe('succeeded')
    expect(store.snapshot().proposals).toHaveLength(1)
    expect(clock.timers).toHaveLength(0)
    expect(calls.map((c) => c.id)).toEqual(['specs.feedback.suggestThemes', 'specs.agentJobs.get', 'specs.agentJobs.get', 'specs.themeProposals.list'])
  })

  test('failed reads wait longer each time, at most 30 seconds, and a good read goes back to 2', async () => {
    const down = refused('internal', 500)
    const { store, clock } = storeWith({
      'specs.feedback.suggestThemes': [{ job: job(4) }],
      'specs.agentJobs.get': [down, down, down, down, down, down, { job: job(4, { status: 'running' }) }],
    })
    await store.start()
    const waits: number[] = []
    for (let i = 0; i < 7; i++) waits.push(await clock.tick())
    expect(waits).toEqual([POLL_MS, 4000, 8000, 16000, POLL_MAX_MS, POLL_MAX_MS, POLL_MAX_MS])
    expect(clock.timers.map((t) => t.ms)).toEqual([POLL_MS])
    expect(store.snapshot().problem).toBeNull()
  })

  test('no new items: the sentence, and no run', async () => {
    const { store, clock } = storeWith({ 'specs.feedback.suggestThemes': [refused('invalid_target', 422, { reason: 'no_new_items' })] })
    expect(await store.start()).toBe(false)
    expect(store.snapshot().problem?.key).toBe('specs.feedback.suggest.errors.noNewItems')
    expect(store.snapshot().job).toBeUndefined()
    expect(clock.timers).toHaveLength(0)
  })

  test('accept and reject replace the proposal they name; only an accept tells the page items changed', async () => {
    const { store, calls, changed } = storeWith({
      'specs.agentJobs.list': [{ jobs: [succeeded(1)], next: null }],
      'specs.agentJobs.get': [{ job: succeeded(1) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1), proposal(2)] }],
      'specs.themeProposals.accept': [{ proposal: proposal(1, { state: 'accepted', item: { id: uuid('fb00', 1), key: 'FB-1', title: 'Item 1', status: 'triaged' } }) }],
      'specs.themeProposals.reject': [{ proposal: proposal(2, { state: 'rejected' }) }],
    })
    await store.load()
    await store.accept(proposal(1).id)
    expect(calls.at(-1)).toEqual({ id: 'specs.themeProposals.accept', input: { params: { orgId: ORG, proposalId: proposal(1).id } } })
    expect(changed()).toBe(1)
    await store.reject(proposal(2).id)
    expect(changed()).toBe(1)
    expect(store.snapshot().proposals?.map((p) => [p.item.key, p.state, p.item.status])).toEqual([
      ['FB-1', 'accepted', 'triaged'],
      ['FB-2', 'rejected', 'new'],
    ])
    expect(store.snapshot().deciding.size).toBe(0)
  })

  test('a second press on the same proposal while its decision is on its way sends nothing; Accept all waits for none', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store, calls } = storeWith({
      'specs.agentJobs.list': [{ jobs: [succeeded(1)], next: null }],
      'specs.agentJobs.get': [{ job: succeeded(1) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1)] }],
      'specs.themeProposals.accept': [() => pending],
    })
    await store.load()
    const first = store.accept(proposal(1).id)
    await store.accept(proposal(1).id)
    expect([...store.snapshot().deciding]).toEqual([proposal(1).id])
    answer({ proposal: proposal(1, { state: 'accepted' }) })
    await first
    expect(calls.filter((c) => c.id === 'specs.themeProposals.accept')).toHaveLength(1)
  })

  test('a stale proposal: the sentence, nothing changed, and the proposals read again show it stale', async () => {
    const { store, changed } = storeWith({
      'specs.agentJobs.list': [{ jobs: [succeeded(1)], next: null }],
      'specs.agentJobs.get': [{ job: succeeded(1) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1)] }, { proposals: [proposal(1, { state: 'stale', item: { id: uuid('fb00', 1), key: 'FB-1', title: 'Item 1', status: 'declined' } })] }],
      'specs.themeProposals.accept': [refused('stale', 409)],
    })
    await store.load()
    await store.accept(proposal(1).id)
    expect(store.snapshot().problem?.key).toBe('specs.feedback.proposals.errors.stale')
    expect(store.snapshot().proposals?.[0]?.state).toBe('stale')
    expect(changed()).toBe(0)
  })

  test('Accept all sends one call for the run and takes every proposal of its answer', async () => {
    const { store, calls, changed } = storeWith({
      'specs.agentJobs.list': [{ jobs: [succeeded(1)], next: null }],
      'specs.agentJobs.get': [{ job: succeeded(1) }],
      'specs.themeProposals.list': [{ proposals: [proposal(1), proposal(2), proposal(3, { state: 'stale' })] }],
      'specs.themeProposals.acceptAll': [{ accepted: 2, proposals: [proposal(1, { state: 'accepted' }), proposal(2, { state: 'accepted' }), proposal(3, { state: 'stale' })] }],
    })
    await store.load()
    await store.acceptAll()
    expect(calls.at(-1)).toEqual({ id: 'specs.themeProposals.acceptAll', input: { params: { orgId: ORG, jobId: job(1).id } } })
    expect(store.snapshot().proposals?.map((p) => p.state)).toEqual(['accepted', 'accepted', 'stale'])
    expect(changed()).toBe(1)
  })

  test('cancel asks the server to stop the run, and reading stops once it is final', async () => {
    const { store, calls, clock } = storeWith({
      'specs.feedback.suggestThemes': [{ job: job(5) }],
      'specs.agentJobs.cancel': [{ job: job(5, { status: 'canceled' }) }],
    })
    await store.start()
    await store.cancel()
    expect(calls.at(-1)).toEqual({ id: 'specs.agentJobs.cancel', input: { params: { orgId: ORG, jobId: job(5).id } } })
    expect(store.snapshot().job?.status).toBe('canceled')
    expect(clock.timers).toHaveLength(0)
  })

  test('a run that is gone (or no longer visible) stops being read', async () => {
    const { store, clock } = storeWith({ 'specs.feedback.suggestThemes': [{ job: job(6) }], 'specs.agentJobs.get': [refused('not_found', 404)] })
    await store.start()
    await clock.tick()
    expect(store.snapshot().job).toBeNull()
    expect(clock.timers).toHaveLength(0)
  })

  test('after the page closed, an answer on its way changes nothing and nothing more is read', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store, clock } = storeWith({ 'specs.feedback.suggestThemes': [{ job: job(7) }], 'specs.agentJobs.get': [() => pending] })
    await store.start()
    void clock.tick()
    store.stop()
    answer({ job: succeeded(7) })
    await flush()
    expect(store.snapshot().job?.status).toBe('queued')
    expect(clock.timers).toHaveLength(0)
  })

  test('an older load answering after a newer start never puts the older run back', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store } = storeWith({ 'specs.agentJobs.list': [() => pending], 'specs.feedback.suggestThemes': [{ job: job(9) }] })
    const loading = store.load()
    await store.start()
    answer({ jobs: [job(8, { status: 'failed' })], next: null })
    await loading
    expect(store.snapshot().job?.id).toBe(job(9).id)
  })
})

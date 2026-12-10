/**
 * PLT-15 step 8: `createFakeRunnerCalls`, the stand-in for `callRunner` and `subscribeRunner` in other services'
 * unit tests. It records what reached it, answers with `onCall`, refuses what the real one refuses, and `push`
 * reaches `subscribeRunner`.
 */
import { describe, expect, it } from 'bun:test'
import { RunnerCallError } from '../../src/modules/runners/call-runner.ts'
import { createFakeRunnerCalls } from './fake-runner-calls.ts'

const ORG = '0192f3a4-0000-7000-8000-00000000a001'
const WS = '0192f3a4-0000-7000-8000-00000000b001'
const WS2 = '0192f3a4-0000-7000-8000-00000000b002'
const USER = '0192f3a4-0000-7000-8000-00000000d001'
const target = { orgId: ORG, workspaceId: WS }
const asUser = { service: 'test', actingFor: { userId: USER } }

const refusal = async (p: Promise<unknown> | (() => unknown)): Promise<RunnerCallError> => {
  try {
    await (typeof p === 'function' ? p() : p)
  } catch (err) {
    expect(err).toBeInstanceOf(RunnerCallError)
    return err as RunnerCallError
  }
  throw new Error('expected a refusal')
}

describe('createFakeRunnerCalls', () => {
  it('records service, channel, args, actingFor and wake, and answers {} without a handler', async () => {
    const runner = createFakeRunnerCalls()
    expect(await runner.deps.callRunner(target, 'test:echo', ['a', { b: 1 }], asUser)).toEqual({})
    await runner.deps.callRunner(target, 'test:echo', [], { service: 'test', actingFor: { automation: 'nightly' }, wake: false, timeoutMs: 500 })
    expect(runner.calls).toEqual([
      { kind: 'call', target, service: 'test', channel: 'test:echo', args: ['a', { b: 1 }], actingFor: { userId: USER }, wake: true, timeoutMs: 30_000 },
      { kind: 'call', target, service: 'test', channel: 'test:echo', args: [], actingFor: { automation: 'nightly' }, wake: false, timeoutMs: 500 },
    ])
  })

  it('keeps a copy of the arguments, so a later change by the caller does not rewrite the record', async () => {
    const runner = createFakeRunnerCalls()
    const arg = { n: 1 }
    await runner.deps.callRunner(target, 'test:echo', [arg], asUser)
    arg.n = 2
    expect(runner.calls[0]!.args).toEqual([{ n: 1 }])
  })

  it('answers with onCall, which sees the arguments and the call', async () => {
    const runner = createFakeRunnerCalls()
    runner.onCall('test:echo', (args, call) => ({ echoed: args, for: call.actingFor }))
    expect(await runner.deps.callRunner(target, 'test:echo', [7], asUser)).toEqual({ echoed: [7], for: { userId: USER } })
    runner.onCall('test:echo', async () => 'replaced')
    expect(await runner.deps.callRunner(target, 'test:echo', [], asUser)).toBe('replaced')
  })

  it('passes a RunnerCallError a handler throws, and turns any other error into runner_error', async () => {
    const runner = createFakeRunnerCalls()
    runner.onCall('test:echo', () => {
      throw new RunnerCallError('workspace_unavailable', 'the workspace failed', 'failed')
    })
    expect(await refusal(runner.deps.callRunner(target, 'test:echo', [], asUser))).toMatchObject({ reason: 'workspace_unavailable', detail: 'failed' })
    runner.onCall('test:echo', async () => {
      throw new Error('boom')
    })
    expect(await refusal(runner.deps.callRunner(target, 'test:echo', [], asUser))).toMatchObject({ reason: 'runner_error', detail: 'HANDLER_ERROR' })
    expect(runner.calls).toHaveLength(2)
  })

  it('refuses like callRunner, before anything is recorded', async () => {
    const runner = createFakeRunnerCalls()
    expect((await refusal(runner.deps.callRunner(target, 'sessions:list', [], asUser))).detail).toBe('channel_not_allowed')
    expect((await refusal(runner.deps.callRunner(target, 'test:tick', [], asUser))).detail).toBe('channel_not_allowed')
    expect((await refusal(runner.deps.callRunner(target, 'test:echo', [], { service: 'no-such-service', actingFor: { userId: USER } }))).detail).toBe('service_unknown')
    expect((await refusal(runner.deps.callRunner(target, 'test:echo', [], { service: '__proto__', actingFor: { userId: USER } }))).detail).toBe('service_unknown')
    expect((await refusal(runner.deps.callRunner(target, 'test:echo', [], { service: 'test', actingFor: { userId: 'nobody' } }))).detail).toBe('acting_for_invalid')
    expect((await refusal(runner.deps.callRunner(target, 'test:echo', [], { ...asUser, timeoutMs: 0 }))).detail).toBe('timeout_invalid')
    expect((await refusal(() => runner.deps.subscribeRunner(target, 'test:echo', asUser))).detail).toBe('push_not_allowed')
    expect(runner.calls).toEqual([])
  })

  it('takes an allow-list of its own (a service that adds its entry tests it before the entry ships)', async () => {
    const runner = createFakeRunnerCalls({ services: { 'specs-agent': { channels: ['specs:runAgentJob'], pushes: ['specs:agentJobFinished'] } } })
    runner.onCall('specs:runAgentJob', () => ({ jobId: 'j1' }))
    expect(await runner.deps.callRunner(target, 'specs:runAgentJob', [], { service: 'specs-agent', actingFor: { userId: USER } })).toEqual({ jobId: 'j1' })
    expect((await refusal(runner.deps.callRunner(target, 'test:echo', [], asUser))).detail).toBe('service_unknown')
  })

  it('push reaches the open subscriptions of the channel, of one workspace when a target is given', async () => {
    const runner = createFakeRunnerCalls()
    const a = runner.deps.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]()
    const b = runner.deps.subscribeRunner({ orgId: ORG, workspaceId: WS2 }, 'test:tick', asUser)[Symbol.asyncIterator]()
    // A subscription opens when it is first read.
    expect(runner.push('test:tick', 'nobody yet')).toBe(0)
    const firstA = a.next()
    const firstB = b.next()
    expect(runner.subscribers('test:tick')).toBe(2)
    expect(runner.calls.map((c) => [c.kind, c.channel, c.target.workspaceId])).toEqual([
      ['subscribe', 'test:tick', WS],
      ['subscribe', 'test:tick', WS2],
    ])
    expect(runner.push('test:tick', { n: 1 })).toBe(2)
    expect(await firstA).toEqual({ value: { n: 1 }, done: false })
    expect(await firstB).toEqual({ value: { n: 1 }, done: false })
    expect(runner.push('test:tick', { n: 2 }, { workspaceId: WS })).toBe(1)
    runner.push('test:tick', { n: 3 }, { workspaceId: WS })
    expect(await a.next()).toEqual({ value: { n: 2 }, done: false })
    expect(await a.next()).toEqual({ value: { n: 3 }, done: false })
    await a.return!()
    await b.return!()
    expect(runner.subscribers('test:tick')).toBe(0)
    expect(runner.push('test:tick', 'after')).toBe(0)
  })

  it('a subscription ends when its signal aborts, and with disconnected on end()', async () => {
    const runner = createFakeRunnerCalls()
    const abort = new AbortController()
    const seen: unknown[] = []
    const reading = (async () => {
      for await (const v of runner.deps.subscribeRunner(target, 'test:tick', { ...asUser, signal: abort.signal })) seen.push(v)
    })()
    await Bun.sleep(0)
    runner.push('test:tick', 1)
    await Bun.sleep(0)
    abort.abort()
    await reading
    expect(seen).toEqual([1])

    const iter = runner.deps.subscribeRunner(target, 'test:tick', asUser)[Symbol.asyncIterator]()
    const next = iter.next()
    runner.end('test:tick')
    expect(await refusal(next)).toMatchObject({ reason: 'disconnected' })

    const aborted = new AbortController()
    aborted.abort()
    expect(await runner.deps.subscribeRunner(target, 'test:tick', { ...asUser, signal: aborted.signal })[Symbol.asyncIterator]().next()).toEqual({ value: undefined, done: true })
  })
})

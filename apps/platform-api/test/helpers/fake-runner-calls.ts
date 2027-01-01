/**
 * `createFakeRunnerCalls` (PLT-15 step 8): `callRunner` and `subscribeRunner` for the unit tests of a service that
 * calls runners (SAG-01, SAG-03, SAG-07, HND-02, OPS-07, WEB-16), without a runner or a database.
 *
 *   const runner = createFakeRunnerCalls()
 *   runner.onCall('specs:runAgentJob', (args) => ({ jobId: 'j1' }))
 *   const service = createSpecsAgent({ ...deps, ...runner.deps })
 *   // ... runner.calls[0] is { service: 'specs-agent', channel: 'specs:runAgentJob', args, actingFor, wake, ... }
 *   runner.push('specs:agentJobFinished', { jobId: 'j1' })
 *
 * It refuses what `callRunner` refuses, before anything is recorded (`RunnerCallError` `refused`: a service or
 * channel outside `PLATFORM_SERVICES`, an `actingFor` that is not a user id or an automation id, a bad
 * `timeoutMs`). A channel without a handler answers `{}`. A handler may throw a `RunnerCallError` (for example
 * `new RunnerCallError('workspace_unavailable', '...', 'failed')`) to play a failure; any other error becomes
 * `runner_error`, as a runner's handler error does. `push` reaches every open subscription of the channel (of one
 * workspace when `target` is given); `end` ends them the way a lost connection does.
 */
import { PLATFORM_SERVICES, type PlatformCallActingFor, type PlatformServiceEntry } from '@nexgile/platform-client/internal'
import {
  callTimeoutOf,
  checkPlatformCall,
  RunnerCallError,
  type CallRunner,
  type RunnerCallDeps,
  type RunnerCallOptions,
  type RunnerCallTarget,
  type SubscribeRunner,
} from '../../src/modules/runners/call-runner.ts'

export interface RecordedCall {
  kind: 'call' | 'subscribe'
  target: RunnerCallTarget
  service: string
  channel: string
  /** The arguments of a call (none for a subscription). */
  args: unknown[]
  actingFor: PlatformCallActingFor
  wake: NonNullable<RunnerCallOptions['wake']>
  timeoutMs: number
  /** How long the call would wait for a runner that still clones its repositories (only when it asked to). */
  startingMs?: number
}

export type FakeRunnerHandler = (args: unknown[], call: RecordedCall) => unknown

export interface FakeRunnerCalls {
  /** Pass to the service under test (`{ ...deps, ...runner.deps }`). */
  deps: RunnerCallDeps
  /** Every call and subscription that got past the checks, in order. */
  calls: RecordedCall[]
  /** Answers `channel` with `handler` (replacing an earlier one). */
  onCall(channel: string, handler: FakeRunnerHandler): void
  /** Sends a push to the open subscriptions of `channel` (only those of `target`'s workspace when given). Returns how many got it. */
  push(channel: string, payload: unknown, target?: Pick<RunnerCallTarget, 'workspaceId'>): number
  /** Ends the open subscriptions of `channel` with `disconnected` (all channels when omitted). */
  end(channel?: string): void
  /** Open subscriptions of `channel`. */
  subscribers(channel: string): number
}

interface OpenSubscription {
  channel: string
  workspaceId: string
  deliver(value: unknown): void
  fail(error: RunnerCallError): void
}

export function createFakeRunnerCalls(options: { services?: Readonly<Record<string, PlatformServiceEntry>> } = {}): FakeRunnerCalls {
  const services: Readonly<Record<string, PlatformServiceEntry>> = options.services ?? PLATFORM_SERVICES
  const calls: RecordedCall[] = []
  const handlers = new Map<string, FakeRunnerHandler>()
  const open = new Set<OpenSubscription>()

  const callRunner: CallRunner = async <T,>(target: RunnerCallTarget, channel: string, args: readonly unknown[], opts: Parameters<CallRunner>[3]): Promise<T> => {
    checkPlatformCall(services, String(opts.service), channel, 'channel', opts.actingFor, args)
    const call: RecordedCall = {
      kind: 'call',
      target: { orgId: target.orgId, workspaceId: target.workspaceId },
      service: opts.service,
      channel,
      args: structuredClone([...args]),
      actingFor: { ...opts.actingFor },
      wake: opts.wake ?? true,
      timeoutMs: callTimeoutOf(opts.timeoutMs),
      ...(opts.startingMs !== undefined ? { startingMs: opts.startingMs } : {}),
    }
    calls.push(call)
    const handler = handlers.get(channel)
    if (!handler) return {} as T
    try {
      return (await handler(call.args, call)) as T
    } catch (err) {
      if (err instanceof RunnerCallError) throw err
      throw new RunnerCallError('runner_error', `The runner answered ${channel} with an error: ${err instanceof Error ? err.message : String(err)}`, 'HANDLER_ERROR', { cause: err })
    }
  }

  const subscribeRunner: SubscribeRunner = (target, channel, opts) => {
    checkPlatformCall(services, String(opts.service), channel, 'push', opts.actingFor)
    const call: RecordedCall = {
      kind: 'subscribe',
      target: { orgId: target.orgId, workspaceId: target.workspaceId },
      service: opts.service,
      channel,
      args: [],
      actingFor: { ...opts.actingFor },
      wake: opts.wake ?? true,
      timeoutMs: callTimeoutOf(opts.timeoutMs),
    }
    return {
      [Symbol.asyncIterator](): AsyncIterator<unknown> {
        const queue: unknown[] = []
        let waiting: { resolve: (r: IteratorResult<unknown>) => void; reject: (e: unknown) => void } | null = null
        let ended: { error: RunnerCallError | null } | null = null
        let started = false
        const finish = (error: RunnerCallError | null) => {
          if (ended) return
          ended = { error }
          open.delete(sub)
          opts.signal?.removeEventListener('abort', onAbort)
          if (waiting) {
            const w = waiting
            waiting = null
            if (error) w.reject(error)
            else w.resolve({ value: undefined, done: true })
          }
        }
        const onAbort = () => finish(null)
        const sub: OpenSubscription = {
          channel,
          workspaceId: target.workspaceId,
          deliver(value) {
            if (waiting) {
              const w = waiting
              waiting = null
              w.resolve({ value, done: false })
            } else queue.push(value)
          },
          fail: (error) => finish(error),
        }
        const start = () => {
          if (started) return
          started = true
          calls.push(call)
          if (opts.signal?.aborted) return finish(null)
          opts.signal?.addEventListener('abort', onAbort, { once: true })
          open.add(sub)
        }
        return {
          async next(): Promise<IteratorResult<unknown>> {
            start()
            if (queue.length > 0) return { value: queue.shift(), done: false }
            if (ended) {
              if (ended.error) throw ended.error
              return { value: undefined, done: true }
            }
            return new Promise((resolve, reject) => {
              waiting = { resolve, reject }
            })
          },
          async return(): Promise<IteratorResult<unknown>> {
            finish(null)
            return { value: undefined, done: true }
          },
        }
      },
    }
  }

  return {
    deps: { callRunner, subscribeRunner },
    calls,
    onCall(channel, handler) {
      handlers.set(channel, handler)
    },
    push(channel, payload, target) {
      let n = 0
      for (const sub of [...open]) {
        if (sub.channel !== channel || (target && sub.workspaceId !== target.workspaceId)) continue
        sub.deliver(structuredClone(payload))
        n++
      }
      return n
    },
    end(channel) {
      for (const sub of [...open]) if (!channel || sub.channel === channel) sub.fail(new RunnerCallError('disconnected', 'The connection to the runner was lost', 'test_end'))
    },
    subscribers: (channel) => [...open].filter((s) => s.channel === channel).length,
  }
}

/**
 * Counts the web host's calls to the runner in development and test builds (WEB-02): the
 * development runner's end-to-end test asks `window.__nexgileWebPendingCalls()` which calls are
 * still waiting after a walk through Settings, so a method that never answers in the browser is
 * found. A production build returns the client as it is (the branch below is removed by the
 * minifier, and `build/guards.ts` fails a build whose chunks still name the global).
 */
import type { buildClientApi } from '@nexgile/app-ui/transport/build-api'

type RpcClient = Parameters<typeof buildClientApi>[0]

/** The global the end-to-end test reads (`build/guards.ts` checks no production chunk has it). */
export const PENDING_CALLS_GLOBAL = '__nexgileWebPendingCalls'

export interface PendingCall {
  channel: string
  /** How long the call has waited, in milliseconds */
  ageMs: number
}

type PendingCallsWindow = { [PENDING_CALLS_GLOBAL]?: () => PendingCall[] }

export interface CallCounterOptions {
  /** Counts only in development and test builds unless a test says so */
  enabled?: boolean
  /** Where the global goes: the window (a test passes its own object) */
  target?: PendingCallsWindow
  now?: () => number
}

/** The same client, with each `invoke` counted until it settles. */
export function installCallCounter<T extends RpcClient>(rpc: T, options: CallCounterOptions = {}): T {
  // Written out so a production build folds it to `false` and drops the rest
  const enabled = options.enabled ?? (import.meta.env.DEV || import.meta.env.MODE === 'test')
  if (!enabled) return rpc
  const target = options.target ?? (typeof window === 'undefined' ? undefined : (window as unknown as PendingCallsWindow))
  const now = options.now ?? (() => Date.now())
  const pending = new Map<number, { channel: string; started: number }>()
  let next = 0
  if (target) target[PENDING_CALLS_GLOBAL] = () => [...pending.values()].map(call => ({ channel: call.channel, ageMs: now() - call.started }))
  return {
    ...rpc,
    invoke: (channel: string, ...args: unknown[]) => {
      const id = next++
      pending.set(id, { channel, started: now() })
      const settle = () => {
        pending.delete(id)
      }
      let result: Promise<unknown>
      try {
        result = Promise.resolve(rpc.invoke(channel, ...args))
      } catch (error) {
        settle()
        throw error
      }
      result.then(settle, settle)
      return result
    },
  }
}

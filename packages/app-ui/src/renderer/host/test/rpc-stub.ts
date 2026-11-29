/**
 * An in-memory RPC client for the test host (FND-03): it answers the channels it was given and
 * nothing else, with no network. A channel it has no answer for resolves to `undefined` and is
 * logged once (`[test-host] no answer for <channel>`), so a missing answer shows up in the browser
 * smoke test's console instead of hiding.
 */
import type { RpcClient } from '@nexgile/server-core/transport'
import type { HostLogger } from '../types'

/** What the stub answers a channel with: a value (copied for each call) or a function of the call's arguments. */
export type TestAnswer = unknown | ((...args: any[]) => unknown)

export class InMemoryRpcClient implements RpcClient {
  private readonly answers: Map<string, TestAnswer>
  private readonly listeners = new Map<string, Set<(...args: any[]) => void>>()
  private readonly capabilities = new Map<string, (...args: any[]) => unknown>()
  private readonly missing = new Set<string>()
  private readonly calls: { channel: string; args: unknown[] }[] = []

  constructor(answers: Record<string, TestAnswer>, private readonly logger: Pick<HostLogger, 'warn'>) {
    this.answers = new Map(Object.entries(answers))
  }

  async invoke(channel: string, ...args: any[]): Promise<any> {
    this.calls.push({ channel, args })
    if (!this.answers.has(channel)) {
      if (!this.missing.has(channel)) {
        this.missing.add(channel)
        this.logger.warn(`[test-host] no answer for ${channel}`)
      }
      return undefined
    }
    const answer = this.answers.get(channel)
    return typeof answer === 'function' ? await (answer as (...a: unknown[]) => unknown)(...args) : copy(answer)
  }

  on(channel: string, callback: (...args: any[]) => void): () => void {
    let set = this.listeners.get(channel)
    if (!set) {
      set = new Set()
      this.listeners.set(channel, set)
    }
    set.add(callback)
    return () => { set!.delete(callback) }
  }

  handleCapability(channel: string, handler: (...args: any[]) => Promise<any> | any): void {
    this.capabilities.set(channel, handler)
  }

  /** A channel is offered when the stub has an answer for it. */
  isChannelAvailable(channel: string): boolean {
    return this.answers.has(channel)
  }

  /** Sends an event to the app, as the server's push would. */
  emit(channel: string, ...args: unknown[]): void {
    for (const callback of this.listeners.get(channel) ?? []) callback(...args)
  }

  /** Sets or replaces the answer for a channel. */
  answer(channel: string, value: TestAnswer): void {
    this.answers.set(channel, value)
  }

  /** Channels the app asked for that had no answer, in the order first asked. */
  unanswered(): string[] {
    return [...this.missing]
  }

  /** Every call so far, oldest first. */
  callLog(): { channel: string; args: unknown[] }[] {
    return [...this.calls]
  }
}

function copy<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  try {
    return structuredClone(value)
  } catch {
    return value
  }
}

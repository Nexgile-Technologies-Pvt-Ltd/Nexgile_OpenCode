/**
 * What a call to a model sent, where its provider never says so: a person stopped the answer, or the connection broke. Most providers count only at the end.
 *
 * The size of a request in bytes says it only roughly, and nearly all that a chat sends again comes from the provider's cache, at a tenth or a fiftieth of the
 * price. Both are known from the calls before it, whose providers did count: how many tokens the same model makes of so many bytes, and how much of this chat
 * the provider had a moment ago. Without a call before it everything counts as new.
 */
import type { UsedTokens } from './measure.ts'

/** Providers keep what was sent for five minutes at least. */
const FRESH_MS = 5 * 60_000
const LAST_CALLS = 5
const MOST_AGENTS = 500

export type SentTokens = Pick<UsedTokens, 'input' | 'cacheRead' | 'cacheWrite'>

interface Call {
  at: number
  model: string
  sent: number
}

export class SentSizes {
  private readonly calls = new Map<string, Call[]>()
  /** By model: how the largest call that was counted compares with what its size had said, and whether the provider keeps what it reads. */
  private readonly models = new Map<string, { guessed: number; rate: number; keeps: boolean }>()
  constructor(private readonly now: () => number = Date.now) {}

  /** `guessed`: the tokens by the size of the request, which are more than there are (`request.ts`). */
  of(agent: string, model: string, guessed: number): SentTokens {
    const known = this.models.get(model)
    const sent = Math.ceil(guessed * Math.min(1, known?.rate ?? 1))
    const before = known?.keeps ? (this.calls.get(agent) ?? []).filter((call) => call.model === model && call.sent <= sent && this.now() - call.at < FRESH_MS) : []
    const cacheRead = Math.max(0, ...before.map((call) => call.sent))
    return { input: sent - cacheRead, cacheRead, cacheWrite: 0 }
  }

  /** The provider counted this one. */
  heard(agent: string, model: string, guessed: number, { input, cacheRead, cacheWrite }: UsedTokens): void {
    const sent = input + cacheRead + cacheWrite
    if (sent <= 0 || guessed <= 0) return
    const known = this.models.get(model)
    const isLargest = !known || guessed >= known.guessed
    this.models.set(model, { ...(isLargest ? { guessed, rate: sent / guessed } : { guessed: known.guessed, rate: known.rate }), keeps: known?.keeps === true || cacheRead > 0 })
    const calls = [...(this.calls.get(agent) ?? []), { at: this.now(), model, sent }].slice(-LAST_CALLS)
    this.calls.delete(agent)
    this.calls.set(agent, calls)
    if (this.calls.size > MOST_AGENTS) this.calls.delete(this.calls.keys().next().value!)
  }
}

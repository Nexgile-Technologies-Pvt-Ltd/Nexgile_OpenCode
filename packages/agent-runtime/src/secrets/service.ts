/** What the key services have in common: one call with a limit of time and size, and what its end means. */
import { whyBroken } from '../http/broken.ts'
import type { Fetch } from '../http/index.ts'
import { SecretUnreadable, MOST_BYTES } from './unreadable.ts'

/** A key service of the customer. */
export interface KeyService {
  /** The value at a place that `referenceProblem` took. Rejects with `SecretUnreadable`. */
  read(reference: string, signal?: AbortSignal): Promise<string>
  /** A new value at the same place, as its next version (TOL-1). Rejects with `SecretUnreadable`, such as when the service lets the Runtime only read. */
  write(reference: string, value: string, signal?: AbortSignal): Promise<void>
}

/** Agents wait for this. A service that needs longer is away. */
export const ASK_WITHIN_MS = 10_000
/** An access of the Runtime is renewed this long before its end, or after three quarters of a short life. */
const BEFORE_END_MS = 5 * 60_000
/** In its last moments it is not used: it could end while a request is on its way. */
const LAST_MS = 10_000
/** When whoever gives them does not answer, and the one that is there still holds. */
const AGAIN_AFTER_MS = 20_000

export interface Answer {
  status: number
  /** The JSON of the answer; undefined when it is none. */
  body: unknown
}

export async function ask(fetch: Fetch, service: string, url: string, init: RequestInit, signal?: AbortSignal): Promise<Answer> {
  const away = (why: string) => new SecretUnreadable('away', `${service} ${why}.`)
  const limit = AbortSignal.timeout(ASK_WITHIN_MS)
  let status: number
  let text = ''
  try {
    // the access of the Runtime is only for this address
    const response = await fetch(url, { ...init, redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit]) : limit })
    ;({ status } = response)
    const decoder = new TextDecoder()
    let bytes = 0
    for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.length
      // a secret as JSON can be longer than the secret
      if (bytes > 8 * MOST_BYTES) throw new SecretUnreadable('not_usable', `${service} gave an answer that is too long.`)
      text += decoder.decode(chunk, { stream: true })
    }
    text += decoder.decode()
  } catch (error) {
    if (error instanceof SecretUnreadable) throw error
    signal?.throwIfAborted()
    if (limit.aborted) throw away(`did not answer within ${ASK_WITHIN_MS / 1000} seconds`)
    const { message } = whyBroken(error, service.replace(/^The /, 'the '))
    throw new SecretUnreadable('away', message.charAt(0).toUpperCase() + message.slice(1))
  }
  if (status >= 500 || status === 408 || status === 412 || status === 429 || status === 472 || status === 473) throw away(`has a problem (HTTP ${status})`)
  if (status >= 300 && status < 400) throw new SecretUnreadable('not_allowed', `${service} sends the question to another address (HTTP ${status}). Write the right address into the settings.`)
  return { status, body: jsonOf(text) }
}

export function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function codeOf(error: unknown): string {
  for (let at = error; typeof at === 'object' && at !== null; at = (at as { cause?: unknown }).cause) {
    const { code } = at as { code?: unknown }
    if (typeof code === 'string' && /^\w{1,60}$/.test(code)) return code
  }
  return 'no connection'
}

export const inside = (value: unknown, ...names: string[]): unknown => names.reduce((at, name) => (typeof at === 'object' && at !== null && Object.hasOwn(at, name) ? (at as Record<string, unknown>)[name] : undefined), value)

/**
 * An access of the Runtime, such as a token: asked for once for all calls at the same moment, and again before it ends. The one that is there is used
 * until the new one has come, so nobody waits for that, and nobody notices when whoever gives them is away for a few minutes.
 */
export class Access {
  private known: { token: string; renewAt: number; endsAt: number } | null = null
  private asked: Promise<string> | null = null

  constructor(
    private readonly signIn: () => Promise<{ token: string; seconds: number }>,
    private readonly now: () => Date,
  ) {}

  /** The one that is there and still holds, or null. Nobody is asked for it. */
  held(): string | null {
    return this.known !== null && this.now().getTime() < this.known.endsAt ? this.known.token : null
  }

  /** Until when the one that is there is used, in milliseconds. Whatever was opened with it ends with it, too. */
  heldUntil(): number {
    return this.known?.endsAt ?? Infinity
  }

  /** `refused`: this one was not accepted, although it should still hold. */
  token(refused: string | null = null): Promise<string> {
    const at = this.now().getTime()
    const { known } = this
    if (known === null || known.token === refused || at >= known.endsAt) return this.renew()
    if (at >= known.renewAt) {
      this.renew().catch(() => {
        // whoever needs it after its end hears why there is none
        if (this.known === known) known.renewAt = this.now().getTime() + AGAIN_AFTER_MS
      })
    }
    return Promise.resolve(known.token)
  }

  private renew(): Promise<string> {
    this.asked ??= this.signIn()
      .then(({ token, seconds }) => {
        const life = Math.max(0, seconds) * 1000
        const from = this.now().getTime()
        this.known = { token, renewAt: from + Math.max(life - BEFORE_END_MS, life * 0.75), endsAt: from + Math.max(life - LAST_MS, life * 0.9) }
        return token
      })
      .finally(() => (this.asked = null))
    return this.asked
  }
}

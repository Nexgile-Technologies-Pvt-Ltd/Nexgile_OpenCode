/**
 * The small client for warehouses that are asked over HTTP. It signs each call, waits with growing pauses when the service takes no more calls
 * or is away for a moment, and asks for a new token once when the old one ran out. What a repeat would do twice is for the caller to say.
 */
import type { Fetch } from '../../../http/index.ts'
import { retryAfterOf } from '../../../models/failures.ts'
import { CallFailure, networkFailure } from '../../failure.ts'
import { textOf } from '../../json.ts'
import { tooLarge } from '../guard.ts'
import { SqlFailure } from '../failure.ts'
import { waited } from './pause.ts'

export interface Ask {
  method: 'GET' | 'POST'
  path: string
  query?: Record<string, string>
  /** More of it from the second try on. */
  again?: Record<string, string>
  body?: object
  /** Beside those that every call has. */
  headers?: Record<string, string>
}

export interface Said {
  status: number
  /** Undefined when the answer was no JSON. */
  body: unknown
  headers?: Headers
}

export interface CallerOptions {
  /** `https://acme-eu1.example.test`, without a slash at the end. */
  base: string
  fetch: Fetch
  now(): Date
  /** How the system is called in a message. */
  title: string
  /** The headers that sign a call in. `refused`: the ones before were not taken. `sent`: for a service whose calls are signed one by one. */
  signIn(refused: boolean, sent: { headers: Record<string, string>; body?: string }): Promise<Record<string, string>>
  /** Answers that pass by themselves, beside 429 and 503. `too_many`: the service takes no more calls, and says so in a way of its own. */
  mayPass?(said: Said): boolean | 'too_many'
  /** Whether a 401 or another answer means that the token ran out. Without it, each 401. */
  isSignedOut?(said: Said): boolean
  /** Reads the text of an answer. Without it, as JSON does. It throws for a text that is none. */
  read?(text: string): unknown
  /** Before each call to the service, also one that is made again. It throws when no other one may be made. */
  before?(): void
}

/** The answer did not come: the call may have arrived. */
export class LostAnswer extends Error {
  constructor(readonly title: string) {
    super('The answer did not come.')
  }
}

/** One page of an answer has its values in quotes and its marks, so it is larger than what is in it. */
const MOST_BYTES = 40 * 1024 * 1024
const FIRST_PAUSE_MS = 200
const MOST_PAUSE_MS = 5_000
const MOST_TRIES = 8

export class Caller {
  constructor(private readonly options: CallerOptions) {}

  /**
   * `mayRepeat`: the call does nothing twice, so one whose answer was lost is made again. Without it, `LostAnswer` says so, also for an
   * answer of 500 and above, after which nobody knows whether it was begun. Rejects with the
   * reason of `signal`, and with a `SqlFailure` when the service is away, or takes no call, for longer than the tries last.
   */
  async call(ask: Ask, signal: AbortSignal, mayRepeat: boolean): Promise<Said> {
    const sent = { headers: { ...(ask.body && { 'content-type': 'application/json' }), ...ask.headers }, ...(ask.body && { body: JSON.stringify(ask.body) }) }
    const { title, mayPass, isSignedOut = ({ status }: Said) => status === 401 } = this.options
    let wasSignedOut = false
    let losses = 0
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted()
      let waitMs: number | null = null
      let failure: SqlFailure
      try {
        const headers = { ...sent.headers, ...(await this.signIn(wasSignedOut, sent)) }
        const { said, retryAfterMs } = await this.once(attempt === 1 ? ask : { ...ask, query: { ...ask.query, ...ask.again } }, { ...sent, headers }, signal)
        if (isSignedOut(said) && !wasSignedOut) {
          wasSignedOut = true
          continue
        }
        // a service that fails in the middle does not say how far it came
        if (!mayRepeat && said.status >= 500) throw new LostAnswer(title)
        const passes = mayPass?.(said) ?? false
        const isBusy = said.status === 429 || passes === 'too_many'
        if (!isBusy && said.status !== 503 && !passes) return said
        waitMs = retryAfterMs
        failure = isBusy ? new SqlFailure('not_sent', 'too_many_calls', `${title} takes no more questions at the moment (HTTP ${said.status}).`) : new SqlFailure('not_sent', 'busy', `${title} does not answer at the moment (HTTP ${said.status}).`)
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof LostAnswer)) throw error
        if (!mayRepeat) throw error
        // a line that breaks each time is no better after eight tries
        if (++losses === 4) throw new SqlFailure('not_known', 'connection_lost', `The connection to ${title} ended before the answer came.`)
        failure = new SqlFailure('not_known', 'connection_lost', `The connection to ${title} ended before the answer came.`)
      }
      if (attempt === MOST_TRIES) throw failure
      await waited(Math.max(waitMs ?? 0, growing(attempt, FIRST_PAUSE_MS, MOST_PAUSE_MS)), signal)
    }
  }

  private async signIn(refused: boolean, sent: { headers: Record<string, string>; body?: string }): Promise<Record<string, string>> {
    try {
      return await this.options.signIn(refused, sent)
    } catch (error) {
      throw signInFailure(error)
    }
  }

  private async once({ method, path, query }: Ask, { headers, body }: { headers: Record<string, string>; body?: string }, signal: AbortSignal): Promise<{ said: Said; retryAfterMs: number | null }> {
    const { base, fetch, now, title, read: readText = JSON.parse, before } = this.options
    before?.()
    const url = `${base}${path}${query && Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : ''}`
    try {
      const response = await fetch(url, {
        method,
        headers: { accept: 'application/json', 'user-agent': 'nexgile-agent/1.0', ...headers },
        redirect: 'manual',
        signal,
        ...(body !== undefined && { body }),
      })
      let text = ''
      for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: title })) text += part
      const { status } = response
      if (status >= 300 && status < 400) throw new SqlFailure('refused', 'redirected', `${title} sends the call to another address, which the settings of the connection do not name. It was not called.`)
      const read = jsonOf(text, readText)
      // half of an answer is none
      if (read === undefined && status === 200) throw new LostAnswer(title)
      return { said: { status, body: read, headers: response.headers }, retryAfterMs: retryAfterOf(response.headers, now()) }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof SqlFailure || error instanceof LostAnswer) throw error
      if (error instanceof CallFailure && error.code === 'too_large') throw tooLarge()
      const { kind, code, message, mayPass } = networkFailure(error, title)
      if (kind === 'not_sent') throw new SqlFailure('not_sent', code, message, mayPass)
      throw new LostAnswer(title)
    }
  }
}

/** Half of the pause is chance, so that those that were sent away together do not come back together. */
export const growing = (attempt: number, firstMs: number, mostMs: number): number => Math.min(firstMs * 2 ** (attempt - 1), mostMs) * (0.5 + Math.random() / 2)

function jsonOf(text: string, read: (text: string) => unknown): unknown {
  try {
    return read(text)
  } catch {
    return undefined
  }
}

/** Nothing was asked yet. A service that gives no token takes the account no more than the warehouse would. */
export function signInFailure(error: unknown): unknown {
  if (!(error instanceof CallFailure)) return error
  const { code, message, mayPass } = error
  return code === 'sign_in_needed' || code === 'bad_secret' ? new SqlFailure('refused', 'no_login', message) : new SqlFailure('not_sent', code, message, mayPass)
}

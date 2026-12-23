/**
 * RUN-19, RPO-3.3, RPO-4: what the runner's clients of Git hosts' REST APIs have in common (`gitlab/client.ts`,
 * `azure-devops/client.ts`, `bitbucket/client.ts`), over `fetch` (no CLI):
 *
 * - 15 s per call; at most 4 calls in flight per client (later ones wait their turn); a call answered 429 or 5xx is tried
 *   again at most 3 more times, after `Retry-After` (seconds or an HTTP date, at most 30 s) or a backoff of 1, 2 and 4 s;
 *   nothing else is retried. A timeout or a refused connection counts as a 5xx. A write is tried again only after a 429,
 *   which says that the host did not do it.
 * - Each try is one log line of the client's event (`op`, `host`, `status`, `seconds`, `attempt`, `result`), never the
 *   token, a path beyond the operation's name or a body; `telemetry/metrics.ts` counts them.
 * - `HostWaits`: a host that asks one call to wait gets no other from the same caller until then; a wait of more than 30 s
 *   fails the call with the time, before it is sent.
 */
import { logEvent, type RunnerLogEvent } from './log.ts'

export const HOST_TIMEOUT_MS = 15_000
export const HOST_MAX_IN_FLIGHT = 4
/** Tries after the first (429 and 5xx only). */
export const HOST_RETRIES = 3
export const HOST_MAX_RETRY_AFTER_MS = 30_000

export interface HostRestOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  maxInFlight?: number
  retries?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  random?: () => number
}

export interface HostAnswer {
  status: number
  headers: Headers
  json: unknown
}

export type HostMethod = 'GET' | 'POST' | 'PUT' | 'PATCH'

/** What a thread's pull or merge request could not do, in the words its card shows. */
export class HostRequestError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message)
    this.name = 'HostRequestError'
  }
}

/** What a client says of its host. */
export interface HostRules<E extends Error> {
  /** `GitLab`, as the messages name it. */
  name: string
  event: RunnerLogEvent
  /** The error of a call; `status` is null when the host never answered, and `code` is then `timeout` or `unreachable`. */
  failed(op: string, status: number | null, message: string, code?: string): E
  /** Why an answer is a refusal, or null when it is what was asked for. */
  refusal(status: number, json: unknown): { message: string; code?: string } | null
}

/** `Retry-After` (seconds or an HTTP date) in milliseconds, at most `max`; null when absent or unreadable. */
export function retryAfterMs(value: string | null, now: number, max = HOST_MAX_RETRY_AFTER_MS): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.min(max, Math.ceil(Number(trimmed) * 1000))
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return null
  return Math.min(max, Math.max(0, at - now))
}

/** At most `max` characters, whole lines where that keeps half of them, with a last line that says that there was more. */
export function cutText(body: string, max: number, note: string): string {
  if (body.length <= max) return body
  const room = max - note.length - 2
  const line = body.lastIndexOf('\n', room)
  return `${body.slice(0, line > room / 2 ? line : room).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}\n\n${note}`
}

export class HostRest<E extends Error> {
  private inFlight = 0
  private readonly waiting: Array<() => void> = []
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly maxInFlight: number
  private readonly retries: number
  readonly sleep: (ms: number) => Promise<void>
  readonly now: () => number
  private readonly random: () => number

  constructor(private readonly host: HostRules<E>, opts: HostRestOptions = {}) {
    this.fetchImpl = opts.fetch ?? fetch
    this.timeoutMs = opts.timeoutMs ?? HOST_TIMEOUT_MS
    this.maxInFlight = opts.maxInFlight ?? HOST_MAX_IN_FLIGHT
    this.retries = opts.retries ?? HOST_RETRIES
    this.sleep = opts.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.now = opts.now ?? Date.now
    this.random = opts.random ?? Math.random
  }

  /** The calls in flight now (tests). */
  inFlightNow(): number {
    return this.inFlight
  }

  /**
   * One call, with a JSON `body` for a write. Answers what `refusal` lets through with the parsed body; anything else
   * throws the host's error after the tries above. `before` runs before each try; `answered` gets each answer's status and
   * headers, and says whether `before` keeps the wait that the host asks for.
   */
  async request(op: string, method: HostMethod, url: string, headers: Record<string, string>, body?: unknown, hooks: { before?: () => Promise<void>; answered?: (status: number, headers: Headers) => boolean } = {}): Promise<HostAnswer> {
    const host = URL.canParse(url) ? new URL(url).host : ''
    for (let attempt = 1; ; attempt++) {
      await hooks.before?.()
      await this.acquire()
      const started = this.now()
      let status: number | null = null
      let answer: HostAnswer | null = null
      let failure: E | null = null
      let unreached: 'timeout' | 'unreachable' | null = null
      let retryAfter: string | null = null
      let kept = false
      try {
        const res = await this.fetchImpl(url, {
          method,
          headers: { ...headers, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeoutMs),
        })
        status = res.status
        retryAfter = res.headers.get('retry-after')
        const text = await res.text()
        let json: unknown = null
        if (text) {
          try {
            json = JSON.parse(text)
          } catch {
            json = text.slice(0, 500)
          }
        }
        kept = hooks.answered?.(status, res.headers) ?? false
        const refused = this.host.refusal(res.status, json)
        if (refused) failure = this.host.failed(op, res.status, refused.message, refused.code)
        else answer = { status: res.status, headers: res.headers, json }
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
        unreached = timedOut ? 'timeout' : 'unreachable'
        status = null
        failure = this.host.failed(op, null, timedOut ? `${this.host.name} did not answer within ${Math.round(this.timeoutMs / 1000)} s.` : `${this.host.name} could not be reached.`, unreached)
      } finally {
        this.release()
      }
      const seconds = Math.round((this.now() - started) / 10) / 100
      const result = answer ? 'ok' : unreached ?? (status === 429 ? 'rate_limited' : status !== null && status >= 500 ? 'server_error' : 'refused')
      logEvent(this.host.event, { op, host, status, seconds, attempt, result }, answer ? 'info' : 'warn')
      if (answer) return answer
      // A write the host may have done before failing (a 5xx, a timeout) is not sent again: only 429 says it was not.
      const retriable = status === 429 || (method === 'GET' && (status === null || status >= 500))
      if (!retriable || attempt > this.retries) throw failure!
      if (kept) continue
      const base = 1000 * 2 ** (attempt - 1)
      await this.sleep(retryAfterMs(retryAfter, this.now()) ?? Math.round(base * (0.5 + this.random() / 2)))
    }
  }

  private acquire(): Promise<void> {
    if (this.inFlight < this.maxInFlight) {
      this.inFlight++
      return Promise.resolve()
    }
    return new Promise(resolve => this.waiting.push(() => { this.inFlight++; resolve() }))
  }

  private release(): void {
    this.inFlight--
    this.waiting.shift()?.()
  }
}

/** When the callers of a host may call again, by whatever the host counts the calls of (an organisation, a token). */
export class HostWaits<E extends Error> {
  private readonly held = new Map<string, number>()

  constructor(
    private readonly name: string,
    private readonly rest: Pick<HostRest<E>, 'now' | 'sleep'>,
    private readonly failed: HostRules<E>['failed'],
  ) {}

  /** No call before `ms` from now; whether there is anything to wait for. */
  hold(key: string, ms: number | null): boolean {
    if (!ms) return false
    const now = this.rest.now()
    for (const [k, until] of this.held) if (until <= now) this.held.delete(k)
    this.held.set(key, Math.max(this.held.get(key) ?? 0, now + ms))
    return true
  }

  /** Waits as long as the host asked, or fails when that is longer than a person waits. */
  async waited(op: string, key: string): Promise<void> {
    const ms = (this.held.get(key) ?? 0) - this.rest.now()
    if (ms <= 0) return
    if (ms > HOST_MAX_RETRY_AFTER_MS) throw this.failed(op, null, `${this.name} asks to wait ${Math.ceil(ms / 1000)} seconds.`, 'busy')
    await this.rest.sleep(ms)
  }
}

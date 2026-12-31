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
 * - `stream` reads a text of any length (PRQ-8: the log of a job) piece by piece under the same rules; a try that ends in the middle
 *   begins again with a new reader. An answer that names another address is followed once, over HTTPS and without the token.
 * - `HostWaits`: a host that asks one call to wait gets no other from the same caller until then; a wait of more than 30 s
 *   fails the call with the time, before it is sent.
 */
import { logEvent, type RunnerLogEvent } from './log.ts'

export const HOST_TIMEOUT_MS = 15_000
export const HOST_MAX_IN_FLIGHT = 4
/** Tries after the first (429 and 5xx only). */
export const HOST_RETRIES = 3
export const HOST_MAX_RETRY_AFTER_MS = 30_000
/** What a text may take, and how much of it is read. */
export const HOST_STREAM_TIMEOUT_MS = 90_000
export const HOST_STREAM_MAX_BYTES = 128 * 1024 * 1024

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

/** What reads a streamed text; `isEnough` ends it early. */
export interface HostTextReader {
  write(chunk: Uint8Array): void
  readonly isEnough?: boolean
}

export interface HostStreamed<T> {
  reader: T
  /** False when the text is longer than what is read of it. */
  isWhole: boolean
}

interface Hooks {
  before?: () => Promise<void>
  answered?: (status: number, headers: Headers) => boolean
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

const parsed = (text: string): unknown => {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text.slice(0, 500)
  }
}

const isTimeout = (error: unknown): boolean => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')

/** Where an answer sends the reader: another address over HTTPS, or one of the same host. */
function otherAddress(location: string | null, from: string): string | null {
  if (!location || !URL.canParse(location, from)) return null
  const [to, own] = [new URL(location, from), new URL(from)]
  return to.username === '' && to.password === '' && (to.protocol === 'https:' || to.origin === own.origin) ? to.href : null
}

/** What one try came to: an answer to give on, or what the host refused. */
type Tried<A> = { value: A; status: number } | { refused: { message: string; code?: string }; status: number }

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
  async request(op: string, method: HostMethod, url: string, headers: Record<string, string>, body?: unknown, hooks: Hooks = {}): Promise<HostAnswer> {
    const init: RequestInit = {
      method,
      headers: { ...headers, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }
    return this.tried(op, method, url, this.timeoutMs, hooks, async (signal, answered): Promise<Tried<HostAnswer>> => {
      const res = await this.fetchImpl(url, { ...init, redirect: 'manual', signal })
      const json = parsed(await res.text())
      answered(res)
      const refused = this.host.refusal(res.status, json)
      return refused ? { refused, status: res.status } : { value: { status: res.status, headers: res.headers, json }, status: res.status }
    })
  }

  /**
   * A text of the host, handed piece by piece to a reader that `open` makes for each try. `hasStore`: the host may name another address
   * for it (a store of files), which is read without `headers`: they hold the token.
   */
  async stream<T extends HostTextReader>(op: string, url: string, headers: Record<string, string>, open: () => T, { hasStore = false, ...hooks }: Hooks & { hasStore?: boolean } = {}): Promise<HostStreamed<T>> {
    return this.tried(op, 'GET', url, Math.max(this.timeoutMs, HOST_STREAM_TIMEOUT_MS), hooks, async (signal, answered): Promise<Tried<HostStreamed<T>>> => {
      let res = await this.fetchImpl(url, { headers: { ...headers, accept: 'text/plain, */*' }, redirect: 'manual', signal })
      answered(res)
      const moved = hasStore && res.status >= 300 && res.status < 400 ? otherAddress(res.headers.get('location'), url) : null
      if (moved) {
        await res.body?.cancel().catch(() => undefined)
        try {
          res = await this.fetchImpl(moved, { headers: { accept: 'text/plain, */*' }, redirect: 'manual', signal })
        } catch (error) {
          if (isTimeout(error)) throw error
          return { refused: { message: `${this.host.name} keeps it at ${new URL(moved).host}, which could not be reached from this workspace.`, code: 'store' }, status: 0 }
        }
        if (!res.ok) return { refused: { message: `${this.host.name} keeps it at ${new URL(moved).host}, which answered ${res.status}.`, code: 'store' }, status: res.status }
      }
      if (res.status < 200 || res.status > 299 || res.status === 203) {
        const refused = this.host.refusal(res.status, parsed(await res.text())) ?? { message: `${this.host.name} answered ${res.status}` }
        return { refused, status: res.status }
      }
      const reader = open()
      let read = 0
      for await (const chunk of res.body ?? []) {
        const left = HOST_STREAM_MAX_BYTES - read
        reader.write(chunk.length > left ? chunk.subarray(0, left) : chunk)
        read += chunk.length
        // leaving the loop cancels the rest
        if (read > HOST_STREAM_MAX_BYTES || reader.isEnough) return { value: { reader, isWhole: false }, status: res.status }
      }
      return { value: { reader, isWhole: true }, status: res.status }
    })
  }

  private async tried<A>(
    op: string, method: HostMethod, url: string, timeoutMs: number, hooks: Hooks,
    call: (signal: AbortSignal, answered: (res: Response) => void) => Promise<Tried<A>>,
  ): Promise<A> {
    const host = URL.canParse(url) ? new URL(url).host : ''
    for (let attempt = 1; ; attempt++) {
      await hooks.before?.()
      await this.acquire()
      const started = this.now()
      let status: number | null = null
      let answer: { value: A } | null = null
      let failure: E | null = null
      let unreached: 'timeout' | 'unreachable' | null = null
      let retryAfter: string | null = null
      let kept = false
      try {
        const got = await call(AbortSignal.timeout(timeoutMs), (res) => {
          status = res.status
          retryAfter = res.headers.get('retry-after')
          kept = hooks.answered?.(res.status, res.headers) ?? false
        })
        if ('refused' in got) failure = this.host.failed(op, got.status, got.refused.message, got.refused.code)
        else answer = got
        status = got.status
      } catch (error) {
        const timedOut = isTimeout(error)
        unreached = timedOut ? 'timeout' : 'unreachable'
        status = null
        failure = this.host.failed(op, null, timedOut ? `${this.host.name} did not answer within ${Math.round(timeoutMs / 1000)} s.` : `${this.host.name} could not be reached.`, unreached)
      } finally {
        this.release()
      }
      const seconds = Math.round((this.now() - started) / 10) / 100
      const result = answer ? 'ok' : unreached ?? (status === 429 ? 'rate_limited' : status !== null && status >= 500 ? 'server_error' : 'refused')
      logEvent(this.host.event, { op, host, status, seconds, attempt, result }, answer ? 'info' : 'warn')
      if (answer) return answer.value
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

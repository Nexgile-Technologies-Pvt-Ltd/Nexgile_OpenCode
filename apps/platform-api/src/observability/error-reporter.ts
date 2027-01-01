/**
 * Sends platform-api's unexpected exceptions to the error tracker (OPS-04 step 7; D10: Sentry, project
 * `nexgile-platform-api`). Every event passes `beforeSend` (error-tracking.ts) before it leaves, and one it cannot
 * scrub is dropped.
 *
 * - `SENTRY_DSN`: the project's DSN (`https://<public key>@<host>/<project id>`; plain http only on a loopback address,
 *   for the local fake tracker). Unset: no reporter, nothing leaves. The deploy sets it per environment (owner-only
 *   accounts, #580); a startup line, `error_tracking_on`, says it is set (never the DSN), and one that cannot be used is
 *   logged as `error_tracking_misconfigured` and reports nothing. `SENTRY_ENVIRONMENT` and `SENTRY_RELEASE` default to
 *   `NEXGILE_ENV` and `<service>@<version>`.
 * - Sentry's envelope endpoint is called with `fetch`, no SDK: no auto-instrumentation, no breadcrumbs of request
 *   bodies, no local variables, nothing this file does not build itself.
 * - It never waits on a request: `capture` queues the event (at most 100 waiting; more are dropped and counted) and
 *   one sender posts them, each with a 5 s timeout. A 429 or 503 with `Retry-After` pauses sending until then; events
 *   captured meanwhile wait in the queue or are dropped when it is full. `flush` waits for the queue at shutdown.
 */
import { randomBytes } from 'node:crypto'
import { fetchOut, isClosed } from '../modules/installation/gate.ts'
import { beforeSend, type ErrorEvent, type ErrorEventFrame } from './error-tracking.ts'

export interface Dsn {
  /** `https://<host>/api/<project id>/envelope/` (with the DSN's path prefix, if any). */
  envelopeUrl: string
  publicKey: string
  projectId: string
}

/** The DSN's parts, or why it cannot be used. */
export function parseDsn(dsn: string): Dsn | { problem: string } {
  let url: URL
  try {
    url = new URL(dsn.trim())
  } catch {
    return { problem: 'not a URL' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: `${url.protocol} is not http(s)` }
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return { problem: 'plain http is only for a loopback address' }
  if (!url.username) return { problem: 'no public key' }
  if (url.password) return { problem: 'a secret key is not used; give the DSN without it' }
  const segments = url.pathname.split('/').filter(Boolean)
  const projectId = segments.pop()
  if (!projectId || !/^\d+$/.test(projectId)) return { problem: 'no project id' }
  const prefix = segments.length ? `/${segments.join('/')}` : ''
  return { envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`, publicKey: decodeURIComponent(url.username), projectId }
}

/** What the reporter knows about the request an exception happened in. */
export interface ErrorContext {
  /** `data` (a body) is only ever given by scripts/test-error.ts, to show that `beforeSend` drops it. */
  request?: { method: string; url: string; headers: Headers | Record<string, string>; data?: unknown }
  /** The account id of the person (never an email or a name). */
  userId?: string
  route?: string
  requestId?: string
  tags?: Record<string, string>
  level?: 'fatal' | 'error' | 'warning'
}

export interface ErrorReporterOptions {
  serviceName: string
  version: string
  env: string
  /** Where SENTRY_DSN, SENTRY_ENVIRONMENT and SENTRY_RELEASE are read (process.env by default). */
  errorEnv?: Record<string, string | undefined>
  fetch?: typeof fetch
  now?: () => number
  maxQueued?: number
  timeoutMs?: number
  /** A send that failed or an event that was dropped (the reason only, never the event). */
  onProblem?: (reason: 'dropped_queue_full' | 'dropped_unscrubbable' | 'send_failed' | 'rate_limited', detail?: string) => void
}

export interface ErrorReporter {
  /** The event id when the event was queued, null when it was dropped. */
  capture(error: unknown, context?: ErrorContext): string | null
  /** Waits until every queued event was sent or `timeoutMs` passed; true when the queue is empty. */
  flush(timeoutMs: number): Promise<boolean>
  readonly pending: number
}

/** A disabled reporter (no DSN): captures nothing. */
export const NO_ERROR_REPORTER: ErrorReporter = { capture: () => null, flush: async () => true, pending: 0 }

const STACK_LINE = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/

/** The frames of an `Error.stack`, oldest call first (Sentry's order). */
export function stackFrames(stack: string | undefined): ErrorEventFrame[] {
  if (!stack) return []
  const frames: ErrorEventFrame[] = []
  for (const line of stack.split('\n').slice(1, 51)) {
    const m = STACK_LINE.exec(line)
    if (!m) continue
    const filename = m[2]!.replace(/^file:\/\//, '')
    frames.push({
      function: m[1] ?? '?',
      filename,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !filename.includes('/node_modules/') && !filename.startsWith('node:') && !filename.startsWith('native'),
    })
  }
  return frames.reverse()
}

function headersObject(headers: Headers | Record<string, string>): Record<string, string> {
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  return { ...headers }
}

/** The tracker's event for `error`, before `beforeSend`. */
export function eventFor(error: unknown, context: ErrorContext, meta: { eventId: string; timestamp: number; serviceName: string; environment: string; release: string }): ErrorEvent {
  const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'A value that is not an Error was thrown')
  const exceptions: ErrorEvent['exception'] = { values: [] }
  // The cause chain, innermost last (Sentry lists the chain in this order)
  let current: unknown = err
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    exceptions.values!.unshift({ type: current.name || 'Error', value: current.message, stacktrace: { frames: stackFrames(current.stack) } })
    current = (current as Error & { cause?: unknown }).cause
  }
  return {
    event_id: meta.eventId,
    timestamp: meta.timestamp / 1000,
    platform: 'node',
    level: context.level ?? 'error',
    logger: meta.serviceName,
    server_name: meta.serviceName,
    environment: meta.environment,
    release: meta.release,
    exception: exceptions,
    tags: { ...(context.route ? { route: context.route } : {}), ...(context.requestId ? { request_id: context.requestId } : {}), ...context.tags },
    ...(context.request
      ? { request: { method: context.request.method, url: context.request.url, headers: headersObject(context.request.headers), ...(context.request.data !== undefined ? { data: context.request.data } : {}) } }
      : {}),
    ...(context.userId ? { user: { id: context.userId } } : {}),
  }
}

/** The envelope Sentry's ingest takes for one event. */
export function envelope(event: ErrorEvent & { event_id: string }, sentAt: number): string {
  const payload = JSON.stringify(event)
  return [
    JSON.stringify({ event_id: event.event_id, sent_at: new Date(sentAt).toISOString() }),
    JSON.stringify({ type: 'event', content_type: 'application/json', length: Buffer.byteLength(payload) }),
    payload,
  ].join('\n') + '\n'
}

/** The reporter `SENTRY_DSN` asks for, NO_ERROR_REPORTER without one, or a problem with the DSN. */
export function createErrorReporter(options: ErrorReporterOptions): { reporter: ErrorReporter; problem: string | null } {
  const env = options.errorEnv ?? process.env
  const raw = env.SENTRY_DSN?.trim()
  if (!raw) return { reporter: NO_ERROR_REPORTER, problem: null }
  const parsed = parseDsn(raw)
  if ('problem' in parsed) return { reporter: NO_ERROR_REPORTER, problem: `SENTRY_DSN: ${parsed.problem}` }
  const dsn: Dsn = parsed
  const doFetch = options.fetch ?? fetchOut('error_reports')
  const now = options.now ?? Date.now
  const maxQueued = options.maxQueued ?? 100
  const timeoutMs = options.timeoutMs ?? 5000
  const environment = env.SENTRY_ENVIRONMENT?.trim() || options.env
  const release = env.SENTRY_RELEASE?.trim() || `${options.serviceName}@${options.version}`
  const auth = `Sentry sentry_version=7, sentry_client=${options.serviceName}/${options.version}, sentry_key=${dsn.publicKey}`
  const queue: Array<ErrorEvent & { event_id: string }> = []
  let pausedUntil = 0
  let sending: Promise<void> | null = null

  const retryAfterMs = (res: Response): number => {
    const value = res.headers.get('retry-after')
    const seconds = value && /^\d+$/.test(value) ? Number(value) : 60
    return Math.min(seconds, 3600) * 1000
  }

  async function drain(): Promise<void> {
    while (queue.length > 0) {
      const wait = pausedUntil - now()
      if (wait > 0) await Bun.sleep(Math.min(wait, 1000))
      if (pausedUntil > now()) continue
      const event = queue[0]!
      try {
        const res = await doFetch(dsn.envelopeUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': auth },
          body: envelope(event, now()),
          signal: AbortSignal.timeout(timeoutMs),
        })
        await res.arrayBuffer().catch(() => {})
        if (res.status === 429 || res.status === 503) {
          pausedUntil = now() + retryAfterMs(res)
          options.onProblem?.('rate_limited', String(res.status))
          continue
        }
        queue.shift()
        if (!res.ok) options.onProblem?.('send_failed', String(res.status))
      } catch (error) {
        queue.shift()
        options.onProblem?.('send_failed', error instanceof Error ? error.name : 'error')
      }
    }
  }

  const kick = () => {
    if (sending) return
    sending = drain().finally(() => {
      sending = null
      if (queue.length > 0) kick()
    })
  }

  const reporter: ErrorReporter = {
    capture(error, context = {}) {
      if (isClosed('error_reports')) return null
      try {
        if (queue.length >= maxQueued) {
          options.onProblem?.('dropped_queue_full')
          return null
        }
        const eventId = randomBytes(16).toString('hex')
        const scrubbed = beforeSend(eventFor(error, context, { eventId, timestamp: now(), serviceName: options.serviceName, environment, release }))
        if (!scrubbed) {
          options.onProblem?.('dropped_unscrubbable')
          return null
        }
        queue.push({ ...scrubbed, event_id: eventId })
        kick()
        return eventId
      } catch {
        options.onProblem?.('dropped_unscrubbable')
        return null
      }
    },
    async flush(ms) {
      const deadline = now() + ms
      while (queue.length > 0 && now() < deadline) {
        kick()
        await Promise.race([sending ?? Promise.resolve(), Bun.sleep(Math.max(0, Math.min(100, deadline - now())))])
      }
      return queue.length === 0
    },
    get pending() {
      return queue.length
    },
  }
  return { reporter, problem: null }
}

/**
 * Server-side error reports (OPS-04 step 7): what an exception report may carry before it leaves platform-api.
 * `beforeSend` applies the desktop's scrubbing (`apps/electron/src/main/index.ts`: `redactSensitiveHeadersInPlace` on
 * request headers, `redactSensitiveKeysInPlace` on breadcrumb data) and OPS-04's stricter rules:
 * - no request body, cookies, query string or client address: the URL keeps its path only;
 * - no query string anywhere else either (OPS-07 step 7): the `Referer` header and a breadcrumb's `url`, `from` and
 *   `to` are cut before `?` or `#`, and a breadcrumb's `query`, `http.query`, `http.fragment` and `query_string` go;
 * - no local variables (OPS-07 step 7): every stack frame's `vars` goes, in exceptions and threads;
 * - the user is `{ id }` (the account id) and nothing else: no email, name, username or IP address;
 * - free text (messages, exception values, breadcrumb messages, extra data) passes the logger's `redactText`, so tokens
 *   and email addresses become markers, and values under credential-looking keys become `[REDACTED]`.
 *
 * The tracker itself (D10's ADR names it; Sentry is the default) is wired in M2 of OPS-04 with this function as its
 * `beforeSend`. The shape below is the part of Sentry's event this function reads or writes; anything else passes
 * through. It never throws: an event it cannot read is dropped (null), never sent unscrubbed.
 */
import { redactSensitiveHeadersInPlace, redactSensitiveKeysInPlace, redactSensitiveValues } from '@nexgile/shared/utils/redaction'
import { redactText } from './logger.ts'

export interface ErrorEventRequest {
  url?: string
  method?: string
  headers?: Record<string, unknown>
  cookies?: unknown
  data?: unknown
  query_string?: unknown
  env?: unknown
}

export interface ErrorEventBreadcrumb {
  message?: string
  data?: Record<string, unknown>
  [key: string]: unknown
}

export interface ErrorEventFrame {
  /** The frame's local variables, which the tracker's SDK may attach: always dropped. */
  vars?: unknown
  [key: string]: unknown
}

export interface ErrorEventStacktrace {
  frames?: ErrorEventFrame[]
  [key: string]: unknown
}

export interface ErrorEventException {
  type?: string
  value?: string
  stacktrace?: ErrorEventStacktrace
  [key: string]: unknown
}

export interface ErrorEvent {
  message?: string
  request?: ErrorEventRequest
  user?: Record<string, unknown>
  breadcrumbs?: ErrorEventBreadcrumb[]
  exception?: { values?: ErrorEventException[] }
  threads?: { values?: Array<{ stacktrace?: ErrorEventStacktrace; [key: string]: unknown }> }
  extra?: Record<string, unknown>
  [key: string]: unknown
}

/** A URL's path only (no query string, fragment or credentials), its text redacted; null when it is no URL. */
export function pathOnly(url: string): string | null {
  try {
    const parsed = new URL(url, 'http://placeholder.invalid')
    let path = parsed.pathname
    try {
      path = decodeURIComponent(path)
    } catch {
      // a malformed escape: keep the encoded form
    }
    return redactText(path)
  } catch {
    return null
  }
}

/** A URL in a header or a breadcrumb, cut before its query string or fragment, its text redacted. */
export function withoutQuery(value: string): string {
  const cut = value.search(/[?#]/)
  return redactText(cut === -1 ? value : value.slice(0, cut))
}

/** Breadcrumb data keys that hold a URL (cut before `?`), and those that hold a query string (dropped). */
const CRUMB_URL_KEYS = new Set(['url', 'from', 'to'])
const CRUMB_QUERY_KEYS = new Set(['query', 'http.query', 'http.fragment', 'query_string'])

/** A stack trace without the frames' local variables. */
function withoutLocals(stacktrace: ErrorEventStacktrace | undefined): ErrorEventStacktrace | undefined {
  if (!stacktrace || !Array.isArray(stacktrace.frames)) return stacktrace
  return {
    ...stacktrace,
    frames: stacktrace.frames.map((frame) => {
      const { vars: _vars, ...rest } = frame
      return rest
    }),
  }
}

function scrubRequest(request: ErrorEventRequest): ErrorEventRequest {
  const out: ErrorEventRequest = {}
  if (typeof request.method === 'string') out.method = request.method
  if (typeof request.url === 'string') {
    const path = pathOnly(request.url)
    if (path) out.url = path
  }
  if (request.headers && typeof request.headers === 'object') {
    const headers: Record<string, unknown> = { ...request.headers }
    redactSensitiveHeadersInPlace(headers)
    for (const [name, value] of Object.entries(headers)) {
      // The client's address and anything forwarded for it are personal data
      if (/^(x-forwarded-for|x-real-ip|forwarded|cf-connecting-ip|true-client-ip)$/i.test(name)) delete headers[name]
      else if (typeof value === 'string') headers[name] = /^referer$/i.test(name) ? withoutQuery(value) : redactText(value)
    }
    out.headers = headers
  }
  return out
}

function scrubUser(user: Record<string, unknown>): Record<string, unknown> | undefined {
  const id = user.id
  return typeof id === 'string' || typeof id === 'number' ? { id: String(id) } : undefined
}

function deepRedact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value !== 'object' || depth > 8) return value
  if (Array.isArray(value)) return value.map((v) => deepRedact(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = deepRedact(v, depth + 1)
  return out
}

/** The report as it may be sent, or null when it cannot be read safely. */
export function beforeSend<E extends ErrorEvent>(event: E): E | null {
  try {
    const out: E = { ...event }
    if (event.request) out.request = scrubRequest(event.request)
    if (event.user) {
      const user = scrubUser(event.user)
      if (user) out.user = user
      else delete out.user
    }
    if (typeof event.message === 'string') out.message = redactText(event.message)
    if (event.exception?.values) {
      out.exception = {
        ...event.exception,
        values: event.exception.values.map((v) => {
          const value: ErrorEventException = { ...v, ...(typeof v.value === 'string' ? { value: redactText(v.value) } : {}) }
          if (v.stacktrace) value.stacktrace = withoutLocals(v.stacktrace)
          return value
        }),
      }
    }
    if (event.threads?.values) {
      out.threads = { ...event.threads, values: event.threads.values.map((t) => (t.stacktrace ? { ...t, stacktrace: withoutLocals(t.stacktrace) } : t)) }
    }
    if (event.breadcrumbs) {
      out.breadcrumbs = event.breadcrumbs.map((b) => {
        const crumb: ErrorEventBreadcrumb = { ...b }
        if (typeof b.message === 'string') crumb.message = redactText(b.message)
        if (b.data && typeof b.data === 'object') {
          const data: Record<string, unknown> = {}
          for (const [key, value] of Object.entries(b.data)) {
            if (CRUMB_QUERY_KEYS.has(key)) continue
            data[key] = CRUMB_URL_KEYS.has(key) && typeof value === 'string' ? withoutQuery(value) : value
          }
          redactSensitiveKeysInPlace(data)
          crumb.data = deepRedact(data) as Record<string, unknown>
        }
        return crumb
      })
    }
    if (event.extra) out.extra = deepRedact(redactSensitiveValues(event.extra)) as Record<string, unknown>
    return out
  } catch {
    return null
  }
}

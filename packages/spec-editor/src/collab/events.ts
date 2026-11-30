/**
 * The browser side of SPC-02's project event stream (`GET /api/v1/orgs/:orgId/spec-projects/:projectId/events`,
 * Server-Sent Events): `subscribeProjectEvents` tells an open page that comments, suggestions, approvals, work items
 * or documents of the project changed, so it reloads what it shows.
 *
 * - On `EventSource` with `withCredentials` (the session cookie). The browser reconnects by itself after a dropped
 *   connection and sends `Last-Event-ID`, so nothing is missed.
 * - When the server answered an error (the stream is then closed for good: signed out, rate limited, a restart), a
 *   new `EventSource` is made with backoff from 1 s to 30 s and `?lastEventId=` of the last event seen.
 * - Events are `{ id, type, verb, objectType, objectId, documentId?, at }`; pages listen for `document.changed`,
 *   `comment.changed`, `suggestion.changed`, `approval.changed`, `work_item.changed`, … An event that does not read as
 *   one is ignored.
 */
import { backoffDelay } from './provider.ts'

/** One event of the project event stream (`SpecsProjectEvent` of `@nexgile/platform-client`). */
export interface ProjectEvent {
  id: string
  type: string
  verb: string
  objectType: string
  objectId: string
  documentId?: string
  at: string
}

export type ProjectEventsStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

/** What `subscribeProjectEvents` needs of `EventSource` (the browser's; tests pass a fake). */
export interface EventSourceLike {
  readonly readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: string; lastEventId?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
  close(): void
}

export type EventSourceFactory = new (url: string, init: { withCredentials: boolean }) => EventSourceLike

export interface SubscribeProjectEventsOptions {
  /** The API's origin (default: the page's own, a relative URL). */
  baseUrl?: string
  /** Resume after this event id (a page that kept the last one it saw). */
  lastEventId?: string
  onStatus?: (s: ProjectEventsStatus) => void
  /** The EventSource class (default: `globalThis.EventSource`). */
  EventSource?: EventSourceFactory
  /** Backoff between new connections after an error (default 1 s to 30 s, with jitter). */
  backoff?: { minMs: number; maxMs: number }
  random?: () => number
}

const CLOSED = 2
const EVENT_ID = /^[1-9][0-9]{0,18}$/

/** The event of one SSE `data`, or null when it is not one. */
export function parseProjectEvent(data: string): ProjectEvent | null {
  let v: unknown
  try {
    v = JSON.parse(data)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const e = v as Record<string, unknown>
  const str = (k: string) => typeof e[k] === 'string'
  if (!str('id') || !EVENT_ID.test(e.id as string) || !str('type') || !str('verb') || !str('objectType') || !str('objectId') || !str('at')) return null
  if (e.documentId !== undefined && typeof e.documentId !== 'string') return null
  return {
    id: e.id as string,
    type: e.type as string,
    verb: e.verb as string,
    objectType: e.objectType as string,
    objectId: e.objectId as string,
    ...(typeof e.documentId === 'string' ? { documentId: e.documentId } : {}),
    at: e.at as string,
  }
}

export function projectEventsUrl(baseUrl: string, orgId: string, projectId: string, lastEventId: string | null): string {
  const path = `${baseUrl.replace(/\/$/, '')}/api/v1/orgs/${encodeURIComponent(orgId)}/spec-projects/${encodeURIComponent(projectId)}/events`
  return lastEventId && EVENT_ID.test(lastEventId) ? `${path}?lastEventId=${lastEventId}` : path
}

/** Calls `onEvent` for every event of the project until `close()`. */
export function subscribeProjectEvents(orgId: string, projectId: string, onEvent: (e: ProjectEvent) => void, opts: SubscribeProjectEventsOptions = {}): { close(): void } {
  const ES = opts.EventSource ?? (globalThis as { EventSource?: EventSourceFactory }).EventSource
  if (!ES) throw new Error('subscribeProjectEvents: no EventSource in this environment')
  const min = opts.backoff?.minMs ?? 1000
  const max = opts.backoff?.maxMs ?? 30_000
  let lastId: string | null = opts.lastEventId ?? null
  let source: EventSourceLike | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let stopped = false

  const status = (s: ProjectEventsStatus) => opts.onStatus?.(s)
  const connect = () => {
    timer = null
    if (stopped) return
    status(attempt === 0 ? 'connecting' : 'reconnecting')
    const es = new ES(projectEventsUrl(opts.baseUrl ?? '', orgId, projectId, lastId), { withCredentials: true })
    source = es
    es.onopen = () => {
      attempt = 0
      status('open')
    }
    es.onmessage = (m) => {
      const e = parseProjectEvent(m.data)
      if (!e) return
      lastId = e.id
      onEvent(e)
    }
    es.onerror = () => {
      if (stopped || source !== es) return
      if (es.readyState === CLOSED) {
        // the browser gave up on this one (an error answer): a new one, later, from the last event seen
        es.close()
        source = null
        timer = setTimeout(connect, backoffDelay(attempt++, min, max, opts.random))
      }
      status('reconnecting')
    }
  }
  connect()
  return {
    close() {
      if (stopped) return
      stopped = true
      if (timer) clearTimeout(timer)
      source?.close()
      source = null
      status('closed')
    },
  }
}

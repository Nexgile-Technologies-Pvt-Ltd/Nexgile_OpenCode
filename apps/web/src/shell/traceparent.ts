/**
 * OPS-04 step 1, trace propagation: the web app starts a W3C trace (https://www.w3.org/TR/trace-context/) for every API
 * call and every gateway connection, so one trace id runs from the browser through platform-api and the gateway into
 * the runner. The ids are random and carry nothing about the person or the page.
 *
 * - API calls: the `traceparent` header (platform-api's CORS list allows it; PLT-01 continues the trace).
 * - The gateway's WebSocket upgrade: a browser cannot set headers on it, so the address carries a `traceparent` query
 *   parameter, fresh for every connect and reconnect; the gateway reads it there (PLT-08, OPS-04) and passes the trace
 *   to the runner in the header. Access lines keep the route, never the query string.
 */

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** A new sampled `traceparent`: version 00, a random trace id and parent id (never all zeros), flags 01. */
export function newTraceparent(random: (bytes: Uint8Array) => Uint8Array = (b) => globalThis.crypto.getRandomValues(b)): string {
  let traceId = ''
  let parentId = ''
  // W3C: an all-zero trace id or parent id is invalid
  while (/^0*$/.test(traceId)) traceId = hex(random(new Uint8Array(16)))
  while (/^0*$/.test(parentId)) parentId = hex(random(new Uint8Array(8)))
  return `00-${traceId}-${parentId}-01`
}

/** `init` with a fresh `traceparent` header added (one the caller set is kept). */
export function withTraceparent(init: RequestInit, traceparent: () => string = newTraceparent): RequestInit {
  const headers = new Headers(init.headers)
  if (!headers.has('traceparent')) headers.set('traceparent', traceparent())
  return { ...init, headers }
}

/** A gateway address with a fresh `traceparent` query parameter (any earlier one replaced). */
export function withTraceparentParam(url: string, traceparent: () => string = newTraceparent): string {
  const parsed = new URL(url)
  parsed.searchParams.set('traceparent', traceparent())
  return parsed.toString()
}

/**
 * How a session's routes (BRW-14) answer the page's requests.
 *
 * Chromium's request filter sends a request a route matches to `nexgile-mock://m/<id>` (a 307), and
 * the session's handler for that scheme gives the route's answer: the request never reaches the
 * network. (The debugger's Fetch domain cannot answer requests in Electron while the session has
 * request filters: the page got status 0.) The page sees the route's status, body and type; the
 * network list names the request by the URL the page asked for.
 */

import type { BrowserMock } from '@nexgile/shared/protocol'

export const BROWSER_MOCK_SCHEME = 'nexgile-mock'

/** Registered with the app's other schemes before the app is ready (`registerSchemesAsPrivileged`). */
export const BROWSER_MOCK_SCHEME_PRIVILEGES = {
  scheme: BROWSER_MOCK_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true },
}

/** One request a route answers, kept until its answer completes. */
export interface PendingMockAnswer {
  mock: BrowserMock
  /** What the page asked for. */
  url: string
  method: string
  /** The page's site, for the CORS headers when the request carries no Origin. */
  pageOrigin?: string
  requestBody?: string
}

/** The most answers waiting at once; older ones are dropped. */
export const MOCK_ANSWERS_MAX = 200

export function mockAnswerUrl(id: string): string {
  return `${BROWSER_MOCK_SCHEME}://m/${id}`
}

/** The answer id of a `nexgile-mock://m/<id>` URL, or undefined for any other URL. */
export function mockAnswerIdOf(url: string | undefined): string | undefined {
  if (!url || !url.startsWith(`${BROWSER_MOCK_SCHEME}://`)) return undefined
  const match = /^nexgile-mock:\/\/m\/(\d+)/.exec(url)
  return match?.[1]
}

/** Requests a route may answer: the page's own requests over http(s), not page or frame loads and not CORS preflights. */
export function mockMayAnswer(details: { url: string; method?: string; resourceType?: string }): boolean {
  if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') return false
  if ((details.method ?? 'GET').toUpperCase() === 'OPTIONS') return false
  return /^https?:\/\//i.test(details.url)
}

const NULL_BODY_STATUSES = new Set([204, 205, 304])

/** The route's answer, readable by the page's site (with credentials) under CORS. */
export function mockAnswerResponse(answer: PendingMockAnswer | undefined, requestOrigin: string | null): Response {
  if (!answer) return new Response('This mock answer is no longer available.', { status: 410, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const { mock } = answer
  const headers: Record<string, string> = { 'cache-control': 'no-store' }
  if (mock.contentType) headers['content-type'] = mock.contentType
  const origin = requestOrigin && requestOrigin !== 'null' ? requestOrigin : answer.pageOrigin
  if (origin) {
    headers['access-control-allow-origin'] = origin
    headers['access-control-allow-credentials'] = 'true'
    headers.vary = 'Origin'
  }
  const body = NULL_BODY_STATUSES.has(mock.status) ? null : mock.body
  return new Response(body, { status: mock.status, headers })
}

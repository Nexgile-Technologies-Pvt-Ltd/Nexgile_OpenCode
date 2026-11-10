/**
 * BRW-14: request mocking. A route answers one site's requests with a status and body, never
 * changes or forwards a request, and every result of the session says what is mocked.
 */
import { describe, expect, it } from 'bun:test'
import {
  BROWSER_MOCKS_MAX,
  MOCK_ANSWERS_ONLY,
  browserEvaluateAnswersRequests,
  browserMockFor,
  browserMockedLine,
  browserMockedState,
  browserRouteAddedText,
  browserUnrouteText,
  describeBrowserMock,
  formatBrowserMockList,
  globToRegExp,
  parseBrowserMock,
} from '../browser-mocks'

const PAGE = 'http://127.0.0.1:4780/items'

describe('parseBrowserMock', () => {
  it('ties a pattern without a site to the open page and answers 500', () => {
    const parsed = parseBrowserMock({ pattern: '**/api/items', status: 500 }, PAGE)
    expect(parsed).toEqual({ ok: true, mock: { pattern: '**/api/items', origin: 'http://127.0.0.1:4780', status: 500, body: '' } })
  })

  it('keeps a site the pattern names, a body and its type', () => {
    const parsed = parseBrowserMock({ pattern: 'http://localhost:3000/api/**', body: '[]', contentType: 'application/json' }, undefined)
    expect(parsed.ok && parsed.mock).toEqual({ pattern: 'http://localhost:3000/api/**', origin: 'http://localhost:3000', status: 200, body: '[]', contentType: 'application/json' })
  })

  it('refuses headers, an answer of nothing, a glob in the site, no page and a bad status', () => {
    expect(parseBrowserMock({ pattern: '**/x', status: 200, headers: ['x-a: 1'] }, PAGE)).toEqual({ ok: false, message: MOCK_ANSWERS_ONLY })
    expect(parseBrowserMock({ pattern: '**/x' }, PAGE)).toEqual({ ok: false, message: MOCK_ANSWERS_ONLY })
    expect(parseBrowserMock({ pattern: 'http://*.example.com/**', status: 500 }, PAGE).ok).toBe(false)
    expect(parseBrowserMock({ pattern: '**/x', status: 500 }, undefined).ok).toBe(false)
    expect(parseBrowserMock({ pattern: '**/x', status: 99 }, PAGE).ok).toBe(false)
    expect(parseBrowserMock({ pattern: 'api/x', status: 500 }, PAGE).ok).toBe(false)
    expect(parseBrowserMock({ pattern: 'ftp://host/x', status: 500 }, PAGE).ok).toBe(false)
  })
})

describe('matching', () => {
  it("follows Playwright's glob over the whole URL, for its site only", () => {
    expect(globToRegExp('**/api/*').test('http://h/api/items')).toBe(true)
    expect(globToRegExp('**/api/*').test('http://h/api/items/1')).toBe(false)
    expect(globToRegExp('**/*.{png,jpg}').test('http://h/a/b.jpg')).toBe(true)
    const mock = { pattern: '**/api/items', origin: 'http://127.0.0.1:4780', status: 500, body: '' }
    expect(browserMockFor([mock], 'http://127.0.0.1:4780/api/items')).toBe(mock)
    expect(browserMockFor([mock], 'http://localhost:4780/api/items')).toBeUndefined()
    const slash = { ...mock, pattern: '/api/items' }
    expect(browserMockFor([slash], 'http://127.0.0.1:4780/api/items')).toBe(slash)
    // The newest of two matching routes answers
    const newer = { ...mock, status: 404 }
    expect(browserMockFor([mock, newer], 'http://127.0.0.1:4780/api/items')?.status).toBe(404)
  })
})

describe('what the session says', () => {
  const mock = { pattern: '**/api/items', origin: 'http://127.0.0.1:4780', status: 500, body: '' }

  it('names each route, offline, in the Mocked line and the list', () => {
    expect(describeBrowserMock({ ...mock, status: 200, body: '[]', contentType: 'application/json' })).toBe('**/api/items → 200 with a 2-byte application/json body')
    expect(browserMockedLine([mock], true)).toBe('Mocked in this session: **/api/items → 500; offline.')
    expect(browserMockedLine([], false)).toBeUndefined()
    expect(browserMockedState([mock], false)).toEqual({ routes: ['**/api/items → 500'], offline: false })
    // One pattern on two sites names each site
    expect(browserMockedState([mock, { ...mock, origin: 'http://localhost:3000' }], false)?.routes).toEqual([
      '**/api/items → 500 (http://127.0.0.1:4780)',
      '**/api/items → 500 (http://localhost:3000)',
    ])
    expect(formatBrowserMockList([], false)).toBe('No routes in this session. The network is online.')
    expect(formatBrowserMockList([mock], true)).toContain('- **/api/items → 500 (http://127.0.0.1:4780)\nThe network is offline.')
    expect(browserRouteAddedText(mock, false)).toStartWith('Added: **/api/items → 500, for http://127.0.0.1:4780.')
    expect(browserUnrouteText(0, '**/x')).toContain('Nothing was removed')
    expect(browserUnrouteText(2, undefined)).toBe('Removed 2 routes: those requests go to the app again.')
    expect(BROWSER_MOCKS_MAX).toBe(50)
  })

  it("refuses evaluate code that answers the page's requests itself", () => {
    expect(browserEvaluateAnswersRequests('window.fetch = async () => new Response("{}", { status: 500 })')).toBe(true)
    expect(browserEvaluateAnswersRequests('XMLHttpRequest.prototype.send = function () {}')).toBe(true)
    expect(browserEvaluateAnswersRequests('fetch("/api").then(r => r.status)')).toBe(false)
    expect(browserEvaluateAnswersRequests('a === fetch')).toBe(false)
  })
})

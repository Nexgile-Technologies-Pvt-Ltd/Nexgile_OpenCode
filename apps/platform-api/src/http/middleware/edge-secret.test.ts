import { describe, expect, test } from 'bun:test'
import { EDGE_EXEMPT_PATHS, EDGE_SECRET_HEADER, edgeAllows } from './edge-secret.ts'

const SECRET = 's'.repeat(40)
const PREVIOUS = 'p'.repeat(40)
const request = (path: string, init: { method?: string; secret?: string | null } = {}) =>
  new Request(`http://platform.test${path}`, {
    method: init.method ?? 'GET',
    headers: init.secret === undefined || init.secret === null ? {} : { [EDGE_SECRET_HEADER]: init.secret },
  })

describe('edgeAllows (ADR 0015)', () => {
  test('no secret configured: every request passes, with or without the header', () => {
    expect(edgeAllows(request('/api/v1/me'), [])).toBe(true)
    expect(edgeAllows(request('/api/v1/me', { secret: 'anything' }), [])).toBe(true)
  })

  test('a secret configured: only a request that carries it passes', () => {
    expect(edgeAllows(request('/api/v1/me', { secret: SECRET }), [SECRET])).toBe(true)
    expect(edgeAllows(request('/api/v1/me', { method: 'POST', secret: SECRET }), [SECRET])).toBe(true)
    expect(edgeAllows(request('/api/v1/me'), [SECRET])).toBe(false)
    expect(edgeAllows(request('/api/v1/me', { secret: '' }), [SECRET])).toBe(false)
    // (white space around a header value is not part of it: HTTP drops it before anything compares)
    for (const wrong of [SECRET.slice(1), `${SECRET}s`, SECRET.toUpperCase(), `s ${SECRET.slice(2)}`, 'x', `${SECRET},${SECRET}`]) {
      expect(edgeAllows(request('/api/v1/me', { secret: wrong }), [SECRET])).toBe(false)
    }
  })

  test('the previous secret is accepted beside the current one, and nothing else is', () => {
    expect(edgeAllows(request('/mcp', { method: 'POST', secret: PREVIOUS }), [SECRET, PREVIOUS])).toBe(true)
    expect(edgeAllows(request('/mcp', { method: 'POST', secret: SECRET }), [SECRET, PREVIOUS])).toBe(true)
    expect(edgeAllows(request('/mcp', { method: 'POST', secret: 'q'.repeat(40) }), [SECRET, PREVIOUS])).toBe(false)
  })

  test('the health paths pass without it, for GET and HEAD and for those exact paths only', () => {
    expect(EDGE_EXEMPT_PATHS).toEqual(['/healthz', '/readyz'])
    for (const path of EDGE_EXEMPT_PATHS) {
      expect(edgeAllows(request(path), [SECRET])).toBe(true)
      expect(edgeAllows(request(`${path}?probe=1`), [SECRET])).toBe(true)
      expect(edgeAllows(request(path, { method: 'HEAD' }), [SECRET])).toBe(true)
      expect(edgeAllows(request(path, { method: 'POST' }), [SECRET])).toBe(false)
      expect(edgeAllows(request(`${path}/`), [SECRET])).toBe(false)
      expect(edgeAllows(request(`${path}/x`), [SECRET])).toBe(false)
      expect(edgeAllows(request(`/api/v1${path}`), [SECRET])).toBe(false)
    }
  })

  test('a WebSocket upgrade is a request like any other', () => {
    const upgrade = (secret?: string) =>
      new Request('http://platform.test/api/v1/workspaces/w/connect', {
        headers: { Upgrade: 'websocket', Connection: 'Upgrade', ...(secret === undefined ? {} : { [EDGE_SECRET_HEADER]: secret }) },
      })
    expect(edgeAllows(upgrade(), [SECRET])).toBe(false)
    expect(edgeAllows(upgrade(SECRET), [SECRET])).toBe(true)
  })
})

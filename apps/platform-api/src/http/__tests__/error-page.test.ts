/** A refused page load is a page with words; everything a program sends still gets the JSON (error-page.ts). */
import { describe, expect, test } from 'bun:test'
import { defineRoute, type ErrorCode } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import type { HandlerDef } from '../bind-routes.ts'
import { ApiError } from '../errors.ts'

const file = defineRoute({ id: 'things.file', method: 'GET', path: '/api/v1/file', query: z.strictObject({ code: z.string() }), response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })
const handler = {
  authz: { public: 'a test route' },
  rateLimit: { key: 'ip', limit: 100, windowSeconds: 60 },
  audit: null,
  handle: async (_ctx: unknown, { query }: { query: { code: string } }) => {
    throw new ApiError(query.code as ErrorCode, '<b>words of the error</b>', { headers: { 'Retry-After': '5' } })
  },
} as unknown as HandlerDef
const app = () => buildTestApp({ routes: { 'things.file': file }, handlers: { 'things.file': handler } })
const PRESSED = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html,*/*' }

describe('a refused link that a person pressed', () => {
  test('is a page that says what happened and leads back, with the status and headers of the JSON answer', async () => {
    const t = app()
    const expected: Array<[ErrorCode, number, string, string]> = [
      ['unauthenticated', 401, 'You are signed out', 'href="/sign-in"'],
      ['forbidden', 403, 'You may not open this', 'href="/"'],
      ['not_found', 404, 'This is not here any more', 'href="/"'],
      ['rate_limited', 429, 'Too many requests', 'href="/"'],
      ['unavailable', 503, 'This did not work', 'href="/"'],
      ['bad_request', 400, 'This link does not work', 'href="/"'],
    ]
    for (const [code, status, title, link] of expected) {
      const res = await t.request(`/api/v1/file?code=${code}`, { headers: PRESSED })
      const page = await res.text()
      expect([res.status, res.headers.get('content-type'), res.headers.get('retry-after'), res.headers.get('cache-control')]).toEqual([status, 'text/html; charset=utf-8', '5', 'no-store'])
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
      expect(page).toContain(`<h1>${title}</h1>`)
      expect(page).toContain(link)
      // support finds the request by its number; nothing of the error's own words is markup here
      expect(page).toContain(res.headers.get('x-request-id')!)
      expect(page).not.toContain('<b>words')
    }
    const nowhere = await t.request('/api/v1/nowhere', { headers: PRESSED })
    expect([nowhere.status, (await nowhere.text()).includes('This is not here any more')]).toEqual([404, true])
  })

  test('programs, frames, pictures and scripts of the app get the JSON as before', async () => {
    const t = app()
    const others: Array<Record<string, string>> = [
      {},
      { Accept: 'text/html' },
      { 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' },
      { 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
      { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' },
    ]
    for (const headers of others) {
      const res = await t.request('/api/v1/file?code=not_found', { headers })
      expect([res.status, res.headers.get('content-type')]).toEqual([404, 'application/json; charset=utf-8'])
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found')
    }
  })
})

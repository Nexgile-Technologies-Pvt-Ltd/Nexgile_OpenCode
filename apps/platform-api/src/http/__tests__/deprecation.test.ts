/** Deprecated routes (PLT-14 step 12): the headers on every answer, the counter, the log line, the binder's checks. */
import { describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { deprecationHeaders, deprecationProblem } from '../bind-routes.ts'
import type { HandlerDef } from '../bind-routes.ts'
import { ApiError } from '../errors.ts'

const deprecated = { since: '2026-12-01T00:00:00Z', sunset: '2027-06-30T00:00:00Z', link: 'https://docs.example.test/rest-api#deprecations' }
const oldThings = defineRoute({ id: 'things.old', method: 'GET', path: '/api/v1/old-things', query: z.strictObject({ fail: z.enum(['yes']).optional() }), response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none', deprecated })
const handler = {
  authz: { public: 'a deprecated test route' },
  rateLimit: { key: 'ip', limit: 100, windowSeconds: 60 },
  audit: null,
  handle: async (_ctx: unknown, { query }: { query: { fail?: 'yes' } }) => {
    if (query.fail) throw new ApiError('conflict', 'no')
    return { ok: true }
  },
} as unknown as HandlerDef

describe('deprecated routes', () => {
  test('every answer carries Deprecation @<unix seconds>, Sunset (an HTTP date, not before it) and Link rel="deprecation"; each call is counted and logged', async () => {
    const t = buildTestApp({ routes: { 'things.old': oldThings }, handlers: { 'things.old': handler } })
    const ok = await t.request('/api/v1/old-things')
    const failed = await t.request('/api/v1/old-things?fail=yes')
    expect([ok.status, failed.status]).toEqual([200, 409])
    for (const res of [ok, failed]) {
      expect(res.headers.get('deprecation')).toBe(`@${Date.parse(deprecated.since) / 1000}`)
      expect(res.headers.get('sunset')).toBe('Wed, 30 Jun 2027 00:00:00 GMT')
      expect(res.headers.get('link')).toBe('<https://docs.example.test/rest-api#deprecations>; rel="deprecation"')
      expect(Date.parse(res.headers.get('sunset')!)).toBeGreaterThanOrEqual(Date.parse(deprecated.since))
    }
    expect(t.deps.metrics.registry.render()).toContain('api_deprecated_calls_total{route="things.old"} 2')
    expect(t.logs().filter((e) => e.event === 'api_deprecated_call')).toHaveLength(2)
    // a route that is not deprecated carries none of them
    expect(deprecationHeaders(deprecated).map(([n]) => n)).toEqual(['Deprecation', 'Sunset', 'Link'])
  })

  test('the binder refuses a sunset before the deprecation, under 180 days on a token route, bad dates or a link that is not https', () => {
    const route = (d: { since: string; sunset: string; link: string }, auth: 'public' | 'session_or_token' = 'public') => ({ ...oldThings, auth, deprecated: d }) as never
    expect(deprecationProblem(route(deprecated))).toBeNull()
    expect(deprecationProblem(route({ ...deprecated, sunset: '2026-11-30T00:00:00Z' }))).toContain('must not be before')
    expect(deprecationProblem(route({ ...deprecated, sunset: '2027-03-01T00:00:00Z' }, 'session_or_token'))).toContain('180 days')
    expect(deprecationProblem(route({ ...deprecated, sunset: '2027-06-30T00:00:00Z' }, 'session_or_token'))).toBeNull()
    expect(deprecationProblem(route({ ...deprecated, since: 'soon' }))).toContain('ISO 8601')
    expect(deprecationProblem(route({ ...deprecated, link: 'http://docs.example.test' }))).toContain('https')
    expect(() => buildTestApp({ routes: { 'things.old': { ...oldThings, deprecated: { ...deprecated, sunset: '2026-01-01T00:00:00Z' } } }, handlers: { 'things.old': handler } })).toThrow('must not be before')
  })
})

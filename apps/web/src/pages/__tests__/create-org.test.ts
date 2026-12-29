/**
 * WEB-03 step 6: the organisation form's rules. Each error code of `orgs.create` (PLT-04) has its
 * message, one `Idempotency-Key` per form is sent on every submit, nothing is sent while a call is
 * in flight or while a 429 holds the form, and invalid input sends nothing.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PlatformApiError } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { checkCreateOrg, checkName, checkSlug, CreateOrgForm, createOrgProblem, followsName, ORG_NAME_MAX } from '../create-org'

const CREATED: Answer = { status: 201, body: { org: { id: IDS.created, slug: 'example-team', name: 'Example Team', createdAt: '2026-11-30T01:00:00.000Z' } } }
const VALUES = { name: 'Example Team', slug: 'example-team' }

function apiError(status: number, code: string, details?: unknown, extra: { retryAfterSeconds?: number; requestId?: string } = {}) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, details, routeId: 'orgs.create', requestId: extra.requestId ?? 'req_1', retryAfterSeconds: extra.retryAfterSeconds })
}

/** A form on the real client, with scripted answers and a clock. */
function form(answers: Array<Answer | (() => Promise<Answer>)>, options: { setCurrentOrg?: (orgId: string) => Promise<void> } = {}) {
  let clock = 1_000_000
  const switched: string[] = []
  const { fetch, requests } = fakeFetch(async (_request, index) => {
    const answer = answers[index]
    if (!answer) throw new Error(`no answer for request ${index}`)
    return typeof answer === 'function' ? answer() : answer
  })
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  client.setCsrfToken('csrf-token-1')
  let keys = 0
  const f = new CreateOrgForm({
    client,
    setCurrentOrg: options.setCurrentOrg ?? (async id => void switched.push(id)),
    now: () => clock,
    newKey: () => `key-${++keys}`,
  })
  return { f, requests, switched, advance: (ms: number) => void (clock += ms) }
}

describe('the fields', () => {
  test('the URL name follows the name until it has one of its own, and again once that is emptied', () => {
    expect(followsName('', '')).toBe(true)
    expect(followsName('open-data', 'Open Data')).toBe(true)
    expect(followsName('open-data', 'Open Data ')).toBe(true)
    expect(followsName('data', 'Open Data')).toBe(false)
    expect(followsName('', 'Open Data')).toBe(true)
  })

  test('name: required, at most 80 characters after trimming, no control characters', () => {
    expect(checkName('')).toBe('required')
    expect(checkName('   ')).toBe('required')
    expect(checkName('a'.repeat(ORG_NAME_MAX))).toBeUndefined()
    expect(checkName(` ${'a'.repeat(ORG_NAME_MAX)} `)).toBeUndefined()
    expect(checkName('a'.repeat(ORG_NAME_MAX + 1))).toBe('tooLong')
    expect(checkName('Acme\u0007')).toBe('invalid')
    expect(checkName('Acme\nDev')).toBe('invalid')
    expect(checkName('<img src=x onerror=alert(1)>')).toBeUndefined()
    expect(checkName('Équipe 東京')).toBeUndefined()
  })

  test('URL name: PLT-13 Slug, 3 to 40 of a-z, 0-9 and inner dashes', () => {
    for (const slug of ['abc', 'acme-dev', 'a1b', '123', 'a'.repeat(40)]) expect(checkSlug(slug)).toBeUndefined()
    expect(checkSlug('')).toBe('required')
    for (const slug of ['ab', '-acme', 'acme-', 'Acme', 'ac me', 'acme_dev', 'a'.repeat(41), 'é-team']) expect(checkSlug(slug)).toBe('invalid')
    // A reserved slug has the right shape: the client's schema or the server refuses it (below)
    expect(checkSlug('api')).toBeUndefined()
  })

  test('both faults at once', () => {
    expect(checkCreateOrg({ name: '', slug: 'Acme' })).toEqual({ name: 'required', slug: 'invalid' })
    expect(checkCreateOrg(VALUES)).toEqual({})
  })
})

describe('the answer picks the message', () => {
  test('409 slug_taken: under the URL name', () => {
    expect(createOrgProblem(apiError(409, 'conflict', { reason: 'slug_taken' }))).toEqual({ field: 'slug', key: 'web.orgs.create.slugTaken' })
  })

  test('with one that is free, when the platform names one that the field takes', () => {
    expect(createOrgProblem(apiError(409, 'conflict', { reason: 'slug_taken', suggestedSlug: 'acme-2' }))).toEqual({
      field: 'slug', key: 'web.orgs.create.slugTakenFree', values: { slug: 'acme-2' }, freeSlug: 'acme-2',
    })
    expect(createOrgProblem(apiError(409, 'conflict', { reason: 'slug_taken', suggestedSlug: 'Not a slug' }))).toEqual({ field: 'slug', key: 'web.orgs.create.slugTaken' })
  })

  test('400 validation_failed on slug (a reserved name) and on name', () => {
    expect(createOrgProblem(apiError(400, 'validation_failed', [{ path: 'body.slug', message: 'this slug is reserved' }]))).toEqual({ field: 'slug', key: 'web.orgs.create.slugReserved' })
    expect(createOrgProblem(apiError(400, 'validation_failed', [{ path: 'body.name', message: 'must not contain control characters' }]))).toEqual({ field: 'name', key: 'web.orgs.create.nameInvalid' })
  })

  test('402 orgs_per_user with and without max', () => {
    expect(createOrgProblem(apiError(402, 'quota_exceeded', { limit: 'orgs_per_user', max: 10 }))).toEqual({ key: 'web.orgs.create.limitReached', values: { max: 10 } })
    expect(createOrgProblem(apiError(402, 'quota_exceeded', { limit: 'orgs_per_user' }))).toEqual({ key: 'web.orgs.create.limitReachedNoMax' })
    // PLT-04 counts the organisations a person created and is still in (`orgs.count_created`), not the ones they are in.
    // The sentence said "You are in 10 organisations … Leave one to create another" to somebody who was in 11, and whom
    // leaving the one they were invited to would not have helped.
    for (const key of ['web.orgs.create.limitReached', 'web.orgs.create.limitReachedNoMax'] as const) {
      expect(en[key]).toMatch(/^You created /)
      expect(en[key]).toMatch(/Delete one of them, or leave it, to create another\.$/)
    }
  })

  test('429 with Retry-After: the seconds, and the hold', () => {
    expect(createOrgProblem(apiError(429, 'rate_limited', undefined, { retryAfterSeconds: 30 }))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 30 }, retryAfterSeconds: 30 })
    // No header: 30 seconds; a fraction rounds up
    expect(createOrgProblem(apiError(429, 'rate_limited')).retryAfterSeconds).toBe(30)
    expect(createOrgProblem(apiError(429, 'rate_limited', undefined, { retryAfterSeconds: 0.2 })).retryAfterSeconds).toBe(1)
  })

  test('anything else: unexpected, with the requestId when there is one', () => {
    expect(createOrgProblem(apiError(500, 'internal', undefined, { requestId: 'req_42' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_42' } })
    expect(createOrgProblem(new PlatformApiError({ status: 0, code: 'network', message: 'offline' }))).toEqual({ key: 'web.common.unexpected' })
    expect(createOrgProblem(new Error('boom'))).toEqual({ key: 'web.common.unexpected' })
    // A 402 for another limit is not the organisations limit
    expect(createOrgProblem(apiError(402, 'quota_exceeded', { limit: 'members', max: 5 })).key).toBe('web.common.unexpectedWithId')
  })
})

describe('the form', () => {
  test('success: one POST /api/v1/orgs with the CSRF token and the key, the new organisation made current', async () => {
    const { f, requests, switched } = form([CREATED])
    expect(await f.submit({ name: '  Example Team  ', slug: 'example-team' })).toEqual({ kind: 'created', slug: 'example-team', orgId: IDS.created })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/api/v1/orgs', body: { name: 'Example Team', slug: 'example-team' } })
    expect(requests[0]!.headers['idempotency-key']).toBe('key-1')
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
    expect(switched).toEqual([IDS.created])
  })

  test('invalid input sends nothing', async () => {
    const { f, requests } = form([])
    for (const values of [{ name: '', slug: 'acme' }, { name: 'a'.repeat(81), slug: 'acme' }, { name: 'Acme', slug: 'ab' }, { name: 'Acme', slug: '-acme' }, { name: 'Acme', slug: 'Acme' }]) {
      expect((await f.submit(values)).kind).toBe('invalid')
    }
    expect(requests).toHaveLength(0)
  })

  test('a reserved slug: the client refuses it before sending (validation_failed), shown as reserved', async () => {
    const { f, requests } = form([])
    const outcome = await f.submit({ name: 'API', slug: 'api' })
    expect(outcome).toEqual({ kind: 'failed', problem: { field: 'slug', key: 'web.orgs.create.slugReserved' } })
    expect(requests).toHaveLength(0)
  })

  test('a URL name that nobody typed gives way to the free one when it is taken; one that somebody typed is asked about', async () => {
    const taken = (suggestedSlug?: string) => errorAnswer(409, 'conflict', { reason: 'slug_taken', ...(suggestedSlug ? { suggestedSlug } : {}) })
    const asked = (requests: Array<{ body: unknown }>) => requests.map(({ body }) => (body as { slug: string }).slug)
    const madeUp = { name: 'Rain & Lamps', slug: 'rain-lamps', isMadeUp: true }
    const one = form([taken('rain-lamps-2'), CREATED])
    expect((await one.f.submit(madeUp)).kind).toBe('created')
    expect(asked(one.requests)).toEqual(['rain-lamps', 'rain-lamps-2'])
    expect(one.requests.map(r => r.headers['idempotency-key'])).toEqual(['key-1', 'key-1'])
    const typed = form([taken('rain-lamps-2')])
    expect(await typed.f.submit({ ...madeUp, isMadeUp: false })).toMatchObject({ kind: 'failed', problem: { field: 'slug', freeSlug: 'rain-lamps-2' } })
    expect(typed.requests).toHaveLength(1)
    // somebody else takes the free one each time, or there is none: the person is asked after all
    const race = form([taken('rain-lamps-2'), taken('rain-lamps-3'), taken('rain-lamps-4'), taken('rain-lamps-5')])
    expect(await race.f.submit(madeUp)).toMatchObject({ kind: 'failed', problem: { freeSlug: 'rain-lamps-5' } })
    expect(race.requests).toHaveLength(4)
    const none = form([taken()])
    expect(await none.f.submit(madeUp)).toEqual({ kind: 'failed', problem: { field: 'slug', key: 'web.orgs.create.slugTaken' } })
    const other = form([taken('rain-lamps-2'), errorAnswer(402, 'quota_exceeded', { limit: 'orgs_per_user', max: 3 })])
    expect(await other.f.submit(madeUp)).toMatchObject({ kind: 'failed', problem: { key: 'web.orgs.create.limitReached' } })
  })

  test('the same key on every submit of one form: a retry after a lost answer makes one organisation', async () => {
    // 503 is retried by the client itself (the key makes a POST safe to retry), 500 is not
    const { f, requests } = form([errorAnswer(503, 'unavailable'), errorAnswer(500, 'internal'), errorAnswer(409, 'conflict', { reason: 'slug_taken' }), CREATED])
    expect((await f.submit(VALUES)).kind).toBe('failed')
    expect(requests).toHaveLength(2)
    expect((await f.submit(VALUES)).kind).toBe('failed')
    expect((await f.submit(VALUES)).kind).toBe('created')
    expect(requests.map(r => r.headers['idempotency-key'])).toEqual(['key-1', 'key-1', 'key-1', 'key-1'])
    // A new form (the page opened again) has a new key
    const other = form([CREATED])
    await other.f.submit(VALUES)
    expect(other.requests[0]!.headers['idempotency-key']).toBe('key-1')
    expect(other.f.idempotencyKey).toBe('key-1')
    expect(new CreateOrgForm({ client: { call: async () => ({}) } as never, setCurrentOrg: async () => {} }).idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('a double click: the second submit while the first is in flight sends nothing', async () => {
    let release!: (answer: Answer) => void
    const { f, requests } = form([() => new Promise<Answer>(resolve => (release = resolve))])
    const first = f.submit(VALUES)
    expect(f.inFlight).toBe(true)
    expect(await f.submit(VALUES)).toEqual({ kind: 'busy' })
    // the request goes out once the client has its route (shell/api-routes.ts)
    while (requests.length === 0) await Bun.sleep(1)
    release(CREATED)
    expect((await first).kind).toBe('created')
    expect(f.inFlight).toBe(false)
    expect(requests).toHaveLength(1)
  })

  test('429: the form holds for Retry-After seconds, then sends again', async () => {
    const { f, requests, advance } = form([errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '30' }), CREATED])
    const outcome = await f.submit(VALUES)
    expect(outcome).toEqual({ kind: 'failed', problem: { key: 'web.common.rateLimited', values: { seconds: 30 }, retryAfterSeconds: 30 } })
    expect(f.heldSeconds()).toBe(30)
    advance(29_001)
    expect(f.heldSeconds()).toBe(1)
    expect(await f.submit(VALUES)).toEqual({ kind: 'busy' })
    advance(1_000)
    expect(f.heldSeconds()).toBe(0)
    expect((await f.submit(VALUES)).kind).toBe('created')
    expect(requests).toHaveLength(2)
  })

  test('402 limit reached through the real client', async () => {
    const { f } = form([errorAnswer(402, 'quota_exceeded', { limit: 'orgs_per_user', max: 10 })])
    expect(await f.submit(VALUES)).toEqual({ kind: 'failed', problem: { key: 'web.orgs.create.limitReached', values: { max: 10 } } })
  })

  test('a 401 is the session\'s: the form shows nothing', async () => {
    const { f } = form([errorAnswer(401, 'unauthenticated')])
    expect(await f.submit(VALUES)).toEqual({ kind: 'handled' })
  })

  test('created even when making it current fails (its page switches to it)', async () => {
    const { f } = form([CREATED], { setCurrentOrg: async () => { throw new Error('offline') } })
    expect(await f.submit(VALUES)).toEqual({ kind: 'created', slug: 'example-team', orgId: IDS.created })
  })
})

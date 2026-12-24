/**
 * A deploy may add a field to an answer (docs/cloud/rest-api.md). The pages that are open then, and the desktop apps that
 * were not updated, still hold the schemas of before: they leave the new field out instead of failing the call.
 */
import { describe, expect, test } from 'bun:test'
import { createPlatformClient, PlatformApiError } from '@nexgile/platform-client'
import { z } from 'zod'
import { parseAnswer } from '../src/newer-answers.ts'
import { json, mockFetch, ORG, THING, TEST_ROUTES } from './helpers.ts'

const Person = z.strictObject({ id: z.string(), name: z.string().nullable() })
const Shape = z.union([z.strictObject({ kind: z.literal('one'), person: Person }), z.strictObject({ kind: z.literal('many'), people: z.array(Person) }), z.null()])
const Answer = z.strictObject({ items: z.array(z.strictObject({ id: z.string(), by: Person.optional(), about: Shape })), nextCursor: z.string().nullable() })
const PERSON = { id: 'p1', name: 'Mia' }

const parsed = (schema: z.ZodType, value: unknown) => {
  const result = parseAnswer(schema, structuredClone(value))
  return result.success ? result.data : null
}

describe('parseAnswer', () => {
  test('fields it does not know are left out wherever they are, and the rest stays', () => {
    const now = { items: [{ id: 'a', by: PERSON, about: { kind: 'many', people: [PERSON] } }, { id: 'b', about: null }], nextCursor: null }
    const newer = {
      items: [
        { id: 'a', by: { ...PERSON, domain: 'client.example' }, about: { kind: 'many', people: [{ ...PERSON, avatar: { url: '/x' } }], total: 1 }, labels: ['x'] },
        { id: 'b', about: null },
      ],
      nextCursor: null,
      took: 3,
    }
    expect(parsed(Answer, now)).toEqual(now as never)
    expect(parsed(Answer, newer)).toEqual(now as never)
  })

  test('in a union it is read as the member that fits with the fewest unknown fields', () => {
    const Either = z.union([z.strictObject({ ready: z.boolean() }), z.strictObject({ ready: z.boolean(), reason: z.string() })])
    expect(parsed(Either, { ready: false, reason: 'off', since: 1 })).toEqual({ ready: false, reason: 'off' })
    expect(parsed(Either, { ready: true, since: 1 })).toEqual({ ready: true })
  })

  test('anything else that is wrong is still wrong, also beside an unknown field', () => {
    for (const wrong of [{ items: [], took: 1 }, { items: [{ id: 7, about: null }], nextCursor: null, took: 1 }, { items: [{ id: 'a', about: { kind: 'none' } }], nextCursor: null }, 'text', null]) expect(parsed(Answer, wrong)).toBeNull()
  })

  test('a check of the whole answer runs after the unknown fields are gone', () => {
    const Range = z.strictObject({ from: z.number(), to: z.number() }).refine((r) => r.from <= r.to)
    expect(parsed(Range, { from: 1, to: 2, zone: 'UTC' })).toEqual({ from: 1, to: 2 })
    expect(parsed(Range, { from: 3, to: 2, zone: 'UTC' })).toBeNull()
  })
})

describe('the client', () => {
  const get = (extra: object = {}) =>
    createPlatformClient({ baseUrl: 'https://api.example.test', auth: { type: 'cookie' }, fetch: mockFetch(() => json({ ...THING, colour: 'blue' })).fetch, routes: TEST_ROUTES, retryDelaysMs: [], ...extra })
      .call('things.get', { params: { orgId: ORG, thingId: 't' } })
      .catch((e: unknown) => e)

  test('an answer with a field of a newer platform-api resolves without it', async () => {
    expect(await get()).toEqual(THING)
  })

  test("the platform's own tests refuse a field that no schema declares", async () => {
    const e = (await get({ unknownFields: 'refuse' })) as PlatformApiError
    expect(e.code).toBe('invalid_response')
    expect(e.message).toContain('unrecognized_keys')
  })
})

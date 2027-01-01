/**
 * Every route of Studio, called with what a broken program or a stranger sends: a field that is missing or of another kind, a text that is too long
 * or that the database cannot hold, a place in a list that no list gave, a body that is no JSON. Each request is the one of `isolation-fixtures.ts`
 * by an Owner of the organisation with one thing wrong, so a new route is in here with its first day. No answer may be a failure of the server, tell
 * something of its inside, or take long. The Runtime has the same test (`apps/agent-runtime/src/__tests__/wrong-requests.integration.ts`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { responseKind, ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { z } from 'zod'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { requestFor } from './helpers/isolation.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

const nested = (levels: number): unknown => Array.from({ length: levels }).reduce<unknown>((inner) => ({ a: [inner] }), 1)
/** The first four are none that the database can hold, the next name a time or a number that it does not have. */
const TEXTS = [
  '\0', 'a\0b', 'a\ud800', '\udc00\ud800', '0000-01-01', '0000-01-01T00:00:00.000Z', '+275760-09-13T00:00:00.000Z', '9999-12-31T23:59:59.999Z', '2026-02-30', '9223372036854775808', '-1', '1e999', 'NaN',
  '', ' ', '\n', '👩‍👩‍👧', '\u202eabc', "'; drop table orgs; --", '%', '../../etc/passwd', '__proto__', 'constructor', '00000000-0000-0000-0000-000000000000', 'x'.repeat(5_000),
]
const VALUES: readonly unknown[] = [
  ...TEXTS, 'y'.repeat(200_000), null, true, 0, -1, 1.5, 2 ** 31, 2 ** 53, 1e308, [], {}, [null], ['\0'], { '\0': 1 }, { 'a\ud800': 'b' }, JSON.parse('{"__proto__":{"a":1}}'), { constructor: 1 }, Array(5_000).fill('a'), nested(3_000),
]
/** For a field of a field, and for one that the request does not have: what is refused by another part of the server each. */
const FEW: readonly unknown[] = ['\0', 'a\ud800', '0000-01-01', '+275760-09-13T00:00:00.000Z', '', '__proto__', 'x'.repeat(5_000), null, true, -1, 1.5, 2 ** 53, [], {}, ['\0'], { '\0': 1 }]
const SEGMENTS = ['%00', 'a%00b', '%', '%ff', '%ED%A0%80', '%2E%2E', '..%2F..%2Fetc', "'", '%0a', '%F0%9F%91%A9', '__proto__', '00000000-0000-0000-0000-000000000000', '9223372036854775808', 'x'.repeat(5_000)]
const BODIES = ['', '{', '\0', '{}{}', 'NaN', '"\\ud800"', '['.repeat(100_000), new Uint8Array([0xff, 0xfe, 0x7b]), new Uint8Array([0x1f, 0x8b, 0, 0])]
/** What says how the program is made, or what the database said. */
const INSIDE = /node_modules|\/home\/|\.ts:\d|SQLSTATE|PostgresError|relation "|violates|is not a function|undefined is not|\[object Object\]/

interface Good { method: string; path: string; body: unknown }
interface Wrong { what: string; path: string; body?: unknown; raw?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> }

const fieldsOf = (schema: z.ZodType | undefined): string[] => {
  const names = ({ properties = {}, anyOf = [], allOf = [], oneOf = [] }: { properties?: object; anyOf?: object[]; allOf?: object[]; oneOf?: object[] }): string[] => [...Object.keys(properties), ...[...anyOf, ...allOf, ...oneOf].flatMap(names)]
  return schema ? [...new Set(names(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as object))] : []
}

/** `body` with another value at each of its places, three levels deep; and without each of them. */
function* changed(body: unknown, more: readonly string[], level = 0): Generator<[string, unknown]> {
  if (typeof body !== 'object' || body === null || level === 3) return
  const withValue = (name: string, value: unknown) => (Array.isArray(body) ? body.with(Number(name), value) : { ...body, [name]: value })
  for (const name of new Set([...Object.keys(body).slice(0, 12), ...(Array.isArray(body) ? [] : more)])) {
    const inner = (body as Record<string, unknown>)[name]
    for (const value of level === 0 && name in body ? VALUES : FEW) yield [`${name}.${say(value)}`, withValue(name, value)]
    for (const [what, value] of changed(inner, [], level + 1)) yield [`${name}.${what}`, withValue(name, value)]
    if (!Array.isArray(body) && name in body) yield [`without ${name}`, Object.fromEntries(Object.entries(body).filter(([one]) => one !== name))]
  }
}
const say = (value: unknown) => JSON.stringify(value).slice(0, 40)

/** What the lists give as the place where they go on is an array of values, or microseconds and an id, in base64. These are whole ones with wrong values in them. */
const PLACES = ['a.9999999999999999999', '9999999999999999999.01a2ced1-9072-7197-817d-de5c78e366b4', '999999999999999999.01a2ced1-9072-7197-817d-de5c78e366b4', '0.00000000-0000-0000-0000-000000000000', ...[['\0'], ['\0', '\0'], ['x', 'y'], ['0000-01-01T00:00:00.000Z', '00000000-0000-0000-0000-000000000000'], ['+275760-09-13T00:00:00.000Z', '01a2ced1-9072-7197-817d-de5c78e366b4'], [1e308, '01a2ced1-9072-7197-817d-de5c78e366b4'], [null, null], {}, { at: '\0', id: '\0' }, 1, null].map((place) => JSON.stringify(place))]
  .map((place) => Buffer.from(place).toString('base64url'))

function* wrongRequests(route: AnyRouteDef, good: Good): Generator<Wrong> {
  const [path = '', query = ''] = good.path.split('?')
  const isForm = good.body instanceof FormData
  for (const [at, segment] of route.path.split('/').entries()) {
    if (!segment.startsWith(':') || segment === ':orgId') continue
    for (const instead of SEGMENTS) yield { ...good, what: `${segment} ${instead.slice(0, 20)}`, path: `${path.split('/').with(at, instead).join('/')}?${query}` }
  }
  for (const name of new Set([...new URLSearchParams(query).keys(), ...fieldsOf(route.query)])) {
    const others = new URLSearchParams(query)
    others.delete(name)
    yield { ...good, what: `without ?${name}`, path: `${path}?${others}` }
    for (const value of [...TEXTS, ...PLACES]) yield { ...good, what: `?${name}=${value.slice(0, 40)}`, path: `${path}?${new URLSearchParams([...others, [name, value.toWellFormed()]])}` }
    for (const raw of ['%', '%ff', `x&${name}=y`]) yield { ...good, what: `?${name}=${raw}`, path: `${path}?${others}&${name}=${raw}` }
  }
  if (route.body && !isForm) {
    for (const value of VALUES) yield { ...good, what: `the body ${say(value)}`, body: value }
    for (const [what, body] of changed(good.body, fieldsOf(route.body))) yield { ...good, what, body }
    for (const raw of BODIES) yield { ...good, what: `the bytes ${say(String(raw))}`, raw }
    for (const type of ['', 'text/plain', 'application/jsonx', 'application/x-www-form-urlencoded']) yield { ...good, what: `the type "${type}"`, headers: { 'content-type': type } }
  }
  yield { ...good, what: 'odd headers', headers: { 'accept-language': 'ÿ;q=9, *', 'if-none-match': '"x', range: 'bytes=9-1', 'idempotency-key': 'é'.repeat(300), 'last-event-id': '-1' } }
  if (responseKind(route) === 'sse') for (const after of ['9223372036854775808', '00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000:999999999']) yield { ...good, what: `to go on after ${after}`, headers: { 'last-event-id': after } }
}

let w: OrgsWorld
let ctx: TwoOrgContext
let app: ReturnType<OrgsWorld['app']>
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'wrong-requests')
  // thousands of requests of one person in a few minutes
  app = w.app({ deps: { rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), 1e6) } })
}, 120_000)
afterAll(async () => {
  await w?.close()
})

async function send({ path, body, raw, headers }: Wrong, method: string): Promise<{ status: number; text: string; ms: number }> {
  const began = performance.now()
  const who = ctx.members.A.owner
  const sent = raw ?? (body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body))
  const response = await app.fetch(`${BASE}${path}`, {
    method,
    headers: { ...(method === 'GET' ? { cookie: who.cookie } : authHeaders(who, new URL(BASE).origin)), ...(sent === undefined || sent instanceof FormData ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(method !== 'GET' && sent !== undefined && { body: sent }),
  })
  // a stream of events stays open, and a file is none in the store of a test
  const isJson = response.headers.get('content-type')?.startsWith('application/json')
  const text = isJson ? await response.text() : ''
  if (!isJson) await response.body?.cancel()
  return { status: response.status, text, ms: performance.now() - began }
}

const ONLY = new RegExp(process.env.WRONG_ONLY ?? '^studio\\.')
describe('a wrong request', () => {
  test.each((Object.entries(ROUTES) as Array<[string, AnyRouteDef]>).filter(([id]) => ONLY.test(id)))('to %s', async (id, route) => {
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture | undefined>)[id]
    if (typeof fixture?.setup !== 'function') return
    const good = requestFor(route, (await fixture.setup(ctx)).input)
    const all = [...wrongRequests(route, good)]
    const bad: string[] = []
    const answers: Record<number, number> = {}
    for (let from = 0; from < all.length; from += 16) {
      await Promise.all(all.slice(from, from + 16).map(async (wrong) => {
        const { status, text, ms } = await send(wrong, route.method)
        answers[status] = (answers[status] ?? 0) + 1
        // what a route needs from outside is not there in a test, and the route says so
        const isAway = status === 503 && /"reason":"[a-z_]*not_configured"/.test(text)
        if ((status >= 500 && !isAway) || (status >= 400 && INSIDE.test(text)) || ms > 5_000) bad.push(`${wrong.what}: ${status} after ${Math.round(ms)} ms: ${text.slice(0, 200)}`)
      }))
    }
    if (process.env.WRONG_ONLY && bad.length > 0) console.info([...new Set(app.logs().filter(({ level, route }) => level === 'error' && route === id).map(({ msg, reason, err }) => JSON.stringify({ msg, reason, err }).slice(0, 900)))].slice(0, 3).join('\n'))
    if (process.env.WRONG_ONLY) console.info(id, JSON.stringify(answers))
    expect(bad).toEqual([])
  }, 120_000)
})

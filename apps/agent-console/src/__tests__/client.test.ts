import { describe, expect, test } from 'bun:test'
import { addressOf, ApiError, createClient, createFetchFile, createOpenStream, Unreachable, type ClientOptions } from '../api/client.ts'

const BASE = 'https://tools.example.com/agents/'
type Heard = Parameters<NonNullable<ClientOptions['onAnswer']>>[0]

/** A client whose Runtime answers what `answer` says, and what it said and heard. */
function clientWith(answer: (url: string, init: RequestInit) => Response | Promise<Response>, timeoutMs?: number) {
  const heard: Heard[] = []
  const sent: Array<{ url: string; init: RequestInit }> = []
  const client = createClient({
    base: BASE,
    timeoutMs,
    onAnswer: (one) => heard.push(one),
    fetch: async (url, init) => {
      sent.push({ url, init })
      return answer(url, init)
    },
  })
  return { client, heard, sent }
}
const refused = (status: number, code: string) => Response.json({ error: { code, message: 'No.', requestId: 'r-1', fields: [{ field: 'name', message: 'is missing' }] } }, { status, headers: { 'x-runtime-build': 'b1' } })
/** What a filter or a sign-in of a company's network sends. */
const page = (status: number) => new Response('<!doctype html><title>Sign in</title>', { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
const errorOf = (promise: Promise<unknown>) => promise.then(() => null, (err: unknown) => err)

describe('the address of a route', () => {
  test('takes its values into the path and into the question, and nothing of them gets out of its place', () => {
    expect(addressOf('area.get', { area: 'finance' })).toBe('api/v1/areas/finance')
    expect(addressOf('area.get', { area: 'a/../b?c#d e' })).toBe('api/v1/areas/a%2F..%2Fb%3Fc%23d%20e')
    expect(addressOf('people.list', { area: 'finance' }, { after: 'a&b=c', limit: 5, more: undefined })).toBe('api/v1/areas/finance/people?after=a%26b%3Dc&limit=5')
    expect(addressOf('settings.get_change', { area: 'finance', number: 12 })).toBe('api/v1/areas/finance/settings/changes/12')
  })
  test('a value that is missing, empty or a way through the folders is a mistake of the page', () => {
    for (const area of [undefined, '', '.', '..']) expect(() => addressOf('area.get', { area })).toThrow(TypeError)
    for (const number of [Number.NaN, 1.5, Infinity]) expect(() => addressOf('settings.get_change', { area: 'finance', number })).toThrow(TypeError)
  })
})

describe('an answer', () => {
  test('comes with its build, from below the path of the Runtime, and with the cookie of this host only', async () => {
    const { client, heard, sent } = clientWith(() => Response.json({ id: 'p1' }, { headers: { 'x-runtime-build': 'b1' } }))
    expect(await client('me.get')).toMatchObject({ id: 'p1' })
    expect(sent[0]).toMatchObject({ url: `${BASE}api/v1/me`, init: { method: 'GET', credentials: 'same-origin', redirect: 'manual', cache: 'no-store' } })
    expect(heard).toEqual([{ reached: true, signedOut: false, build: 'b1' }])
  })
  test('204 is null', async () => {
    const { client } = clientWith(() => new Response(null, { status: 204 }))
    expect(await client('sign_in.end')).toBeNull()
  })
  test('a file goes out as it is, with the type of its route, and a refusal of it says its reason', async () => {
    const { client, sent } = clientWith(() => Response.json({ error: { code: 'bad_request', message: 'No.', reason: 'unknown_key', requestId: 'r-1' } }, { status: 400 }))
    const body = new Blob(['some bytes'], { type: 'text/plain' })
    expect(await errorOf(client('releases.install', { params: { area: 'finance' }, body }))).toMatchObject({ code: 'bad_request', reason: 'unknown_key', fields: [] })
    expect(sent[0]!.init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/gzip' } })
    expect(sent[0]!.init.body).toBe(body)
  })
  test('a refusal has its code, its fields and its number; only 401 says that nobody is signed in', async () => {
    for (const [status, code] of [[404, 'not_found'], [401, 'not_signed_in'], [409, 'conflict'], [500, 'internal']] as const) {
      const { client, heard } = clientWith(() => refused(status, code))
      const error = await errorOf(client('me.get'))
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status, code, requestId: 'r-1', fields: [{ field: 'name', message: 'is missing' }] })
      expect(heard).toEqual([{ reached: true, signedOut: status === 401, build: 'b1' }])
    }
  })
})

describe('no answer of the Runtime', () => {
  const ways: Record<string, () => Response | Promise<Response>> = {
    'the network is away': () => Promise.reject(new TypeError('Failed to fetch')),
    'a proxy says 502 with a page': () => new Response('<html>Bad gateway</html>', { status: 502 }),
    'a proxy says 502 with JSON of its own': () => Response.json({ message: 'bad gateway' }, { status: 502 }),
    'something else answers 200 with a page': () => new Response('<html>Sign in to the Wi-Fi</html>'),
    'something else answers 200 with nothing': () => new Response(''),
    'the answer breaks off in the middle': () => new Response('{"id": "p'),
    'the Runtime has no database now': () => refused(503, 'unavailable'),
  }
  for (const [way, answer] of Object.entries(ways)) {
    test(way, async () => {
      const { client, heard } = clientWith(answer)
      const error = await errorOf(client('me.get'))
      expect(error).toBeInstanceOf(Unreachable)
      expect((error as Unreachable).mayHaveHappened).toBe(false)
      expect(heard).toEqual([{ reached: false, signedOut: false, build: null }])
    })
  }
  test.each([
    ['a page with 200', () => page(200)], ['a page with 401', () => page(401)], ['a page with 403', () => page(403)], ['a page with 404', () => page(404)], ['a page with 407', () => page(407)],
    ['the way to another address', () => Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, status: { value: 0 }, ok: { value: false } })],
  ])('something in between answers in its place, and the page knows that: %s', async (_, answer) => {
    const between = [{ reached: false, signedOut: false, build: null, isBetween: true }]
    const { client, heard } = clientWith(answer)
    expect(await errorOf(client('sign_in.end'))).toMatchObject({ name: 'Unreachable', mayHaveHappened: true })
    expect(heard).toStrictEqual(between)
    const told: Heard[] = []
    const others = { base: BASE, fetch: async () => answer(), onAnswer: (one: Heard) => void told.push(one) }
    const params = { area: 'finance', conversation: 'c1' }
    expect(await errorOf(createOpenStream(others)('conversations.events', { params }, { signal: new AbortController().signal }))).toBeInstanceOf(Unreachable)
    expect(await errorOf(createFetchFile(others)('conversations.sheet_file', { params: { ...params, sheet: 1, version: 1 }, query: { as: 'xlsx' } }))).toBeInstanceOf(Unreachable)
    expect(told).toStrictEqual([...between, ...between])
  })
  test('with 5xx what stands in front says itself that the Runtime is away: there is nothing for the person to do', async () => {
    for (const status of [500, 502, 503, 504]) {
      const { client, heard } = clientWith(() => page(status))
      expect(await errorOf(client('me.get'))).toBeInstanceOf(Unreachable)
      expect(heard).toStrictEqual([{ reached: false, signedOut: false, build: null }])
    }
  })
  test('a proxy that takes no request as large as this has passed nothing on: that is a no, and it says nothing about the Runtime', async () => {
    for (const answer of [() => new Response('<html>413 Request Entity Too Large</html>', { status: 413 }), () => new Response('', { status: 413 }), () => Response.json({ message: 'Request Too Long' }, { status: 413 })]) {
      const { client, heard } = clientWith(answer)
      const error = await errorOf(client('releases.install', { params: { area: 'finance' }, body: new Blob(['x']) }))
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status: 413, code: 'too_large_on_the_way', requestId: null, fields: [] })
      expect(heard).toEqual([])
    }
    // the Runtime has a limit of its own, and says it itself
    const { client, heard } = clientWith(() => refused(413, 'too_large'))
    expect(await errorOf(client('me.get'))).toMatchObject({ code: 'too_large', requestId: 'r-1' })
    expect(heard).toEqual([{ reached: true, signedOut: false, build: 'b1' }])
  })
  test.each([['index_away', 'Qdrant is away.'], ['system_away', 'Confluence does not answer.'], ['check_away', 'The company wants "Export control" to look at this first.'], ['names_not_possible', 'Nobody could look.'], ['not_looked_at', 'Nobody could look.'], ['no_changes', 'The database takes no changes now.'], ['studio_away', 'Studio does not answer.'], ['key_missing', 'A key is missing.'], ['not_known_to_this_page', 'Something of its own.']])('whatever is away behind the Runtime (%s), its answer is not lost: the Runtime is there and says what it is', async (reason, message) => {
    const { client, heard } = clientWith(() => Response.json({ error: { code: 'unavailable', reason, message, requestId: 'r-1' } }, { status: 503, headers: { 'x-runtime-build': 'b1' } }))
    const error = await errorOf(client('me.get'))
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ code: 'unavailable', reason, message })
    expect(heard).toEqual([{ reached: true, signedOut: false, build: 'b1' }])
    // the same for a file
    const file = createFetchFile({ base: BASE, fetch: async () => Response.json({ error: { code: 'unavailable', reason, message, requestId: 'r-1' } }, { status: 503 }) })
    expect(await errorOf(file('conversations.sheet_file', { params: { area: 'finance', conversation: 'c1', sheet: 1, version: 1 }, query: { as: 'pdf' } }))).toMatchObject({ code: 'unavailable', reason, message })
  })
  test('without a reason it is the Runtime itself that is away, or its database', async () => {
    const answer = () => Response.json({ error: { code: 'unavailable', message: 'The Runtime cannot reach its database.', requestId: 'r-1' } }, { status: 503 })
    expect(await errorOf(clientWith(answer).client('me.get'))).toBeInstanceOf(Unreachable)
    expect(await errorOf(createFetchFile({ base: BASE, fetch: async () => answer() })('conversations.sheet_file', { params: { area: 'finance', conversation: 'c1', sheet: 1, version: 1 }, query: { as: 'pdf' } }))).toBeInstanceOf(Unreachable)
  })
  test('after a change, nobody knows whether it was done', async () => {
    const { client } = clientWith(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(await errorOf(client('sign_in.end'))).toMatchObject({ name: 'Unreachable', mayHaveHappened: true })
  })
  const never = (_: string, { signal }: RequestInit) => new Promise<Response>((_, fail) => signal!.addEventListener('abort', () => fail(signal!.reason)))
  test('a Runtime that says nothing for too long', async () => {
    const { client, heard } = clientWith(never, 20)
    expect(await errorOf(client('me.get'))).toBeInstanceOf(Unreachable)
    expect(heard).toHaveLength(1)
  })
  test('a page that gave up says nothing about the Runtime', async () => {
    const { client, heard } = clientWith(never)
    const leaves = new AbortController()
    const asked = errorOf(client('me.get', undefined, { signal: leaves.signal }))
    leaves.abort()
    expect(await asked).toMatchObject({ name: 'AbortError' })
    expect(heard).toEqual([])
  })
})

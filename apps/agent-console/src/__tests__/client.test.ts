import { describe, expect, test } from 'bun:test'
import { addressOf, ApiError, createClient, Unreachable, type ClientOptions } from '../api/client.ts'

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
    expect(sent[0]).toMatchObject({ url: `${BASE}api/v1/me`, init: { method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store' } })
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
  test.each([['index_away', 'Qdrant is away.'], ['system_away', 'Confluence does not answer.'], ['check_away', 'The company wants "Export control" to look at this first.'], ['names_not_possible', 'Nobody could look.'], ['not_looked_at', 'Nobody could look.']])('a system of the company that is away (%s) is no lost answer: the Runtime is there and says which one it is', async (reason, message) => {
    const { client, heard } = clientWith(() => Response.json({ error: { code: 'unavailable', reason, message, requestId: 'r-1' } }, { status: 503, headers: { 'x-runtime-build': 'b1' } }))
    const error = await errorOf(client('me.get'))
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ code: 'unavailable', reason, message })
    expect(heard).toEqual([{ reached: true, signedOut: false, build: 'b1' }])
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

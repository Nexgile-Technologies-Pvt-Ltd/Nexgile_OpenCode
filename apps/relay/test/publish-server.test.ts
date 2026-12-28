/** What the relay asks a Confluence of the network that approved specs are published to, with a made-up one: only in the one space of its file. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { PublishConfig } from '../src/config.ts'
import { GitFailure } from '../src/git/failure.ts'
import type { GitOrder } from '../src/git/server.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { networkOf } from '../src/network.ts'
import { spaceServer, type SpaceServer } from '../src/publish/server.ts'

const TOKEN = 'made-up-token-that-publishes'
interface Seen {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}
let seen: Seen[]
let answers: Record<string, () => Response>
let server: Bun.Server<undefined>
const json = (value: unknown, headers: Record<string, string> = {}) => Response.json(value, { headers })
const pageIn = (space: string, more: object = {}) => () => json({ id: '1', type: 'page', space: { key: space }, ...more })

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const path = `${url.pathname}${url.search}`.replace(/^\/wiki/, '')
      seen.push({ method: req.method, path, headers: Object.fromEntries(req.headers), body: await req.text() })
      return (answers[`${req.method} ${path}`] ?? answers[path])?.() ?? Response.json({ statusCode: 404, message: 'Not there.' }, { status: 404 })
    },
  })
})
afterAll(() => server.stop(true))
beforeEach(() => {
  seen = []
  answers = {
    '/rest/api/user/current': () => json({ type: 'known', username: 'svc-relay', displayName: 'Relay', userKey: 'ff80' }),
    '/rest/api/space/SPECS?expand=homepage': () => json({ id: 98, key: 'SPECS', name: 'Approved specs', type: 'global', homepage: { id: '100', title: 'Home', body: {} }, creator: { username: 'ada' }, _links: { webui: '/display/SPECS', self: 'x' } }),
    '/rest/api/content/100?expand=space': pageIn('SPECS'),
    '/rest/api/content/200?expand=space': pageIn('HR'),
    '/rest/api/content/300?expand=space': () => json({ id: '300', type: 'attachment', space: { key: 'SPECS' } }),
    'POST /rest/api/content': () => json({ id: '101' }),
  }
})

const never = new AbortController().signal
const of = (over: Partial<PublishConfig> = {}, hosts = [`127.0.0.1:${server.port}`], now?: () => number, sources: string[] = []): SpaceServer =>
  spaceServer({ ref: 'specs', name: 'Wiki of the plant', address: `http://127.0.0.1:${server.port}/wiki`, space: 'SPECS', token: TOKEN, ...over }, sources, networkOf(hosts.map((h) => hostEntryOf(h)!)), now)
async function asked(one: SpaceServer, method: GitOrder['method'], path: string, body: unknown = null, headers: Record<string, string> = {}) {
  const sent = body === null ? null : body instanceof Uint8Array ? body : new TextEncoder().encode(JSON.stringify(body))
  const res = await one.request({ do: 'git', id: crypto.randomUUID(), source: 'specs', method, path, headers: { authorization: 'Bearer intruder', cookie: 'a=b', ...headers }, body: null }, sent, never)
  return { status: res.status, headers: res.headers, text: await new Response(res.body).text() }
}
async function failed(once: Promise<unknown>): Promise<string> {
  const err = await once.then(() => null, (e: unknown) => e)
  if (!(err instanceof GitFailure)) throw new Error(`no failure: ${String(err)}`)
  return err.word
}
const paths = () => seen.map((s) => `${s.method} ${s.path}`)
const storage = (value: string) => ({ storage: { value, representation: 'storage' } })
const fresh = (over: object = {}) => ({ type: 'page', title: 'Pay by card', space: { key: 'SPECS' }, ancestors: [{ id: '100' }], body: storage('<p>x</p>'), ...over })
const changed = (id: string) => ({ id, type: 'page', title: 'Pay by card', body: storage('<p>y</p>'), version: { number: 2, message: 'Nexgile' } })

describe('a question', () => {
  test('of the space is told with what is needed of it, with the token of the file', async () => {
    const got = await asked(of(), 'GET', '/rest/api/space/SPECS?expand=homepage')
    expect(JSON.parse(got.text)).toEqual({ id: 98, key: 'SPECS', name: 'Approved specs', homepage: { id: '100' }, _links: { webui: '/display/SPECS' } })
    expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, accept: 'application/json' })
    expect(seen[0]!.headers.cookie).toBeUndefined()
  })

  test('of the account tells whether Confluence let it in, and no name', async () => {
    expect((await asked(of(), 'GET', '/rest/api/user/current')).text).toBe('{"type":"known"}')
  })

  test('about another space is refused without a call', async () => {
    for (const path of ['/rest/api/space/HR?expand=homepage', '/rest/api/content?spaceKey=HR&title=Salaries&type=page&limit=1']) expect([path, await failed(asked(of(), 'GET', path))]).toEqual([path, 'space_not_listed'])
    expect(seen).toEqual([])
  })

  test('of a page looks up its space first, and once a minute', async () => {
    answers['/rest/api/content/100?expand=version%2Cbody.storage'] = () => json({ id: '100', version: { number: 3 } }, { 'set-cookie': 'JSESSIONID=1', 'x-ausername': 'svc-relay' })
    let clock = 1
    const one = of({}, undefined, () => clock)
    const got = await asked(one, 'GET', '/rest/api/content/100?expand=version%2Cbody.storage')
    expect(got).toEqual({ status: 200, headers: { 'content-type': expect.stringContaining('application/json') }, text: '{"id":"100","version":{"number":3}}' })
    await asked(one, 'GET', '/rest/api/content/100?expand=version%2Cbody.storage')
    expect(paths()).toEqual(['GET /rest/api/content/100?expand=space', 'GET /rest/api/content/100?expand=version%2Cbody.storage', 'GET /rest/api/content/100?expand=version%2Cbody.storage'])
    // it was moved to another space
    answers['/rest/api/content/100?expand=space'] = pageIn('HR')
    clock += 61_000
    expect((await asked(one, 'GET', '/rest/api/content/100?expand=version%2Cbody.storage')).status).toBe(404)
  })

  test('of a page elsewhere, or of something that is no page, is answered as if it was not there', async () => {
    for (const page of ['200', '300', '999']) expect([page, (await asked(of(), 'GET', `/rest/api/content/${page}?expand=version%2Cbody.storage`)).status]).toEqual([page, 404])
    expect(paths().every((path) => path.endsWith('?expand=space'))).toBeTrue()
  })
})

describe('a change', () => {
  test('a page is made in the space, below a page of the space', async () => {
    expect(await asked(of(), 'POST', '/rest/api/content', fresh())).toMatchObject({ status: 200, text: '{"id":"101"}' })
    expect(paths()).toEqual(['GET /rest/api/content/100?expand=space', 'POST /rest/api/content'])
    expect(seen[1]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'x-atlassian-token': 'nocheck' })
    expect(JSON.parse(seen[1]!.body)).toEqual(fresh())
    // the key of a space in other letters is the same space
    expect((await asked(of({ space: 'specs' }), 'POST', '/rest/api/content', fresh())).status).toBe(200)
  })

  test('nowhere else: not in another space, and not below a page of one', async () => {
    expect(await failed(asked(of(), 'POST', '/rest/api/content', fresh({ space: { key: 'HR' } })))).toBe('space_not_listed')
    expect((await asked(of(), 'POST', '/rest/api/content', fresh({ ancestors: [{ id: '200' }] }))).status).toBe(404)
    expect((await asked(of(), 'PUT', '/rest/api/content/200', changed('200'))).status).toBe(404)
    expect(seen.every((s) => s.method === 'GET')).toBeTrue()
  })

  test('a page gets another text and a picture, which is packed again', async () => {
    answers['PUT /rest/api/content/100'] = () => json({ id: '100', version: { number: 2 } })
    answers['POST /rest/api/content/100/child/attachment'] = () => json({ results: [{ id: 'att7' }] })
    const one = of()
    expect((await asked(one, 'PUT', '/rest/api/content/100', changed('100'))).status).toBe(200)
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'plan.png')
    form.set('minorEdit', 'true')
    const packed = new Response(form)
    const type = packed.headers.get('content-type')!
    expect((await asked(one, 'POST', '/rest/api/content/100/child/attachment', await packed.bytes(), { 'content-type': type })).text).toBe('{"results":[{"id":"att7"}]}')
    const sent = seen.at(-1)!
    expect(sent.headers['content-type']).toStartWith('multipart/form-data; boundary=')
    expect(sent.headers['content-type']).not.toBe(type)
    expect(sent.body).toContain('filename="plan.png"')
    // anything else in the place of a picture
    expect(await failed(asked(one, 'POST', '/rest/api/content/100/child/attachment', new TextEncoder().encode('x'), { 'content-type': 'text/plain' }))).toBe('request_not_allowed')
  })

  test('that Nexgile never asks for is refused before Confluence is called', async () => {
    for (const [method, path] of [['DELETE', '/rest/api/content/100'], ['GET', '/rest/api/search?cql=type=page'], ['GET', '/rest/api/space'], ['GET', '/rest/api/content/100/restriction'], ['GET', '/admin/console.action']] as const) expect([path, await failed(asked(of(), method as GitOrder['method'], path))]).toEqual([path, 'request_not_allowed'])
    expect(seen).toEqual([])
  })
})

describe('the token', () => {
  test('never comes back in an answer', async () => {
    answers['/rest/api/content/100?expand=version'] = () => json({ id: '100', note: `The token is ${TOKEN}` })
    const res = await of().request({ do: 'git', id: crypto.randomUUID(), source: 'specs', method: 'GET', path: '/rest/api/content/100?expand=version', headers: {}, body: null }, null, never)
    const text = new Uint8Array(await new Response(res.body).arrayBuffer())
    expect(() => { res.search.pass(text); res.search.rest() }).toThrow()
  })

  test('is refused by name when Confluence does not take it, or the file has none', async () => {
    answers['/rest/api/user/current'] = () => new Response('', { status: 401 })
    expect(await failed(asked(of(), 'GET', '/rest/api/user/current'))).toBe('credential_refused')
    expect(await failed(asked(of({ token: { env: 'THERE_IS_NO_SUCH_NAME' } }), 'GET', '/rest/api/user/current'))).toBe('credential_refused')
  })
})

describe('how it is', () => {
  test('what Nexgile is told: the address, the space, and which sources of the file read it too', () => {
    const told = { ref: 'specs', kind: 'confluence', name: 'Wiki of the plant', address: `http://127.0.0.1:${server.port}/wiki`, space: 'SPECS' } as const
    expect(of({ address: `http://127.0.0.1:${server.port}/wiki/` }).told).toEqual(told)
    expect(of({}, undefined, undefined, ['handbook']).told).toEqual({ ...told, sources: ['handbook'] })
  })

  test('a Confluence that knows the account and shows it the space is good, and anything else has its word', async () => {
    expect(await of().check(never)).toBeNull()
    for (const [answer, word] of [
      [() => new Response('', { status: 401 }), 'credential_refused'],
      [() => new Response('', { status: 403 }), 'credential_refused'],
      [() => json({ type: 'anonymous' }), 'credential_refused'],
      [() => new Response('', { status: 503 }), 'unreachable'],
      [() => new Response('<html>Welcome</html>'), 'not_confluence'],
      [() => new Response('', { status: 302, headers: { location: '/login.action' } }), 'not_confluence'],
    ] as const) {
      answers['/rest/api/user/current'] = answer
      expect(await of().check(never)).toBe(word)
    }
    answers['/rest/api/user/current'] = () => json({ type: 'known' })
    expect(await of({ space: 'GONE' }).check(never)).toBe('places_closed')
    expect(await of({}, ['elsewhere.test']).check(never)).toBe('host_not_listed')
    expect(await of({ address: 'http://127.0.0.1:1' }, ['127.0.0.1:1']).check(never)).toBe('unreachable')
  })

  test('whether it may make pages is asked with a page that Confluence never makes', async () => {
    answers['POST /rest/api/content'] = () => new Response('{}', { status: 400 })
    expect(await of().writes(never)).toBeTrue()
    expect(JSON.parse(seen[0]!.body)).toEqual({ type: 'page', space: { key: 'SPECS' } })
    answers['POST /rest/api/content'] = () => new Response('{}', { status: 403 })
    expect(await of().writes(never)).toBeFalse()
  })
})

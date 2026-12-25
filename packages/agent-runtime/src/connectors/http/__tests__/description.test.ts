/** Where a system describes itself, fetched for the watch with the connection of the calls. */
import { afterEach, describe, expect, test } from 'bun:test'
import { httpSettingsProblem, type HttpSettings } from '../index.ts'
import { closedPort, connected, openWire, type WireServer } from './world.ts'

const open: WireServer[] = []
const wire = async (...args: Parameters<typeof openWire>): Promise<WireServer> => { const server = await openWire(...args); open.push(server); return server }
afterEach(async () => { for (const server of open.splice(0)) await server.close() })

const OPENAPI = '{"openapi":"3.1.0","info":{"title":"Größen"}}'
const answer = (body: string, head = 'HTTP/1.1 200 OK\r\ncontent-type: application/json'): string => `${head}\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
const ask = (settings: Partial<HttpSettings> & { url: string }, secret: string | null = null, signal?: AbortSignal) => connected(settings, secret).connector.description('finance', 'ledger', signal)

describe('the place of the description', () => {
  test('is a path behind the address, asked for with the sign-in of the connection', async () => {
    const { url, seen } = await wire(() => answer(OPENAPI))
    expect(await ask({ url: `${url}/api/`, sign_in: { header: 'X-Api-Key' }, openapi: '/openapi.json?format=json' }, 'key-1')).toEqual({ ok: true, text: OPENAPI, path: '/api/' })
    expect(seen).toMatchObject([{ line: 'GET /api/openapi.json?format=json HTTP/1.1', headers: { 'x-api-key': 'key-1' } }])
  })
  test('or a full address, which never gets the secret', async () => {
    const [own, other] = [await wire(() => answer('{}')), await wire(() => answer(OPENAPI))]
    expect(await ask({ url: own.url, sign_in: 'bearer', openapi: `${other.url}/docs/openapi.yaml` }, 'key-1')).toEqual({ ok: true, text: OPENAPI, path: '/' })
    expect(own.seen).toEqual([])
    expect(other.seen).toHaveLength(1)
    expect(JSON.stringify(other.seen)).not.toContain('key-1')
  })
  test('where each person signs in, is only an address that needs no sign-in', async () => {
    const { url, seen } = await wire(() => answer(OPENAPI))
    const sign_in = { person: { authorize_url: `${url}/authorize`, token_url: `${url}/token`, client_id: 'agents' } }
    expect(await ask({ url: 'http://127.0.0.1:1/api', sign_in, openapi: `${url}/openapi.json` })).toEqual({ ok: true, text: OPENAPI, path: '/api' })
    expect(seen).toMatchObject([{ line: 'GET /openapi.json HTTP/1.1' }])
    expect(httpSettingsProblem({ url, sign_in, openapi: '/openapi.json' })).toBe('"openapi": Behind the sign-in of each person, the Runtime cannot read this by itself. Write a full address that needs no sign-in, or leave it out.')
  })
  test('has to be written so that it can be asked', () => {
    const problem = (openapi: string) => httpSettingsProblem({ url: 'https://ledger.example.com', sign_in: 'none', openapi })
    for (const right of ['/openapi.json', '/docs?format=json', 'https://docs.example.com/openapi.yaml', 'http://127.0.0.1:4000/x']) expect(problem(right)).toBeNull()
    for (const wrong of ['openapi.json', '/open api', 'ftp://x.test/a', 'https://name:password@x.test/a']) expect(problem(wrong)).toMatch(/^"openapi": /)
    expect(problem('http://docs.example.com/openapi.json')).toBe('"openapi": This address is not encrypted. Write "https:", or "tls: off" when everybody on the way may read along.')
  })
})

describe('a description that does not come is no change of the system', () => {
  test('nobody wrote where it is, or there is no such connection', async () => {
    expect(await ask({ url: 'http://127.0.0.1:1' })).toEqual({ ok: false, code: 'no_description', message: 'The settings of the connection "ledger" do not say where the system describes itself ("openapi").' })
    expect(await connected({ url: 'http://127.0.0.1:1' }).connector.description('sales', 'ledger')).toMatchObject({ ok: false, code: 'no_connection' })
  })
  test('the system refuses it, sends it to another place, or is away', async () => {
    const refuses = await wire(() => answer('{"message":"The key key-1 is over."}', 'HTTP/1.1 403 Forbidden'))
    const refused = await ask({ url: refuses.url, sign_in: 'bearer', openapi: '/x' }, 'key-1')
    expect(refused).toMatchObject({ ok: false, code: 'not_allowed' })
    expect(JSON.stringify(refused)).not.toContain('key-1')
    const moves = await wire(() => answer('', 'HTTP/1.1 302 Found\r\nlocation: https://login.example.com/'))
    expect(await ask({ url: moves.url, openapi: '/x' })).toMatchObject({ ok: false, code: 'redirected' })
    expect(await ask({ url: `http://127.0.0.1:${await closedPort()}`, openapi: '/x' })).toMatchObject({ ok: false, code: 'not_reachable' })
  })
  test('the sign-in is refused, and its answer repeats the secret', async () => {
    const { url } = await wire(() => answer('{"error":"invalid_client","error_description":"The secret made-up-secret is wrong."}', 'HTTP/1.1 400 Bad Request'))
    const refused = await ask({ url, sign_in: { oauth: { token_url: `${url}/token`, client_id: 'agents' } }, openapi: '/x' }, 'made-up-secret')
    expect(refused).toMatchObject({ ok: false })
    expect(JSON.stringify(refused)).not.toContain('made-up-secret')
  })
  test('it is larger than any description', async () => {
    const [large, tooLarge] = [await wire(() => answer(' '.repeat(12_000_000))), await wire(() => answer(' '.repeat(50_000_001)))]
    expect(await ask({ url: large.url, openapi: '/x' })).toMatchObject({ ok: true })
    expect(await ask({ url: tooLarge.url, openapi: '/x' })).toMatchObject({ ok: false, code: 'too_large' })
  })
  test('the program ends', async () => {
    expect(await ask({ url: 'http://127.0.0.1:1', openapi: '/x' }, null, AbortSignal.abort())).toMatchObject({ ok: false, code: 'canceled' })
    const slow = await wire(() => new Promise(() => {}))
    const over = new AbortController()
    setTimeout(() => over.abort(), 20)
    expect(await ask({ url: slow.url, openapi: '/x' }, null, over.signal)).toMatchObject({ ok: false, code: 'canceled' })
  })
})

test('waits behind the gate of the calls', async () => {
  let atOnce = 0
  let most = 0
  const { url } = await wire(async () => {
    most = Math.max(most, ++atOnce)
    await Bun.sleep(5)
    atOnce--
    return answer(OPENAPI)
  })
  const { connector } = connected({ url, at_once: 1, openapi: '/x' })
  const all = await Promise.all(Array.from({ length: 4 }, () => connector.description('finance', 'ledger')))
  expect(all.every(({ ok }) => ok)).toBe(true)
  expect(most).toBe(1)
})

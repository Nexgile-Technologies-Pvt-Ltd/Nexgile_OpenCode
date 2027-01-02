/** Requests to models that are counted on their way (CTL-1): what the proxy asks before one leaves, what it reads of the answer, and that neither changes a byte. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { UsedTokens } from '../../spending/measure.ts'
import { CredentialRefused } from '../token-sources.ts'
import { startKeyProxy, type AskedRequest, type GrantCredential, type KeyProxy, type SpendPass } from '../proxy.ts'

const sse = (...events: object[]) => events.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
const WHOLE = sse(
  { type: 'message_start', message: { usage: { input_tokens: 25, cache_read_input_tokens: 1_000, output_tokens: 1 } } },
  { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x'.repeat(400) } },
  { type: 'message_delta', usage: { output_tokens: 90 } },
  { type: 'message_stop' },
)

let upstream: ReturnType<typeof Bun.serve>
let host: string
let proxy: KeyProxy
let asked: AskedRequest[]
let done: Array<UsedTokens | null>
let next: (request: AskedRequest, signal: AbortSignal) => Promise<SpendPass>
const seen: Array<{ headers: Headers; path: string }> = []
/** `/v1/open` keeps its last words until this. */
let lastWords = Promise.withResolvers<void>()

beforeAll(async () => {
  upstream = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      seen.push({ headers: request.headers, path: pathname })
      await request.arrayBuffer()
      const stream = (chunks: string[], end: (controller: ReadableStreamDefaultController<Uint8Array>) => void) =>
        new Response(new ReadableStream<Uint8Array>({
          async start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(new TextEncoder().encode(chunk))
              await Bun.sleep(5)
            }
            end(controller)
          },
        }), { headers: { 'content-type': 'text/event-stream' } })
      switch (pathname) {
        case '/v1/messages': return stream(WHOLE, (controller) => controller.close())
        case '/v1/stuck': return stream(WHOLE.slice(0, 2), () => {})
        case '/v1/open': return stream(WHOLE.slice(0, -1), (controller) => void lastWords.promise.then(() => controller.enqueue(new TextEncoder().encode(WHOLE.at(-1)))))
        case '/v1/broken': return stream(WHOLE.slice(0, 2), (controller) => controller.error(new Error('gone')))
        case '/v1/zip': return new Response(Bun.gzipSync(new TextEncoder().encode(JSON.stringify({ usage: { prompt_tokens: 7, completion_tokens: 3 } }))), { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } })
        case '/v1/busy': return Response.json({ usage: { prompt_tokens: 7, completion_tokens: 3 } }, { status: 529 })
        case '/v1/empty': return new Response(null, { status: 204 })
        default: return Response.json({ data: [] })
      }
    },
  })
  host = `127.0.0.1:${upstream.port}`
  proxy = await startKeyProxy({ peerEnviron: false, spending: (request, signal) => (asked.push(request), next(request, signal)) })
})
afterAll(async () => {
  await proxy.stop()
  await upstream.stop(true)
})
beforeEach(() => {
  asked = []; done = []; seen.length = 0; lastWords = Promise.withResolvers()
  next = async () => ({ state: 'go', sent: { input: 40, cacheRead: 0, cacheWrite: 0 }, done: (used) => done.push(used) })
})

const grant = (credential: GrantCredential = { kind: 'key', load: async () => 'real-key' }) => proxy.grant({ sessionId: 'chat-1', connectionSlug: 'org-models', targets: new Map([[host, { origin: `http://${host}`, paths: ['/v1'] }]]), credential })
const send = (path: string, { of = grant(), ...init }: RequestInit & { of?: ReturnType<typeof grant> } = {}) =>
  fetch(`${of.baseUrl}/${host}${path}`, { method: 'POST', body: '{"model":"m"}', ...init, headers: { 'x-api-key': of.token, ...(init.headers as Record<string, string>) } })
const over = async () => { for (let n = 0; n < 200 && done.length === 0; n++) await Bun.sleep(5) }

describe('a request that is counted', () => {
  it('says whose it is, and the answer arrives as it was, read on its way', async () => {
    const answer = await send('/v1/messages?beta=true', { headers: { 'content-encoding': 'identity' } })
    expect(await answer.text()).toBe(WHOLE.join(''))
    expect({ ...asked[0], body: Buffer.from(asked[0]!.body!).toString() }).toEqual({ sessionId: 'chat-1', connectionSlug: 'org-models', method: 'POST', path: '/v1/messages', body: '{"model":"m"}', encoding: 'identity' })
    expect(done).toEqual([{ input: 25, output: 90, cacheRead: 1_000, cacheWrite: 0 }])
  })

  it('is counted when its last words arrive, and not when the connection closes: an engine reports its use in that moment (#2305)', async () => {
    const stop = new AbortController()
    const reader = (await send('/v1/open', { signal: stop.signal })).body!.getReader()
    let text = ''
    const until = async (words: string) => { while (!text.includes(words)) text += new TextDecoder().decode((await reader.read()).value) }
    await until('message_delta')
    expect(done).toEqual([])
    lastWords.resolve()
    await until('message_stop')
    expect(done).toEqual([{ input: 25, output: 90, cacheRead: 1_000, cacheWrite: 0 }])
    stop.abort()
    await reader.read().catch(() => {})
    expect(done).toHaveLength(1)
  })

  it('also where the provider packs its answer', async () => {
    expect(await (await send('/v1/zip')).json()).toEqual({ usage: { prompt_tokens: 7, completion_tokens: 3 } })
    expect(done).toEqual([expect.objectContaining({ input: 7, output: 3 })])
  })

  it('that the client breaks off counts what came until then', async () => {
    const stop = new AbortController()
    const answer = await send('/v1/stuck', { signal: stop.signal })
    const reader = answer.body!.getReader()
    let text = ''
    while (!text.includes('xxxx')) text += new TextDecoder().decode((await reader.read()).value)
    stop.abort()
    await reader.read().catch(() => {})
    await over()
    expect(done).toHaveLength(1)
    expect(done[0]!.input).toBe(25)
    expect(done[0]!.cacheRead).toBe(1_000)
    expect(done[0]!.output).toBeGreaterThan(80)
  })

  it('that the provider breaks off counts too, once', async () => {
    await (await send('/v1/broken')).text().catch(() => {})
    await over()
    expect(done).toHaveLength(1)
    expect(done[0]!.output).toBeGreaterThan(80)
  })

  it('an error of the provider costs nothing, an answer without a body what was sent', async () => {
    expect((await send('/v1/busy')).status).toBe(529)
    expect((await send('/v1/empty')).status).toBe(204)
    expect(done).toEqual([null, { input: 40, output: 0, cacheRead: 0, cacheWrite: 0 }])
  })

  it('that never leaves costs nothing', async () => {
    expect((await send('/v1/messages', { of: grant({ kind: 'key', load: async () => null }) })).status).toBe(502)
    expect((await send('/v1/messages', { of: grant({ kind: 'bearer', load: async () => { throw new CredentialRefused('Sign in again.') } }) })).status).toBeGreaterThanOrEqual(400)
    const nowhere = proxy.grant({ sessionId: 'chat-1', targets: new Map([[host, { origin: 'http://127.0.0.1:1', paths: ['/v1'] }]]), loadKey: async () => 'k' })
    expect((await send('/v1/messages', { of: nowhere })).status).toBe(502)
    expect(done).toEqual([null, null, null])
  })

  it('without the token of its chat is asked about too', async () => {
    const of = grant()
    await (await fetch(`${of.baseUrl}/${host}/v1/messages`, { method: 'POST', body: '{"model":"m"}' })).text()
    expect([asked.length, done.length]).toEqual([1, 1])
  })
})

describe('the end of a budget', () => {
  it('the request does not leave, and the answer says why', async () => {
    next = async () => ({ state: 'refused', status: 403, message: 'The budget is used up.' })
    const answer = await send('/v1/messages')
    expect([answer.status, await answer.json()]).toEqual([403, { type: 'error', error: { type: 'key_proxy', code: 'budget_ended', message: 'The budget is used up.' } }])
    expect(seen).toEqual([])
  })

  it('nobody could be asked: 503, which a client tries again', async () => {
    next = async () => ({ state: 'refused', status: 503, message: 'Try again.' })
    expect((await send('/v1/messages')).status).toBe(503)
  })

  it('a client that goes away while it waits stops the question', async () => {
    let isStopped = false
    next = (_, signal) => new Promise((resolve) => signal.addEventListener('abort', () => { isStopped = true; resolve({ state: 'refused', status: 503, message: '' }) }))
    const stop = new AbortController()
    const waits = send('/v1/messages', { signal: stop.signal }).catch(() => null)
    while (asked.length === 0) await Bun.sleep(2)
    stop.abort()
    await waits
    for (let n = 0; n < 100 && !isStopped; n++) await Bun.sleep(5)
    expect(isStopped).toBe(true)
    expect(seen).toEqual([])
  })
})

describe('a connection without a key', () => {
  it('is counted as well: the token is taken away, and nothing put in its place', async () => {
    const of = grant({ kind: 'none' })
    await (await send('/v1/messages', { of })).text()
    await (await fetch(`${of.baseUrl}/${host}/v1/messages`, { method: 'POST', body: '{"model":"m"}', headers: { authorization: `Bearer ${of.token}` } })).text()
    expect(done).toHaveLength(2)
    for (const { headers } of seen) expect([headers.get('x-api-key'), headers.get('authorization')]).toEqual([null, null])
  })

  it('and a request without the token is refused, or it would count for nobody', async () => {
    const of = grant({ kind: 'none' })
    expect((await fetch(`${of.baseUrl}/${host}/v1/messages`, { method: 'POST', body: '{"model":"m"}' })).status).toBe(401)
    expect((await fetch(`${of.baseUrl}/${host}/v1/models`)).status).toBe(200)
  })
})

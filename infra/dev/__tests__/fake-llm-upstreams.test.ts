/**
 * WEB-11 step 3: the stack's fake model forwards a test's `scripted-<8 hex>` model to the test's
 * own model server and keeps a request log. Forwarding by model, streaming that passes through as
 * it is sent, an unknown model getting the fixed reply, the model list, the request log with keys
 * redacted and `after`, the refusals (bad id, an address off this machine, the fake model itself),
 * a dead upstream, the oldest upstream dropped past the limit, and the command line.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { startFakeLlmServer, type FakeLlmServer } from '../../../apps/electron/e2e/support/fake-llm-server.ts'
import { FAKE_LLM_MODEL, FAKE_LLM_REPLY, startStackFakeLlm, type StackFakeLlm } from '../fake-llm.ts'
import { MAX_UPSTREAMS, upstreamProblem, upstreamUrl, type LoggedRequest } from '../fake-llm-front.ts'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

async function stack(): Promise<StackFakeLlm> {
  const s = await startStackFakeLlm({ port: 0 })
  cleanups.push(() => s.close())
  return s
}

async function testServer(respond: Parameters<typeof startFakeLlmServer>[0]['respond'], reply = 'from the test server'): Promise<FakeLlmServer> {
  const s = await startFakeLlmServer({ reply, respond })
  cleanups.push(() => s.close())
  return s
}

const MODEL = 'scripted-0a1b2c3d'

async function register(s: StackFakeLlm, model: string, baseUrl: string): Promise<Response> {
  return fetch(`${s.origin}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl }) })
}

function chat(s: StackFakeLlm, model: string, stream: boolean, extraHeaders: Record<string, string> = {}): Promise<Response> {
  return fetch(`${s.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sk-test-secret-value', ...extraHeaders },
    body: JSON.stringify({ model, stream, messages: [{ role: 'user', content: 'hello there' }] }),
  })
}

/** The text of an OpenAI stream (`data:` lines with `choices[0].delta.content`). */
function streamText(sse: string): string {
  return sse.split('\n').filter(l => l.startsWith('data: ') && !l.includes('[DONE]')).map(l => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('')
}

async function logged(s: StackFakeLlm, after?: number): Promise<{ requests: LoggedRequest[]; lastSeq: number }> {
  const r = await fetch(`${s.origin}/_dev/requests${after ? `?after=${after}` : ''}`)
  expect(r.status).toBe(200)
  return r.json() as Promise<{ requests: LoggedRequest[]; lastSeq: number }>
}

describe('scripted upstreams', () => {
  it('forwards a request for a registered model to its server, unchanged, and answers with its reply', async () => {
    const s = await stack()
    const own = await testServer(() => ({ content: 'scripted answer' }), 'scripted plain answer')
    expect((await register(s, MODEL, own.baseUrl)).status).toBe(201)

    const plain = await chat(s, MODEL, false)
    expect(plain.status).toBe(200)
    expect((await plain.json() as any).choices[0].message.content).toBe('scripted plain answer')

    const streamed = await chat(s, MODEL, true)
    expect(streamed.headers.get('content-type')).toContain('text/event-stream')
    expect(streamText(await streamed.text())).toBe('scripted answer')

    // The test server saw the request as sent: same path, model, messages and headers
    const seen = own.requests.filter(r => r.method === 'POST')
    expect(seen).toHaveLength(2)
    expect(seen[1]!.url).toBe('/v1/chat/completions')
    expect(seen[1]!.body).toEqual({ model: MODEL, stream: true, messages: [{ role: 'user', content: 'hello there' }] })
    expect(seen[1]!.headers.authorization).toBe('Bearer sk-test-secret-value')
    // The fixed-reply server behind the front answered none of them
    expect(s.answered()).toBe(0)
  })

  it('passes a stream through as it is sent, not after it ends', async () => {
    const s = await stack()
    let release!: () => void
    const held = new Promise<void>(r => { release = r })
    const own = await testServer(() => ({ content: 'first part ', holdUntil: held }))
    await register(s, MODEL, own.baseUrl)
    const response = await chat(s, MODEL, true)
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    // The words arrive (one chunk per word) while the test server still holds the stream open
    while (!text.includes('"content":"part "')) {
      const { value, done } = await reader.read()
      if (done) throw new Error('the stream ended before its first words')
      text += decoder.decode(value)
    }
    expect(text).not.toContain('[DONE]')
    release()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
    expect(text).toContain('[DONE]')
    expect(streamText(text)).toBe('first part ')
  })

  it('gives every other model the fixed reply, with or without upstreams', async () => {
    const s = await stack()
    const before = await chat(s, FAKE_LLM_MODEL, false)
    expect((await before.json() as any).choices[0].message.content).toBe(FAKE_LLM_REPLY)
    const own = await testServer(() => ({ content: 'scripted' }))
    await register(s, MODEL, own.baseUrl)
    expect(streamText(await (await chat(s, 'scripted-ffffffff', true)).text())).toBe(FAKE_LLM_REPLY)
    expect(streamText(await (await chat(s, 'some-other-model', true)).text())).toBe(FAKE_LLM_REPLY)
    expect(own.requests).toHaveLength(0)
    expect(s.answered()).toBe(3)
  })

  it('lists registered models beside the fake model, and stops after DELETE', async () => {
    const s = await stack()
    const own = await testServer(() => ({ content: 'scripted' }))
    const ids = async () => ((await (await fetch(`${s.baseUrl}/models`)).json()) as { data: Array<{ id: string }> }).data.map(m => m.id)
    expect(await ids()).toEqual([FAKE_LLM_MODEL])
    await register(s, MODEL, own.baseUrl)
    expect(await ids()).toEqual([FAKE_LLM_MODEL, MODEL])
    expect(await (await fetch(`${s.origin}/_dev/upstreams`)).json()).toEqual({ upstreams: [{ model: MODEL, baseUrl: own.baseUrl }] })

    const removed = await fetch(`${s.origin}/_dev/upstreams/${MODEL}`, { method: 'DELETE' })
    expect(removed.status).toBe(204)
    expect(await ids()).toEqual([FAKE_LLM_MODEL])
    expect(streamText(await (await chat(s, MODEL, true)).text())).toBe(FAKE_LLM_REPLY)
    expect((await fetch(`${s.origin}/_dev/upstreams/${MODEL}`, { method: 'DELETE' })).status).toBe(404)
  })

  it('registering the same model again points it at the new server', async () => {
    const s = await stack()
    const first = await testServer(() => ({ content: 'first server' }))
    const second = await testServer(() => ({ content: 'second server' }))
    await register(s, MODEL, first.baseUrl)
    await register(s, MODEL, second.baseUrl)
    expect(streamText(await (await chat(s, MODEL, true)).text())).toBe('second server')
    expect(first.requests).toHaveLength(0)
  })

  it('answers 502 naming the model when its server is gone', async () => {
    const s = await stack()
    const own = await startFakeLlmServer({ reply: 'x' })
    const baseUrl = own.baseUrl
    await own.close()
    await register(s, MODEL, baseUrl)
    const r = await chat(s, MODEL, true)
    expect(r.status).toBe(502)
    const body = await r.json() as { error: { message: string; type: string } }
    expect(body.error.type).toBe('upstream_error')
    expect(body.error.message).toContain(`scripted upstream ${MODEL}`)
  })

  it('refuses a bad model id, an address off this machine, the fake model itself and extra fields', async () => {
    const s = await stack()
    const own = await testServer(() => undefined)
    const cases: Array<[unknown, string]> = [
      [{ model: 'fake-model', baseUrl: own.baseUrl }, 'scripted-'],
      [{ model: 'scripted-ABCDEF12', baseUrl: own.baseUrl }, 'scripted-'],
      [{ model: 'scripted-0a1b2c3', baseUrl: own.baseUrl }, 'scripted-'],
      [{ model: MODEL, baseUrl: 'http://example.com/v1' }, 'on this machine'],
      [{ model: MODEL, baseUrl: 'http://10.0.0.5:8080/v1' }, 'on this machine'],
      [{ model: MODEL, baseUrl: 'http://host.docker.internal:4120/v1' }, 'on this machine'],
      [{ model: MODEL, baseUrl: 'file:///etc/passwd' }, 'http:'],
      [{ model: MODEL, baseUrl: 'http://user:pw@127.0.0.1:9/v1' }, 'user name'],
      [{ model: MODEL, baseUrl: `${s.baseUrl}` }, 'the fake model itself'],
      [{ model: MODEL, baseUrl: own.baseUrl, extra: 1 }, 'unknown field'],
      [{ model: MODEL }, 'baseUrl'],
      [[MODEL], 'send {'],
    ]
    for (const [input, message] of cases) {
      const r = await fetch(`${s.origin}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
      expect(r.status).toBe(400)
      expect((await r.json() as { error: { message: string } }).error.message).toContain(message)
    }
    const notJson = await fetch(`${s.origin}/_dev/upstreams`, { method: 'POST', body: 'model=x' })
    expect(notJson.status).toBe(400)
    expect(await (await fetch(`${s.origin}/_dev/upstreams`)).json()).toEqual({ upstreams: [] })
    expect((await fetch(`${s.origin}/_dev/upstreams`, { method: 'PUT' })).status).toBe(405)
    expect((await fetch(`${s.origin}/_dev/nothing`)).status).toBe(404)
  })

  it(`keeps at most ${MAX_UPSTREAMS} upstreams, dropping the oldest`, async () => {
    const s = await stack()
    const own = await testServer(() => ({ content: 'kept' }))
    for (let i = 0; i <= MAX_UPSTREAMS; i++) await register(s, `scripted-${i.toString(16).padStart(8, '0')}`, own.baseUrl)
    const { upstreams } = await (await fetch(`${s.origin}/_dev/upstreams`)).json() as { upstreams: Array<{ model: string }> }
    expect(upstreams).toHaveLength(MAX_UPSTREAMS)
    expect(upstreams[0]!.model).toBe('scripted-00000001')
    expect(streamText(await (await chat(s, `scripted-${MAX_UPSTREAMS.toString(16).padStart(8, '0')}`, true)).text())).toBe('kept')
  })
})

describe('the request log', () => {
  it('records every request, newest last, with keys redacted, and forwarded ones marked', async () => {
    const s = await stack()
    const own = await testServer(() => ({ content: 'scripted' }))
    await register(s, MODEL, own.baseUrl)
    await (await chat(s, FAKE_LLM_MODEL, true, { 'x-api-key': 'another-secret' })).text()
    await (await chat(s, MODEL, false)).text()
    await (await fetch(`${s.baseUrl}/models`)).text()

    const { requests, lastSeq } = await logged(s)
    expect(requests.map(r => [r.seq, r.method, r.url, r.upstream])).toEqual([
      [1, 'POST', '/v1/chat/completions', undefined],
      [2, 'POST', '/v1/chat/completions', MODEL],
      [3, 'GET', '/v1/models', undefined],
    ])
    expect(lastSeq).toBe(3)
    expect(requests[0]!.body).toEqual({ model: FAKE_LLM_MODEL, stream: true, messages: [{ role: 'user', content: 'hello there' }] })
    expect(requests[0]!.headers.authorization).toBe('<redacted>')
    expect(requests[0]!.headers['x-api-key']).toBe('<redacted>')
    expect(JSON.stringify(requests)).not.toContain('secret')
    // The /_dev routes themselves are not logged
    expect(requests.some(r => r.url.startsWith('/_dev'))).toBe(false)
  })

  it('returns only newer entries with ?after, and DELETE empties it while the numbers go on', async () => {
    const s = await stack()
    await (await chat(s, FAKE_LLM_MODEL, false)).text()
    const first = await logged(s)
    await (await chat(s, 'another', false)).text()
    const newer = await logged(s, first.lastSeq)
    expect(newer.requests.map(r => (r.body as { model: string }).model)).toEqual(['another'])

    expect((await fetch(`${s.origin}/_dev/requests`, { method: 'DELETE' })).status).toBe(204)
    expect((await logged(s)).requests).toEqual([])
    await (await chat(s, FAKE_LLM_MODEL, false)).text()
    expect((await logged(s)).requests.map(r => r.seq)).toEqual([3])
    expect((await fetch(`${s.origin}/_dev/requests`, { method: 'POST' })).status).toBe(405)
  })
})

describe('upstream addresses', () => {
  it('maps the path after /v1 onto the upstream base, keeping the query', () => {
    expect(upstreamUrl('http://127.0.0.1:5000/v1', '/v1/chat/completions').toString()).toBe('http://127.0.0.1:5000/v1/chat/completions')
    expect(upstreamUrl('http://127.0.0.1:5000/v1/', '/v1/models?x=1').toString()).toBe('http://127.0.0.1:5000/v1/models?x=1')
    expect(upstreamUrl('http://127.0.0.1:5000/openai/v1', '/v1/responses').toString()).toBe('http://127.0.0.1:5000/openai/v1/responses')
    expect(upstreamUrl('http://localhost:5000', '/chat/completions').toString()).toBe('http://localhost:5000/chat/completions')
  })

  it('accepts loopback http and https addresses only', () => {
    expect(upstreamProblem({ model: MODEL, baseUrl: 'http://127.0.0.1:5000/v1' }, { port: 4120 })).toBeNull()
    expect(upstreamProblem({ model: MODEL, baseUrl: 'https://localhost:5000/v1' }, { port: 4120 })).toBeNull()
    expect(upstreamProblem({ model: MODEL, baseUrl: 'http://[::1]:5000/v1' }, { port: 4120 })).toBeNull()
    expect(upstreamProblem({ model: MODEL, baseUrl: 'http://127.0.0.1:4120/v1' }, { port: 4120 })).toContain('itself')
    expect(upstreamProblem({ model: MODEL, baseUrl: 'http://127.0.0.1:5000/v1?key=1' }, { port: 4120 })).toContain('query')
  })
})

describe('bun infra/dev/fake-llm.ts', () => {
  const SCRIPT = join(resolve(import.meta.dir, '..'), 'fake-llm.ts')

  it('serves the log and upstream routes on its port, and still refuses staging and production', async () => {
    const child = spawn(process.execPath, [SCRIPT, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NEXGILE_ENV: 'development' } })
    cleanups.push(() => { child.kill('SIGTERM') })
    const origin = await new Promise<string>((resolvePromise, reject) => {
      let out = ''
      child.stdout!.on('data', (d: Buffer) => {
        out += d.toString()
        const m = /listening on (http:\/\/127\.0\.0\.1:\d+)\/v1/.exec(out)
        if (m) resolvePromise(m[1]!)
      })
      child.on('exit', code => reject(new Error(`exited with ${code}: ${out}`)))
    })
    expect((await fetch(`${origin}/_dev/requests`)).status).toBe(200)
    expect((await fetch(`${origin}/_dev/upstreams`)).status).toBe(200)

    const refused = spawn(process.execPath, [SCRIPT, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NEXGILE_ENV: 'production' } })
    const code = await new Promise<number | null>(r => refused.on('exit', r))
    expect(code).toBe(1)
  })
})

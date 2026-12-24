/**
 * A request the provider makes wait is told to the host. The last test runs a real request through the
 * Pi SDK's own provider adapter, so a changed retry rule in the SDK is seen here.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai'
import { buildCustomEndpointModelDef } from './custom-endpoint-models.ts'
import { askedWaitMs, createProviderWaitExtension, type ProviderWaitEvent } from './provider-wait.ts'
import { NEXGILE_PI_RETRY_SETTINGS } from './session-settings.ts'

type Handler = (event: Record<string, unknown>) => unknown

function started(limits: { maxRetries: number; maxRetryDelayMs: number } = NEXGILE_PI_RETRY_SETTINGS.provider) {
  const said: ProviderWaitEvent[] = []
  const handlers: Record<string, Handler> = {}
  createProviderWaitExtension((event) => said.push(event), limits)
    .factory({ on: (name: string, handler: Handler) => { handlers[name] = handler } } as never)
  return {
    said,
    request: () => handlers.before_provider_request!({ type: 'before_provider_request', payload: {} }),
    response: (status: number, headers: Record<string, string> = {}) => handlers.after_provider_response!({ type: 'after_provider_response', status, headers }),
  }
}

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('askedWaitMs', () => {
  it('reads milliseconds, seconds and a date, and nothing else', () => {
    const now = Date.parse('2026-12-24T10:00:00Z')
    expect(askedWaitMs({ 'retry-after-ms': '4500', 'retry-after': '9' }, now)).toBe(4500)
    expect(askedWaitMs({ 'retry-after': '20' }, now)).toBe(20_000)
    expect(askedWaitMs({ 'retry-after': 'Thu, 24 Dec 2026 10:00:30 GMT' }, now)).toBe(30_000)
    expect(askedWaitMs({ 'retry-after': 'soon' }, now)).toBeNull()
    expect(askedWaitMs({}, now)).toBeNull()
  })
})

describe('createProviderWaitExtension', () => {
  it('says each wait of a request and that it goes on', () => {
    const chat = started()
    chat.request()
    chat.response(429, { 'retry-after': '20' })
    chat.response(503, { 'retry-after': '10' })
    chat.response(200)
    expect(chat.said).toEqual([
      { type: 'provider_wait', status: 429, delayMs: 20_000 },
      { type: 'provider_wait', status: 503, delayMs: 10_000 },
      { type: 'provider_wait_end' },
    ])
  })

  it('does not announce a wait the SDK never makes', () => {
    const chat = started({ maxRetries: 2, maxRetryDelayMs: 60_000 })
    chat.request()
    // Too long to be slept through, refused for good, too short to be read, no wait asked for
    chat.response(429, { 'retry-after': '3600' })
    chat.request()
    chat.response(402, { 'retry-after': '20' })
    chat.request()
    chat.response(429, { 'retry-after': '1' })
    chat.request()
    chat.response(500)
    expect(chat.said).toEqual([])

    // The third refusal of one request is the last: the chat's own retry says what comes next
    chat.request()
    for (let refusal = 0; refusal < 3; refusal++) chat.response(429, { 'retry-after': '20' })
    expect(chat.said.map(event => event.type)).toEqual(['provider_wait', 'provider_wait', 'provider_wait_end'])
    // A new request counts from the start
    chat.request()
    chat.response(429, { 'retry-after': '20' })
    expect(chat.said.at(-1)).toEqual({ type: 'provider_wait', status: 429, delayMs: 20_000 })
  })

  it('a real request that is refused once says it before it waits', async () => {
    const chat = started()
    const saidBeforeRequest: number[] = []
    globalThis.fetch = (async () => {
      saidBeforeRequest.push(chat.said.length)
      if (saidBeforeRequest.length === 1) {
        return Response.json({ error: { message: 'Slow down' } }, { status: 429, headers: { 'retry-after': '3' } })
      }
      const chunk = (delta: Record<string, unknown>, finish: string | null) => ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })
      const body = [chunk({ role: 'assistant', content: 'ok' }, null), chunk({}, 'stop')].map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }) as unknown as typeof fetch
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, modelsStore: new InMemoryModelsStore() } as never)
    const registry = new ModelRegistry(runtime)
    registry.registerProvider('custom-endpoint', {
      baseUrl: 'https://gateway.example.com/v1', apiKey: 'k1', api: 'openai-completions', authHeader: true,
      models: [buildCustomEndpointModelDef('slow-model', { reasoning: false }, undefined, 'openai-completions')],
    } as never)

    const message = await (runtime as unknown as { streamSimple: Function }).streamSimple(
      registry.find('custom-endpoint', 'slow-model'),
      { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] },
      { ...NEXGILE_PI_RETRY_SETTINGS.provider, onPayload: () => chat.request(), onResponse: (response: { status: number; headers: Record<string, string> }) => chat.response(response.status, response.headers) },
    ).result()

    expect(message.errorMessage).toBeUndefined()
    expect(saidBeforeRequest).toEqual([0, 1])
    expect(chat.said).toEqual([{ type: 'provider_wait', status: 429, delayMs: 3_000 }, { type: 'provider_wait_end' }])
  }, 15_000)
})

/** What a request can cost at most, and which requests ask no model (CTL-1). */
import { describe, expect, it } from 'bun:test'
import { brotliCompressSync, deflateSync, gzipSync, zstdCompressSync } from 'node:zlib'
import { askedModel, isLater } from '../request.ts'

const ask = (path: string, body: unknown, method = 'POST') => askedModel(method, path, body === undefined ? undefined : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)))
const text = 'word '.repeat(3_000) // 15,000 bytes, about 3,750 tokens

describe('a request to a model', () => {
  it.each([
    ['Anthropic', '/v1/messages', { model: 'claude-sonnet-5', max_tokens: 8_000, messages: [{ role: 'user', content: text }] }, 'claude-sonnet-5', 8_000],
    ['chat completions', '/v1/chat/completions', { model: 'm', max_completion_tokens: 500, messages: [{ role: 'user', content: text }] }, 'm', 500],
    ['three answers at once', '/v1/chat/completions', { model: 'm', max_tokens: 500, n: 3, messages: [{ role: 'user', content: text }] }, 'm', 1_500],
    ['the Responses API', '/v1/responses', { model: 'm', max_output_tokens: 700, input: text }, 'm', 700],
    ['Google', '/v1beta/models/gemini-x:streamGenerateContent', { contents: [{ parts: [{ text }] }], generationConfig: { maxOutputTokens: 900 } }, 'gemini-x', 900],
    ['Vertex AI', '/v1/projects/p/locations/eu/publishers/google/models/gemini-x:generateContent', { contents: [{ parts: [{ text }] }] }, 'gemini-x', null],
    ['Amazon Bedrock', '/model/eu.anthropic.claude-sonnet-5%3A0/converse-stream', { messages: [{ content: [{ text }] }], inferenceConfig: { maxTokens: 300 } }, 'eu.anthropic.claude-sonnet-5:0', 300],
    ['Azure', '/openai/deployments/our-model/chat/completions', { messages: [{ role: 'user', content: text }] }, 'our-model', null],
    ['embeddings have no answer', '/v1/embeddings', { model: 'e', input: text }, 'e', 0],
  ])('%s', (_what, path, body, model, outputTokens) => {
    const asked = ask(path, body)!
    expect(asked).toMatchObject({ model, outputTokens })
    // Never less than it is, and not twice as much either
    expect(asked.inputTokens).toBeGreaterThanOrEqual(3_750)
    expect(asked.inputTokens).toBeLessThan(7_500)
  })

  it.each([
    ['GET', '/v1/models', undefined], ['POST', '/v1/messages/count_tokens', { model: 'm', messages: [] }], ['POST', '/v1beta/models/g:countTokens', { contents: [] }], ['POST', '/v1/files', { model: 'm' }],
    ['GET', '/v1/credits', undefined], ['POST', '/api/event_logging/batch', { events: [] }], ['POST', '/anything', { hello: 1 }], ['POST', '/anything', undefined],
  ])('%s %s asks no model', (method, path, body) => {
    expect(ask(path, body, method)).toBeNull()
  })

  it('is a step of an agent where it brings tools, as each provider writes them', () => {
    const tool = { name: 'Bash' }
    for (const [path, tools] of [
      ['/v1/messages', { tools: [tool] }], ['/v1/responses', { tools: [tool] }], ['/v1/chat/completions', { functions: [tool] }],
      ['/v1beta/models/g:generateContent', { tools: [{ functionDeclarations: [tool] }] }], ['/model/c/converse', { toolConfig: { tools: [{ toolSpec: tool }] } }],
    ] as const) expect([path, ask(path, { model: 'm', messages: [], ...tools })?.hasTools]).toEqual([path, true])
    for (const none of [{}, { tools: [] }, { tools: null }, { toolConfig: {} }]) expect(ask('/v1/messages', { model: 'm', messages: [], ...none })?.hasTools).toBe(false)
  })

  it('counts a picture, a document and a recording by what they are, not by their letters', () => {
    const data = 'A'.repeat(4_000_000)
    const of = (block: unknown) => ask('/v1/messages', { model: 'm', messages: [{ content: [block] }] })!.inputTokens
    expect(of({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })).toBeLessThan(3_500)
    expect(of({ type: 'image_url', image_url: { url: `data:image/png;base64,${data}` } })).toBeLessThan(3_500)
    const pdf = of({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } })
    expect(pdf).toBeGreaterThan(100_000)
    expect(pdf).toBeLessThan(400_000)
    expect(of({ inlineData: { mimeType: 'audio/wav', data } })).toBeGreaterThan(40_000)
    // A long text without a space is a text, wherever it stands
    expect(of({ type: 'text', text: data })).toBeGreaterThan(1_000_000)
  })

  it('takes the model of a recording from the path or from the form around it', () => {
    const form = (model: string, isLast = false) => `--b\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n${isLast ? 'RIFF'.repeat(3_000) : ''}\r\n--b\r\nContent-Disposition: form-data; name="model"\r\n\r\n${model}\r\n--b--\r\n${isLast ? '' : 'RIFF'.repeat(3_000)}`
    expect(ask('/v1/models/listener:transcribe', 'RIFF')).toMatchObject({ model: 'listener', outputTokens: null })
    for (const isLast of [true, false]) expect(ask('/v1/audio/transcriptions', form('listener-1', isLast))).toMatchObject({ model: 'listener-1' })
  })

  it('reads a request that is packed: some of our own clients send them so', () => {
    const body = { model: 'm', max_output_tokens: 700, input: text }
    const bytes = new TextEncoder().encode(JSON.stringify(body))
    const plain = askedModel('POST', '/v1/responses', bytes)
    for (const [encoding, packed] of [['gzip', gzipSync(bytes)], ['deflate', deflateSync(bytes)], ['br', brotliCompressSync(bytes)], ['zstd', zstdCompressSync(bytes)], ['identity', bytes]] as const) {
      expect([encoding, askedModel('POST', '/v1/responses', new Uint8Array(packed), encoding)]).toEqual([encoding, plain])
    }
  })

  it('counts what cannot be read as a model that nobody knows, so that nothing goes past a budget', () => {
    for (const [body, encoding] of [['{"model":"m"', null], ['no JSON', null], ['{}x', 'gzip'], ['x', 'something-new'], ['[1]', null]] as const) {
      expect(askedModel('POST', '/v1/messages', new TextEncoder().encode(body), encoding)).toMatchObject({ model: null, outputTokens: null })
    }
    // A small request that unpacks to more than the runner can hold
    const bomb = new Uint8Array(gzipSync(new Uint8Array(80 * 1024 * 1024)))
    expect(askedModel('POST', '/v1/messages', bomb, 'gzip')).toMatchObject({ model: null })
    expect(ask('/v1/models/%E0%A4%A:generateContent', { contents: [] })).toMatchObject({ model: '%E0%A4%A' })
  })

  it('knows the requests whose answers come later, at an address where nobody counts them', () => {
    for (const path of ['/v1/messages/batches', '/v1/batches', '/v1beta/models/g:batchGenerateContent', '/async-invoke']) expect([path, isLater('POST', path)]).toEqual([path, true])
    for (const [method, path] of [['GET', '/v1/batches'], ['POST', '/v1/messages'], ['POST', '/v1beta/models/g:batchEmbedContents'], ['POST', '/v1/batches/b1/cancel']] as const) expect([path, isLater(method, path)]).toEqual([path, false])
  })

  it('reads a request of 2 MB in less than 50 ms', () => {
    const body = { model: 'm', messages: Array.from({ length: 400 }, () => ({ role: 'user', content: [{ type: 'text', text: 'x'.repeat(5_000) }] })) }
    const bytes = new TextEncoder().encode(JSON.stringify(body))
    const since = performance.now()
    for (let n = 0; n < 5; n++) askedModel('POST', '/v1/messages', bytes)
    expect((performance.now() - since) / 5).toBeLessThan(50)
  })
})

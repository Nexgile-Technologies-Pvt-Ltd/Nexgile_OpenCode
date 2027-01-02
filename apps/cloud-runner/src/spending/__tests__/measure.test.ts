/** What a provider's answer says that it used, in every form that the app's clients read (CTL-1). */
import { describe, expect, it } from 'bun:test'
import { MAX_READ_BYTES, readUsage, type UsedTokens } from '../measure.ts'

const utf8 = new TextEncoder()
const sse = (...events: unknown[]) => events.map((event) => `event: x\ndata: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join('')
const read = (type: string | null, body: string | Uint8Array, size = Number.POSITIVE_INFINITY): UsedTokens | null => {
  const bytes = typeof body === 'string' ? utf8.encode(body) : body
  const reader = readUsage(type)
  for (let at = 0; at < bytes.length; at += size) reader.push(bytes.subarray(at, Math.min(bytes.length, at + size)))
  return reader.end()
}
/** Amazon's event stream; its checksums are not looked at. */
const amazon = (...payloads: unknown[]): Uint8Array => {
  const parts = payloads.map((payload) => {
    const headers = utf8.encode('\u000b:event-type\u0007\u0000\u0005chunk')
    const data = utf8.encode(JSON.stringify(payload))
    const out = new Uint8Array(16 + headers.length + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, out.length)
    view.setUint32(4, headers.length)
    out.set(headers, 12)
    out.set(data, 12 + headers.length)
    return out
  })
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

const ANTHROPIC = sse(
  { type: 'message_start', message: { id: 'm', usage: { input_tokens: 12, cache_read_input_tokens: 900, cache_creation_input_tokens: 80, output_tokens: 1 } } },
  { type: 'content_block_delta', delta: { text: 'The word "usage" and "usage": {} in an answer, für alle' } },
  { type: 'message_delta', usage: { output_tokens: 345, server_tool_use: { web_search_requests: 2 } } },
  { type: 'message_stop' },
)
const CASES: Array<[what: string, type: string | null, body: string | Uint8Array, used: UsedTokens]> = [
  ['Anthropic, streamed', 'text/event-stream; charset=utf-8', ANTHROPIC, { input: 12, output: 345, cacheRead: 900, cacheWrite: 80, searchUsd: 0.02 }],
  ['Anthropic, whole', 'application/json', JSON.stringify({ content: [], usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: null } }), { input: 5, output: 7, cacheRead: 0, cacheWrite: 0 }],
  ['chat completions, streamed, where only the last event says it', 'text/event-stream', sse({ choices: [{ delta: { content: 'x' } }], usage: null }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 60 } } }, '[DONE]'), { input: 40, output: 20, cacheRead: 60, cacheWrite: 0 }],
  ['chat completions of a provider that counts its cache in its own field', 'application/json', JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 30, prompt_cache_miss_tokens: 70 } }), { input: 70, output: 20, cacheRead: 30, cacheWrite: 0 }],
  ['the Responses API, streamed', 'text/event-stream', sse({ type: 'response.created', response: { usage: null } }, { type: 'response.completed', response: { usage: { input_tokens: 500, output_tokens: 40, total_tokens: 540, input_tokens_details: { cached_tokens: 128 } } } }), { input: 372, output: 40, cacheRead: 128, cacheWrite: 0 }],
  ['Google, streamed: the last of its running totals, thinking included', 'text/event-stream', sse({ usageMetadata: { promptTokenCount: 50, totalTokenCount: 50 } }, { usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 9, thoughtsTokenCount: 21, cachedContentTokenCount: 10, totalTokenCount: 80 } }), { input: 40, output: 30, cacheRead: 10, cacheWrite: 0 }],
  ['Google, as one long list', 'application/json', JSON.stringify([{ usageMetadata: { promptTokenCount: 5, totalTokenCount: 5 } }, { usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 } }]), { input: 5, output: 3, cacheRead: 0, cacheWrite: 0 }],
  ['Amazon Bedrock, Converse, whole', 'application/json', JSON.stringify({ output: {}, usage: { inputTokens: 11, outputTokens: 4, totalTokens: 15, cacheReadInputTokens: 3 } }), { input: 11, output: 4, cacheRead: 3, cacheWrite: 0 }],
  ['Amazon Bedrock, Converse, streamed', 'application/vnd.amazon.eventstream', amazon({ contentBlockDelta: {} }, { metadata: { usage: { inputTokens: 11, outputTokens: 4 } } }), { input: 11, output: 4, cacheRead: 0, cacheWrite: 0 }],
  ['Amazon Bedrock, a model\'s own events in its stream', 'application/vnd.amazon.eventstream', amazon(...[{ type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 1 } } }, { type: 'message_delta', usage: { output_tokens: 33 } }].map((event) => ({ bytes: Buffer.from(JSON.stringify(event)).toString('base64') }))), { input: 9, output: 33, cacheRead: 0, cacheWrite: 0 }],
  ['the Responses API with searches of the web: a page that it opened is none', 'text/event-stream', sse({ type: 'response.completed', response: { output: [{ type: 'web_search_call', action: { type: 'search' } }, { type: 'web_search_call', action: { type: 'open_page' } }, { type: 'web_search_call' }, { type: 'message' }], usage: { input_tokens: 500, output_tokens: 40, total_tokens: 540 } } }), { input: 500, output: 40, cacheRead: 0, cacheWrite: 0, searchUsd: 0.02 }],
  ['Google with searches of the web, named before the last event', 'text/event-stream', sse({ candidates: [{ groundingMetadata: { webSearchQueries: ['a', 'b'] } }], usageMetadata: { promptTokenCount: 5, totalTokenCount: 5 } }, { candidates: [{}], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 } }), { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, searchUsd: 0.028 }],
  ['the Responses API that wrote into its cache, and went before the others', 'text/event-stream', sse({ type: 'response.created', response: { service_tier: 'auto', usage: null } }, { type: 'response.completed', response: { service_tier: 'priority', usage: { input_tokens: 500, output_tokens: 40, total_tokens: 540, input_tokens_details: { cached_tokens: 128, cache_write_tokens: 300 } } } }), { input: 72, output: 40, cacheRead: 128, cacheWrite: 300, speed: 'priority' }],
  ['the Responses API at its usual speed', 'application/json', JSON.stringify({ service_tier: 'default', usage: { input_tokens: 5, output_tokens: 4, total_tokens: 9 } }), { input: 5, output: 4, cacheRead: 0, cacheWrite: 0 }],
  ['Anthropic that keeps a part for an hour, answers fast, and with another model', 'text/event-stream', sse({ type: 'message_start', message: { model: 'claude-opus-5', usage: { input_tokens: 12, cache_creation_input_tokens: 80, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 50 }, output_tokens: 1, speed: 'fast' } } }, { type: 'message_delta', usage: { output_tokens: 345 } }), { input: 12, output: 345, cacheRead: 0, cacheWrite: 80, cacheWriteLong: 50, speed: 'fast', model: 'claude-opus-5' }],
  ['Amazon Bedrock that keeps a part for an hour, for a request that waited', 'application/vnd.amazon.eventstream', amazon({ metadata: { usage: { inputTokens: 11, outputTokens: 4, cacheWriteInputTokens: 90, cacheDetails: [{ ttl: '5m', inputTokens: 30 }, { ttl: '1h', inputTokens: 60 }] }, serviceTier: { type: 'flex' } } }), { input: 11, output: 4, cacheRead: 0, cacheWrite: 90, cacheWriteLong: 60, speed: 'flex' }],
  ['OpenRouter, which says what it charged', 'text/event-stream', sse({ choices: [{ delta: { content: 'x' } }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.00042, is_byok: false } }), { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, saidUsd: 0.00042 }],
  ['OpenRouter with a key of the customer behind it', 'application/json', JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.001, is_byok: true, cost_details: { upstream_inference_cost: 0.02 } } }), { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, saidUsd: 0.021 }],
  ['a cost that nobody explains is not believed', 'application/json', JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0 } }), { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 }],
  ['one JSON a line', 'application/x-ndjson', `${JSON.stringify({ message: 'x' })}\n${JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 2 } })}\n`, { input: 3, output: 2, cacheRead: 0, cacheWrite: 0 }],
  ['a stream that says it is plain JSON', 'application/json', sse({ usage: { prompt_tokens: 3, completion_tokens: 2 } }), { input: 3, output: 2, cacheRead: 0, cacheWrite: 0 }],
  ['a stream without a type', null, sse({ usage: { prompt_tokens: 3, completion_tokens: 2 } }), { input: 3, output: 2, cacheRead: 0, cacheWrite: 0 }],
  ['a last line without an end', 'text/event-stream', `data: ${JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 2 } })}`, { input: 3, output: 2, cacheRead: 0, cacheWrite: 0 }],
  ['lines that end as on Windows', 'text/event-stream', ANTHROPIC.replaceAll('\n', '\r\n'), { input: 12, output: 345, cacheRead: 900, cacheWrite: 80, searchUsd: 0.02 }],
]

describe('what an answer used', () => {
  it.each(CASES)('%s, in one piece and in pieces of every size', (_what, type, body, used) => {
    expect(read(type, body)).toEqual(used)
    for (const size of [1, 2, 3, 7, 64]) expect([size, read(type, body, size)]).toEqual([size, used])
  })

  it('an answer that never says it used something unknown: an error, one that broke off, an empty one, no JSON', () => {
    for (const [type, body] of [['application/json', '{"error":{"message":"overloaded"}}'], ['text/event-stream', sse({ choices: [{ delta: {} }] })], ['application/json', ''], ['text/html', '<html>"usage"</html>'], ['application/json', '{"usage": {"input_tokens": 5'], ['application/vnd.amazon.eventstream', '\u0000\u0000']] as const) expect(read(type, body)).toBeNull()
  })

  it('says roughly what came back of one that broke off', () => {
    const reader = readUsage('text/event-stream')
    reader.push(utf8.encode(sse(...Array.from({ length: 50 }, () => ({ choices: [{ delta: { content: 'word' } }] })))))
    expect(reader.end()).toBeNull()
    expect(reader.roughOutput()).toBe(50)
  })

  it('counts the words of an answer that broke off, and not the numbers and names around them (#2305)', () => {
    const roughly = (type: string, ...events: object[]) => {
      const reader = readUsage(type)
      reader.push(utf8.encode(type.includes('ndjson') ? events.map((event) => `${JSON.stringify(event)}\n`).join('') : sse(...events)))
      expect(reader.end()).toBeNull()
      return reader.roughOutput()
    }
    const words = Array.from({ length: 400 }, (_, n) => (n % 2 ? ' lamp' : ' the'))
    const STREAM = 'text/event-stream'
    // an event of DeepSeek is 300 bytes long and has one word
    const chunk = (delta: object) => ({ id: '0c9a3bdc-2f9a-4c8e-b1f5-2f5d1f6d8a11', object: 'chat.completion.chunk', created: 1_798_885_000, model: 'deepseek-flash', system_fingerprint: 'fp_8802369eaa_prod0623_fp8_kvcache_new', choices: [{ index: 0, delta, logprobs: null, finish_reason: null }], usage: null })
    expect(roughly(STREAM, ...words.map((content) => chunk({ content })))).toBe(450)
    expect(roughly(STREAM, ...words.map((reasoning_content) => chunk({ content: null, reasoning_content })))).toBe(450)
    // the same words under two names count once
    expect(roughly(STREAM, ...words.map((reasoning) => chunk({ content: '', reasoning, reasoning_details: [{ type: 'reasoning.text', text: reasoning, format: 'unknown', index: 0 }] })))).toBe(450)
    expect(roughly(STREAM, ...words.map((piece) => chunk({ tool_calls: [{ index: 0, function: { arguments: piece } }] })))).toBe(450)
    // OpenAI says at the start all that it was told, and each text once more at its end
    const told = { type: 'response.created', sequence_number: 0, response: { id: 'resp_1', instructions: 'x'.repeat(80_000), tools: [], usage: null } }
    const again = { type: 'response.output_text.done', item_id: 'msg_1', text: words.join('') }
    expect(roughly(STREAM, told, ...words.map((delta, n) => ({ type: 'response.output_text.delta', sequence_number: n, item_id: 'msg_0123456789abcdef', output_index: 0, content_index: 0, delta, logprobs: [], obfuscation: 'aBcDeFgHiJk' })), again)).toBe(450)
    expect(roughly('application/x-ndjson', ...words.map((content) => ({ model: 'llama', created_at: '2027-01-02T10:00:00.123456789Z', message: { role: 'assistant', content }, done: false })))).toBe(450)
    // letters that take three bytes are more than a quarter of a token each
    expect(roughly(STREAM, chunk({ content: '灯'.repeat(400) }))).toBe(300)
    expect(roughly(STREAM, chunk({ content: 'a "word" \\ and\nanother' }))).toBeGreaterThan(5)
    // one that is very long is read as well
    expect(roughly(STREAM, chunk({ content: 'x"'.repeat(2_000_000) }))).toBeGreaterThan(1_000_000)
  })

  it('an answer that said at its start what was sent, and broke off before its end, counts what came back', () => {
    const begun = { type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 1 } } }
    const words = Array.from({ length: 10 }, () => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'a word' } }))
    expect(read('text/event-stream', sse(begun, ...words))).toEqual({ input: 9, output: 16, cacheRead: 0, cacheWrite: 0 })
    expect(read('text/event-stream', sse(begun, { type: 'content_block_delta', delta: { text: 'x'.repeat(4_000) } }))!.output).toBeGreaterThan(900)
    expect(read('text/event-stream', sse(begun, ...words, { type: 'message_delta', usage: { output_tokens: 12 } }, { type: 'message_stop' }))!.output).toBe(12)
  })

  it('knows the last event of an answer, and takes nothing for it that a model wrote', () => {
    const isOver = (type: string, body: string | Uint8Array): boolean => {
      const reader = readUsage(type)
      reader.push(typeof body === 'string' ? utf8.encode(body) : body)
      return reader.isOver()
    }
    const usage = { prompt_tokens: 3, completion_tokens: 2 }
    expect(isOver('text/event-stream', sse({ choices: [{ delta: { content: 'a' }, finish_reason: 'stop' }], usage }))).toBe(false)
    expect(isOver('text/event-stream', `${sse({ choices: [], usage })}data: [DONE]\n\n`)).toBe(true)
    expect(isOver('text/event-stream', sse({ type: 'message_stop' }))).toBe(true)
    expect(isOver('text/event-stream', sse({ type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } }))).toBe(true)
    expect(isOver('application/x-ndjson', '{"message":{"content":""},"done":true,"eval_count":4}\n')).toBe(true)
    expect(isOver('application/vnd.amazon.eventstream', amazon({ metadata: { usage: { inputTokens: 1, outputTokens: 1 } } }))).toBe(true)
    expect(isOver('application/vnd.amazon.eventstream', amazon({ contentBlockDelta: { delta: { text: 'a' } } }))).toBe(false)
    for (const words of ['data: [DONE]', '{"type":"message_stop"}', '{"done":true}']) expect(isOver('text/event-stream', sse({ choices: [{ delta: { content: words } }] }))).toBe(false)
    expect(isOver('text/event-stream', sse({ candidates: [{ content: { parts: [{ functionCall: { name: 'tick', args: { done: true } } }] } }] }))).toBe(false)
  })

  it('believes no number that is none, and nothing of what the model wrote', () => {
    expect(read('application/json', JSON.stringify({ usage: { prompt_tokens: -5, completion_tokens: 'many' } }))).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
    expect(read('application/json', JSON.stringify({ choices: [{ message: { content: '{"usage":{"prompt_tokens":999999}}' } }] }))).toBeNull()
  })

  it('does not keep an endless answer in memory', () => {
    const reader = readUsage('application/json')
    const piece = new Uint8Array(1024 * 1024).fill(97)
    for (let n = 0; n < MAX_READ_BYTES / piece.length + 2; n++) reader.push(piece)
    reader.push(utf8.encode(JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 2 } })))
    expect(reader.end()).toBeNull()
    const lines = readUsage('text/event-stream')
    for (let n = 0; n < MAX_READ_BYTES / piece.length + 2; n++) lines.push(piece)
    lines.push(utf8.encode(`\n${sse({ usage: { prompt_tokens: 3, completion_tokens: 2 } })}`))
    expect(lines.end()).toMatchObject({ input: 3 })
    const broken = readUsage('application/vnd.amazon.eventstream')
    broken.push(new Uint8Array(64).fill(255))
    expect(broken.end()).toBeNull()
  })
})

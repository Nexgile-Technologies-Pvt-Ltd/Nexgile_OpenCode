import { describe, expect, test } from 'bun:test'
import { costOf, Meter, mostOf } from '../models.ts'

const model = { role: 'main', model: 'claude-sonnet-5-6', inputUsd: 2, outputUsd: 10 }
const asked = (content: unknown, more = {}) => ({ model: model.model, max_tokens: 1_000, stream: true as const, messages: [{ role: 'user', content }], ...more })
const sent = (...events: object[]) => new TextEncoder().encode(events.map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`).join(''))

describe('what a call costs', () => {
  test('each kind of token has its price', () => {
    expect(costOf(model, {})).toBe(0)
    expect(costOf(model, { input_tokens: 1_000_000 })).toBe(2)
    expect(costOf(model, { output_tokens: 1_000_000 })).toBe(10)
    expect(costOf(model, { cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.2)
    expect(costOf(model, { cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(2.5)
    expect(costOf(model, { cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 400_000 } })).toBeCloseTo(0.6 * 2.5 + 0.4 * 4)
    // more for an hour than there is at all
    expect(costOf(model, { cache_creation_input_tokens: 10, cache_creation: { ephemeral_1h_input_tokens: 1_000_000 } })).toBeCloseTo((10 * 2 * 2) / 1e6)
  })

  test('the most of it is never less than what comes out', () => {
    for (const text of ['', 'x', 'ä'.repeat(500), '😀'.repeat(300), '{}[]",'.repeat(400)]) {
      const request = asked(text)
      // one token for each byte, all written to the store
      expect(mostOf(model, request)).toBeGreaterThan(costOf(model, { cache_creation_input_tokens: Buffer.byteLength(JSON.stringify(request)), output_tokens: 1_000 }))
    }
    expect(mostOf(model, asked([{ type: 'text', text: 'x', cache_control: { type: 'ephemeral', ttl: '1h' } }]))).toBeGreaterThan(mostOf(model, asked([{ type: 'text', text: 'x', cache_control: { type: 'ephemeral', ttl: '5m' } }])) * 1.05)
  })

  test('a picture counts as the maker counts it, wherever it lies, and a text that only looks like one counts whole', () => {
    const data = 'A'.repeat(1_000_000)
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }
    const none = mostOf(model, asked([]))
    const one = mostOf(model, asked([picture]))
    expect(one - none).toBeCloseTo((6_500 * 1.25 * 2) / 1e6, 2)
    expect(mostOf(model, asked([{ type: 'tool_result', tool_use_id: 'a', content: [picture, picture] }])) - none).toBeCloseTo(2 * (one - none), 2)
    expect(mostOf(model, asked([{ type: 'tool_use', id: 'a', name: 'b', input: { source: { media_type: 'image/png', data } } }]))).toBeGreaterThan(2)
  })
})

describe('the meter', () => {
  const events = [
    { type: 'message_start', message: { id: 'a', usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 7, output_tokens: 1 } } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '"type":"message_stop" 😀\n\ndata: {"type":"message_stop"}' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 42 } },
    { type: 'message_stop' },
  ]

  test('reads the numbers however the pieces are cut', () => {
    const all = sent(...events)
    for (const size of [1, 2, 3, 7, 100, all.length]) {
      const meter = new Meter()
      for (let at = 0; at < all.length; at += size) meter.read(all.subarray(at, at + size))
      expect([size, meter.isOver, meter.usage.input_tokens, meter.usage.cache_read_input_tokens, meter.usage.cache_creation_input_tokens, meter.usage.output_tokens]).toEqual([size, true, 10, 5, 7, 42])
    }
  })

  test('knows when the end did not come, and does not trust what an answer says about itself', () => {
    const meter = new Meter()
    meter.read(sent(...events.slice(0, 2)))
    expect(meter.isOver).toBe(false)
    meter.read(sent({ type: 'message_delta', usage: { input_tokens: -5, output_tokens: 'many' } }))
    expect(meter.usage).toMatchObject({ input_tokens: 10, output_tokens: 1 })
    meter.read(new TextEncoder().encode('data: {"type":"message_stop"\n\ndata:\n\n: ping\n\r\n'))
    expect(meter.isOver).toBe(false)
    meter.read(sent({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }))
    expect(meter.isOver).toBe(true)
  })
})

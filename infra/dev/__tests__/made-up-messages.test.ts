/** The made-up model as one asks Anthropic (HST-2): an answer that fits what an agent of a workflow has to say, a sentence for a chat, and what it refuses. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FAKE_LLM_REPLY, startStackFakeLlm, type StackFakeLlm } from '../fake-llm.ts'
import { fitting, MADE_UP_SENTENCE, MADE_UP_USAGE } from '../made-up-messages.ts'

let fake: StackFakeLlm
beforeAll(async () => {
  fake = await startStackFakeLlm({ port: 0 })
})
afterAll(() => fake?.close())

const KEY = { 'x-api-key': 'made-up-key', 'anthropic-version': '2023-06-01' }
const ask = (body: object, headers: Record<string, string> = KEY) => fetch(`${fake.baseUrl}/messages`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const said = (more: object = {}) => ({ model: 'claude-sonnet-5-6', max_tokens: 100, messages: [{ role: 'user', content: 'A letter' }], ...more })
const SCHEMA = { type: 'object', properties: { kind: { type: 'string', enum: ['refund', 'other'] }, amount: { type: 'string', format: 'decimal' }, sure: { type: 'boolean' }, items: { type: 'array', items: { type: 'integer', minimum: 3 } } }, required: ['kind'] }
const system = [{ type: 'text', text: `You read letters.\n\n# Your answer\n\nAnswer with one JSON value:\n\n${JSON.stringify(SCHEMA, null, 2)}` }]

describe('an answer', () => {
  test('has the shape that the instructions ask for, in one piece and as a stream', async () => {
    const fits = { kind: 'refund', amount: '120.00', sure: true, items: [3] }
    const whole = await (await ask(said({ system }))).json()
    expect(whole).toMatchObject({ type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', stop_reason: 'end_turn', usage: MADE_UP_USAGE })
    expect(JSON.parse(whole.content[0].text)).toEqual(fits)
    const stream = await ask(said({ system, stream: true }))
    expect(stream.headers.get('content-type')).toBe('text/event-stream')
    const events = (await stream.text()).split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)))
    expect(events.map(({ type }) => type)).toEqual(['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'])
    expect(JSON.parse(events[2].delta.text)).toEqual(fits)
  })

  test('is a sentence for whoever talks with an agent, and for instructions that say nothing', async () => {
    for (const words of ['# Your answer\n\nAnswer the person in words.', 'Nothing about it', undefined]) expect((await (await ask(said({ system: words }))).json()).content).toEqual([{ type: 'text', text: MADE_UP_SENTENCE }])
  })

  test('each kind of value', () => {
    expect(fitting({ const: 'x' })).toBe('x')
    expect(fitting({ anyOf: [{ type: 'null' }, { type: 'string' }] })).toBeNull()
    expect(fitting({ type: ['string', 'null'], maxLength: 5 })).toBe('An an')
    expect(fitting({ type: 'string', minLength: 40 })).toHaveLength(40)
    expect(fitting({ type: 'array', minItems: 2, items: { type: 'number' } })).toEqual([1, 1])
    expect([fitting({ type: 'string', format: 'date' }), fitting({ type: 'string', format: 'date-time' })]).toEqual(['2027-05-03', '2027-05-03T09:00:00Z'])
  })
})

test('it refuses what the real one refuses', async () => {
  const refusals: Array<[number, string, object, Record<string, string>?]> = [
    [401, 'x-api-key', said(), { 'anthropic-version': '2023-06-01' }], [400, 'anthropic-version', said(), { 'x-api-key': 'made-up-key' }], [400, 'model', said({ model: '' })], [400, 'max_tokens', said({ max_tokens: 0 })], [400, 'messages', said({ messages: [] })],
  ]
  for (const [status, field, body, headers] of refusals) {
    const answer = await ask(body, headers)
    expect([field, answer.status, (await answer.json()).error.message]).toEqual([field, status, expect.stringContaining(field)])
  }
})

test('whoever asks as one asks OpenAI gets the fixed reply, as before, and no key is in the list of requests', async () => {
  const other = await fetch(`${fake.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hello' }] }) })
  expect(await other.text()).toContain(FAKE_LLM_REPLY)
  expect(JSON.stringify(fake.requests)).not.toContain('made-up-key')
})

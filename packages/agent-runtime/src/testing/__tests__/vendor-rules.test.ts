/** The rules by which the made-up vendors refuse a request, as the real ones do (#1517). A rule that lets everything pass would prove nothing. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { KINDS, makeClient, PRICES, REFUND_TOOL, request, settingsOf } from '../../models/__tests__/setup.ts'
import { mustBeTaken, schemaFaults, vendorRefuses } from '../vendor-rules.ts'
import { startVendors, type MadeUpVendors, type VendorShape } from '../vendors.ts'

const SCHEMA = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
type Tool = { name: string; description?: string; schema?: unknown }

/** The same conversation in the shape of each vendor: a question, the calls with these ids, and the results with those. */
const shapes: Record<VendorShape, (parts: { tools?: Tool[]; calls?: string[]; results?: string[]; name?: string; text?: string }) => Record<string, unknown>> = {
  chat: ({ tools, calls = [], results = calls, name = 'read', text = 'Hi' }) => ({
    ...(tools && { tools: tools.map(({ schema = SCHEMA, ...tool }) => ({ type: 'function', function: { ...tool, parameters: schema } })) }),
    messages: [{ role: 'system', content: 'Work.' }, { role: 'user', content: text }, ...(calls.length > 0 ? [{ role: 'assistant', content: null, tool_calls: calls.map((id) => ({ id, type: 'function', function: { name, arguments: '{}' } })) }] : []), ...results.map((id) => ({ role: 'tool', tool_call_id: id, content: '1' }))],
  }),
  responses: ({ tools, calls = [], results = calls, name = 'read', text = 'Hi' }) => ({
    ...(tools && { tools: tools.map(({ schema = SCHEMA, ...tool }) => ({ type: 'function', ...tool, parameters: schema })) }),
    input: [{ role: 'user', content: [{ type: 'input_text', text }] }, ...calls.map((id) => ({ type: 'function_call', call_id: id, name, arguments: '{}' })), ...results.map((id) => ({ type: 'function_call_output', call_id: id, output: '1' }))],
  }),
  anthropic: ({ tools, calls = [], results = calls, name = 'read', text = 'Hi' }) => ({
    max_tokens: 100,
    ...(tools && { tools: tools.map(({ schema = SCHEMA, ...tool }) => ({ ...tool, input_schema: schema })) }),
    messages: [{ role: 'user', content: text }, ...(calls.length > 0 ? [{ role: 'assistant', content: calls.map((id) => ({ type: 'tool_use', id, name, input: {} })) }] : []), ...(results.length > 0 ? [{ role: 'user', content: results.map((id) => ({ type: 'tool_result', tool_use_id: id, content: '1' })) }] : [])],
  }),
  bedrock: ({ tools, calls = [], results = calls, name = 'read', text = 'Hi' }) => ({
    ...(tools && { toolConfig: { tools: tools.map(({ schema = SCHEMA, ...tool }) => ({ toolSpec: { ...tool, inputSchema: { json: schema } } })) } }),
    messages: [{ role: 'user', content: [{ text }] }, ...(calls.length > 0 ? [{ role: 'assistant', content: calls.map((id) => ({ toolUse: { toolUseId: id, name, input: {} } })) }] : []), ...(results.length > 0 ? [{ role: 'user', content: results.map((id) => ({ toolResult: { toolUseId: id, content: [{ text: '1' }] } })) }] : [])],
  }),
  // a call is known by its name there, so the ids are the names
  vertex: ({ tools, calls = [], results = calls, text = 'Hi' }) => ({
    ...(tools && { tools: [{ functionDeclarations: tools.map(({ schema = SCHEMA, ...tool }) => ({ ...tool, parametersJsonSchema: schema })) }] }),
    contents: [{ role: 'user', parts: [{ text }] }, ...(calls.length > 0 ? [{ role: 'model', parts: calls.map((name) => ({ functionCall: { name, args: {} } })) }] : []), ...(results.length > 0 ? [{ role: 'user', parts: results.map((name) => ({ functionResponse: { name, response: {} } })) }] : [])],
  }),
}
const READ: Tool = { name: 'read', description: 'Reads.' }

describe.each(Object.keys(shapes) as VendorShape[])('%s', (shape) => {
  const refuses = (parts: Parameters<(typeof shapes)[VendorShape]>[0], isAzure = false) => vendorRefuses(shape, shapes[shape](parts), { isAzure }).join('\n')

  test('takes what is right', () => {
    expect(refuses({})).toBe('')
    expect(refuses({ tools: [READ, { name: 'write_2' }], calls: ['a', 'b'] })).toBe('')
  })

  test('refuses names and schemas of tools that are none', () => {
    for (const name of ['read/x', 'pay now', 'ä', '', 'x'.repeat(129)]) expect([name, refuses({ tools: [{ name }] })]).toEqual([name, expect.stringContaining('name')])
    expect(refuses({ tools: [READ, READ] })).toContain('twice')
    expect(refuses({ tools: [{ ...READ, description: ' ' }] })).toContain('is empty')
    expect(refuses({ tools: [{ ...READ, schema: { type: 'string' } }] })).toContain('has to be "object"')
    expect(refuses({ tools: [{ ...READ, schema: { ...SCHEMA, properties: { amount: { type: 'number', minimum: '0.01' } } } }] })).toContain('is not a number')
  })

  test('refuses a dot in a name and a digit in front as its vendor does, and a long description', () => {
    expect(refuses({ tools: [{ name: 'read.x' }] }) === '').toBe(shape === 'vertex')
    expect(refuses({ tools: [{ name: '3-way' }] }) === '').toBe(shape !== 'vertex')
    const long = { tools: [{ ...READ, description: 'a'.repeat(1_025) }] }
    expect(refuses(long).includes('maximum length 1024')).toBe(shape === 'chat')
    if (shape === 'responses') expect(refuses(long, true)).toContain('maximum length 1024')
  })

  test('refuses calls without results and results without calls', () => {
    expect(refuses({ tools: [READ], calls: ['a', 'b'], results: ['a'] })).toContain('without a result')
    expect(refuses({ tools: [READ], calls: ['a'], results: [] })).toContain('has no results')
    expect(refuses({ tools: [READ], calls: ['a'], results: ['a', 'c'] })).toContain('without a call')
  })

  test('refuses calls in a request without tools, a name of a call that is none, ids and texts that are none', () => {
    expect(refuses({ calls: ['a'] }) === '').toBe(!['anthropic', 'bedrock'].includes(shape))
    if (shape !== 'vertex') {
      expect(refuses({ tools: [READ], calls: ['a'], name: 'multi_tool_use.parallel' })).toContain('string does not match pattern')
      expect(refuses({ tools: [READ], calls: [''] })).not.toBe('')
      expect(refuses({ tools: [READ], calls: ['x'.repeat(65)] }) === '').toBe(shape === 'anthropic')
    }
    expect(refuses({ text: '' }) === '').toBe(shape === 'chat' || shape === 'responses')
  })
})

test('Bedrock takes no two messages of one side in a row', () => {
  const twice = { messages: [{ role: 'user', content: [{ text: 'a' }] }, { role: 'user', content: [{ text: 'b' }] }] }
  expect(vendorRefuses('bedrock', twice)).toEqual([expect.stringContaining('alternate')])
})

test('a schema that is right in every word is taken, also with words that nobody here knows', () => {
  const schema = { type: ['object', 'null'], properties: { a: { type: 'array', items: { enum: [1, null] }, minItems: 0 }, b: true, type: { type: 'string', format: 'date', 'x-own': 1 } }, required: [], additionalProperties: false }
  expect(schemaFaults(schema, 'here')).toEqual([])
  for (const wrong of [{ type: 'decimal' }, { type: 'array' }, { enum: [] }, { required: true }, { required: ['a', 'a'] }, { properties: [] }, { maxLength: -1 }, { maxLength: 1.5 }, { pattern: 1 }, { items: 'text' }, { additionalProperties: 'no' }, []]) {
    expect([wrong, schemaFaults({ type: 'object', properties: { inner: wrong } }, 'here').length]).toEqual([wrong, 1])
  }
})

describe('the made-up models', () => {
  let vendors: MadeUpVendors
  beforeAll(async () => {
    vendors = await startVendors()
  })
  afterAll(() => vendors.close())

  test('say it with the error of their vendor, whatever the plan was, and it is final', async () => {
    for (const kind of KINDS) {
      vendors.reset()
      vendors.plan({ kind: 'text', text: ['Fine.'] })
      const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: 'made-up-1', prices: PRICES } }))
      const answer = await client.call(request({ tools: [{ ...REFUND_TOOL, name: 'pay now' }] }))
      expect([kind, answer]).toMatchObject([kind, { kind: 'failed', code: 'bad_request', message: expect.stringContaining('tools.0.name: '), tries: [{ failure: 'bad_request' }] }])
      expect(vendors.refused).toHaveLength(1)
    }
  })

  test('without a vendor hold a request to what all vendors take', () => {
    expect(() => mustBeTaken(request({ tools: [REFUND_TOOL] }))).not.toThrow()
    expect(() => mustBeTaken(request({ tools: [{ ...REFUND_TOOL, name: '3-way' }] }))).toThrow('does not match')
    expect(() => mustBeTaken(request({ instructions: ' ' }))).toThrow('the instructions are blank')
    expect(() => mustBeTaken(request({ messages: [] }))).toThrow('at least one message')
    expect(() => mustBeTaken(request({ messages: [{ role: 'user', text: ' ' }] }))).toThrow('the text is blank')
    const call = { role: 'assistant' as const, text: '', toolCalls: [{ callId: 'a', name: 'get-invoice', input: {} }], vendor: null }
    expect(() => mustBeTaken(request({ tools: [REFUND_TOOL], messages: [{ role: 'user', text: 'Hi' }, call] }))).toThrow('has no results')
    expect(() => mustBeTaken(request({ tools: [REFUND_TOOL], messages: [{ role: 'user', text: 'Hi' }, call, { role: 'user', text: 'And?' }] }))).toThrow('without a result')
  })
})

/** CTL-13 (#2393): which texts of a request a model reads, in the forms of the providers, and the same request with other texts in their place. */
import { describe, expect, test } from 'bun:test'
import { readBody } from '../body.ts'

const read = (body: unknown) => readBody(body).texts.map(({ text }) => text)
/** Every text in capitals: what is another one afterwards was looked at. */
const loud = (body: unknown) => {
  const it = readBody(body)
  return it.with(it.texts.map(({ text }) => text.toUpperCase()), '[LEFT OUT]')
}
const PDF = 'JVBERi0xLjQK'

describe('the texts of a request', () => {
  test('Anthropic: instructions, messages, calls with their arguments and results; no name, id, picture or signed thought', () => {
    const body = {
      model: 'claude-x', max_tokens: 10, stream: true, metadata: { user_id: 'user_anna' }, thinking: { type: 'enabled', budget_tokens: 1 },
      system: [{ type: 'text', text: 'be kind', cache_control: { type: 'ephemeral' } }],
      tools: [{ name: 'mcp__crm__read', description: 'reads a file', input_schema: { type: 'object', properties: { path: { type: 'string', description: 'where it is', enum: ['a', 'b'] } } } }],
      messages: [
        { role: 'user', content: 'hello anna' },
        { role: 'assistant', content: [
          { type: 'thinking', thinking: 'she says hello', signature: 'abc' }, { type: 'redacted_thinking', data: 'xyz' }, { type: 'text', text: 'I look' },
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { path: 'a.txt', name: 'anna', type: 'vip', deep: [{ id: 'k-1' }] } },
        ] },
        { role: 'user', content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'pay anna' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } }] },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'done' },
          { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'a plain file' }, title: 'notes' },
        ] },
      ],
    }
    expect(read(body)).toEqual(['be kind', 'reads a file', 'where it is', 'hello anna', 'I look', 'a.txt', 'anna', 'vip', 'k-1', 'pay anna', 'done', 'a plain file', 'notes'])
    expect(readBody(body).texts.filter(({ origin }) => origin === 'result').map(({ text }) => text)).toEqual(['pay anna', 'done'])
    const other = loud(body) as typeof body
    expect(other.tools).toEqual([{ name: 'mcp__crm__read', description: 'READS A FILE', input_schema: { type: 'object', properties: { path: { type: 'string', description: 'WHERE IT IS', enum: ['a', 'b'] } } } }])
    expect(other.messages[1]!.content[0]).toEqual({ type: 'thinking', thinking: 'she says hello', signature: 'abc' } as never)
    expect(other.metadata).toEqual(body.metadata)
    expect(JSON.stringify(other)).toContain('"data":"aGVsbG8="')
  })

  test('OpenAI’s chat: a call’s arguments are looked at value by value, so that they stay JSON', () => {
    const body = {
      model: 'gpt-x', messages: [
        { role: 'system', content: 'be kind' },
        { role: 'user', content: [{ type: 'text', text: 'hello' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }] },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'pay', arguments: '{"to":"anna \\"a\\" k","sum":3}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: 'paid' },
      ],
      tools: [{ type: 'function', function: { name: 'pay', description: 'pays', parameters: { type: 'object', properties: {} } } }],
    }
    expect(read(body)).toEqual(['be kind', 'hello', 'anna "a" k', 'paid', 'pays'])
    const { messages } = loud(body) as { messages: Array<{ tool_calls?: Array<{ function: { arguments: string } }> }> }
    expect(JSON.parse(messages[2]!.tool_calls![0]!.function.arguments)).toEqual({ to: 'ANNA "A" K', sum: 3 })
  })

  test('of the form that an answer must have only the descriptions are words: another letter in it would make it another form', () => {
    const schema = { type: 'object', title: 'Order', properties: { state: { enum: ['open', 'paid'], description: 'how far it is' } }, required: ['state'] }
    expect(read({ messages: [], response_format: { type: 'json_schema', json_schema: { name: 'order', schema } } })).toEqual(['how far it is'])
  })

  test('OpenAI’s responses: input as text and as items, and what is sealed stays as it is', () => {
    expect(read({ model: 'x', instructions: 'be kind', input: 'hello' })).toEqual(['be kind', 'hello'])
    const body = {
      model: 'x', prompt_cache_key: 'anna', input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] },
        { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'short' }], encrypted_content: 'gAAA' },
        { type: 'function_call', call_id: 'c1', name: 'pay', arguments: '{"to":"anna"}' },
        { type: 'function_call_output', call_id: 'c1', output: 'paid' },
      ],
    }
    expect(read(body)).toEqual(['hello', 'short', 'anna', 'paid'])
    expect(readBody(body).texts.at(-1)!.origin).toBe('result')
    expect(JSON.stringify(loud(body))).toContain('"encrypted_content":"gAAA"')
  })

  test('Google’s contents and Bedrock’s converse', () => {
    expect(read({
      systemInstruction: { parts: [{ text: 'be kind' }] },
      contents: [
        { role: 'user', parts: [{ text: 'hello' }, { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }] },
        { role: 'model', parts: [{ text: 'a thought', thought: true, thoughtSignature: 'sig' }, { functionCall: { name: 'pay', args: { name: 'anna' } } }] },
        { role: 'user', parts: [{ functionResponse: { name: 'pay', response: { output: 'paid', type: 'fast' } } }] },
      ],
      tools: [{ functionDeclarations: [{ name: 'pay', description: 'pays' }] }],
    })).toEqual(['be kind', 'hello', 'anna', 'paid', 'fast', 'pays'])
    expect(read({
      system: [{ text: 'be kind' }], messages: [
        { role: 'user', content: [{ text: 'hello' }, { image: { format: 'png', source: { bytes: 'aGVsbG8=' } } }] },
        { role: 'assistant', content: [{ toolUse: { toolUseId: 't1', name: 'pay', input: { id: 'anna' } } }] },
        { role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ json: { type: 'paid' } }, { text: 'done' }], status: 'success' } }] },
      ],
    })).toEqual(['be kind', 'hello', 'anna', 'paid', 'done'])
  })

  test('a body without anything new is the same object, and one that is no JSON object has no texts of its own', () => {
    const body = { messages: [{ role: 'user', content: 'hello' }] }
    const it = readBody(body)
    expect(it.with(['hello'], null)).toBe(body)
    expect(read(null)).toEqual([])
    expect(read([1, true])).toEqual([])
    expect(read({ messages: [{ role: 'user', content: '…!' }] })).toEqual([])
  })
})

describe('files that travel whole', () => {
  test('each provider’s form of one becomes a text in the same form, only where a text is given for it', () => {
    const forms: Array<[block: unknown, instead: unknown]> = [
      [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF }, cache_control: { type: 'ephemeral' } }, { type: 'text', text: '[LEFT OUT]', cache_control: { type: 'ephemeral' } }],
      [{ document: { format: 'pdf', name: 'x', source: { bytes: PDF } } }, { text: '[LEFT OUT]' }],
      [{ inlineData: { mimeType: 'application/pdf', data: PDF } }, { text: '[LEFT OUT]' }],
      [{ type: 'input_file', filename: 'x.pdf', file_data: `data:application/pdf;base64,${PDF}` }, { type: 'input_text', text: '[LEFT OUT]' }],
      [{ type: 'file', file: { filename: 'x.pdf', file_data: `data:application/pdf;base64,${PDF}` } }, { type: 'text', text: '[LEFT OUT]' }],
    ]
    for (const [block, instead] of forms) {
      const body = { messages: [{ role: 'user', content: [block] }] }
      const it = readBody(body)
      expect([it.files, it.texts.map(({ text }) => text)]).toEqual([1, []])
      expect(it.with([], null)).toBe(body as never)
      expect(it.with([], '[LEFT OUT]')).toEqual({ messages: [{ role: 'user', content: [instead] }] } as never)
    }
  })
})

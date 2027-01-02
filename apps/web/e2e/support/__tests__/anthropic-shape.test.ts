/** The same script answers our own engine and the Claude program (apps/electron/e2e/support/anthropic-shape.ts). */
import { afterEach, describe, expect, it } from 'bun:test'
import { anthropicCall, anthropicStream, anthropicUsage, asOpenAiRequest, isOfClaudeProgram } from '../../../../electron/e2e/support/anthropic-shape.ts'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, toolResultTexts, type FakeLlmServer, type FakeResponder } from '../../../../electron/e2e/support/fake-llm-server.ts'

let server: FakeLlmServer | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

const REQUEST = {
  model: 'scripted-a',
  stream: true,
  system: [
    { type: 'text', text: 'x-anthropic-billing-header: cc_version=2;' },
    { type: 'text', text: "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK." },
    { type: 'text', text: 'You review one action' },
  ],
  tools: [{ name: 'Bash', description: 'Runs', input_schema: { type: 'object' } }, { name: 'mcp__session__start_thread', description: '', input_schema: {} }],
  messages: [
    { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nIt is Saturday.\n</system-reminder>\n' }, { type: 'text', text: '<sources>none</sources>' }, { type: 'text', text: 'Look at it' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm' }, { type: 'text', text: 'I look.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a.ts', limit: 5 } }, { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls', timeout: 9_000 } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] }, { type: 'tool_result', tool_use_id: 't2', content: 'a.ts' }] },
    { role: 'system', content: 'The task tools have not been used.' },
  ],
}

describe('a request of the Claude program as a script reads it', () => {
  const body = asOpenAiRequest(REQUEST)

  it("has our own engine's names and the roles that it has", () => {
    expect(offeredToolName(body, /^bash$/)).toBe('bash')
    expect(offeredToolName(body, /start_thread$/)).toBe('mcp__session__start_thread')
    expect(lastMessageRole(body)).toBe('tool')
    expect(toolResultTexts(body)).toEqual(['one\ntwo', 'a.ts'])
    expect(body.messages[2].tool_calls.map((call: any) => [call.id, call.function.name, JSON.parse(call.function.arguments)])).toEqual([['t1', 'read', { path: '/a.ts', limit: 5 }], ['t2', 'bash', { command: 'ls', timeout: 9 }]])
  })

  it('keeps what the program says of its own apart from what the person wrote', () => {
    expect(lastUserText(body)).toBe('<sources>none</sources>\nLook at it')
    expect(systemPromptText(body)).toStartWith('You review one action')
    expect(systemPromptText(body)).toContain('It is Saturday.')
    expect(systemPromptText(body)).toContain('The task tools have not been used.')
  })

  it('keeps a picture', () => {
    const { messages } = asOpenAiRequest({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'this' }] }] })
    expect(messages[0].content).toEqual([{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'text', text: 'this' }])
  })
})

describe('a call of a script as the Claude program knows it', () => {
  it('has its names', () => {
    expect(anthropicCall('bash', { command: 'ls', timeout: 5 })).toEqual({ name: 'Bash', input: { command: 'ls', timeout: 5_000 } })
    expect(anthropicCall('edit', { path: '/a', edits: [{ oldText: 'x', newText: 'y' }] })).toEqual({ name: 'Edit', input: { file_path: '/a', old_string: 'x', new_string: 'y' } })
    expect(anthropicCall('mcp__session__start_thread', { title: 'A', path: 'b' })).toEqual({ name: 'mcp__session__start_thread', input: { title: 'A', path: 'b' } })
  })

  it('takes the one that is there where a script writes both', () => {
    expect(anthropicCall('write', { path: 'a', file_path: '/b/a', content: '' })).toEqual({ name: 'Write', input: { file_path: '/b/a', content: '' } })
  })
})

it('leaves the names of our own engine, which speaks this language with an address of an organisation', () => {
  const called = (tool: string) => {
    let written = ''
    anthropicStream(text => { written += text }, { id: 'm', model: 'x', ofProgram: isOfClaudeProgram({ tools: [{ name: 'mcp__session__start_thread' }, { name: tool }] }) }).call('c', 'bash', { command: 'ls' })
    return /"name":"(\w+)"/.exec(written)?.[1]
  }
  expect([called('bash'), called('Bash')]).toEqual(['bash', 'Bash'])
})

it('counts what came out of the cache beside the input', () => {
  expect(anthropicUsage({ prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 80 } })).toEqual({ input_tokens: 20, output_tokens: 7, cache_read_input_tokens: 80, cache_creation_input_tokens: 0 })
})

describe('the server', () => {
  const ask = async (respond: FakeResponder, body: object = REQUEST) => {
    server = await startFakeLlmServer({ reply: 'Hello', respond })
    return fetch(`${server.baseUrl}/messages?beta=true`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  }
  const events = async (answer: Response) => (await answer.text()).split('\n\n').filter(Boolean).map((one) => JSON.parse(one.slice(one.indexOf('\ndata: ') + 7)))

  it('sends words and calls as Anthropic streams them, and records what was asked as the script saw it', async () => {
    const got = await events(await ask((body) => ({ content: 'I list them.', toolCalls: [{ name: offeredToolName(body, /^bash$/)!, arguments: { command: 'ls' } }], usage: { prompt_tokens: 100, completion_tokens: 7 } })))
    expect(got.map(({ type }) => type)).toEqual(['message_start', 'content_block_start', ...Array(3).fill('content_block_delta'), 'content_block_stop', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'])
    expect(got.filter(({ delta }) => delta?.type === 'text_delta').map(({ delta }) => delta.text).join('')).toBe('I list them.')
    expect(got[6]).toMatchObject({ index: 1, content_block: { type: 'tool_use', name: 'Bash' } })
    expect(JSON.parse(got[7].delta.partial_json)).toEqual({ command: 'ls' })
    expect(got.at(-2)).toMatchObject({ delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } })
    expect(got[0].message.usage.input_tokens).toBe(100)
    expect(lastUserText(server!.requests[0]!.body)).toContain('Look at it')
  })

  it('looks a tool up first that the program has left out and named, and no script notices it', async () => {
    const asked: string[][] = []
    const called: FakeResponder = (body) => {
      asked.push(body.messages.map(({ role }: { role: string }) => role))
      return { content: 'I report.', toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished' } }] }
    }
    const left = 'You are careful.\n\nThe following deferred tools are now available via ToolSearch. Their schemas are NOT loaded. Use ToolSearch with query "select:<name>" to load them:\nTodoWrite\nmcp__session__report_to_project\n\nAnd more.'
    const first = { stream: true, model: 'm', system: [{ type: 'text', text: left }], tools: [{ name: 'Bash' }, { name: 'ToolSearch' }], messages: [{ role: 'user', content: 'Go' }] }
    const calls = (got: any[]) => got.filter(({ content_block }) => content_block?.type === 'tool_use').map(({ content_block }) => content_block)
    const looked = await events(await ask(called, first))
    const [lookUp] = calls(looked)
    expect(lookUp).toMatchObject({ name: 'ToolSearch' })
    expect(JSON.parse(looked.find(({ delta }) => delta?.partial_json).delta.partial_json)).toEqual({ query: 'select:mcp__session__report_to_project', max_results: 1 })
    const then = (body: object) => fetch(`${server!.baseUrl}/messages?beta=true`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const found = [
      { role: 'assistant', content: [{ type: 'tool_use', id: lookUp.id, name: 'ToolSearch', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: lookUp.id, content: [{ type: 'tool_reference', tool_name: 'mcp__session__report_to_project' }] }] },
    ]
    const reported = await events(await then({ ...first, messages: [...first.messages, ...found] }))
    expect(calls(reported).map(({ name }) => name)).toEqual(['mcp__session__report_to_project'])
    expect(reported[0].message.id).not.toBe(looked[0].message.id)
    // once it has the tool, it calls it at once; the script saw one request for each answer, without the look-up
    const again = await events(await then({ ...first, messages: [...first.messages, ...found, { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'Once more' }] }))
    expect(calls(again).map(({ name }) => name)).toEqual(['mcp__session__report_to_project'])
    expect(asked).toEqual([['system', 'user'], ['system', 'user', 'assistant', 'user']])
    expect(server!.requests).toHaveLength(2)
  })

  it('an answer without words is a block without words, and an error is one of Anthropic', async () => {
    const got = await events(await ask(() => ({ content: '' })))
    expect(got.map(({ type }) => type)).toEqual(['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'])
    expect(got.at(-2).delta.stop_reason).toBe('end_turn')
    await server!.close()
    const refused = await ask(() => ({ error: { status: 529, message: 'Overloaded' } }))
    expect(refused.status).toBe(529)
    expect(await refused.json()).toMatchObject({ type: 'error', error: { message: 'Overloaded' } })
  })

  it('answers what is asked without a stream', async () => {
    const answer = await ask(() => undefined, { ...REQUEST, stream: false })
    expect(await answer.json()).toMatchObject({ type: 'message', content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn' })
  })
})

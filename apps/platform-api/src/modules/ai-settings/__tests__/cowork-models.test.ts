import { describe, expect, setSystemTime, test } from 'bun:test'
import { askModel, chatModelNamed, chatModelsOf, ChatProblem, failureOf, offeredModels, onlyTo, pricedModel, type ChatAddress, type ChatModel } from '../cowork-models.ts'

const at = (presetId: string, providerType = 'pi', baseUrl: string | null = null): ChatAddress => ({ presetId, providerType, baseUrl })
const AZURE_ADDRESS = 'https://acme-ai.openai.azure.com/openai/v1'

describe('which connections the chat asks by itself', () => {
  test('a provider at its own address, with the models that a workspace offers', () => {
    const hosts: [ChatAddress, string, string][] = [
      [at('anthropic', 'anthropic'), 'https://api.anthropic.com', 'claude-'],
      [at('openai'), 'https://api.openai.com/v1', 'gpt-'],
      [at('openai-eu'), 'https://eu.api.openai.com/v1', 'gpt-'],
      [at('openai-us'), 'https://us.api.openai.com/v1', 'gpt-'],
      [at('google'), 'https://generativelanguage.googleapis.com/v1beta', 'gemini-'],
      [at('mistral'), 'https://api.mistral.ai', 'mistral-'],
      [at('deepseek'), 'https://api.deepseek.com', 'deepseek-'],
      [at('azure-openai-responses', 'pi', AZURE_ADDRESS), AZURE_ADDRESS, 'gpt-'],
    ]
    for (const [connection, address, name] of hosts) {
      const models = chatModelsOf(connection)
      expect([connection.presetId, ...new Set(models.map(model => model.baseUrl))]).toEqual([connection.presetId, address])
      const offered = offeredModels(connection, models)
      expect(offered[0]).toStartWith(name)
      expect(offered.every(id => models.some(model => model.id === id))).toBe(true)
    }
  })

  test('never an address that a person typed, a placeholder in one, or a connection that is not a key alone', () => {
    const refused = [
      at('anthropic', 'anthropic', 'https://gateway.acme.example'),
      at('openai', 'pi', 'https://api.openai.com.evil.example/v1'),
      at('custom', 'pi_compat', 'https://llm.acme.example/v1'),
      at('custom', 'anthropic', 'https://llm.acme.example'),
      at('litellm', 'pi_compat', 'https://litellm.acme.example'),
      at('cloudflare-ai-gateway'),
      at('amazon-bedrock'),
      at('vertex'),
      at('azure-openai-responses'),
      at('azure-openai-responses', 'pi', 'http://acme-ai.openai.azure.com/openai/v1'),
      at('azure-openai-responses', 'pi', 'https://acme-ai.openai.azure.com:8443/openai/v1'),
      at('azure-openai-responses', 'pi', 'https://user:word@acme-ai.openai.azure.com/openai/v1'),
      at('azure-openai-responses', 'pi', 'https://openai.azure.com.evil.example/openai/v1'),
      at('azure-openai-responses', 'pi', 'https://evilopenai.azure.com/openai/v1'),
      at('anthropic', 'pi'),
      at('deepseek', 'pi_compat'),
      at('nobody-knows-it'),
    ]
    for (const connection of refused) expect([connection, chatModelsOf(connection)]).toEqual([connection, []])
  })

  test('a name that the catalog does not have is asked like its nearest relative', () => {
    const openRouter = chatModelsOf(at('openrouter'))
    expect(chatModelNamed(openRouter, 'anthropic/claude-of-tomorrow')).toMatchObject({ id: 'anthropic/claude-of-tomorrow', provider: 'openrouter', api: openRouter.find(m => m.id.startsWith('anthropic/'))!.api, reasoning: false })
    const azure = chatModelsOf(at('azure-openai-responses', 'pi', AZURE_ADDRESS))
    expect(chatModelNamed(azure, 'corp-assistant')).toMatchObject({ id: 'corp-assistant', baseUrl: AZURE_ADDRESS })
    expect(chatModelNamed(azure, 'pi/corp-assistant')?.id).toBe('corp-assistant')
    expect(chatModelNamed([], 'x')).toBeNull()
  })
})

const event = (data: object, name?: string) => `${name ? `event: ${name}\n` : ''}data: ${JSON.stringify(data)}\n\n`
const typed = (data: { type: string } & Record<string, unknown>) => event(data, data.type)

/** What each protocol sends for the same answer, in the smallest pieces, so that a sign of several bytes is split. */
const SAYS: Record<string, (text: string, stop: 'end' | 'length' | 'tool' | 'refused') => string> = {
  'openai-completions': (text, stop) =>
    ': keepalive\n\n' +
    event({ choices: [{ index: 0, delta: { reasoning_content: 'private thought' } }] }) +
    (text ? event({ choices: [{ index: 0, delta: { content: text } }] }) : '') +
    (stop === 'tool' ? event({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'request_execution', arguments: '{"scope":' } }] } }] }) + event({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"repository"}' } }] } }] }) : '') +
    event({ choices: [{ index: 0, delta: {}, finish_reason: { end: 'stop', length: 'length', tool: 'tool_calls', refused: 'content_filter' }[stop] }], usage: { prompt_tokens: 100, completion_tokens: 17, prompt_tokens_details: { cached_tokens: 5 } } }) +
    'data: [DONE]\n\n',
  'anthropic-messages': (text, stop) =>
    typed({ type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, usage: { input_tokens: 95, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, output_tokens: 1 } } }) +
    typed({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }) +
    typed({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'private thought' } }) +
    typed({ type: 'content_block_stop', index: 0 }) +
    (text ? typed({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }) + typed({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } }) + typed({ type: 'content_block_stop', index: 1 }) : '') +
    (stop === 'tool' ? typed({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 't1', name: 'request_execution', input: {} } }) + typed({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"scope":"repository"}' } }) + typed({ type: 'content_block_stop', index: 2 }) : '') +
    typed({ type: 'message_delta', delta: { stop_reason: { end: 'end_turn', length: 'max_tokens', tool: 'tool_use', refused: 'refusal' }[stop] }, usage: { output_tokens: 17 } }) +
    typed({ type: 'message_stop' }),
  'openai-responses': (text, stop) => {
    const output = [
      ...(text ? [{ type: 'message', id: 'o1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }] : []),
      ...(stop === 'tool' ? [{ type: 'function_call', id: 'f1', call_id: 'c1', name: 'request_execution', arguments: '{"scope":"repository"}', status: 'completed' }] : []),
    ]
    const response = { id: 'r1', output, usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 5 }, output_tokens: 17, output_tokens_details: { reasoning_tokens: 3 }, total_tokens: 117 } }
    return typed({ type: 'response.created', response: { id: 'r1' } }) +
      (text
        ? typed({ type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'o1', role: 'assistant', content: [] } }) +
          typed({ type: 'response.content_part.added', output_index: 0, content_index: 0, item_id: 'o1', part: { type: 'output_text', text: '' } }) +
          typed({ type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: 'o1', delta: text }) +
          typed({ type: 'response.output_item.done', output_index: 0, item: output[0] })
        : '') +
      (stop === 'tool'
        ? typed({ type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', id: 'f1', call_id: 'c1', name: 'request_execution', arguments: '' } }) +
          typed({ type: 'response.function_call_arguments.delta', output_index: 1, item_id: 'f1', delta: '{"scope":"repository"}' }) +
          typed({ type: 'response.output_item.done', output_index: 1, item: output.at(-1) })
        : '') +
      (stop === 'length' || stop === 'refused'
        ? typed({ type: 'response.incomplete', response: { ...response, status: 'incomplete', incomplete_details: { reason: stop === 'length' ? 'max_output_tokens' : 'content_filter' } } })
        : typed({ type: 'response.completed', response: { ...response, status: 'completed' } }))
  },
  'google-generative-ai': (text, stop) =>
    event({ candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'private thought', thought: true }, ...(text ? [{ text }] : []), ...(stop === 'tool' ? [{ functionCall: { name: 'request_execution', args: { scope: 'repository' } } }] : [])] } }] }) +
    event({ candidates: [{ index: 0, content: { role: 'model', parts: [] }, finishReason: { end: 'STOP', length: 'MAX_TOKENS', tool: 'STOP', refused: 'SAFETY' }[stop] }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 5, candidatesTokenCount: 14, thoughtsTokenCount: 3, totalTokenCount: 117 } }),
}

/** The network: it keeps what was sent, and answers with `body`, one byte at a time. */
function network(body: string, status = 200) {
  const sent: { url: string; headers: Headers; body: any; redirect: unknown }[] = []
  const send = (async (input: Request | string | URL, init?: RequestInit) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init)
    sent.push({ url: request.url, headers: request.headers, body: JSON.parse(await request.text()), redirect: init?.redirect })
    const isStream = status === 200
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const byte of new TextEncoder().encode(body)) controller.enqueue(Uint8Array.of(byte))
          controller.close()
        },
      }),
      { status, headers: { 'content-type': isStream ? 'text/event-stream' : 'application/json' } },
    )
  }) as typeof fetch
  return { sent, send }
}

const PROVIDERS: [string, ChatAddress, { url: string; key: [string, string] }][] = [
  ['Claude', at('anthropic', 'anthropic'), { url: 'https://api.anthropic.com/v1/messages', key: ['x-api-key', 'key-1'] }],
  ['OpenAI', at('openai'), { url: 'https://api.openai.com/v1/responses', key: ['authorization', 'Bearer key-1'] }],
  ['OpenAI in the EU', at('openai-eu'), { url: 'https://eu.api.openai.com/v1/responses', key: ['authorization', 'Bearer key-1'] }],
  ['Azure OpenAI', at('azure-openai-responses', 'pi', AZURE_ADDRESS), { url: 'https://acme-ai.openai.azure.com/openai/v1/responses', key: ['api-key', 'key-1'] }],
  ['Google', at('google'), { url: 'https://generativelanguage.googleapis.com/v1beta/models/', key: ['x-goog-api-key', 'key-1'] }],
  ['DeepSeek', at('deepseek'), { url: 'https://api.deepseek.com/chat/completions', key: ['authorization', 'Bearer key-1'] }],
  ['Groq', at('groq'), { url: 'https://api.groq.com/openai/v1/chat/completions', key: ['authorization', 'Bearer key-1'] }],
]
const wire = (model: ChatModel) => SAYS[model.api === 'azure-openai-responses' ? 'openai-responses' : model.api]!

const question = { turns: [{ question: 'My name is Ada.', answer: 'Hello Ada.' }], message: 'What is my name?' }
async function ask(model: ChatModel, body: string, status?: number, silenceMs?: number) {
  const { sent, send } = network(body, status)
  let text = ''
  const run = askModel(model, question, { instructions: 'Be brief.', apiKey: 'key-1', signal: new AbortController().signal, onText: piece => (text += piece), fetch: send, silenceMs })
  const result = await run.catch((problem: unknown) => problem)
  return { sent, text, result }
}

describe('asking a model', () => {
  for (const [name, connection, expected] of PROVIDERS) {
    const model = chatModelsOf(connection)[0]!
    test(`${name}: the question, the talk so far and the key go to the provider's address, and only the answer comes back`, async () => {
      const { sent, text, result } = await ask(model, wire(model)('Your name is Ada 🌊', 'end'))
      expect(text).toBe('Your name is Ada 🌊')
      expect(result).toMatchObject({ scope: null, cut: false, usage: { input: 95, cacheRead: 5, output: 17 } })
      expect(sent).toHaveLength(1)
      expect(sent[0]!.url).toStartWith(expected.url)
      expect(sent[0]!.headers.get(expected.key[0])).toBe(expected.key[1])
      expect(sent[0]!.redirect).toBe('error')
      const body = JSON.stringify(sent[0]!.body)
      const places = ['My name is Ada.', 'Hello Ada.', 'What is my name?'].map(words => body.indexOf(words))
      expect(places).toEqual([...places].sort((a, b) => a - b))
      expect(places[0]).toBeGreaterThan(0)
      expect(body).toContain('Be brief.')
      expect(body).toContain('request_execution')
      expect(body).not.toContain('key-1')
    })

    test(`${name}: an offer to work in a workspace, an answer that is cut, and one that a filter stopped`, async () => {
      expect((await ask(model, wire(model)('', 'tool'))).result).toMatchObject({ scope: 'repository', cut: false })
      const cut = await ask(model, wire(model)('The first half', 'length'))
      expect([cut.text, cut.result]).toMatchObject(['The first half', { scope: null, cut: true }])
      expect((await ask(model, wire(model)('', 'refused'))).result).toMatchObject({ code: 'filtered' })
      expect((await ask(model, wire(model)('', 'end'))).result).toBeInstanceOf(ChatProblem)
    })
  }

  test('a provider that says no: what the person can do about it, and never the words of the provider', async () => {
    const model = chatModelsOf(at('anthropic', 'anthropic'))[0]!
    const said: [number, object, string][] = [
      [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'credentials'],
      [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'balance'],
      [404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-of-tomorrow' } }, 'model'],
      [400, { type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 1200000 tokens > 1000000 maximum' } }, 'too_long'],
      [400, { type: 'error', error: { type: 'invalid_request_error', message: 'something else' } }, 'provider'],
    ]
    for (const [status, body, code] of said) {
      const { result, sent } = await ask(model, JSON.stringify(body), status)
      expect(result).toMatchObject({ code, status })
      expect((result as Error).message).toBe(`The model did not answer: ${code} (${status})`)
      expect(sent).toHaveLength(1)
    }
    expect(failureOf(429, { errorMessage: 'insufficient_quota: You exceeded your current quota' })).toBe('balance')
    expect(failureOf(429, { errorMessage: 'Rate limit reached' })).toBe('limited')
    expect(failureOf(400, { errorMessage: 'API key not valid. Please pass a valid API key.' })).toBe('credentials')
    expect(failureOf(400, { errorMessage: 'The supported API model names are deepseek-v4-pro or deepseek-flash, but you passed x.' })).toBe('model')
    expect(failureOf(null, null)).toBe('provider')
  })

  test('a broken stream is no answer, and a provider that goes silent is given up', async () => {
    const model = chatModelsOf(at('deepseek'))[0]!
    expect((await ask(model, 'data: {\n')).result).toMatchObject({ code: 'provider' })
    expect((await ask(model, event({ choices: [{ index: 0, delta: { content: 'partial' } }] }))).result).toMatchObject({ code: 'provider' })
    const never = ((_: unknown, init?: RequestInit) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))) as unknown as typeof fetch
    const run = askModel(model, question, { instructions: '', apiKey: 'k', signal: new AbortController().signal, onText: () => {}, fetch: never, silenceMs: 30 })
    expect(await run.catch((problem: unknown) => problem)).toMatchObject({ code: 'timeout' })
  })

  test('an answer without an end stops at the most that the browser keeps', async () => {
    const model = chatModelsOf(at('deepseek'))[0]!
    const { text, result } = await ask(model, wire(model)('a'.repeat(70_000), 'end'))
    expect(text).toHaveLength(60_000)
    expect(result).toMatchObject({ cut: true })
  })

  test('a model that always thinks is told to think little, and one that need not does not', async () => {
    const thinking = async (connection: ChatAddress, id: string) => {
      const model = chatModelNamed(chatModelsOf(connection), id)!
      return (await ask(model, wire(model)('Ada', 'end'))).sent[0]!.body
    }
    expect(await thinking(at('anthropic', 'anthropic'), 'claude-opus-5-6')).toMatchObject({ model: 'claude-opus-5-6', max_tokens: 16_000, thinking: { type: 'adaptive' }, output_config: { effort: 'low' } })
    expect(await thinking(at('anthropic', 'anthropic'), 'claude-haiku-5-5')).toMatchObject({ thinking: { type: 'disabled' } })
    expect(await thinking(at('openai'), 'gpt-6.3-astra')).toMatchObject({ reasoning: { effort: 'low' } })
    expect(await thinking(at('deepseek'), 'deepseek-flash')).toMatchObject({ thinking: { type: 'disabled' } })
    const unknown = await thinking(at('openai'), 'gpt-of-tomorrow')
    expect(unknown).toMatchObject({ model: 'gpt-of-tomorrow' })
    expect(unknown).not.toHaveProperty('reasoning')
  })

  test('costs what the provider asks at this hour and in this place, and what the organisation entered always', async () => {
    const costOf = async (connection: ChatAddress, id: string, entered?: Parameters<typeof pricedModel>[2]) => {
      const { asked } = pricedModel(chatModelsOf(connection), id, entered)!
      return ((await ask(asked, wire(asked)('Ada', 'end'))).result as { usage: { cost: { total: number } } }).usage.cost.total * 1_000_000
    }
    try {
      setSystemTime(new Date('2027-01-04T02:00:00Z'))
      expect(await costOf(at('deepseek'), 'deepseek-flash')).toBeCloseTo(95 * 0.3 + 5 * 0.006 + 17 * 1.2, 6)
      setSystemTime(new Date('2027-01-04T12:00:00Z'))
      expect(await costOf(at('deepseek'), 'deepseek-flash')).toBeCloseTo((95 * 0.3 + 5 * 0.006 + 17 * 1.2) / 2, 6)
      expect(await costOf(at('deepseek'), 'deepseek-flash', { inputPrice: 1, outputPrice: 1 })).toBeCloseTo(95 + 17 + 5 * (0.006 / 0.3), 6)
      const world = await costOf(at('openai'), 'gpt-6.2-sol')
      expect(await costOf(at('openai-eu'), 'gpt-6.2-sol')).toBeCloseTo(world * 1.1, 6)
    } finally {
      setSystemTime()
    }
  })

  test('a key never goes to another address', async () => {
    const model = chatModelsOf(at('deepseek'))[0]!
    const { sent, send } = network('')
    const only = onlyTo(model, send)
    await expect(only('https://evil.example/chat')).rejects.toThrow('Not the address')
    await expect(only('http://api.deepseek.com/chat')).rejects.toThrow('Not the address')
    expect(sent).toEqual([])
  })
})

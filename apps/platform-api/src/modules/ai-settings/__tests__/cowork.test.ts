import { expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { providerRequest, readProvider, selectChatModel } from '../cowork.ts'
import { routeGates } from '../../../flags/registry.ts'

const connection = {
  id: 'example', preset_id: 'deepseek', default_model: 'deepseek-v4-pro',
  models: ['deepseek-v4-flash', 'deepseek-v4-pro'], key_ciphertext: new Uint8Array(),
}

test('Cowork respects both kill switches, the configured provider and allowed models', () => {
  expect(routeGates().get('ai.cowork')).toEqual(['cloud.cowork.direct', 'cloud.tasks.start'])
  expect(selectChatModel([connection], null)?.model).toBe('deepseek-v4-pro')
  expect(routeGates().get('ai.cowork.models')).toEqual(['cloud.cowork.direct'])
  expect(selectChatModel([connection], null, 'deepseek-v4-flash')?.model).toBe('deepseek-v4-flash')
  expect(selectChatModel([connection], ['deepseek-*-flash'], 'deepseek-v4-pro')).toBeNull()
  expect(selectChatModel([connection], null, 'unknown')).toBeNull()
  expect(selectChatModel([connection], ['deepseek-*-flash'])?.models).toEqual(['deepseek-v4-flash'])
  expect(selectChatModel([connection], ['deepseek-*-flash'])?.model).toBe('deepseek-v4-flash')
  expect(selectChatModel([connection], [])).toBeNull()
  expect(selectChatModel([{ ...connection, preset_id: 'custom' }], null)).toBeNull()
  expect(selectChatModel([], null)).toBeNull()
})

test('a client cannot choose a provider, supply tools or inject a system role', () => {
  const schema = ROUTES['ai.cowork'].body
  const prompt = { message: 'next', turns: [{ question: 'first', answer: 'answer' }] }
  expect(schema.safeParse(prompt).success).toBe(true)
  expect(schema.safeParse({ ...prompt, modelId: 'deepseek-v4-pro' }).success).toBe(true)
  expect(schema.safeParse({ ...prompt, model: 'other' }).success).toBe(false)
  expect(schema.safeParse({ ...prompt, turns: [{ ...prompt.turns[0], role: 'system' }] }).success).toBe(false)
  expect(schema.safeParse({ ...prompt, tools: [] }).success).toBe(false)
  expect(schema.safeParse({ ...prompt, message: ' '.repeat(3) }).success).toBe(false)
  expect(schema.safeParse({ ...prompt, turns: Array(21).fill(prompt.turns[0]) }).success).toBe(false)
  expect(providerRequest(prompt, 'model').messages.map(entry => entry.role)).toEqual(['system', 'user', 'assistant', 'user'])
})

const data = (part: object) => 'data: ' + JSON.stringify(part) + '\r\n\r\n'
const chunk = (delta: object, finish_reason?: string) => data({ choices: [{ delta, finish_reason }] })
const done = 'data: [DONE]\n\n'
function stream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
}

test('stream decoding keeps split Unicode and usage but never exposes reasoning or provider metadata', async () => {
  const events: object[] = []
  const usage = { prompt_tokens: 100, completion_tokens: 17, prompt_cache_hit_tokens: 5 }
  const output = await readProvider(stream(': keepalive\n\n' + chunk({ reasoning_content: 'private' }) +
    chunk({ content: 'Hi 🌊' }, 'stop') + data({ choices: [], usage }) + done), e => events.push(e))
  expect(events).toEqual([{ text: 'Hi 🌊' }])
  expect(output).toEqual({ scope: null, usage })
})

test('a tool can offer only one of the two execution scopes', async () => {
  const tool = (scope: string) => stream(chunk({ tool_calls: [{ index: 0, function: { name: 'request_execution', arguments: '{"scope":' } }] }) +
    chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(scope) + '}' } }] }, 'tool_calls') + done)
  for (const scope of ['personal', 'repository']) {
    const events: object[] = []
    expect((await readProvider(tool(scope), event => events.push(event))).scope).toBe(scope)
    expect(events).toEqual([])
  }
  await expect(readProvider(tool('bad'), () => {})).rejects.toThrow()
})

test('truncated or malformed replies never become successful messages', async () => {
  for (const text of [chunk({ content: 'partial' }, 'length') + done, chunk({ content: 'partial' }), done, 'data: {\n']) {
    await expect(readProvider(stream(text), () => {})).rejects.toThrow()
  }
})

import { expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { selectChatModel, type Connection } from '../cowork.ts'
import { routeGates } from '../../../flags/registry.ts'

const connection: Connection = {
  id: 'example', preset_id: 'deepseek', provider_type: 'pi', base_url: null, default_model: 'deepseek-v4-pro',
  models: ['deepseek-v4-flash', 'deepseek-v4-pro'], key_ciphertext: new Uint8Array(), model_details: null,
}
const claude: Connection = { ...connection, id: 'claude', preset_id: 'anthropic', provider_type: 'anthropic', default_model: null, models: [] }
const gateway: Connection = { ...connection, id: 'gateway', preset_id: 'custom', provider_type: 'pi_compat', base_url: 'https://llm.acme.example/v1' }

test('Cowork respects both kill switches, the configured provider and allowed models', () => {
  expect(routeGates().get('ai.cowork')).toEqual(['cloud.cowork.direct', 'cloud.tasks.start'])
  expect(selectChatModel([connection], null)?.model).toBe('deepseek-v4-pro')
  expect(routeGates().get('ai.cowork.models')).toEqual(['cloud.cowork.direct'])
  expect(selectChatModel([connection], null, 'deepseek-v4-flash')).toMatchObject({ model: 'deepseek-v4-flash', asked: { id: 'deepseek-v4-flash', baseUrl: 'https://api.deepseek.com' } })
  expect(selectChatModel([connection], ['deepseek-*-flash'], 'deepseek-v4-pro')).toBeNull()
  expect(selectChatModel([connection], null, 'unknown')).toBeNull()
  expect(selectChatModel([connection], ['deepseek-*-flash'])?.models).toEqual(['deepseek-v4-flash'])
  expect(selectChatModel([connection], ['deepseek-*-flash'])?.model).toBe('deepseek-v4-flash')
  expect(selectChatModel([connection], [])).toBeNull()
  expect(selectChatModel([], null)).toBeNull()
})

test('any provider with an address of its own answers, and a connection that only a workspace reaches is passed over', () => {
  const chosen = selectChatModel([claude], null)!
  expect(chosen).toMatchObject({ row: { id: 'claude' }, asked: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com' } })
  // The connection lists no models, so the first ones of the provider are offered, the best first
  expect(chosen.model).toBe(chosen.models[0]!)
  expect(chosen.models.length).toBeGreaterThan(2)
  expect(chosen.models.length).toBeLessThanOrEqual(8)
  expect(chosen.models.every(id => id.startsWith('claude-'))).toBe(true)
  // The rule of the organisation comes before the cut, so a model further down is still found
  expect(selectChatModel([claude], ['claude-haiku-*'])!.models.every(id => id.startsWith('claude-haiku-'))).toBe(true)
  expect(selectChatModel([{ ...claude, default_model: 'claude-haiku-5-5' }], null)).toMatchObject({ model: 'claude-haiku-5-5', asked: { id: 'claude-haiku-5-5' } })
  expect(selectChatModel([gateway], null)).toBeNull()
  expect(selectChatModel([gateway, claude], null)?.row.id).toBe('claude')
  expect(selectChatModel([{ ...claude, base_url: 'https://claude.acme.example' }], null)).toBeNull()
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
})

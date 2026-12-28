/** FDB-1: which model is the quick one of a connection. */
import { expect, test } from 'bun:test'
import { pickQuickModel } from '../models.ts'

type AgentModels = Parameters<typeof pickQuickModel>[0]

const list = (names: string[], fallback: string | null, more: AgentModels['models'] = []): AgentModels => ({
  default: { connection: 'own', connectionName: 'Own', model: fallback },
  models: [...names.map((model) => ({ connection: 'own', connectionName: 'Own', model })), ...more],
})
const pick = (...args: Parameters<typeof list>) => pickQuickModel(list(...args))?.model ?? null

test('the small model of the default connection, by its name; the default itself when it is small', () => {
  expect(pick(['claude-opus-5-6', 'claude-haiku-5-5'], 'claude-opus-5-6')).toBe('claude-haiku-5-5')
  expect(pick(['claude-haiku-5-5', 'claude-haiku-4-5'], 'claude-haiku-4-5')).toBe('claude-haiku-4-5')
  expect(pick(['gemini-3-pro', 'gemini-3-flash'], 'gemini-3-pro')).toBe('gemini-3-flash')
  expect(pick(['gpt-6', 'gpt-6-mini'], 'gpt-6')).toBe('gpt-6-mini')
  expect(pick(['big', 'big-lite'], null)).toBe('big-lite')
})

test('a part of a word is no small model, and one for code, pictures or sound is not taken', () => {
  expect(pick(['gemini-3-pro', 'minimax-m2'], 'gemini-3-pro')).toBeNull()
  expect(pick(['gpt-6', 'gpt-6-codex-mini', 'gpt-image-mini', 'gpt-audio-mini', 'text-embedding-small'], 'gpt-6')).toBeNull()
})

test('nothing without a default connection, and never a model of another connection', () => {
  expect(pickQuickModel({ default: null, models: [{ connection: 'own', connectionName: 'Own', model: 'claude-haiku-5-5' }] })).toBeNull()
  expect(pick(['big'], 'big', [{ connection: 'other', connectionName: 'Other', model: 'claude-haiku-5-5' }])).toBeNull()
  expect(pickQuickModel({ default: { connection: 'own', connectionName: 'Own', model: null }, models: [] })).toBeNull()
})

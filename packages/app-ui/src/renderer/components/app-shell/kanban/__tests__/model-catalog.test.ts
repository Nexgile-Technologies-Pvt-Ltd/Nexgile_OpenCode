/**
 * What a new task runs on. A workspace whose only connections are DeepSeek ones showed "Opus" as the model of every new
 * task and sent the run to a model nobody there has, and two connections with the same model could not be told apart.
 */
import { describe, expect, test } from 'bun:test'
import type { LlmConnectionWithStatus } from '@config/llm-connections'
import { buildModelCatalog, isConnectionOf } from '../model-catalog'

const connection = (slug: string, more: Partial<LlmConnectionWithStatus> = {}): LlmConnectionWithStatus => ({
  slug, name: slug, providerType: 'pi_compat', authType: 'api_key', createdAt: 1, isAuthenticated: true, isDefault: false,
  models: [{ id: 'flash', name: 'Flash' }, { id: 'pro', name: 'Pro' }], ...more,
}) as LlmConnectionWithStatus

describe('the models of the board', () => {
  test("a new task starts with the workspace's connection and that connection's own model", () => {
    const { defaultModel, modelToConnection } = buildModelCatalog([connection('org', { isDefault: true, defaultModel: 'pro' }), connection('mine')])
    expect(defaultModel).toBe('pro')
    expect(modelToConnection.get('pro')).toBe('org')
    // The workspace's own choice goes before the default of all workspaces
    expect(buildModelCatalog([connection('org', { isDefault: true }), connection('mine')], 'mine').modelToConnection.get('flash')).toBe('mine')
  })

  test('a default model its connection no longer offers gives way to the first one, and a signed-out connection to the next', () => {
    expect(buildModelCatalog([connection('org', { isDefault: true, defaultModel: 'gone' })]).defaultModel).toBe('flash')
    const { defaultModel, groups } = buildModelCatalog([connection('org', { isDefault: true, isAuthenticated: false }), connection('mine', { defaultModel: 'pro' })])
    expect(groups.map(g => g.connection)).toEqual(['mine'])
    expect(defaultModel).toBe('pro')
  })

  test('without a connection there is no default', () => {
    expect(buildModelCatalog([])).toEqual({ groups: [], modelToConnection: new Map() })
  })

  test('two connections with the same model stay apart', () => {
    const { groups } = buildModelCatalog([connection('org'), connection('mine')])
    expect(groups.filter(g => isConnectionOf(g, 'org')).map(g => g.connection)).toEqual(['org'])
    // Nothing known of the connection: either may be the one
    expect(groups.filter(g => isConnectionOf(g, undefined))).toHaveLength(2)
  })
})

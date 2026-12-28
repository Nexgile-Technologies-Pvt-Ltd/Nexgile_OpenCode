/**
 * CWK-3: with which model the second agent is asked, and what its request says it cost. The builder's session has a connection of its
 * own; the agent of the session answers here, so nothing leaves the machine.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { tmpdir } from 'node:os'
import type { LLMQueryOptions } from '@nexgile/shared/agent'
import { addLlmConnection, deleteLlmConnection, ensureConfigDir, loadStoredConfig, saveConfig } from '@nexgile/shared/config'
import { askSessionModel, type SessionModelRequest } from './mini-completion'

const WITH_BOTH = 'cwk3-both'
const WITH_PRICES = 'cwk3-prices'
const ONE_MODEL = 'cwk3-one'

beforeAll(() => {
  ensureConfigDir()
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  const own = { providerType: 'pi_compat' as const, authType: 'none' as const, baseUrl: 'http://127.0.0.1:9/v1', customEndpoint: { api: 'openai-completions' as const }, createdAt: 1 }
  addLlmConnection({ ...own, slug: WITH_BOTH, name: 'Both', models: ['fake-large', 'other-pro', 'fake-mini'], defaultModel: 'fake-large' } as never)
  addLlmConnection({ ...own, slug: WITH_PRICES, name: 'Prices', models: ['fake-large', 'other-pro', 'fake-mini'], defaultModel: 'fake-large', modelSettings: { customModelInfo: { inputPrice: 3, outputPrice: 15 } } } as never)
  addLlmConnection({ ...own, slug: ONE_MODEL, name: 'One', models: ['only-model'], defaultModel: 'only-model' } as never)
})
afterAll(() => {
  for (const slug of [WITH_BOTH, WITH_PRICES, ONE_MODEL]) deleteLlmConnection(slug)
})

/** Asks in a session on `slug`, whose turns run on `session.model` or on what Auto chose. */
async function ask(slug: string, request: Partial<SessionModelRequest>, session: Record<string, unknown> = {}) {
  const asked: { model?: string; systemPrompt?: string; maxTokens?: number }[] = []
  const options: (LLMQueryOptions | undefined)[] = []
  const costs: number[] = []
  const answered: (string | undefined)[] = []
  const managed = {
    id: 'builder', workspace: { id: 'ws', rootPath: tmpdir() }, llmConnection: slug, messages: [], ...session,
    agent: {
      queryLlm: async (query: { model?: string }, how?: LLMQueryOptions) => {
        asked.push(query)
        options.push(how)
        return { text: 'read', inputTokens: 200_000, outputTokens: 10_000, costUsd: 0.4 }
      },
    },
  }
  const manager = { sessions: new Map([['builder', managed]]) } as never
  const text = await askSessionModel.call(manager, 'builder', { systemPrompt: 'Check', prompt: 'The diff', onCost: (usd, model) => { costs.push(usd); answered.push(model) }, ...request })
  expect(text).toBe('read')
  return { query: asked[0]!, how: options[0], costs, asked, answered }
}

describe('the model of the second agent', () => {
  it('is another one than the builder\'s, whether the person chose that one or Auto did', async () => {
    expect((await ask(WITH_BOTH, { model: 'other' }, { model: 'fake-large' })).query.model).toBe('other-pro')
    expect((await ask(WITH_BOTH, { model: 'other' }, { model: 'other-pro' })).query.model).toBe('fake-large')
    expect((await ask(WITH_BOTH, { model: 'other' }, { model: 'auto', turnModelRoute: { model: 'other-pro' } })).query.model).toBe('fake-large')
    // nobody chose: the turns run on the connection's default
    expect((await ask(WITH_BOTH, { model: 'other' })).query.model).toBe('other-pro')
  })

  it('is the builder\'s own where there is no other, and when its own is asked for', async () => {
    expect((await ask(ONE_MODEL, { model: 'other' }, { model: 'only-model' })).query.model).toBe('only-model')
    expect((await ask(WITH_BOTH, { model: 'own' }, { model: 'other-pro' })).query.model).toBe('other-pro')
  })

  it('gets the instructions, the time limit and the way to stop it, and is asked once', async () => {
    const stop = new AbortController()
    const { query, how, asked } = await ask(WITH_BOTH, { model: 'other', timeoutMs: 5_000, signal: stop.signal, maxTokens: 9_000 })
    expect(query).toMatchObject({ systemPrompt: 'Check', prompt: 'The diff', maxTokens: 9_000 })
    expect(how).toMatchObject({ timeoutMs: 5_000, signal: stop.signal })
    expect(asked).toHaveLength(1)
  })

  it('is the one that the run names, whatever the builder\'s is, and the answer says which it was (CWK-7)', async () => {
    const { query, answered, costs } = await ask(WITH_PRICES, { model: { connection: WITH_PRICES, model: 'fake-mini' } }, { model: 'fake-large' })
    expect([query.model, answered]).toEqual(['fake-mini', ['fake-mini']])
    expect(costs[0]).toBeCloseTo(0.2 * 3 + 0.01 * 15, 6)
    expect((await ask(WITH_BOTH, { model: 'other' }, { model: 'fake-large' })).answered).toEqual(['other-pro'])
    await expect(ask(WITH_BOTH, { model: { connection: 'cwk3-gone', model: 'm' } })).rejects.toThrow('no longer exists')
  })

  it('says what it cost: what the provider said, or the prices of the connection where it has some', async () => {
    expect((await ask(WITH_BOTH, { model: 'other' })).costs).toEqual([0.4])
    const [usd] = (await ask(WITH_PRICES, { model: 'other' })).costs
    expect(usd).toBeCloseTo(0.2 * 3 + 0.01 * 15, 6)
  })
})

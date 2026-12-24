import { describe, expect, test } from 'bun:test'
import { compatibleLabel, connectionKindLabel, shownWorkspaceOverrides } from '../compatible-label'

const t = (key: string) => key

describe('the name of a connection to a custom address (#1114)', () => {
  test('is the format it speaks, never a name of our own machinery', () => {
    expect(compatibleLabel({ baseUrl: 'https://llm.example.com/v1', customEndpoint: { api: 'openai-completions' } }, t)).toBe('apiSetup.format.openaiCompatible')
    expect(compatibleLabel({ baseUrl: 'https://llm.example.com', customEndpoint: { api: 'anthropic-messages' } }, t)).toBe('apiSetup.format.anthropicCompatible')
    expect(compatibleLabel({ baseUrl: 'https://llm.example.com/v1' }, t)).toBe('apiSetup.format.openaiCompatible')
  })

  test('is the product where the address says so', () => {
    expect(compatibleLabel({ baseUrl: 'https://app.manifest.build/v1' }, t)).toBe('Manifest')
  })
})

describe('the kind of a connection in a list to choose from', () => {
  test('a custom address is named by its format in the workspace override as in the default: never pi_compat', () => {
    expect(connectionKindLabel({ providerType: 'pi_compat', baseUrl: 'https://llm.example.com/v1' }, t)).toBe('apiSetup.format.openaiCompatible')
    expect(connectionKindLabel({ providerType: 'pi_compat', baseUrl: 'https://llm.example.com', customEndpoint: { api: 'anthropic-messages' } }, t)).toBe('apiSetup.format.anthropicCompatible')
    expect(connectionKindLabel({ providerType: 'anthropic' }, t)).toBe('Anthropic API')
    expect(connectionKindLabel({ providerType: 'pi' }, t)).toBe('Nexgile Code Backend')
  })
})

describe("a workspace's override after its connection was deleted", () => {
  const connections = [{ slug: 'org-deepseek' }, { slug: 'own-key' }]

  test('counts as none, with its model: the card says "Using defaults", not the slug of what is gone', () => {
    const read: { defaultLlmConnection?: string; model?: string; thinkingLevel?: string } = { defaultLlmConnection: 'second-profile', model: 'model-of-the-profile', thinkingLevel: 'high' }
    const shown = shownWorkspaceOverrides(read, connections)
    expect(shown).toEqual({ defaultLlmConnection: undefined, model: undefined, thinkingLevel: 'high' })
  })

  test('an override that names a listed connection, or none, is shown as it is', () => {
    const named = { defaultLlmConnection: 'own-key', model: 'm1' }
    expect(shownWorkspaceOverrides(named, connections)).toBe(named)
    const modelOnly = { model: 'm1' }
    expect(shownWorkspaceOverrides(modelOnly, connections)).toBe(modelOnly)
    expect(shownWorkspaceOverrides(null, connections)).toBeNull()
  })

  test('while the connections are not listed yet nothing is taken away', () => {
    const named = { defaultLlmConnection: 'own-key' }
    expect(shownWorkspaceOverrides(named, [])).toBe(named)
  })
})

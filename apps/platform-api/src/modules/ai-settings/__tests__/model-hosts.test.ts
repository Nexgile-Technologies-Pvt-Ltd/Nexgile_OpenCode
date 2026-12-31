/** Where the requests of an AI connection go, as the list of a workspace has it that reaches nothing else (SCN-2). */
import { describe, expect, test } from 'bun:test'
import { modelHostsOf } from '../model-hosts.ts'

const of = (presetId: string, providerType: string, baseUrl: string | null = null) => modelHostsOf({ presetId, providerType, baseUrl })

describe('the hosts of a connection', () => {
  test('a provider with one known address', () => {
    expect(of('anthropic', 'anthropic')).toEqual(['api.anthropic.com'])
    expect(of('deepseek', 'pi')).toEqual(['api.deepseek.com'])
    expect(of('openai', 'pi')).toEqual(['api.openai.com'])
  })
  test('the address that an organisation entered, and only that', () => {
    expect(of('custom', 'pi_compat', 'https://models.acme.example/v1')).toEqual(['models.acme.example'])
    expect(of('anthropic', 'anthropic', 'https://ai.acme.example:8443/')).toEqual(['ai.acme.example:8443'])
    expect(of('custom', 'pi_compat', 'http://ollama.internal:11434/v1')).toEqual(['ollama.internal:11434'])
  })
  test('nothing known: nothing, and never everything', () => {
    expect(of('no-such-provider', 'pi')).toEqual([])
    expect(of('custom', 'pi_compat', 'not an address')).toEqual([])
  })
})

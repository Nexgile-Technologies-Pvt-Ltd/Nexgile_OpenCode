/**
 * PRV-07: a TAA build refuses to set up, test, save or make default a connection to a
 * Chinese-domiciled provider or model, and lists no Chinese-origin model a standard build saved.
 */
import { describe, expect, it } from 'bun:test'
import { connectionForEdition, editionSetupError } from './edition-setup'

describe('editionSetupError', () => {
  it('allows everything in the standard edition', () => {
    expect(editionSetupError({ piAuthProvider: 'deepseek', models: ['deepseek-v4-pro'] })).toBeNull()
    expect(editionSetupError({ piAuthProvider: 'deepseek' }, 'standard')).toBeNull()
  })

  it.each([
    [{ piAuthProvider: 'deepseek' }, '"deepseek" provider'],
    [{ piAuthProvider: 'kimi-coding' }, '"kimi-coding" provider'],
    [{ piAuthProvider: 'moonshotai-cn' }, '"moonshotai-cn" provider'],
    [{ piAuthProvider: 'minimax' }, '"minimax" provider'],
    [{ piAuthProvider: 'minimax-cn' }, '"minimax-cn" provider'],
    [{ piAuthProvider: 'zai' }, '"zai" provider'],
    [{ providerPreset: 'qwen-code' }, '"qwen-code" provider'],
    [{ piAuthProvider: 'anthropic', baseUrl: 'https://api.kimi.com/coding' }, '"api.kimi.com" provider'],
    [{ piAuthProvider: 'openai', baseUrl: 'https://api.z.ai/api/coding/paas/v4' }, '"api.z.ai" provider'],
    [{ piAuthProvider: 'openrouter', models: [null, 'pi/anthropic/claude-opus-4.8', 'pi/deepseek/deepseek-v4'] }, '"deepseek/deepseek-v4" model'],
    [{ baseUrl: 'http://localhost:11434/v1', models: ['kimi-k2.6'] }, '"kimi-k2.6" model'],
    [{ providerPreset: 'sambanova', models: [{ id: 'MiniMax-M3' }] }, '"MiniMax-M3" model'],
  ])('refuses %o in a TAA build', (input, what) => {
    expect(editionSetupError(input, 'taa')).toContain(`The ${what} is not available in this edition of Nexgile Code.`)
  })

  it('allows western providers and models in a TAA build', () => {
    expect(editionSetupError({ piAuthProvider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', models: ['pi/anthropic/claude-opus-4.8', 'pi/openai/gpt-5.5'] }, 'taa')).toBeNull()
    expect(editionSetupError({ providerPreset: 'sambanova', models: ['gpt-oss-120b'] }, 'taa')).toBeNull()
    expect(editionSetupError({ baseUrl: 'http://localhost:11434/v1', models: ['gpt-oss:20b', 'llama3.3:70b'] }, 'taa')).toBeNull()
  })
})

describe('connectionForEdition', () => {
  const saved = {
    slug: 'openrouter',
    models: [{ id: 'pi/deepseek/deepseek-v4' }, { id: 'pi/anthropic/claude-opus-4.8' }, { id: 'pi/moonshotai/kimi-k2.6' }, { id: 'pi/openai/gpt-5.5' }],
    defaultModel: 'pi/deepseek/deepseek-v4',
  }

  it('is the connection itself in the standard edition', () => {
    expect(connectionForEdition(saved, 'standard')).toBe(saved)
  })

  it('drops the Chinese-origin models and moves the default in a TAA build', () => {
    const view = connectionForEdition(saved, 'taa')
    expect(view.models.map(m => m.id)).toEqual(['pi/anthropic/claude-opus-4.8', 'pi/openai/gpt-5.5'])
    expect(view.defaultModel).toBe('pi/anthropic/claude-opus-4.8')
    expect(view.slug).toBe('openrouter')
    const clean = { slug: 'x', models: ['claude-opus-4-8'], defaultModel: 'claude-opus-4-8' }
    expect(connectionForEdition(clean, 'taa')).toBe(clean)
  })
})

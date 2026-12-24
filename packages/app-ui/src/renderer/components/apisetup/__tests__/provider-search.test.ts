import { describe, expect, it } from 'bun:test'
import { API_KEY_PRESETS } from '@config/provider-presets'
import { filterPresets } from '../ApiKeyInput'

const found = (query: string) => filterPresets(API_KEY_PRESETS, query).map(preset => preset.key)

describe('the search of the provider list', () => {
  it('finds Custom by what the app calls such a connection and by what it is for (#1112)', () => {
    for (const query of ['custom', 'compatible', 'OpenAI Compatible', 'anthropic compatible', 'own endpoint', 'base url', 'vLLM']) {
      expect(found(query)).toContain('custom')
    }
  })

  it('lists a provider of the name before Custom, and nothing for a word nobody uses', () => {
    expect(found('openai')[0]).toBe('openai')
    expect(found('openai').at(-1)).toBe('custom')
    expect(found('anthropic')).toEqual(['anthropic', 'custom'])
    expect(found('zzz')).toEqual([])
    expect(found('')).toHaveLength(API_KEY_PRESETS.length)
  })
})

import { describe, expect, test } from 'bun:test'
import { compatibleLabel } from '../compatible-label'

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

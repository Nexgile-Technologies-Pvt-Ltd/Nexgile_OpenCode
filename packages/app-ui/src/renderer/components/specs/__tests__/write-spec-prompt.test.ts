import { describe, expect, it } from 'bun:test'
import { buildWriteSpecPrompt } from '../NewSpecDialog'

const t = (key: string, options?: Record<string, unknown>) => `${key}|${options?.mention}|${options?.request}|`

describe('buildWriteSpecPrompt', () => {
  it('takes the request without its own full stop, since the sentence of the prompt has one', () => {
    for (const [type, flow] of [['bugfix', undefined], ['feature', 'quick'], ['feature', 'design-first'], ['feature', undefined]] as const) {
      expect(buildWriteSpecPrompt(t, 'shop-hours', type, 'Two files in the folder shop-hours.\n', flow)).toEndWith('|[spec:shop-hours]|Two files in the folder shop-hours|')
    }
    expect(buildWriteSpecPrompt(t, 'x', 'feature', '商店几点开门。')).toContain('|商店几点开门|')
    expect(buildWriteSpecPrompt(t, 'x', 'feature', 'Is it open?')).toContain('|Is it open?|')
  })
})

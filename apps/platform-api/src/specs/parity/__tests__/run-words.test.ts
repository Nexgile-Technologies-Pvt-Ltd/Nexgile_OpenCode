/** What the agent is told of a kind of difference (RPL-6): always which side has which value, or which side is more. */
import { describe, expect, test } from 'bun:test'
import { patternWords } from '../runs/agent.ts'

describe('patternWords', () => {
  test('an amount that is always the same names the side that is more or less (#1753)', () => {
    expect(patternWords({ kind: 'by', by: '0.01' })).toBe('the new value is always 0.01 more than the old one')
    expect(patternWords({ kind: 'by', by: '-1.5' })).toBe('the new value is always 1.5 less than the old one')
  })

  test('so does every other kind of amounts', () => {
    expect((['larger', 'smaller', 'to_zero', 'from_zero', 'filled', 'emptied'] as const).map((kind) => patternWords({ kind }))).toEqual([
      'more than before, by different amounts',
      'less than before, by different amounts',
      '0 now',
      '0 before',
      'a value where there was none',
      'no value any more',
    ])
    expect(patternWords({ kind: 'pair', old: '4.90', new: null })).toBe('“4.90” before, no value now')
  })
})

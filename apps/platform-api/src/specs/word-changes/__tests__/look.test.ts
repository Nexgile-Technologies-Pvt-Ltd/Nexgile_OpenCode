/** OLD-6: which texts a trial takes. */
import { describe, expect, test } from 'bun:test'
import { trialOf, type FoundText } from '../look.ts'

type Text = Pick<FoundText, 'kind' | 'state'>
const texts = (n: number, more: Partial<Text> = {}): Text[] => Array.from({ length: n }, () => ({ kind: 'rule', state: 'waiting', ...more }))

describe('the trial', () => {
  test('ten of all rules that change, spread over the documents', () => {
    expect([...trialOf(texts(100))]).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])
    expect([...trialOf(texts(12))]).toEqual([0, 1, 2, 3, 4, 6, 7, 8, 9, 10])
  })

  test('all, when there are no more than ten', () => {
    expect([...trialOf(texts(3))]).toEqual([0, 1, 2])
    expect(trialOf([]).size).toBe(0)
  })

  test('no rule that a person has to see to, no name and no test case', () => {
    const mixed = [...texts(1, { state: 'person' }), ...texts(2), ...texts(1, { kind: 'name' }), ...texts(1, { kind: 'test' }), ...texts(1, { state: 'made' })]
    expect([...trialOf(mixed)]).toEqual([1, 2, 5])
  })
})

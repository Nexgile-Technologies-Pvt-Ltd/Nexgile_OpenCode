import { describe, expect, test } from 'bun:test'
import { type FactsDraft, factsDraft, factsName, factsValue } from '../facts.ts'
import { draftOf } from '../draft.ts'
import { hasCome, keep, keptOf, takeTo } from '../kept.ts'

const EMPTY = factsDraft({ connection: 'house', model: 'own-70b', facts: null })
const value = (over: Partial<FactsDraft>, before: unknown = null) => factsValue({ ...EMPTY, ...over }, before)

describe('what somebody writes down about a model', () => {
  test('only what was said is saved, with a comma or a point in the price', () => {
    expect(value({ input: '0,50', output: ' 1.5 ', reads: '32000', sees: 'no' })).toEqual({ value: { connection: 'house', model: 'own-70b', prices: { input: '0.50', output: '1.5' }, contextTokens: 32_000, sees: false } })
    expect(value({ ends: '2027-01-31', instead: ' x-2 ' })).toEqual({ value: { connection: 'house', model: 'own-70b', ends: '2027-01-31', instead: 'x-2' } })
  })
  test('the first thing that is wrong is named', () => {
    expect(value({})).toEqual({ problem: 'nothing' })
    expect(value({ model: ' ' })).toEqual({ problem: 'model' })
    expect(value({ connection: '', input: '1', output: '1' })).toEqual({ problem: 'model' })
    for (const [input, output, at] of [['1', '', 'output'], ['', '1', 'input'], ['-1', '1', 'input'], ['one', '1', 'input']] as const) expect(value({ input, output })).toEqual({ problem: 'price', prices: { why: 'wrong', at: [at] } })
    expect(value({ input: '1', output: '1.500' })).toEqual({ problem: 'price', prices: { why: 'unclear', at: ['output'] } })
    expect(value({ reads: 'many' })).toEqual({ problem: 'limits' })
    expect(value({ ends: '31.01.2027' })).toEqual({ problem: 'ends' })
  })
  test('comes back as it was, and what the form does not show stays', () => {
    const saved = { connection: 'house', model: 'own-70b', prices: { input: '1.00', output: '2.00', cacheRead: '0.10' }, contextTokens: 32_000, tools: true, title: 'Our own' }
    const draft = factsDraft({ connection: 'house', model: 'own-70b', facts: { value: saved } })
    expect(factsValue(draft, saved)).toEqual({ value: saved })
    // three digits behind the point can be read in two ways, so there are four in the field, and the price stays what it was
    const exact = { ...saved, prices: { ...saved.prices, input: '1.125' } }
    expect(factsDraft({ connection: 'house', model: 'own-70b', facts: { value: exact } })).toMatchObject({ input: '1.1250', output: '2.00' })
    expect(factsValue(factsDraft({ connection: 'house', model: 'own-70b', facts: { value: exact } }), exact)).toEqual({ value: exact })
    // another price: what the cache costs belonged to the old one
    expect(factsValue({ ...draft, input: '3' }, saved)).toEqual({ value: { ...saved, prices: { input: '3', output: '2.00' } } })
    expect(factsValue({ ...draft, tools: 'unsaid', input: '', output: '' }, saved)).toEqual({ value: { connection: 'house', model: 'own-70b', contextTokens: 32_000, title: 'Our own' } })
  })
  test('the name of the entry is made of the name of the model', () => {
    expect(factsName('Ünser Modell/70B', new Set())).toBe('u-nser-modell-70b')
    expect(factsName('own', new Set(['own', 'own-2']))).toBe('own-3')
    expect(factsName('🤖', new Set())).toBe('model')
  })
})

describe('a model that somebody brings to a role', () => {
  const saved = { connection: 'house', model: 'large' }
  const role = (number: number | null) => ({ role: 'main', setting: { value: saved, change: number === null ? null : { number } } }) as unknown as Parameters<typeof takeTo>[1]
  const next = draftOf({ connection: 'house', model: 'small' })
  test('waits at the role as a change that nobody has saved, and its card gets the focus once', () => {
    takeTo('finance', role(4), next)
    expect(keptOf('finance', 'main')).toEqual({ draft: next, base: 4 })
    expect([hasCome('finance', 'judge'), hasCome('finance', 'main'), hasCome('finance', 'main')]).toEqual([false, true, false])
    expect(keptOf('other', 'main')).toBeNull()
  })
  test('on top of a change that is there already, the number stays with which that one began', () => {
    keep('finance', 'main', { draft: next, base: 2 })
    takeTo('finance', role(4), draftOf({ connection: 'house', model: 'medium' }))
    expect(keptOf('finance', 'main')!.base).toBe(2)
    // back to what is saved is no change
    takeTo('finance', role(4), draftOf(saved))
    expect(keptOf('finance', 'main')).toBeNull()
  })
})

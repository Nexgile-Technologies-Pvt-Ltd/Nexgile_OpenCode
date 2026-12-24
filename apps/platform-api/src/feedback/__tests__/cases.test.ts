/**
 * SCP-8's pure rules: the order of the Compare page (amounts within one unit only, sizes before amounts, none last), the
 * day a `later` counts as due, what a new spec starts with and what its source says.
 */
import { describe, expect, test } from 'bun:test'
import { EMPTY_THEME_CASE, type ThemeCase, type ThemeCaseDetail } from '@nexgile/platform-client'
import { caseIntroduction, caseStatement, sameCaseValue, sortCases, stateOn } from '../cases.ts'

const value = (amount: number, unit = 'hours') => ({ amount, unit, basis: 'guess' as const, from: null })
const one = (number: number, c: Partial<Pick<ThemeCase, 'valueAmount' | 'cost'>> = {}) => ({ number, case: { valueAmount: null, cost: null, ...c } })
const order = (cases: ReturnType<typeof one>[], sort: 'value' | 'cost' | 'number') => sortCases(cases, sort).map((c) => c.number)

describe('sortCases', () => {
  test('by number, whatever the cases say', () => {
    expect(order([one(3), one(1, { valueAmount: value(1) }), one(2)], 'number')).toEqual([1, 2, 3])
  })

  test('by value: the largest first, equal ones by number, none last', () => {
    expect(order([one(1), one(2, { valueAmount: value(5) }), one(3, { valueAmount: value(40) }), one(4, { valueAmount: value(5) }), one(5, { valueAmount: value(0) })], 'value')).toEqual([3, 2, 4, 5, 1])
  })

  test('amounts of different units are never compared: the unit most cases have comes first, in any case and spacing', () => {
    const cases = [one(1, { valueAmount: value(1_000_000, 'EUR') }), one(2, { valueAmount: value(3, ' Hours') }), one(3, { valueAmount: value(9, 'hours') }), one(4, { valueAmount: value(2, 'calls') })]
    expect(order(cases, 'value')).toEqual([3, 2, 4, 1])
  })

  test('by cost: small, medium, large, then amounts from the smallest, none last; the list given is left as it was', () => {
    const cases = [one(1, { cost: value(3, 'days') }), one(2, { cost: { size: 'L' } }), one(3), one(4, { cost: { size: 'S' } }), one(5, { cost: value(1.5, 'days') }), one(6, { cost: { size: 'M' } })]
    expect(order(cases, 'cost')).toEqual([4, 6, 2, 5, 1, 3])
    expect(cases.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6])
    expect(order([], 'cost')).toEqual([])
  })
})

test('a later is to decide from its day on, not before; the other states have no day', () => {
  expect(stateOn({ state: 'later', laterOn: '2027-01-02' }, '2027-01-01')).toBe('later')
  expect(stateOn({ state: 'later', laterOn: '2027-01-02' }, '2027-01-02')).toBe('to_decide')
  expect(stateOn({ state: 'later', laterOn: '2027-01-02' }, '2028-01-01')).toBe('to_decide')
  expect(stateOn({ state: 'no', laterOn: null }, '2028-01-01')).toBe('no')
})

test('a number written with its keys in another order is the same number', () => {
  expect(sameCaseValue({ amount: 1, basis: 'guess' }, { basis: 'guess', amount: 1 })).toBe(true)
  expect(sameCaseValue(undefined, null)).toBe(true)
  expect(sameCaseValue({ size: 'S' }, { size: 'M' })).toBe(false)
})

describe('a spec from a yes', () => {
  const decision = { id: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'yes' as const, laterOn: null, reason: 'It pays back\nin a month.', decidedBy: null, decidedByName: null, decidedAt: '2026-12-22T10:00:00.000Z' }
  const c = (o: Partial<ThemeCaseDetail> = {}): ThemeCaseDetail => ({ ...EMPTY_THEME_CASE, state: 'yes', laterOn: null, valueMeasurable: false, decision, decisions: [decision], resultDue: false, result: null, updatedAt: decision.decidedAt, ...o })

  test('its introduction has what the case says, each number with its basis, no empty line of a field and no heading of a text', () => {
    const text = caseIntroduction(
      { number: 3, description: '# Exports\nThey are slow.' },
      c({ problem: '## Waiting\nPeople wait.', people: { amount: 40, basis: 'given', from: 'FB-1' }, valueAmount: value(12, 'hours a month'), measure: 'A stopwatch', valueMeasurable: true, cost: { size: 'M' } }),
    )
    expect(text).not.toMatch(/^#/m)
    for (const words of ['Exports\nThey are slow.', 'feedback theme THM-3, decided on 2026-12-22.', '**Problem:** Waiting\nPeople wait.', '**Who has it:** How many: 40 (given by FB-1).', '**Value:** Expected: 12 hours a month (a guess).', '**Rough cost:** Medium (M)']) expect(text).toContain(words)
    expect(text).not.toContain('Risks')
    expect(text).not.toContain('not measurable')
    expect(caseIntroduction({ number: 3, description: null }, c())).toContain('Value not measurable yet.')
    // two fields in one paragraph are two sentences, whether or not the writer ended the first
    const together = (audience: string) => caseIntroduction({ number: 3, description: null }, c({ audience, people: { amount: 2, basis: 'guess', from: null } }))
    expect(together('Tenants near their limit')).toContain('**Who has it:** Tenants near their limit. How many: 2 (a guess).')
    expect(together('Tenants near their limit!')).toContain('**Who has it:** Tenants near their limit! How many: 2 (a guess).')
  })

  test('its source is one statement, cut at the most characters without breaking one', () => {
    expect(caseStatement({ number: 3 }, c({ problem: 'Slow' }), 500)).toBe('Business case of THM-3, decided yes: It pays back in a month. Problem: Slow')
    const cut = caseStatement({ number: 3 }, c({ problem: '🛒'.repeat(400) }), 100)
    expect([...cut]).toHaveLength(100)
    expect(cut.endsWith('🛒…')).toBe(true)
  })
})

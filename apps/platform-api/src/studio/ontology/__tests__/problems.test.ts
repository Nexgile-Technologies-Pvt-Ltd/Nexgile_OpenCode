import { describe, expect, test } from 'bun:test'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { PACKAGE_PARTS, readPart, type BusinessObject, type PackageNumber } from '@nexgile/agent-spec/schema'
import { asProblems } from '../problems.ts'

describe('where a mistake stands', () => {
  const fields = { total: { type: 'integer', agents_may: ['show', 'add_up'] }, state: { type: 'string', agents_may: ['show'] } }
  const said = (number: Partial<PackageNumber>) => asProblems(checkNumber({ id: 'turnover', title: 'Turnover', object: 'order', state: 'draft', formula: 'sum(total)', ...number } as PackageNumber, { fields } as unknown as BusinessObject).problems)
  test('a formula with a mistake at its 14th sign says 14, and a condition does the same', () => {
    expect('sum(total) + * 2'.charAt(14 - 1)).toBe('*')
    expect(said({ formula: 'sum(total) + * 2' })).toEqual([expect.objectContaining({ path: ['formula'], at: 14 })])
    expect(said({ where: "state == 'sent' and colour == 'red'" })).toEqual([expect.objectContaining({ path: ['where'], at: 21 })])
  })
  test('one that stops too early names the sign after which something is missing', () => {
    expect(said({ formula: 'sum(total) +' })).toEqual([expect.objectContaining({ path: ['formula'], at: 12 })])
  })
  test('what is missing, or wrong as a whole, has no place', () => {
    const missing = readPart(PACKAGE_PARTS.numbers.schema, { id: 'turnover', title: 'Turnover' })
    if (missing.ok) throw new Error('it is complete')
    for (const problem of asProblems(missing.problems)) expect(problem).not.toHaveProperty('at')
    expect(asProblems([{ path: ['formula'], message: 'This gives a text.', code: 'wrong_type', from: 0, to: 12 }, { path: [], message: 'No.', from: 0, to: 0 }])).toEqual([{ path: ['formula'], message: 'This gives a text.' }, { path: [], message: 'No.' }])
  })
})

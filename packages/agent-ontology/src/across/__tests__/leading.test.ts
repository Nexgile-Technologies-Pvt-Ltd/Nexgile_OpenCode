import { describe, expect, test } from 'bun:test'
import { type FieldNumbers, lastChangeIn, proposeLeading } from '../leading.ts'

const OF = { parts: ['crm', 'erp'], leading: 'crm' }
const numbers = (crm: [filled: number, newest: number], erp: [filled: number, newest: number], differ = 100): FieldNumbers =>
  ({ compared: 900, differ, parts: { crm: { there: 1_000, filled: crm[0], newest: crm[1] }, erp: { there: 1_000, filled: erp[0], newest: erp[1] } } })

describe('which system should lead for a field', () => {
  test('the one that has a value where the others have none', () => {
    expect(proposeLeading(OF, numbers([700, 0], [990, 0]))).toEqual({ part: 'erp', reason: { why: 'fuller', share: 0.99, other: 0.7 }, but: null })
    // as full as the other one, as good as
    expect(proposeLeading(OF, numbers([960, 0], [990, 0]))!.reason.why).toBe('entered')
  })
  test('the one whose records were changed last where the values differ', () => {
    expect(proposeLeading(OF, numbers([1_000, 10], [1_000, 80]))).toEqual({ part: 'erp', reason: { why: 'newer', times: 80, of: 90 }, but: null })
    // half and half says nothing, a handful says nothing, and neither do times of which nearly none is known
    for (const one of [numbers([1_000, 45], [1_000, 45]), numbers([1_000, 0], [1_000, 4], 10), numbers([1_000, 0], [1_000, 19], 100)]) expect(proposeLeading(OF, one)!.reason.why).toBe('entered')
  })
  test('where the two do not agree, what speaks against it is said', () => {
    expect(proposeLeading(OF, numbers([900, 80], [990, 10]))).toEqual({ part: 'crm', reason: { why: 'newer', times: 80, of: 90 }, but: { part: 'erp', reason: { why: 'fuller', share: 0.99, other: 0.9 } } })
    expect(proposeLeading(OF, numbers([500, 80], [990, 10]))).toEqual({ part: 'erp', reason: { why: 'fuller', share: 0.99, other: 0.5 }, but: { part: 'crm', reason: { why: 'newer', times: 80, of: 90 } } })
  })
  test('otherwise, and as long as nobody has counted, the one where the thing is entered', () => {
    const entered = (part: string) => ({ part, reason: { why: 'entered' as const }, but: null })
    expect([proposeLeading(OF, null), proposeLeading({ parts: ['erp', 'shop'], leading: 'crm' }, null), proposeLeading({ parts: ['erp'], leading: 'erp' }, null)]).toEqual([entered('crm'), entered('erp'), null])
    // two of three records are no reason
    expect(proposeLeading(OF, { compared: 3, differ: 1, parts: { crm: { there: 3, filled: 1, newest: 0 }, erp: { there: 3, filled: 3, newest: 1 } } })).toEqual(entered('crm'))
    expect(proposeLeading(OF, { compared: 0, differ: 0, parts: {} })).toEqual(entered('crm'))
  })
  test('of three systems the fullest', () => {
    const three = numbers([500, 0], [600, 0])
    expect(proposeLeading({ parts: ['crm', 'erp', 'shop'], leading: 'crm' }, { ...three, parts: { ...three.parts, shop: { there: 200, filled: 180, newest: 0 } } })!.part).toBe('shop')
  })
})

test('the column with the last change is known by its name and by what it holds', () => {
  const column = (name: string, kind: 'moment' | 'date' | 'text' | 'integer') => ({ name, kind })
  const found = (...columns: Array<ReturnType<typeof column>>) => lastChangeIn(columns)?.name ?? null
  expect([found(column('created_at', 'moment'), column('UpdatedAt', 'moment')), found(column('AEDAT', 'date'), column('last_modified', 'moment')), found(column('LAEDA', 'date')), found(column('changed', 'text')), found(column('created_at', 'moment')), found()])
    .toEqual(['UpdatedAt', 'last_modified', 'LAEDA', null, null, null])
})

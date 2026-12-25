import { describe, expect, test } from 'bun:test'
import { entryOfName, mapTypes, pythonOf, typescriptOf } from '../index.ts'
import { entry, mapOf, TODAY } from './entries.ts'

const namesOf = (map: ReturnType<typeof mapOf>, drafts = false): string[] => mapTypes(map, { drafts, day: TODAY }).entries.flatMap(({ parts }) => parts.map(({ name }) => name))

describe('the names', () => {
  test('come from the ids, and say what is an input and what an output', () => {
    expect(namesOf(mapOf(entry('object', 'order-line'), entry('read', 'get-order'), entry('rule', 'may-refund'), entry('action', 'book-refund', { output: undefined }), entry('object', '2024-orders')))).toEqual(['_2024Orders', 'OrderLine', 'GetOrderInput', 'GetOrderOutput', 'MayRefundInput', 'MayRefundOutput', 'BookRefundInput'])
  })

  test('two entries that would have the same name both get a longer one, so that a name never means another entry than before', () => {
    expect(namesOf(mapOf(entry('object', 'a-1'), entry('object', 'a1')))).toEqual(['A_1_Object', 'A1_Object'])
    expect(namesOf(mapOf(entry('object', 'a1'), entry('object', 'a--1'), entry('object', 'b')))).toEqual(['A__1_Object', 'A1_Object', 'B'])
    // of two kinds
    expect(namesOf(mapOf(entry('read', 'refund'), entry('action', 'refund')))).toEqual(['Refund_ReadInput', 'Refund_ReadOutput', 'Refund_ActionInput', 'Refund_ActionOutput'])
    expect(namesOf(mapOf(entry('object', 'refund-input'), entry('action', 'refund')))).toEqual(['Refund_Input_Object', 'Refund_ActionInput', 'Refund_ActionOutput'])
    // in the order in which nobody wrote them, the names are the same
    expect(namesOf(mapOf(entry('object', 'a1'), entry('object', 'a-1')))).toEqual(['A_1_Object', 'A1_Object'])
  })

  test('that the files use themselves are not taken', () => {
    expect(namesOf(mapOf(entry('object', 'day'), entry('object', 'none'), entry('object', 'objects'), entry('object', 'array')))).toEqual(['Array_Object', 'Day_Object', 'None_Object', 'Objects_Object'])
  })

  test('of a draft say so, also beside an approved entry whose id ends with that word', () => {
    const map = mapOf(entry('object', 'invoice', {}, 'draft'), entry('read', 'get-invoice', {}, 'tested'), entry('object', 'customer'))
    expect(namesOf(map)).toEqual(['Customer'])
    expect(namesOf(map, true)).toEqual(['Customer', 'InvoiceDraft', 'GetInvoiceDraftInput', 'GetInvoiceDraftOutput'])
    expect(namesOf(mapOf(entry('object', 'invoice', {}, 'draft'), entry('object', 'invoice-draft')), true)).toEqual(['Invoice_ObjectDraft', 'Invoice_Draft_Object'])
  })

  test('lead back to their entry', () => {
    const map = mapOf(entry('object', 'a-1'), entry('read', 'get-invoice'), entry('link', 'get-invoice-link'))
    const found = (name: string) => {
      const one = entryOfName(map, name)
      return one && [one.entry.content.id, one.asDraft]
    }
    expect(['A1', 'A_1_Object', 'GetInvoiceOutput', 'GetInvoiceDraftInput', 'GetInvoice', 'GetInvoiceLink', 'Nobody'].map(found)).toEqual([['a-1', false], ['a-1', false], ['get-invoice', false], ['get-invoice', true], null, null, null])
  })
})

describe('what is not there, and why', () => {
  test('a draft, and an entry that cannot be read', () => {
    const broken = { fields: { total: { type: 'number' } } }
    const { left, entries } = mapTypes(mapOf(entry('object', 'invoice', {}, 'draft'), entry('object', 'order', broken), entry('object', 'empty', { fields: {} }), entry('read', 'no-output', { output: undefined })), { drafts: false, day: TODAY })
    expect(entries).toEqual([])
    expect(left.map(({ key, why }) => [key, why])).toEqual([['object/empty', 'not_readable'], ['object/invoice', 'draft'], ['object/order', 'not_readable'], ['read/no-output', 'not_readable']])
    expect(left[2]!.says).toStartWith('Field "total": There is no type "number"')
  })

  test('outdated: its state, or its last day is over. A first day that has not come yet stops nothing', () => {
    const { entries } = mapTypes(mapOf(entry('object', 'a', {}, 'outdated', 'The column status is gone.'), entry('object', 'b', {}, 'outdated'), entry('object', 'c', { valid: { from: '2026-01-01', until: '2026-12-24' } }), entry('object', 'd', { valid: { from: '2026-01-01', until: TODAY } }), entry('object', 'e', { valid: { from: '2027-01-01', until: null } })), { drafts: true, day: TODAY })
    expect(entries.map(({ id, outdated, from }) => [id, outdated, from])).toEqual([
      ['a', 'The column status is gone.', null],
      ['b', 'Its source has changed since it was approved.', null],
      ['c', 'It held until 2026-12-24, and it is 2026-12-25.', null],
      ['d', null, null],
      ['e', null, '2027-01-01'],
    ])
  })
})

test('an approved link stands at the field, and a draft of one does not', () => {
  const link = (id: string, field: string, state: 'approved' | 'draft') => entry('link', id, { from: { object: 'invoice', fields: [field] }, to: { object: 'customer', fields: ['id'] }, when: { field: 'type', equals: 1 } }, state)
  const map = mapOf(entry('object', 'invoice', { fields: { customer: { type: 'string' }, payer: { type: 'string' } } }), entry('object', 'customer'), link('invoice-customer', 'customer', 'approved'), link('invoice-payer', 'payer', 'draft'))
  const types = mapTypes(map, { drafts: true, day: TODAY })
  for (const text of [typescriptOf(types, ['x']), pythonOf(types, ['x'])]) {
    expect(text).toMatch(/The same as customer\.id, when type is 1\.( \*\/)?\n +customer: str/)
    expect(text.split('The same as').length).toBe(2)
  }
})

test('nothing approved: both files are there and say so by being empty', () => {
  const types = mapTypes(mapOf(), { drafts: false, day: TODAY })
  expect(typescriptOf(types, ['Head'])).toContain('export interface Objects {\n}\n')
  expect(pythonOf(types, ['Head'])).toStartWith('"""Head"""\n# ruff: noqa\nimport typing as _t\n')
})

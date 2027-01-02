import { expect, test } from 'bun:test'
import { otherRecords } from '../other-record.ts'
import type { Approval } from '../words.ts'

const record = (key: string, values: Record<string, unknown>) => ({ key, name: 'Anna Miller', values })
const puts = (...all: Array<[string[], unknown]>) => all.map(([path, value]) => ({ path, value }))
const one: Approval['oneOf'][number] = {
  paths: [['customer', 'id'], ['copies', '1']], by: 'name', name: 'Anna Miller', more: 0, tells: 'nothing', said: null, isTheirs: false, isCut: false, fields: { titles: {}, forms: {} },
  took: record('K-1', { city: 'Hamburg' }),
  others: [{ ...record('K-2', { address: { city: 'Berlin' } }), puts: puts([['customer', 'id'], 'K-2'], [['copies', '1'], 'K-2']) }, { ...record('K-3', { customerNumber: 'K-3' }), puts: puts([['customer', 'id'], 'K-3'], [['copies', '1'], 'K-3']) }],
}
const input = { customer: { id: 'K-1', street: 'Lindenstrasse 5' }, copies: ['K-9', 'K-1'], note: null }
const view = { agent: 'clerk', takesBack: false, input, oneOf: [one] }

test('each of the others, with what people know it by, and the whole input with it', () => {
  expect(otherRecords(view)).toEqual([
    { key: 'K-2', name: 'K-2 (Berlin)', took: 'K-1', wanted: { customer: { id: 'K-2', street: 'Lindenstrasse 5' }, copies: ['K-9', 'K-2'], note: null } },
    { key: 'K-3', name: 'K-3', took: 'K-1', wanted: { customer: { id: 'K-3', street: 'Lindenstrasse 5' }, copies: ['K-9', 'K-3'], note: null } },
  ])
  // what the page has stays as it is
  expect(input.customer.id).toBe('K-1')
})

test('none where nobody could take it, where nobody has said a name, and where its place is not known or not there', () => {
  const of = (change: Partial<typeof one>) => otherRecords({ ...view, oneOf: [{ ...one, ...change }] })
  expect([otherRecords({ ...view, agent: null }), otherRecords({ ...view, takesBack: true }), of({ by: 'list', name: null }), of({ others: [] })]).toEqual([[], [], [], []])
  const [second] = one.others as [(typeof one.others)[number]]
  expect(of({ others: [{ ...second, puts: null }, { ...second, puts: [] }, { ...second, puts: puts([['customer', 'number'], 'K-2']) }, { ...second, puts: puts([['customer'], 'K-2']) }, { ...second, puts: puts([['customer', 'id', 'x'], 'K-2']) }] })).toEqual([])
})

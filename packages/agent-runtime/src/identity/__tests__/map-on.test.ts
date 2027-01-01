/** What of the company map stands on a connection, before somebody takes it away (USE-7, #2471). */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { mapOnConnection } from '../index.ts'

const HEAD = { owner: 'Sales', approved: null, valid: { from: null, until: null }, sources: [] }
const object = (id: string, title: string, connection: string | null) => ({ ...HEAD, id, title, key: ['no'], table: id, fields: { no: { type: 'string' }, amount: { type: 'number' }, day: { type: 'string', format: 'date' } }, ...(connection && { questions: { connection } }) })
const company = (): AgentPackage => {
  const pkg = refundsPackage()
  Object.assign(pkg, {
    objects: Object.fromEntries([object('account', 'Account', null), object('kna1', 'Debtor', null), object('vbak', 'Sales order', 'erp'), object('ticket', 'Ticket', 'desk'), object('note', 'Note', null)].map((one) => [one.id, one])),
    things: {
      customer: { ...HEAD, id: 'customer', title: 'Customer', leading: 'crm', in: { crm: { object: 'account', key: 'no' }, erp: { object: 'kna1', key: 'no' } } },
      order: { ...HEAD, id: 'order', title: 'Order', in: { orders: { source: 'erp', object: 'vbak', key: 'no' } } },
    },
    links: {
      'order-debtor': { ...HEAD, id: 'order-debtor', title: 'The customer of an order', kind: 'many_to_one', from: { object: 'vbak', fields: ['no'] }, to: { object: 'kna1', fields: ['no'] } },
      'ticket-customer': { ...HEAD, id: 'ticket-customer', title: 'The customer of a ticket', kind: 'many_to_one', from: { object: 'ticket', fields: ['no'] }, to: { thing: 'customer' } },
    },
    numbers: { turnover: { ...HEAD, id: 'turnover', title: 'Turnover', object: 'vbak', formula: 'sum(amount)', day: 'day' } },
  })
  Object.assign(pkg.connections!.connections, Object.fromEntries(['crm', 'erp', 'desk', 'unused'].map((name) => [name, { kind: 'sql' }])))
  return pkg
}
const on = (connection: string, pkg = company(), identities: Parameters<typeof mapOnConnection>[1] = [], isActive = true) =>
  mapOnConnection([{ pkg, isActive }], identities, connection).map(({ kind, id, others, goesOn }) => [kind, id, others.join(' '), goesOn])

test('things, numbers, links and single tables, with what else each one needs and whether it goes on without this one', () => {
  expect(on('erp')).toEqual([
    ['thing', 'customer', 'crm', true], ['thing', 'order', '', false], ['number', 'turnover', '', false], ['link', 'order-debtor', '', false],
  ])
  // a link to a thing goes to the part that leads
  expect(on('crm')).toEqual([['thing', 'customer', 'erp', true], ['link', 'ticket-customer', 'desk', false]])
  // a table that is no part of a thing stands for itself, and one of which nobody can ask anything stands nowhere
  expect(on('desk')).toEqual([['link', 'ticket-customer', 'crm', false], ['object', 'ticket', '', false]])
  for (const nothing of ['unused', 'ledgerly', 'orders', 'no-such']) expect(on(nothing)).toEqual([])
  expect(mapOnConnection([{ pkg: company(), isActive: true }], [], 'erp')[0]).toEqual({ kind: 'thing', id: 'customer', title: 'Customer', package: company().manifest.title, others: ['crm'], goesOn: true })
})

test('only of what new runs take, and under the name to which an agent of the package is led', () => {
  expect(on('erp', company(), [], false)).toEqual([])
  const led = [{ kind: 'agent' as const, package: 'refunds', id: 'refund-agent', connections: { erp: 'erp-north', crm: 'crm' } }]
  expect(on('erp-north', company(), led)).toEqual(on('erp'))
  expect(on('erp', company(), led)).toEqual([])
  // one of them has it here, the other one elsewhere
  const both = [...led, { ...led[0]!, id: 'reader', connections: { erp: 'erp' } }]
  expect(on('erp', company(), both)).toEqual(on('erp'))
  // what another package is led to says nothing of this one
  expect(on('erp', company(), [{ ...led[0]!, package: 'others' }])).toHaveLength(4)
})

test('an area in which no package has a map has nothing to say', () => {
  expect(on('ledgerly', Object.assign(refundsPackage(), { objects: {}, things: {} }))).toEqual([])
})

import { expect, test } from 'bun:test'
import { type Sent, wantedOf } from '../releases.ts'

const needs = (name: string, over: Partial<Sent['packages'][number]>): Sent['packages'][number] => ({ package: name, systems: [], leftOut: [], roles: [], models: [], features: [], ...over })
const crm = { name: 'crm', system: 'hubspot', begins: null } as const
const sentLast = (...packages: Sent['packages']): Sent => ({ keys: [], packages })

test('of two packages with a connection of the same name, the one that was sent last says what is behind it, also that nothing is', () => {
  const [hubspot, sql, support] = [needs('sales', { systems: [crm] }), needs('one-customer', { leftOut: ['crm', 'erp'] }), needs('support', { leftOut: ['erp', 'desk'] })]
  const names = (sent: Sent) => ({ systems: wantedOf(sent).systems.map(({ name }) => name), leftOut: wantedOf(sent).leftOut })
  // its own kind of connection is not in the way of the release that comes after it
  expect(names(sentLast(sql, hubspot))).toEqual({ systems: ['ledgerly'], leftOut: ['crm', 'erp'] })
  expect(names(sentLast(hubspot, sql))).toEqual({ systems: ['ledgerly', 'crm'], leftOut: ['erp'] })
  expect(names(sentLast(support, hubspot, sql))).toEqual({ systems: ['ledgerly', 'crm'], leftOut: ['desk', 'erp'] })
})

test('the ledger is there before anything is sent, and goes only where a package has another connection of this name', () => {
  expect(wantedOf(sentLast())).toEqual({ systems: [{ name: 'ledgerly', system: 'ledgerly', begins: null }], leftOut: [], roles: [], models: [], features: [] })
  expect(wantedOf(sentLast(needs('books', { leftOut: ['ledgerly'] })))).toMatchObject({ systems: [], leftOut: ['ledgerly'] })
})

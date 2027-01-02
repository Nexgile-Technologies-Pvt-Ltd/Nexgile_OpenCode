/** What is said in place of a number when too many rows have no partner (#2461). In the running service: `missing.integration.ts`. */
import { expect, test } from 'bun:test'
import type { PartnersFound } from '@nexgile/data-across/run'
import { missingOf, noNumber } from '../partners.ts'

const NAMES: Record<string, string> = { a: 'CRM', b: 'Support' }
const messageOf = (of: string, partner: string): string => {
  const found: PartnersFound[] = [{ kind: 'lost', of: { connection: 'a', object: 'account', title: of }, partner: { connection: 'b', object: 'client', title: partner }, missing: { beside: 2, no_number: 20 }, rows: 100, without: 31, keys: 31, share: 31, level: 'no_number' }]
  return noNumber(missingOf(found, (connection) => NAMES[connection]!), found)!.message
}

test('what can be asked in its place is said by the names of the two', () => {
  expect(messageOf('Account', 'Client')).toContain('the same about "Account" alone, without anything of "Client", or which rows of "Account" have no "Client".')
})
test('and with their systems, where both call it the same', () => {
  expect(messageOf('Customer', 'Customer')).toContain('the same about "Customer" in "CRM" alone, without anything of "Customer" in "Support", or which rows of "Customer" in "CRM" have no "Customer" in "Support".')
})

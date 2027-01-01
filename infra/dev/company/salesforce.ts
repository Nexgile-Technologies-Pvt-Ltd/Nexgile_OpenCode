/**
 * Salesforce of Lumina Lamps: the companies that the sellers work on, and what they hope to sell. Its amounts are in euros, also for a customer who pays in
 * dollars. Every tenth account has no number.
 */
import { wholeId } from '../fake-apps/salesforce/objects.ts'
import { accountNo } from './crm.ts'
import { money, textOfDay } from './numbers.ts'
import { columns, type Table } from './tables.ts'
import { type Company, ONLY_IN } from './truth.ts'

/** As the made-up Salesforce numbers what it begins with. */
const FIRST = 100_000
export const accountId = (at: number): string => wholeId('001', FIRST + at)
export const opportunityId = (no: number): string => wholeId('006', FIRST + no - 1)

export function salesforceTables({ customers, salesforce, opportunities }: Company): Table[] {
  const schema = 'salesforce'
  const placeOf = new Map(salesforce.map(({ customer }, at) => [customer, at]))
  return [
    {
      schema, name: 'Account', key: ['Id'], columns: columns({ Id: 'text:18', 'Name!': 'text:80', AccountNumber: 'text:40', BillingStreet: 'text:80', BillingPostalCode: 'text:20', BillingCity: 'text:40', BillingCountry: 'text:40', Phone: 'text:40' }),
      rows(put) { for (const [at, { customer, hasNumber }] of salesforce.entries()) { const { no, name, street, house, town, country, phone } = customers[customer]!; put(accountId(at), name.full, hasNumber ? accountNo(no) : null, `${street} ${house}`, town.code, town.name, country, phone) } },
    },
    {
      schema, name: 'Opportunity', key: ['Id'], columns: columns({ Id: 'text:18', 'AccountId!': 'text:18', 'Name!': 'text:80', 'StageName!': 'text:40', 'Amount!': 'money', 'CloseDate!': 'date' }), links: [{ columns: ['AccountId'], to: 'Account', toColumns: ['Id'] }],
      rows(put) { const subjects = ['New halls', 'Lobby', 'Showroom', 'Spring order', 'Office floor']; for (const { no, customer, stage, cents, closes } of opportunities) put(opportunityId(no), accountId(placeOf.get(customer)!), `${no === 7 ? ONLY_IN.salesforce : subjects[no % subjects.length]} ${no}`, stage, money(cents), textOfDay(closes)) },
    },
  ]
}
/** The same rows as what the made-up Salesforce begins with: a number is a number, what is empty is not there, and a record names another one by its key. */
export const salesforceRecords = (company: Company): Record<string, Array<Record<string, string | number>>> => Object.fromEntries(salesforceTables(company).map((table) => {
  const records: Array<Record<string, string | number>> = []
  const isReference = (name: string): boolean => (table.links ?? []).some(({ columns }) => columns.includes(name))
  table.rows((...values) => void records.push(Object.fromEntries(table.columns.flatMap(({ name, kind }, at) => {
    const value = values[at]
    return value === null || value === undefined ? [] : [[name === 'Id' ? 'key' : name, kind === 'money' ? Number(value) : isReference(name) ? `@${value}` : value]]
  }))), 0, 1)
  return [table.name, records]
}))

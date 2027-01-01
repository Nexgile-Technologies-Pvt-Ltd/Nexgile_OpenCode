/** Proposals for the map held against the right one: a planted mistake of each kind is found (PRV-2, #2477). */
import { expect, test } from 'bun:test'
import { entriesOf, rightPairs } from '../../../infra/dev/company/right-map.ts'
import { makeCompany } from '../../../infra/dev/company/truth.ts'
import { countProposals, leftOutTables, type Drafted, type DraftedThing, type Place } from '../proposals.ts'

const company = makeCompany()
const place = (system: Place['system'], table: string, ...columns: string[]): Place => ({ system, table, columns })
const DIGITS = { only: 'digits', zeros: 'none' } as const
const ACCOUNTS = { ...place('crm', 'accounts', 'account_no'), rule: DIGITS }
const CUSTOMERS = { ...place('erp', 'KNA1', 'KUNNR'), rule: DIGITS }
const CUSTOMER = { parts: [ACCOUNTS, CUSTOMERS, { ...place('support', 'clients', 'ref'), rule: DIGITS }, { ...place('salesforce', 'Account', 'AccountNumber'), rule: DIGITS }] }

/** The keys of the two sides as each system writes them. */
const KEYS: Record<string, string[][]> = { accounts: [['C-001001'], ['C-001002'], ['C-001003']], KNA1: [['0000001001'], ['0000001002'], ['0000009999']], clients: [['c1001'], ['C-1003'], ['c 1002']], Account: [['C-001001'], ['C-001002']] }
const keysOf = async ({ table }: Place) => KEYS[table] ?? []
const count = (more: Partial<Drafted>) => countProposals({ tables: [], links: [], things: [], across: [], pairs: {}, ...more }, company, keysOf)

test('a table that belongs in no map is a wrong proposal, and one that nobody proposes is missing', async () => {
  const { counts } = await count({ tables: [{ system: 'crm', table: 'accounts' }, { system: 'crm', table: 'orders_export' }, { system: 'erp', table: 'v_sales_month' }] })
  expect(counts.tables).toMatchObject({ proposed: 3, right: 1, found: 1, of: 22, wrong: ['crm: orders_export', 'erp: v_sales_month'] })
  expect(counts.tables.missing).toHaveLength(21)
  expect(counts.tables.missing).toContain('erp: VBAK')
  // the list of what is left out and the map do not hold the same table
  const inMap = new Set([...entriesOf('objects').values()].map(({ table }) => table.split('.').at(-1)))
  expect(leftOutTables().filter((table) => inMap.has(table))).toEqual([])
})

test('a link is right from either side and to any part of the same thing, and wrong with another column', async () => {
  const order = place('erp', 'VBAK', 'KUNNR')
  const { counts } = await count({ links: [{ from: order, to: place('erp', 'KNA1', 'KUNNR') }, { from: place('erp', 'KNA1', 'KUNNR'), to: order }, { from: place('erp', 'VBAK', 'VBELN'), to: place('erp', 'KNA1', 'KUNNR') }] })
  expect(counts.links).toMatchObject({ proposed: 3, right: 2, found: 1, wrong: ['erp: VBAK(VBELN) → erp: KNA1(KUNNR)'] })
  const parcels = place('warehouse', 'SHIPMENTS', 'CUSTOMER_KEY')
  const across = (await count({ across: [{ from: parcels, to: place('crm', 'accounts', 'account_no') }, { from: parcels, to: place('erp', 'MARA', 'MATNR') }] })).counts.links_across
  expect(across).toMatchObject({ proposed: 2, right: 1, found: 1, wrong: ['warehouse: SHIPMENTS(CUSTOMER_KEY) → erp: MARA(MATNR)'] })
  expect(across.missing).not.toContain('parcel-customer')
  expect(across.missing).toContain('parcel-order')
})

test('a thing with a part too many or too few is not right', async () => {
  expect((await count({ things: [CUSTOMER] })).counts).toMatchObject({ things: { proposed: 1, right: 1, found: 1, of: 2, missing: ['return'] }, keys: { proposed: 3, right: 3, of: 4, wrong: [] } })
  const few = (await count({ things: [{ parts: CUSTOMER.parts.slice(0, 3) }] })).counts
  expect(few).toMatchObject({ things: { right: 0, missing: ['customer', 'return'] }, keys: { proposed: 0, missing: ['customer', 'return'] } })
  const many = (await count({ things: [{ parts: [...CUSTOMER.parts, { ...place('warehouse', 'SHIPMENTS', 'CUSTOMER_KEY'), rule: DIGITS }] }] })).counts.things
  expect(many).toMatchObject({ right: 0, wrong: ['crm: accounts = erp: KNA1 = support: clients = salesforce: Account = warehouse: SHIPMENTS'] })
})

test('a rule of a key is right by what it puts together, and not by how it is written', async () => {
  const withRule = (rule: DraftedThing['parts'][number]['rule']) => count({ things: [{ parts: CUSTOMER.parts.map((part) => (part.table === 'accounts' ? { ...part, rule } : part)) }] })
  expect((await withRule({ strip: 'C-', zeros: 'none' })).counts.keys).toMatchObject({ right: 3, wrong: [] })
  // the zeros stay, so nobody finds a partner
  expect((await withRule({ only: 'digits' })).counts.keys).toMatchObject({ right: 0, proposed: 3 })
  // another column holds another number, also when every key finds a partner
  const other = { parts: [ACCOUNTS, { ...CUSTOMERS, columns: ['BPEXT'] }, ...CUSTOMER.parts.slice(2)] }
  expect((await count({ things: [other] })).counts.keys).toMatchObject({ right: 2, wrong: ['crm: accounts(account_no) and erp: KNA1(BPEXT)'] })
})

test('a pair of two records that are not the same customer is found', async () => {
  const [one, two] = rightPairs(company)['client-account'].filter(({ to }) => to !== null)
  const { counts } = await count({ pairs: { 'client-account': [{ from: one!.from, to: one!.to! }, { from: two!.from, to: one!.to! }] } })
  expect(counts.pairs).toMatchObject({ proposed: 2, right: 1, wrong: [`client-account: ${two!.from} is not ${one!.to}`] })
  const stranger = rightPairs(company)['client-account'].find(({ to }) => to === null)!
  expect((await count({ pairs: { 'client-account': [{ from: stranger.from, to: one!.to! }] } })).counts.pairs.right).toBe(0)
})

test('the share of right proposals has every entry in it, and no pair of records', async () => {
  const { right, proposed } = await count({ tables: [{ system: 'crm', table: 'accounts' }, { system: 'crm', table: 'orders_export' }], things: [CUSTOMER], pairs: { 'client-account': [{ from: 'x', to: 'y' }] } })
  expect([right, proposed]).toEqual([5, 6])
})

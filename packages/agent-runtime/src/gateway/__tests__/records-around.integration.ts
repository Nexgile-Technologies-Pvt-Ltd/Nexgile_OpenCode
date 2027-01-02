/** From a thing in the facts of a knowledge base to its records in the systems (USE-7, #2471): each source is asked live, with the rights of whoever looks, and nothing of it is kept. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Asker } from '../../knowledge-bases/rights.ts'
import { type DocumentsWorld, documentsWorld, KIM, MIA, OLIVIA, OLIVIAS_PROGRAM } from './documents-world.ts'

let w: DocumentsWorld
const around = (who: Asker, names: string[], kind = 'Customer') => w.desk.around('finance', who, w.base, { names, kind })
/** One of the lists that the page offers. */
const listOf = async (who: Asker, name: string, link: string) => {
  const { kinds } = await w.desk.view('finance', OLIVIA, w.base)
  return w.desk.listAround('finance', who, w.base, { names: [name], kind: 'Customer' }, { kind: kinds.find(({ thing }) => thing === 'customer')!.id, link })
}
const no = (work: Promise<unknown>) => work.then(() => null, ({ code }: { code: string }) => code)
const events = async (): Promise<Array<Record<string, unknown>>> => (await w.people.sql`select actor_id, details from area_events where type = 'base.records_seen' order by number`).map(({ actor_id: by, details }: any) => ({ by, ...details }))
const AWAY = { kind: 'not_known', code: 'connection', message: 'gone' } as const
/** While it works, this connection gives no answer. */
async function without(connection: string, work: () => Promise<void>): Promise<void> {
  const { connectors } = w.parts
  w.parts.connectors = { of: async (area, name) => { const one = await connectors.of(area, name); return name === connection ? Object.assign(Object.create(one!) as NonNullable<typeof one>, { read: async () => AWAY as never }) : one } }
  w.restart()
  try { await work() } finally { w.parts.connectors = connectors; w.restart() }
}
/** While it works, the map is another one. */
async function mapped(change: (pkg: AgentPackage) => void, work: () => Promise<void>): Promise<void> {
  const before = w.package
  w.package = structuredClone(before)
  change(w.package)
  w.restart()
  try { await work() } finally { w.package = before; w.restart() }
}

beforeAll(async () => {
  w = await documentsWorld()
  for (const thing of ['customer', 'order']) await w.desk.add('finance', OLIVIA, w.base, { package: 'figures', thing })
}, 120_000)
afterAll(() => w?.drop(), 60_000)

describe('one record', () => {
  test('stands there as its source has it now, with the fields that agents may show, and says which lists name it', async () => {
    const { found, closed } = await around(OLIVIA, ['Alder Tools'])
    const row = w.rows.customer.find(({ customer_no }) => customer_no === 'C-0001')!
    expect(closed).toEqual([])
    expect(found).toMatchObject([{ package: 'figures', thing: 'customer', title: 'Customer', connection: 'crm', hasMore: false, records: [{ key: 'C-0001', name: 'Alder Tools', town: row.city }] }])
    const [{ sources, lists }] = found as [(typeof found)[number]]
    expect(sources.map(({ title, connection, state, hasMore }) => [title, connection, state, hasMore])).toEqual([['Customers', 'crm', 'there', false]])
    // `contact` is "never", so neither its value nor its name is there
    expect(sources[0]!.columns.map(({ name, reads }) => [name, reads])).toEqual([['customer_no', 'text'], ['name', 'text'], ['segment', 'text'], ['city', 'text'], ['since', 'text'], ['blocked', 'flag']])
    expect(sources[0]!.rows).toEqual([[row.customer_no, row.name, row.segment, row.city, row.since, 'false'] as string[]])
    expect(lists.toSorted((a, b) => (a.link < b.link ? -1 : 1))).toEqual([
      { link: 'invoice-customer', title: 'Invoices', how: 'is paid by', connection: 'crm' }, { link: 'order-customer', title: 'Orders', how: 'was ordered by', connection: 'warehouse' },
    ])
    // the next look has what stands there then
    await w.customers("update $customers set ort01 = 'Kiel' where cust_id = 'C-0001'")
    expect((await around(OLIVIA, ['C-0001'])).found[0]!.sources[0]!.rows[0]![3]).toBe('Kiel')
    await w.customers(`update $customers set ort01 = '${row.city}' where cust_id = 'C-0001'`)
  })

  test('is found by the first of its names that the source knows, and among the things that are called as its kind is', async () => {
    const thingsOf = async (names: string[], kind?: string) => (await around(OLIVIA, names, kind)).found.map(({ thing, records }) => [thing, ...records.map(({ key }) => key)])
    expect(await thingsOf(['the one from Hamburg', 'C-0002', 'C-0001'])).toEqual([['customer', 'C-0002']])
    expect(await thingsOf(['O-000001'], 'Order')).toEqual([['order', 'O-000001']])
    // no thing of the map is called so, so all of them are looked for
    expect(await thingsOf(['O-000001'], 'Auftrag')).toEqual([['order', 'O-000001']])
    expect(await thingsOf(['O-000001'], ' CUSTOMER ')).toEqual([])
    expect(await thingsOf(['the pump P-17'], 'Pump')).toEqual([])
  })

  test('a name of two is shown with both, and no source is asked for more', async () => {
    await w.customers("insert into $customers (cust_id, name1, seg, ort01, crea_dt, blkd, mail) values ('C-0701', 'Zwilling Technik GmbH', 'trade', 'Ulm', '2026-01-02', false, 'a@b.test'), ('C-0702', 'Zwilling Technik GmbH', 'web', 'Bonn', '2026-01-02', true, 'c@d.test')")
    const { found } = await around(OLIVIA, ['Zwilling Technik GmbH'])
    expect(found.map(({ records, sources, lists }) => [records, sources, lists])).toEqual([[[{ key: 'C-0701', name: 'Zwilling Technik GmbH', town: 'Ulm' }, { key: 'C-0702', name: 'Zwilling Technik GmbH', town: 'Bonn' }], [], []]])
    expect(await listOf(OLIVIA, 'Zwilling Technik GmbH', 'order-customer')).toBeNull()
  })
})

describe('the lists whose rows name it', () => {
  const ordersOf = (no: string) => w.rows.order.filter(({ customer }) => customer === no)
  /** The customer with the most orders, and one with a few. */
  const busiest = () => [...Map.groupBy(w.rows.order, ({ customer }) => customer as string)].toSorted(([, a], [, b]) => b.length - a.length)
  test('give their first rows, with the rights of whoever looks', async () => {
    const [no, orders] = busiest().find(([, all]) => all.some(({ region }) => region === 'DE') && all.some(({ region }) => region !== 'DE') && all.length <= 20)!
    const seen = async (who: Asker, link: string) => { const list = await listOf(who, no, link); return list && { ...list, rows: list.rows.map(([id]) => id).toSorted(), columns: list.columns.map(({ name }) => name) } }
    expect(await seen(OLIVIA, 'order-customer')).toEqual({
      title: 'Orders', connection: 'warehouse', state: 'there', hasMore: false, rows: orders.map(({ order_no }) => order_no as string).toSorted(),
      columns: ['order_no', 'order_day', 'customer', 'region', 'net_amount', 'state', 'promised_day', 'shipped_day'],
    })
    // Mia sells in Germany: she sees those orders, hears nothing of the others, and that there are invoices neither
    expect((await seen(MIA, 'order-customer'))!.rows).toEqual(orders.filter(({ region }) => region === 'DE').map(({ order_no }) => order_no as string).toSorted())
    expect((await around(MIA, [no])).found[0]!.lists.map(({ link }) => link)).toEqual(['order-customer'])
    expect(await listOf(MIA, no, 'invoice-customer')).toBeNull()
    const invoices = await listOf(OLIVIA, no, 'invoice-customer')
    expect(invoices!.columns.find(({ name }) => name === 'amount')).toEqual({ name: 'amount', title: expect.any(String), reads: 'amount', currency: null, currencyField: 'currency' })
  })

  test('with more rows than a page has they say so, and a record without one says that, too', async () => {
    const [no] = busiest()[0]!
    await w.shop.unsafe(`insert into ${w.place('order')} (ord_no, ord_ts, cust_id, rep_mail, ctry_cd, net_amt, st) select 'O-9' || lpad(n::text, 5, '0'), ord_ts, cust_id, rep_mail, ctry_cd, net_amt, st from (select * from ${w.place('order')} where cust_id = '${no}' limit 1) one, generate_series(1, 25) n`)
    const many = await listOf(OLIVIA, no, 'order-customer')
    expect([many!.rows.length, many!.hasMore]).toEqual([20, true])
    await w.shop.unsafe(`delete from ${w.place('order')} where ord_no like 'O-9%'`)
    await w.customers("insert into $customers (cust_id, name1, seg, ort01, crea_dt, blkd, mail) values ('C-0800', 'Neu GmbH', 'trade', 'Ulm', '2026-01-02', false, 'a@b.test')")
    expect(await listOf(OLIVIA, 'C-0800', 'order-customer')).toMatchObject({ state: 'none', rows: [], hasMore: false })
  })

  test('of a link that holds for some rows, only those are there', () => mapped((pkg) => { pkg.links['order-customer']!.when = { field: 'state', equals: 'shipped' } }, async () => {
    const [no, orders] = busiest().find(([, all]) => all.length <= 20 && new Set(all.map(({ state }) => state)).size > 1)!
    const list = await listOf(OLIVIA, no, 'order-customer')
    expect(list!.rows.map(([id]) => id).toSorted()).toEqual(orders.filter(({ state }) => state === 'shipped').map(({ order_no }) => order_no as string).toSorted())
    expect(ordersOf(no).length).toBeGreaterThan(list!.rows.length)
  }))
})

describe('a thing in two sources', () => {
  const withDebtors = (work: () => Promise<void>) => mapped((pkg) => {
    const { questions, ...stands } = pkg.objects.customer!
    pkg.objects.debtor = {
      ...stands, id: 'debtor', title: 'Debtors of the ERP', table: 'trade.debtors', key: ['kunnr'],
      fields: {
        kunnr: { type: 'string', title: 'Debtor', agents_may: ['show', 'join'] }, credit: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', agents_may: ['show'] },
        since: { type: 'string', format: 'date', title: 'Since', agents_may: ['show'] }, merged_into: { type: 'string', title: 'Joined with', agents_may: ['join'] }, secret_note: { type: 'string', title: 'Note', agents_may: 'never' },
      },
      questions: { ...questions!, rows: [{ who: 'role:finance-lead', all: true }] },
    } as unknown as AgentPackage['objects'][string]
    const customer = pkg.things.customer as unknown as { in: Record<string, unknown> }
    customer.in.erp = { source: 'crm', object: 'debtor', key: 'kunnr', zeros: 'none', moved_to: 'merged_into' }
  }, work)
  beforeAll(async () => {
    await w.crm.unsafe("create table trade.debtors (kunnr text primary key, credit numeric(14, 2), since date, merged_into text, secret_note text); grant select on trade.debtors to public; insert into trade.debtors values ('0000000001', 5000, '2020-01-01', null, 'hush'), ('0000000901', 10, '2010-01-01', '0000000001', 'old'), ('0000000003', 7, '2021-01-01', null, 'x')")
  })

  test('is the same one in each, also where its key is written in another way, and an old number of it does not count', () => withDebtors(async () => {
    const [one] = (await around(OLIVIA, ['C-0001'])).found
    expect(one!.sources.map(({ title, state, rows }) => [title, state, rows.length])).toEqual([['Customers', 'there', 1], ['Debtors of the ERP', 'there', 1]])
    expect([one!.sources[1]!.columns.map(({ name }) => name), one!.sources[1]!.rows]).toEqual([['kunnr', 'credit', 'since'], [['0000000001', '5000', '2020-01-01']]])
    // one of the two systems does not know this customer
    expect((await around(OLIVIA, ['C-0002'])).found[0]!.sources.map(({ state }) => state)).toEqual(['there', 'none'])
    // and who may not see the debtors does not hear that there is such a list
    const hers = await around(MIA, ['C-0001'])
    expect(hers.found[0]!.sources.map(({ title }) => title)).toEqual(['Customers'])
    expect(JSON.stringify(hers)).not.toMatch(/[Dd]ebtor|ERP/)
  }))

  test('a part that only a match finds, or whose key takes two fields, is left out', () => withDebtors(async () => {
    const part = (w.package.things.customer as unknown as { in: Record<string, Record<string, unknown>> }).in.erp!
    for (const other of [{ source: 'crm', object: 'debtor', key: 'kunnr', match: 'customers-debtors' }, { ...part, key: ['kunnr', 'since'], moved_to: undefined }]) {
      ;(w.package.things.customer as unknown as { in: Record<string, unknown> }).in.erp = other
      w.restart()
      expect((await around(OLIVIA, ['C-0001'])).found[0]!.sources.map(({ title }) => title)).toEqual(['Customers'])
    }
  }))
})

describe('who may not', () => {
  test('see the records hears nothing, also when their source is away or stopped, and a program cannot ask', async () => {
    const before = (await events()).length
    const nothing = { found: [], closed: [] }
    expect(await around(KIM, ['C-0001', 'Alder Tools'])).toEqual(nothing)
    await without('crm', async () => { expect(await around(KIM, ['C-0001'])).toEqual(nothing) })
    const { stops } = w.parts
    w.parts.stops = { covering: async ({ connection }: { connection?: string }) => (connection === 'crm' ? { scope: 'connection' } : null) } as never
    w.restart()
    try {
      expect(await around(KIM, ['C-0001'])).toEqual(nothing)
      expect(await around(OLIVIA, ['C-0001'])).toEqual({ found: [], closed: [{ title: 'Customer', connection: 'crm', state: 'stopped' }] })
    } finally { w.parts.stops = stops; w.restart() }
    expect(await no(around(OLIVIAS_PROGRAM, ['C-0001']))).toBe('person_only')
    expect(await no(around({ kind: 'person', id: 'nobody', roles: new Set(['somebody']) }, ['C-0001']))).not.toBeNull()
    // nobody was asked, so there is nothing to write down
    expect((await events()).length).toBe(before)
  })
})

test('a source that is away is named, and the others are there', async () => {
  await without('crm', async () => { expect(await around(OLIVIA, ['C-0001'])).toEqual({ found: [], closed: [{ title: 'Customer', connection: 'crm', state: 'away' }] }) })
  await without('warehouse', async () => {
    expect((await around(OLIVIA, ['C-0001'])).found[0]!.sources.map(({ state }) => state)).toEqual(['there'])
    expect(await listOf(OLIVIA, 'C-0001', 'order-customer')).toMatchObject({ title: 'Orders', state: 'away', rows: [] })
  })
})

test('with the part off nobody is asked', async () => {
  const { mayAskAcross } = w.parts
  w.parts.mayAskAcross = () => false
  w.restart()
  try { expect([await no(around(OLIVIA, ['C-0001'])), await no(listOf(OLIVIA, 'C-0001', 'order-customer'))]).toEqual(['switched_off', 'switched_off']) } finally { Object.assign(w.parts, { mayAskAcross }); w.restart() }
})

test('the record of the area says who has looked into which system, and never at whom', async () => {
  const all = await events()
  expect(all).toContainEqual({ by: 'olivia', base: w.base, things: ['figures/customer'], connections: ['crm'], list: null })
  expect(all).toContainEqual({ by: 'mia', base: w.base, things: ['figures/customer'], connections: ['crm', 'warehouse'], list: 'order-customer' })
  expect(all.length).toBeGreaterThan(10)
  expect(await w.textsInDatabase()).not.toMatch(/Alder|Zwilling|C-0\d|O-0\d/)
})

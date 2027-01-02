/**
 * DRF-1 (#2446), #2481: a draft over two databases as they have grown in a real company (`untidy-world.ts`): lists of fixed words, amounts in a type of its own, a view that is kept, a table in
 * parts, 300 columns, and names with a quote or a bracket in them, with which no question is asked.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { untidy } from '../../across/__tests__/untidy-world.ts'
import { type DraftWorld, draftWorld, type Shop } from './draft-world.ts'

let w: DraftWorld
beforeAll(async () => {
  const crm = Promise.withResolvers<Shop>()
  w = await draftWorld({ instead: {
    crm: { tables: [], fill: async (shop) => {
      await shop.admin.query(`create table sales.accounts (account_no text primary key); insert into sales.accounts select 'C-' || n from generate_series(1, 50) n`)
      crm.resolve(shop)
    } },
    erp: { tables: [], fill: async (shop) => {
      const { admin, reader } = await crm.promise
      await untidy({ crmShop: { admin, reader }, erpShop: shop })
      await admin.query(`
        create table grown.kinds (code text primary key, title text, "Umsatz [EUR]" numeric(10, 2), made_on int);
        insert into grown.kinds values ('web', 'Im Netz', 1, 20260101), ('shop', 'Im Laden', 2, 20260102), ('It''s a gift', 'Geschenk', 3, 20260103);
        grant select on grown.kinds to ${reader}; analyze grown.kinds`)
    } },
  } })
  for (const { id } of [w.crm, w.erp]) await w.x.change(id, { seen: { schemas: ['grown'], tables: [] } })
}, 240_000)
afterAll(async () => { await w?.close() }, 60_000)

test('each column is there as what it holds, each link and number is found, and no question is refused', async () => {
  const run = await w.start()
  expect(await w.work(run.id)).toBe('asking')
  const { questions } = await w.get(run.id)
  expect(questions.map(({ options }) => options.map(({ text }) => text))).toEqual([['Kunden. Liste (neu)', 'accounts'], ['order', 'v_orders']])
  for (const { id } of questions) await w.answer(run.id, id, '1')
  expect(await w.work(run.id)).toBe('done')

  const entries = new Map((await w.entries()).map(({ key, content }) => [key, content as Record<string, any>]))
  const orders = entries.get('object/crm-order')!.fields
  expect(orders.kind).toMatchObject({ type: 'string', enum: ['web', 'shop', `It's a gift`], agents_may: ['show', 'group', 'join'] })
  expect(orders.tags).toMatchObject({ type: 'array', items: { type: 'string' } })
  for (const name of ['net', 'gross']) expect([name, orders[name]]).toEqual([name, expect.objectContaining({ format: 'decimal', agents_may: ['show', 'add_up'] })])
  // what nobody can say in a word or a number is no field, and the draft says so
  expect(Object.keys(orders)).not.toContain('doc')
  const entry = (await w.app.call(w.P.editor, 'GET', `/api/v1/orgs/${w.A}/company-map/entries/object/crm-order`)).body as CompanyMapEntry
  expect(entry.open.filter(({ text }) => text.includes('"doc"'))).toEqual([expect.objectContaining({ kind: 'warning' })])
  // a day that is kept as a number is found, whatever the column beside it is called
  expect(entries.get('object/kind')!.fields).toMatchObject({ made_on: { format: 'date', written: 'yyyymmdd' }, Umsatz_EUR: { column: 'Umsatz [EUR]' } })
  expect([...entries].filter(([key]) => key.startsWith('link/')).map(([, { source }]) => source.place).toSorted()).toEqual([
    'grown.from_file.order_no = grown.order.Order No', 'grown.order.kind = grown.kinds.code', 'grown.positions.order_no = grown.order.Order No', 'grown.shipments.order_ref = grown.orders.order_ref',
  ])
  expect(entries.get('thing/order-as-one')!.in).toEqual({ crm: { object: 'crm-order', key: 'Order_No' }, erp: { object: 'order', key: 'order_ref' } })
  expect([...entries].filter(([key]) => key.startsWith('number/')).map(([, { formula }]) => formula).toSorted()).toEqual(['count()', 'sum(net)'])
  // the months of a table in parts are no tables of their own
  expect([...entries.keys()].filter((key) => key.startsWith('object/move'))).toEqual(['object/move'])
  expect((await w.get(run.id)).leftOut.map(({ table, why }) => [table, why])).toEqual([['grown.accounts', 'same_as'], ['grown.per_kind', 'ready_made'], ['grown.v_orders', 'same_as']])
  expect(await w.w.t.admin`select reason, statement from data_questions where reason is not null`).toHaveLength(0)
}, 120_000)

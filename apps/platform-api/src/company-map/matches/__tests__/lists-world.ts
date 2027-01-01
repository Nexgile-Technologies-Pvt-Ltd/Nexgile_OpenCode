/** Two sources with made-up customers whose truth is known: the clients of Support and the customers of the CRM, each in a database of its own with an account that can only read. */
import { FIELDS, type MatchRow } from '@nexgile/data-across/match'
import { type ListsOf, makeLists } from '@nexgile/data-across/bench'
import type { DataConnection } from '@nexgile/platform-client'
import { dataWorld, openShop } from '../../../data-connections/__tests__/data-world.ts'
import type { ListOf, Reader } from '../lists.ts'
import type { MatchOf } from '../run.ts'

type Shop = Awaited<ReturnType<typeof openShop>>
const COLUMNS = { name: 'name', street: 'street', postalCode: 'postal_code', town: 'town', country: 'country', phone: 'phone', mail: 'mail', born: 'born', number: 'vat' } as const

/** The key is a number on the side of Support and a text in the CRM. */
async function fill({ admin, reader }: Shop, table: string, key: string, rows: readonly MatchRow[]): Promise<void> {
  await admin.query(`create table sales.${table} ("No" ${key} primary key, ${FIELDS.map((field) => `${COLUMNS[field]} text`).join(', ')}, changed_at timestamptz not null default timestamptz '2026-12-01 08:00:00+00'); grant select on sales.${table} to ${reader}`)
  await put({ admin }, table, rows)
}
export async function put({ admin }: Pick<Shop, 'admin'>, table: string, rows: readonly MatchRow[], changedAt = '2026-12-01 08:00:00+00'): Promise<void> {
  await admin.query(`
    insert into sales.${table} ("No", ${FIELDS.map((field) => COLUMNS[field]).join(', ')}, changed_at)
    select (r->>0)::${table === 'clients' ? 'int' : 'text'}, ${FIELDS.map((_, at) => `r->>${at + 1}`).join(', ')}, $2::timestamptz from jsonb_array_elements($1::jsonb) r
    on conflict ("No") do update set ${FIELDS.map((field) => `${COLUMNS[field]} = excluded.${COLUMNS[field]}`).join(', ')}, changed_at = excluded.changed_at`, [JSON.stringify(rows), changedAt])
}

export async function listsWorld(of: ListsOf) {
  const [x, support, crm] = await Promise.all([dataWorld(), openShop(), openShop()])
  const lists = makeLists(of)
  await Promise.all([fill(support, 'clients', 'int', lists.left), fill(crm, 'customers_of_crm', 'text', lists.right)])
  const seen = { seen: { schemas: ['sales'], tables: [] } }
  const supportDb: DataConnection = await x.connected(support.body({ name: 'Support' }), seen)
  const crmDb: DataConnection = await x.connected(crm.body({ name: 'CRM' }), seen)
  const fields: ListOf['fields'] = FIELDS.map((as) => ({ as, columns: [COLUMNS[as]] }))
  const from: ListOf = { connectionId: supportDb.id, title: 'Clients of Support', table: 'sales.clients', key: ['No'], fields, changed: 'changed_at' }
  const to: ListOf = { connectionId: crmDb.id, title: 'Customers of the CRM', table: 'sales.customers_of_crm', key: ['No'], fields, changed: 'changed_at' }
  const match: MatchOf = { from, to, borders: { sure: 0.92, look: 0.6 } }
  const editor: Reader = { orgId: x.A, userId: x.P.editor.userId, manages: false }
  return {
    x, support, crm, supportDb, crmDb, lists, match, editor,
    close: async () => {
      await x.close()
      await Promise.all([support.close(), crm.close()])
    },
  }
}
export type ListsWorld = Awaited<ReturnType<typeof listsWorld>>

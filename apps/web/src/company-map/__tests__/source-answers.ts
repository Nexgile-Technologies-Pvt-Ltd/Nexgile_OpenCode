/** The sources of a made-up company, with the routes of CMP-3 that the forms of the map ask: what each has for tables, and never a row. */
import type { CompanySource, CompanySourceTable } from '@nexgile/platform-client'

const AT = '2026-12-19T06:00:00.000Z'
const column = (name: string, type: string, about: string | null = null, shown: CompanySourceTable['columns'][number]['shown'] = 'all') => ({ name, type, about, shown })
const table = (schema: string, name: string, about: string | null, columns: CompanySourceTable['columns'], over: Partial<CompanySourceTable> = {}): CompanySourceTable => ({ schema, name, kind: 'table', about, rows: 1200, columns, primaryKey: [columns[0]!.name], references: [], state: 'seen', ...over })
const source = (key: string, name: string, system: string, over: Partial<CompanySource> = {}): CompanySource => ({
  key, otherKeys: [], name, about: '', system, owner: null, state: 'ready', ways: [], readAt: AT, tables: 0, entries: null, audience: 'cowork', people: [], version: 1, createdAt: AT, updatedAt: AT, may: { manage: false }, ...over,
})

export const TABLES: Readonly<Record<string, readonly CompanySourceTable[]>> = {
  crm: [
    table('public', 'tbl_accounts', 'Companies that buy from us, and some that may buy one day.', [column('account_no', 'varchar(20)'), column('account_name', 'varchar(200)', 'As it stands on the contract'), column('country', 'char(2)'), column('contact_email', 'varchar(200)'), column('credit_limit', 'numeric(12,2)'), column('internal_note', 'text', null, 'nothing')]),
    table('public', 'opportunities', null, [column('id', 'bigint'), column('account_no', 'varchar(20)'), column('expected_value', 'numeric(14,2)'), column('stage', 'deal_stage'), column('closes_on', 'date')], { references: [{ columns: ['account_no'], to: { schema: 'public', name: 'tbl_accounts' }, toColumns: ['account_no'] }] }),
  ],
  shop: [
    table('sales', 'tbl_orders', 'Every order that a customer sent.', [column('order_id', 'bigint'), column('customer_id', 'integer', 'Who ordered'), column('ordered_at', 'timestamp with time zone'), column('net_amount', 'numeric(12,2)', 'Without tax'), column('country', 'char(2)'), column('state', 'order_state'), column('delivery_note_scan', 'bytea')], { references: [{ columns: ['customer_id'], to: { schema: 'sales', name: 'customers' }, toColumns: ['id'] }] }),
    table('sales', 'customers', null, [column('id', 'integer'), column('name', 'varchar(200)'), column('email', 'varchar(200)'), column('since', 'date')]),
    table('sales', 'v_sales_by_day', null, [column('day', 'date'), column('net', 'numeric')], { kind: 'view', primaryKey: null, references: null }),
    ...Array.from({ length: 40 }, (_, at) => table('archive', `orders_${1985 + at}`, null, [column('order_id', 'bigint'), column('net_amount', 'numeric(12,2)')])),
  ],
  erp: [table('dbo', 'DEBTORS', null, [column('NO', 'nvarchar(20)'), column('NAME', 'nvarchar(200)'), column('BLOCKED', 'bit')])],
  till: [],
}
export const SOURCES: readonly CompanySource[] = [
  source('crm', 'Customer system', 'postgresql', { tables: TABLES.crm!.length }), source('erp', 'Ledger', 'sqlserver', { tables: TABLES.erp!.length }), source('shop', 'Web shop', 'postgresql', { tables: TABLES.shop!.length, otherKeys: ['old-shop'] }), source('till', 'Tills in the stores', 'oracle', { tables: null, readAt: null, state: 'not_ready' }),
]

/** What the service says. Null: there is no such source or table for this person. */
export function sourceAnswer(id: string, { source: key }: { source?: string }, query: { query?: string; schema?: string; name?: string; limit?: number; cursor?: string }): unknown {
  const from = Number(query.cursor ?? 0)
  const page = <T>(all: readonly T[]) => ({ items: all.slice(from, from + query.limit!), nextCursor: all.length > from + query.limit! ? String(from + query.limit!) : null })
  const tables = TABLES[key ?? '']
  const words = query.query?.toLowerCase() ?? ''
  switch (id) {
    case 'companySources.list': return { ...page(SOURCES), total: SOURCES.length, waiting: null, may: { manage: false } }
    case 'companySources.tables': {
      if (!tables) return null
      const found = tables.filter(({ schema, name, about }) => `${schema}.${name} ${about ?? ''}`.toLowerCase().includes(words))
      return { ...page(found.map(({ primaryKey: _key, references: _references, columns, ...one }) => ({ ...one, columns: columns.length, hidden: columns.filter(({ shown }) => shown === 'nothing').length }))), schemas: [], readAt: tables.length > 0 ? AT : null }
    }
    case 'companySources.table': { const one = tables?.find(({ schema, name }) => schema === query.schema && name === query.name); return one ? { table: one } : null }
    default: throw new Error(`The sources in memory have no answer for ${id}.`)
  }
}

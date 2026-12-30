import type { SQL } from 'bun'
import type { Kept, Table } from './table.ts'

/** The names of the tables in db/001-tables.sql. */
export type TableName = 'products' | 'stock' | 'baskets' | 'vouchers' | 'orders' | 'returns' | 'requests' | 'counters' | 'payments' | 'cards' | 'accounts' | 'emails' | 'sessions' | 'reset_links' | 'messages' | 'growers'

export function postgresTable<T extends Kept>(sql: SQL, name: TableName): Table<T> {
  const table = sql(name)
  return {
    get: async id => (await sql`select data from ${table} where id = ${id}`)[0]?.data ?? null,
    all: async (having = {}) => (await sql`select data from ${table} where data @> ${having}::jsonb order by made_at, id`).map((row: { data: T }) => row.data),
    put: async record => {
      await sql`insert into ${table} (id, data) values (${record.id}, ${record}::jsonb) on conflict (id) do update set data = excluded.data`
    },
    add: async record => (await sql`insert into ${table} (id, data) values (${record.id}, ${record}::jsonb) on conflict (id) do nothing returning id`).length === 1,
    change: (id, how) => sql.begin(async tx => {
      const [row] = await tx`select data from ${tx(name)} where id = ${id} for update`
      if (!row) return null
      const changed = how(row.data as T)
      await tx`update ${tx(name)} set data = ${changed}::jsonb where id = ${id}`
      return changed
    }),
    remove: async id => (await sql`delete from ${table} where id = ${id} returning data`)[0]?.data ?? null,
  }
}

/** The tables that entries of the map name, as the connections of Cowork listed them last: names and types of their columns, and no row. */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** `table`: as an entry names it, `sales.orders` or `orders`. */
export interface TableThere {
  source: string
  table: string
}
/** For a query that has `a.source`, as the map calls a source: `c` is each of its connections. It can have several, for other people or beside a test area. */
export const connectionsThere = (tx: OrgTx): SqlFragment => tx.fragment`
      join company_source_keys k on k.org_id = ${tx.orgId} and k.key = a.source
      join company_sources f on f.org_id = k.org_id and f.id = k.source_id
      join company_sources p on p.org_id = f.org_id and p.root_id = f.root_id
      join company_source_ways w on w.org_id = p.org_id and w.source_id = p.id and w.kind = 'cowork'
      join data_connections c on c.org_id = w.org_id and c.id = w.connection_id`

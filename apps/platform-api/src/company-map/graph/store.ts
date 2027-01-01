/** `company_map_places` (GRF-1): where the boxes of the graph stand, for everybody in the organisation. */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapGraphPlace, CompanyMapGraphView } from '@nexgile/platform-client'
import type { KeptPlace } from './places.ts'

export const readPlaces = (tx: OrgTx): Promise<KeptPlace[]> => tx.sql<KeptPlace[]>`select view, key, x, y from company_map_places order by view, key`

/** Whoever comes last is right: it is a place in a picture, and the others see it with their next look. In one order, so that two at once do not wait for each other. */
export async function keepPlaces(tx: OrgTx, view: CompanyMapGraphView, places: readonly CompanyMapGraphPlace[]): Promise<void> {
  if (places.length === 0) return
  const all = [...places].sort((a, b) => (a.key < b.key ? -1 : 1))
  await tx.sql`
    insert into company_map_places (org_id, view, key, x, y)
    select ${tx.orgId}, ${view}, key, x, y from unnest(${all.map(({ key }) => key)}::text[], ${all.map(({ x }) => x)}::integer[], ${all.map(({ y }) => y)}::integer[]) as given (key, x, y)
    on conflict (org_id, view, key) do update set x = excluded.x, y = excluded.y, updated_at = now() where (company_map_places.x, company_map_places.y) is distinct from (excluded.x, excluded.y)`
}

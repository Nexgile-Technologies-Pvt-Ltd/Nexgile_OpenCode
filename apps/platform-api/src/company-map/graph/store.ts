/** `company_map_places` (GRF-1): where the boxes of the graph stand, for everybody in the organisation. */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapGraphView } from '@nexgile/platform-client'
import { textList } from '../../studio/lists.ts'
import { namesOfPeople, personIdIn } from '../people.ts'
import type { KeptPlace } from './places.ts'

/** `keys`: only of these boxes. */
export const readPlaces = (tx: OrgTx, keys: readonly string[] | null = null): Promise<KeptPlace[]> =>
  tx.sql<KeptPlace>`select view, within, key, x, y from company_map_places where ${keys === null ? tx.fragment`true` : tx.fragment`key = any(${textList(tx, keys)})`} order by view, within, key`

/** Whoever comes last is right: it is a place in a picture, and the others see it with their next look. In one order, so that two at once do not wait for each other. */
export async function keepPlaces(tx: OrgTx, view: CompanyMapGraphView, places: readonly Omit<KeptPlace, 'view'>[]): Promise<void> {
  if (places.length === 0) return
  const all = [...places].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.within < b.within ? -1 : 1))
  await tx.sql`
    insert into company_map_places (org_id, view, within, key, x, y)
    select ${tx.orgId}, ${view}, within, key, x, y from unnest(${all.map(({ within }) => within)}::text[], ${all.map(({ key }) => key)}::text[], ${all.map(({ x }) => x)}::integer[], ${all.map(({ y }) => y)}::integer[]) as given (within, key, x, y)
    on conflict (org_id, view, within, key) do update set x = excluded.x, y = excluded.y, updated_at = now() where (company_map_places.x, company_map_places.y) is distinct from (excluded.x, excluded.y)`
}

/** How the people are called who are responsible, by `person:` and their id or their address. Who has left is still called by their name; an account that was deleted has none. */
export async function namesOfOwners(tx: OrgTx, owners: readonly string[]): Promise<Record<string, string>> {
  const addresses = owners.filter((owner) => personIdIn(owner) === null)
  const byAddress = addresses.length === 0 ? [] : await tx.named('company_map.graph_people')<{ owner: string; name: string | null }>`
    select o.owner, u.display_name as name from memberships m join users u on u.id = m.user_id join unnest(${textList(tx, addresses)}) as o (owner) on lower(substr(o.owner, 8)) = lower(u.primary_email::text) where m.org_id = ${tx.orgId}`
  const nameFor = await namesOfPeople(tx, owners.map(personIdIn))
  const all = [...byAddress, ...owners.map((owner) => ({ owner, name: nameFor(personIdIn(owner))?.name ?? null }))]
  return Object.fromEntries(all.flatMap(({ owner, name }) => (name ? [[owner, name]] : [])))
}

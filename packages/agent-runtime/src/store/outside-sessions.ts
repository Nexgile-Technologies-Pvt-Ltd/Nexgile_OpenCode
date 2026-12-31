/** What is open in the places outside of the network of an area (APP-4). The time is that of the database, because several programs look at it. */
import type { Json } from '../contracts/index.ts'
import type { PlaceName } from '../outside-places/kinds.ts'
import { all, sqlOf, type AdminTx, type AreaTx } from './internal.ts'

export interface OutsideSessionRow {
  areaId: string
  id: string
  place: PlaceName
  settings: Json
  /** Its number over there. Null: nobody has heard it. */
  theirs: string | null
  beganSecondsAgo: number
}

export async function addOutsideSession(tx: AreaTx, { id, place, settings, holdSeconds, seconds }: Pick<OutsideSessionRow, 'id' | 'place' | 'settings'> & { holdSeconds: number; seconds: number }): Promise<void> {
  await sqlOf(tx)`
    insert into outside_sessions (area_id, id, place, settings, began_at, held_until, ends_at)
    values (${tx.area}, ${id}, ${place}, ${JSON.stringify(settings)}::text::jsonb, now(), now() + make_interval(secs => ${holdSeconds}), now() + make_interval(secs => ${seconds}))`
}

export async function setOutsideSession(tx: AreaTx, id: string, theirs: string): Promise<void> {
  await sqlOf(tx)`update outside_sessions set theirs = ${theirs} where area_id = ${tx.area} and id = ${id}`
}

export async function holdOutsideSessions(tx: AreaTx, ids: readonly string[], holdSeconds: number): Promise<void> {
  await sqlOf(tx)`
    update outside_sessions set held_until = now() + make_interval(secs => ${holdSeconds})
    where area_id = ${tx.area} and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
}

export async function removeOutsideSession(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from outside_sessions where area_id = ${tx.area} and id = ${id}`
}

/** How many are open in each place now. */
export async function countOutsideSessions(tx: AreaTx): Promise<Partial<Record<PlaceName, number>>> {
  const rows = all(await sqlOf(tx)<{ place: PlaceName; open: number }>`select place, count(*)::int as open from outside_sessions where area_id = ${tx.area} and ends_at > now() group by place`)
  return Object.fromEntries(rows.map(({ place, open }) => [place, open]))
}

/**
 * Those that nobody has held for a while, for whoever ends them now: until then it holds them, so two programs do not take the same ones. What the service
 * has ended itself by now leaves the list.
 */
export async function takeLeftOutsideSessions(tx: AdminTx, { holdSeconds, limit }: { holdSeconds: number; limit: number }): Promise<OutsideSessionRow[]> {
  const sql = sqlOf(tx)
  await sql`delete from outside_sessions where ends_at < now() - interval '1 minute' and held_until < now()`
  const rows = all(await sql<Omit<OutsideSessionRow, 'settings'> & { settings: string }>`
    update outside_sessions s set held_until = now() + make_interval(secs => ${holdSeconds})
    from (select area_id, id from outside_sessions where held_until < now() order by held_until limit ${limit} for update skip locked) one
    where s.area_id = one.area_id and s.id = one.id
    returning s.area_id as "areaId", s.id::text as id, s.place, s.settings::text as settings, s.theirs, extract(epoch from now() - s.began_at)::float8 as "beganSecondsAgo"`)
  return rows.map((row) => ({ ...row, settings: JSON.parse(row.settings) as Json }))
}

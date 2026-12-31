/** What is open in the places outside of the network of an area (APP-4). The time is that of the database, because several programs look at it. */
import type { Json } from '../contracts/index.ts'
import type { PlaceName } from '../outside-places/kinds.ts'
import { all, sqlOf, type AreaTx } from './internal.ts'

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

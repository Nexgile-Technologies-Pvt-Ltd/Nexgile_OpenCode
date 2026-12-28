/** Business systems that were made for one try of a draft (STU-10): where they are, and which of them nobody needs any more. */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface TryWorld {
  /** Where it was made, as the settings of the connection say. */
  place: string
  /** Its name there. */
  id: string
  /** Where it takes orders, such as the one for another account. Null: a version from before #2011 made it, which did not write it down. */
  url: string | null
  /** The address of each of its systems. */
  urls: Record<string, string>
  takenAwayAt: Date | null
}

const toWorld = ({ urls, ...row }: Omit<TryWorld, 'urls'> & { urls: string }): TryWorld => ({ ...row, urls: JSON.parse(urls) as TryWorld['urls'] })

export async function listTryWorlds(tx: AreaTx, caseId: string): Promise<TryWorld[]> {
  const rows = await sqlOf(tx)<Omit<TryWorld, 'urls'> & { urls: string }>`
    select place, world_id as id, url, urls::text as urls, taken_away_at as "takenAwayAt" from try_worlds where area_id = ${tx.area} and case_id = ${caseId} order by place`
  return rows.map(toWorld)
}

export async function getTryWorld(tx: AreaTx, caseId: string, place: string): Promise<TryWorld | null> {
  const row = one(
    await sqlOf(tx)<Omit<TryWorld, 'urls'> & { urls: string }>`
      select place, world_id as id, url, urls::text as urls, taken_away_at as "takenAwayAt" from try_worlds where area_id = ${tx.area} and case_id = ${caseId} and place = ${place}`,
  )
  return row && toWorld(row)
}

/** False: another program was first, and its world is the one of this try. */
export async function addTryWorld(tx: AreaTx, { caseId, place, id, url, urls, at }: Pick<TryWorld, 'place' | 'id' | 'url' | 'urls'> & { caseId: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into try_worlds (area_id, case_id, place, world_id, url, urls, made_at)
    values (${tx.area}, ${caseId}, ${place}, ${id}, ${url}, ${JSON.stringify(urls)}::text::jsonb, ${at})
    on conflict (area_id, case_id, place) do nothing returning place`
  return rows.length > 0
}

/** The try `to` goes on from the try `from`, and in the same systems: what was done there is what its next steps look for. */
export async function shareTryWorlds(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<void> {
  await sqlOf(tx)`
    insert into try_worlds (area_id, case_id, place, world_id, url, urls, made_at, taken_away_at)
    select area_id, ${to}, place, world_id, url, urls, made_at, taken_away_at from try_worlds where area_id = ${tx.area} and case_id = ${from}
    on conflict (area_id, case_id, place) do nothing`
}

/** Worlds of which every try ended before this time. */
export async function listUnusedTryWorlds(tx: AreaTx, before: Date): Promise<Array<Pick<TryWorld, 'place' | 'id'>>> {
  return all(await sqlOf(tx)<Pick<TryWorld, 'place' | 'id'>>`
    select w.place, w.world_id as id from try_worlds w join cases c on c.area_id = w.area_id and c.id = w.case_id left join runs r on r.area_id = c.area_id and r.id = c.run_id
    where w.area_id = ${tx.area} and w.taken_away_at is null
    group by w.place, w.world_id
    having bool_and(r.id is null or (r.ended_at is not null and r.ended_at < ${before}))
    order by min(w.made_at) limit 100`)
}

export async function endTryWorld(tx: AreaTx, { place, id, at }: Pick<TryWorld, 'place' | 'id'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`update try_worlds set taken_away_at = ${at} where area_id = ${tx.area} and place = ${place} and world_id = ${id} and taken_away_at is null`
}

/**
 * What a hosted Runtime did outside after the moment to which it is brought back (RDY-7). The database of that moment does not know it, and that of now is there until the other one has taken its place: so it is
 * written down in between, sealed as the copies are, and the operators read it when they compare (docs/agents/restore.md#what-an-operator-does). The platform hears only how much it is.
 */
import { SQL } from 'bun'
import { CHECK_AREA } from '../settings.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, once, open, seal, whole } from './sealed.ts'

export interface DoneSince {
  /** The moment that the database has now. */
  after: string
  areas: Record<string, { count: number; actions: Array<{ at: string; action: string; key: string; runId: string; isSure: boolean }> }>
}

/** Of one area, the oldest first. Whoever has more compares with the lists of the business systems. */
const MOST = 1_000
const nameOf = (id: string): string => `since/${id}`

/** Of the database of before, whose Runtime has stopped. How many actions there are. */
export async function writeSince({ adminUrl, place, key, id, after }: { adminUrl: string; place: CopyPlace; key: CopyKey; id: string; after: Date }): Promise<number> {
  const sql = new SQL(adminUrl, { max: 1, connectionTimeout: 10 })
  try {
    // one that failed did nothing. Of one without an answer nobody knows it
    const found = await sql<Array<{ area: string; at: Date; action: string; key: string; runId: string; state: string; count: number }>>`
      select * from (
        select area_id as area, coalesce(ended_at, sent_at) as at, action, key, run_id as "runId", state, count(*) over (partition by area_id)::int as count, row_number() over (partition by area_id order by sent_at, id) as n
        from action_attempts where sent_at is not null and state in ('sent', 'done', 'unknown') and coalesce(ended_at, now()) > ${after} and area_id <> ${CHECK_AREA}) as one
      where n <= ${MOST} order by area, n`
    const areas: DoneSince['areas'] = {}
    for (const { area, at, action, key: of, runId, state, count } of found) (areas[area] ??= { count, actions: [] }).actions.push({ at: at.toISOString(), action, key: of, runId, isSure: state === 'done' })
    const said: DoneSince = { after: after.toISOString(), areas }
    await place.put(nameOf(id), await whole(seal(nameOf(id), key, once(new TextEncoder().encode(JSON.stringify(said))))))
    return Object.values(areas).reduce((sum, { count }) => sum + count, 0)
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Null: nobody wrote it, because the database of before was not there any more. */
export async function readSince(place: CopyPlace, keys: readonly CopyKey[], id: string): Promise<DoneSince | null> {
  const sealed = await place.get(nameOf(id))
  return sealed && (JSON.parse(new TextDecoder().decode(await whole(open(nameOf(id), keys, once(sealed))))) as DoneSince)
}

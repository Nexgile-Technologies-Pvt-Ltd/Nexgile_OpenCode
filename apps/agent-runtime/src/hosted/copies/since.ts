/**
 * What a hosted Runtime did outside after the moment to which it is brought back (RDY-7). The database of that moment does not know it, and that of now is there until the other one has taken its place: so it is
 * written down in between, sealed as the copies are, and the operators read it when they compare (docs/agents/restore.md#what-an-operator-does). The platform hears only how much it is.
 */
import { SQL } from 'bun'
import { type DoneSince, findDoneSince } from '@nexgile/agent-runtime/recovery'
import { CHECK_AREA } from '../settings.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, once, open, seal, whole } from './sealed.ts'

const nameOf = (id: string): string => `since/${id}`

/** Of the database of before, whose Runtime has stopped. How many actions there are. */
export async function writeSince({ adminUrl, place, key, id, after }: { adminUrl: string; place: CopyPlace; key: CopyKey; id: string; after: Date }): Promise<number> {
  const sql = new SQL(adminUrl, { max: 1, connectionTimeout: 10 })
  try {
    const said = await findDoneSince(sql, after, [CHECK_AREA])
    await place.put(nameOf(id), await whole(seal(nameOf(id), key, once(new TextEncoder().encode(JSON.stringify(said))))))
    return Object.values(said.areas).reduce((sum, { count }) => sum + count, 0)
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Null: nobody wrote it, because the database of before was not there any more. */
export async function readSince(place: CopyPlace, keys: readonly CopyKey[], id: string): Promise<DoneSince | null> {
  const sealed = await place.get(nameOf(id))
  return sealed && (JSON.parse(new TextDecoder().decode(await whole(open(nameOf(id), keys, once(sealed))))) as DoneSince)
}

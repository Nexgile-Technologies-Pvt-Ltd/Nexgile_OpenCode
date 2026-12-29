/** How an event joins the record of an area. `appendAreaEvent` does it from the transaction of the area, `appendAreaEventIn` of `admin.ts` from one over all areas. */
import type { AreaEventRow, EventPlace, NewAreaEvent } from './events.ts'
import { type AdminTx, type AreaTx, one, sqlOf } from './internal.ts'

/** The row of the area is held until the transaction ends, so that no two events get the same number. Null: there is no such area. */
export async function appendTo(tx: AreaTx | AdminTx, areaId: string, make: (place: EventPlace) => NewAreaEvent): Promise<AreaEventRow | null> {
  const sql = sqlOf(tx)
  const area = one(await sql<{ event_count: number; event_digest: string | null }>`select event_count, event_digest from areas where id = ${areaId} for no key update`)
  if (!area) return null
  const place: EventPlace = { number: area.event_count + 1, previousDigest: area.event_digest }
  const event = make(place)
  await sql`
    insert into area_events (area_id, number, at, type, v, actor_kind, actor_id, details, previous_digest, digest)
    values (${areaId}, ${place.number}, ${event.at}, ${event.type}, ${event.v}, ${event.actor.kind}, ${'id' in event.actor ? event.actor.id : null}, ${JSON.stringify(event.details)}::text::jsonb, ${place.previousDigest}, ${event.digest})`
  await sql`update areas set event_count = ${place.number}, event_digest = ${event.digest} where id = ${areaId}`
  return { ...event, ...place }
}

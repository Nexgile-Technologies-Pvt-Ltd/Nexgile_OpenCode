/**
 * The record of an area (RTM-8): what people and the installation change in it, such as an activation, a role, a stop. It
 * is chained like the record of a run. It never holds personal data of a case: only ids, numbers and reasons.
 */

import { type Clock, type JsonObject, notJson } from '../contracts/index.ts'
import { type AdminTx, type AreaActor, type AreaEventRow, type AreaTx, appendAreaEvent, appendAreaEventIn, type NewAreaEvent, type EventPlace } from '../store/index.ts'
import { areaEventDigest } from './digest.ts'
import { hideSecrets } from './hide-secrets.ts'

/**
 * The largest details of an event. They stay in the row. What a person changes stands there twice, as it was and as it is, so this is more
 * than twice what a form takes of names: a change that a form lets through must not fail here.
 */
const MAX_DETAILS_BYTES = 160 * 1024

export interface AreaEventInput {
  /** Such as `release.activated`, `role.given`, `key.created`, `stop.set`. */
  type: string
  v: number
  actor: AreaActor
  details: JsonObject
}

/**
 * Writes an event in the transaction that makes the change, so there is no change without its event. It holds the row of
 * the area until the transaction ends, so call it last.
 */
export async function addAreaEvent(tx: AreaTx, clock: Pick<Clock, 'now'>, input: AreaEventInput): Promise<AreaEventRow> {
  return await add(tx.area, clock, input, (make) => appendAreaEvent(tx, make))
}
/** The same from a transaction over all areas. Whoever writes into several areas does it in the order of their ids, as everybody who holds more than one. */
export async function addAreaEventIn(tx: AdminTx, area: string, clock: Pick<Clock, 'now'>, input: AreaEventInput): Promise<AreaEventRow> {
  return await add(area, clock, input, (make) => appendAreaEventIn(tx, area, make))
}

async function add(areaId: string, clock: Pick<Clock, 'now'>, { type, v, actor, details }: AreaEventInput, append: (make: (place: EventPlace) => NewAreaEvent) => Promise<AreaEventRow | null>): Promise<AreaEventRow> {
  if (!/^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/.test(type) || type.length > 100) throw new TypeError(`The type of an event of an area looks like "stop.set", not ${JSON.stringify(type)}`)
  const problem = notJson(details)
  if (problem) throw new TypeError(`The details of ${type} are not JSON: ${problem}`)
  const kept = hideSecrets(details)
  if (Buffer.byteLength(JSON.stringify(kept)) > MAX_DETAILS_BYTES) throw new TypeError(`The details of ${type} are larger than ${MAX_DETAILS_BYTES / 1024} KB`)
  const row = await append((place) => {
    const event = { at: clock.now(), type, v, actor, details: kept }
    return { ...event, digest: areaEventDigest({ areaId, ...event, ...place }) }
  })
  if (!row) throw new TypeError(`There is no area ${JSON.stringify(areaId)}`)
  return row
}

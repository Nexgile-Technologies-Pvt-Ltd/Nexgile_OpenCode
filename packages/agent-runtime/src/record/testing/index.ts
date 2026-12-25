/**
 * Writes into the record what the next version of the Runtime writes there (#1533): events of forms that this version does not know, and more in
 * a row than it knows, which is in the digest too. So a test sees what is left of a record when somebody went back to this version.
 */
import type { SQL } from 'bun'
import type { Actor, JsonObject, RunScope } from '../../contracts/index.ts'
import type { Store } from '../../store/index.ts'
import type { RuntimeKeys } from '../case-keys.ts'
import { areaEventDigest, digestOf, jsonDigest, runEventDigest } from '../digest.ts'
import { closePrivate } from '../private-part.ts'
import { openCaseKey } from '../run-record.ts'

export interface NewerRunEvent {
  type: string
  v: number
  /** What it says beside its personal fields. */
  fields?: JsonObject
  personal?: JsonObject
  /** Into the column that this version does not have. */
  more?: string
  actor?: Extract<Actor, { id: string }>
  key?: string
}

export interface NewerVersion {
  /** The number of the event. */
  write(scope: RunScope, event: NewerRunEvent): Promise<number>
  writeInArea(areaId: string, event: { type: string; v: number; details?: JsonObject; more?: string }): Promise<number>
}

/** `sql`: as the owner of the tables. It adds a column to each, as the migration of the next version does. */
export async function newerVersion({ store, sql, keys, clock }: { store: Store; sql: SQL; keys: RuntimeKeys; clock: { now(): Date } }): Promise<NewerVersion> {
  for (const table of ['run_events', 'area_events']) await sql.unsafe(`alter table ${table} add column if not exists more text`)
  const withMore = (digest: string, more: string | undefined): string => (more === undefined ? digest : digestOf(`${digest} ${more}`))
  return {
    async write(scope, { type, v, fields = {}, personal, more, actor = { kind: 'agent', id: 'refund-agent' }, key }) {
      const { areaId, runId, caseId, releaseDigest } = scope
      const [run] = (await sql`select event_count + 1 as number, event_digest as last from runs where area_id = ${areaId} and id = ${runId}`) as [{ number: number; last: string | null }]
      const { number, last } = run
      const eventKey = key ?? `newer:${number}`
      const caseKey = personal ? await store.inArea(areaId, (tx) => openCaseKey(keys, tx, scope)) : null
      const hidden = personal && caseKey ? await closePrivate(store.objects, scope, eventKey, caseKey, personal) : null
      const details = { ...fields, type, v }
      const at = clock.now()
      const digest = withMore(
        runEventDigest({ areaId, runId, caseId, releaseDigest, number, key: eventKey, at, actor, type, v, detailsDigest: jsonDigest(details), privateDigest: hidden && digestOf(hidden), previousDigest: last }),
        more,
      )
      await sql`
        insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, private, previous_digest, digest, more)
        values (${areaId}, ${runId}, ${number}, ${eventKey}, ${at}, ${type}, ${v}, ${actor.kind}, ${actor.id}, ${releaseDigest}, ${JSON.stringify(details)}::text::jsonb, ${hidden}, ${last}, ${digest}, ${more ?? null})`
      await sql`update runs set event_count = ${number}, event_digest = ${digest} where area_id = ${areaId} and id = ${runId}`
      return number
    },
    async writeInArea(areaId, { type, v, details = {}, more }) {
      const [area] = (await sql`select event_count + 1 as number, event_digest as last from areas where id = ${areaId}`) as [{ number: number; last: string | null }]
      const { number, last } = area
      const at = clock.now()
      const digest = withMore(areaEventDigest({ areaId, number, at, actor: { kind: 'system' }, type, v, details, previousDigest: last }), more)
      await sql`
        insert into area_events (area_id, number, at, type, v, actor_kind, details, previous_digest, digest, more)
        values (${areaId}, ${number}, ${at}, ${type}, ${v}, 'system', ${JSON.stringify(details)}::text::jsonb, ${last}, ${digest}, ${more ?? null})`
      await sql`update areas set event_count = ${number}, event_digest = ${digest} where id = ${areaId}`
      return number
    },
  }
}

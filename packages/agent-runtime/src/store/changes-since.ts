/**
 * What people changed in an area after a copy of the database was made, for a restore of that copy (#2215, docs/agents/restore.md): how far the changes lie beside
 * the database already, what is still to be read of them, and what became of each.
 */
import type { Json } from '../contracts/index.ts'
import type { AreaActor, AreaEventRow } from './events.ts'
import { all, type AreaTx, one, pageSize, sqlOf } from './internal.ts'

export interface ChangeNotes {
  /** The life of the installation in this moment. A new one begins when nobody holds this any more. */
  life: string
  /** The last event that was looked at. */
  events: number
  /** The last note of this life. */
  notes: number
}

/** Held until the transaction ends. Null: another program is at it. */
export async function holdChangeNotes(tx: AreaTx): Promise<ChangeNotes | null> {
  const sql = sqlOf(tx)
  await sql`insert into change_notes (area_id, events) values (${tx.area}, 0) on conflict do nothing`
  const held = one(await sql<Omit<ChangeNotes, 'life'>>`select events, notes from change_notes where area_id = ${tx.area} for update skip locked`)
  const life = held && one(await sql<{ life: string }>`select life from installation`)
  return life && { ...held!, ...life }
}

export async function putChangeNotes(tx: AreaTx, { events, notes }: Omit<ChangeNotes, 'life'>): Promise<void> {
  await sqlOf(tx)`update change_notes set events = ${events}, notes = ${notes} where area_id = ${tx.area}`
}

/** Which event said the no with this number, and which one it was done again from. Null: none of this record. */
export async function eventOfSaidNo(tx: AreaTx, number: number): Promise<Pick<AreaEventRow, 'digest' | 'details'> | null> {
  const row = one(await sqlOf(tx)<{ digest: string; details: string }>`
    select digest, details::text as details from area_events where area_id = ${tx.area} and type = 'no.said' and details ->> 'no' = ${String(number)} order by number desc limit 1`)
  return row && { digest: row.digest, details: JSON.parse(row.details) as AreaEventRow['details'] }
}

export interface ChangesToRead {
  life: string
  /** The last note that the copy knows. */
  after: number
  askedAt: Date
}

/** The oldest first. `hold`: until the transaction ends, and without those that another program reads in this moment. */
export async function listChangesToRead(tx: AreaTx, { hold = false } = {}): Promise<ChangesToRead[]> {
  const sql = sqlOf(tx)
  return all(
    hold
      ? await sql<ChangesToRead>`select life, after, asked_at as "askedAt" from changes_to_read where area_id = ${tx.area} and read_at is null order by asked_at for update skip locked`
      : await sql<ChangesToRead>`select life, after, asked_at as "askedAt" from changes_to_read where area_id = ${tx.area} and read_at is null order by asked_at`,
  )
}

export async function noteChangesRead(tx: AreaTx, { askedAt, at, unreadable }: { askedAt: Date; at: Date; unreadable: number }): Promise<void> {
  await sqlOf(tx)`update changes_to_read set read_at = ${at}, unreadable = ${unreadable} where area_id = ${tx.area} and asked_at = ${askedAt}`
}

/** `to_do`: the Runtime does it again by itself. `nothing`: the copy never had it, or has it as it is to be. `look`: a person has to do it. */
export type ChangeState = 'to_do' | 'done' | 'nothing' | 'look'

/** One change, as the record of the area in that life has it. */
export interface ChangeSince extends Pick<AreaEventRow, 'at' | 'type' | 'actor' | 'details'> {
  life: string
  /** Its number in the record of that life. */
  event: number
}
export interface ChangeSinceRow extends ChangeSince {
  state: ChangeState
  why: string | null
}

/** The digests of those among these events that the record of the area has: the copy knows of them. */
export async function eventsInRecord(tx: AreaTx, events: ReadonlyArray<{ number: number; digest: string }>): Promise<Set<string>> {
  if (events.length === 0) return new Set()
  return new Set(all(await sqlOf(tx)<{ digest: string }>`
    select e.digest from jsonb_to_recordset(${JSON.stringify(events.map(({ number, digest }) => ({ number, digest })))}::text::jsonb) as x(number int, digest text)
    join area_events e on e.area_id = ${tx.area} and e.number = x.number and e.digest = x.digest`).map(({ digest }) => digest))
}

export async function addChangesSince(tx: AreaTx, recoveryId: string, changes: ReadonlyArray<ChangeSince & { state: ChangeState }>): Promise<void> {
  if (changes.length === 0) return
  const rows = changes.map(({ at, actor, ...change }) => ({ ...change, at: at.toISOString(), kind: actor.kind, actor: 'id' in actor ? actor.id : null }))
  await sqlOf(tx)`
    insert into changes_since (area_id, recovery_id, life, event, at, type, actor_kind, actor_id, details, state)
    select ${tx.area}, ${recoveryId}, life, event, at, type, kind, actor, details, state
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as c(life text, event int, at timestamptz, type text, kind text, actor text, details jsonb, state text)
    on conflict do nothing`
}

interface RawChange {
  life: string
  event: number
  at: Date
  type: string
  kind: AreaActor['kind']
  actor: string | null
  details: string
  state: ChangeState
  why: string | null
}
const toChange = ({ kind, actor, details, ...row }: RawChange): ChangeSinceRow => ({
  ...row, actor: kind === 'system' ? { kind } : { kind, id: actor ?? '' }, details: JSON.parse(details) as { [name: string]: Json },
})

/** Whether the Runtime still has to do something of it again that no program has tried. */
export async function hasUntriedChanges(tx: AreaTx): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`select exists (select 1 from changes_since where area_id = ${tx.area} and state = 'to_do' and tried_at is null) as is`)!.is
}

/** Takes the next ones that nobody has tried since `before`, the oldest first. Whoever takes them has until then to say what became of them. */
export async function takeChangesToDo(tx: AreaTx, { types, now, before }: { types: readonly string[]; now: Date; before: Date }): Promise<ChangeSinceRow[]> {
  const rows = all(await sqlOf(tx)<RawChange>`
    with next as materialized (
      select life, event from changes_since where area_id = ${tx.area} and state = 'to_do' and (tried_at is null or tried_at <= ${before})
        and type = any(array(select jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb)))
      order by at, event limit 100 for update skip locked)
    update changes_since c set tried_at = ${now} from next x where c.area_id = ${tx.area} and c.life = x.life and c.event = x.event
    returning c.life, c.event, c.at, c.type, c.actor_kind as kind, c.actor_id as actor, c.details::text as details, c.state, c.why`)
  return rows.map(toChange).sort((a, b) => a.at.getTime() - b.at.getTime() || a.event - b.event)
}

export async function putChangeSince(tx: AreaTx, { life, event }: Pick<ChangeSince, 'life' | 'event'>, { state, why }: { state: ChangeState; why: string | null }): Promise<void> {
  await sqlOf(tx)`update changes_since set state = ${state}, why = ${why} where area_id = ${tx.area} and life = ${life} and event = ${event}`
}

export interface ChangesAfter {
  counts: Record<ChangeState, number>
  /** Notes that nobody could open. */
  unreadable: number
  /** False: what stands beside the database was not read yet. */
  isRead: boolean
}
export async function countChangesSince(tx: AreaTx, recovery: { id: string; beganAt: Date }): Promise<ChangesAfter> {
  const sql = sqlOf(tx)
  const counts = { to_do: 0, done: 0, nothing: 0, look: 0 }
  for (const { state, count } of all(await sql<{ state: ChangeState; count: number }>`
    select state, count(*)::int as count from changes_since where area_id = ${tx.area} and recovery_id = ${recovery.id} group by state`)) counts[state] = count
  const read = one(await sql<{ unreadable: number; waiting: number }>`
    select coalesce(sum(unreadable) filter (where asked_at >= ${recovery.beganAt}), 0)::int as unreadable, (count(*) filter (where read_at is null))::int as waiting
    from changes_to_read where area_id = ${tx.area}`)!
  return { counts, unreadable: read.unreadable, isRead: read.waiting === 0 }
}

/** The newest first. */
export async function listChangesSince(tx: AreaTx, recoveryId: string, { states, limit }: { states: readonly ChangeState[]; limit: number }): Promise<ChangeSinceRow[]> {
  return all(await sqlOf(tx)<RawChange>`
    select life, event, at, type, actor_kind as kind, actor_id as actor, details::text as details, state, why from changes_since
    where area_id = ${tx.area} and recovery_id = ${recoveryId} and state = any(string_to_array(${states.join(',')}, ','))
    order by at desc, event desc limit ${pageSize(limit, 1000)}`).map(toChange)
}

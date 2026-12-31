/** The addresses to which other systems send events: their secrets, and what arrived (FLW-2, #2063). docs/agents/event-addresses.md */
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { RunState } from './runs.ts'
import { type RawTrigger, toTrigger, triggerColumns, type TriggerRow } from './triggers.ts'

// --- What the area says about them ------------------------------------------------------------------------------------------------------------

/** The starts by events, also those that no active release has any more, as long as the area says something about them. Held until the transaction ends. */
export async function holdEventAddresses(tx: AreaTx, by: { id: string } | { package: string } | 'all'): Promise<TriggerRow[]> {
  const { id = null, package: name = null } = by === 'all' ? {} : (by as { id?: string; package?: string })
  const rows = await sqlOf(tx)<RawTrigger>`
    select ${triggerColumns(tx)} from triggers t
    where t.area_id = ${tx.area} and t.kind = 'event' and (${id}::text is null or t.id = ${id}) and (${name}::text is null or t.package = ${name}) and (t.gone_at is null or t.by_area is not null or t.id = ${id})
    order by t.id for no key update`
  return rows.map(toTrigger)
}

/** Those of the page: of the active releases, and those of the area whose workflow is gone. */
export async function listEventAddresses(tx: AreaTx, id?: string): Promise<TriggerRow[]> {
  const rows = await sqlOf(tx)<RawTrigger>`
    select ${triggerColumns(tx)} from triggers t
    where t.area_id = ${tx.area} and t.kind = 'event' and (t.gone_at is null or t.by_area is not null) and (${id ?? null}::text is null or t.id = ${id ?? null}) order by t.id`
  return rows.map(toTrigger)
}

/** What the area says about one. Makes the row when there is none, for an address of the area and for a release that comes later. */
export async function putEventAddress(tx: AreaTx, address: Pick<TriggerRow, 'id' | 'package' | 'workflow' | 'byArea' | 'goneAt'> & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into triggers (area_id, id, package, workflow, kind, settings, by_area, next_at, gone_at, created_at)
    values (${tx.area}, ${address.id}, ${address.package}, ${address.workflow}, 'event', '{}', ${address.byArea && JSON.stringify(address.byArea)}::text::jsonb, null, ${address.goneAt}, ${address.at})
    on conflict (area_id, id) do update set by_area = excluded.by_area, gone_at = excluded.gone_at`
}

// --- Secrets ----------------------------------------------------------------------------------------------------------------------------------

export interface EventSecretRow extends Encrypted {
  number: number
  /** False: the other system made it, and somebody entered it. */
  madeHere: boolean
  madeAt: Date
  /** A person, or `key:<id>`. */
  madeBy: string
  /** Null: the one that holds. The one before holds too until then. */
  goodUntil: Date | null
}

/** Those that hold now, the newest first. */
export async function listEventSecrets(tx: AreaTx, triggerId: string, now: Date): Promise<EventSecretRow[]> {
  const rows = await sqlOf(tx)<EventSecretRow>`
    select number, made_here as "madeHere", made_at as "madeAt", made_by as "madeBy", good_until as "goodUntil", ciphertext, key_id as "keyId" from event_secrets
    where area_id = ${tx.area} and trigger_id = ${triggerId} and (good_until is null or good_until > ${now}) order by number desc`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

/** What the page says about the secrets of all addresses, without anything of them. */
export async function listEventSecretTimes(tx: AreaTx, now: Date): Promise<Array<{ triggerId: string } & Omit<EventSecretRow, 'ciphertext' | 'keyId'>>> {
  return all(await sqlOf(tx)<{ triggerId: string } & Omit<EventSecretRow, 'ciphertext' | 'keyId'>>`
    select trigger_id as "triggerId", number, made_here as "madeHere", made_at as "madeAt", made_by as "madeBy", good_until as "goodUntil" from event_secrets
    where area_id = ${tx.area} and (good_until is null or good_until > ${now}) order by trigger_id, number desc`)
}

/** The next number of a secret: a sealed one opens only under its own. */
export async function nextEventSecret(tx: AreaTx, triggerId: string): Promise<number> {
  return one(await sqlOf(tx)<{ next: number }>`select coalesce(max(number), 0) + 1 as next from event_secrets where area_id = ${tx.area} and trigger_id = ${triggerId}`)!.next
}

/** From now on this one holds. Those of before hold too: the last one until `oldUntil`, and the others as long as they did. Whoever renews twice does not take away the one that is in use. */
export async function putEventSecret(tx: AreaTx, triggerId: string, secret: Omit<EventSecretRow, 'goodUntil'>, { oldUntil }: { oldUntil: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from event_secrets where area_id = ${tx.area} and trigger_id = ${triggerId} and good_until <= ${secret.madeAt}`
  await sql`update event_secrets set good_until = ${oldUntil} where area_id = ${tx.area} and trigger_id = ${triggerId} and good_until is null`
  await sql`
    insert into event_secrets (area_id, trigger_id, number, made_here, ciphertext, key_id, made_at, made_by)
    values (${tx.area}, ${triggerId}, ${secret.number}, ${secret.madeHere}, ${secret.ciphertext}, ${secret.keyId}, ${secret.madeAt}, ${secret.madeBy})`
}

/** The newest one goes on until then too, beside the secret of the area that the address uses from now on. */
export async function letEventSecretsEnd(tx: AreaTx, triggerId: string, until: Date): Promise<void> {
  await sqlOf(tx)`update event_secrets set good_until = ${until} where area_id = ${tx.area} and trigger_id = ${triggerId} and good_until is null`
}

/** Those of before hold no longer. False: there is none. */
export async function endOldEventSecret(tx: AreaTx, triggerId: string, now: Date): Promise<boolean> {
  return (await sqlOf(tx)`update event_secrets set good_until = ${now} where area_id = ${tx.area} and trigger_id = ${triggerId} and good_until > ${now} returning number`).length > 0
}

/** What holds no longer opens nothing, so nobody needs it. */
export async function deleteEndedEventSecrets(tx: AreaTx, now: Date): Promise<number> {
  return (await sqlOf(tx)`delete from event_secrets where area_id = ${tx.area} and good_until <= ${now} returning number`).length
}

export async function deleteEventSecrets(tx: AreaTx, triggerId: string): Promise<void> {
  await sqlOf(tx)`delete from event_secrets where area_id = ${tx.area} and trigger_id = ${triggerId}`
}

export interface EncryptedEventSecret extends Encrypted {
  triggerId: string
  number: number
}

export async function takeEventSecrets(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: Pick<EncryptedEventSecret, 'triggerId' | 'number'> | null }): Promise<EncryptedEventSecret[]> {
  const rows = await sqlOf(tx)<EncryptedEventSecret>`
    select trigger_id as "triggerId", number, ciphertext, key_id as "keyId" from event_secrets
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and (trigger_id, number) > (${after?.triggerId ?? ''}, ${after?.number ?? 0})
    order by trigger_id, number limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putEventSecretKey(tx: AreaTx, { triggerId, number, ciphertext, keyId }: EncryptedEventSecret): Promise<void> {
  await sqlOf(tx)`update event_secrets set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and trigger_id = ${triggerId} and number = ${number}`
}

// --- Messages ---------------------------------------------------------------------------------------------------------------------------------

/** `body` is encrypted with a key of its own, and `ciphertext` is this key. */
export interface EventMessageRow extends Encrypted {
  id: string
  at: Date
  /** In bytes, as it came. */
  size: number
  body: Uint8Array
}

export async function addEventMessage(tx: AreaTx, triggerId: string, { id, at, size, body, ciphertext, keyId }: EventMessageRow): Promise<void> {
  await sqlOf(tx)`
    insert into event_messages (area_id, id, trigger_id, at, size, body, ciphertext, key_id) values (${tx.area}, ${id}, ${triggerId}, ${at}, ${size}, ${body}, ${ciphertext}, ${keyId})`
}

export async function getEventMessage(tx: AreaTx, id: string): Promise<EventMessageRow | null> {
  const row = one(await sqlOf(tx)<EventMessageRow>`select id, at, size, body, ciphertext, key_id as "keyId" from event_messages where area_id = ${tx.area} and id = ${id}`)
  return row && { ...row, body: new Uint8Array(row.body), ciphertext: new Uint8Array(row.ciphertext) }
}

/** Those whose time is over: so many days as the area says about each address, and never more than `most`. A page of them, for they may be large. */
export async function deleteOldEventMessages(tx: AreaTx, { now, most, limit }: { now: Date; most: number; limit?: number }): Promise<number> {
  return (await sqlOf(tx)`
    delete from event_messages where area_id = ${tx.area} and id in (
      select m.id from triggers t join event_messages m on m.area_id = t.area_id and m.trigger_id = t.id
      where t.area_id = ${tx.area} and t.kind = 'event' and m.at < ${now}::timestamptz - least(coalesce((t.by_area->>'keepDays')::int, ${most}::int), ${most}::int) * interval '24 hours' limit ${pageSize(limit, 1000, 1000)})
    returning id`).length
}

/** What these runs began with is forgotten, so the messages of which they came go too. */
export async function forgetEventMessages(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const runs = JSON.stringify(runIds)
  await sqlOf(tx)`
    delete from event_messages where area_id = ${tx.area} and id in (
      select message_id from event_arrivals where area_id = ${tx.area} and message_id is not null and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)))`
  // the id that the other system gave can be the number of a customer
  await sqlOf(tx)`update event_arrivals set event_id = null where area_id = ${tx.area} and event_id is not null and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb))`
}

export async function takeEventMessageKeys(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string }): Promise<Array<Encrypted & { id: string }>> {
  const rows = await sqlOf(tx)<Encrypted & { id: string }>`
    select id, ciphertext, key_id as "keyId" from event_messages where area_id = ${tx.area} and id > ${after} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putEventMessageKey(tx: AreaTx, { id, ciphertext, keyId }: Encrypted & { id: string }): Promise<void> {
  await sqlOf(tx)`update event_messages set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id}`
}

// --- What arrived -----------------------------------------------------------------------------------------------------------------------------

/**
 * `again`: the same event was here before. `joined`: another event, and its case has a run already. `not_wanted`: the address takes other events.
 * `hello`: a question of the system, or news about the address itself. `not_proven`: nobody knows who sent it. `too_many`: more in a minute than the
 * address takes.
 */
export const EVENT_OUTCOMES = ['started', 'again', 'joined', 'not_wanted', 'hello', 'refused', 'not_proven', 'too_many'] as const
export type EventOutcome = (typeof EVENT_OUTCOMES)[number]

export interface EventArrivalRow {
  id: string
  at: Date
  /** Null: the message was not kept, or its time is over. */
  messageId: string | null
  /** A system may send several events in one message: which of them this is, from 1 on. */
  part: number
  /** What happened, as the other system calls it, and its id. Null: it says none, or the rules of the area hide something in it. */
  event: string | null
  eventId: string | null
  outcome: EventOutcome
  /** A word, such as the reason of a refusal. */
  why: string | null
  /** Where in the message, and which value of the run. */
  place: string | null
  field: string | null
  /** What the other system was answered. */
  status: number
  /** So many of the same in this minute. */
  times: number
  /** The number of the secret that was right. */
  secret: number | null
  runId: string | null
  /** Of a line that somebody had read once more: the line of before. */
  againOf: string | null
  /** Who had it read once more, or sent an example. Null: the other system. */
  by: string | null
  isExample: boolean
}

export async function addEventArrival(tx: AreaTx, triggerId: string, row: EventArrivalRow): Promise<void> {
  await sqlOf(tx)`
    insert into event_arrivals (area_id, id, trigger_id, at, message_id, part, event, event_id, outcome, why, place, field, status, times, secret, run_id, again_of, by, is_example)
    values (${tx.area}, ${row.id}, ${triggerId}, ${row.at}, ${row.messageId}, ${row.part}, ${row.event}, ${row.eventId}, ${row.outcome}, ${row.why}, ${row.place}, ${row.field}, ${row.status}, ${row.times},
      ${row.secret}, ${row.runId}, ${row.againOf}, ${row.by}, ${row.isExample})`
}

/** One more of what a line says already, such as a wrong signature in the same minute. */
export async function countEventArrival(tx: AreaTx, id: string, { times, at }: { times: number; at: Date }): Promise<void> {
  await sqlOf(tx)`update event_arrivals set times = ${times}, at = ${at} where area_id = ${tx.area} and id = ${id}`
}

/** With the run that came of it, as it stands now. */
export interface EventArrivalToSee extends EventArrivalRow {
  triggerId: string
  size: number | null
  run: { state: RunState; workflow: string; createdAt: Date; caseKey: string; subject: string | null } | null
}

type RawArrival = Omit<EventArrivalToSee, 'run'> & { state: RunState | null; workflow: string; createdAt: Date; caseKey: string; subject: string | null }
const toSee = ({ state, workflow, createdAt, caseKey, subject, ...row }: RawArrival): EventArrivalToSee => ({ ...row, run: state && { state, workflow, createdAt, caseKey, subject } })
const columns = (tx: AreaTx) => partOf(tx)`
  a.id, a.trigger_id as "triggerId", a.at, a.message_id as "messageId", a.part, a.event, a.event_id as "eventId", a.outcome, a.why, a.place, a.field, a.status, a.times, a.secret, a.run_id as "runId", a.again_of as "againOf",
  a.by, a.is_example as "isExample", m.size, r.state, r.workflow, r.created_at as "createdAt", c.key as "caseKey", r.subject`
/** Each line with its message and its run. */
const joined = (tx: AreaTx) => partOf(tx)`
  event_arrivals a left join event_messages m on m.area_id = a.area_id and m.id = a.message_id
    left join runs r on r.area_id = a.area_id and r.id = a.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id`

/** The newest first, from the one after `after` on. `find`: a name or an id that begins so. */
export async function listEventArrivals(tx: AreaTx, triggerId: string, { outcomes, find, after, limit }: { outcomes?: readonly EventOutcome[]; find?: string; after?: { at: Date; id: string }; limit?: number }): Promise<EventArrivalToSee[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawArrival>`
    select ${columns(tx)} from ${joined(tx)}
    where a.area_id = ${tx.area} and a.trigger_id = ${triggerId}
      ${outcomes ? part`and a.outcome = any(array(select jsonb_array_elements_text(${JSON.stringify(outcomes)}::text::jsonb)))` : part``}
      ${find ? part`and (starts_with(lower(a.event), lower(${find})) or starts_with(a.event_id, ${find}) or a.run_id = ${find})` : part``}
      ${after ? part`and (a.at, a.id) < (${after.at}, ${after.id})` : part``}
    order by a.at desc, a.id desc limit ${pageSize(limit, 201)}`).map(toSee)
}

export async function getEventArrival(tx: AreaTx, triggerId: string, id: string): Promise<EventArrivalToSee | null> {
  const row = one(await sqlOf(tx)<RawArrival>`
    select ${columns(tx)} from ${joined(tx)}
    where a.area_id = ${tx.area} and a.trigger_id = ${triggerId} and a.id = ${id}`)
  return row && toSee(row)
}

/** Of each address: its last line, how many came since `since`, how many of them made no run although they should have, and which secret was last right. */
export interface EventCounts {
  last: Pick<EventArrivalRow, 'at' | 'outcome' | 'why'> | null
  came: number
  failed: number
  lastSecret: number | null
}

export async function countEventArrivals(tx: AreaTx, triggerIds: readonly string[], since: Date): Promise<Map<string, EventCounts>> {
  if (triggerIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ triggerId: string; at: Date | null; outcome: EventOutcome; why: string | null; came: number; failed: number; lastSecret: number | null }>`
    select t.id as "triggerId", l.at, l.outcome, l.why, n.came, n.failed, s.secret as "lastSecret"
    from jsonb_array_elements_text(${JSON.stringify(triggerIds)}::text::jsonb) as t (id)
    left join lateral (select at, outcome, why from event_arrivals where area_id = ${tx.area} and trigger_id = t.id order by at desc, id desc limit 1) l on true
    left join lateral (select secret from event_arrivals where area_id = ${tx.area} and trigger_id = t.id and secret is not null and by is null order by at desc, id desc limit 1) s on true
    cross join lateral (
      select coalesce(sum(times), 0)::int as came, coalesce(sum(times) filter (where outcome in ('refused', 'not_proven', 'too_many')), 0)::int as failed
      from event_arrivals where area_id = ${tx.area} and trigger_id = t.id and at >= ${since}) n`
  return new Map(all(rows).map(({ triggerId, at, outcome, why, came, failed, lastSecret }) => [triggerId, { last: at && { at, outcome, why }, came, failed, lastSecret }]))
}

export async function deleteOldEventArrivals(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from event_arrivals where area_id = ${tx.area} and at < ${before} returning id`).length
}

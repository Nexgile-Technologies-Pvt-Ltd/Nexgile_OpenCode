/**
 * One sender with very many starts (`triggers/senders.ts`): who has sent what began a run, where the next one of the same sender stands in the line, and what is held
 * until a person has looked. Only digests are kept, and no longer than a day (`deleteOldRounds`).
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** The entry for the operators: a person has to look at what one sender sends. */
export const MANY_FROM_ONE = 'start.one_sender'

/**
 * How this sender stands: `lately`, how many runs they have begun since `since`, counted up to `most`, and the place of their last one while it waits in the line. The next
 * start of the same sender waits until this transaction is over, so that no two of them count the same.
 */
export async function holdSender(tx: AreaTx, from: string, { since, most }: { since: Date; most: number }): Promise<{ lately: number; lastPlace: Date | null }> {
  const sql = sqlOf(tx)
  await sql`select pg_advisory_xact_lock(hashtextextended(${`sender:${tx.area}:${from}`}, 0))`
  const [row] = await sql<{ lately: number; lastPlace: Date | null }>`
    select (select count(*)::int from (select 1 from start_rounds where area_id = ${tx.area} and from_whom = ${from} and at > ${since} limit ${most}) c) as lately,
      (select coalesce(s.place_at, s.asked_at) from (select run_id from start_rounds where area_id = ${tx.area} and from_whom = ${from} order by at desc, run_id desc limit 1) l
        join starts s on s.area_id = ${tx.area} and s.run_id = l.run_id where s.begun_at is null and s.given_at is null) as "lastPlace"`
  return row!
}

/** What one sender has sent and what waits for a person. `runId`: the last one of them, by which the others are found too. */
export interface HeldSender {
  triggerId: string
  runId: string
  runs: number
  since: Date
}

export async function listHeldSenders(tx: AreaTx): Promise<HeldSender[]> {
  return all(await sqlOf(tx)<HeldSender>`
    select s.trigger_id as "triggerId", max(s.run_id) as "runId", count(*)::int as runs, min(s.asked_at) as since from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
    where s.area_id = ${tx.area} and s.held_from is not null and s.begun_at is null and s.given_at is null and r.ended_at is null group by s.trigger_id, s.held_from order by s.trigger_id, since, "runId"`)
}

const senderOf = async (tx: AreaTx, { triggerId, runId }: Pick<HeldSender, 'triggerId' | 'runId'>): Promise<string | null> =>
  one(await sqlOf(tx)<{ from: string }>`select held_from as "from" from starts where area_id = ${tx.area} and run_id = ${runId} and trigger_id = ${triggerId} and held_from is not null`)?.from ?? null

/** The runs of the sender of this one that wait for a person, the oldest first. */
export async function listHeldOfSender(tx: AreaTx, of: Pick<HeldSender, 'triggerId' | 'runId'>, most: number): Promise<string[]> {
  const from = await senderOf(tx, of)
  if (from === null) return []
  const rows = await sqlOf(tx)<{ id: string }>`
    select s.run_id as id from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
    where s.area_id = ${tx.area} and s.trigger_id = ${of.triggerId} and s.held_from = ${from} and s.begun_at is null and s.given_at is null and r.ended_at is null order by s.asked_at, s.run_id limit ${most}`
  return rows.map(({ id }) => id)
}

/** A person has looked: they stand in the line with the others now, and what this sender sends is counted anew. Gives how many. */
export async function letSenderGoOn(tx: AreaTx, of: Pick<HeldSender, 'triggerId' | 'runId'>): Promise<number> {
  const from = await senderOf(tx, of)
  if (from === null) return 0
  const rows = await sqlOf(tx)`update starts set held_from = null where area_id = ${tx.area} and trigger_id = ${of.triggerId} and held_from = ${from} and begun_at is null and given_at is null returning 1 as one`
  await sqlOf(tx)`update start_rounds set from_whom = null where area_id = ${tx.area} and from_whom = ${from}`
  await endManyFromOne(tx)
  return rows.length
}

/** The start at which this run waits for a person. Null: it does not. */
export async function heldStartOf(tx: AreaTx, runId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`select trigger_id as id from starts where area_id = ${tx.area} and run_id = ${runId} and held_from is not null and begun_at is null and given_at is null`)?.id ?? null
}

/** The entries for the operators of the starts where nothing of any sender waits for a person any more. */
export async function endManyFromOne(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    delete from troubles t where t.area_id = ${tx.area} and t.code = ${MANY_FROM_ONE} and not exists (
      select 1 from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where s.area_id = ${tx.area} and s.trigger_id = t.about ->> 'trigger' and s.held_from is not null and s.begun_at is null and s.given_at is null and r.ended_at is null)`
}

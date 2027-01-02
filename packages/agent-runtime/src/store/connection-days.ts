/**
 * How many calls each system of a connection got on each day (#2215), for its page and for the share that the Runtime may take of them. It is no record: a program
 * that is killed loses what it counted in its last seconds, as long as nobody has set a limit.
 */
import { all, type AreaTx, one, sqlOf } from './internal.ts'

/** What a system has said about the calls of everybody in the company: so many of so many. */
export interface SaidUse {
  used: number
  all: number
  at: Date
}

export interface ConnectionDay {
  /** `2027-01-02`, on the clock of the area. */
  day: string
  calls: number
  said: SaidUse | null
}

/**
 * One call more, as long as there are fewer than `most`. Of two programs that ask for the last one, one gets it. `calls`: how many there are with this one. Null:
 * there is none left.
 */
export async function countCall(tx: AreaTx, { connection, day, most }: { connection: string; day: string; most: number }): Promise<number | null> {
  const [row] = await sqlOf(tx)<{ calls: number }>`
    insert into connection_days as d (area_id, connection, day, calls) select ${tx.area}, ${connection}, ${day}::date, 1 where ${most}::bigint > 0
    on conflict (area_id, connection, day) do update set calls = d.calls + 1 where d.calls < ${most}::bigint
    returning calls::float8 as calls`
  return row?.calls ?? null
}

export interface CallsOfDay {
  connection: string
  day: string
  /** The run that asked. Null: no run did, such as for the documents of a knowledge base. */
  runId: string | null
  calls: number
  /** They stand in the sum of the day already (`countCall`). */
  isCounted: boolean
}

/** What a program has counted since it wrote the last time, by the workflow of each run, and what the systems have said. */
export async function noteCalls(tx: AreaTx, calls: readonly CallsOfDay[], said: ReadonlyArray<SaidUse & { connection: string; day: string }>): Promise<void> {
  const sql = sqlOf(tx)
  // in one order, so that two programs do not wait for each other
  if (calls.length > 0) {
    const rows = JSON.stringify(calls)
    await sql`
      insert into connection_days as d (area_id, connection, day, calls)
      select ${tx.area}, c.connection, c.day, sum(c.calls) filter (where not c."isCounted")
      from jsonb_to_recordset(${rows}::text::jsonb) as c (connection text, day date, calls bigint, "isCounted" boolean)
      group by c.connection, c.day having sum(c.calls) filter (where not c."isCounted") > 0 order by c.connection, c.day
      on conflict (area_id, connection, day) do update set calls = d.calls + excluded.calls`
    await sql`
      insert into connection_day_uses as u (area_id, connection, day, package, workflow, calls)
      select ${tx.area}, c.connection, c.day, coalesce(r.package, ''), coalesce(r.workflow, ''), sum(c.calls)
      from jsonb_to_recordset(${rows}::text::jsonb) as c (connection text, day date, calls bigint, "runId" text) left join runs r on r.area_id = ${tx.area} and r.id = c."runId"
      group by 2, 3, 4, 5 order by 2, 3, 4, 5
      on conflict (area_id, connection, day, package, workflow) do update set calls = u.calls + excluded.calls`
  }
  if (said.length > 0)
    await sql`
      insert into connection_days as d (area_id, connection, day, calls, said_used, said_all, said_at)
      select ${tx.area}, s.connection, s.day, 0, s.used, s.all, s.at
      from jsonb_to_recordset(${JSON.stringify(said)}::text::jsonb) as s (connection text, day date, used bigint, "all" bigint, at timestamptz) order by s.connection, s.day
      on conflict (area_id, connection, day) do update set said_used = excluded.said_used, said_all = excluded.said_all, said_at = excluded.said_at
        where d.said_at is null or d.said_at <= excluded.said_at`
}

/** What its system said last, on whichever day. */
export async function lastSaidUse(tx: AreaTx, connection: string): Promise<SaidUse | null> {
  const [row] = await sqlOf(tx)<SaidUse>`
    select said_used::float8 as used, said_all::float8 as "all", said_at as at from connection_days
    where area_id = ${tx.area} and connection = ${connection} and said_at is not null order by day desc limit 1`
  return row ?? null
}

/** The days since `from`, the newest first. A day without a call is not there. */
export async function listConnectionDays(tx: AreaTx, connection: string, from: string): Promise<ConnectionDay[]> {
  const rows = await sqlOf(tx)<{ day: string; calls: number; used: number | null; all: number | null; at: Date | null }>`
    select to_char(day, 'YYYY-MM-DD') as day, calls::float8 as calls, said_used::float8 as used, said_all::float8 as "all", said_at as at
    from connection_days where area_id = ${tx.area} and connection = ${connection} and day >= ${from}::date order by connection_days.day desc`
  return all(rows).map(({ day, calls, used, all: most, at }) => ({ day, calls, said: used === null || most === null || at === null ? null : { used, all: most, at } }))
}

/** Who asked on that day, whoever asked most first. `package` and `workflow` null: no run did. */
export async function listConnectionUsesOfDay(tx: AreaTx, { connection, day, limit }: { connection: string; day: string; limit: number }): Promise<Array<{ package: string | null; workflow: string | null; calls: number }>> {
  return all(await sqlOf(tx)<{ package: string | null; workflow: string | null; calls: number }>`
    select nullif(package, '') as package, nullif(workflow, '') as workflow, calls::float8 as calls from connection_day_uses
    where area_id = ${tx.area} and connection = ${connection} and day = ${day}::date order by connection_day_uses.calls desc, connection_day_uses.package, connection_day_uses.workflow limit ${limit}`)
}

/** Days before this one are of no use to anybody. */
export async function deleteOldConnectionDays(tx: AreaTx, before: string): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from connection_day_uses where area_id = ${tx.area} and day < ${before}::date`
  const row = one(await sql<{ count: number }>`with gone as (delete from connection_days where area_id = ${tx.area} and day < ${before}::date returning 1) select count(*)::int as count from gone`)
  return row!.count
}

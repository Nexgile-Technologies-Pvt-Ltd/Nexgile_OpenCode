/**
 * What the tests of connections found, and which requests of runs wait until one is repaired (CNX-1, #2009). Whether a connection is refused is one
 * row for all copies of the program: whoever waits reads it with a lock, so nobody begins to wait for something that was repaired in this moment.
 */
import type { ConnectionTest } from '../contracts/index.ts'
import { all, type AreaTx, one, sqlOf } from './internal.ts'
import { saveableJson } from './saveable.ts'

export interface KeptTest {
  connection: string
  /** A digest of what was tested. When the connection has another one by now, this says nothing about it. */
  of: string
  test: ConnectionTest
  /** Null: the Runtime itself. */
  by: string | null
  /** When it began. */
  at: Date
  /** The last one that was good. */
  goodAt: Date | null
  /** Runs that need it wait. Null: they do not. */
  refusedSince: Date | null
}

export interface NewTest extends Pick<KeptTest, 'connection' | 'of' | 'test' | 'by' | 'at'> {
  /** Whether the system refuses the sign-in now. Null: this test cannot say it, so what holds goes on. */
  isRefused: boolean | null
  /** When the Runtime looks again by itself, as long as it is refused. */
  lookAt: Date
  looks: number
}

interface Raw extends Omit<KeptTest, 'test'> {
  test: string
}

/** Keeps the last test. Null: a later one is here already, or the connection is not there any more. `was`: since when it was refused before. */
export async function putConnectionTest(tx: AreaTx, { connection, of, test, by, at, isRefused, lookAt, looks }: NewTest): Promise<{ was: Date | null; refusedSince: Date | null } | null> {
  const sql = sqlOf(tx)
  // one after the other, also the first ones of a connection
  const there = await sql`select 1 from connections where area_id = ${tx.area} and name = ${connection} for no key update`
  if (there.length === 0) return null
  const before = one(await sql<{ was: Date | null }>`select refused_since as was from connection_tests where area_id = ${tx.area} and connection = ${connection}`)
  const row = one(
    await sql<{ refusedSince: Date | null }>`
      insert into connection_tests as t (area_id, connection, tested_what, is_ok, result, tested_by, tested_at, good_at, refused_since, look_at, looks)
      values (${tx.area}, ${connection}, ${of}, ${test.ok}, ${saveableJson(test)}::text::json, ${by}, ${at}, case when ${test.ok}::boolean then ${at}::timestamptz end,
        case when ${isRefused}::boolean then ${at}::timestamptz end, case when ${isRefused}::boolean then ${lookAt}::timestamptz end, ${looks})
      on conflict (area_id, connection) do update set
        tested_what = excluded.tested_what, is_ok = excluded.is_ok, result = excluded.result, tested_by = excluded.tested_by, tested_at = excluded.tested_at, good_at = coalesce(excluded.good_at, t.good_at),
        refused_since = case when ${isRefused}::boolean is null then t.refused_since when ${isRefused}::boolean then coalesce(t.refused_since, excluded.refused_since) end,
        look_at = case when ${isRefused}::boolean or (${isRefused}::boolean is null and t.refused_since is not null) then ${lookAt}::timestamptz end,
        looks = excluded.looks
      where t.tested_at <= excluded.tested_at
      returning refused_since as "refusedSince"`,
  )
  return row && { was: before?.was ?? null, refusedSince: row.refusedSince }
}

function asKept({ test, ...row }: Raw): KeptTest {
  const kept = JSON.parse(test) as Omit<ConnectionTest, 'old'> & { old?: { works: boolean; until: string | null } }
  const { old, ...rest } = kept
  return { ...row, test: { ...rest, ...(old && { old: { works: old.works, until: old.until === null ? null : new Date(old.until) } }) } }
}

export async function getConnectionTest(tx: AreaTx, connection: string): Promise<KeptTest | null> {
  const row = one(
    await sqlOf(tx)<Raw>`
      select connection, tested_what as of, result::text as test, tested_by as by, tested_at as at, good_at as "goodAt", refused_since as "refusedSince"
      from connection_tests where area_id = ${tx.area} and connection = ${connection}`,
  )
  return row && asKept(row)
}

export async function listConnectionTests(tx: AreaTx): Promise<KeptTest[]> {
  const rows = await sqlOf(tx)<Raw>`
    select connection, tested_what as of, result::text as test, tested_by as by, tested_at as at, good_at as "goodAt", refused_since as "refusedSince"
    from connection_tests where area_id = ${tx.area} order by connection`
  return rows.map(asKept)
}

/**
 * Takes the next look at a refused connection for the caller alone, until `until`: other copies of the program see the same row, and `of` is what the
 * caller is going to test. `isOver`: nobody has to wait for it any more, whatever a test says. False: somebody else has it, or it changed meanwhile.
 */
export async function takeConnectionLook(tx: AreaTx, { connection, lookAt }: { connection: string; lookAt: Date }, { until, of, isOver }: { until: Date; of: string; isOver: boolean }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update connection_tests set tested_what = ${of}, look_at = case when not ${isOver}::boolean then ${until}::timestamptz end, refused_since = case when not ${isOver}::boolean then refused_since end
    where area_id = ${tx.area} and connection = ${connection} and refused_since is not null and look_at = ${lookAt} returning connection`
  return rows.length > 0
}

export interface WantedConnection {
  connection: string
  /** The kind that the package needs. */
  kind: string
  /** The settings have none with this name, or one of another kind. */
  isMissing: boolean
  /** A call has just been refused. It waits also when the connection is good again in this moment: then the next round of the watch lets it go. */
  wasRefused?: boolean
}

/**
 * From now on this request waits until the connection is repaired: the run gets the signal of the number that comes back, the same one for the
 * same request until its signal is on its way. Null: nothing is wrong with it any more.
 */
export async function waitForConnection(tx: AreaTx, { connection, kind, isMissing, wasRefused = false }: WantedConnection, by: { runId: string; requestKey: string }, id: string, at: Date): Promise<string | null> {
  const sql = sqlOf(tx)
  if (!isMissing && !wasRefused) {
    const refused = await sql`select 1 from connection_tests where area_id = ${tx.area} and connection = ${connection} and refused_since is not null for share`
    if (refused.length === 0) return null
  }
  const [row] = await sql<{ id: string }>`
    insert into connection_waits (area_id, id, connection, kind, is_missing, run_id, request_key, since)
    values (${tx.area}, ${id}, ${connection}, ${kind}, ${isMissing}, ${by.runId}, ${by.requestKey}, ${at})
    on conflict (area_id, run_id, request_key, connection) where told_at is null do update set kind = excluded.kind, is_missing = excluded.is_missing
    returning id`
  return row!.id
}

/** Some of those who wait for a connection of this kind, also those whose signal was on its way before `tellAgain` and never came. From now on each of them is told. */
export async function takeConnectionWaits(tx: AreaTx, { connection, kind }: Pick<WantedConnection, 'connection' | 'kind'>, { at, tellAgain, limit }: { at: Date; tellAgain: Date; limit: number }): Promise<Array<{ id: string; runId: string }>> {
  const rows = await sqlOf(tx)<{ id: string; runId: string }>`
    update connection_waits w set told_at = ${at} from (
      select id from connection_waits where area_id = ${tx.area} and connection = ${connection} and kind = ${kind} and (told_at is null or told_at < ${tellAgain})
      order by since, id limit ${limit} for update skip locked
    ) next
    where w.area_id = ${tx.area} and w.id = next.id returning w.id, w.run_id as "runId"`
  return [...rows]
}

/** These runs have heard it. */
export async function endConnectionWaits(tx: AreaTx, ids: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from connection_waits where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
}

/** How many runs wait for each connection. */
export async function countConnectionWaits(tx: AreaTx): Promise<Map<string, number>> {
  const rows = await sqlOf(tx)<{ connection: string; runs: number }>`
    select w.connection, count(distinct w.run_id)::int as runs from connection_waits w join runs r on r.area_id = w.area_id and r.id = w.run_id and r.ended_at is null
    where w.area_id = ${tx.area} and w.told_at is null group by w.connection`
  return new Map(rows.map(({ connection, runs }) => [connection, runs]))
}

export interface WaitingRun {
  id: string
  package: string
  workflow: string
  since: Date
}
/** The runs that wait for one connection, first those that have waited longest. */
export async function listConnectionWaits(tx: AreaTx, connection: string, limit: number): Promise<WaitingRun[]> {
  return all(await sqlOf(tx)<WaitingRun>`
    select r.id, r.package, r.workflow, min(w.since) as since from connection_waits w join runs r on r.area_id = w.area_id and r.id = w.run_id and r.ended_at is null
    where w.area_id = ${tx.area} and w.connection = ${connection} and w.told_at is null group by r.id, r.package, r.workflow order by since, r.id limit ${limit}`)
}

/** With the data of the case. */
export async function forgetConnectionWaits(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from connection_waits where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

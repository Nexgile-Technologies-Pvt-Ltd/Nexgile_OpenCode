/**
 * What the system behind a connection keeps otherwise than it was sent, for each action and field (docs/agents/kept-otherwise.md). Names and counts only: what was sent and
 * what stands there is with the attempt, and goes with it.
 */
import type { KeptHow, KeptOtherwise } from '../contracts/index.ts'
import { type AreaTx, sqlOf } from './internal.ts'

/** Which action of which package, and the connection of the area behind it. */
export interface OtherwiseOf {
  package: string
  action: string
  connection: string
}

export interface OtherwiseRow extends OtherwiseOf {
  id: string
  field: string
  how: KeptHow
  by: number | null
  times: number
  firstAt: Date
  lastAt: Date
  lastRun: string
  lastAttempt: string
  /** Since then the system takes more, or a person (`overBy`) has said that it is put right. */
  overAt: Date | null
  overBy: string | null
}

const sorted = (fields: readonly KeptOtherwise[]): KeptOtherwise[] => [...fields].sort((a, b) => (`${a.field}\n${a.how}` < `${b.field}\n${b.how}` ? -1 : 1))

/** Counts one more time. Always in the same order, so that two at the same moment do not wait for each other. */
export async function noteOtherwise(tx: AreaTx, of: OtherwiseOf, fields: readonly KeptOtherwise[], { runId, attemptId, at }: { runId: string; attemptId: string; at: Date }): Promise<void> {
  for (const { field, how, by } of sorted(fields)) {
    await sqlOf(tx)`
      insert into kept_otherwise as k (area_id, id, package, action, connection, field, how, by, first_at, last_at, last_run, last_attempt)
      values (${tx.area}, ${crypto.randomUUID()}, ${of.package}, ${of.action}, ${of.connection}, ${field}, ${how}, ${by}, ${at}, ${at}, ${runId}, ${attemptId})
      on conflict (area_id, package, action, connection, field, how) do update set
        by = excluded.by, times = k.times + 1, last_at = greatest(k.last_at, excluded.last_at), last_run = excluded.last_run, last_attempt = excluded.last_attempt, over_at = null, over_by = null`
  }
}

/** A text that is longer than what the system kept once stands there whole: it takes more now. */
export async function otherwiseIsOver(tx: AreaTx, of: OtherwiseOf, whole: ReadonlyArray<{ field: string; letters: number }>, at: Date): Promise<void> {
  for (const { field, letters } of [...whole].sort((a, b) => (a.field < b.field ? -1 : 1))) {
    await sqlOf(tx)`
      update kept_otherwise set over_at = ${at}
      where area_id = ${tx.area} and package = ${of.package} and action = ${of.action} and connection = ${of.connection} and field = ${field} and how = 'cut' and by < ${letters} and over_at is null`
  }
}

/** What is known of one action and has not ended, seen since `since`. */
export async function knownOtherwise(tx: AreaTx, of: OtherwiseOf, since: Date): Promise<OtherwiseRow[]> {
  return [...(await sqlOf(tx)<OtherwiseRow>`
    select id, package, action, connection, field, how, by, times, first_at as "firstAt", last_at as "lastAt", last_run as "lastRun", last_attempt as "lastAttempt", over_at as "overAt", over_by as "overBy"
    from kept_otherwise where area_id = ${tx.area} and package = ${of.package} and action = ${of.action} and connection = ${of.connection} and over_at is null and last_at >= ${since}
    order by field, how`)]
}

/** All of an area: what still is so first, and the newest first in both. */
export async function listOtherwise(tx: AreaTx, limit: number): Promise<{ rows: OtherwiseRow[]; total: number }> {
  const rows = await sqlOf(tx)<OtherwiseRow & { total: number }>`
    select id, package, action, connection, field, how, by, times, first_at as "firstAt", last_at as "lastAt", last_run as "lastRun", last_attempt as "lastAttempt", over_at as "overAt", over_by as "overBy",
      (count(*) over ())::int as total
    from kept_otherwise where area_id = ${tx.area} order by over_at is not null, last_at desc, id limit ${limit}`
  return { rows: rows.map(({ total: _, ...row }) => row), total: rows[0]?.total ?? 0 }
}

/** A person has put it right over there. False: it is not there, or it was over already. */
export async function endOtherwise(tx: AreaTx, id: string, by: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update kept_otherwise set over_at = ${at}, over_by = ${by} where area_id = ${tx.area} and id = ${id} and over_at is null returning id`).length > 0
}

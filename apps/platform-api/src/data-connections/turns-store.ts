/** ACR-9 (#2464): who waits at a source and who has a place there, in the database of the platform, so that all its copies count together (the migration "data_turns" says what the rows mean). */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { DataBudget, DataPeopleOnly } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import { beforeIt, type TurnRow, type Work } from './turns-order.ts'

/** One that waits says so more than once in a second. After so long its copy of the platform is gone, and nobody waits behind it. */
const WAITS_MS = 8_000
/** One that has a place says so every few seconds. After so long its copy is gone. The source may go on with its question all the same, for as long as that one may take (`limit_ms`). */
const HOLDS_MS = 30_000
const overSince = (tx: Tx): SqlFragment => tx.fragment`clock_timestamp() - greatest(limit_ms, ${HOLDS_MS}::int) * interval '1 millisecond'`

export interface NewTurn {
  id: string
  userId: string | null
  isProgram: boolean
  limitMs: number
  across: { id: string; part: string } | null
}
export interface Ended {
  id: string
  /** Without a place nothing was asked. */
  ms: number
}
/** A source, as the next look at its line needs it. Times are those of the database, in milliseconds, so that two copies with other clocks say the same. */
export interface Line {
  /** Null: the connection is gone or paused. */
  budget: DataBudget | null
  turns: TurnRow[]
  work: Work
  awaySince: number | null
  triedAt: number | null
  slowSince: number | null
  slowTimes: number | null
  lookedAt: number | null
  now: number
}

/** One copy after the other, for one source. */
export const lockLine = (tx: OrgTx, connectionId: string) => tx.named('data.turns_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-turns:${connectionId}`}, 0))`

/** Those that are over go, and those of a copy that is gone: with the work that they can have cost. Answers that work in milliseconds. */
export async function dropOver(tx: OrgTx, connectionId: string, ended: readonly Ended[]): Promise<number> {
  const ids = textArray(ended.map(({ id }) => id))
  const gone = await tx.named('data.turns_over')<{ id: string; ms: number }>`
    delete from data_turns where org_id = ${tx.orgId} and connection_id = ${connectionId} and (id = any(${ids}::uuid[])
      or (took_at is null and seen_at < clock_timestamp() - ${WAITS_MS}::int * interval '1 millisecond')
      or (took_at is not null and seen_at < ${overSince(tx)}))
    returning id, case when took_at is null then 0 else limit_ms end as ms`
  const own = new Map(ended.map(({ id, ms }) => [id, ms]))
  return gone.reduce((sum, { id, ms }) => sum + (own.get(id) ?? ms), 0)
}
export async function putTurns(tx: OrgTx, connectionId: string, turns: readonly NewTurn[]): Promise<void> {
  if (turns.length === 0) return
  await tx.named('data.turns_in')`
    insert into data_turns (org_id, id, connection_id, user_id, is_program, asked_at, seen_at, limit_ms, across_id, part)
    select ${tx.orgId}, t.id, ${connectionId}, t."userId", t."isProgram", clock_timestamp(), clock_timestamp(), t."limitMs", t."acrossId", t.part
    from jsonb_to_recordset(${JSON.stringify(turns.map(({ across, ...turn }) => ({ ...turn, acrossId: across?.id ?? null, part: across?.part ?? null })))}::text::jsonb) as t(id uuid, "userId" uuid, "isProgram" boolean, "limitMs" integer, "acrossId" uuid, part text)
    on conflict (org_id, id) do nothing`
}
/** This copy is there, and so are these. */
export const turnsAreSeen = (tx: OrgTx, ids: readonly string[]) => tx.named('data.turns_seen')`update data_turns set seen_at = clock_timestamp() where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[])`
export const takePlaces = (tx: OrgTx, ids: readonly string[]) => tx.named('data.turns_take')`
  update data_turns set took_at = clock_timestamp(), seen_at = clock_timestamp() where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and took_at is null`

const msOf = (at: Date | null): number | null => at?.getTime() ?? null
interface LineRow {
  budget: DataBudget
  work: Work | null
  awaySince: Date | null
  triedAt: Date | null
  slowSince: Date | null
  slowTimes: number | null
  lookedAt: Date | null
  now: Date
}
interface FoundTurn extends Omit<TurnRow, 'askedAt' | 'tookAt'> {
  connectionId: string
  askedAt: Date
  tookAt: Date | null
}
const turnOf = ({ connectionId: _, askedAt, tookAt, ...turn }: FoundTurn): TurnRow => ({ ...turn, askedAt: askedAt.getTime(), tookAt: msOf(tookAt) })
const turnsAt = (tx: OrgTx, connectionIds: readonly string[]) => tx.named('data.turns')<FoundTurn>`
  select id, connection_id as "connectionId", user_id as "userId", is_program as "isProgram", asked_at as "askedAt", took_at as "tookAt" from data_turns
  where org_id = ${tx.orgId} and connection_id = any(${textArray(connectionIds)}::uuid[])`

export const budgetOf = ({ atOnce, hourMinutes, peopleOnly }: { atOnce: number; hourMinutes: number | null; peopleOnly: DataPeopleOnly | null }): DataBudget => ({ atOnce, hourMinutes, peopleOnly })

export async function lineAt(tx: OrgTx, connectionId: string): Promise<Line> {
  const [row] = await tx.named('data.line')<LineRow & { isPaused: boolean }>`
    select jsonb_build_object('atOnce', c.at_once, 'hourMinutes', c.hour_minutes, 'peopleOnly', c.people_only) as budget, c.is_paused as "isPaused", l.work, l.away_since as "awaySince", l.tried_at as "triedAt", l.slow_since as "slowSince",
      l.slow_times::float8 as "slowTimes", l.looked_at as "lookedAt", clock_timestamp() as now
    from data_connections c left join data_source_load l on l.org_id = c.org_id and l.connection_id = c.id where c.org_id = ${tx.orgId} and c.id = ${connectionId}`
  if (!row) return { budget: null, turns: [], work: {}, awaySince: null, triedAt: null, slowSince: null, slowTimes: null, lookedAt: null, now: 0 }
  const turns = (await turnsAt(tx, [connectionId])).map(turnOf)
  return {
    budget: row.isPaused ? null : budgetOf(row.budget), turns, work: row.work ?? {}, awaySince: msOf(row.awaySince), triedAt: msOf(row.triedAt), slowSince: msOf(row.slowSince), slowTimes: row.slowTimes, lookedAt: msOf(row.lookedAt), now: row.now.getTime(),
  }
}

/** What of it changed. */
export type LoadChange = Partial<{ work: Work; awaySince: number | null; triedAt: number | null; slowSince: number | null; slowTimes: number | null; lookedAt: number }>
const dateOf = (ms: number | null | undefined): Date | null => (ms === null || ms === undefined ? null : new Date(ms))
/** The caller has locked the line. */
export async function putLoad(tx: OrgTx, connectionId: string, change: LoadChange): Promise<void> {
  const has = (key: keyof LoadChange): boolean => key in change
  await tx.named('data.load')`
    insert into data_source_load as l (org_id, connection_id, work, away_since, tried_at, slow_since, slow_times, looked_at)
    values (${tx.orgId}, ${connectionId}, ${JSON.stringify(change.work ?? {})}::text::jsonb, ${dateOf(change.awaySince)}, ${dateOf(change.triedAt)}, ${dateOf(change.slowSince)}, ${change.slowTimes ?? null}, ${dateOf(change.lookedAt)})
    on conflict (org_id, connection_id) do update set
      work = case when ${has('work')} then excluded.work else l.work end, away_since = case when ${has('awaySince')} then excluded.away_since else l.away_since end, tried_at = case when ${has('triedAt')} then excluded.tried_at else l.tried_at end,
      slow_since = case when ${has('slowSince')} then excluded.slow_since else l.slow_since end, slow_times = case when ${has('slowTimes')} then excluded.slow_times else l.slow_times end, looked_at = case when ${has('lookedAt')} then excluded.looked_at else l.looked_at end`
}

// ── whether it is slow ───────────────────────────────────────────────────────

const RECENT_MINUTES = 10
const USUAL_DAYS = 14
/**
 * The last questions that were answered, or ran out of time, each beside what questions to the same tables took in the two weeks before. One whose tables were not asked at least five times
 * says nothing.
 */
export async function recentAndUsual(tx: OrgTx, connectionId: string, at: Date): Promise<Array<{ ms: number; usualMs: number }>> {
  const from = new Date(at.getTime() - RECENT_MINUTES * 60_000)
  return (await tx.named('data.slow')<{ ms: number; usualMs: number }>`
    with recent as (
      select tables, ms from data_questions where org_id = ${tx.orgId} and connection_id = ${connectionId} and asked_at >= ${from} and ms is not null and (state = 'ok' or reason = 'time') order by asked_at desc limit 50
    ), usual as (
      select b.tables, percentile_cont(0.5) within group (order by b.ms) as ms from (
        select tables, ms from data_questions where org_id = ${tx.orgId} and connection_id = ${connectionId} and asked_at < ${from} and asked_at >= ${new Date(at.getTime() - USUAL_DAYS * 86_400_000)} and state = 'ok' and ms is not null
        order by asked_at desc limit 5000) b
      where b.tables in (select tables from recent) group by b.tables having count(*) >= 5
    )
    select r.ms::float8 as ms, u.ms::float8 as "usualMs" from recent r join usual u on u.tables = r.tables`).map((row) => ({ ...row }))
}

// ── for whoever looks at it ──────────────────────────────────────────────────

/** How many others come before each of these questions, by its id. One that does not wait is not in it. */
export async function beforeQuestions(tx: OrgTx, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const found = await tx.named('data.turns_of')<{ id: string; connectionId: string }>`select id, connection_id as "connectionId" from data_turns where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and took_at is null`
  return positions(tx, found.map(({ id, connectionId }) => ({ key: id, id, connectionId })))
}
/** The same for the parts of a question over several sources, by the id of the part. */
export async function beforeParts(tx: OrgTx, acrossId: string): Promise<Map<string, number>> {
  const found = await tx.named('data.turns_of_parts')<{ id: string; connectionId: string; part: string }>`
    select id, connection_id as "connectionId", part from data_turns where org_id = ${tx.orgId} and across_id = ${acrossId} and took_at is null and part is not null`
  return positions(tx, found.map(({ id, connectionId, part }) => ({ key: part, id, connectionId })))
}
async function positions(tx: OrgTx, of: ReadonlyArray<{ key: string; id: string; connectionId: string }>): Promise<Map<string, number>> {
  if (of.length === 0) return new Map()
  const lines = Map.groupBy(await turnsAt(tx, [...new Set(of.map(({ connectionId }) => connectionId))]), ({ connectionId }) => connectionId)
  const found = new Map<string, number>()
  for (const { key, id, connectionId } of of) {
    const before = beforeIt((lines.get(connectionId) ?? []).map(turnOf), id)
    if (before !== null) found.set(key, Math.min(before, found.get(key) ?? Infinity))
  }
  return found
}

export interface LoadRow extends Pick<LineRow, 'work' | 'awaySince' | 'triedAt' | 'slowSince' | 'slowTimes'> {
  running: number
  waiting: number
}
/** How some sources are now, by the id of their connection. One of which nothing is known is not in it. */
export async function loadsOf(tx: OrgTx, connectionIds: readonly string[]): Promise<Map<string, LoadRow>> {
  if (connectionIds.length === 0) return new Map()
  const rows = await tx.named('data.loads')<LoadRow & { id: string }>`
    select l.connection_id as id, l.work, l.away_since as "awaySince", l.tried_at as "triedAt", l.slow_since as "slowSince", l.slow_times::float8 as "slowTimes",
      (select count(*)::int from data_turns t where t.org_id = l.org_id and t.connection_id = l.connection_id and t.took_at is not null) as running,
      (select count(*)::int from data_turns t where t.org_id = l.org_id and t.connection_id = l.connection_id and t.took_at is null and t.seen_at > clock_timestamp() - ${WAITS_MS}::int * interval '1 millisecond') as waiting
    from data_source_load l where l.org_id = ${tx.orgId} and l.connection_id = any(${textArray(connectionIds)}::uuid[])`
  return new Map(rows.map(({ id, ...row }) => [id, { ...row }]))
}

/** Lines of copies that are gone, at sources that nobody asks any more. */
export const dropOldTurns = async (tx: Tx): Promise<number> => (await tx.named('data.turns_old')`
  delete from data_turns where seen_at < ${overSince(tx)} returning 1`).length

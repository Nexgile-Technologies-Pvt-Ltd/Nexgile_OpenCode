/**
 * What a judge that is a program is tried on, and what it said there (EVA-5; migration 0717_judges_with_programs.sql says what the rows mean). Every function runs in the caller's organisation
 * transaction.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioJudgeRuns } from '@nexgile/platform-client'

/** Whether an order is a try of a judge, and of which project. Null: it is none. */
export async function projectOfTry(tx: OrgTx, id: string): Promise<string | null> {
  const [row] = await forNobody(tx, () => tx.named('studio.judge_tries.of_order')<{ projectId: string }>`select project_id as "projectId" from studio_judge_tries where org_id = ${tx.orgId} and id = ${id}`)
  return row?.projectId ?? null
}

export interface TryRow {
  id: string
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  rows: Uint8Array
  /** Null: the order for it is open, or ended without an answer. */
  state: 'done' | 'failed' | null
  message: string | null
  endedAt: Date | null
  results: Uint8Array | null
  /** What became of the order. Null after 30 days. */
  order: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  orderFailed: string | null
  orderEndedAt: Date | null
}

export async function findTry(tx: OrgTx, projectId: string, id: string): Promise<TryRow | null> {
  const [row] = await tx.named('studio.judge_tries.get')<TryRow>`
    select t.id, t.created_by as "createdBy", u.display_name as "createdByName", t.created_at as "createdAt", t.rows_encrypted as rows, t.state, t.message, t.ended_at as "endedAt", t.results_encrypted as results,
      o.state as "order", o.failed as "orderFailed", o.ended_at as "orderEndedAt"
    from studio_judge_tries t left join users u on u.id = t.created_by left join studio_runtime_orders o on o.org_id = t.org_id and o.id = t.id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = ${id}`
  return row ?? null
}

/** Those of this person that did not end. */
export async function openTriesOf(tx: OrgTx, projectId: string, userId: string): Promise<string[]> {
  const rows = await tx.named('studio.judge_tries.open')<{ id: string }>`
    select t.id from studio_judge_tries t join studio_runtime_orders o on o.org_id = t.org_id and o.id = t.id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.created_by = ${userId} and o.state in ('waiting', 'taken')`
  return rows.map(({ id }) => id)
}

/** Writes it, and leaves the newest `keep` ones of the project. */
export async function insertTry(tx: OrgTx, { id, projectId, userId, at, rows }: { id: string; projectId: string; userId: string; at: Date; rows: Uint8Array }, keep: number): Promise<void> {
  await tx.named('studio.judge_tries.insert')`insert into studio_judge_tries (org_id, id, project_id, created_by, created_at, rows_encrypted) values (${tx.orgId}, ${id}, ${projectId}, ${userId}, ${at}, ${rows})`
  await tx.named('studio.judge_tries.trim')`
    delete from studio_judge_tries where org_id = ${tx.orgId} and project_id = ${projectId} and id not in (
      select id from studio_judge_tries where org_id = ${tx.orgId} and project_id = ${projectId} order by id desc limit ${keep})`
}

export async function endTry(tx: OrgTx, id: string, { state, at, message, results }: { state: 'done' | 'failed'; at: Date; message?: string; results?: Uint8Array }): Promise<void> {
  await tx.named('studio.judge_tries.end')`
    update studio_judge_tries set state = ${state}, ended_at = ${at}, message = ${message?.slice(0, 2_000) ?? null}, results_encrypted = ${results ?? null} where org_id = ${tx.orgId} and id = ${id}`
}

// ── what the last tests gave ─────────────────────────────────────────────────

export async function keepRuns(tx: OrgTx, { projectId, orderId, version, runs, leftOut, content, at }: { projectId: string; orderId: string; version: number; runs: number; leftOut: number; content: Uint8Array; at: Date }): Promise<void> {
  await tx.named('studio.judged_runs.keep')`
    insert into studio_judged_runs (org_id, project_id, order_id, version, runs, left_out, content_encrypted, at) values (${tx.orgId}, ${projectId}, ${orderId}, ${version}, ${runs}, ${leftOut}, ${content}, ${at})
    on conflict (org_id, project_id) do update set order_id = excluded.order_id, version = excluded.version, runs = excluded.runs, left_out = excluded.left_out, content_encrypted = excluded.content_encrypted, at = excluded.at`
}

export async function aboutRuns(tx: OrgTx, projectId: string): Promise<StudioJudgeRuns['tests']> {
  const [row] = await tx.named('studio.judged_runs.about')<{ runs: number; leftOut: number; version: number; at: Date }>`
    select runs, left_out as "leftOut", version, at from studio_judged_runs where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ? { ...row, at: row.at.toISOString() } : null
}

export async function runsOfTests(tx: OrgTx, projectId: string): Promise<{ orderId: string; leftOut: number; content: Uint8Array } | null> {
  const [row] = await tx.named('studio.judged_runs.get')<{ orderId: string; leftOut: number; content: Uint8Array }>`
    select order_id as "orderId", left_out as "leftOut", content_encrypted as content from studio_judged_runs where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ? { ...row, content: new Uint8Array(row.content) } : null
}

/** The last tries of drafts of this project that came to their end, the newest first. */
export async function lastTries(tx: OrgTx, projectId: string, limit: number): Promise<Array<{ id: string; changes: number }>> {
  return await tx.named('studio.judged_runs.tries')<{ id: string; changes: number }>`
    select id, changes from studio_tries where org_id = ${tx.orgId} and project_id = ${projectId} and ended = 'done' and not is_cut order by id desc limit ${limit}`
}

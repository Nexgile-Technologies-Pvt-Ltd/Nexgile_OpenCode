/**
 * TRC-3: withdrawn files in the database. `source_state = 'withdrawn'` says that a file does not count any more, also for
 * one that was uploaded and that a person marked; `withdrawn_*` say since when, why, and who (migration 0243).
 *
 * - Whatever withdraws a file writes `goes`, whatever brings it back writes `comesBack`: a sync (sync-withdrawal.ts), a
 *   script (sources.ts), a person (by-hand.ts).
 * - The people whose requirements rest on it are told by the job (specs/source-changes/withdrawn.ts), of a return only
 *   when they were told that it went. So until then a file that is back keeps what was said of its withdrawal.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_NO_ACCESS_DAYS, type KnowledgeFileWithdrawn, type KnowledgeWithdrawalReason, type KnowledgeWithdrawnMark } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { withdrawalsOn } from './switch.ts'

type Fragment = ReturnType<OrgTx['fragment']>

/** What a file `f` gets that goes now, for `reason`: a value, or a piece of the statement. */
export const goes = (tx: OrgTx, reason: KnowledgeWithdrawalReason | null | Fragment, by: { userId: string; note: string | null } | null = null): Fragment => tx.fragment`
  source_state = 'withdrawn', withdrawn_at = now(), withdrawn_reason = ${reason}::text, withdrawn_by = ${by?.userId ?? null}::uuid, withdrawn_note = ${by?.note ?? null}::text, withdrawn_told_at = null`

/** What a file `f` gets that counts again; `state` is `current` for one of a source, and null for another. */
export const comesBack = (tx: OrgTx, state: 'current' | null): Fragment => tx.fragment`
  source_state = ${state}::text, withdrawn_at = case when withdrawn_told_at is not null then withdrawn_at end, withdrawn_reason = case when withdrawn_told_at is not null then withdrawn_reason end,
  withdrawn_by = case when withdrawn_told_at is not null then withdrawn_by end, withdrawn_note = case when withdrawn_told_at is not null then withdrawn_note end`

/** Nothing is left of a withdrawal: of a file that is deleted, or whose return was told. */
export const forgotten = (tx: OrgTx): Fragment => tx.fragment`withdrawn_at = null, withdrawn_reason = null, withdrawn_by = null, withdrawn_note = null, withdrawn_told_at = null`

/** Whether people are asked about what rests on the file `f`, which is withdrawn: `withdrawalAsksFrom` in SQL. */
export const asksNow = (tx: OrgTx): Fragment => tx.fragment`(f.withdrawn_reason is distinct from 'no_access' or f.withdrawn_at <= now() - make_interval(days => ${KNOWLEDGE_NO_ACCESS_DAYS}::int))`

// ---- how it is shown ----

export interface WithdrawnRow {
  withdrawnAt: Date | null
  withdrawnReason: KnowledgeWithdrawalReason | null
  withdrawnNote: string | null
  withdrawnByName: string | null
}

/** The columns of a file `f` that `withdrawnJson` shows: none for a file that counts, and while the kill switch is off. */
export const WITHDRAWN_COLUMNS = (tx: OrgTx): Fragment => tx.fragment`
  case when f.source_state = 'withdrawn' and ${withdrawalsOn(tx.orgId)} then f.withdrawn_at end as "withdrawnAt", f.withdrawn_reason as "withdrawnReason", f.withdrawn_note as "withdrawnNote",
  (select u.display_name from users u where u.id = f.withdrawn_by) as "withdrawnByName"`

export function withdrawnJson(r: WithdrawnRow): KnowledgeFileWithdrawn | null {
  if (r.withdrawnAt === null) return null
  return { at: r.withdrawnAt.toISOString(), reason: r.withdrawnReason, note: r.withdrawnNote, byName: r.withdrawnByName?.slice(0, 200) ?? null }
}

/** Those of these files that are withdrawn, with what a person wrote about it. */
export async function withdrawnOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeWithdrawnMark & { note: string | null }>> {
  if (fileIds.length === 0 || !withdrawalsOn(tx.orgId)) return new Map()
  const rows = await tx.named('knowledge.withdrawals.marks')<{ id: string; at: Date; reason: KnowledgeWithdrawalReason | null; note: string | null }>`
    select id, withdrawn_at as at, withdrawn_reason as reason, withdrawn_note as note from knowledge_files
    where org_id = ${tx.orgId} and id = any(${textArray([...new Set(fileIds)])}::uuid[]) and source_state = 'withdrawn' and withdrawn_at is not null`
  return new Map(rows.map(({ id, at, reason, note }) => [id, { at: at.toISOString(), reason, note }]))
}

/** Whether one of the files a search in these places finds is withdrawn. */
export async function hasWithdrawn(tx: OrgTx, scopes: { org: boolean; projectId: string | null }): Promise<boolean> {
  if (!withdrawalsOn(tx.orgId)) return false
  const rows = await tx.named('knowledge.withdrawals.any')`
    select 1 from knowledge_files where org_id = ${tx.orgId} and source_state = 'withdrawn' and ((${scopes.org} and project_id is null) or project_id = ${scopes.projectId}::uuid) limit 1`
  return rows.length > 0
}

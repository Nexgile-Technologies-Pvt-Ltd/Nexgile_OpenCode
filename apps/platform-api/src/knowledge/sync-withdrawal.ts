/**
 * The end of a sync for the files that are gone at their source (SRC-5 step 7): they become `withdrawn` and stay here, or,
 * when they are too many at once (`asksBeforeWithdrawal`), a person is asked first.
 *
 * A connection that lost its right on a folder sees all of its files as gone. So the run changes none of them: they stay
 * `current`, marked `source_missing = 'asked'`, and the source has a question. An Admin of the place (`knowledge.decide`)
 * confirms the withdrawal or keeps the files. While the question is open every further file that is gone joins it, and one
 * that the source names again leaves it. Each change gives the question a new id, and an answer names the id it was given
 * for, so nobody confirms more than they saw.
 *
 * SRC-3: a run whose numbers an Owner or Admin confirmed does not ask: they read how many files go with the other filters.
 *
 * A file that was kept is `current` and marked `kept`: a later full listing without it does not ask again. When the source
 * says once more that it is gone (a deletion in its list of changes), it counts as any other.
 *
 * TRC-3: each file keeps why it is gone (`withdrawn_reason`), from the moment it is asked about: what its source answered
 * (withdrawals/ask-source.ts), or `out_of_scope` for an original that the run found elsewhere, or that a filter leaves out.
 *
 * SRC-6: a question and its answer are about every file, whoever may read it; the run sees all of them, and so does the
 * change that an answer makes.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeSource, KnowledgeWithdrawalBody, KnowledgeWithdrawalReason } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from './files.ts'
import { gonesDue } from './removal/gone.ts'
import { getSource, recordSource, type SourceRights } from './sources.ts'
import { asksBeforeWithdrawal } from './sync-rules.ts'
import { goes } from './withdrawals/store.ts'

export interface WithdrawalOutcome {
  withdrawn: number
  /** Set when this run held files back: how many wait for an answer now, of how many the source has. */
  asked: { files: number; of: number; first: boolean } | null
}

export interface SyncRun {
  runId: string
  /** The run listed everything: what it did not name is gone. */
  full: boolean
  sourceId: string
}

/** Whether the run found the original of the file `f` gone. */
const isGone = (tx: OrgTx, { runId, full }: SyncRun) => tx.fragment`(case when ${full}
  then f.source_missing is distinct from 'kept' and not exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${runId} and i.action = 'copy')
  else exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${runId} and i.action = 'withdraw')
end)`

/** The run found the original of `f` in another place, or a filter leaves it out: only one that is gone has a line that says nothing of it. */
const isElsewhere = (tx: OrgTx, { runId }: SyncRun) => tx.fragment`exists (
  select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${runId} and i.action = 'withdraw' and i.item <> '{}'::jsonb)`

export interface GoneOriginal {
  externalId: string
  /** The original it is attached to there. */
  attachedTo: string | null
}

/** Originals that this run found gone and does not know why, at most `limit`. */
export async function goneOriginals(tx: OrgTx, run: SyncRun, limit: number): Promise<GoneOriginal[]> {
  return tx.named('knowledge.sync.gone_originals')<GoneOriginal>`
    select f.external_id as "externalId", p.external_id as "attachedTo" from knowledge_files f left join knowledge_files p on p.id = f.attached_to and p.org_id = f.org_id and p.source_id = f.source_id
    where f.org_id = ${tx.orgId} and f.source_id = ${run.sourceId} and f.status <> 'deleted' and f.source_state = 'current' and f.source_missing is distinct from 'asked' and ${isGone(tx, run)} and not ${isElsewhere(tx, run)}
    order by f.attached_to nulls first, f.id limit ${limit}`
}

/**
 * Withdraws what the run found gone, or asks. The caller holds the knowledge lock, and has checked that the run is still
 * its own.
 */
export async function withdrawGone(tx: OrgTx, run: SyncRun & { confirmed?: boolean }, why: ReadonlyMap<string, KnowledgeWithdrawalReason>, now: Date): Promise<WithdrawalOutcome> {
  const { runId, sourceId } = run
  const [source] = await tx.named('knowledge.sync.question')<{ open: boolean }>`
    select withdrawal_id is not null as open from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  const back = await tx.named('knowledge.sync.back')`
    update knowledge_files f set source_missing = null, withdrawn_reason = case when f.withdrawn_at is not null then f.withdrawn_reason end
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.source_missing is not null
      and exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${runId} and i.action = 'copy')`
  const open = source?.open ?? false
  const [found] = await tx.named('knowledge.sync.gone')<{ files: number; gone: number; fresh: number }>`
    select count(*)::int as files, (count(*) filter (where gone))::int as gone, (count(*) filter (where gone and asked is not true))::int as fresh
    from (
      select f.source_missing = 'asked' as asked, ${isGone(tx, run)} as gone
      from knowledge_files f where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted' and f.source_state = 'current'
    ) here`
  const { files, gone, fresh } = { files: Number(found!.files), gone: Number(found!.gone), fresh: Number(found!.fresh) }
  const asks = fresh > 0 && (open || (!run.confirmed && asksBeforeWithdrawal(gone, files)))
  let withdrawn = 0
  if (asks || (fresh > 0 && !open)) {
    const reason = tx.fragment`(case when ${isElsewhere(tx, run)} then 'out_of_scope' else ${Object.fromEntries(why)}::jsonb ->> f.external_id end)`
    const changed = await tx.named('knowledge.sync.withdraw')`
      update knowledge_files f set ${asks ? tx.fragment`source_missing = 'asked', withdrawn_reason = ${reason}` : tx.fragment`source_missing = null, ${goes(tx, reason)}`}
      where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted' and f.source_state = 'current' and f.source_missing is distinct from 'asked' and ${isGone(tx, run)}`
    if (!asks) withdrawn = changed.count ?? 0
  }
  if (!asks && !(open && (back.count ?? 0) > 0)) return { withdrawn, asked: null }
  const waiting = await askedFiles(tx, sourceId)
  await tx.named('knowledge.sync.ask')`
    update knowledge_sources set withdrawal_id = case when ${waiting} = 0 then null else ${Bun.randomUUIDv7()}::uuid end,
      withdrawal_asked_at = case when ${waiting} = 0 then null else coalesce(withdrawal_asked_at, ${now}::timestamptz) end
    where id = ${sourceId} and org_id = ${tx.orgId}`
  return { withdrawn, asked: asks ? { files: waiting, of: files, first: !open } : null }
}

async function askedFiles(tx: OrgTx, sourceId: string): Promise<number> {
  const [row] = await tx.named('knowledge.sync.asked_files')<{ n: number }>`
    select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and source_missing = 'asked' and status <> 'deleted'`
  return Number(row?.n ?? 0)
}

/** An Admin's answer. 409 when nothing is asked (any more), or when the question changed since the person read it. */
export async function answerWithdrawal(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: KnowledgeWithdrawalBody, may: SourceRights = {}): Promise<{ source: KnowledgeSource; files: number }> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.sync.question')<{ projectId: string | null; withdrawalId: string | null }>`
    select project_id as "projectId", withdrawal_id as "withdrawalId" from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  if (!source) throw new ApiError('not_found')
  if (source.withdrawalId === null) throw new ApiError('conflict', 'Nothing is asked about this source.', { details: { reason: 'withdrawal_answered' } })
  if (source.withdrawalId !== body.id.toLowerCase()) throw new ApiError('conflict', 'The files the question is about changed. Read it again.', { details: { reason: 'withdrawal_changed' } })
  const answered = await tx.readFilesAs('platform', () => tx.named('knowledge.sync.answer')`
    update knowledge_files set ${body.answer === 'withdraw' ? tx.fragment`source_missing = null, ${goes(tx, tx.fragment`withdrawn_reason`)}` : tx.fragment`source_missing = 'kept', withdrawn_reason = null`}
    where org_id = ${tx.orgId} and source_id = ${sourceId} and source_missing = 'asked' and status <> 'deleted'`)
  await tx.named('knowledge.sync.answered')`
    update knowledge_sources set withdrawal_id = null, withdrawal_asked_at = null, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`
  // SRC-19: they are withdrawn since the day they were gone, so the source's rule may delete them now
  if (body.answer === 'withdraw') await gonesDue(tx, sourceId)
  const files = answered.count ?? 0
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_withdrawal_answered', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId, answer: body.answer, files })
  return { source: await getSource(tx, sourceId, may), files }
}

/** SRC-2: these sources lost their connection, so no sync can say any more what is gone there: their questions go. */
export async function dropWithdrawals(tx: OrgTx, sourceIds: readonly string[]): Promise<void> {
  if (sourceIds.length === 0) return
  const ids = `{${sourceIds.join(',')}}`
  await tx.named('knowledge.sync.drop_questions')`
    update knowledge_sources set withdrawal_id = null, withdrawal_asked_at = null where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) and withdrawal_id is not null`
  await tx.readFilesAs('platform', () => tx.named('knowledge.sync.drop_asked')`
    update knowledge_files set source_missing = null, withdrawn_reason = null where org_id = ${tx.orgId} and source_id = any(${ids}::uuid[]) and source_missing = 'asked'`)
}

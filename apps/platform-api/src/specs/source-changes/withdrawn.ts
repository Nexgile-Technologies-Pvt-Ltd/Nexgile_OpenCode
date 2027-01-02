/**
 * TRC-3: who is told that files were withdrawn that requirements rest on, or came back. Part of the job
 * `knowledge.source_changed` (job.ts), so of an hour's sync at most 15 seconds later.
 *
 * - An organisation's files are taken together: a folder of forty that was archived is one notification a person, not forty.
 *   `knowledge_files.withdrawn_told_at` says that a file was told of.
 * - **Withdrawn**: `specs.source.withdrawn` in the project's activity, one for each document with how many of its sources are
 *   to be checked, and the notification of TRC-2 to the same people. A file that is only closed to its connection waits
 *   `KNOWLEDGE_NO_ACCESS_DAYS` first (`asksNow`): a right often comes back.
 * - **Back**: what was asked is closed, because the file counts again. `specs.source.returned` has how many sources that
 *   were, those that nobody had answered; no notification. Then nothing is left of the withdrawal.
 * - Files of an organisation whose kill switch is off keep waiting.
 * - SRC-6: every file is told of, also one that few people read: a document and a number are all that is said.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_NO_ACCESS_DAYS } from '@nexgile/platform-client'
import type { JobContext } from '../../jobs/registry.ts'
import { asksNow, forgotten } from '../../knowledge/withdrawals/store.ts'
import { withdrawalsOn } from '../../knowledge/withdrawals/switch.ts'
import { asksOfWithdrawn } from './rows.ts'
import { notifyPeople, recordTold, toldDocuments, type TellEnv, type Told } from './tell.ts'

/** Files of one organisation in one transaction. */
const BATCH = 500

const idArray = (ids: readonly string[]) => `{${ids.join()}}`
/** The sources that count, of the files of a batch. */
const counts = (tx: OrgTx) => tx.fragment`r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`

async function tellGone(tx: OrgTx, env: TellEnv): Promise<number> {
  const files = await tx.named('knowledge.withdrawals.tell')<{ id: string }>`
    update knowledge_files set withdrawn_told_at = now() where org_id = ${tx.orgId} and id = any(array(
      select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.source_state = 'withdrawn' and f.withdrawn_at is not null and f.withdrawn_told_at is null and ${asksNow(tx)}
      order by f.id limit ${BATCH} for no key update))
    returning id`
  if (files.length === 0) return 0
  const ids = files.map((f) => f.id).sort()
  const documents = await tx.named('specs.source_changes.tell_withdrawn')<Told>`
    with sources as (
      select r.id, r.document_id, false as read_better from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
      where r.org_id = ${tx.orgId} and r.file_id = any(${idArray(ids)}::uuid[]) and ${counts(tx)} and ${asksOfWithdrawn(tx)}
    )
    ${toldDocuments(tx)}`
  await recordTold(tx, env, 'specs.source.withdrawn', documents)
  await notifyPeople(tx, env, documents, { key: `source-withdrawn:${ids[0]}`, withdrawn: true })
  return files.length
}

async function closeBack(tx: OrgTx, env: TellEnv): Promise<number> {
  const files = await tx.named('knowledge.withdrawals.back')<{ id: string }>`
    select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.source_state is distinct from 'withdrawn' and f.withdrawn_at is not null and f.withdrawn_told_at is not null
    order by f.id limit ${BATCH} for no key update`
  if (files.length === 0) return 0
  const ids = idArray(files.map((f) => f.id))
  const documents = await tx.named('specs.source_changes.tell_back')<Told>`
    with sources as (
      select r.id, r.document_id, false as read_better from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
      where r.org_id = ${tx.orgId} and r.file_id = any(${ids}::uuid[]) and ${counts(tx)} and r.created_at < f.withdrawn_told_at and (r.confirmed_at is null or r.confirmed_at < f.withdrawn_at)
    )
    ${toldDocuments(tx)}`
  await tx.named('knowledge.withdrawals.forget')`update knowledge_files set ${forgotten(tx)} where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
  await recordTold(tx, env, 'specs.source.returned', documents)
  return files.length
}

async function waiting(db: Pick<Db, 'system'>, leaveOut: readonly string[]): Promise<string | null> {
  const rows = await db.system(
    'knowledge.source_changed',
    (tx) => tx.named('knowledge.withdrawals.waiting')<{ orgId: string }>`
      select f.org_id as "orgId" from knowledge_files f
      where f.withdrawn_at is not null and (f.source_state is not distinct from 'withdrawn') = (f.withdrawn_told_at is null)
        and (f.withdrawn_told_at is not null or f.withdrawn_reason is distinct from 'no_access' or f.withdrawn_at <= now() - make_interval(days => ${KNOWLEDGE_NO_ACCESS_DAYS}::int))
        and not (f.org_id = any(${idArray(leaveOut)}::uuid[]))
      order by f.withdrawn_at limit 1`,
    { name: 'knowledge.withdrawals.waiting' },
  )
  return rows[0]?.orgId ?? null
}

/** Tells of the files that wait; answers how many. An organisation that fails is left for the next run. */
export async function runWithdrawals(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs: number, env: TellEnv = {}): Promise<{ withdrawn: number; returned: number }> {
  const until = performance.now() + runMs
  const leaveOut: string[] = []
  const out = { withdrawn: 0, returned: 0 }
  while (!ctx.signal.aborted && performance.now() < until) {
    const orgId = await waiting(ctx.db, leaveOut)
    if (!orgId) break
    if (!withdrawalsOn(orgId)) {
      leaveOut.push(orgId)
      continue
    }
    try {
      const withdrawn = await ctx.db.withOrg(orgId, (tx) => tellGone(tx, env), { name: 'knowledge.withdrawals.tell', files: 'platform' })
      const returned = await ctx.db.withOrg(orgId, (tx) => closeBack(tx, env), { name: 'knowledge.withdrawals.back', files: 'platform' })
      out.withdrawn += withdrawn
      out.returned += returned
      if (withdrawn < BATCH && returned < BATCH) leaveOut.push(orgId)
    } catch (err) {
      leaveOut.push(orgId)
      ctx.log.warn('Withdrawn knowledge files could not be told of: the next run tries it again', { event: 'knowledge.withdrawals_failed', org_id: orgId, error: err instanceof Error ? err.name : 'error' })
    }
  }
  return out
}

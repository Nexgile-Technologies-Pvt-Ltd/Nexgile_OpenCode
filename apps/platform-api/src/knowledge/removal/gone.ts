/**
 * SRC-19: the rule of a source for the files that are gone there: they stay, marked as withdrawn (null, as before), or are
 * deleted after so many days (0 to 90). The days count from the first sync that did not find the file
 * (`knowledge_files.source_gone_at`), so a file in the recycle bin of the source counts from its first day, and one that
 * is restored there in time is found again by the next sync and stays.
 *
 * A file that waited its days goes only once a sync that ended after them did not find it either: while a source is paused, or
 * its system does not answer, nobody knows whether the file was restored there meanwhile.
 *
 * Only a file that is `withdrawn` goes. Many that are gone at once wait for an Admin's answer first (SRC-5), and count from
 * the day they were gone. While a sync of the source is open nothing is deleted: it may just be finding a file again.
 *
 * The job `knowledge.remove_gone` runs when a sync ends, when the rule is set, and from the schedule
 * `knowledge.removals_due` once a day or more often passes for a file; the schedule also starts the job of removals.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeSource } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext, type SourceActor } from '../files.ts'
import { API_SOURCE } from '../source-kind.ts'
import { getSource, recordSource, type SourceRights } from '../sources.ts'
import { enqueueRemoval, enqueueRemoveGone, REMOVALS_DUE_JOB, REMOVE_GONE_JOB } from './queue.ts'
import { holdFiles, removeFile } from './remove.ts'
import { removalsOn } from './switch.ts'

export const REMOVALS_DUE_EVERY_SECONDS = 600
const FILES_PER_TRANSACTION = 50
/** Sources and organisations that one run of the schedule starts a job for. */
const DUE_BATCH = 500
/** A removal that began this long ago and is not done has lost its job. */
const LOST_AFTER_MS = 15 * 60_000

const SYNC: SourceActor = { userId: null }

/** Sets the rule, or takes it away (null). 409 for a source without a connection that says what is gone. */
export async function setDeleteAfter(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, days: number | null, may: SourceRights = {}): Promise<KnowledgeSource> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.removal.rule')<{ projectId: string | null; kind: string; connected: boolean; days: number | null }>`
    select project_id as "projectId", kind, connection_id is not null and state in ('active', 'paused') as connected, delete_after_days as days
    from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  if (!source) throw new ApiError('not_found')
  if (source.kind === API_SOURCE) throw new ApiError('conflict', 'A script deletes its files itself.', { details: { reason: 'source_not_synced' } })
  // without its connection nobody says any more what is gone; a rule can still be taken away
  if (!source.connected && days !== null) throw new ApiError('conflict', 'This source is not kept by a connection any more.', { details: { reason: 'source_not_synced' } })
  if (days !== null && !removalsOn(tx.orgId)) throw new ApiError('feature_disabled', 'Deleting the copies of files that are gone is turned off for now.', { details: { flag: 'specs.knowledge_removals' } })
  if (source.days === days) return getSource(tx, sourceId, may)
  await tx.named('knowledge.removal.set_rule')`update knowledge_sources set delete_after_days = ${days}::smallint, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_deletion_set', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId, delete_after_days: days })
  if (days !== null) await enqueueRemoveGone(tx, sourceId)
  return getSource(tx, sourceId, may)
}

/** A sync of the source ended: what is gone long enough goes now. The rule is read in the same transaction. */
export async function gonesDue(tx: OrgTx, sourceId: string): Promise<void> {
  const [rule] = await tx.named('knowledge.removal.has_rule')`select 1 from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} and delete_after_days is not null`
  if (rule) await enqueueRemoveGone(tx, sourceId)
}

/** Deletes up to `FILES_PER_TRANSACTION` of the source's files; answers how many it took, 0 when none is left. */
async function removeSome(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, sourceId: string, now: Date): Promise<number> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.removal.rule_now')<{ days: number; syncedAt: Date | null }>`
    select s.delete_after_days as days, s.synced_at as "syncedAt" from knowledge_sources s
    where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.delete_after_days is not null and s.connection_id is not null and s.state in ('active', 'paused')
      and not exists (select 1 from knowledge_sync_runs r where r.org_id = s.org_id and r.source_id = s.id and r.finished_at is null and not (r.preview and r.confirmed_at is null))
    for no key update of s`
  if (!source) return 0
  const days = Number(source.days)
  // the day it was gone is the database's clock: the later of the two decides
  const files = await tx.named('knowledge.removal.gone')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and source_state = 'withdrawn' and status <> 'deleted'
      and source_gone_at <= greatest(${now}::timestamptz, now()) - make_interval(days => ${days})
      and (${days} = 0 or source_gone_at <= ${source.syncedAt}::timestamptz - make_interval(days => ${days}))
    order by source_gone_at, id limit ${FILES_PER_TRANSACTION}`
  await holdFiles(tx, files.map((f) => f.id))
  const gone = new Set<string>()
  for (const file of files) {
    // it went with the file it was attached to
    if (gone.has(file.id)) continue
    for (const r of (await removeFile(tx, ctx, SYNC, file.id, { reason: 'source', afterDays: days }, now)).removals) gone.add(r.fileId)
  }
  if (gone.size > 0) await enqueueRemoval(tx, now)
  return files.length
}

export interface GoneDeps {
  audit: AuditSink
}

export function createRemoveGoneHandler(deps: GoneDeps | (() => GoneDeps)) {
  const get = typeof deps === 'function' ? deps : () => deps
  return async function removeGone(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'now' | 'signal'>): Promise<{ files: number }> {
    const { sourceId } = payload
    if (!ctx.orgId || typeof sourceId !== 'string' || !/^[0-9a-f-]{36}$/.test(sourceId)) throw new TypeError(`${REMOVE_GONE_JOB}: payload needs sourceId`)
    let files = 0
    while (removalsOn(ctx.orgId)) {
      ctx.signal.throwIfAborted()
      const some = await ctx.db.withOrg(ctx.orgId, (tx) => removeSome(tx, get(), sourceId, ctx.now()), { name: 'knowledge.remove_gone', files: 'platform' })
      files += some
      if (some < FILES_PER_TRANSACTION) break
    }
    if (files > 0) ctx.log.info('Files that are gone at their source deleted', { event: 'knowledge.gone_removed', source_id: sourceId, files })
    return { files }
  }
}

/** `knowledge.removals_due`: starts the jobs of the sources whose files are due, and of removals that lost theirs. */
export async function startDueRemovals(ctx: Pick<JobContext, 'db' | 'now' | 'log'>): Promise<{ sources: number; orgs: number }> {
  const now = ctx.now()
  const { sources, orgs } = await ctx.db.system(
    'knowledge.removals',
    async (tx) => ({
      sources: await tx.named('knowledge.removal.due_sources')<{ orgId: string; id: string }>`
        select s.org_id as "orgId", s.id from knowledge_sources s
        where s.delete_after_days is not null and s.connection_id is not null and s.state in ('active', 'paused')
          and exists (select 1 from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.source_state = 'withdrawn' and f.status <> 'deleted'
            and f.source_gone_at <= greatest(${now}::timestamptz, now()) - make_interval(days => s.delete_after_days::int)
            and (s.delete_after_days = 0 or f.source_gone_at <= s.synced_at - make_interval(days => s.delete_after_days::int)))
        order by s.id limit ${DUE_BATCH}`,
      orgs: await tx.named('knowledge.removal.lost')<{ orgId: string }>`
        select distinct org_id as "orgId" from knowledge_removals
        where state = 'removing' and asked_at < ${new Date(now.getTime() - LOST_AFTER_MS)} and (taken_until is null or taken_until < ${now}) limit ${DUE_BATCH}`,
    }),
    { name: 'knowledge.removal.due' },
  )
  const due = sources.filter((s) => removalsOn(s.orgId))
  for (const s of due) await ctx.db.withOrg(s.orgId, (tx) => enqueueRemoveGone(tx, s.id), { name: 'knowledge.removal.due' })
  for (const o of orgs) await ctx.db.withOrg(o.orgId, (tx) => enqueueRemoval(tx, now, 0), { name: 'knowledge.removal.due' })
  if (orgs.length > 0) ctx.log.warn('Removed files whose text was still here: their job is started again', { event: 'knowledge.removals_restarted', orgs: orgs.length })
  return { sources: due.length, orgs: orgs.length }
}

export function registerRemoveGoneJobs(registry: JobRegistry, deps: GoneDeps | (() => GoneDeps)): void {
  if (registry.has(REMOVE_GONE_JOB)) return
  const run = createRemoveGoneHandler(deps)
  registry.register(REMOVE_GONE_JOB, {
    samplePayload: { sourceId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    async handler(payload, ctx) {
      await run(payload, ctx)
    },
  })
  registry.register(REMOVALS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: REMOVALS_DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueRemovals(ctx)
    },
  })
}

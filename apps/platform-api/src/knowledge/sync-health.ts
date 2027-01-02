/**
 * Whether connected sources stay up to date (SRC-5 steps 8 and 9): who is told when one does not, and how late the worst
 * one is.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { memberMay } from '../authz/own-roles.ts'
import type { NotificationPayload } from '../notifications/catalogue.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Lifecycle } from '../lifecycle.ts'
import type { Logger } from '../observability/logger.ts'
import type { Gauge } from '../observability/metrics.ts'
import { ofClosedProject, peopleToTell } from '../specs/authz.ts'

/** Failed runs in a row after which the organisation's Owners and Admins are told. */
export const SYNC_FAILED_RUNS_TOLD = 3

type SourceNotice = 'specs.knowledge_source.failing' | 'specs.knowledge_source.withdrawal'

/** Where the source is, for the link of a notice; null when it, or its project, is gone. */
async function placeOf(tx: OrgTx, sourceId: string): Promise<NotificationPayload<SourceNotice> | null> {
  const [row] = await tx.named('knowledge.sync.place')<{ sourceId: string; sourceName: string; projectId: string | null; projectKey: string | null; gone: boolean }>`
    select s.id as "sourceId", s.name as "sourceName", s.project_id as "projectId", p.key as "projectKey", (p.archived_at is not null) as gone
    from knowledge_sources s left join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
    where s.id = ${sourceId} and s.org_id = ${tx.orgId}`
  if (!row || row.gone) return null
  return { sourceId: row.sourceId, sourceName: row.sourceName, projectId: row.projectId, projectKey: row.projectKey }
}

/** Who owns the organisation's connections. */
const connectors = async (tx: OrgTx): Promise<string[]> =>
  (await tx.named('knowledge.sync.owners')<{ user_id: string }>`select m.user_id from memberships m where m.org_id = ${tx.orgId} and ${memberMay(tx, 'knowledge.connect')} order by m.user_id`).map((p) => p.user_id)

/** Step 8: a source failed for the third time in a row. To the organisation's Owners and Admins, who own its connections. */
export async function tellFailing(tx: OrgTx, notifier: Notifier, sourceId: string, runId: string): Promise<void> {
  const payload = await placeOf(tx, sourceId)
  if (!payload) return
  await notifier.notify(tx, { type: 'specs.knowledge_source.failing', orgId: tx.orgId, recipients: await connectors(tx), payload, dedupeKey: `knowledge-source-failing:${runId}` })
}

/** Step 7: a sync stopped before a mass withdrawal. To everyone who may answer: the Admins of the project, or of the organisation. */
export async function tellWithdrawal(tx: OrgTx, notifier: Notifier, sourceId: string, runId: string): Promise<void> {
  const payload = await placeOf(tx, sourceId)
  if (!payload) return
  const people = payload.projectId === null ? await connectors(tx) : await peopleToTell(tx, payload.projectId, 'project.manage')
  await notifier.notify(tx, { type: 'specs.knowledge_source.withdrawal', orgId: tx.orgId, recipients: people, payload, dedupeKey: `knowledge-source-withdrawal:${runId}` })
}

/**
 * How late the worst source is, in seconds: since when its next good sync is due, 0 when none is late. A good sync is due
 * one interval after the last one, after the source was made or went on after a pause, and after an open run last listed a
 * page or copied a file, so a long first sync that moves is not late. Paused sources do not count, nor those of an
 * organisation that is deleted, suspended or has the sync switched off, nor those of a project that was archived or can only be read.
 */
export async function latestSource(db: Pick<Db, 'system'>, enabled: (orgId: string) => boolean, now: Date): Promise<number> {
  const rows = await db.system(
    'knowledge.sync',
    (tx) => tx.named('knowledge.sync.late')<{ orgId: string; late: number }>`
      select s.org_id as "orgId",
        max(extract(epoch from ${now}::timestamptz - greatest(s.created_at, s.synced_at, s.sync_began_at, r.progressed_at)) - s.sync_every_minutes * 60)::float8 as late
      from knowledge_sources s join organizations o on o.id = s.org_id
        left join knowledge_sync_runs r on r.org_id = s.org_id and r.source_id = s.id and r.finished_at is null
      where s.next_sync_at is not null and s.state = 'active' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and not ${ofClosedProject(tx, tx.fragment`s.org_id`, tx.fragment`s.project_id`)}
      group by s.org_id`,
    { name: 'knowledge.sync.late' },
  )
  return Math.max(0, ...rows.filter((r) => enabled(r.orgId)).map((r) => Math.round(Number(r.late))))
}

export const SYNC_LATE_SAMPLE_MS = 60_000

/** `knowledge_sync_late_seconds`, by the worker at start and then every minute. A failed look keeps the last value. */
export function startSyncLateGauge(input: { db: Pick<Db, 'system'>; enabled: (orgId: string) => boolean; gauge: Pick<Gauge, 'set'>; lifecycle: Pick<Lifecycle, 'onShutdown'>; logger: Pick<Logger, 'warn'>; now?: () => Date; intervalMs?: number }): { sample(): Promise<void>; stop(): void } {
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        input.gauge.set(await latestSource(input.db, input.enabled, input.now?.() ?? new Date()))
      } catch (err) {
        input.logger.warn('How late the knowledge syncs are could not be read', { event: 'knowledge.sync_late_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? SYNC_LATE_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('knowledge_sync_late sampler', async () => stop())
  return { sample, stop }
}

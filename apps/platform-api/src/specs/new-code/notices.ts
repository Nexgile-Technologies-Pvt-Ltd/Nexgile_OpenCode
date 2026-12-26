/**
 * RPO-8: the notices about new code without a document (`specs.new_code.notices`, the worker, hourly from 06:00 UTC), to
 * the project's Owners and Admins:
 *
 * - on Mondays the weekly summary, when files were added since the last one (`new_code_summary_at`). On by default;
 * - for a project that set it: folders with more than N new files that no document covers for D days. Each folder is told
 *   about once (`alerted_at`), and a project gets one such notice a day at most.
 *
 * Both count what no document links at that moment, so a folder somebody described meanwhile is not named, and a
 * project whose documents link no code gets none. The projects are found across organisations with the system role (ids
 * and keys only); each is then read again, with its row locked, inside its own organisation.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { readOnlyRow } from '../authz.ts'
import { adminsOf } from '../urgent-fixes/pull-request.ts'
import { noticesOf } from './store.ts'
import { waitingFolders } from './view.ts'

export const NOTICES_JOB = 'specs.new_code.notices'
export const NOTICES_EVERY_SECONDS = 3600
/** The hour (UTC) the notices of a day start at. */
export const NOTICES_FROM_HOUR = 6
const DAY_MS = 86_400_000

export interface NoticesEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'info' | 'warn'>
  /** `specs.new_code` for the organisation. */
  enabled: (orgId: string) => boolean
}

export interface NoticesSent {
  weekly: number
  waiting: number
  failed: number
}

interface DueProject {
  orgId: string
  projectId: string
  key: string
  weekly: boolean
  waiting: boolean
}

/** The live projects somebody may have to hear about. */
async function dueProjects(env: NoticesEnv, now: Date, dayStart: Date): Promise<DueProject[]> {
  const monday = now.getUTCDay() === 1
  return env.db.system(
    'specs.new_code',
    (tx) => tx.named('specs.new_code.due_projects')<DueProject>`
      select * from (
        select p.org_id as "orgId", p.id as "projectId", p.key,
          ${monday}::boolean and p.new_code_weekly and (p.new_code_summary_at is null or p.new_code_summary_at < ${dayStart})
            and exists (select 1 from uncovered_code u where u.org_id = p.org_id and u.project_id = p.id and u.left_out_at is null
                          and (p.new_code_summary_at is null or u.last_added_at > p.new_code_summary_at)) as weekly,
          p.new_code_alert_files is not null
            and exists (select 1 from uncovered_code u where u.org_id = p.org_id and u.project_id = p.id and u.left_out_at is null and u.alerted_at is null
                          and u.first_seen_at <= ${now}::timestamptz - p.new_code_alert_days * interval '1 day' and cardinality(u.files) + u.more_files > p.new_code_alert_files)
            and not exists (select 1 from uncovered_code u where u.org_id = p.org_id and u.project_id = p.id and u.alerted_at >= ${dayStart}) as waiting
        from spec_projects p where p.archived_at is null and not ${readOnlyRow(tx)}
      ) d where d.weekly or d.waiting order by 1, 2`,
    { name: 'specs.new_code.due_projects' },
  )
}

async function weeklySummary(env: NoticesEnv, tx: OrgTx, p: DueProject, now: Date, today: string): Promise<number> {
  const [row] = await tx.named('specs.new_code.summary_at')<{ at: Date | null }>`select new_code_summary_at as at from spec_projects where org_id = ${tx.orgId} and id = ${p.projectId}`
  const since = row?.at ?? null
  await tx.named('specs.new_code.summary_sent')`update spec_projects set new_code_summary_at = ${now} where org_id = ${tx.orgId} and id = ${p.projectId}`
  const folders = await waitingFolders(tx, p.projectId)
  const fresh = folders.filter((f) => since === null || f.lastAddedAt.getTime() > since.getTime())
  if (fresh.length === 0) return 0
  const recipients = await adminsOf(tx, p.projectId)
  await env.notifier.notify(tx, {
    type: 'specs.new_code.weekly',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: p.projectId, projectKey: p.key, fresh: fresh.length, folders: folders.length },
    dedupeKey: `new_code:${p.projectId}:weekly:${today}`,
  })
  return recipients.length
}

async function waitingNotice(env: NoticesEnv, tx: OrgTx, p: DueProject, rule: { files: number; days: number }, now: Date, today: string): Promise<number> {
  const old = now.getTime() - rule.days * DAY_MS
  const due = (await waitingFolders(tx, p.projectId)).filter((f) => f.alertedAt === null && f.firstSeenAt.getTime() <= old && f.files.length + f.more > rule.files)
  if (due.length === 0) return 0
  await tx.named('specs.new_code.alerted')`
    update uncovered_code set alerted_at = ${now} where org_id = ${tx.orgId} and project_id = ${p.projectId}
      and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(due.map((f) => f.id))}::text::jsonb)))`
  const recipients = await adminsOf(tx, p.projectId)
  await env.notifier.notify(tx, {
    type: 'specs.new_code.waiting',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: p.projectId, projectKey: p.key, folders: due.length, files: rule.files, days: rule.days },
    dedupeKey: `new_code:${p.projectId}:waiting:${today}`,
  })
  return recipients.length
}

/** Every notice that is due now, once. Nothing before `NOTICES_FROM_HOUR`. */
export async function tellOfNewCode(env: NoticesEnv): Promise<NoticesSent> {
  const out: NoticesSent = { weekly: 0, waiting: 0, failed: 0 }
  const now = new Date(env.now())
  if (now.getUTCHours() < NOTICES_FROM_HOUR) return out
  const today = now.toISOString().slice(0, 10)
  for (const p of await dueProjects(env, now, new Date(`${today}T00:00:00.000Z`))) {
    if (!env.enabled(p.orgId)) continue
    try {
      const sent = await env.db.withOrg(
        p.orgId,
        async (tx) => {
          // the row is locked, so another worker waits and then finds that all is told
          const settings = await noticesOf(tx, p.projectId, true)
          return {
            weekly: p.weekly && settings?.weekly ? await weeklySummary(env, tx, p, now, today) : 0,
            waiting: p.waiting && settings?.alert ? await waitingNotice(env, tx, p, settings.alert, now, today) : 0,
          }
        },
        { name: 'specs.new_code.notices' },
      )
      out.weekly += sent.weekly
      out.waiting += sent.waiting
    } catch (err) {
      // one project never keeps the others from their notices; the next hour reads it again
      out.failed++
      env.logger.warn('The notices of new code failed', { event: 'specs.new_code.notices_failed', org_id: p.orgId, project_id: p.projectId, err })
    }
  }
  return out
}

export function registerNewCodeNotices(registry: JobRegistry, envOf: () => NoticesEnv): void {
  if (registry.has(NOTICES_JOB)) return
  registry.register(NOTICES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: NOTICES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const sent = await tellOfNewCode({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Notices of new code were sent', { event: 'specs.new_code.told', ...sent })
    },
  })
}

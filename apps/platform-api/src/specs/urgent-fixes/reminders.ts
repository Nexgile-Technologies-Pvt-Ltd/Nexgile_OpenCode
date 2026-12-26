/**
 * The reminders of owed specs (IMP-5), from 06:00 UTC on, each once for a due date (`specs.urgent_fixes.remind`, the
 * worker, hourly): the owner on the date, the project's Owners and Admins two working days later, and on Mondays the
 * same people once a week with the number of overdue specs of the project. A date somebody changes starts over. When the
 * owner may no longer edit the project's work items, the Owners and Admins hear on the date.
 *
 * The open fixes that are due are found across organisations with the system role (ids only); each is then locked,
 * checked again and told inside its own organisation.
 */
import type { OrgTx } from '@nexgile/db'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import type { JobRegistry } from '../../jobs/registry.ts'
import { readOnlyRow } from '../authz.ts'
import { mayOwn } from './access.ts'
import type { UrgentFixesEnv } from './draft.ts'
import { adminsOf } from './pull-request.ts'
import { namesOf } from './service.ts'
import { countFixes, dayOf, lockFix, URGENT_FIXES_FLAG } from './store.ts'

export const REMINDERS_JOB = 'specs.urgent_fixes.remind'
export const REMINDERS_EVERY_SECONDS = 3600
/** The hour (UTC) reminders of a day start at. */
export const REMINDERS_FROM_HOUR = 6
/** Working days after the due date the project's Owners and Admins hear. */
export const ADMINS_AFTER_WORKING_DAYS = 2
const BATCH = 500

type Env = Pick<UrgentFixesEnv, 'db' | 'now' | 'notifier' | 'logger' | 'flagEnabled'>
export interface RemindersSent {
  owners: number
  admins: number
  weekly: number
  failed: number
}

/** The open fixes somebody may have to hear about today, in batches. */
async function dueFixes(env: Env, today: string, after: { orgId: string; id: string } | null): Promise<{ orgId: string; id: string }[]> {
  return env.db.system(
    'specs.urgent_fixes',
    (tx) => tx.named('specs.urgent_fixes.remind_due')<{ orgId: string; id: string }>`
      select f.org_id as "orgId", f.id from urgent_fixes f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
      where f.state = 'open' and p.archived_at is null and not ${readOnlyRow(tx)} and f.due_on <= ${today}::date and (f.owner_reminded_on is null or f.admins_reminded_on is null)
        and (${after?.orgId ?? null}::uuid is null or (f.org_id, f.id) > (${after?.orgId ?? null}::uuid, ${after?.id ?? null}::uuid))
      order by f.org_id, f.id limit ${BATCH}`,
    { name: 'specs.urgent_fixes.remind_due' },
  )
}

/** Tells the people of one fix whose turn it is: how many owners and admins. */
async function remindOne(env: Env, tx: OrgTx, fixId: string, today: string): Promise<{ owners: number; admins: number }> {
  const out = { owners: 0, admins: 0 }
  const row = await lockFix(tx, fixId)
  if (row.state !== 'open' || row.dueOn > today) return out
  const [sent] = await tx.named('specs.urgent_fixes.reminded')<{ owner: string | null; admins: string | null }>`
    select owner_reminded_on::text as owner, admins_reminded_on::text as admins from urgent_fixes where org_id = ${tx.orgId} and id = ${fixId}`
  const payload = namesOf(row)
  if (!sent?.owner) {
    const recipients = (await mayOwn(tx, row.projectId, row.ownerId)) ? [row.ownerId!] : await adminsOf(tx, row.projectId)
    await env.notifier.notify(tx, { type: 'specs.urgent_fix.due', orgId: tx.orgId, recipients, payload, dedupeKey: `urgent_fix:${fixId}:due:${row.dueOn}` })
    await tx.named('specs.urgent_fixes.owner_reminded')`update urgent_fixes set owner_reminded_on = ${today}::date where org_id = ${tx.orgId} and id = ${fixId}`
    out.owners = recipients.length
  }
  if (!sent?.admins && addWorkingDays(row.dueOn, ADMINS_AFTER_WORKING_DAYS) <= today) {
    const recipients = await adminsOf(tx, row.projectId)
    await env.notifier.notify(tx, { type: 'specs.urgent_fix.overdue', orgId: tx.orgId, recipients, payload, dedupeKey: `urgent_fix:${fixId}:overdue:${row.dueOn}` })
    await tx.named('specs.urgent_fixes.admins_reminded')`update urgent_fixes set admins_reminded_on = ${today}::date where org_id = ${tx.orgId} and id = ${fixId}`
    out.admins = recipients.length
  }
  return out
}

/** Every reminder that is due now, once. Nothing before `REMINDERS_FROM_HOUR`. */
export async function remindUrgentFixes(env: Env): Promise<RemindersSent> {
  const out: RemindersSent = { owners: 0, admins: 0, weekly: 0, failed: 0 }
  const now = new Date(env.now())
  if (now.getUTCHours() < REMINDERS_FROM_HOUR) return out
  const today = dayOf(now.getTime())
  let after: { orgId: string; id: string } | null = null
  for (;;) {
    const rows: { orgId: string; id: string }[] = await dueFixes(env, today, after)
    for (const row of rows) {
      if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId: row.orgId })) continue
      try {
        const sent = await env.db.withOrg(row.orgId, (tx) => remindOne(env, tx, row.id, today), { name: 'specs.urgent_fixes.remind' })
        out.owners += sent.owners
        out.admins += sent.admins
      } catch (err) {
        // one fix never keeps the others from their reminders; the next hour reads it again
        out.failed++
        env.logger.warn('The reminder of an urgent fix failed', { event: 'specs.urgent_fixes.remind_failed', org_id: row.orgId, urgent_fix_id: row.id, err })
      }
    }
    if (rows.length < BATCH) break
    after = rows[rows.length - 1]!
  }
  if (now.getUTCDay() === 1) await remindWeekly(env, today, out)
  return out
}

/** Mondays: the Owners and Admins of each project with overdue specs, once (`dedupeKey` names the day). */
async function remindWeekly(env: Env, today: string, out: RemindersSent): Promise<void> {
  const projects = await env.db.system(
    'specs.urgent_fixes',
    (tx) => tx.named('specs.urgent_fixes.weekly_projects')<{ orgId: string; projectId: string; key: string }>`
      select f.org_id as "orgId", f.project_id as "projectId", p.key from urgent_fixes f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
      where f.state = 'open' and p.archived_at is null and not ${readOnlyRow(tx)} and f.due_on < ${today}::date group by 1, 2, 3 order by 1, 2`,
    { name: 'specs.urgent_fixes.weekly_projects' },
  )
  for (const p of projects) {
    if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId: p.orgId })) continue
    try {
      out.weekly += await env.db.withOrg(
        p.orgId,
        async (tx) => {
          const { open, overdue } = await countFixes(tx, p.projectId, today)
          if (overdue === 0) return 0
          const recipients = await adminsOf(tx, p.projectId)
          await env.notifier.notify(tx, { type: 'specs.urgent_fix.weekly', orgId: p.orgId, recipients, payload: { projectId: p.projectId, projectKey: p.key, overdue, open }, dedupeKey: `urgent_fixes:${p.projectId}:weekly:${today}` })
          return recipients.length
        },
        { name: 'specs.urgent_fixes.weekly' },
      )
    } catch (err) {
      out.failed++
      env.logger.warn('The weekly notice of overdue specs failed', { event: 'specs.urgent_fixes.weekly_failed', org_id: p.orgId, project_id: p.projectId, err })
    }
  }
}

export function registerUrgentFixReminders(registry: JobRegistry, envOf: () => UrgentFixesEnv): void {
  if (registry.has(REMINDERS_JOB)) return
  registry.register(REMINDERS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: REMINDERS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const sent = await remindUrgentFixes({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Reminders of owed specs were sent', { event: 'specs.urgent_fixes.reminded', ...sent })
    },
  })
}

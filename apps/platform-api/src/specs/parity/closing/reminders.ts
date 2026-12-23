/**
 * The worker's `specs.closing.due` job (RPL-9), every six hours: whoever has the role a date asks is reminded on its day,
 * and every 30 days after, until somebody ticks it. The people are looked up on that day, so a reminder that comes in ten
 * years finds who is there then, and nobody who has left.
 *
 * The dates are found across organisations with the system role (`specs.closing.due`, read only: ids, in batches). Each is
 * read again, marked and its people told inside its own organisation, where the kill switch and the project are checked. An
 * archived project and an organisation where closing is switched off wait: the first run after tells their people.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { ClosingRole } from '@nexgile/platform-client'
import type { AppDeps } from '../../../http/deps.ts'
import type { JobRegistry } from '../../../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../../notifications/producers.ts'
import type { Logger } from '../../../observability/logger.ts'
import { projectPeople } from '../../approvals.ts'
import type { SpecsRole } from '../../authz.ts'
import { dayOf, remindedUntil } from './service.ts'
import type { DateRow } from './store.ts'
import { closingOn } from './switch.ts'

export const CLOSING_JOB = 'specs.closing.due'
export const CLOSING_EVERY_SECONDS = 6 * 3600
const BATCH = 500
const MOST_PEOPLE = 50

export interface ClosingRemindersEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  flagEnabled: (orgId: string) => boolean
  logger: Pick<Logger, 'warn'>
}

export function closingRemindersEnv(deps: AppDeps): ClosingRemindersEnv {
  return { db: deps.db, now: deps.now, notifier: createSpecsNotifier(deps.notifier), flagEnabled: (orgId) => closingOn(deps.flags, orgId), logger: deps.logger }
}

type Due = { orgId: string; id: string }

/** Every date that has come and that nobody ticked, unless its people were told in the last 30 days. */
export async function runDueDates(env: ClosingRemindersEnv, opts: { batch?: number } = {}): Promise<{ reminded: number; nobody: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const today = dayOf(env.now())
  const out = { reminded: 0, nobody: 0, failed: 0 }
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.closing.due',
      (tx) => tx.named('specs.closing.due')<Due>`
        select org_id::text as "orgId", id::text as id from parity_closing_dates
        where done_on is null and due_on <= ${today}::date and (told_on is null or told_on <= ${remindedUntil(today)}::date)
          and (${from?.orgId ?? null}::uuid is null or (org_id, id) > (${from?.orgId ?? null}::uuid, ${from?.id ?? null}::uuid))
        order by org_id, id limit ${batch}`,
      { name: CLOSING_JOB },
    )
    for (const row of rows) {
      try {
        if (!env.flagEnabled(row.orgId)) continue
        const told = await env.db.withOrg(row.orgId, (tx) => remindOne(tx, env, row.id, today), { name: CLOSING_JOB })
        if (told === 0) out.nobody++
        else if (told !== null) out.reminded++
      } catch (err) {
        // one date never keeps the others waiting; the next run reads it again
        out.failed++
        env.logger.warn('The reminder of a later date failed', { event: 'specs.closing.due_failed', org_id: row.orgId, date_id: row.id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

const ASKED: Record<ClosingRole, readonly SpecsRole[]> = { owner: ['owner'], admin: ['owner', 'admin'], editor: ['editor'] }

/**
 * Who has the role on the project now: its own people first, else those of the organisation; the project's owners and
 * admins when it has no editor or no owner left. While the project can only be read itself, the roles people had count.
 */
export async function peopleFor(tx: OrgTx, projectId: string, role: ClosingRole): Promise<string[]> {
  const people = await projectPeople(tx, projectId)
  const own = new Set((await tx.named('specs.closing.members')<{ id: string }>`select user_id as id from spec_project_members where org_id = ${tx.orgId} and project_id = ${projectId}`).map((r) => r.id))
  for (const roles of [ASKED[role], ASKED.admin]) {
    const having = people.filter((p) => roles.includes(p.role)).map((p) => p.userId)
    const mine = having.filter((id) => own.has(id))
    if (having.length > 0) return (mine.length > 0 ? mine : having).slice(0, MOST_PEOPLE)
  }
  return []
}

/** How many people were told; null when there was nothing to tell any more. */
async function remindOne(tx: OrgTx, env: ClosingRemindersEnv, id: string, today: string): Promise<number | null> {
  const [due] = await tx.named('specs.closing.remind_lock')<Pick<DateRow, 'kind' | 'dueOn' | 'role'> & { projectId: string; projectKey: string; planId: string; system: string }>`
    select d.project_id as "projectId", d.kind, d.due_on::text as "dueOn", d.role, p.key as "projectKey", c.plan_id as "planId", left(l.old_project_name, 200) as system
    from parity_closing_dates d join parity_closings c on c.org_id = d.org_id and c.id = d.closing_id join parity_plans l on l.org_id = c.org_id and l.id = c.plan_id
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
    where d.org_id = ${tx.orgId} and d.id = ${id} and d.done_on is null and d.due_on <= ${today}::date and (d.told_on is null or d.told_on <= ${remindedUntil(today)}::date) for update of d`
  if (!due) return null
  const { role, ...payload } = due
  const recipients = await peopleFor(tx, due.projectId, role)
  // nobody has a role on the project: asked again the next time, when somebody may have one
  if (recipients.length === 0) return 0
  await tx.named('specs.closing.remind')`update parity_closing_dates set told_on = ${today}::date where org_id = ${tx.orgId} and id = ${id}`
  await env.notifier.notify(tx, { type: 'specs.closing.due', orgId: tx.orgId, recipients, payload, dedupeKey: `closing-date:${id}:${today}` })
  return recipients.length
}

/** main.ts: the job of the worker role. */
export function registerClosingJob(registry: JobRegistry, env: () => ClosingRemindersEnv): void {
  if (registry.has(CLOSING_JOB)) return
  registry.register(CLOSING_JOB, {
    samplePayload: {},
    schedule: { everySeconds: CLOSING_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runDueDates({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Later dates of closed systems', { event: 'specs.closing.due', reminded: done.reminded, nobody: done.nobody, failed: done.failed })
    },
  })
}

/**
 * The worker's `specs.rule_checks.remind` job (RUL-3), every hour from 06:00 UTC on: a person whose rules still wait hears
 * of them once after 5 working days and once after 10. One notification for a person and a project, with the number of
 * rules that wait there; a rule that was sent later brings the next one, never a second one on the same day.
 *
 * The people are found across organisations with the system role (`specs.rule_checks`, ids only). Each is then read again,
 * marked and told inside their own organisation, where the kill switches, the project and their rights are checked.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RULE_CHECK_LIMITS } from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { waitingFor } from './store.ts'

export const RULE_CHECKS_JOB = 'specs.rule_checks.remind'
export const RULE_CHECKS_EVERY_SECONDS = 3600
/** The hour (UTC) reminders of a day start at. */
export const RULE_CHECKS_FROM_HOUR = 6
const BATCH = 500
const DAY_MS = 86_400_000

export interface RuleCheckRemindersEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'warn'>
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** The last day on which something was sent that is `days` working days old today. */
export function sentBefore(today: string, days: number): string {
  let day = Date.parse(`${today}T00:00:00Z`)
  while (addWorkingDays(dayOf(day), days) > today) day -= DAY_MS
  return dayOf(day)
}

type Who = { orgId: string; projectId: string; userId: string }

export async function remindRuleChecks(env: RuleCheckRemindersEnv, opts: { batch?: number } = {}): Promise<{ reminded: number; failed: number }> {
  const out = { reminded: 0, failed: 0 }
  const batch = opts.batch ?? BATCH
  const now = new Date(env.now())
  if (now.getUTCHours() < RULE_CHECKS_FROM_HOUR) return out
  const today = dayOf(now.getTime())
  // the moment the day after the last one begins that is far enough back
  const [first, second] = RULE_CHECK_LIMITS.remindAfterDays.map((days) => new Date(Date.parse(`${sentBefore(today, days)}T00:00:00Z`) + DAY_MS)) as [Date, Date]
  let after: Who | null = null
  for (;;) {
    const from: Who | null = after
    const rows: Who[] = await env.db.system(
      'specs.rule_checks',
      (tx) => tx.named('specs.rule_checks.remind_due')<Who>`
        select distinct c.org_id::text as "orgId", c.project_id::text as "projectId", c.expert_user_id::text as "userId"
        from rule_checks c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
        where c.state = 'waiting' and c.expert_user_id is not null and c.reminders < 2 and c.sent_at < case when c.reminders = 0 then ${first}::timestamptz else ${second}::timestamptz end
          and (${from?.orgId ?? null}::uuid is null or (c.org_id, c.project_id, c.expert_user_id) > (${from?.orgId ?? null}::uuid, ${from?.projectId ?? null}::uuid, ${from?.userId ?? null}::uuid))
        order by 1, 2, 3 limit ${batch}`,
      { name: 'specs.rule_checks.remind_due' },
    )
    for (const who of rows) {
      if (!env.flagEnabled({ orgId: who.orgId })) continue
      try {
        if (await env.db.withOrg(who.orgId, (tx) => remindOne(tx, env, who, today, [first, second]), { name: 'specs.rule_checks.remind' })) out.reminded++
      } catch (err) {
        // one person never keeps the others from theirs; the next hour reads it again
        out.failed++
        env.logger.warn('The reminder of rules to check failed', { event: 'specs.rule_checks.remind_failed', org_id: who.orgId, project_id: who.projectId, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

async function remindOne(tx: OrgTx, env: RuleCheckRemindersEnv, who: Who, today: string, [first, second]: readonly [Date, Date]): Promise<boolean> {
  const project = await findLiveProject(tx, who.projectId)
  // somebody who left is on the sender's list; their rules are passed on there
  if (!project || !(await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.suggest')) return false
  const waiting = await waitingFor(tx, who.projectId, who.userId)
  const marked = await tx.named('specs.rule_checks.reminded')<{ id: string }>`
    update rule_checks set reminders = case when sent_at < ${second}::timestamptz then 2 else 1 end
    where org_id = ${tx.orgId} and project_id = ${who.projectId} and expert_user_id = ${who.userId} and state = 'waiting' and reminders < 2
      and sent_at < case when reminders = 0 then ${first}::timestamptz else ${second}::timestamptz end
    returning id`
  // rules that others confirmed meanwhile, or that left their documents, wait for nobody
  const still = new Set(waiting.map((w) => w.id))
  if (!marked.some((m) => still.has(m.id))) return false
  const [about] = await tx.named('specs.rule_checks.remind_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${who.projectId}`
  await env.notifier.notify(tx, {
    type: 'specs.rule_checks.reminder',
    orgId: tx.orgId,
    recipients: [who.userId],
    payload: { projectId: who.projectId, projectKey: about!.key, count: waiting.length },
    dedupeKey: `rule-checks:${who.projectId}:${who.userId}:reminder:${today}`,
  })
  return true
}

/** main.ts: the job of the worker role. */
export function registerRuleChecksJob(registry: JobRegistry, env: () => RuleCheckRemindersEnv): void {
  if (registry.has(RULE_CHECKS_JOB)) return
  registry.register(RULE_CHECKS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RULE_CHECKS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await remindRuleChecks({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Reminders of rules to check were sent', { event: 'specs.rule_checks.reminded', reminded: done.reminded, failed: done.failed })
    },
  })
}

/**
 * The worker's `specs.theme_cases.due` job (SCP-8), every hour. Two things of a theme's business case come by date:
 *
 * - a decision **Later** comes back: from its UTC day on the case waits for a decision again (`settleReturn`), and the
 *   person who decided and the theme's assignee are told;
 * - 30 days after the theme of a **Yes** was marked shipped, they are asked, once, whether the promised value came true.
 *
 * The cases due are found across organisations with the system role (`specs.theme_cases.due`, read only: theme and
 * organisation ids, in batches); each is then read, written and its people told inside its own organisation, where the
 * dates and the kill switch are checked again. An archived project, an archived theme and an organisation whose cases are
 * switched off wait: their cases come back with the first run after.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { THEME_CASE_LIMITS, themeKey } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import type { Logger } from '../observability/logger.ts'
import { readOnlyRow } from '../specs/authz.ts'
import { runDueAnswers } from './answer-reminders.ts'
import { dayOf, settleReturn, THEME_CASES_FLAG } from './cases.ts'
import type { FeedbackEnv } from './service.ts'
import { readTheme, type ThemeRow } from './store.ts'

export const THEME_CASES_JOB = 'specs.theme_cases.due'
export const THEME_CASES_EVERY_SECONDS = 3600
const BATCH = 500
const DAY_MS = 86_400_000

export interface CaseRemindersEnv {
  db: Db
  now: () => number
  audit: FeedbackEnv['audit']
  notifier: SpecsNotifier
  flagEnabled: (orgId: string) => boolean
  logger: Pick<Logger, 'warn'>
}

export function caseRemindersEnv(deps: AppDeps): CaseRemindersEnv {
  return {
    db: deps.db,
    now: deps.now,
    audit: deps.auditSink,
    notifier: createSpecsNotifier(deps.notifier),
    flagEnabled: (orgId) => deps.flags.isEnabled(THEME_CASES_FLAG, { orgId }),
    logger: deps.logger,
  }
}

type Due = { orgId: string; themeId: string }

/** Every case that is due, once. Returns how many came back, about how many people were asked, and how many failed. */
export async function runDueCases(env: CaseRemindersEnv, opts: { batch?: number } = {}): Promise<{ returned: number; asked: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const out = { returned: 0, asked: 0, failed: 0 }
  const today = dayOf(env.now())
  const shippedBefore = new Date(env.now() - THEME_CASE_LIMITS.resultAfterDays * DAY_MS)
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.theme_cases.due',
      (tx) => tx.named('specs.theme_cases.due')<Due>`
        select org_id::text as "orgId", theme_id::text as "themeId" from feedback_theme_cases
        where ((state = 'later' and later_on <= ${today}::date)
            or (state = 'yes' and result is null and result_asked_at is null and shipped_at is not null and shipped_at <= ${shippedBefore}))
          and (${from?.orgId ?? null}::uuid is null or (org_id, theme_id) > (${from?.orgId ?? null}::uuid, ${from?.themeId ?? null}::uuid))
        order by org_id, theme_id limit ${batch}`,
      { name: 'specs.theme_cases.due' },
    )
    for (const row of rows) {
      try {
        const done = await settleOne(env, row, shippedBefore)
        if (done) out[done]++
      } catch (err) {
        // one case never keeps the others from coming back; the next run reads it again
        out.failed++
        env.logger.warn('A theme case that is due failed', { event: 'specs.theme_cases.due_failed', org_id: row.orgId, theme_id: row.themeId, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

async function settleOne(env: CaseRemindersEnv, due: Due, shippedBefore: Date): Promise<'returned' | 'asked' | null> {
  if (!env.flagEnabled(due.orgId)) return null
  return env.db.withOrg(
    due.orgId,
    async (tx) => {
      const theme = await readTheme(tx, due.themeId, { forUpdate: true })
      if (!theme || theme.status === 'archived') return null
      const [project] = await tx.named('specs.theme_cases.project')<{ key: string }>`
        select p.key from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${theme.projectId} and p.archived_at is null and not ${readOnlyRow(tx)}`
      if (!project) return null
      const [row] = await tx.named('specs.theme_cases.row')<{ state: 'later' | 'yes'; laterOn: string | null; asked: boolean }>`
        select state, to_char(later_on, 'YYYY-MM-DD') as "laterOn",
          (state = 'yes' and result is null and result_asked_at is null and shipped_at <= ${shippedBefore}) as asked
        from feedback_theme_cases where org_id = ${tx.orgId} and theme_id = ${theme.id}`
      if (!row) return null
      const payload = { projectId: theme.projectId, projectKey: project.key, themeKey: themeKey(theme.number) }
      if (await settleReturn(tx, { audit: env.audit, now: env.now }, theme, row)) {
        await env.notifier.notify(tx, { type: 'specs.theme_case.returned', orgId: tx.orgId, recipients: await peopleOf(tx, theme), payload, dedupeKey: `theme-case:${theme.id}:returned:${row.laterOn}` })
        return 'returned'
      }
      if (!row.asked) return null
      // asked once: written with the notification, whether or not anybody is there to get it
      await tx.named('specs.theme_cases.asked')`update feedback_theme_cases set result_asked_at = ${new Date(env.now())} where org_id = ${tx.orgId} and theme_id = ${theme.id}`
      await env.notifier.notify(tx, { type: 'specs.theme_case.value_check', orgId: tx.orgId, recipients: await peopleOf(tx, theme), payload, dedupeKey: `theme-case:${theme.id}:value` })
      return 'asked'
    },
    { name: 'specs.theme_cases.due' },
  )
}

/** Who took the newest decision, and the theme's assignee; without either, who started the case. */
async function peopleOf(tx: OrgTx, theme: ThemeRow): Promise<string[]> {
  const [row] = await tx.named('specs.theme_cases.people')<{ decidedBy: string | null; createdBy: string | null }>`
    select (select decided_by::text from feedback_theme_decisions d where d.org_id = c.org_id and d.theme_id = c.theme_id and d.decided_by is not null order by d.decided_at desc, d.id desc limit 1) as "decidedBy",
      c.created_by::text as "createdBy"
    from feedback_theme_cases c where c.org_id = ${tx.orgId} and c.theme_id = ${theme.id}`
  const people = [row?.decidedBy, theme.assigneeId].filter((id): id is string => Boolean(id))
  return [...new Set(people.length > 0 ? people : row?.createdBy ? [row.createdBy] : [])]
}

/** main.ts: the job of the worker role. */
export function registerThemeCasesJob(registry: JobRegistry, env: () => CaseRemindersEnv): void {
  if (registry.has(THEME_CASES_JOB)) return
  registry.register(THEME_CASES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: THEME_CASES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const at = { ...env(), db: ctx.db, now: () => ctx.now().getTime() }
      const done = await runDueCases(at)
      ctx.log.info('Theme cases due', { event: 'specs.theme_cases.due', returned: done.returned, asked: done.asked, failed: done.failed })
      // FDB-2: and the themes whose `Not now` is over
      const open = await runDueAnswers(at)
      ctx.log.info('Theme answers due', { event: 'specs.theme_answers.due', returned: open.returned, failed: open.failed })
    },
  })
}

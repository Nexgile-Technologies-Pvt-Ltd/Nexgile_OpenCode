/**
 * The part of the worker's hourly `specs.theme_cases.due` job that is FDB-2's: on the day of a `Not now` the question what
 * should happen with the theme is open again (`settleAnswer`), the agent looks at the theme once more, and the person who
 * decided and the theme's assignee are told. A page shows the question again from that day on, also before the job ran.
 *
 * The answers due are found across organisations with the system role (`specs.theme_answers.due`, read only: theme and
 * organisation ids, in batches); each is then ended and its people told inside its own organisation. An archived project,
 * one whose system was switched off and an archived theme wait: theirs come back with the first run after.
 */
import type { Db } from '@nexgile/db'
import { themeKey } from '@nexgile/platform-client'
import type { SpecsNotifier } from '../notifications/producers.ts'
import type { Logger } from '../observability/logger.ts'
import { readOnlyRow } from '../specs/authz.ts'
import { settleAnswer } from './answers.ts'
import { dayOf } from './cases.ts'
import type { FeedbackEnv } from './service.ts'
import { readTheme } from './store.ts'
import { queueThemeVerdicts } from './verdict-queue.ts'

const BATCH = 500

export interface AnswerRemindersEnv {
  db: Db
  now: () => number
  audit: FeedbackEnv['audit']
  notifier: SpecsNotifier
  logger: Pick<Logger, 'warn'>
}

type Due = { orgId: string; themeId: string }

/** Every answer that is due, once. Returns how many questions are open again, and how many failed. */
export async function runDueAnswers(env: AnswerRemindersEnv, opts: { batch?: number } = {}): Promise<{ returned: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const out = { returned: 0, failed: 0 }
  const today = dayOf(env.now())
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.theme_answers.due',
      (tx) => tx.named('specs.theme_answers.due')<Due>`
        select org_id::text as "orgId", theme_id::text as "themeId" from feedback_theme_answers
        where answer = 'not_now' and ended_at is null and look_again_on <= ${today}::date
          and (${from?.orgId ?? null}::uuid is null or (org_id, theme_id) > (${from?.orgId ?? null}::uuid, ${from?.themeId ?? null}::uuid))
        order by org_id, theme_id limit ${batch}`,
      { name: 'specs.theme_answers.due' },
    )
    for (const row of rows) {
      try {
        if (await settleOne(env, row)) out.returned++
      } catch (err) {
        // one theme never keeps the others from coming back; the next run reads it again
        out.failed++
        env.logger.warn('A theme whose question is open again failed', { event: 'specs.theme_answers.due_failed', org_id: row.orgId, theme_id: row.themeId, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

async function settleOne(env: AnswerRemindersEnv, due: Due): Promise<boolean> {
  return env.db.withOrg(
    due.orgId,
    async (tx) => {
      const theme = await readTheme(tx, due.themeId, { forUpdate: true })
      if (!theme || theme.status === 'archived') return false
      const [project] = await tx.named('specs.theme_answers.project')<{ key: string }>`
        select p.key from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${theme.projectId} and p.archived_at is null and not ${readOnlyRow(tx)}`
      if (!project) return false
      const ended = await settleAnswer(tx, { audit: env.audit, now: env.now }, theme)
      if (!ended) return false
      await queueThemeVerdicts(tx, [theme.id], env.now())
      const recipients = [...new Set([ended.decidedBy, theme.assigneeId].filter((id): id is string => Boolean(id)))]
      if (recipients.length > 0) {
        await env.notifier.notify(tx, {
          type: 'specs.theme_answer.returned',
          orgId: tx.orgId,
          recipients,
          payload: { projectId: theme.projectId, projectKey: project.key, themeKey: themeKey(theme.number) },
          dedupeKey: `theme-answer:${ended.id}:returned`,
        })
      }
      return true
    },
    { name: 'specs.theme_answers.due' },
  )
}

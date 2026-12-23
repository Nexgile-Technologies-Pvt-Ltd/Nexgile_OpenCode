/**
 * The worker's `specs.source_questions.remind` job (TRC-5), every hour from 06:00 UTC on: whoever was asked about a source
 * and did not answer hears of it once after 5 working days and once after 10, as of rules to check (rule-checks/reminders.ts):
 * one notification for a person and a project, with the number of questions that wait there. A question that was answered is
 * marked, so that it is never read again.
 *
 * The people are found across organisations with the system role (`specs.source_questions`, ids only). Each is then read
 * again, marked and told inside their own organisation, where the kill switch, the project and their rights are checked.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { SOURCE_QUESTION_LIMITS } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { ownersOn } from '../../knowledge/owners/switch.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { sentBefore } from '../rule-checks/reminders.ts'
import { QUESTIONS, WAITS } from './store.ts'

export const SOURCE_QUESTIONS_JOB = 'specs.source_questions.remind'
export const SOURCE_QUESTIONS_EVERY_SECONDS = 3600
/** The hour (UTC) reminders of a day start at. */
export const SOURCE_QUESTIONS_FROM_HOUR = 6
const BATCH = 500
const DAY_MS = 86_400_000

export interface QuestionRemindersEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'warn'>
}

export const questionRemindersEnv = (deps: AppDeps): QuestionRemindersEnv => ({ db: deps.db, now: deps.now, notifier: createSpecsNotifier(deps.notifier), logger: deps.logger })

type Who = { orgId: string; projectId: string; userId: string }

export async function remindSourceQuestions(env: QuestionRemindersEnv, opts: { batch?: number } = {}): Promise<{ reminded: number; failed: number }> {
  const out = { reminded: 0, failed: 0 }
  const batch = opts.batch ?? BATCH
  const now = new Date(env.now())
  if (now.getUTCHours() < SOURCE_QUESTIONS_FROM_HOUR) return out
  const today = now.toISOString().slice(0, 10)
  // the moment the day after the last one begins that is far enough back
  const [first, second] = SOURCE_QUESTION_LIMITS.remindAfterDays.map((days) => new Date(Date.parse(`${sentBefore(today, days)}T00:00:00Z`) + DAY_MS)) as [Date, Date]
  let after: Who | null = null
  for (;;) {
    const from: Who | null = after
    const rows: Who[] = await env.db.system(
      'specs.source_questions',
      (tx) => tx.named('specs.source_questions.remind_due')<Who>`
        select distinct q.org_id::text as "orgId", q.project_id::text as "projectId", q.to_user_id::text as "userId"
        from source_questions q
          join spec_projects p on p.org_id = q.org_id and p.id = q.project_id and p.archived_at is null
          join spec_comment_threads t on t.org_id = q.org_id and t.id = q.thread_id and t.status = 'open'
        where q.to_user_id is not null and q.to_user_id is distinct from q.asked_by and q.reminders < 2
          and q.asked_at < case when q.reminders = 0 then ${first}::timestamptz else ${second}::timestamptz end
          and (${from?.orgId ?? null}::uuid is null or (q.org_id, q.project_id, q.to_user_id) > (${from?.orgId ?? null}::uuid, ${from?.projectId ?? null}::uuid, ${from?.userId ?? null}::uuid))
        order by 1, 2, 3 limit ${batch}`,
      { name: 'specs.source_questions.remind_due' },
    )
    for (const who of rows) {
      if (!ownersOn(who.orgId)) continue
      try {
        if (await env.db.withOrg(who.orgId, (tx) => remindOne(tx, env, who, today, first, second), { name: 'specs.source_questions.remind' })) out.reminded++
      } catch (err) {
        // one person never keeps the others from theirs; the next hour reads it again
        out.failed++
        env.logger.warn('The reminder of questions about sources failed', { event: 'specs.source_questions.remind_failed', org_id: who.orgId, project_id: who.projectId, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

async function remindOne(tx: OrgTx, env: QuestionRemindersEnv, who: Who, today: string, first: Date, second: Date): Promise<boolean> {
  const project = await findLiveProject(tx, who.projectId)
  // somebody who left, or may not answer here any more: the question stays on the list for the others
  if (!project || !(await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.comment')) return false
  const waiting = await tx.named('specs.source_questions.waiting_for')<{ id: string }>`
    select q.id from ${QUESTIONS(tx)}
    where q.org_id = ${tx.orgId} and q.project_id = ${who.projectId} and q.to_user_id = ${who.userId} and q.asked_by is distinct from q.to_user_id and ${WAITS(tx)}`
  const ids = `{${waiting.map((w) => w.id).join()}}`
  const marked = await tx.named('specs.source_questions.reminded')<{ id: string; waits: boolean }>`
    update source_questions q set reminders = case when q.asked_at < ${second}::timestamptz or not (q.id = any(${ids}::uuid[])) then 2 else 1 end
    where q.org_id = ${tx.orgId} and q.project_id = ${who.projectId} and q.to_user_id = ${who.userId} and q.reminders < 2
      and q.asked_at < case when q.reminders = 0 then ${first}::timestamptz else ${second}::timestamptz end
      and exists (select 1 from spec_comment_threads t where t.org_id = q.org_id and t.id = q.thread_id and t.status = 'open')
    returning q.id, q.id = any(${ids}::uuid[]) as waits`
  if (!marked.some((m) => m.waits)) return false
  const [about] = await tx.named('specs.source_questions.remind_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${who.projectId}`
  await env.notifier.notify(tx, {
    type: 'specs.source_questions.reminder',
    orgId: tx.orgId,
    recipients: [who.userId],
    payload: { projectId: who.projectId, projectKey: about!.key, count: waiting.length },
    dedupeKey: `source-questions:${who.projectId}:${who.userId}:reminder:${today}`,
  })
  return true
}

/** main.ts: the job of the worker role. */
export function registerSourceQuestionsJob(registry: JobRegistry, env: () => QuestionRemindersEnv): void {
  if (registry.has(SOURCE_QUESTIONS_JOB)) return
  registry.register(SOURCE_QUESTIONS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SOURCE_QUESTIONS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await remindSourceQuestions({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Reminders of questions about sources were sent', { event: 'specs.source_questions.reminded', reminded: done.reminded, failed: done.failed })
    },
  })
}

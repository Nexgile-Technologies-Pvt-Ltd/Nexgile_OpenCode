/**
 * AUT-4: what the owner of a workspace hears of the checks of its tasks, a minute after it began, so that a message has a number:
 *
 * - `workspace.task_asks`: messages wait until a person says whether they run. Once an hour for a task at the most; what came in after that is told when the
 *   hour is over.
 * - `workspace.task_check_failed`: the check cannot answer, and messages are skipped because of that. Once a day for a task.
 */
import type { OrgTx } from '@nexgile/db'
import { TASK_CHECK_PROBLEMS, type TaskCheckProblem } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { TASK_STARTS_SERVICE } from '../task-starts/started.ts'
import type { TaskKey } from '../task-starts/store.ts'

export const CHECK_NOTICE_JOB = 'cowork.task_check_notice'
const MINUTE_MS = 60_000
const ASKS_EVERY_MS = 3_600_000
const FAILED_EVERY_MS = 24 * 3_600_000

const plan = (tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, { workspaceId, taskId }: TaskKey, at: number) =>
  env.queue.enqueue({ kind: CHECK_NOTICE_JOB, payload: { workspaceId, taskId }, runAt: new Date(at), maxAttempts: 5, dedupeKey: `${CHECK_NOTICE_JOB}:${workspaceId}:${taskId}:${Math.floor(at / MINUTE_MS)}` }, tx)

/** A question waits for a person, or a check failed just now. */
export const planCheckNotice = async (tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, key: TaskKey, now: Date): Promise<void> => void (await plan(tx, env, key, now.getTime() + MINUTE_MS))

export async function sendCheckNotice(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue' | 'notifier' | 'now'>, key: TaskKey): Promise<string[]> {
  const now = env.now()
  const { workspaceId, taskId } = key
  const [check] = await tx.named('cowork.task_check_told')<{ asksToldAt: Date | null; failedToldAt: Date | null; name: string; owner: string; workspaceName: string }>`
    select c.asks_told_at as "asksToldAt", c.failed_told_at as "failedToldAt", t.name, w.owner_user_id as owner, w.name as "workspaceName"
    from cowork_task_checks c join cowork_tasks t on t.org_id = c.org_id and t.workspace_id = c.workspace_id and t.task_id = c.task_id and t.gone_at is null
      join workspaces w on w.id = c.workspace_id and w.org_id = c.org_id and w.owner_user_id is not null and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    where c.org_id = ${tx.orgId} and c.workspace_id = ${workspaceId} and c.task_id = ${taskId} for no key update of c`
  if (!check) return []
  const after = (at: Date | null): Date => (at ? new Date(at) : new Date(0))
  const [open] = await tx.named('cowork.task_check_news')<{ asking: number; asksNew: boolean; failed: number; problem: string | null; askProblem: string | null }>`
    select count(*) filter (where state = 'asking')::int as asking, coalesce(bool_or(state = 'asking' and checked_at > ${after(check.asksToldAt)}), false) as "asksNew",
      count(*) filter (where state = 'skipped' and reason = 'check_failed' and ended_at > ${after(check.failedToldAt)})::int as failed,
      (array_agg(check_problem order by received_at desc) filter (where state = 'skipped' and reason = 'check_failed'))[1] as problem,
      (array_agg(check_problem order by received_at desc) filter (where state = 'asking'))[1] as "askProblem"
    from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state in ('asking', 'skipped') and check_answer is not null`
  const problemOf = (value: string | null): TaskCheckProblem | null => TASK_CHECK_PROBLEMS.find((one) => one === value) ?? null
  const about = { workspaceId, workspaceName: check.workspaceName.slice(0, 200), taskId, title: check.name.trim().slice(0, 200).toWellFormed() || null }
  const sent: string[] = []
  const nextAt = (at: Date | null, every: number): number => (at === null ? 0 : after(at).getTime() + every)
  if (open!.asking > 0 && open!.asksNew) {
    if (nextAt(check.asksToldAt, ASKS_EVERY_MS) > now) await plan(tx, env, key, nextAt(check.asksToldAt, ASKS_EVERY_MS) + 1_000)
    else {
      sent.push('workspace.task_asks')
      await env.notifier.notify(tx, { type: 'workspace.task_asks', orgId: tx.orgId, recipients: [check.owner], payload: { ...about, count: open!.asking, problem: problemOf(open!.askProblem) }, dedupeKey: `workspace.task_asks:${workspaceId}:${taskId}:${now}` })
    }
  }
  const problem = problemOf(open!.problem)
  if (open!.failed > 0 && problem && nextAt(check.failedToldAt, FAILED_EVERY_MS) <= now) {
    sent.push('workspace.task_check_failed')
    await env.notifier.notify(tx, { type: 'workspace.task_check_failed', orgId: tx.orgId, recipients: [check.owner], payload: { ...about, count: open!.failed, problem }, dedupeKey: `workspace.task_check_failed:${workspaceId}:${taskId}:${now}` })
  }
  if (sent.length > 0) await tx.named('cowork.task_check_tell')`
    update cowork_task_checks set asks_told_at = case when ${sent.includes('workspace.task_asks')}::boolean then ${new Date(now)} else asks_told_at end,
      failed_told_at = case when ${sent.includes('workspace.task_check_failed')}::boolean then ${new Date(now)} else failed_told_at end
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
  return sent
}

export function registerCheckNoticeJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(CHECK_NOTICE_JOB, {
    samplePayload: { workspaceId: '01a2273d-97a2-7000-9e62-918f72541c99', taskId: 'k3xw9a' },
    maxAttempts: 5,
    async handler({ workspaceId, taskId }, ctx) {
      const env = envOf()
      if (!ctx.orgId || typeof workspaceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(workspaceId) || typeof taskId !== 'string') return ctx.log.warn('A notice about a check without its task', { event: 'task_checks.notice_invalid' })
      const sent = await env.db.withOrg(ctx.orgId, (tx) => sendCheckNotice(tx, env, { workspaceId, taskId }), { name: CHECK_NOTICE_JOB })
      if (sent.length > 0) ctx.log.info('The owner of a workspace heard of a check', { event: 'task_checks.told', org_id: ctx.orgId, workspace_id: workspaceId, types: sent, service: TASK_STARTS_SERVICE })
    },
  })
}

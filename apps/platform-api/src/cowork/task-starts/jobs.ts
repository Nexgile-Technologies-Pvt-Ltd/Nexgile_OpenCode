/**
 * The jobs of what starts tasks (AUT-1): `cowork.start_tasks` (start.ts); every minute `cowork.start_tasks_sweep`, which finds workspaces with
 * messages that nobody looks after (a job that ran out of attempts, a server that died); once a day `cowork.task_messages_cleanup`; and
 * `cowork.task_limit_notice`, which tells an owner what a limit skipped while the workspace slept (limit-notices.ts); `cowork.check_messages` and
 * `cowork.task_check_notice`, which ask the check of a task and tell of its questions (AUT-4, `task-checks`). The sweep and the cleanup go over all organisations (SYSTEM_DB_USES.md) and read ids and times only.
 */
import type { Db } from '@nexgile/db'
import { TASK_CHECK_LIMITS, TASK_START_LIMITS } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerCheckJob, sweepChecks } from '../task-checks/job.ts'
import { registerCheckNoticeJob } from '../task-checks/notice.ts'
import type { TaskStartsEnv } from './env.ts'
import { registerLimitNoticeJob } from './limit-notices.ts'
import { planStart, registerTaskStartJob } from './start.ts'
import { countOf } from './store.ts'

export const SWEEP_JOB = 'cowork.start_tasks_sweep'
export const CLEANUP_JOB = 'cowork.task_messages_cleanup'
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
/** One that waits in the line for a place is looked at this often all the same. */
const IN_LINE_MS = 10 * MINUTE_MS
const SWEPT = 500
const BATCH = 5_000

/** Has each workspace looked after whose time came a minute ago and that nobody holds. */
export async function sweepTaskStarts(env: Pick<TaskStartsEnv, 'db' | 'queue' | 'now'>): Promise<number> {
  const now = env.now()
  const found = await env.db.system(
    'retention.sweep',
    (tx) => tx.named('cowork.task_queues_due')<{ orgId: string; workspaceId: string }>`
      select org_id as "orgId", workspace_id as "workspaceId" from cowork_task_queues
      where coalesce(held_until, '-infinity') < ${new Date(now)} and coalesce(next_at, updated_at + make_interval(secs => ${IN_LINE_MS / 1000})) < ${new Date(now - MINUTE_MS)}
      order by next_at nulls last limit ${SWEPT}`,
    { name: 'cowork.task_queues_due' },
  )
  for (const { orgId, workspaceId } of found) {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const at = new Date(env.now())
        // later than now: the next sweep does not find it before its job had its turn
        await tx.named('cowork.task_queue_swept')`update cowork_task_queues set next_at = ${at}, updated_at = ${at} where org_id = ${orgId} and workspace_id = ${workspaceId}`
        await planStart(tx, env, workspaceId, at)
      },
      { name: 'cowork.task_queue_swept' },
    )
  }
  return found.length
}

/** Messages of more than thirty days ago, and tasks that are gone for a day. A workspace that is deleted takes its own along (`on delete cascade`). */
export async function cleanUpTaskMessages(db: Db, now: number): Promise<{ messages: number; contents: number; tasks: number }> {
  const batches = async (one: () => Promise<{ count?: number }>): Promise<number> => {
    let total = 0
    for (;;) {
      const count = countOf(await one())
      total += count
      if (count < BATCH) return total
    }
  }
  const messages = await batches(() =>
    db.system(
      'retention.sweep',
      async (tx) => await tx.named('cowork.task_messages_cleanup')`
        delete from cowork_task_messages where (org_id, id) in (
          select org_id, id from cowork_task_messages where received_at < ${new Date(now - TASK_START_LIMITS.days * DAY_MS)} order by received_at limit ${BATCH})`,
      { name: 'cowork.task_messages_cleanup' },
    ),
  )
  // what a check skipped, or nobody wanted, can be run anyway for a week (AUT-4)
  const contents = await batches(() =>
    db.system(
      'retention.sweep',
      async (tx) => await tx.named('cowork.task_contents_cleanup')`
        update cowork_task_messages set content = null where (org_id, id) in (
          select org_id, id from cowork_task_messages where content is not null and state = 'skipped' and check_answer is not null and received_at < ${new Date(now - TASK_CHECK_LIMITS.keptDays * DAY_MS)} limit ${BATCH})`,
      { name: 'cowork.task_contents_cleanup' },
    ),
  )
  // with their addresses and messages
  const tasks = await batches(() =>
    db.system(
      'retention.sweep',
      async (tx) => await tx.named('cowork.tasks_cleanup')`
        delete from cowork_tasks where (org_id, workspace_id, task_id) in (
          select org_id, workspace_id, task_id from cowork_tasks where gone_at < ${new Date(now - DAY_MS)} limit ${BATCH})`,
      { name: 'cowork.tasks_cleanup' },
    ),
  )
  return { messages, contents, tasks }
}

export function registerTaskStartJobs(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registerTaskStartJob(registry, envOf)
  registerLimitNoticeJob(registry, envOf)
  registerCheckJob(registry, envOf)
  registerCheckNoticeJob(registry, envOf)
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: 60 },
    async handler(_payload, ctx) {
      const found = await sweepTaskStarts(envOf())
      const { checks, questions } = await sweepChecks(envOf())
      if (checks + questions > 0) ctx.log.info('Checks that nobody looked after, and questions that nobody answered', { event: 'task_checks.swept', checks, questions })
      if (found > 0) ctx.log.info('Workspaces with messages that nobody looked after', { event: 'task_starts.swept', workspaces: found })
    },
  })
  registry.register(CLEANUP_JOB, {
    samplePayload: {},
    maxAttempts: 3,
    schedule: { everySeconds: 86_400 },
    async handler(_payload, ctx) {
      const env = envOf()
      const done = await cleanUpTaskMessages(env.db, env.now())
      ctx.log.info('Old messages of tasks are deleted', { event: 'task_starts.cleaned', ...done })
    },
  })
}

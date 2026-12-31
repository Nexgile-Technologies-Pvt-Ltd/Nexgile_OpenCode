/**
 * What the owner of a workspace hears of the limits of its tasks (AUT-5), and what the audit log keeps:
 *
 * - `task_limits.reached`, a runner event: a limit skipped starts of a task (`workspace.task_full`, once a day for a task), or the task switched
 *   itself off (`workspace.task_off`, each time). The workspace counts and says so a minute after the first one, so the message has a number.
 * - While a workspace sleeps, messages to the address of a full task are skipped here (receive.ts, start.ts), and nobody there can say it: the
 *   job `cowork.task_limit_notice` does a minute and a half later, when the workspace did not in the meantime. `cowork_tasks.limit_told_at` keeps
 *   the two apart.
 * - `task_limits.changed`, a runner event: a person changed the limits of a task, raised them for the day or ended that. An audit row in their name.
 */
import type { OrgTx } from '@nexgile/db'
import { TASK_FULL_BY, type TaskFullBy } from '@nexgile/platform-client'
import type { TaskLimitsChangedData, TaskLimitsReachedData } from '@nexgile/platform-client/internal'
import type { z } from 'zod'
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerRunnerEventSink } from '../../modules/runners/event-sinks.ts'
import type { TaskStartsEnv } from './env.ts'
import { TASK_STARTS_SERVICE } from './started.ts'
import { fullBy, type TaskKey } from './store.ts'

export const LIMIT_NOTICE_JOB = 'cowork.task_limit_notice'
/** The workspace says it after a minute, with the number of all that it skipped too. */
export const NOTICE_AFTER_MS = 90_000
/** Who was told at the end of one day is told at the end of the next: the two who say it never do it twice within this time. */
const TOLD_FOR_MS = 12 * 3_600_000

type Env = Pick<TaskStartsEnv, 'notifier' | 'audit' | 'now'>

const isTold = (at: Date | null, now: number): boolean => at !== null && new Date(at).getTime() > now - TOLD_FOR_MS

/** `count` messages of a full task were skipped here just now: its owner hears of it, once a day. */
export async function planLimitNotice(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, { workspaceId, taskId }: TaskKey, toldAt: Date | null, count: number, now: Date): Promise<void> {
  if (count === 0 || isTold(toldAt, now.getTime())) return
  const [task] = await tx.named('cowork.task_limit_total')<{ total: number }>`select limit_skipped::float8 as total from cowork_tasks where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
  // one for all that come in this time: later ones find the key there
  const slot = Math.floor(now.getTime() / NOTICE_AFTER_MS)
  await env.queue.enqueue({ kind: LIMIT_NOTICE_JOB, payload: { workspaceId, taskId, before: (task?.total ?? count) - count }, runAt: new Date(now.getTime() + NOTICE_AFTER_MS), maxAttempts: 5, dedupeKey: `${LIMIT_NOTICE_JOB}:${workspaceId}:${taskId}:${slot}` }, tx)
}

/** Marks the owner as told; false when they were in the last hours. A task that the platform does not know of (its switch is off) was not told here. */
async function markTold(tx: OrgTx, { workspaceId, taskId }: TaskKey, now: Date): Promise<boolean> {
  const [row] = await tx.named('cowork.task_limit_told')<{ isFirst: boolean }>`
    with there as (
      select task_id, limit_told_at from cowork_tasks where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} for no key update),
    done as (
      update cowork_tasks t set limit_told_at = ${now} from there
      where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.task_id = there.task_id and (there.limit_told_at is null or there.limit_told_at <= ${new Date(now.getTime() - TOLD_FOR_MS)})
      returning 1)
    select not exists (select 1 from there) or exists (select 1 from done) as "isFirst"`
  return row!.isFirst
}

interface Place {
  owner: string
  name: string
}
const placeOf = async (tx: OrgTx, workspaceId: string): Promise<Place | null> => {
  const [ws] = await tx.named('cowork.task_limit_owner')<Place>`
    select owner_user_id as owner, name from workspaces where id = ${workspaceId} and org_id = ${tx.orgId} and owner_user_id is not null and state not in ('deleting', 'deleted') and desired_state <> 'deleted'`
  return ws ?? null
}

const titleOf = (name: string | null | undefined): string | null => name?.trim().slice(0, 200).toWellFormed() || null

/** A limit skipped starts of the task. */
async function tellFull(tx: OrgTx, env: Env, key: TaskKey, said: { title: string | null; by: TaskFullBy; count: number; until: string | null; dedupe: string }): Promise<boolean> {
  const ws = await placeOf(tx, key.workspaceId)
  if (!ws || !(await markTold(tx, key, new Date(env.now())))) return false
  await env.notifier.notify(tx, {
    type: 'workspace.task_full',
    orgId: tx.orgId,
    recipients: [ws.owner],
    payload: { workspaceId: key.workspaceId, workspaceName: ws.name.slice(0, 200), taskId: key.taskId, title: said.title, by: said.by, count: said.count, until: said.until },
    dedupeKey: `workspace.task_full:${said.dedupe}`,
  })
  return true
}

type Reached = z.infer<typeof TaskLimitsReachedData>
type Changed = z.infer<typeof TaskLimitsChangedData>

export function registerTaskLimitSinks(envOf: () => Env): () => void {
  return registerRunnerEventSink(['task_limits.reached', 'task_limits.changed'], async (event, ctx) => {
    const env = envOf()
    const { tx, workspaceId } = ctx
    if (event.type === 'task_limits.changed') {
      const { taskId, change, limits } = event.data as Changed
      await env.audit.record(
        {
          action: 'workspace.task_limits_changed',
          orgId: ctx.orgId,
          actor: { type: 'runner', id: event.userId ?? null },
          target: { type: 'workspace', id: workspaceId },
          outcome: 'success',
          details: {
            runner_event_id: event.id,
            runner_instance_id: ctx.runnerInstanceId,
            task_id: taskId,
            change,
            run_usd: limits.runUsd,
            runs_per_hour: limits.perHour,
            runs_per_day: limits.perDay,
            month_usd: limits.monthUsd,
            at_once: limits.atOnce,
            off_after: limits.offAfter,
            when_full: limits.whenFull,
          },
        },
        tx,
      )
      return
    }
    const { taskId, kind, why, by, count, until } = event.data as Reached
    const title = titleOf(event.title)
    if (kind === 'skipped') {
      await tellFull(tx, env, { workspaceId, taskId }, { title, by: fullBy(by ?? 'hour', until ?? null), count, until: until ?? null, dedupe: event.id })
      return
    }
    await env.audit.record(
      {
        action: 'workspace.task_switched_off',
        orgId: ctx.orgId,
        actor: { type: 'runner', id: null },
        target: { type: 'workspace', id: workspaceId },
        outcome: 'success',
        details: { runner_event_id: event.id, runner_instance_id: ctx.runnerInstanceId, task_id: taskId, why, count, ...(by ? { limit: by } : {}) },
      },
      tx,
    )
    const ws = await placeOf(tx, workspaceId)
    if (!ws) return
    // that it is full too need not be said any more today
    await markTold(tx, { workspaceId, taskId }, new Date(env.now()))
    await env.notifier.notify(tx, {
      type: 'workspace.task_off',
      orgId: ctx.orgId,
      recipients: [ws.owner],
      payload: { workspaceId, workspaceName: ws.name.slice(0, 200), taskId, title, why, count },
      dedupeKey: `workspace.task_off:${event.id}`,
    })
  })
}

/** Tells the owner of messages that were skipped while the workspace slept; false when that was said, or the task or its workspace is gone. */
export async function sendLimitNotice(tx: OrgTx, env: Env, key: TaskKey, before: number): Promise<boolean> {
  const [task] = await tx.named('cowork.task_limit_notice')<{ name: string; total: number; by: string | null; fullBy: string | null; until: Date | null }>`
    select name, limit_skipped::float8 as total, limit_by as by, full_by as "fullBy", full_until as until from cowork_tasks
    where org_id = ${tx.orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId} and gone_at is null`
  const by = TASK_FULL_BY.find((name) => name === task?.by)
  if (!task || !by || task.total <= before) return false
  const until = task.fullBy === by && task.until && new Date(task.until).getTime() > env.now() ? new Date(task.until).toISOString() : null
  return tellFull(tx, env, key, { title: titleOf(task.name), by, count: task.total - before, until, dedupe: `${key.workspaceId}:${key.taskId}:${env.now()}` })
}

export function registerLimitNoticeJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(LIMIT_NOTICE_JOB, {
    samplePayload: { workspaceId: '01a2273d-97a2-7000-9e62-918f72541c99', taskId: 'k3xw9a', before: 0 },
    maxAttempts: 5,
    async handler({ workspaceId, taskId, before }, ctx) {
      const env = envOf()
      if (!ctx.orgId || typeof workspaceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(workspaceId) || typeof taskId !== 'string' || typeof before !== 'number') return ctx.log.warn('A notice about a limit without its task', { event: 'task_starts.invalid' })
      const isSent = await env.db.withOrg(ctx.orgId, (tx) => sendLimitNotice(tx, env, { workspaceId, taskId }, before), { name: LIMIT_NOTICE_JOB })
      ctx.log.info('A task reached its limit while its workspace slept', { event: 'task_starts.limit_told', org_id: ctx.orgId, workspace_id: workspaceId, sent: isSent, service: TASK_STARTS_SERVICE })
    },
  })
}

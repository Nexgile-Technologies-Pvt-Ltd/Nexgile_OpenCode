/**
 * What a runner says of its workspace's tasks (AUT-1), on PLT-15's internal listener under its credential, workspace and rate-limit rules
 * (schemas: `@nexgile/platform-client` internal/task-starts.ts):
 *
 * POST /internal/v1/runner/tasks   runner.tasks   1,200 an hour per runner instance
 *
 * All tasks of the workspace each time: one that is missing is gone, and its address opens nothing from then on. A runner that says so is up,
 * so messages that wait for its workspace go now. The answer names runs that nothing was heard of for a while, and how many messages were
 * skipped here because a limit of their task was reached (AUT-5).
 */
import type { ROUTES } from '@nexgile/platform-client'
import { RUNNER_TASKS_OPEN_MAX, type RunnerTasksResponse } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { isOn, taskStartsEnvOf } from './env.ts'
import { RUNNER_TASKS } from './limits.ts'
import { planStart } from './start.ts'
import { limitsTold, openRuns, putTasks, runnerIsUp } from './store.ts'

/** A run that nothing was heard of for this long is asked for. */
export const ASK_AFTER_MS = 2 * 60_000

export function taskStartRunnerHandlers(deps: AppDeps): { 'runner.tasks': HandlerDef<(typeof ROUTES)['runner.tasks']> } {
  const env = taskStartsEnvOf(deps)
  return {
    'runner.tasks': {
      authz: runnerRoute,
      rateLimit: RUNNER_TASKS,
      audit: { none: 'the names of the tasks as the workspace has them: people change them in the workspace, which keeps its own history' },
      async handle(ctx, { body }): Promise<RunnerTasksResponse> {
        const p = runnerPrincipal(ctx)
        // the machine of a thread (MCH-1) has no scheduled tasks: they are the workspace's
        if (!isOn(env, p.orgId) || p.homeWorkspaceId !== p.workspaceId) return { open: [] }
        const now = new Date(env.now())
        // the same id twice cannot be written in one statement: the first one counts
        const tasks = [...new Map([...body.tasks].reverse().map((t) => [t.id, t])).values()].reverse()
        const { changed, gone, open, told } = await env.db.withOrg(
          p.orgId,
          async (tx) => {
            const done = await putTasks(tx, p.workspaceId, tasks, now)
            if (await runnerIsUp(tx, p.workspaceId, now)) await planStart(tx, env, p.workspaceId, now)
            return { ...done, open: await openRuns(tx, p.workspaceId, new Date(now.getTime() - ASK_AFTER_MS), RUNNER_TASKS_OPEN_MAX), told: await limitsTold(tx, p.workspaceId) }
          },
          { name: 'cowork.tasks_told' },
        )
        ctx.log.info('A workspace told its tasks', { event: 'task_starts.tasks', org_id: p.orgId, workspace_id: p.workspaceId, tasks: tasks.length, changed, gone, open: open.length })
        return { open, limits: true, ...told }
      },
    },
  }
}

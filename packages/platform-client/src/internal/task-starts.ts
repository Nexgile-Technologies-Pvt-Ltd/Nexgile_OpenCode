/**
 * AUT-1: the tasks of a Cowork workspace, the runner's side (under PLT-15's rules for runner routes):
 *
 * POST /internal/v1/runner/tasks   runner.tasks   the session token
 *
 * The runner tells which tasks its workspace has, all of them each time: when it starts, when they change and every five minutes. So the
 * platform can check a message to a task's address, and refuse it for one that is off, while the workspace sleeps. The workspace and its
 * organisation come from the credential. A task's instructions are not sent, only the names of the fields that they ask for.
 *
 * The answer names runs that the platform has heard nothing of for a while (`open`): the runner sends for each how it stands, as the
 * event `task_start.changed`. The starts themselves come over the runner's own line, `automations:startTasks`.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { TASK_RUN_KINDS, TASK_START_LIMITS } from '../schemas/task-starts.ts'

/** The part of the route after `/internal/v1/runner/`. */
export const RUNNER_TASKS_ROUTE = 'tasks'

/** Runs that one answer asks about at most. */
export const RUNNER_TASKS_OPEN_MAX = 100

/** The runner takes these signs out before it sends a name. */
const Text = z.string().min(1).max(300).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const RunnerTask = z.strictObject({
  id: z.string().min(1).max(100),
  name: Text,
  project: z.strictObject({ id: z.string().min(1).max(200), slug: z.string().min(1).max(100), name: Text }).optional(),
  enabled: z.boolean(),
  runs: z.enum(TASK_RUN_KINDS),
  uses: z.array(z.string().min(1).max(TASK_START_LIMITS.fieldName)).max(200),
})
export type RunnerTask = z.infer<typeof RunnerTask>

export const RunnerTasksRequest = z.strictObject({ tasks: z.array(RunnerTask).max(TASK_START_LIMITS.tasks) })
export type RunnerTasksRequest = z.infer<typeof RunnerTasksRequest>

export const RunnerTasksResponse = z.object({
  open: z
    .array(
      z.object({
        startId: z.uuid(),
        taskId: z.string().min(1).max(100),
        projectId: z.string().min(1).max(200).optional(),
        threadId: z.string().min(1).max(200).optional(),
        sessionId: z.string().min(1).max(200).optional(),
      }),
    )
    .max(RUNNER_TASKS_OPEN_MAX),
})
export type RunnerTasksResponse = z.infer<typeof RunnerTasksResponse>

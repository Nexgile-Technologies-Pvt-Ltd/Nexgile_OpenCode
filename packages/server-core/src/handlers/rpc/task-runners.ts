/**
 * One Tasks Conductor (TaskRunner) per workspace, shared by the Tasks handlers and the spec
 * task runs (E5-7), so both see the same active runs. Created on demand.
 */
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { TaskRunner } from '../../tasks'
import { buildTaskVerdictDecider } from '../../decisions/task-verdict'
import { buildNodeOutcomeClassifier } from '../../decisions/turn-outcome'
import { buildRepairScopePicker } from '../../decisions/task-repairs'
import type { HandlerDeps } from '../handler-deps'

/**
 * Stall limit of a task step (TaskRunner STEP_STALL_TIMEOUT_MS by default): NEXGILE_TASK_STALL_TIMEOUT_MS
 * overrides it in milliseconds (0 = off), for end-to-end tests and unusually slow setups.
 */
export function stallTimeoutFromEnv(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env.NEXGILE_TASK_STALL_TIMEOUT_MS?.trim()
  if (!raw || !/^\d+$/.test(raw)) return undefined
  return Number(raw)
}

/** Runners per session manager (one app server; tests may build several). */
const runnersByHost = new WeakMap<object, Map<string, TaskRunner>>()
/** Every runner made, for RUN-08's count of active runs. */
const allRunners = new Set<TaskRunner>()

/** RUN-08: how many Conductor runs (workflow and spec task runs) are active now (the cloud runner is busy while one is). */
export function activeTaskRunCount(): number {
  let count = 0
  for (const runner of allRunners) count += runner.activeRunCount()
  return count
}

export function getTaskRunner(deps: Pick<HandlerDeps, 'sessionManager'>, workspaceId: string): TaskRunner {
  const host = deps.sessionManager as unknown as object
  let runners = runnersByHost.get(host)
  if (!runners) {
    runners = new Map()
    runnersByHost.set(host, runners)
  }
  let runner = runners.get(workspaceId)
  if (!runner) {
    const ws = getWorkspaceByNameOrId(workspaceId)
    if (!ws) throw new Error(`Workspace ${workspaceId} not found`)
    runner = new TaskRunner({
      host: deps.sessionManager,
      workspaceId: ws.id,
      workspaceRoot: ws.rootPath,
      // Decision model (Jev) reads verdicts out of replies without a VERDICT line; gated per call,
      // `null` when the layer is off → the runner re-asks exactly as before.
      decide: buildTaskVerdictDecider(),
      // Decision model reads how a child's turn ended; a child that asked for input or gave up
      // is failed (retry / needs-review) instead of marked done. `null` → marked done as before.
      classifyNodeOutcome: buildNodeOutcomeClassifier(),
      // Decision model narrows a FAIL without named subtasks to the ones its reason implicates.
      pickRepairNodes: buildRepairScopePicker(),
      stallTimeoutMs: stallTimeoutFromEnv(),
    })
    runners.set(workspaceId, runner)
    allRunners.add(runner)
    // Runners are keyed by the id the caller used; keep the canonical id pointing at the same one
    if (ws.id !== workspaceId) runners.set(ws.id, runner)
  }
  return runner
}

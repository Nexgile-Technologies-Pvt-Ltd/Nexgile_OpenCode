/**
 * AUT-4: the platform asks a script of this workspace whether something that came in starts a run of a task (`automations:checkStarts`), before it hands the start
 * over (`task-starts.ts`). The script is a file of the folder in which the task works; how it runs and what its end means is in `automations/run-check.ts`.
 *
 * Nothing here is kept: asked again after a lost answer, the script looks again, and the platform counts one answer.
 */
import { runCheckScript } from '@nexgile/shared/automations/run-check'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { parseCheckRun, TASK_CHECKS_PER_CALL, type TaskCheckRun, type TaskCheckSaid } from '@nexgile/shared/threads/task-starts'
import { workspaceProjectFolders } from '../../work-items/local-targets'
import { limitedTasks } from './task-limits'

/** Scripts that run at the same time: a workspace has work to do besides. */
const AT_ONCE = 3

/** Where the runs of a task work, before a thread has a copy of its own: the folder of its project, else the one of the workspace. */
export function folderOfTask(workspaceRootPath: string, taskId: string): string {
  const projectId = limitedTasks(workspaceRootPath)?.find(task => task.id === taskId)?.projectId
  const project = projectId ? workspaceProjectFolders(workspaceRootPath).find(one => one.id === projectId) : undefined
  return project?.folder ?? resolveNexgileProjectRoot({ workspaceRootPath })
}

export async function checkStarts(workspaceId: string, runs: unknown): Promise<{ results: TaskCheckSaid[] }> {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  if (!Array.isArray(runs) || runs.length > TASK_CHECKS_PER_CALL) throw new Error(`The messages for a check are a list of at most ${TASK_CHECKS_PER_CALL}`)
  const results: TaskCheckSaid[] = []
  const left: TaskCheckRun[] = []
  for (const value of runs) {
    const run = parseCheckRun(value)
    const id = (value as { id?: unknown } | null)?.id
    if (run) left.push(run)
    else if (typeof id === 'string') results.push({ id, answer: 'failed', problem: 'not_started' })
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let run = left.shift(); run; run = left.shift()) {
      const { id, taskId, script, network, event, number, kind, at, title } = run
      results.push({ id, ...await runCheckScript({ script, network }, { json: event, number, kind, at, ...(title ? { title } : {}) }, { folder: folderOfTask(workspace.rootPath, taskId) }) })
    }
  }))
  return { results }
}

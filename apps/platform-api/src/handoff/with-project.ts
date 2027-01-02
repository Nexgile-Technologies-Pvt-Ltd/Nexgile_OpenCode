/**
 * The cloud runs of a project that is archived: nobody can open the project any more, so nobody could see them or press Stop, and
 * their agents would work, and cost, until they are done. They end as Stop ends them, also those that wait for their turn, and the
 * runner is told. What they did stays on its branch: in a project that is restored a run stands as stopped, with the reason.
 * The same holds once the system of the project was switched off (RPL-9): it can be seen still, and nothing can be changed there.
 */
import { onSpecsActivity } from '../specs/activity.ts'
import { findLiveProject, isReadOnly } from '../specs/authz.ts'
import { configuredHandoffEnv, endRun, stopRunnerThread } from './service.ts'
import { activeRunsOfProject } from './store.ts'

/** main.ts, once per process. */
export function endRunsWithProject(): () => void {
  return onSpecsActivity('handoff.project', ['specs.project.archived', 'specs.closing.closed'], async (entry) => {
    const env = configuredHandoffEnv()
    if (!env) return
    // restored or opened again since, or the project of the new system, which hears of the closing too: what runs in it may go on
    const { errorCode, runs } = await env.db.withOrg(
      entry.orgId,
      async (tx) => {
        const errorCode = !(await findLiveProject(tx, entry.projectId)) ? ('project_archived' as const) : (await isReadOnly(tx, entry.projectId)) ? ('project_read_only' as const) : null
        return { errorCode, runs: errorCode ? await activeRunsOfProject(tx, entry.projectId) : [] }
      },
      { name: 'handoff.archived_runs' },
    )
    if (!errorCode) return
    for (const id of runs) {
      const ended = await endRun(env, entry.orgId, id, { status: 'stopped', errorCode })
      if (ended) await stopRunnerThread(env, ended)
    }
  })
}

/**
 * The cloud runs of a project that is archived: nobody can open the project any more, so nobody could see them or press Stop, and
 * their agents would work, and cost, until they are done. They end as Stop ends them, also those that wait for their turn, and the
 * runner is told. What they did stays on its branch: in a project that is restored a run stands as stopped, with the reason.
 */
import { onSpecsActivity } from '../specs/activity.ts'
import { findLiveProject } from '../specs/authz.ts'
import { configuredHandoffEnv, endRun, stopRunnerThread } from './service.ts'
import { activeRunsOfProject } from './store.ts'

/** main.ts, once per process. */
export function endRunsWithProject(): () => void {
  return onSpecsActivity('handoff.project', ['specs.project.archived'], async (entry) => {
    const env = configuredHandoffEnv()
    if (!env) return
    // restored since: what runs in it may go on
    const runs = await env.db.withOrg(entry.orgId, async (tx) => ((await findLiveProject(tx, entry.projectId)) ? [] : activeRunsOfProject(tx, entry.projectId)), { name: 'handoff.archived_runs' })
    for (const id of runs) {
      const ended = await endRun(env, entry.orgId, id, { status: 'stopped', errorCode: 'project_archived' })
      if (ended) await stopRunnerThread(env, ended)
    }
  })
}

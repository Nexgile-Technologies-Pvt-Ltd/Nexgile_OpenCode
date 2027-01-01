/** What the triggers of tasks (AUT-2) need besides what every start of a task does. */
import type { AppDeps } from '../../http/deps.ts'
import { releaseBranchSwitches } from '../../specs/release-fixes/index.ts'
import type { ReleaseBranchSwitches } from '../../specs/release-fixes/watched.ts'
import { connectedPushPaths, type ConnectedPush } from '../../specs/repo-sync/push-files.ts'
import { taskStartsEnvOf, type TaskStartsEnv } from '../task-starts/env.ts'

export interface TaskTriggersEnv extends TaskStartsEnv {
  /** Whether branches of releases are known. */
  releaseBranches: ReleaseBranchSwitches
  /** The files that a push changed, as its host compares the two commits; null: it cannot tell. Throws when it may later. */
  pushedPaths(orgId: string, push: ConnectedPush): Promise<readonly string[] | null>
}

export const taskTriggersEnvOf = (deps: AppDeps): TaskTriggersEnv =>
  Object.assign(taskStartsEnvOf(deps), { releaseBranches: releaseBranchSwitches(deps), pushedPaths: (orgId: string, push: ConnectedPush) => connectedPushPaths(deps, orgId, push) })

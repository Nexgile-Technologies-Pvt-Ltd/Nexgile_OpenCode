/** The environment of the threads from outside, from platform-api's dependencies, and what is registered once per process (main.ts). */
import type { AppDeps } from '../../http/deps.ts'
import { registerOnMemberRoleChanged } from '../../modules/orgs/hooks.ts'
import { onAccessChanged } from '../../modules/runners/access.ts'
import { createWorkspace } from '../../modules/runners/create.ts'
import { onWorkspaceDeleted } from '../../modules/runners/store.ts'
import { accessEnded, workspaceDeleted, type CoworkThreadsEnv } from './service.ts'
import { registerCoworkThreadsEventSink } from './sync.ts'

export function coworkThreadsEnvOf(deps: AppDeps): CoworkThreadsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    config: deps.config.handoff,
    startTimeoutSeconds: deps.config.runners.startTimeoutSeconds,
    publicUrl: deps.config.publicUrl,
    audit: deps.auditSink,
    now: deps.now,
    logger: deps.logger,
    metrics: { ended: m.coworkThreads, startSeconds: m.coworkThreadStartSeconds, events: m.coworkThreadEvents, refusals: m.handoffBudgetRefusals },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    runnerCalls: deps.runnerCalls,
    line: deps.runners.line,
    createWorkspace: (tx, asker, input) => createWorkspace(deps, tx, asker, input),
    kick: (orgId, workspaceId) => deps.runners.kick(orgId, workspaceId),
  }
}

/** The runner's events, and the moments at which a workspace goes or somebody loses it. The answer takes them away again. */
export function registerCoworkThreadHooks(): () => void {
  const removers = [
    registerCoworkThreadsEventSink(),
    onAccessChanged('cowork.threads', async (tx, workspaceId, userId, role) => {
      if (role !== 'owner' && role !== 'editor') await accessEnded(tx, userId, workspaceId)
    }),
    onWorkspaceDeleted('cowork.threads', workspaceDeleted),
    // who may only read in the organisation may only read in the workspaces that they edited
    registerOnMemberRoleChanged('cowork.threads', async (tx, event) => {
      if (event.to !== 'viewer') return
      const rows = await tx.named('cowork.threads.edited_by')<{ id: string }>`select workspace_id as id from workspace_access where org_id = ${tx.orgId} and user_id = ${event.userId} and role = 'editor' order by workspace_id`
      for (const { id } of rows) await accessEnded(tx, event.userId, id)
    }),
  ]
  return () => removers.forEach((remove) => remove())
}

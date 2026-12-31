/** The environment of the threads from outside, from platform-api's dependencies, and what is registered once per process (main.ts). */
import type { AppDeps } from '../../http/deps.ts'
import { registerOnMemberRoleChanged, registerOnRightsLost } from '../../modules/orgs/hooks.ts'
import { onAccessChanged, placeFor } from '../../modules/runners/access.ts'
import { createWorkspace } from '../../modules/runners/create.ts'
import { onWorkspaceDeleted } from '../../modules/runners/store.ts'
import { accessEnded, type CoworkThreadsEnv, rightsEnded, workspaceDeleted } from './service.ts'
import { registerCoworkThreadsEventSink } from './sync.ts'
import { mayThere } from '@nexgile/platform-client'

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
    onAccessChanged('cowork.threads', async (tx, workspaceId, userId) => {
      if (!mayThere(await placeFor(tx, workspaceId, userId), 'cowork.threads.start')) await accessEnded(tx, userId, workspaceId)
    }),
    onWorkspaceDeleted('cowork.threads', workspaceDeleted),
    // who may do less in the organisation may do less in its workspaces too
    registerOnMemberRoleChanged('cowork.threads', (tx, event) => rightsEnded(tx, [event.userId])),
    registerOnRightsLost('cowork.threads', (tx, event) => rightsEnded(tx, event.userIds)),
  ]
  return () => removers.forEach((remove) => remove())
}

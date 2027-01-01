/** The environment of the threads from outside, from platform-api's dependencies, and what is registered once per process (main.ts). */
import type { AppDeps } from '../../http/deps.ts'
import { registerOnUserDisabled } from '../../modules/identity/hooks.ts'
import { registerOnMemberRoleChanged, registerOnRightsLost } from '../../modules/orgs/hooks.ts'
import { onAccessChanged, placeFor } from '../../modules/runners/access.ts'
import { createWorkspace } from '../../modules/runners/create.ts'
import { onWorkspaceDeleted } from '../../modules/runners/store.ts'
import { noteChanges, type CallbacksEnv } from './api/callbacks.ts'
import { tellFollowers } from './api/follow.ts'
import { endThreadsOfPerson } from './person-off.ts'
import { accessEnded, type CoworkThreadsEnv, rightsEnded, threadsEnv, workspaceDeleted } from './service.ts'
import { registerCoworkThreadsEventSink } from './sync.ts'
import { mayThere } from '@nexgile/platform-client'

export function coworkThreadsEnvOf(deps: AppDeps): CoworkThreadsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    config: deps.config.handoff,
    startTimeoutSeconds: deps.config.runners.startTimeoutSeconds,
    tokenLimits: deps.config.coworkThreads.tokenLimits,
    publicUrl: deps.config.publicUrl,
    audit: deps.auditSink,
    now: deps.now,
    logger: deps.logger,
    metrics: { ended: m.coworkThreads, startSeconds: m.coworkThreadStartSeconds, events: m.coworkThreadEvents, refusals: m.handoffBudgetRefusals },
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    runnerCalls: deps.runnerCalls,
    line: deps.runners.line,
    createWorkspace: (tx, asker, input) => createWorkspace(deps, tx, asker, input),
    rights: deps.rights,
    kick: (orgId, workspaceId) => deps.runners.kick(orgId, workspaceId),
  }
}

/** DOR-2: the calls to the addresses of callers. */
export function callbacksEnvOf(deps: AppDeps): CallbacksEnv {
  return {
    env: deps.config.env,
    now: deps.now,
    logger: deps.logger,
    encryptForOrg: (tx, context, plaintext) => deps.keys.encryptForOrg(tx, context, plaintext),
    decryptForOrg: (tx, context, value) => deps.keys.decryptForOrg(tx, context, value),
    calls: deps.metrics.coworkThreadCalls,
  }
}

/** The runner's events, who follows a thread (DOR-2), and the moments at which a workspace goes or somebody loses it. The answer takes them away again. */
export function registerCoworkThreadHooks(): () => void {
  const removers = [
    registerCoworkThreadsEventSink(),
    tellFollowers(),
    noteChanges(),
    onAccessChanged('cowork.threads', async (tx, workspaceId, userId) => {
      if (!mayThere(await placeFor(tx, workspaceId, userId), 'cowork.threads.start')) await accessEnded(tx, userId, workspaceId)
    }),
    onWorkspaceDeleted('cowork.threads', workspaceDeleted),
    registerOnUserDisabled('cowork.threads', async (_tx, event) => async () => endThreadsOfPerson(threadsEnv().db, event.userId)),
    // who may do less in the organisation may do less in its workspaces too
    registerOnMemberRoleChanged('cowork.threads', (tx, event) => rightsEnded(tx, [event.userId])),
    registerOnRightsLost('cowork.threads', (tx, event) => rightsEnded(tx, event.userIds)),
  ]
  return () => removers.forEach((remove) => remove())
}

/**
 * The machine on which an environment is built (MCH-3, `environments/`): a row in `workspaces` of the kind `environment_build`
 * that nobody opens, for one try of one build. Its owner is an owner of the organisation, because a workspace has one; it
 * has no access list, no AI connection and no secrets but the ones that are marked "also for builds".
 *
 * It takes a place like every machine that runs (`runners.running.max`, the environment's cap, the seconds of the plan), and
 * none of the workspaces that the organisation may have. People come first: it starts only when nobody waits for a place, and
 * beside another build it leaves the last one free.
 *
 * It goes with its disk as soon as the try is over: what is worth keeping was copied before.
 */
import type { OrgTx } from '@nexgile/db'
import type { PlainResourceClassName } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { lockMembership } from './access.ts'
import { type AgentWorkspaceDeps, firstOwner, retire } from './agent-workspace.ts'
import { checkCapacity } from './capacity.ts'
import { hasMachine } from './has-machine.ts'
import { countRunning, insertEvent, insertWorkspace, lockOrgLimits } from './store.ts'

export const BUILD_MACHINE_ACTOR = { type: 'system' as const, id: 'environments' }

/** The runner says that it works while it builds; this ends a machine that nobody asks for any more. */
const IDLE_STOP_MINUTES = 15

export type BuildMachineDeps = Pick<AgentWorkspaceDeps, 'config' | 'quota' | 'auditSink' | 'now' | 'line' | 'machines' | 'capacityRejected'> & { provider: string }

export interface BuildMachine {
  name: string
  resourceClass: PlainResourceClassName
  timeZone: string
  repositoryIds: readonly string[]
}

/** Null while there is no place. Throws 402 at a limit that no waiting changes, and 409 when a rule keeps a repository out of our cloud (MCH-10), where every build lies. Call `kick` after the commit. */
export async function createBuildMachine(deps: BuildMachineDeps, tx: OrgTx, machine: BuildMachine): Promise<string | null> {
  const ownerUserId = await firstOwner(tx)
  // Removed at this moment: the next look finds the owner who is there then
  if (!(await lockMembership(tx, ownerUserId))) return null
  await lockOrgLimits(tx)
  await deps.machines?.mayRepositoriesLieInCloud(tx, machine.repositoryIds)
  await deps.quota.beforeLine(tx, { resourceClass: machine.resourceClass })
  if (deps.line.isOn(tx.orgId) ? !(await deps.line.hasRoom(tx)) : !(await deps.quota.mayRun(tx, null))) return null
  const max = await deps.quota.runningMax(tx)
  if (max !== null && (await buildsRunning(tx)) > 0 && (await countRunning(tx, null)) + 1 >= max) return null
  try {
    await checkCapacity(tx, deps.config.maxRunningRunners, deps.capacityRejected)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'capacity_full') return null
    throw error
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(deps.now())
  await insertWorkspace(tx, {
    ...machine, id, ownerUserId, kind: 'environment_build', specProjectId: null, idleStopMinutes: IDLE_STOP_MINUTES, provider: deps.provider, ownerAccess: false, desiredReason: 'created', at, initiallyStopped: false,
  })
  await insertEvent(tx, id, null, 'pending', 'created', BUILD_MACHINE_ACTOR, at)
  await deps.auditSink.record(
    {
      action: 'workspace.created', orgId: tx.orgId, actor: BUILD_MACHINE_ACTOR, target: { type: 'workspace', id }, outcome: 'success',
      details: { kind: 'environment_build', resource_class: machine.resourceClass, repositories: machine.repositoryIds.length, idle_stop_minutes: IDLE_STOP_MINUTES },
    },
    tx,
  )
  return id
}

/** Deletes it with everything it had; false when it goes already. Call `kick` after the commit. */
export const retireBuildMachine = (deps: Pick<AgentWorkspaceDeps, 'auditSink'>, tx: OrgTx, workspaceId: string, at: Date): Promise<boolean> =>
  retire(tx, deps, workspaceId, at, { reason: 'build_over', source: 'retention', actor: BUILD_MACHINE_ACTOR, requestId: null })

async function buildsRunning(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('runners.builds_running')<{ n: number }>`
    select count(*)::int as n from workspaces w where org_id = ${tx.orgId} and ${hasMachine(tx)} and kind = 'environment_build' and desired_state = 'running' and state not in ('failed', 'deleting', 'deleted')`
  return row?.n ?? 0
}

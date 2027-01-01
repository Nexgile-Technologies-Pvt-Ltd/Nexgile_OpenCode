/**
 * The machine that reads the connected repositories for the code index of the platform (WIS-1, `code-index/hosted`): a row in `workspaces` of the kind
 * `code_index`, for up to 200 repositories of one organisation, which it opens on demand (`workspace_repositories.reading`), as the workspace of a project's
 * agent does. No person and no agent ever works in it: what it reads is what everybody finds, so nobody may be able to change it on the way. It has no secret, no
 * AI connection, and reaches the Git host and nothing else (search-workspace.ts).
 *
 * It takes a place like every machine that runs, and none of the workspaces that the organisation may have. People come first: it starts only when nobody waits for a
 * place, and where the plan has several it leaves the last one free. It is kept with its clones, so that the next push costs a fetch; it sleeps when nothing is to
 * be done, and is made anew when it failed or its owner has left: it holds nothing but clones.
 */
import type { OrgTx } from '@nexgile/db'
import type { ResourceClassName } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { hasAccount } from '../identity/has-account.ts'
import { lockMembership } from './access.ts'
import { type AgentWorkspaceDeps, firstOwner, insertRepository, readingPosition, retire } from './agent-workspace.ts'
import { checkCapacity } from './capacity.ts'
import { activeInstance, countRunning, getWorkspace, insertEvent, insertWorkspace, lockOrgLimits, lockRepositoryRows, lockWorkspace, tryLockWorkspace, updateWorkspace, type WorkspaceRow } from './store.ts'

export const CODE_INDEX_MACHINE_ACTOR = { type: 'system' as const, id: 'code-index' }
/** `workspaceRecord` gives a runner no more. */
export const CODE_INDEX_MACHINE_REPOSITORIES = 200
const IDLE_STOP_MINUTES = 10
/** From small to large. It begins with the middle one, where the plan has it: enough for repositories of up to some 8,000 files (docs/cloud/code-graph.md, "Memory and time"). */
const SIZES = ['small', 'medium', 'large'] as const satisfies readonly ResourceClassName[]

export type CodeIndexMachineDeps = Pick<AgentWorkspaceDeps, 'config' | 'quota' | 'auditSink' | 'now' | 'line' | 'machines' | 'capacityRejected' | 'requestStop'> & { provider: string }

/** `kept_out`: a rule of the organisation keeps the repository out of our cloud (MCH-10). `no_room`: every place is taken now. `kick`: machines to look after once the transaction is over. */
export type CodeIndexPlace = { workspaceId: string; isAwake: boolean; kick: string[] } | { refused: 'kept_out' | 'no_room'; kick: string[] }

/**
 * The locks of the organisation's machines and then the one of its limits: whoever starts a machine takes them in this order, and would else wait for one who waits
 * for them. True for a machine that was made meanwhile only when nobody has it.
 */
async function lockMachines(tx: OrgTx): Promise<(workspaceId: string) => Promise<boolean>> {
  const locked = new Set<string>()
  for (const { id } of await codeIndexMachines(tx)) {
    await lockWorkspace(tx, id)
    locked.add(id)
  }
  await lockOrgLimits(tx)
  return async (id) => locked.has(id) || (await tryLockWorkspace(tx, id))
}

/** The machine that reads this repository, awake or asked to be: the one that has it, else one with room, else a new one. */
export async function codeIndexPlace(deps: CodeIndexMachineDeps, tx: OrgTx, repositoryId: string): Promise<CodeIndexPlace> {
  const kick: string[] = []
  const ownerUserId = await firstOwner(tx)
  // Removed at this moment: the next look finds the owner who is there then
  if (!(await lockMembership(tx, ownerUserId))) return { refused: 'no_room', kick }
  const isMine = await lockMachines(tx)
  try {
    await deps.machines?.mayRepositoriesLieInCloud(tx, [repositoryId])
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return { refused: 'kept_out', kick }
    throw error
  }
  const machines = await tx.named('runners.code_index_machines')<{ id: string; isOld: boolean; has: boolean; held: number }>`
    select w.id, w.state = 'failed' or not exists (select 1 from memberships m where m.org_id = w.org_id and m.user_id = w.owner_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)}) as "isOld",
      exists (select 1 from workspace_repositories r where r.org_id = w.org_id and r.workspace_id = w.id and r.repository_id = ${repositoryId}) as has,
      (select count(*)::int from workspace_repositories r where r.org_id = w.org_id and r.workspace_id = w.id) as held
    from workspaces w where w.org_id = ${tx.orgId} and w.kind = 'code_index' and w.desired_state <> 'deleted' and w.state <> 'deleted' order by w.created_at, w.id`
  const usable: typeof machines = []
  for (const machine of machines) {
    if (!(await isMine(machine.id))) return { refused: 'no_room', kick }
    if (!machine.isOld) usable.push(machine)
    else if (await retireCodeIndexMachine(deps, tx, machine.id, 'code_index_renewed')) kick.push(machine.id)
  }
  const found = usable.find((m) => m.has) ?? usable.find((m) => m.held < CODE_INDEX_MACHINE_REPOSITORIES)
  if (!found) {
    if (!(await hasRoom(deps, tx, null))) return { refused: 'no_room', kick }
    const id = await create(deps, tx, ownerUserId, repositoryId)
    return { workspaceId: id, isAwake: false, kick: [...kick, id] }
  }
  const ws = (await getWorkspace(tx, found.id, { forUpdate: true }))!
  if (!found.has) {
    await lockRepositoryRows(tx, ws.id)
    await insertRepository(tx, ws.id, repositoryId, readingPosition(found.held), true)
  }
  return { workspaceId: ws.id, isAwake: ws.desiredState === 'running', kick }
}

/** Whether one more machine may run for this work now; `except`: the one that is to start. */
export async function hasRoom(deps: CodeIndexMachineDeps, tx: OrgTx, except: string | null): Promise<boolean> {
  await deps.quota.beforeLine(tx, { resourceClass: await firstSize(deps, tx) })
  if (deps.line.isOn(tx.orgId) ? !(await deps.line.hasRoom(tx)) : !(await deps.quota.mayRun(tx, except))) return false
  const max = await deps.quota.runningMax(tx)
  const running = await countRunning(tx, except)
  if (max !== null && max > 1 && running > 0 && running + 1 >= max) return false
  try {
    await checkCapacity(tx, deps.config.maxRunningRunners, deps.capacityRejected)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'capacity_full') return false
    throw error
  }
  return true
}

const firstSize = async (deps: CodeIndexMachineDeps, tx: OrgTx): Promise<(typeof SIZES)[number]> => {
  const has = await deps.quota.classes(tx)
  return has.includes('medium') ? 'medium' : (SIZES.find((size) => has.includes(size)) ?? 'medium')
}

async function create(deps: CodeIndexMachineDeps, tx: OrgTx, ownerUserId: string, repositoryId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(deps.now())
  const resourceClass = await firstSize(deps, tx)
  await insertWorkspace(tx, {
    id, name: 'Code index', ownerUserId, kind: 'code_index', specProjectId: null, resourceClass, idleStopMinutes: IDLE_STOP_MINUTES, timeZone: 'UTC', provider: deps.provider,
    repositoryIds: [], ownerAccess: false, desiredReason: 'created', at, initiallyStopped: false,
  })
  await insertRepository(tx, id, repositoryId, 0, true)
  await insertEvent(tx, id, null, 'pending', 'created', CODE_INDEX_MACHINE_ACTOR, at)
  await deps.auditSink.record(
    {
      action: 'workspace.created', orgId: tx.orgId, actor: CODE_INDEX_MACHINE_ACTOR, target: { type: 'workspace', id }, outcome: 'success',
      details: { kind: 'code_index', resource_class: resourceClass, repositories: 1, idle_stop_minutes: IDLE_STOP_MINUTES },
    },
    tx,
  )
  return id
}

/**
 * A file of a large repository did not fit into its memory: it gets the next size that the plan has, keeps its disk, and starts again; what it was making is asked anew.
 * False: there is no larger one. Call `kick` after the commit.
 */
export async function enlargeCodeIndexMachine(deps: CodeIndexMachineDeps, tx: OrgTx, workspaceId: string): Promise<boolean> {
  await lockWorkspace(tx, workspaceId)
  const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
  if (!ws || ws.kind !== 'code_index' || ws.desiredState === 'deleted') return false
  const running = await activeInstance(tx, ws.id)
  // Another repository asked for it a moment ago: the one that did not fit was still the smaller one
  if (running && running.resourceClass !== ws.resourceClass) return true
  const has = await deps.quota.classes(tx)
  const larger = SIZES.slice(SIZES.indexOf(ws.resourceClass as (typeof SIZES)[number]) + 1).find((size) => has.includes(size))
  if (!larger) return false
  await updateWorkspace(tx, ws.id, { resourceClass: larger })
  await deps.auditSink.record(
    { action: 'workspace.updated', orgId: tx.orgId, actor: CODE_INDEX_MACHINE_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { fields: ['resource_class'], resource_class: larger, was: ws.resourceClass } },
    tx,
  )
  await deps.requestStop(tx, ws, 'idle')
  return true
}

/** Deletes it with everything it had; false when it goes already. Call `kick` after the commit. */
export const retireCodeIndexMachine = (deps: Pick<AgentWorkspaceDeps, 'auditSink' | 'now'>, tx: OrgTx, workspaceId: string, reason: 'code_index_renewed' | 'code_index_off' | 'code_index_unused'): Promise<boolean> =>
  retire(tx, deps, workspaceId, new Date(deps.now()), { reason, source: 'retention', actor: CODE_INDEX_MACHINE_ACTOR, requestId: null })

/** The machines of the organisation that are not going. */
export const codeIndexMachines = (tx: OrgTx): Promise<Array<{ id: string }>> => tx.named('runners.code_index_machines_all')<{ id: string }>`
  select id from workspaces where org_id = ${tx.orgId} and kind = 'code_index' and desired_state <> 'deleted' and state <> 'deleted' order by created_at, id`

/** A repository is not indexed any more: its clone goes, and with the last one the machine. Answers the machines to `kick` after the commit. */
export async function leaveCodeIndexMachine(deps: CodeIndexMachineDeps, tx: OrgTx, repositoryId: string): Promise<string[]> {
  const isMine = await lockMachines(tx)
  const kick: string[] = []
  for (const { id } of await codeIndexMachines(tx)) {
    if (!(await isMine(id))) await lockWorkspace(tx, id)
    await lockRepositoryRows(tx, id)
    const { count = 0 } = await tx.named('runners.code_index_repository_delete')`delete from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${id} and repository_id = ${repositoryId}`
    if (count === 0) continue
    const [left] = await tx.named('runners.code_index_repositories_left')`select 1 from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${id} limit 1`
    if (!left && (await retireCodeIndexMachine(deps, tx, id, 'code_index_unused'))) kick.push(id)
  }
  return kick
}

/** Nothing is to be done: where the plan counts what runs, the machine gives its place back at once and does not wait for its ten minutes. */
export async function restCodeIndexMachine(deps: CodeIndexMachineDeps, tx: OrgTx, workspaceId: string): Promise<boolean> {
  if ((await deps.quota.runningMax(tx, { lock: false })) === null) return false
  await lockWorkspace(tx, workspaceId)
  const ws: WorkspaceRow | null = await getWorkspace(tx, workspaceId, { forUpdate: true })
  if (!ws || ws.kind !== 'code_index' || !(await deps.requestStop(tx, ws, 'idle'))) return false
  await deps.auditSink.record(
    { action: 'workspace.stopped', orgId: tx.orgId, actor: CODE_INDEX_MACHINE_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'idle', from_state: ws.state } },
    tx,
  )
  return true
}

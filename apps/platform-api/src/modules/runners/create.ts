/**
 * Making a workspace of a person (PLT-07 step 9), in the caller's transaction: the route `workspaces.create`, and a door that
 * starts a thread for a repository that no workspace of the person holds (DOR-1). Both pass the same checks, in the same order:
 * the membership (held until commit), the repositories, the suspension, the organisation's creates in an hour, the quotas of the
 * plan, and the room on the machines. The caller calls `kick` after its commit.
 */
import type { OrgTx } from '@nexgile/db'
import type { MachineSystem, ResourceClassName } from '@nexgile/platform-client'
import { mustNotBeHalted } from '../../authz/halted.ts'
import type { AuditActorType } from '../../audit/sink.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { CODE_UPLOADS_FLAG } from '../../specs/code-imports/service.ts'
import { uploadsFor } from '../../specs/code-imports/workspaces.ts'
import { lockMembership } from './access.ts'
import { checkCapacity } from './capacity.ts'
import { noCardInCloud, tokenCreatorLeftConflict } from './errors.ts'
import { plainRequest } from './line/line.ts'
import { OWN_MACHINES_PROVIDER } from './providers/own-machines.ts'
import { getWorkspace, insertEvent, insertWorkspace, lockOrgLimits, PERSONAL_CREATED, personalWorkspaceId, repositoriesOf, type WorkspaceRow } from './store.ts'
import { mayHaveSize } from '../rule-sets/hold.ts'

/**
 * Workspaces one organisation may create in an hour (OPS-13's bound: 20 an hour or stricter), counted after
 * authorization from all its members, on top of each person's 10 an hour.
 */
export const WORKSPACE_CREATES_PER_ORG_HOUR = 20
const WORKSPACE_CREATES_WITHOUT_LIMIT = 500

/** Who asks, for the audit rows and the line. */
export interface WorkspaceAsker {
  /** The person who owns what is made. */
  userId: string
  audit: { type: Extract<AuditActorType, 'user' | 'api_token'>; id: string }
  /** A service token: when its creator left, the answer says so. */
  isServiceToken: boolean
  requestId: string | null
  ip: string | null
  userAgent: string | null
}

export interface NewWorkspace {
  /** A person's own, without a repository, stopped. */
  personal: boolean
  name: string
  repositoryIds: readonly string[]
  resourceClass: ResourceClassName
  idleStopMinutes: number
  timeZone: string
  /** MCH-9, MCH-10. Without either the rules of the organisation's pools say where, else our cloud, or its machines where the installation has no cloud. */
  runsOn?: 'cloud' | 'own_machines' | undefined
  poolId?: string | undefined
  /** MCH-11: Linux when nothing is said. */
  system?: MachineSystem | undefined
  /** MCH-4, "Start fresh": the workspace of whose settings it is made, for the audit log. */
  freshFrom?: string
}

const auditOf = (asker: WorkspaceAsker, orgId: string, workspaceId: string) => ({
  orgId, actor: asker.audit, target: { type: 'workspace', id: workspaceId }, outcome: 'success' as const, requestId: asker.requestId, ip: asker.ip, userAgent: asker.userAgent,
})

/** TIM-4: the start of a workspace that waits in line while all are busy. True: it starts now, with its audit row. */
export async function askInLine(deps: Pick<AppDeps, 'runners'>, tx: OrgTx, asker: WorkspaceAsker, ws: WorkspaceRow): Promise<boolean> {
  const { requestId, ip, userAgent } = asker
  const answer = await deps.runners.line.ask(tx, ws, { ...plainRequest(ws, 'api_start', asker.audit), userId: asker.userId, from: { requestId, ip, userAgent } })
  return answer.state === 'started' && answer.isNew
}

/** As many as the organisation may have, when its plan gives it more than the hour's number for every other one. */
async function createLimit(deps: Pick<AppDeps, 'usage' | 'rateLimitStore' | 'metrics' | 'now' | 'runners'>, tx: OrgTx): Promise<void> {
  const most = (await deps.usage.quotas.planOf(tx)).limits['workspaces.max']
  const given = most === null ? WORKSPACE_CREATES_WITHOUT_LIMIT : most > deps.runners.config.maxWorkspaces ? most : 0
  const quota = await deps.rateLimitStore.hit(`workspaces.create:${tx.orgId}`, Math.max(WORKSPACE_CREATES_PER_ORG_HOUR, given), 3600)
  if (quota.allowed) return
  const retryAfter = Math.max(1, Math.ceil((quota.resetAt - deps.now()) / 1000))
  deps.metrics.rateLimitRefusals.inc({ route: 'workspaces.create' })
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
}

/** The id of the workspace: a new one, or with `personal` the one that the person has. */
export async function createWorkspace(deps: AppDeps, tx: OrgTx, asker: WorkspaceAsker, input: NewWorkspace): Promise<{ id: string; isNew: boolean }> {
  const runners = deps.runners
  const { personal, system = 'linux' } = input
  if (!personal && (input.runsOn === 'cloud' || !deps.ownMachines.isOn(tx.orgId))) runners.require()
  // The creator's membership, held until commit: a removal in progress finishes first (access.ts). A service
  // token whose creator left (PLT-14) would make a workspace owned by a non-member: 409, saying so.
  const who = await lockMembership(tx, asker.userId)
  if (!who) throw asker.isServiceToken ? tokenCreatorLeftConflict() : new ApiError('not_found')
  const found = new Map((await repositoriesOf(tx, [...input.repositoryIds], { hosts: true })).map((r) => [r.id, r]))
  // RPO-17: uploaded code, for a person who may edit in its project
  const others = input.repositoryIds.filter((rid) => !found.has(rid.toLowerCase()))
  if (deps.flags.isEnabled(CODE_UPLOADS_FLAG, { orgId: tx.orgId })) for (const u of await uploadsFor(tx, asker.userId, others)) found.set(u.repositoryId, { id: u.repositoryId, removed: false })
  // Another organisation's repository answers like an unknown one: 404, naming nothing. So does an imported
  // database (DBR-1.2), which only a project's agents read, and an upload that the person may not take.
  if (input.repositoryIds.some((rid) => !found.has(rid.toLowerCase()))) throw new ApiError('not_found', 'A repository of this workspace was not found.')
  // CTL-5: nor does it answer otherwise for one that they may not read at the Git host. A caller asks the host before (`rights.beforeWork`)
  if (await deps.rights.isUnread(tx, asker.userId, input.repositoryIds, input.freshFrom ?? null)) throw new ApiError('not_found', 'A repository of this workspace was not found.')
  const removed = input.repositoryIds.find((rid) => found.get(rid.toLowerCase())?.removed)
  if (removed) throw new ApiError('conflict', 'A repository of this workspace is no longer reachable.', { details: { reason: 'repository_removed', repositoryId: removed } })
  await mayHaveSize(tx, input.resourceClass, { repositoryIds: input.repositoryIds, people: [asker.userId] })
  await lockOrgLimits(tx)
  const { placement } = deps.ownMachines
  // MCH-10: where it goes, by what was chosen and by the rules of the pools. A personal one is made without a machine, and its first start asks the rules.
  const work = { repositoryIds: input.repositoryIds.map((r) => r.toLowerCase()), userId: asker.userId.toLowerCase(), system }
  // The size `gpu` goes to our cloud only where that has a card for the organisation; else to where the organisation has its own
  const isInCloud = runners.provider !== null && (input.resourceClass !== 'gpu' || (await deps.ownMachines.cloudFor(tx))?.card != null)
  const to = personal ? ({ kind: 'cloud' } as const) : await placement.destination(tx, work, input, isInCloud)
  // A suspension that committed since the route's authorization (it takes this lock first, OPS-13).
  await mustNotBeHalted(tx)
  if (personal) {
    const existing = await personalWorkspaceId(tx, asker.userId)
    if (existing) return { id: existing, isNew: false }
  } else {
    // A person's own workspace is made once, by the first chat: on the morning a company begins, by everybody at once.
    await createLimit(deps, tx)
  }
  const { line } = runners
  // TIM-4: while all are busy a new workspace waits in line for its first start
  const waitsInLine = async (isElsewhere: boolean) => !personal && line.isOn(tx.orgId) && !(await line.hasRoom(tx, { isElsewhere }))
  // MCH-9: the machine with the most room; what the plan allows is said before what the machines do, and the limits of our cloud do not count for it
  const taken = to.kind === 'cloud' ? 'cloud' : await placement.take(tx, to, { userId: asker.userId, isAdmin: memberAllows(who, 'machine.manage'), size: input.resourceClass, system })
  if (taken === 'cloud' && !personal) runners.require()
  const isElsewhere = taken !== 'cloud'
  if (!isElsewhere && input.resourceClass === 'gpu' && !runners.cardOfCloud(tx.orgId)) throw noCardInCloud()
  const pool = isElsewhere && to.kind === 'pool' ? to.pool : null
  const waitsForMachine = isElsewhere && 'waits' in taken
  // A personal workspace starts through the normal start checks on first use.
  const starts = !personal && !waitsForMachine && !(await waitsInLine(isElsewhere))
  await runners.quota.beforeCreate(tx, input.resourceClass, starts, isElsewhere)
  if (isElsewhere && 'refused' in taken) throw taken.refused
  // One of a pool gets its machine when it starts: until then any of them may take it
  const machine = isElsewhere && 'machine' in taken && (starts || !pool) ? taken.machine : null
  if (starts && !machine) await checkCapacity(tx, runners.config.maxRunningRunners, deps.metrics.capacityRejected)
  const at = new Date(deps.now())
  const reason = personal ? PERSONAL_CREATED : 'created'
  const id = Bun.randomUUIDv7()
  await insertWorkspace(tx, {
    id,
    name: input.name,
    ownerUserId: asker.userId,
    kind: 'interactive',
    specProjectId: null,
    resourceClass: input.resourceClass,
    system,
    idleStopMinutes: input.idleStopMinutes,
    timeZone: input.timeZone,
    provider: isElsewhere ? OWN_MACHINES_PROVIDER : (runners.provider?.name ?? 'unassigned'),
    ownMachineId: machine?.id ?? null,
    ownMachinePoolId: machine ? machine.poolId : (pool?.id ?? null),
    initiallyStopped: !starts,
    repositoryIds: input.repositoryIds.map((r) => r.toLowerCase()),
    ownerAccess: true,
    desiredReason: reason,
    at,
  })
  await insertEvent(tx, id, null, starts ? 'pending' : 'stopped', reason, { type: 'user', id: asker.userId }, at)
  await deps.auditSink.record(
    { ...auditOf(asker, tx.orgId, id), action: 'workspace.created', details: { kind: 'interactive', resource_class: input.resourceClass, repositories: input.repositoryIds.length, idle_stop_minutes: input.idleStopMinutes, ...(machine ? { machine_id: machine.id } : {}), ...(pool ? { pool_id: pool.id } : {}), ...(system === 'linux' ? {} : { system }), ...(input.freshFrom ? { fresh_from: input.freshFrom } : {}) } },
    tx,
  )
  if (!personal && (line.isOn(tx.orgId) || waitsForMachine)) await askInLine(deps, tx, asker, (await getWorkspace(tx, id))!)
  return { id, isNew: true }
}

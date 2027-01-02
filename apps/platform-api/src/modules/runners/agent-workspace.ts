/**
 * Project agent workspaces (PLT-07 step 1, for SAG-01): `kind = 'specs_agent'`, made only through these functions
 * (no public route), owned by the spec project's owner so its AI connection is the one that owner set up (WEB-06).
 * Nobody gets `workspace.connect` on it, not even the owner (access.ts): platform services reach it through PLT-15's
 * `callRunner`. It has no access list, idle-stops like any workspace, counts toward `workspaces.max`, and is left out
 * of the workspace list except for organisation owners and admins asking for `?kind=specs_agent` (they may stop or
 * delete it with `workspace.manage`).
 *
 * A project agent workspace follows its spec project's connected repositories: SAG-01 calls
 * `setAgentWorkspaceRepositories` before a job or chat turn when they differ (a repository connected or disconnected
 * after the workspace was made). Its runner notices the new list at its next heartbeat (`repositoriesVersion`,
 * RUN-03), or at once when a job's checkout names a repository it does not have yet.
 *
 * The functions are on `deps.runners` (`createAgentWorkspace`, `createStudioWorkspace`, `transferAgentWorkspace`,
 * `setAgentWorkspaceRepositories`).
 *
 * STU-3: Studio's assistant works for the whole organisation in one workspace, `kind = 'studio_agent'`: no spec project and
 * no repository, owned by an owner of the organisation. `createStudioWorkspace` makes it with the first message, and gives
 * it to another owner when the one it had has left.
 *
 * PRQ-1, SCN-2: the automatic review of pull requests and the searches of repositories have workspaces of their own, made from the parts here (reading-workspace.ts).
 *
 * BRN-4: when the organisation turned on "Agents read only repositories the person can open on the Git host", a person
 * who may read only some of the project's repositories gets a second agent workspace of the project, made by
 * `createAgentWorkspace` with an `accessKey` (`workspaces.spec_access_key`, the SHA-256 of the sorted repository ids it
 * holds, modules/repository-rights/person-access.ts): it holds only those repositories, and everyone who may read the same ones shares
 * it. It is never `spec_projects.agent_workspace_id` and never follows the project's repositories (another set is
 * another key). `retireAccessWorkspaces` deletes them when the setting is turned off.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { IDLE_STOP_MINUTES_DEFAULT, IdleStopMinutes, isAgentWorkspace, PLAIN_RESOURCE_CLASS_NAMES, PROJECT_REPOSITORIES_MAX, TimeZone, WORKSPACE_REPOSITORIES_MAX, WorkspaceName, type ResourceClassName, type WorkspaceKind } from '@nexgile/platform-client'
import { mustNotBeHalted } from '../../authz/halted.ts'
import { z } from 'zod'
import type { AuditSink } from '../../audit/sink.ts'
import { isOwnerRow } from '../../authz/own-roles.ts'
import { hasAccount } from '../identity/has-account.ts'
import type { RunnerQuota } from './quota.ts'
import type { RunnersConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Counter } from '../../observability/metrics.ts'
import { lockMembership } from './access.ts'
import { checkCapacity } from './capacity.ts'
import { quotaExceeded, runnerProviderNotConfigured, workspaceDeletedConflict } from './errors.ts'
import type { StopReason } from './index.ts'
import type { Line } from './line/line.ts'
import type { MachineRunners } from './machines.ts'
import type { RunnerProvider } from './provider.ts'
import { OWN_MACHINES_PROVIDER } from './providers/own-machines.ts'
import { countRunning, countWorkspaces, getWorkspace, insertEvent, insertWorkspace, lockOrgLimits, lockRepositoryRows, lockWorkspace, repositoriesOf, setDesiredState, type WorkspaceRow } from './store.ts'
import { createWorkspaceDeletionRequest, type DeletionSource } from '../../privacy/requests.ts'

/** The actor of these functions' audit rows and events. */
export const AGENT_WORKSPACE_ACTOR = { type: 'system' as const, id: 'runners.agent_workspace' }

/** The name of a project agent workspace unless SAG-01 gives one. */
export const AGENT_WORKSPACE_DEFAULT_NAME = 'Project agent'
/** STU-3: the name of the workspace in which Studio's assistant works. */
export const STUDIO_WORKSPACE_NAME = 'Studio assistant'
/** BRN-4: the name of an agent workspace that holds only the repositories some people may read. */
export const AGENT_ACCESS_WORKSPACE_NAME = 'Project agent (limited repositories)'

const Uuid = z.uuid()

export const AgentWorkspaceInput = z.strictObject({
  orgId: Uuid,
  /** The spec project's owner: a member of the organisation. */
  ownerUserId: Uuid,
  specProjectId: Uuid,
  /** 0 to 5 repositories of the organisation (a spec project may have none yet). */
  repositoryIds: z
    .array(Uuid)
    .max(WORKSPACE_REPOSITORIES_MAX)
    .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, { message: 'must not repeat a repository' }),
  /** RPO-5.1: the spec project's other repositories, which the runner clones when a chat or a job opens one. */
  readingRepositoryIds: z
    .array(Uuid)
    .max(PROJECT_REPOSITORIES_MAX)
    .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, { message: 'must not repeat a repository' })
    .optional(),
  name: WorkspaceName.optional(),
  /** BRN-4: a workspace for the people who may read exactly `repositoryIds` (person-access.ts `accessKeyOf`). */
  accessKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).optional(),
  timeZone: TimeZone.optional(),
  idleStopMinutes: IdleStopMinutes.optional(),
})
export type AgentWorkspaceInput = z.input<typeof AgentWorkspaceInput>

export interface AgentWorkspaceDeps {
  db: Db
  config: RunnersConfig
  /** The limits of create (quota.ts). */
  quota: RunnerQuota
  provider: RunnerProvider | null
  auditSink: AuditSink
  now: () => number
  /** Ask the workspace to stop in the caller's transaction (RunnerServices.requestStop). */
  requestStop(tx: OrgTx, ws: WorkspaceRow, reason: StopReason): Promise<boolean>
  /** Queue the reconcile after the change commits (RunnerServices.kick). */
  kick(orgId: string, workspaceId: string): Promise<void>
  /** TIM-4: while others wait for a workspace, a new one is made without a machine, and its first work asks for one. */
  line: Pick<Line, 'isOn' | 'hasRoom'>
  /** MCH-10: the workspaces that a rule keeps out of our cloud. */
  machines: MachineRunners | null
  /** `capacity_rejected_total` (OPS-13). */
  capacityRejected?: Pick<Counter, 'inc'>
}

export const ownerNotMember = () => new ApiError('conflict', "The spec project's owner is not a member of the organisation.", { details: { reason: 'owner_not_member' } })

/** 503 where nothing runs an agent's workspace: neither our cloud nor machines of the organisation. */
export function requirePlace(deps: Pick<AgentWorkspaceDeps, 'provider' | 'machines'>, orgId: string): void {
  if (!deps.provider && !deps.machines?.isOnlyPlace(orgId)) throw runnerProviderNotConfigured()
}

function parse(input: AgentWorkspaceInput) {
  const parsed = AgentWorkspaceInput.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new TypeError(`createAgentWorkspace: ${issue ? `${issue.path.join('.') || '(input)'}: ${issue.message}` : 'invalid input'}`)
  }
  return parsed.data
}

/**
 * Create the project agent workspace of a spec project, or return the one it already has (a retry, or two calls at
 * once: the organisation's limit lock orders them). Repositories as for `POST …/workspaces` (404 for one the
 * organisation does not have, 409 `repository_removed`); 402 at the workspace or concurrent-runner limit; 409
 * `owner_not_member` when the owner is not a member; 503 where nothing can run it. It starts like any new workspace.
 */
export async function createAgentWorkspace(deps: AgentWorkspaceDeps, input: AgentWorkspaceInput): Promise<WorkspaceRow> {
  const v = parse(input)
  requirePlace(deps, v.orgId)
  const repositoryIds = v.repositoryIds.map((r) => r.toLowerCase())
  const readingIds = (v.readingRepositoryIds ?? []).map((r) => r.toLowerCase()).filter((id) => !repositoryIds.includes(id))
  const allIds = [...repositoryIds, ...readingIds]
  const { ws, created } = await deps.db.withOrg(
    v.orgId,
    async (tx) => {
      if (!(await lockMembership(tx, v.ownerUserId))) throw ownerNotMember()
      await lockOrgLimits(tx)
      const accessKey = v.accessKey ?? null
      const existing = await tx.named('runners.agent_workspace_existing')<{ id: string }>`
        select id from workspaces where org_id = ${tx.orgId} and kind = 'specs_agent' and spec_project_id = ${v.specProjectId}
          and spec_access_key is not distinct from ${accessKey}::text
          and desired_state <> 'deleted' and state <> 'deleted'
        order by created_at limit 1`
      if (existing[0]) return { ws: (await getWorkspace(tx, existing[0].id)) as WorkspaceRow, created: false }
      const found = new Map((await repositoriesOf(tx, allIds)).map((r) => [r.id, r]))
      if (allIds.some((rid) => !found.has(rid))) throw new ApiError('not_found', 'A repository of this workspace was not found.')
      const removed = allIds.find((rid) => found.get(rid)?.removed)
      if (removed) throw new ApiError('conflict', 'A repository of this workspace is no longer reachable.', { details: { reason: 'repository_removed', repositoryId: removed } })
      const id = await insertNew(deps, tx, {
        name: v.name ?? (accessKey ? AGENT_ACCESS_WORKSPACE_NAME : AGENT_WORKSPACE_DEFAULT_NAME),
        ownerUserId: v.ownerUserId,
        kind: 'specs_agent',
        specProjectId: v.specProjectId,
        resourceClass: v.resourceClass ?? 'small',
        idleStopMinutes: v.idleStopMinutes ?? IDLE_STOP_MINUTES_DEFAULT,
        timeZone: v.timeZone ?? 'UTC',
        repositoryIds,
      }, allIds)
      for (const [i, repositoryId] of readingIds.entries()) await insertRepository(tx, id, repositoryId, readingPosition(repositoryIds.length + i), true)
      if (accessKey) await tx.named('runners.agent_workspace_access_key')`update workspaces set spec_access_key = ${accessKey} where id = ${id}`
      return { ws: (await getWorkspace(tx, id)) as WorkspaceRow, created: true }
    },
    { name: 'runners.agent_workspace_create' },
  )
  if (created) await deps.kick(v.orgId, ws.id)
  return ws
}

type NewAgentWorkspace = { kind: Exclude<WorkspaceKind, 'interactive'> } & Pick<Parameters<typeof insertWorkspace>[1], 'name' | 'ownerUserId' | 'specProjectId' | 'resourceClass' | 'idleStopMinutes' | 'timeZone' | 'repositoryIds'>

/** The row of a new agent workspace, which starts at once when there is room. `repositories`: all that it will hold. The caller holds the organisation's limit lock. */
export async function insertNew(deps: AgentWorkspaceDeps, tx: OrgTx, ws: NewAgentWorkspace, repositories: readonly string[]): Promise<string> {
  // An organisation an operator suspended runs nothing (OPS-13; read under the limit lock a suspension takes).
  await mustNotBeHalted(tx)
  // MCH-10: on machines of the organisation it is made without one, and its first work asks for it.
  const place = (await deps.machines?.placeForAgent(tx, repositories)) ?? 'cloud'
  const poolId = place === 'cloud' ? null : place.poolId
  const starts = place === 'cloud' && (!deps.line.isOn(tx.orgId) || (await deps.line.hasRoom(tx)))
  await deps.quota.beforeCreate(tx, ws.resourceClass, starts)
  // A new workspace starts at once: the environment's cap too (OPS-13).
  if (starts) await checkCapacity(tx, deps.config.maxRunningRunners, deps.capacityRejected)
  const id = Bun.randomUUIDv7()
  const at = new Date(deps.now())
  await insertWorkspace(tx, { ...ws, id, provider: poolId ? OWN_MACHINES_PROVIDER : place === 'cloud' ? deps.provider!.name : 'unassigned', ownMachinePoolId: poolId, ownerAccess: false, desiredReason: 'created', at, initiallyStopped: !starts })
  await insertEvent(tx, id, null, starts ? 'pending' : 'stopped', 'created', AGENT_WORKSPACE_ACTOR, at)
  await deps.auditSink.record(
    {
      action: 'workspace.created',
      orgId: tx.orgId,
      actor: AGENT_WORKSPACE_ACTOR,
      target: { type: 'workspace', id },
      outcome: 'success',
      details: { kind: ws.kind, resource_class: ws.resourceClass, repositories: repositories.length, idle_stop_minutes: ws.idleStopMinutes, ...(poolId ? { pool_id: poolId } : {}) },
    },
    tx,
  )
  return id
}

/** The owner of the organisation who has been one of its members for the longest time. Every organisation has an owner. */
export async function firstOwner(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('runners.studio_workspace_owner')<{ userId: string }>`
    select m.user_id as "userId" from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} and ${hasAccount(tx, tx.fragment`m.user_id`)} order by m.created_at, m.user_id limit 1`
  if (!row) throw ownerNotMember()
  return row.userId
}

/**
 * STU-3: the workspace in which Studio's assistant works for this organisation. It is made with the first message, and every
 * later call returns it (two calls at once too: the organisation's limit lock orders them). When its owner has left the
 * organisation, another owner gets it. Refuses like `createAgentWorkspace`.
 */
export async function createStudioWorkspace(deps: AgentWorkspaceDeps, orgId: string): Promise<WorkspaceRow> {
  if (!Uuid.safeParse(orgId).success) throw new TypeError('createStudioWorkspace: orgId must be a UUID')
  requirePlace(deps, orgId)
  const { ws, created, ownerLeft } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const ownerUserId = await firstOwner(tx)
      if (!(await lockMembership(tx, ownerUserId))) throw ownerNotMember()
      await lockOrgLimits(tx)
      const [existing] = await tx.named('runners.studio_workspace_existing')<{ id: string; ownerLeft: boolean }>`
        select w.id, not exists (select 1 from memberships m where m.org_id = w.org_id and m.user_id = w.owner_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)}) as "ownerLeft"
        from workspaces w where w.org_id = ${tx.orgId} and w.kind = 'studio_agent' and w.desired_state <> 'deleted' and w.state <> 'deleted'
        order by w.created_at limit 1`
      if (existing) return { ws: (await getWorkspace(tx, existing.id)) as WorkspaceRow, created: false, ownerLeft: existing.ownerLeft ? ownerUserId : null }
      const id = await insertNew(deps, tx, {
        name: STUDIO_WORKSPACE_NAME, ownerUserId, kind: 'studio_agent', specProjectId: null, resourceClass: 'small', idleStopMinutes: IDLE_STOP_MINUTES_DEFAULT, timeZone: 'UTC', repositoryIds: [],
      }, [])
      return { ws: (await getWorkspace(tx, id)) as WorkspaceRow, created: true, ownerLeft: null }
    },
    { name: 'runners.studio_workspace_create' },
  )
  if (ownerLeft) return transferAgentWorkspace(deps, orgId, ws.id, ownerLeft)
  if (created) await deps.kick(orgId, ws.id)
  return ws
}

/**
 * Give a project agent workspace the spec project's new owner (SAG-01 calls it when the project's owner changes).
 * The runner is stopped first (reason `owner_changed`), so the next job starts it with the new owner's AI
 * connection; writes `workspace.owner_changed`. The same owner again changes nothing. 404 for a workspace the
 * organisation does not have, 409 for an interactive or deleted one or a new owner who is not a member. The workspace of
 * Studio's assistant changes its owner in the same way.
 */
export async function transferAgentWorkspace(deps: AgentWorkspaceDeps, orgId: string, workspaceId: string, newOwnerUserId: string): Promise<WorkspaceRow> {
  for (const [name, value] of [
    ['orgId', orgId],
    ['workspaceId', workspaceId],
    ['newOwnerUserId', newOwnerUserId],
  ] as const) {
    if (!Uuid.safeParse(value).success) throw new TypeError(`transferAgentWorkspace: ${name} must be a UUID`)
  }
  const { ws, changed } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      // The new owner's membership first, then the workspace (the order of a member removal, access.ts).
      const newOwnerRole = await lockMembership(tx, newOwnerUserId)
      await lockWorkspace(tx, workspaceId)
      const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
      if (!ws || ws.state === 'deleted') throw new ApiError('not_found')
      if (!isAgentWorkspace(ws.kind)) throw new ApiError('conflict', 'Only a project agent workspace changes owner with its spec project.', { details: { reason: 'not_specs_agent' } })
      if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw workspaceDeletedConflict()
      if (ws.ownerUserId === newOwnerUserId.toLowerCase()) return { ws, changed: false }
      if (!newOwnerRole) throw ownerNotMember()
      await tx.named('runners.agent_owner_set')`update workspaces set owner_user_id = ${newOwnerUserId} where id = ${ws.id}`
      const base = { orgId: tx.orgId, actor: AGENT_WORKSPACE_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success' as const }
      if (await deps.requestStop(tx, ws, 'owner_changed')) {
        await deps.auditSink.record({ ...base, action: 'workspace.stopped', details: { reason: 'owner_changed', from_state: ws.state } }, tx)
      }
      await deps.auditSink.record({ ...base, action: 'workspace.owner_changed', details: { from_user_id: ws.ownerUserId, to_user_id: newOwnerUserId, ...(ws.specProjectId && { spec_project_id: ws.specProjectId }) } }, tx)
      return { ws: (await getWorkspace(tx, ws.id)) as WorkspaceRow, changed: true }
    },
    { name: 'runners.agent_workspace_transfer' },
  )
  if (changed) await deps.kick(orgId, ws.id)
  return ws
}

const RepositoryIds = AgentWorkspaceInput.shape.repositoryIds
const ReadingIds = AgentWorkspaceInput.shape.readingRepositoryIds.unwrap()

/** `workspace_repositories.position` ends at 99: the repositories opened on demand after it share it (their name orders them). */
export const readingPosition = (position: number) => Math.min(position, 99)

export async function insertRepository(tx: OrgTx, workspaceId: string, repositoryId: string, position: number, reading: boolean): Promise<void> {
  await tx.named('runners.repository_insert')`
    insert into workspace_repositories (workspace_id, org_id, repository_id, position, reading) values (${workspaceId}, ${tx.orgId}, ${repositoryId}, ${position}, ${reading})`
}

/** What `setAgentWorkspaceRepositories` changed (repository ids, lower-case). */
export interface AgentWorkspaceRepositoriesChange {
  added: string[]
  removed: string[]
  /** MCH-10: a rule does not let these repositories be where the workspace lies. It is deleted, and `createAgentWorkspace` makes one in the right place. */
  isGone?: true
}

/**
 * Make a project agent workspace's repositories `repositoryIds` (the spec project's main ones, at most 5), in that
 * order, and `readingIds` those it opens on demand (RPO-5.1): rows of repositories no longer listed are deleted (with
 * their code index state), new ones added, positions renumbered, and one that changed its kind changed. The same sets again changes nothing and writes nothing. A running runner is not stopped: its next
 * heartbeat answer carries the new `repositoriesVersion`, and it clones what is new (RUN-03). Writes
 * `workspace.repositories_changed`. 404 for a workspace the organisation does not have or a repository it does not
 * have, 409 `repository_removed` for a removed one, `not_specs_agent` for an interactive workspace, and the deleted
 * workspace conflict.
 */
export async function setAgentWorkspaceRepositories(deps: AgentWorkspaceDeps, orgId: string, workspaceId: string, repositoryIds: readonly string[], readingIds: readonly string[] = []): Promise<AgentWorkspaceRepositoriesChange> {
  for (const [name, value] of [
    ['orgId', orgId],
    ['workspaceId', workspaceId],
  ] as const) {
    if (!Uuid.safeParse(value).success) throw new TypeError(`setAgentWorkspaceRepositories: ${name} must be a UUID`)
  }
  const parsed = RepositoryIds.safeParse([...repositoryIds])
  if (!parsed.success) throw new TypeError(`setAgentWorkspaceRepositories: repositoryIds: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  const parsedReading = ReadingIds.safeParse([...readingIds])
  if (!parsedReading.success) throw new TypeError(`setAgentWorkspaceRepositories: readingIds: ${parsedReading.error.issues[0]?.message ?? 'invalid'}`)
  const main = parsed.data.map((r) => r.toLowerCase())
  const wanted = [...main, ...parsedReading.data.map((r) => r.toLowerCase()).filter((id) => !main.includes(id))]
  const change = await deps.db.withOrg(
    orgId,
    async (tx): Promise<AgentWorkspaceRepositoriesChange> => {
      await lockWorkspace(tx, workspaceId)
      // After the workspace, in the order of every start: the rules of the pools change under this lock
      if (deps.machines) await lockOrgLimits(tx)
      const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
      if (!ws || ws.state === 'deleted') throw new ApiError('not_found')
      if (ws.kind !== 'specs_agent' || !ws.specProjectId) throw new ApiError('conflict', 'Only a project agent workspace follows its spec project\'s repositories.', { details: { reason: 'not_specs_agent' } })
      if (ws.desiredState === 'deleted' || ws.state === 'deleting') throw workspaceDeletedConflict()
      const current = (
        await tx.named('runners.agent_repositories')<{ repositoryId: string; position: number; reading: boolean }>`
          select repository_id::text as "repositoryId", position, reading from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${ws.id} order by position, repository_id`
      ).map((r) => ({ id: r.repositoryId.toLowerCase(), position: Number(r.position), reading: r.reading }))
      // MCH-10: a repository that runs only on machines of the organisation never comes into a workspace in our cloud. It holds only checkouts, so another one is made
      if (deps.machines && !(await deps.machines.mayHold(tx, ws.id, wanted))) {
        await retire(tx, deps, ws.id, new Date(deps.now()), { reason: 'other_place', source: 'retention', actor: AGENT_WORKSPACE_ACTOR, requestId: null })
        return { added: [], removed: [], isGone: true }
      }
      const had = new Set(current.map((r) => r.id))
      const added = wanted.filter((id) => !had.has(id))
      const removed = current.map((r) => r.id).filter((id) => !wanted.includes(id))
      const moved = current.filter((r) => wanted.includes(r.id) && r.reading === main.includes(r.id))
      if (added.length === 0 && removed.length === 0 && moved.length === 0) return { added, removed }
      const found = new Map((await repositoriesOf(tx, added)).map((r) => [r.id.toLowerCase(), r]))
      if (added.some((rid) => !found.has(rid))) throw new ApiError('not_found', 'A repository of this workspace was not found.')
      const gone = added.find((rid) => found.get(rid)?.removed)
      if (gone) throw new ApiError('conflict', 'A repository of this workspace is no longer reachable.', { details: { reason: 'repository_removed', repositoryId: gone } })
      await lockRepositoryRows(tx, ws.id)
      if (removed.length > 0) {
        await tx.named('runners.agent_repositories_delete')`
          delete from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${ws.id} and repository_id in ${tx.sql(removed)}`
      }
      const rows = new Map(current.map((r) => [r.id, r]))
      for (const [i, repositoryId] of wanted.entries()) {
        const row = rows.get(repositoryId)
        const reading = i >= main.length
        const position = reading ? readingPosition(i) : i
        if (!row) await insertRepository(tx, ws.id, repositoryId, position, reading)
        else if (row.position !== position || row.reading !== reading) {
          await tx.named('runners.agent_repository_position')`
            update workspace_repositories set position = ${position}, reading = ${reading}, reading_state = case when ${reading} then reading_state else null end
            where org_id = ${tx.orgId} and workspace_id = ${ws.id} and repository_id = ${repositoryId}`
        }
      }
      await deps.auditSink.record(
        {
          action: 'workspace.repositories_changed',
          orgId: tx.orgId,
          actor: AGENT_WORKSPACE_ACTOR,
          target: { type: 'workspace', id: ws.id },
          outcome: 'success',
          details: { spec_project_id: ws.specProjectId, added, removed, repositories: wanted.length, ...(wanted.length > main.length ? { on_demand: wanted.length - main.length } : {}) },
        },
        tx,
      )
      return { added, removed }
    },
    { name: 'runners.agent_workspace_repositories' },
  )
  if (change.isGone) await deps.kick(orgId, workspaceId)
  return change
}

/** Deletes one, with `workspace.deleted` in the audit log and its deletion request, due at once: it held only checkouts. False when it goes already. */
export async function retire(tx: OrgTx, deps: Pick<AgentWorkspaceDeps, 'auditSink'>, workspaceId: string, at: Date, how: { reason: string; source: DeletionSource; actor: { type: 'user' | 'system'; id: string }; requestId: string | null }): Promise<boolean> {
  await lockWorkspace(tx, workspaceId)
  const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
  if (!ws || ws.desiredState === 'deleted' || ws.state === 'deleted') return false
  await setDesiredState(tx, ws.id, 'deleted', how.reason)
  // The next work of its project makes a new one
  if (ws.kind === 'specs_agent') await tx.named('runners.agent_workspace_forget')`update spec_projects set agent_workspace_id = null where org_id = ${tx.orgId} and agent_workspace_id = ${ws.id}`
  await deps.auditSink.record(
    { action: 'workspace.deleted', orgId: tx.orgId, actor: how.actor, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { from_state: ws.state, volume_retention_days: 0 }, requestId: how.requestId },
    tx,
  )
  await createWorkspaceDeletionRequest(tx, ws.id, {
    requestedBy: how.actor.type === 'user' ? how.actor.id : null, source: how.source, at, hardDeleteAfter: at, audit: deps.auditSink, who: { actor: how.actor, requestId: how.requestId },
  })
  return true
}

/**
 * BRN-4: delete the organisation's agent workspaces that hold only some people's repositories (`spec_access_key`), when
 * an owner or admin turns "Agents read only repositories the person can open on the Git host" off: the project's own
 * agent workspace serves everyone again. Each writes `workspace.deleted` (the person who turned it off as the actor)
 * and its deletion request, due at once (it held only checkouts). Returns how many were deleted.
 */
export async function retireAccessWorkspaces(deps: AgentWorkspaceDeps, orgId: string, by: { userId: string; requestId?: string | null }): Promise<number> {
  const at = new Date(deps.now())
  const actor = { type: 'user' as const, id: by.userId }
  const retired = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('runners.agent_access_workspaces')<{ id: string }>`
        select id from workspaces where org_id = ${tx.orgId} and kind = 'specs_agent' and spec_access_key is not null
          and desired_state <> 'deleted' and state <> 'deleted' order by created_at`
      const done: string[] = []
      for (const { id } of rows) if (await retire(tx, deps, id, at, { reason: 'person_access_off', source: 'api', actor, requestId: by.requestId ?? null })) done.push(id)
      return done
    },
    { name: 'runners.agent_access_workspaces_retire' },
  )
  for (const id of retired) await deps.kick(orgId, id)
  return retired.length
}

/**
 * Deletes the agent workspaces whose spec project is gone for good, or was archived before `archivedBefore`, so that nobody can bring it back
 * (`specs.purge`, daily; a project with a signature stays stored, its agents never work again). Nothing else leads to them any more, and each
 * holds the project's checkouts, the secrets of its test accounts and one of the workspaces of the plan. Returns how many were deleted.
 */
export async function retireWorkspacesOfGoneProjects(deps: AgentWorkspaceDeps, archivedBefore: Date): Promise<number> {
  const at = new Date(deps.now())
  const left = await deps.db.system(
    'retention.sweep',
    (tx) => tx.named('runners.agent_workspaces_left')<{ id: string; orgId: string }>`
      select w.id, w.org_id as "orgId" from workspaces w
      where w.kind = 'specs_agent' and w.desired_state <> 'deleted' and w.state <> 'deleted'
        and not exists (select 1 from spec_projects p where p.org_id = w.org_id and p.id = w.spec_project_id and (p.archived_at is null or p.archived_at > ${archivedBefore}))
      order by w.org_id, w.created_at`,
    { name: 'runners.agent_workspaces_left' },
  )
  let deleted = 0
  for (const { id, orgId } of left) {
    const isRetired = await deps.db.withOrg(orgId, (tx) => retire(tx, deps, id, at, { reason: 'project_gone', source: 'retention', actor: AGENT_WORKSPACE_ACTOR, requestId: null }), { name: 'runners.agent_workspace_retire' })
    if (!isRetired) continue
    await deps.kick(orgId, id)
    deleted++
  }
  return deleted
}

/**
 * The workspace tables (migration 0011_workspaces.sql): every query of the runners module. Tenant queries take an
 * `OrgTx`; the reconciler's list of workspaces to look at is the one cross-organisation read (`runner.reconcile`).
 *
 * Timestamps come from the module's clock (`deps.now()`), never from the database's `now()`, so tests with a fake
 * clock see transitions, backoff and timeouts at the times they set.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { type CoworkRight, isAgentWorkspace, type MachineKind, type MachineSystem, type OrgRole, placeIn, type ResourceClassName, type WorkspaceAccessLevel, type WorkspaceDesiredState, type WorkspaceKind, type WorkspaceRole, type WorkspaceState } from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { encodeCursor, type Cursor } from '../orgs/store.ts'
import { saidAll } from '../rule-sets/older.ts'
import { hasMachine } from './has-machine.ts'
import { isOwnerPlace, ownerIsThereRow } from './access.ts'
import { assertTransition } from './lifecycle.ts'
import { revokeInstanceCredentials } from './credentials.ts'

export interface WorkspaceRow {
  id: string
  orgId: string
  name: string
  ownerUserId: string
  kind: MachineKind
  /** The workspace that a thread's machine belongs to; null for every workspace. */
  threadOf: string | null
  specProjectId: string | null
  nextWakeAt: Date | null
  resourceClass: ResourceClassName
  idleStopMinutes: number
  timeZone: string
  desiredState: WorkspaceDesiredState
  desiredReason: string | null
  state: WorkspaceState
  stateReason: string | null
  stateChangedAt: Date
  provider: string
  providerRef: string | null
  volumeRef: string | null
  image: string | null
  lastActiveAt: Date | null
  restartCount: number
  providerErrors: number
  retryAt: Date | null
  createdAt: Date
  deletedAt: Date | null
  /** Set while an operator has suspended the workspace (OPS-13): it does not start or wake. */
  suspendedAt: Date | null
  /** MCH-9: the machine of the organisation on which it runs, for good (machines.ts); null: our cloud. */
  ownMachineId: string | null
  /** MCH-10: the pool of the organisation's machines that it was made for. As long as it has no machine it waits for one of it, and is never in our cloud. */
  ownMachinePoolId: string | null
  /** MCH-11: what it is for. Another system than Linux runs only on a machine of the organisation. */
  system: MachineSystem
}

interface RawWorkspace {
  id: string
  org_id: string
  name: string
  owner_user_id: string
  kind: MachineKind
  thread_of: string | null
  spec_project_id: string | null
  next_wake_at: Date | null
  resource_class: ResourceClassName
  idle_stop_minutes: number
  time_zone: string
  desired_state: WorkspaceDesiredState
  desired_reason: string | null
  state: WorkspaceState
  state_reason: string | null
  state_changed_at: Date
  provider: string
  provider_ref: string | null
  volume_ref: string | null
  image: string | null
  last_active_at: Date | null
  restart_count: number
  provider_errors: number
  retry_at: Date | null
  created_at: Date
  deleted_at: Date | null
  suspended_at: Date | null
  own_machine_id: string | null
  own_machine_pool_id: string | null
  system: Exclude<MachineSystem, 'linux'> | null
}

function workspaceOf(r: RawWorkspace): WorkspaceRow {
  return {
    id: r.id,
    orgId: r.org_id,
    name: r.name,
    ownerUserId: r.owner_user_id,
    kind: r.kind,
    threadOf: r.thread_of,
    specProjectId: r.spec_project_id,
    nextWakeAt: r.next_wake_at,
    resourceClass: r.resource_class,
    idleStopMinutes: r.idle_stop_minutes,
    timeZone: r.time_zone,
    desiredState: r.desired_state,
    desiredReason: r.desired_reason,
    state: r.state,
    stateReason: r.state_reason,
    stateChangedAt: r.state_changed_at,
    provider: r.provider,
    providerRef: r.provider_ref,
    volumeRef: r.volume_ref,
    image: r.image,
    lastActiveAt: r.last_active_at,
    restartCount: r.restart_count,
    providerErrors: r.provider_errors,
    retryAt: r.retry_at,
    createdAt: r.created_at,
    deletedAt: r.deleted_at,
    suspendedAt: r.suspended_at,
    ownMachineId: r.own_machine_id,
    ownMachinePoolId: r.own_machine_pool_id,
    system: r.system ?? 'linux',
  }
}

// ---- locks ----

/** The workspace's transaction lock, without waiting: false when another reconciler or request holds it. */
export async function tryLockWorkspace(tx: OrgTx, workspaceId: string): Promise<boolean> {
  const rows = await tx.named('runners.try_lock')<{ ok: boolean }>`select pg_try_advisory_xact_lock(hashtextextended(${`workspace:${workspaceId}`}, 0)) as ok`
  return rows[0]?.ok === true
}

/** The workspace's transaction lock, waiting for it (API changes of desired_state). */
export async function lockWorkspace(tx: OrgTx, workspaceId: string): Promise<void> {
  await tx.named('runners.lock')`select pg_advisory_xact_lock(hashtextextended(${`workspace:${workspaceId}`}, 0))`
}

/** The same for many: in the order of their ids, as everybody takes more than one. */
export async function lockWorkspaces(tx: OrgTx, workspaceIds: readonly string[]): Promise<void> {
  const ids = [...new Set(workspaceIds)].sort()
  if (ids.length > 0) await tx.named('runners.lock_all')`select pg_advisory_xact_lock(hashtextextended('workspace:' || id, 0)) from unnest(${`{${ids.join(',')}}`}::text[]) id`
}

/**
 * Locks the rows of the workspace's repositories, before a transaction writes several of them: the order of the list
 * (`setAgentWorkspaceRepositories`) and what the runner says of each one (a page that shows it) are written at the same
 * time, each in an order of its own, and would else wait for each other.
 */
export async function lockRepositoryRows(tx: OrgTx, workspaceId: string): Promise<void> {
  await tx.named('runners.lock_repositories')`
    select 1 from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${workspaceId} order by repository_id for update`
}

/** The organisation's limit lock: counts and the change they allow happen one request at a time per organisation. */
export async function lockOrgLimits(tx: OrgTx): Promise<void> {
  await tx.named('runners.limits_lock')`select pg_advisory_xact_lock(hashtextextended(${`workspace-limits:${tx.orgId}`}, 0))`
}

// ---- workspaces ----

export interface NewWorkspace {
  id: string
  initiallyStopped?: boolean
  name: string
  ownerUserId: string
  kind: MachineKind
  threadOf?: string | null
  specProjectId: string | null
  resourceClass: ResourceClassName
  idleStopMinutes: number
  timeZone: string
  provider: string
  repositoryIds: readonly string[]
  /** The creator's access row (`owner`); none for an agent's workspace. */
  ownerAccess: boolean
  desiredReason: string
  at: Date
  /** MCH-9: on this machine of the organisation. */
  ownMachineId?: string | null
  system?: MachineSystem
  /** MCH-10: made for this pool. Without `ownMachineId` it gets its machine with its first start, and has to be stopped until then. */
  ownMachinePoolId?: string | null
}

export async function insertWorkspace(tx: OrgTx, w: NewWorkspace): Promise<void> {
  await tx.named('runners.workspace_insert')`
    insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, spec_project_id, resource_class, idle_stop_minutes, time_zone,
      desired_state, desired_reason, state, state_changed_at, provider, created_at, own_machine_id, own_machine_pool_id, system)
    values (${w.id}, ${tx.orgId}, ${w.name}, ${w.ownerUserId}, ${w.kind}, ${w.threadOf ?? null}, ${w.specProjectId}, ${w.resourceClass}, ${w.idleStopMinutes}, ${w.timeZone},
      ${w.initiallyStopped ? 'stopped' : 'running'}, ${w.desiredReason}, ${w.initiallyStopped ? 'stopped' : 'pending'}, ${w.at}, ${w.provider}, ${w.at}, ${w.ownMachineId ?? null}, ${w.ownMachinePoolId ?? null}, ${w.system && w.system !== 'linux' ? w.system : null})`
  let position = 0
  for (const repositoryId of w.repositoryIds) {
    await tx.named('runners.repository_insert')`
      insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${w.id}, ${tx.orgId}, ${repositoryId}, ${position++})`
  }
  if (w.ownerAccess) {
    await tx.named('runners.access_insert')`
      insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${w.id}, ${tx.orgId}, ${w.ownerUserId}, 'owner', ${w.ownerUserId}, ${w.at})`
  }
}

/**
 * The workspace; with `forUpdate` nobody else changes it until the transaction ends. The reconciler holds that lock while
 * the provider makes a runner, which takes half a minute on a busy host: `for no key update` lets rows that only name
 * the workspace be written meanwhile (the answer of an agent that says where it runs), where `for update` made them
 * wait until their statement timed out.
 */
export async function getWorkspace(tx: OrgTx, workspaceId: string, opts: { forUpdate?: boolean } = {}): Promise<WorkspaceRow | null> {
  const rows = opts.forUpdate
    ? await tx.named('runners.workspace_get_for_update')<RawWorkspace>`select * from workspaces where id = ${workspaceId} for no key update`
    : await tx.named('runners.workspace_get')<RawWorkspace>`select * from workspaces where id = ${workspaceId}`
  const r = rows[0]
  return r ? workspaceOf(r) : null
}

/** Workspaces of the organisation that are not deleted and not being deleted (the count limit). The machines of a build and of the code index are none, and that of a thread belongs to one of them. */
export async function countWorkspaces(tx: OrgTx): Promise<number> {
  const rows = await tx.named('runners.workspaces_count')<{ n: number }>`
    select count(*)::int as n from workspaces where org_id = ${tx.orgId} and desired_state <> 'deleted' and state <> 'deleted' and kind not in ('environment_build', 'thread', 'code_index')`
  return rows[0]?.n ?? 0
}

/** Workspaces of the organisation that run or are about to (the concurrent-runner limit; lifecycle.countsAsRunning). */
export async function countRunning(tx: OrgTx, exceptId: string | null): Promise<number> {
  const rows = await tx.named('runners.running_count')<{ n: number }>`
    select count(*)::int as n from workspaces w
    where org_id = ${tx.orgId} and ${hasMachine(tx)} and (${exceptId}::uuid is null or id <> ${exceptId}::uuid) and desired_state <> 'deleted'
      and (state = 'stopping' or (desired_state = 'running' and state not in ('failed', 'deleting', 'deleted')))`
  return rows[0]?.n ?? 0
}

/** What hears that a workspace is to be deleted, in the transaction that asks for it. */
export type WorkspaceDeletedListener = (tx: OrgTx, workspaceId: string) => Promise<void>
const deletedListeners = new Map<string, WorkspaceDeletedListener>()

/** Adds a listener, once for each name; the answer takes it away again. */
export function onWorkspaceDeleted(name: string, listener: WorkspaceDeletedListener): () => void {
  deletedListeners.set(name, listener)
  return () => {
    if (deletedListeners.get(name) === listener) deletedListeners.delete(name)
  }
}

export async function setDesiredState(tx: OrgTx, workspaceId: string, desired: WorkspaceDesiredState, reason: string, opts: { resetRestarts?: boolean; provider?: string } = {}): Promise<void> {
  await tx.named('runners.desired_set')`
    update workspaces set desired_state = ${desired}, desired_reason = ${reason}, retry_at = null, provider_errors = 0,
      provider = case when provider = 'unassigned' then coalesce(${opts.provider ?? null}::text, provider) else provider end,
      restart_count = case when ${opts.resetRestarts === true} then 0 else restart_count end
    where id = ${workspaceId}`
  if (desired === 'deleted') for (const listener of deletedListeners.values()) await listener(tx, workspaceId)
}

export interface WorkspaceChanges {
  name?: string
  resourceClass?: ResourceClassName
  idleStopMinutes?: number
  timeZone?: string
}

export async function updateWorkspace(tx: OrgTx, workspaceId: string, c: WorkspaceChanges): Promise<void> {
  await tx.named('runners.workspace_update')`
    update workspaces set
      name = coalesce(${c.name ?? null}, name),
      resource_class = coalesce(${c.resourceClass ?? null}, resource_class),
      idle_stop_minutes = coalesce(${c.idleStopMinutes ?? null}::int, idle_stop_minutes),
      time_zone = coalesce(${c.timeZone ?? null}, time_zone)
    where id = ${workspaceId}`
}

export interface Actor {
  type: 'user' | 'system'
  id: string
}

export interface TransitionExtra {
  providerRef?: string | null
  volumeRef?: string | null
  image?: string | null
  restartCount?: number
  desiredState?: WorkspaceDesiredState
  deletedAt?: Date
  nextWakeAt?: null
}

/**
 * Move `ws` to `to` (checked against the state machine), with its event row and a `workspace_state` notification
 * (sent on commit). Clears the provider error backoff. Returns the row as it is now.
 */
export async function transition(tx: OrgTx, ws: WorkspaceRow, to: WorkspaceState, reason: string | null, actor: Actor, at: Date, extra: TransitionExtra = {}): Promise<WorkspaceRow> {
  assertTransition(ws.state, to)
  const has = (k: keyof TransitionExtra) => Object.prototype.hasOwnProperty.call(extra, k)
  const rows = await tx.named('runners.transition')<RawWorkspace>`
    update workspaces set state = ${to}, state_reason = ${reason}, state_changed_at = ${at}, provider_errors = 0, retry_at = null,
      provider_ref = case when ${has('providerRef')} then ${extra.providerRef ?? null} else provider_ref end,
      volume_ref = case when ${has('volumeRef')} then ${extra.volumeRef ?? null} else volume_ref end,
      image = case when ${has('image')} then ${extra.image ?? null} else image end,
      restart_count = coalesce(${extra.restartCount ?? null}::int, restart_count),
      desired_state = coalesce(${extra.desiredState ?? null}, desired_state),
      deleted_at = coalesce(${extra.deletedAt ?? null}::timestamptz, deleted_at),
      next_wake_at = case when ${has('nextWakeAt')} then null else next_wake_at end
    where id = ${ws.id} and state = ${ws.state}
    returning *`
  const r = rows[0]
  if (!r) throw new Error(`workspace ${ws.id} changed state under the reconciler (expected ${ws.state})`)
  await insertEvent(tx, ws.id, ws.state, to, reason, actor, at)
  await tx.named('runners.notify')`select pg_notify('workspace_state', ${JSON.stringify({ org_id: tx.orgId, workspace_id: ws.id, state: to })})`
  return workspaceOf(r)
}

/** Columns of the current state that change without a transition (refs learned while starting). */
export async function setRefs(tx: OrgTx, workspaceId: string, refs: { providerRef?: string | null; volumeRef?: string | null; image?: string | null }): Promise<void> {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(refs, k)
  await tx.named('runners.refs_set')`
    update workspaces set
      provider_ref = case when ${has('providerRef')} then ${refs.providerRef ?? null} else provider_ref end,
      volume_ref = case when ${has('volumeRef')} then ${refs.volumeRef ?? null} else volume_ref end,
      image = case when ${has('image')} then ${refs.image ?? null} else image end
    where id = ${workspaceId}`
}

/** A failed provider call: count it and wait before the next one. */
export async function recordProviderError(tx: OrgTx, workspaceId: string, errors: number, retryAt: Date): Promise<void> {
  await tx.named('runners.provider_error')`update workspaces set provider_errors = ${errors}, retry_at = ${retryAt} where id = ${workspaceId}`
}

// ---- events ----

export async function insertEvent(tx: OrgTx, workspaceId: string, from: WorkspaceState | null, to: WorkspaceState | null, reason: string | null, actor: Actor, at: Date): Promise<void> {
  await tx.named('runners.event_insert')`
    insert into workspace_events (id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${workspaceId}, ${at}, ${from}, ${to}, ${reason}, ${actor.type}, ${actor.id})`
}

/**
 * Crash restarts since `since`, or since the workspace last started for another reason (a person pressed Start, a
 * connection or a scheduled task woke it): from there on it has the full number of restarts again.
 */
export async function countCrashRestarts(tx: OrgTx, workspaceId: string, since: Date): Promise<number> {
  const rows = await tx.named('runners.crash_restarts_count')<{ n: number }>`
    select count(*)::int as n from workspace_events
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and reason = 'crash_restart' and at >= ${since}
      and at > coalesce((
        select max(at) from workspace_events
        where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and to_state = 'starting' and reason is distinct from 'crash_restart' and at >= ${since}
      ), '-infinity')`
  return rows[0]?.n ?? 0
}

export interface EventRow {
  id: string
  at: Date
  fromState: WorkspaceState | null
  toState: WorkspaceState | null
  reason: string | null
  actorType: string | null
  actorId: string | null
}

/** One page of a workspace's events, newest first. */
export async function listEvents(tx: OrgTx, workspaceId: string, page: { limit: number; cursor: Cursor | null }): Promise<{ items: EventRow[]; nextCursor: string | null }> {
  const after = page.cursor
  const rows = await tx.named('runners.events_list')<{ id: string; at: Date; us: string; from_state: WorkspaceState | null; to_state: WorkspaceState | null; reason: string | null; actor_type: string | null; actor_id: string | null }>`
    select id, at, (extract(epoch from at) * 1000000)::bigint::text as us, from_state, to_state, reason, actor_type, actor_id
    from workspace_events
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId}
      and (${after?.us ?? null}::bigint is null
           or (at, id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by at desc, id desc
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  return {
    items: items.map((r) => ({ id: r.id, at: r.at, fromState: r.from_state, toState: r.to_state, reason: r.reason, actorType: r.actor_type, actorId: r.actor_id })),
    nextCursor: more && last ? encodeCursor(last.us, last.id) : null,
  }
}

// ---- runner instances ----

export interface InstanceRow {
  id: string
  workspaceId: string
  providerRef: string | null
  resourceClass: ResourceClassName
  image: string
  createdAt: Date
  startedAt: Date | null
  readyAt: Date | null
  stoppedAt: Date | null
  stopReason: string | null
}

interface RawInstance {
  id: string
  workspace_id: string
  provider_ref: string | null
  resource_class: ResourceClassName
  image: string
  created_at: Date
  started_at: Date | null
  ready_at: Date | null
  stopped_at: Date | null
  stop_reason: string | null
}

const instanceOf = (r: RawInstance): InstanceRow => ({
  id: r.id,
  workspaceId: r.workspace_id,
  providerRef: r.provider_ref,
  resourceClass: r.resource_class,
  image: r.image,
  createdAt: r.created_at,
  startedAt: r.started_at,
  readyAt: r.ready_at,
  stoppedAt: r.stopped_at,
  stopReason: r.stop_reason,
})

/** The workspace's active instance (at most one: `runner_instances_active_key`). */
export async function activeInstance(tx: OrgTx, workspaceId: string): Promise<InstanceRow | null> {
  const rows = await tx.named('runners.instance_active')<RawInstance>`select * from runner_instances where workspace_id = ${workspaceId} and stopped_at is null`
  return rows[0] ? instanceOf(rows[0]) : null
}

/** The newest instance, active or not (a wake replaces its runner). */
export async function latestInstance(tx: OrgTx, workspaceId: string): Promise<InstanceRow | null> {
  const rows = await tx.named('runners.instance_latest')<RawInstance>`
    select * from runner_instances where org_id = ${tx.orgId} and workspace_id = ${workspaceId} order by created_at desc, id desc limit 1`
  return rows[0] ? instanceOf(rows[0]) : null
}

/**
 * The workspace's last instances whose process the provider saw end (it reported an exit code), newest first. One that is
 * only gone from sight (a node that stopped answering) is not among them: it may still write to the volume.
 */
export async function endedInstances(tx: OrgTx, workspaceId: string, limit = 5): Promise<string[]> {
  const rows = await tx.named('runners.instances_ended')<{ id: string }>`
    select id from runner_instances where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and stopped_at is not null and exit_code is not null
    order by created_at desc, id desc limit ${limit}`
  return rows.map((r) => r.id)
}

export async function insertInstance(tx: OrgTx, i: { id: string; workspaceId: string; resourceClass: ResourceClassName; image: string; at: Date }): Promise<void> {
  await tx.named('runners.instance_insert')`
    insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at)
    values (${i.id}, ${tx.orgId}, ${i.workspaceId}, ${i.resourceClass}, ${i.image}, ${i.at})`
}

export async function setInstanceStarted(tx: OrgTx, id: string, providerRef: string, at: Date): Promise<void> {
  await tx.named('runners.instance_started')`update runner_instances set provider_ref = ${providerRef}, started_at = coalesce(started_at, ${at}) where id = ${id}`
}

export async function setInstanceReady(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('runners.instance_ready')`update runner_instances set ready_at = coalesce(ready_at, ${at}) where id = ${id}`
}

/** The instance stopped (a stop, a delete or a crash): every credential of it stops working too (PLT-15). */
export async function stopInstance(tx: OrgTx, id: string, reason: string, at: Date, exitCode: number | null = null): Promise<void> {
  await tx.named('runners.instance_stop')`
    update runner_instances set stopped_at = coalesce(stopped_at, ${at}), stop_reason = coalesce(stop_reason, ${reason}), exit_code = coalesce(exit_code, ${exitCode}::int)
    where id = ${id}`
  await revokeInstanceCredentials(tx, id, at)
}

// ---- views for the API ----

export interface WorkspaceView extends Omit<WorkspaceRow, 'kind'> {
  kind: WorkspaceKind
  personal?: boolean
  ownerDisplayName: string | null
  /** The owner left the organisation (the workspace waits for an admin's transfer). */
  ownerLeft: boolean
  /** The caller may manage every workspace (`workspace.manage`), whatever their place in this one. */
  managesAll: boolean
  repositories: Array<{ id: string; fullName: string; removed: boolean }>
  myAccess: WorkspaceAccessLevel | null
  /** What the caller may do in it, by their place there and their rights in the organisation (CTL-3). */
  myRights: readonly CoworkRight[]
  /** The spec project of an agent's workspace; null when it is gone. */
  project: { id: string; key: string; name: string } | null
  /** MCH-9: the machine of the organisation on which it lies; null: our cloud. */
  machine: { id: string; name: string; isLinked: boolean; seenAt: Date | null; removedAt: Date | null; emptiesAt: Date | null } | null
  /** MCH-10: the pool of its machine, or, while it has none, the one that it waits for a machine of. */
  pool: { name: string; isGone: boolean } | null
  /** Its machine said that it holds every rule that there is today (rule-sets/older.ts). */
  saidAll: boolean
}

const managesAll = (who: Who): boolean => memberAllows(who, 'workspace.manage')

/** The caller's access to a workspace: their place in it (`placeIn`), else `manage` for whoever may manage every workspace. */
export function accessLevel(role: WorkspaceRole | null, who: Standing): WorkspaceAccessLevel | null {
  return placeIn(role, who)?.role ?? (managesAll(who) ? 'manage' : null)
}

type RawView = Omit<RawWorkspace, 'kind'> & {
  kind: WorkspaceKind
  personal: boolean
  owner_display_name: string | null
  owner_there: boolean
  repositories: Array<{ id: string; full_name: string; removed: boolean }> | null
  my_role: WorkspaceRole | null
  project: { id: string; key: string; name: string } | null
  machine: { id: string; name: string; linked: boolean; seen: string | null; removed: string | null; empties: string | null } | null
  machine_pool: { name: string; gone: boolean } | null
  said_all: boolean
  us: string
}

function viewOf(r: RawView, who: Standing): WorkspaceView {
  const isAgents = isAgentWorkspace(r.kind)
  return {
    ...workspaceOf(r),
    kind: r.kind,
    personal: r.personal,
    ownerDisplayName: r.owner_display_name,
    ownerLeft: !r.owner_there,
    managesAll: managesAll(who),
    repositories: (r.repositories ?? []).map((x) => ({ id: x.id, fullName: x.full_name, removed: x.removed })),
    myAccess: accessLevel(isAgents ? null : r.my_role, who),
    myRights: isAgents ? [] : (placeIn(r.my_role, who)?.rights ?? []),
    project: r.project,
    machine: r.machine && {
      id: r.machine.id, name: r.machine.name, isLinked: r.machine.linked, seenAt: r.machine.seen === null ? null : new Date(r.machine.seen), removedAt: r.machine.removed === null ? null : new Date(r.machine.removed),
      emptiesAt: r.machine.empties === null ? null : new Date(r.machine.empties),
    },
    pool: r.machine_pool && { name: r.machine_pool.name, isGone: r.machine_pool.gone },
    saidAll: r.said_all,
  }
}

/** MCH-9: the machine of the organisation on which a workspace lies. */
const machineOf = (tx: OrgTx) => tx.fragment`(select json_build_object('id', m.id, 'name', m.name, 'linked', m.line_id is not null, 'seen', coalesce(m.last_seen_at, m.paired_at), 'removed', m.removed_at,
          'empties', case when m.paused_at is not null and m.emptied_at is null then m.empties_at end)
        from own_machines m where m.org_id = w.org_id and m.id = w.own_machine_id)`
const poolOf = (tx: OrgTx) => tx.fragment`(select json_build_object('name', p.name, 'gone', p.removed_at is not null) from own_machine_pools p
        where p.org_id = w.org_id and p.id = case when w.own_machine_id is null then w.own_machine_pool_id else (select m.pool_id from own_machines m where m.org_id = w.org_id and m.id = w.own_machine_id) end)`

/** The spec project of a workspace: owners and admins of the organisation, who alone see an agent's workspace, may open every project. */
const projectOf = (tx: OrgTx) => tx.fragment`(select json_build_object('id', p.id, 'key', p.key, 'name', p.name) from spec_projects p where p.org_id = w.org_id and p.id = w.spec_project_id)`

/**
 * The name of a workspace's owner. The organisation no longer reads the account of somebody who left it; the name they
 * had is kept with what they looked after (`handover_things`, docs/specs/handover.md), so whoever passes the workspace on
 * knows whose it was.
 */
const ownerName = (tx: OrgTx) => tx.fragment`coalesce(u.display_name, (select h.from_name from handover_things h
        where h.org_id = w.org_id and h.kind = 'workspace' and h.object_id = w.id::text and h.from_user_id = w.owner_user_id))`

// The creation event survives renames and restarts. A repository workspace can lose
// its last upload, so an empty list of checkouts alone never identifies a default.
export const PERSONAL_CREATED = 'cowork_personal'
const personalOf = (tx: OrgTx) => tx.fragment`exists (
  select 1 from workspace_events e where e.org_id = w.org_id and e.workspace_id = w.id
    and e.from_state is null and e.reason = ${PERSONAL_CREATED} and e.actor_id = w.owner_user_id::text)`

/** Run under lockOrgLimits, so simultaneous first visits reserve one workspace. */
export async function personalWorkspaceId(tx: OrgTx, userId: string): Promise<string | null> {
  const rows = await tx.named('runners.personal_workspace')<{ id: string }>`
    select w.id from workspaces w
    where w.org_id = ${tx.orgId} and w.owner_user_id = ${userId} and w.kind = 'interactive'
      and (exists (select 1 from workspace_access a where a.workspace_id = w.id and a.user_id = w.owner_user_id and ${isOwnerPlace(tx)})
        or exists (select 1 from workspace_access_held a where a.org_id = w.org_id and a.workspace_id = w.id and a.user_id = w.owner_user_id and ${isOwnerPlace(tx)}))
      and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted' and ${personalOf(tx)}
    order by w.created_at, w.id limit 1`
  return rows[0]?.id ?? null
}

/** A workspace as the API shows it to `viewerId` (null when the organisation has no such workspace, it is deleted, or it is the machine of a build or of a thread, which is no workspace for anybody). */
export async function workspaceView(tx: OrgTx, workspaceId: string, viewerId: string, who: Standing): Promise<WorkspaceView | null> {
  const rows = await tx.named('runners.workspace_view')<RawView>`
    select w.*, ${personalOf(tx)} as personal, ${ownerName(tx)} as owner_display_name, '0' as us,
      ${ownerIsThereRow(tx)} as owner_there,
      (select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'removed', r.removed_at is not null) order by wr.position)
         from workspace_repositories wr join repositories r on r.id = wr.repository_id where wr.workspace_id = w.id and not wr.reading) as repositories,
      (select a.role from workspace_access a where a.workspace_id = w.id and a.user_id = ${viewerId}) as my_role,
      ${projectOf(tx)} as project, ${machineOf(tx)} as machine, ${poolOf(tx)} as machine_pool, ${saidAll(tx)} as said_all
    from workspaces w left join users u on u.id = w.owner_user_id
    where w.id = ${workspaceId} and w.state <> 'deleted' and w.kind not in ('environment_build', 'thread', 'code_index')`
  return rows[0] ? viewOf(rows[0], who) : null
}

/** Which of these workspaces this person can open: their own, one they were added to, or any for whoever may manage them all. */
export async function openableWorkspaces(tx: OrgTx, ids: readonly string[], viewerId: string, who: Standing): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const all = managesAll(who)
  const rows = await tx.named('runners.workspaces_openable')<{ id: string }>`
    select w.id from workspaces w where w.org_id = ${tx.orgId} and w.id = any(${[...new Set(ids)]}::uuid[]) and w.state <> 'deleted' and w.kind not in ('environment_build', 'thread', 'code_index')
      and (${all} or (w.kind = 'interactive' and exists (select 1 from workspace_access a where a.workspace_id = w.id and a.user_id = ${viewerId})))`
  return new Set(rows.map((r) => r.id))
}

/**
 * One page of workspaces of a kind, newest first. Whoever may manage them all sees every workspace; others see
 * those they own or were added to.
 */
export async function listWorkspaceViews(
  tx: OrgTx,
  q: { kind: WorkspaceKind; viewerId: string; who: Standing; limit: number; cursor: Cursor | null },
): Promise<{ items: WorkspaceView[]; nextCursor: string | null }> {
  const all = managesAll(q.who)
  const after = q.cursor
  const rows = await tx.named('runners.workspaces_list')<RawView>`
    select w.*, ${personalOf(tx)} as personal, ${ownerName(tx)} as owner_display_name, (extract(epoch from w.created_at) * 1000000)::bigint::text as us,
      ${ownerIsThereRow(tx)} as owner_there,
      (select json_agg(json_build_object('id', r.id, 'full_name', r.full_name, 'removed', r.removed_at is not null) order by wr.position)
         from workspace_repositories wr join repositories r on r.id = wr.repository_id where wr.workspace_id = w.id and not wr.reading) as repositories,
      a.role as my_role, ${projectOf(tx)} as project, ${machineOf(tx)} as machine, ${poolOf(tx)} as machine_pool, ${saidAll(tx)} as said_all
    from workspaces w
      left join users u on u.id = w.owner_user_id
      left join workspace_access a on a.workspace_id = w.id and a.user_id = ${q.viewerId}
    where w.org_id = ${tx.orgId} and w.state <> 'deleted' and w.kind = ${q.kind}
      and (${all} or a.user_id is not null)
      and (${after?.us ?? null}::bigint is null
           or (w.created_at, w.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by w.created_at desc, w.id desc
    limit ${q.limit + 1}`
  const more = rows.length > q.limit
  const items = rows.slice(0, q.limit)
  const last = items[items.length - 1]
  return { items: items.map((r) => viewOf(r, q.who)), nextCursor: more && last ? encodeCursor(last.us, last.id) : null }
}

/** The organisation's repositories among `ids` (removed ones too): what a create may attach. */
/** `hosts`: those of a Git host only, not an import (DBR-1.2, RPO-17). */
export async function repositoriesOf(tx: OrgTx, ids: readonly string[], opts: { hosts?: boolean } = {}): Promise<Array<{ id: string; removed: boolean }>> {
  if (ids.length === 0) return []
  const rows = await tx.named('runners.repositories_check')<{ id: string; removed: boolean }>`
    select id, removed_at is not null as removed from repositories
    where org_id = ${tx.orgId} and id in ${tx.sql([...ids])} and (provider <> 'import' or not ${opts.hosts ?? false})`
  return rows
}

// ---- the reconciler's cross-organisation list ----

export interface DueWorkspace {
  orgId: string
  id: string
  /** The machine of its organisation that it lies on; null: our cloud. */
  machineId: string | null
}

/**
 * Workspaces the reconciler must look at: every one that is not deleted, except stopped or failed ones that should
 * stay so. Ids only (`Db.system('runner.reconcile')`); each is then handled in its own `Db.withOrg`.
 */
export async function dueWorkspaces(db: Db, at: Date): Promise<DueWorkspace[]> {
  return db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      const rows = await tx.named('runners.due')<{ org_id: string; id: string; machine_id: string | null }>`
        select org_id, id, own_machine_id as machine_id from workspaces
        where state <> 'deleted'
          and not (state in ('stopped', 'failed') and desired_state = 'stopped')
          and (retry_at is null or retry_at <= ${at} or state in ('provisioning', 'starting'))
        order by state_changed_at, id`
      return rows.map((r) => ({ orgId: r.org_id, id: r.id, machineId: r.machine_id }))
    },
    { name: 'runners.due' },
  )
}

/** Workspaces in state `running` by resource class, across organisations (the `runners_running` gauge); without those on machines of customers (MCH-9), which are not ours to run. */
export async function runningByClass(db: Db): Promise<Record<ResourceClassName, number>> {
  const counts: Record<ResourceClassName, number> = { small: 0, medium: 0, large: 0, gpu: 0 }
  const rows = await db.system(
    'runner.reconcile',
    (tx: Tx) => tx.named('runners.running_by_class')<{ resource_class: ResourceClassName; n: number }>`
      select resource_class, count(*)::int as n from workspaces where state = 'running' and own_machine_id is null group by resource_class`,
    { name: 'runners.running_by_class' },
  )
  for (const r of rows) counts[r.resource_class] = r.n
  return counts
}

/** OPS-04: workspaces in each lifecycle state but `deleted` (counts only, every state present), for `runners_by_state`; without those on machines of customers (MCH-9). */
export async function workspacesByState(db: Db): Promise<Record<Exclude<WorkspaceState, 'deleted'>, number>> {
  const counts: Record<Exclude<WorkspaceState, 'deleted'>, number> = { pending: 0, provisioning: 0, starting: 0, running: 0, stopping: 0, stopped: 0, failed: 0, deleting: 0 }
  const rows = await db.system(
    'runner.reconcile',
    (tx: Tx) => tx.named('runners.by_state')<{ state: Exclude<WorkspaceState, 'deleted'>; n: number }>`
      select state, count(*)::int as n from workspaces where state <> 'deleted' and own_machine_id is null group by state`,
    { name: 'runners.by_state' },
  )
  for (const r of rows) counts[r.state] = r.n
  return counts
}

// ---- idle stop, scheduled wakes and orphans (PLT-07 M4; cross-organisation lists are ids only) ----

export interface RunningWorkspace {
  orgId: string
  id: string
  idleStopMinutes: number
  lastActiveAt: Date | null
  /** Its stored scheduled wake, which holds the idle stop while it is due (idle.ts). */
  nextWakeAt: Date | null
  /** When it became `running`. */
  stateChangedAt: Date
  /** The active runner instance's last heartbeat (PLT-15), and when it became ready. */
  lastHeartbeatAt: Date | null
  readyAt: Date | null
  /** Why it was asked to run last. */
  desiredReason: string | null
  /** An agent's workspace whose runner started before the organisation's list of allowed hosts last changed (resting-agents.ts). */
  oldNetwork: boolean
  /** On a machine of a customer (MCH-9), which may be away for days. */
  isElsewhere: boolean
}

/** Workspaces that run and should run: what the idle check looks at. */
export async function runningWorkspaces(db: Db): Promise<RunningWorkspace[]> {
  return db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      const rows = await tx.named('runners.idle_candidates')<{
        org_id: string
        id: string
        idle_stop_minutes: number
        last_active_at: Date | null
        next_wake_at: Date | null
        state_changed_at: Date
        last_heartbeat_at: Date | null
        ready_at: Date | null
        desired_reason: string | null
        old_network: boolean
        elsewhere: boolean
      }>`
        select w.org_id, w.id, w.desired_reason, w.idle_stop_minutes, w.last_active_at, w.next_wake_at, w.state_changed_at, i.last_heartbeat_at, i.ready_at,
          coalesce(w.kind not in ('interactive', 'thread') and i.created_at < (o.settings->'egress'->>'changedAt')::timestamptz, false) as old_network,
          w.own_machine_id is not null as elsewhere
        from workspaces w
        join organizations o on o.id = w.org_id
        left join runner_instances i on i.org_id = w.org_id and i.workspace_id = w.id and i.stopped_at is null
        where w.state = 'running' and w.desired_state = 'running'
        order by w.id`
      const date = (v: Date | null) => (v ? new Date(v) : null)
      return rows.map((r) => ({
        orgId: r.org_id,
        id: r.id,
        idleStopMinutes: r.idle_stop_minutes,
        lastActiveAt: r.last_active_at,
        nextWakeAt: date(r.next_wake_at),
        stateChangedAt: r.state_changed_at,
        lastHeartbeatAt: date(r.last_heartbeat_at),
        readyAt: date(r.ready_at),
        desiredReason: r.desired_reason,
        oldNetwork: r.old_network,
        isElsewhere: r.elsewhere,
      }))
    },
    { name: 'runners.idle_candidates' },
  )
}

/** Whether the runner of an agent's workspace started before the organisation's list of allowed hosts last changed. */
export async function hasOldNetwork(tx: OrgTx, workspaceId: string): Promise<boolean> {
  const rows = await tx.named('runners.old_network')<{ id: string }>`
    select w.id from workspaces w
    join organizations o on o.id = w.org_id
    join runner_instances i on i.org_id = w.org_id and i.workspace_id = w.id and i.stopped_at is null
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and w.kind not in ('interactive', 'thread')
      and i.created_at < (o.settings->'egress'->>'changedAt')::timestamptz`
  return rows.length > 0
}

/** Activity seen at `at` (never moves `last_active_at` back). PLT-08 and PLT-15 may call it too. */
export async function markWorkspaceActive(tx: OrgTx, workspaceIds: readonly string[], at: Date): Promise<void> {
  if (workspaceIds.length === 0) return
  await tx.named('runners.mark_active')`
    update workspaces set last_active_at = ${at}
    where org_id = ${tx.orgId} and id in ${tx.sql([...workspaceIds])} and (last_active_at is null or last_active_at < ${at})`
}

/** Stopped workspaces whose scheduled wake (`next_wake_at`) has come, and whose owner is still a member. A thread's machine wakes for its thread only. */
export async function dueWakes(db: Db, at: Date): Promise<Array<Omit<DueWorkspace, 'machineId'>>> {
  return db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      const rows = await tx.named('runners.due_wakes')<{ org_id: string; id: string }>`
        select w.org_id, w.id from workspaces w
        where w.state = 'stopped' and w.desired_state = 'stopped' and w.next_wake_at <= ${at} and w.kind <> 'thread'
          and exists (select 1 from memberships m where m.org_id = w.org_id and m.user_id = w.owner_user_id)
          and not exists (select 1 from workspace_access_held h where h.org_id = w.org_id and h.workspace_id = w.id and h.user_id = w.owner_user_id)
        order by w.next_wake_at, w.id`
      return rows.map((r) => ({ orgId: r.org_id, id: r.id }))
    },
    { name: 'runners.due_wakes' },
  )
}

export interface OrphanFacts {
  /** Runner instances by id: their workspace, organisation and when they stopped (null: active). */
  instances: Map<string, { workspaceId: string; orgId: string; stoppedAt: Date | null }>
  /** Workspaces by id: organisation, machine (MCH-9), state, provider ref, whether an instance is active and when the last one stopped. */
  workspaces: Map<string, { orgId: string; ownMachineId: string | null; state: WorkspaceState; providerRef: string | null; activeInstance: boolean; lastStoppedAt: Date | null }>
}

/** What the orphan clean-up needs to know about the instances and workspaces the provider's labels name. */
export async function orphanFacts(db: Db, instanceIds: readonly string[], workspaceIds: readonly string[]): Promise<OrphanFacts> {
  const facts: OrphanFacts = { instances: new Map(), workspaces: new Map() }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const inst = [...new Set(instanceIds)].filter((id) => uuid.test(id))
  const ws = [...new Set(workspaceIds)].filter((id) => uuid.test(id))
  if (inst.length === 0 && ws.length === 0) return facts
  await db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      if (inst.length > 0) {
        const rows = await tx.named('runners.orphan_instances')<{ id: string; workspace_id: string; org_id: string; stopped_at: Date | null }>`
          select id, workspace_id, org_id, stopped_at from runner_instances where id in ${tx.sql(inst)}`
        for (const r of rows) facts.instances.set(r.id, { workspaceId: r.workspace_id, orgId: r.org_id, stoppedAt: r.stopped_at })
      }
      if (ws.length > 0) {
        const rows = await tx.named('runners.orphan_workspaces')<{ id: string; org_id: string; own_machine_id: string | null; state: WorkspaceState; provider_ref: string | null; active: boolean; last_stopped_at: Date | null }>`
          select w.id, w.org_id, w.own_machine_id, w.state, w.provider_ref,
            exists (select 1 from runner_instances i where i.workspace_id = w.id and i.stopped_at is null) as active,
            (select max(i.stopped_at) from runner_instances i where i.org_id = w.org_id and i.workspace_id = w.id) as last_stopped_at
          from workspaces w where w.id in ${tx.sql(ws)}`
        for (const r of rows) facts.workspaces.set(r.id, { orgId: r.org_id, ownMachineId: r.own_machine_id, state: r.state, providerRef: r.provider_ref, activeInstance: r.active, lastStoppedAt: r.last_stopped_at })
      }
    },
    { name: 'runners.orphan_facts' },
  )
  return facts
}

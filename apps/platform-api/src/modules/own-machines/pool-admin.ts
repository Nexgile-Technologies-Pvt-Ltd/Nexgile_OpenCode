/**
 * MCH-10 (#2335): what an owner or admin does with the pools of the organisation's machines (docs/cloud/own-machines.md, "Pools"), and what a change means for
 * the workspaces that are there.
 *
 * A change can leave a workspace in a place where a rule does not let it start any more, or make it wait for a machine that never comes. `concerning` does the
 * change, looks at every workspace before and after it, and refuses the whole of it (409 `affects_workspaces`, with their names) until the caller says that they
 * know. Nothing is moved: the disk of a workspace never leaves its machine. One that runs goes on until it stops.
 *
 * The workspaces of the organisation's agents hold nothing but checkouts. Nobody can move or delete one by hand, so those in a wrong place are deleted with the
 * change, and the next work makes a new one in the right place.
 *
 * Every function wants the organisation's limit lock: a workspace that starts at the same moment sees the change whole or not at all.
 */
import type { OrgTx } from '@nexgile/db'
import { MACHINE_LIMITS, type AffectedWorkspaces, type MachinePool, type MachinePoolInput } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { retire } from '../runners/agent-workspace.ts'
import { repositoriesOf } from '../runners/store.ts'
import { insertPool, placedWorkspaces, poolOf, poolsOf, removePool, rulesOf, updatePool, type PlacedWorkspace } from './pools.ts'
import { mayStayAt, placesFor, type Place, type PoolRule } from './rules.ts'
import type { Asker } from './service.ts'

export interface PoolAdminDeps {
  auditSink: AuditSink
  now(): number
  /** The reconciler looks at a workspace, once the transaction has committed. */
  reconcile(tx: OrgTx, workspaceId: string): Promise<void>
  /** Who did it, for the audit log. */
  actorOf(who: Asker): { orgId: string; actor: { type: 'user' | 'api_token'; id: string }; requestId: string | null; ip: string | null; userAgent: string | null }
}

type What = AffectedWorkspaces['workspaces'][number]['what']

type Lies = Pick<PlacedWorkspace, 'repositoryIds' | 'userId' | 'system' | 'place' | 'waitsFor'>
const PLAIN = { repositoryIds: [], userId: null, system: 'linux', place: 'cloud', waitsFor: null } as const satisfies Lies

/** What keeps the workspace from starting, as far as pools go; null: nothing. */
export function troubleOf(rules: readonly PoolRule[], withMachines: ReadonlySet<string>, ws: Lies): What | null {
  if (ws.place) return mayStayAt(rules, ws, ws.place) ? null : 'cannot_start'
  const places = placesFor(rules, ws)
  if (places.conflict) return 'cannot_start'
  const isBound = places.rule !== null && places.rule !== 'everyone'
  const waitsFor = isBound ? places.pools : rules.filter((p) => p.id === ws.waitsFor)
  if (waitsFor.length > 0) return waitsFor.some((p) => withMachines.has(p.id)) ? null : 'waits_on'
  if (ws.waitsFor && places.cloud) return 'ends'
  return places.cloud || withMachines.has(places.usual!.id) ? null : 'waits_on'
}

interface Troubles {
  /** Of those that are more than plain (`placedWorkspaces`). */
  of: Map<string, { ws: PlacedWorkspace; what: What | null }>
  /** Of every other one: a workspace for Linux that no rule names, in our cloud or not started yet. */
  plain(place: Place | null): What | null
  /** The same of all there are, each by itself. */
  ofAll(): Promise<Troubles['of']>
}

export class PoolAdmin {
  constructor(private readonly deps: PoolAdminDeps) {}

  async create(tx: OrgTx, who: Asker, body: MachinePoolInput): Promise<MachinePool> {
    if ((await rulesOf(tx, [])).length >= MACHINE_LIMITS.pools) throw new ApiError('limit_reached', `The organisation has ${MACHINE_LIMITS.pools} pools, the most there can be.`, { details: { limit: MACHINE_LIMITS.pools, what: 'pools' } })
    await this.nameIsFree(tx, body.name, null)
    await this.areOurs(tx, body)
    const id = Bun.randomUUIDv7()
    await this.concerning(tx, who, body.accepted, () => insertPool(tx, id, body, who.userId, this.at()))
    await this.deps.auditSink.record({ ...this.deps.actorOf(who), action: 'machine_pool.created', target: { type: 'machine_pool', id }, outcome: 'success', details: this.ruleOf(body) }, tx)
    return this.one(tx, id)
  }

  async update(tx: OrgTx, who: Asker, poolId: string, body: MachinePoolInput & { version: number }): Promise<MachinePool> {
    const before = await this.one(tx, poolId)
    if (before.version !== body.version) throw new ApiError('conflict', 'Somebody changed this pool in the meantime. Look at it again.', { details: { reason: 'changed_meanwhile' } })
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a, ...b].map((x) => x.toLowerCase())).size === a.length
    const isAsBefore = {
      name: before.name === body.name,
      used_by: before.usedBy === body.usedBy,
      repositories: same(before.repositories.map((r) => r.id), body.repositoryIds),
      people: same(before.people.map((p) => p.userId), body.userIds),
      only_here: before.onlyHere === body.onlyHere,
      when_full: before.whenFull === body.whenFull,
    }
    const fields = (Object.keys(isAsBefore) as Array<keyof typeof isAsBefore>).filter((f) => !isAsBefore[f])
    if (fields.length === 0) return before
    await this.nameIsFree(tx, body.name, poolId)
    // what the pool has already may stay, also when it is gone from the organisation since
    const had = new Set([...before.repositories.map((r) => r.id), ...before.people.map((p) => p.userId)].map((x) => x.toLowerCase()))
    const isNew = (id: string) => !had.has(id.toLowerCase())
    await this.areOurs(tx, { repositoryIds: body.repositoryIds.filter(isNew), userIds: body.userIds.filter(isNew) })
    await this.concerning(tx, who, body.accepted, async () => void (await updatePool(tx, poolId, body.version, body, this.at())))
    await this.deps.auditSink.record({ ...this.deps.actorOf(who), action: 'machine_pool.updated', target: { type: 'machine_pool', id: poolId }, outcome: 'success', details: { fields, ...this.ruleOf(body) } }, tx)
    return this.one(tx, poolId)
  }

  async remove(tx: OrgTx, who: Asker, poolId: string, accepted: boolean): Promise<void> {
    const pool = await this.one(tx, poolId)
    await this.concerning(tx, who, accepted, () => removePool(tx, poolId, who.userId, this.at()))
    await this.deps.auditSink.record({ ...this.deps.actorOf(who), action: 'machine_pool.removed', target: { type: 'machine_pool', id: poolId }, outcome: 'success', details: { machines: pool.machines, waiting: pool.waiting } }, tx)
  }

  /** 404 for one that is not there or was removed. */
  async exists(tx: OrgTx, poolId: string): Promise<void> {
    if (!(await poolOf(tx, poolId))) throw new ApiError('not_found', 'This pool was not found.')
  }

  /** Does the change, unless workspaces are concerned and nobody accepted that. The caller's transaction is then rolled back by the 409. */
  async concerning(tx: OrgTx, who: Asker, accepted: boolean, change: () => Promise<void>): Promise<void> {
    const before = await this.troubles(tx)
    await change()
    const after = await this.troubles(tx)
    const was = (ws: PlacedWorkspace) => (before.of.has(ws.id) ? before.of.get(ws.id)!.what : before.plain(ws.place))
    // nearly all workspaces of a large company are plain, and a rule for everybody is the one that changes something for them. Only then are all of them read
    const isForAll = ([PLAIN.place, null] as const).some((place) => after.plain(place) !== null && after.plain(place) !== before.plain(place))
    const now = isForAll ? await after.ofAll() : after.of
    // one that a rule named before and none names now
    for (const [id, { ws }] of before.of) if (!now.has(id)) now.set(id, { ws, what: after.plain(ws.place) })
    const worse = [...now.values()].filter(({ ws, what }) => what !== null && was(ws) !== what)
    // the machine of a thread belongs to a workspace, which is named itself
    const named = worse.filter(({ ws }) => ws.kind === 'interactive').sort((a, b) => a.ws.name.localeCompare(b.ws.name))
    if (named.length > 0 && !accepted) {
      const details: AffectedWorkspaces = {
        reason: 'affects_workspaces',
        count: named.length,
        workspaces: named.slice(0, MACHINE_LIMITS.affectedNamed).map(({ ws, what }) => ({ id: ws.id, name: ws.name, owner: ws.owner, isRunning: ws.isRunning, what: what! })),
      }
      throw new ApiError('conflict', `${named.length === 1 ? 'A workspace' : `${named.length} workspaces`} could not start any more after this change. Nothing was changed yet.`, { details })
    }
    await this.retireAgents(tx, who, worse.filter(({ ws, what }) => ws.userId === null && what !== 'waits_on').map(({ ws }) => ws.id), 'other_place')
    // whoever waits for a machine looks again
    for (const { ws } of after.of.values()) if (ws.place === null && ws.isRunning) await this.deps.reconcile(tx, ws.id)
  }

  /** Workspaces of agents that lie where they cannot stay, or on a machine that is gone. */
  async retireAgents(tx: OrgTx, who: Asker, workspaceIds: readonly string[], reason: 'other_place' | 'machine_removed'): Promise<void> {
    const actor = { type: 'user' as const, id: who.userId }
    for (const id of [...workspaceIds].sort()) {
      if (await retire(tx, this.deps, id, this.at(), { reason, source: 'api', actor, requestId: who.requestId ?? null })) await this.deps.reconcile(tx, id)
    }
  }

  private async troubles(tx: OrgTx): Promise<Troubles> {
    const rules = await rulesOf(tx)
    const rows = await tx.named('machines.pools_with_machines')<{ id: string }>`select distinct pool_id::text as id from own_machines where org_id = ${tx.orgId} and pool_id is not null and removed_at is null`
    const withMachines = new Set(rows.map((r) => r.id))
    const each = (list: readonly PlacedWorkspace[]): Troubles['of'] => new Map(list.map((ws) => [ws.id, { ws, what: troubleOf(rules, withMachines, ws) }]))
    return {
      of: each(await placedWorkspaces(tx, { notPlain: rules })),
      plain: (place) => troubleOf(rules, withMachines, { ...PLAIN, place }),
      ofAll: async () => each(await placedWorkspaces(tx)),
    }
  }

  private async one(tx: OrgTx, poolId: string): Promise<MachinePool> {
    const pool = (await poolsOf(tx)).find((p) => p.id === poolId.toLowerCase())
    if (!pool) throw new ApiError('not_found', 'This pool was not found.')
    return pool
  }

  private async nameIsFree(tx: OrgTx, name: string, except: string | null): Promise<void> {
    if ((await rulesOf(tx, [])).some((p) => p.id !== except?.toLowerCase() && p.name.toLowerCase() === name.toLowerCase())) throw new ApiError('conflict', 'Another pool has this name.', { details: { reason: 'name_taken' } })
  }

  /** Repositories that are connected, and members. */
  private async areOurs(tx: OrgTx, of: { repositoryIds: readonly string[]; userIds: readonly string[] }): Promise<void> {
    const repositories = new Map((await repositoriesOf(tx, of.repositoryIds.map((r) => r.toLowerCase()))).map((r) => [r.id, r]))
    if (of.repositoryIds.some((id) => (repositories.get(id.toLowerCase())?.removed ?? true))) throw new ApiError('not_found', 'A repository of this pool was not found.')
    if (of.userIds.length === 0) return
    const members = await tx.named('machines.pool_members')`select 1 from memberships where org_id = ${tx.orgId} and user_id = any(${[...of.userIds]}::uuid[])`
    if (members.length < of.userIds.length) throw new ApiError('not_found', 'A person of this pool is not a member of the organisation.')
  }

  private ruleOf = (b: MachinePoolInput) => ({ used_by: b.usedBy, only_here: b.onlyHere, when_full: b.whenFull, repositories: b.repositoryIds.length, people: b.userIds.length })
  private at = () => new Date(this.deps.now())
}

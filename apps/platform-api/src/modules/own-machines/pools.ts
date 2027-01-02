/**
 * MCH-10 (#2335): the rows of the pools of an organisation's machines (0701_own_machine_pools.sql), and which of its workspaces the rules concern. What the
 * rules say is ./rules.ts; what may be done is ./service.ts's to say.
 */
import type { OrgTx } from '@nexgile/db'
import type { MachineKind, MachinePool, MachineSystem, PoolUsedBy, PoolWhenFull } from '@nexgile/platform-client'
import type { Place, PoolRule, Work } from './rules.ts'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** `https://host/Team/repo.git/` and `https://host/team/repo` are the same repository. */
const placeOfCode = (tx: OrgTx, table: 'g' | 'same') => (table === 'g' ? tx.fragment`lower(regexp_replace(g.clone_url, '(\.git)?/*$', ''))` : tx.fragment`lower(regexp_replace(same.clone_url, '(\.git)?/*$', ''))`)

/**
 * The rules of the organisation, which every start of a workspace asks for; most organisations have none. A repository that is connected twice, once through the
 * host's app and once with a token of somebody, is one repository for them: the second connection is no way around a rule.
 *
 * `about`: the repositories that the rules are asked about, where somebody knows them. Of each pool the other connections are then looked for among these only,
 * and not among all that the organisation has: every look at a running workspace asks for it.
 */
export async function rulesOf(tx: OrgTx, about: readonly string[] | null = null): Promise<PoolRule[]> {
  const rows = await tx.named('machines.pool_rules')<{ id: string; name: string; usedBy: PoolUsedBy; onlyHere: boolean; whenFull: PoolWhenFull; repositoryIds: string[]; userIds: string[] }>`
    -- of all pools together: with "the same one, or one in the same place" in one join each repository of a pool is held against all of the organisation
    with theirs as materialized (
      select r.pool_id, g.id, ${placeOfCode(tx, 'g')} as place from own_machine_pool_repositories r join repositories g on g.org_id = r.org_id and g.id = r.repository_id where r.org_id = ${tx.orgId}
    ), everywhere as materialized (
      select pool_id, id from theirs union select t.pool_id, same.id from theirs t join repositories same on same.org_id = ${tx.orgId}
        ${about === null ? tx.fragment`` : tx.fragment`and same.id = any(${about.filter((id) => UUID.test(id))}::uuid[])`} and ${placeOfCode(tx, 'same')} = t.place
    )
    select p.id, p.name, p.used_by as "usedBy", p.only_here as "onlyHere", p.when_full as "whenFull",
      array(select e.id::text from everywhere e where e.pool_id = p.id) as "repositoryIds",
      array(select u.user_id::text from own_machine_pool_people u where u.org_id = p.org_id and u.pool_id = p.id) as "userIds"
    from own_machine_pools p where p.org_id = ${tx.orgId} and p.removed_at is null order by lower(p.name), p.id`
  return rows.map((r) => ({ ...r, repositoryIds: new Set(r.repositoryIds), userIds: new Set(r.userIds) }))
}

/** One that was removed too, with `removed`: a workspace that waited for it says its name. */
export async function poolOf(tx: OrgTx, poolId: string, opts: { removed?: boolean } = {}): Promise<{ id: string; name: string; version: number; removedAt: Date | null } | null> {
  const [row] = await tx.named('machines.pool')<{ id: string; name: string; version: number; removedAt: Date | null }>`
    select id, name, version, removed_at as "removedAt" from own_machine_pools where org_id = ${tx.orgId} and id = ${poolId} and (${opts.removed === true} or removed_at is null)`
  return row ?? null
}

/** Everything about them, by name, for owners and admins. */
export async function poolsOf(tx: OrgTx): Promise<MachinePool[]> {
  const pools = await tx.named('machines.pools')<Omit<MachinePool, 'repositories' | 'people'>>`
    select p.id, p.name, p.used_by as "usedBy", p.only_here as "onlyHere", p.when_full as "whenFull", p.version,
      (select count(*)::int from own_machines m where m.org_id = p.org_id and m.pool_id = p.id and m.removed_at is null) as machines,
      (select count(*)::int from workspaces w where w.org_id = p.org_id and w.own_machine_pool_id = p.id and w.own_machine_id is null and w.state <> 'deleted' and w.desired_state <> 'deleted') as waiting
    from own_machine_pools p where p.org_id = ${tx.orgId} and p.removed_at is null order by lower(p.name), p.id`
  if (pools.length === 0) return []
  const repositories = await tx.named('machines.pool_repositories')<{ poolId: string; id: string; fullName: string }>`
    select r.pool_id as "poolId", r.repository_id as id, g.full_name as "fullName" from own_machine_pool_repositories r join repositories g on g.id = r.repository_id
    where r.org_id = ${tx.orgId} order by lower(g.full_name), r.repository_id`
  const people = await tx.named('machines.pool_people')<{ poolId: string; userId: string; displayName: string | null }>`
    select p.pool_id as "poolId", p.user_id as "userId", u.display_name as "displayName" from own_machine_pool_people p join users u on u.id = p.user_id
    where p.org_id = ${tx.orgId} order by lower(u.display_name), p.user_id`
  return pools.map((p) => ({
    ...p,
    repositories: repositories.filter((r) => r.poolId === p.id).map(({ id, fullName }) => ({ id, fullName })),
    people: people.filter((u) => u.poolId === p.id).map(({ userId, displayName }) => ({ userId, displayName })),
  }))
}

export interface PoolFields {
  name: string
  usedBy: PoolUsedBy
  onlyHere: boolean
  whenFull: PoolWhenFull
  repositoryIds: readonly string[]
  userIds: readonly string[]
}

export async function insertPool(tx: OrgTx, id: string, p: PoolFields, madeBy: string, at: Date): Promise<void> {
  await tx.named('machines.pool_insert')`
    insert into own_machine_pools (id, org_id, name, used_by, only_here, when_full, made_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${p.name}, ${p.usedBy}, ${p.onlyHere}, ${p.whenFull}, ${madeBy}, ${at}, ${at})`
  await setLists(tx, id, p)
}

/** False: somebody changed it since `version` was read. */
export async function updatePool(tx: OrgTx, id: string, version: number, p: PoolFields, at: Date): Promise<boolean> {
  const rows = await tx.named('machines.pool_update')`
    update own_machine_pools set name = ${p.name}, used_by = ${p.usedBy}, only_here = ${p.onlyHere}, when_full = ${p.whenFull}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and version = ${version} and removed_at is null returning 1`
  if (rows.length === 0) return false
  await setLists(tx, id, p)
  return true
}

async function setLists(tx: OrgTx, id: string, p: PoolFields): Promise<void> {
  await tx.named('machines.pool_repositories_clear')`delete from own_machine_pool_repositories where org_id = ${tx.orgId} and pool_id = ${id} and repository_id <> all(${[...p.repositoryIds]}::uuid[])`
  await tx.named('machines.pool_people_clear')`delete from own_machine_pool_people where org_id = ${tx.orgId} and pool_id = ${id} and user_id <> all(${[...p.userIds]}::uuid[])`
  await tx.named('machines.pool_repositories_set')`
    insert into own_machine_pool_repositories (org_id, pool_id, repository_id) select ${tx.orgId}, ${id}, r from unnest(${[...p.repositoryIds]}::uuid[]) r on conflict do nothing`
  await tx.named('machines.pool_people_set')`
    insert into own_machine_pool_people (org_id, pool_id, user_id) select ${tx.orgId}, ${id}, u from unnest(${[...p.userIds]}::uuid[]) u on conflict do nothing`
}

/** Its machines are in no pool any more, and its rules hold no longer. */
export async function removePool(tx: OrgTx, id: string, by: string, at: Date): Promise<void> {
  await tx.named('machines.pool_machines_free')`update own_machines set pool_id = null, updated_at = ${at} where org_id = ${tx.orgId} and pool_id = ${id}`
  await tx.named('machines.pool_remove')`update own_machine_pools set removed_at = ${at}, removed_by = ${by}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

// ---- the workspaces that the rules are about ----

export interface PlacedWorkspace extends Work {
  id: string
  name: string
  kind: MachineKind
  owner: { userId: string; displayName: string | null }
  isRunning: boolean
  /** Where it lies; null: nowhere yet, because it never started. */
  place: Place | null
  /** The pool that it waits for a machine of. */
  waitsFor: string | null
}

interface RawPlaced {
  id: string
  name: string
  kind: MachineKind
  ownerId: string
  ownerName: string | null
  isRunning: boolean
  repositoryIds: string[]
  system: MachineSystem
  machineId: string | null
  machinePoolId: string | null
  waitsFor: string | null
  /** Of one without a machine: it has something in our cloud, or is about to. */
  isInCloud: boolean
}

/** Whether the rules for people ask who owns it: a workspace of a person, or the machine of a thread in one. */
export const isOfPerson = (kind: MachineKind): boolean => kind === 'interactive' || kind === 'thread'

/**
 * The workspaces of the organisation that are not deleted: whose they are, which repositories lie there, and where. The machine of a thread has a copy of the
 * disk of its workspace, and so the repositories of it. `which`: those with these ids; or those that are more than one for Linux in our cloud that no rule
 * names, which is what nearly all of a large company are; null for all.
 */
export async function placedWorkspaces(tx: OrgTx, which: readonly string[] | { notPlain: readonly PoolRule[] } | null = null): Promise<PlacedWorkspace[]> {
  const ids = Array.isArray(which) ? (which as readonly string[]) : null
  const rules = which !== null && 'notPlain' in which ? which.notPlain : null
  // `case` and not `coalesce`, see docs/cloud/database.md, "Writing queries"
  const home = tx.fragment`case when w.thread_of is null then w.id else w.thread_of end`
  const all = (of: (rule: PoolRule) => ReadonlySet<string>) => [...new Set((rules ?? []).flatMap((rule) => [...of(rule)]))]
  const chosen = ids
    ? tx.fragment`and w.id = any(${[...ids]}::uuid[])`
    : rules
      ? tx.fragment`and (w.own_machine_id is not null or w.own_machine_pool_id is not null or w.system <> 'linux' or (w.kind in ('interactive', 'thread') and w.owner_user_id = any(${all((r) => r.userIds)}::uuid[]))
          or ${home} in (select r.workspace_id from workspace_repositories r where r.org_id = ${tx.orgId} and r.repository_id = any(${all((r) => r.repositoryIds)}::uuid[])))`
      : tx.fragment``
  const rows = await tx.named('machines.placed')<RawPlaced>`
    ${ids === null ? tx.fragment`with lies as materialized (select workspace_id, array_agg(repository_id::text) as ids from workspace_repositories where org_id = ${tx.orgId} group by workspace_id)` : tx.fragment``}
    select w.id, w.name, w.kind, coalesce(w.system, 'linux') as system, w.owner_user_id as "ownerId", u.display_name as "ownerName", w.desired_state = 'running' as "isRunning",
      ${ids === null ? tx.fragment`coalesce(lies.ids, '{}')` : tx.fragment`array(select r.repository_id::text from workspace_repositories r where r.org_id = w.org_id and r.workspace_id = ${home})`} as "repositoryIds",
      w.own_machine_id as "machineId", m.pool_id as "machinePoolId", case when w.own_machine_id is null then w.own_machine_pool_id end as "waitsFor",
      w.volume_ref is not null or w.provider_ref is not null or w.thread_of is not null or w.desired_state = 'running' or w.state not in ('stopped', 'pending', 'failed') as "isInCloud"
    from workspaces w left join own_machines m on m.org_id = w.org_id and m.id = w.own_machine_id left join users u on u.id = w.owner_user_id
      ${ids === null ? tx.fragment`left join lies on lies.workspace_id = ${home}` : tx.fragment``}
    where w.org_id = ${tx.orgId} and w.state <> 'deleted' and w.desired_state <> 'deleted' ${chosen}
    order by lower(w.name), w.id`
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    owner: { userId: r.ownerId, displayName: r.ownerName },
    isRunning: r.isRunning,
    repositoryIds: r.repositoryIds,
    system: r.system,
    userId: isOfPerson(r.kind) ? r.ownerId : null,
    place: r.machineId ? { poolId: r.machinePoolId } : r.isInCloud ? 'cloud' : null,
    waitsFor: r.waitsFor,
  }))
}

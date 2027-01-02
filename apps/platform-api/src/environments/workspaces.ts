/**
 * Environments and the workspaces that start from them (MCH-4): from what a new one would start, which began with which, and "Start fresh": a new
 * workspace of the newest build beside an old one, with the same settings.
 *
 * - The old one stays as it is: what was not pushed, the chats and what somebody installed by hand are only there. Its owner deletes it when nothing of
 *   it is needed any more.
 * - The new one takes along what people set up and the runner does not know: who has access, the secrets of the workspace, its skills from the library, its
 *   rule sets. An AI connection that an administrator opened for chosen workspaces is not opened further by somebody else: the page says so.
 * - Only the owner may: the secrets of a workspace are the owner's to give away, and the new one is theirs.
 */
import type { OrgTx } from '@nexgile/db'
import { ownsIt, type EnvironmentChoice, type EnvironmentVersion, type EnvironmentWorkspaces, type WorkspaceEnvironment } from '@nexgile/platform-client'
import { memberAllows, type Standing } from '../authz/policy.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { encodeCursor, type Cursor } from '../modules/orgs/store.ts'
import { notifyAccesses } from '../modules/runners/access.ts'
import { copyAllowances } from '../modules/repository-rights/places.ts'
import { createWorkspace, type WorkspaceAsker } from '../modules/runners/create.ts'
import { getWorkspace, lockWorkspace, workspaceView, type WorkspaceView } from '../modules/runners/store.ts'
import { copyPlaces } from '../modules/personal-secrets/store.ts'
import { chooseBuildOf } from './choose.ts'
import { environmentNameOf, readBuildRow, repositoriesOfEnvironments, uuids, type BuildRow } from './store.ts'
import { buildJson, namesOf } from './view.ts'

/** The environments of these builds, deleted ones too. */
async function versionsOf(tx: OrgTx, builds: readonly BuildRow[]): Promise<Map<string, EnvironmentVersion & { gone: boolean }>> {
  if (builds.length === 0) return new Map()
  const ids = [...new Set(builds.map((b) => b.environmentId))]
  const rows = await tx.named('environments.of_builds')<{ id: string; name: string | null; folder: string; pinned: number | null; gone: boolean }>`
    select e.id, ${environmentNameOf(tx)} as name, e.folder, e.pinned_number as pinned, e.deleted_at is not null as gone from environments e where e.org_id = ${tx.orgId} and e.id = any(${uuids(ids)}::uuid[])`
  const environments = new Map(rows.map((r) => [r.id, r]))
  const repositories = await repositoriesOfEnvironments(tx, ids)
  const names = await namesOf(tx, builds)
  return new Map(
    builds.flatMap((b) => {
      const e = environments.get(b.environmentId)
      return e ? [[b.id, { id: e.id, name: e.name, folder: e.folder, repositories: repositories.get(e.id) ?? [], build: buildJson(b, names), pinned: e.pinned === b.number, gone: e.gone }] as const] : []
    }),
  )
}
const versionOnly = ({ gone: _gone, ...version }: EnvironmentVersion & { gone: boolean }): EnvironmentVersion => version

/** The asked ones that are still connected; 404 when one was never a repository of this organisation. */
async function connectedOnes(tx: OrgTx, repositoryIds: readonly string[]): Promise<string[]> {
  if (repositoryIds.length === 0) return []
  const rows = await tx.named('environments.connected')<{ id: string; isConnected: boolean }>`
    select id, removed_at is null as "isConnected" from repositories where org_id = ${tx.orgId} and id = any(${uuids(repositoryIds)}::uuid[]) order by id`
  if (rows.length < new Set(repositoryIds.map((id) => id.toLowerCase())).size) throw new ApiError('not_found')
  return rows.filter((r) => r.isConnected).map((r) => r.id)
}

export async function environmentChoice(tx: OrgTx, asked: readonly string[]): Promise<EnvironmentChoice> {
  const ids = await connectedOnes(tx, asked)
  const buildId = await chooseBuildOf(tx, ids)
  const build = buildId ? await readBuildRow(tx, buildId) : null
  const version = build ? (await versionsOf(tx, [build])).get(build.id) : undefined
  if (version) {
    const has = new Set(version.build.commits.map((c) => c.repositoryId.toLowerCase()))
    return { environment: versionOnly(version), cloned: ids.filter((id) => !has.has(id)), coming: null }
  }
  // One whose repositories are all chosen, but nothing can start from it yet
  const [coming] = ids.length === 0 ? [] : await tx.named('environments.coming')<{ id: string; name: string | null; folder: string; building: boolean }>`
    select e.id, ${environmentNameOf(tx)} as name, e.folder, exists (select 1 from environment_builds b where b.org_id = e.org_id and b.environment_id = e.id and b.is_active) as building
    from environments e
    where e.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial
      and exists (select 1 from environment_repositories r where r.org_id = e.org_id and r.environment_id = e.id)
      and not exists (select 1 from environment_repositories r where r.org_id = e.org_id and r.environment_id = e.id and r.repository_id <> all(${uuids(ids)}::uuid[]))
    order by building desc, (e.folder = '') desc, e.created_at, e.id limit 1`
  return { environment: null, cloned: ids, coming: coming ? { ...coming, repositories: (await repositoriesOfEnvironments(tx, [coming.id])).get(coming.id) ?? [] } : null }
}

/** The build that a new workspace would start from in place of this one, when it is newer than what this one began with. */
async function newerBuild(tx: OrgTx, ws: WorkspaceView, began: BuildRow | null): Promise<BuildRow | null> {
  // One that lies on a machine of the organisation, or that never had a disk, has nothing to compare; a personal one has no repository
  if (ws.kind !== 'interactive' || ws.ownMachineId || ws.ownMachinePoolId || !ws.volumeRef) return null
  const id = await chooseBuildOf(tx, ws.repositories.filter((r) => !r.removed).map((r) => r.id))
  const build = id && id !== began?.id ? await readBuildRow(tx, id) : null
  if (!build || !began) return build
  const isNewer = build.environmentId === began.environmentId ? build.number > began.number : (build.endedAt?.getTime() ?? 0) > (began.endedAt?.getTime() ?? 0)
  return isNewer ? build : null
}

/** Whether this person may make a new workspace in place of this one. */
const mayStartFresh = (ws: WorkspaceView, who: Standing): boolean => ownsIt(ws.myAccess ? { role: ws.myAccess } : null) && memberAllows(who, 'workspace.create') && ws.desiredState !== 'deleted' && ws.state !== 'deleting'

export async function environmentOfWorkspace(tx: OrgTx, ws: WorkspaceView, who: Standing, now: Date): Promise<WorkspaceEnvironment> {
  const [row] = await tx.named('environments.began_with')<{ id: string | null }>`select environment_build_id as id from workspaces where org_id = ${tx.orgId} and id = ${ws.id}`
  const began = row?.id ? await readBuildRow(tx, row.id) : null
  const newer = await newerBuild(tx, ws, began)
  const versions = await versionsOf(tx, [began, newer].filter((b) => b !== null))
  const mayStart = newer !== null && mayStartFresh(ws, who)
  return {
    began: (began && versions.get(began.id)) ?? null,
    newer: newer && versions.has(newer.id) ? versionOnly(versions.get(newer.id)!) : null,
    mayStartFresh: mayStart,
    fresh: mayStart ? { ...(await whatComesAlong(tx, ws, now)), removed: ws.repositories.filter((r) => r.removed).length } : null,
  }
}

/** The owner of the workspace is the one who asks, and owns the new one too. */
async function whatComesAlong(tx: OrgTx, { id: workspaceId, ownerUserId }: Pick<WorkspaceView, 'id' | 'ownerUserId'>, now: Date): Promise<Omit<NonNullable<WorkspaceEnvironment['fresh']>, 'removed'>> {
  const [n] = await tx.named('environments.comes_along')<Omit<NonNullable<WorkspaceEnvironment['fresh']>, 'removed'>>`
    select
      (select count(*)::int from (select org_id, workspace_id, user_id from workspace_access union all select org_id, workspace_id, user_id from workspace_access_held) a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
        where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and a.user_id <> ${ownerUserId}) as people,
      (select count(*)::int from secrets s where s.org_id = ${tx.orgId} and s.scope = 'workspace' and s.workspace_id = ${workspaceId} and (s.expires_at is null or s.expires_at > ${now})) as secrets,
      (select count(*)::int from library_skill_installs i where i.org_id = ${tx.orgId} and i.workspace_id = ${workspaceId}) as skills,
      (select count(*)::int from org_rule_set_places p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.task is null) as "ruleSets",
      (select count(*)::int from org_ai_connection_workspaces c where c.org_id = ${tx.orgId} and c.workspace_id = ${workspaceId}) as connections`
  return n!
}

/** Makes the new workspace, in the caller's transaction. The caller calls `kick` after its commit. */
export async function startFresh(deps: AppDeps, tx: OrgTx, who: Standing, asker: WorkspaceAsker, workspaceId: string, name: string): Promise<string> {
  // The members before the workspace, in the order of their ids: as a removal of one of them does it (modules/runners/access.ts)
  await tx.named('environments.fresh_members')`
    select 1 from memberships m where m.org_id = ${tx.orgId} and (m.user_id = ${asker.userId} or exists (select 1 from workspace_access a where a.org_id = m.org_id and a.workspace_id = ${workspaceId} and a.user_id = m.user_id)
      or exists (select 1 from workspace_access_held a where a.org_id = m.org_id and a.workspace_id = ${workspaceId} and a.user_id = m.user_id))
    order by m.user_id for share of m`
  await lockWorkspace(tx, workspaceId)
  const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
  const view = ws ? await workspaceView(tx, workspaceId, asker.userId, who) : null
  if (!view?.myAccess) throw new ApiError('not_found')
  if (!mayStartFresh(view, who)) throw new ApiError('forbidden', 'Only the owner of a workspace can start fresh from it.', { details: { reason: 'not_workspace_owner' } })
  const at = new Date(deps.now())
  const { newer, fresh } = await environmentOfWorkspace(tx, view, who, at)
  if (!newer || !fresh) throw new ApiError('conflict', 'There is no newer version to start from.', { details: { reason: 'nothing_newer' } })
  const { id } = await createWorkspace(deps, tx, asker, {
    personal: false, name, repositoryIds: view.repositories.filter((r) => !r.removed).map((r) => r.id), resourceClass: view.resourceClass, idleStopMinutes: view.idleStopMinutes, timeZone: view.timeZone, runsOn: 'cloud',
    system: view.system,
    freshFrom: workspaceId,
  })
  const audit = { orgId: tx.orgId, actor: asker.audit, target: { type: 'workspace', id }, outcome: 'success' as const, requestId: asker.requestId, ip: asker.ip, userAgent: asker.userAgent }
  // CTL-5: those too for whom the old one is closed now, and what an owner allowed them there
  const people = await tx.named('environments.fresh_people')<{ userId: string; role: 'editor' | 'viewer' }>`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    select ${id}, a.org_id, a.user_id, a.role, ${asker.userId}, ${at}
    from (select org_id, workspace_id, user_id, role from workspace_access union all select org_id, workspace_id, user_id, role from workspace_access_held) a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
    where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId} and a.user_id <> ${asker.userId}
    on conflict do nothing returning user_id as "userId", role`
  await deps.auditSink.recordAll(people.map(({ userId, role }) => ({ ...audit, action: 'workspace.access_granted', details: { user_id: userId, role } })), tx)
  await notifyAccesses(tx, people.map((p) => ({ ...p, workspaceId: id })))
  await copyAllowances(tx, workspaceId, id)
  await deps.rights.settleIn(tx, { workspaceId: id })
  await deps.keys.secrets.copyToWorkspace(tx, { userId: asker.userId, requestId: asker.requestId ?? '', ip: asker.ip ?? '', userAgent: asker.userAgent }, workspaceId, id)
  await copyPlaces(tx, workspaceId, id)
  await tx.named('environments.fresh_skills')`
    insert into library_skill_installs (id, org_id, skill_id, workspace_id, installed_by)
    select gen_random_uuid(), i.org_id, i.skill_id, ${id}, ${asker.userId} from library_skill_installs i where i.org_id = ${tx.orgId} and i.workspace_id = ${workspaceId} on conflict do nothing`
  await tx.named('environments.fresh_rules')`
    insert into org_rule_set_places (org_id, id, set_id, workspace_id, given_by, given_at)
    select p.org_id, gen_random_uuid(), p.set_id, ${id}, ${asker.userId}, ${at} from org_rule_set_places p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and p.task is null on conflict do nothing`
  return id
}

/** The workspaces that began with a build of this environment, the newest first: those that this person may see, and how many others there are. */
export async function workspacesFrom(tx: OrgTx, environmentId: string, q: { viewerId: string; who: Standing; limit: number; cursor: Cursor | null }): Promise<EnvironmentWorkspaces> {
  const all = memberAllows(q.who, 'workspace.manage')
  const from = tx.fragment`
    from workspaces w join environment_builds b on b.org_id = w.org_id and b.id = w.environment_build_id left join workspace_access a on a.org_id = w.org_id and a.workspace_id = w.id and a.user_id = ${q.viewerId}
    where w.org_id = ${tx.orgId} and b.environment_id = ${environmentId} and w.kind = 'interactive' and w.desired_state <> 'deleted' and w.state <> 'deleted'`
  const rows = await tx.named('environments.workspaces_list')<{
    id: string; name: string; state: EnvironmentWorkspaces['items'][number]['state']; ownerId: string | null; owner: string | null; number: number; createdAt: Date; lastActiveAt: Date | null; mayOpen: boolean; us: string
  }>`
    select w.id, w.name, w.state, w.owner_user_id as "ownerId", (select u.display_name from users u where u.id = w.owner_user_id) as owner, b.number, w.created_at as "createdAt", w.last_active_at as "lastActiveAt",
      a.user_id is not null as "mayOpen", (extract(epoch from w.created_at) * 1000000)::bigint::text as us
    ${from} and (${all} or a.user_id is not null)
      and (${q.cursor?.us ?? null}::bigint is null or (w.created_at, w.id) < (to_timestamp(0) + ${q.cursor?.us ?? null}::bigint * interval '1 microsecond', ${q.cursor?.id ?? null}::uuid))
    order by w.created_at desc, w.id desc limit ${q.limit + 1}`
  const [hidden] = await tx.named('environments.workspaces_hidden')<{ n: number }>`select count(*)::int as n ${from} and not (${all} or a.user_id is not null)`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  return {
    items: page.map((r) => ({
      id: r.id, name: r.name, state: r.state, owner: r.ownerId ? { userId: r.ownerId, displayName: r.owner?.slice(0, 200) ?? null } : null, number: r.number, createdAt: r.createdAt.toISOString(),
      lastActiveAt: r.lastActiveAt?.toISOString() ?? null, mayOpen: r.mayOpen,
    })),
    nextCursor: rows.length > page.length && last ? encodeCursor(last.us, last.id) : null,
    others: hidden?.n ?? 0,
  }
}

/**
 * The branches of a project in the database (BLD-8; migration 0578_studio_branches.sql says what each column is for). A branch is a row of
 * `studio_projects` with `branch_of`, and a row here. The rules are in service.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_MAIN_BRANCH, STUDIO_PROJECT_LIMITS as L, type StudioBranch, type StudioGitMode, type StudioMadeBy } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'

const DAY_MS = 86_400_000

export interface BranchRow {
  id: string
  name: string
  /** The project of the main branch: itself for that one. */
  mainId: string
  isMain: boolean
  version: number
  madeFrom: string | null
  madeFromName: string | null
  madeFromVersion: number | null
  madeBy: string | null
  madeByName: string | null
  madeAt: Date
  /** The version of the main one that it had when it was made. */
  mainVersion: number
  ahead: number
  behind: number
  /** Its own rules, or because it is a later step of the way of the organisation (../ways/). */
  isProtected: boolean
  mayRelease: boolean
  /** Its own rules alone. */
  ownRules: { isProtected: boolean; mayRelease: boolean }
  /** Which step it is. Null: the project goes no way. `nth` 0: the one where people work. */
  step: { id: string; name: string; nth: number } | null
  changedAt: Date
  changedBy: string | null
  changedByName: string | null
  changedMadeBy: StudioMadeBy
  message: string
  changedFiles: number
  deletedAt: Date | null
  deletedBy: string | null
  deletedByName: string | null
  /** Its place in the repository; null when it has none. */
  git: { branch: string; mode: StudioGitMode; state: NonNullable<StudioBranch['git']>['state'] } | null
}

export const branchJson = (b: BranchRow, mayRelease: boolean, mayEdit: boolean): StudioBranch => ({
  id: b.id,
  name: b.name,
  isMain: b.isMain,
  version: b.version,
  madeFrom: b.madeFromName === null || b.madeFromVersion === null ? null : { id: b.madeFrom, name: b.madeFromName, version: b.madeFromVersion },
  madeBy: person(b.madeBy, b.madeByName),
  madeAt: b.madeAt.toISOString(),
  lastChange: { at: b.changedAt.toISOString(), by: person(b.changedBy, b.changedByName), madeBy: b.changedMadeBy, message: b.message, changedFiles: b.changedFiles },
  ahead: b.ahead,
  behind: b.behind,
  step: b.step && { id: b.step.id, name: b.step.name, protects: b.isProtected && !b.ownRules.isProtected, releases: b.mayRelease && !b.ownRules.mayRelease },
  protected: b.isProtected,
  mayRelease: b.mayRelease,
  git: b.git && { branch: b.git.branch, state: b.git.state },
  mayChange: mayEdit && (mayRelease || !b.isProtected),
  deleted: b.deletedAt ? { at: b.deletedAt.toISOString(), by: person(b.deletedBy, b.deletedByName), goneAt: new Date(b.deletedAt.getTime() + L.deletedDays * DAY_MS).toISOString() } : null,
})

/** The name that the main branch gets when a project gets its second one: that of its branch in Git, or `main`. */
const NAME = (tx: OrgTx) => tx.fragment`coalesce(p.branch_name, (select l.branch from studio_git_links l where l.org_id = p.org_id and l.project_id = p.id), ${STUDIO_MAIN_BRANCH})`

/** As the page of the project's repository says it (`connectionJson` in ../git/service.ts), but a branch that only waits for the one it was made from is `working`: nobody has to do anything about it. */
const GIT_STATE = (tx: OrgTx) => tx.fragment`case when g.problem->>'code' = 'branch_gone' and g.asked = g.done then 'gone' when g.problem->>'code' = 'main_first' then 'working' when g.problem is not null and (g.asked = g.done or g.problem->>'retryAt' is not null) then 'stopped'
  when g.asked <> g.done then 'working' when (g.request->>'open')::boolean and (g.place->>'commit' is null or g.place->>'together' is not null or (g.place->>'version')::int <> p.version) then 'waiting' else 'in_step' end`

/** Which step of the way this branch is, as JSON. */
const STEP = (tx: OrgTx) => tx.fragment`studio_step_of(p.org_id, coalesce(p.branch_of, p.id), ${NAME(tx)}, p.branch_of is null)`
/** A branch of a later step is protected, and may be released when the step has an area. The way holds as soon as the project has a second branch: before that there is only one place where people work. */
const IS_PROTECTED = (tx: OrgTx) => tx.fragment`(coalesce(b.is_protected, false) or (b.project_id is not null and coalesce((w.step->>'nth')::int, 0) > 0))`
const MAY_RELEASE = (tx: OrgTx) => tx.fragment`(coalesce(b.may_release, p.branch_of is null) or ((w.step->>'nth')::int > 0 and jsonb_array_length(w.step->'places') > 0))`

const branchesWith = (tx: OrgTx) => tx.fragment`
  p.id, ${NAME(tx)} as name, coalesce(p.branch_of, p.id) as "mainId", p.branch_of is null as "isMain", p.version, b.made_from as "madeFrom", b.made_from_name as "madeFromName", b.made_from_version as "madeFromVersion",
  p.created_by as "madeBy", c.display_name as "madeByName", p.created_at as "madeAt", coalesce(b.main_version, 0) as "mainVersion",
  case when p.branch_of is null then 0 else coalesce(b.ahead_then, b.ahead_before) + (select count(*)::int from studio_versions a where a.org_id = p.org_id and a.project_id = p.id and a.version > coalesce(b.counted_own, b.own_version)) end as ahead,
  case when p.branch_of is null then 0 else coalesce(b.behind_then, 0) + (select count(*)::int from studio_versions a where a.org_id = p.org_id and a.project_id = p.branch_of and a.version > coalesce(b.counted_main, b.main_version)) end as behind,
  ${IS_PROTECTED(tx)} as "isProtected", coalesce(${MAY_RELEASE(tx)}, false) as "mayRelease",
  jsonb_build_object('isProtected', coalesce(b.is_protected, false), 'mayRelease', coalesce(b.may_release, p.branch_of is null)) as "ownRules",
  case when w.step is null then null else jsonb_build_object('id', w.step->'id', 'name', w.step->'name', 'nth', w.step->'nth') end as step,
  v.created_at as "changedAt", v.created_by as "changedBy", u.display_name as "changedByName", v.made_by as "changedMadeBy", v.message, v.changed_count as "changedFiles",
  p.deleted_at as "deletedAt", p.deleted_by as "deletedBy", d.display_name as "deletedByName",
  case when g.project_id is null then null else jsonb_build_object('branch', g.branch, 'mode', g.mode, 'state', ${GIT_STATE(tx)}) end as git
  from studio_projects p left join studio_branches b on b.org_id = p.org_id and b.project_id = p.id cross join lateral (select ${STEP(tx)} as step) w join studio_versions v on v.org_id = p.org_id and v.project_id = p.id and v.version = p.version
    left join users c on c.id = p.created_by left join users u on u.id = v.created_by left join users d on d.id = p.deleted_by
    left join studio_git_links g on g.org_id = p.org_id and g.project_id = p.id`

/** All branches of a project: the main one first, then the one that changed last. With `deletedSince` also those that somebody deleted since then. */
export function listBranches(tx: OrgTx, mainId: string, deletedSince: Date | null = null): Promise<BranchRow[]> {
  return tx.named('studio.branches.list')<BranchRow>`
    select ${branchesWith(tx)} where p.org_id = ${tx.orgId} and (p.id = ${mainId} or p.branch_of = ${mainId}) and (p.deleted_at is null or p.deleted_at >= ${deletedSince}::timestamptz)
    order by p.branch_of is not null, coalesce(p.deleted_at, p.updated_at) desc, p.id`
}

export async function findBranch(tx: OrgTx, id: string): Promise<BranchRow | null> {
  const [row] = await tx.named('studio.branches.get')<BranchRow>`select ${branchesWith(tx)} where p.org_id = ${tx.orgId} and p.id = ${id}`
  return row ?? null
}

/** The project of the main branch: itself for a main one. Null: there is no such project for the reader. */
export async function mainOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('studio.branches.main_of')<{ id: string }>`select coalesce(branch_of, id) as id from studio_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.id ?? null
}

export interface OwnBranch {
  name: string
  mainId: string
  isMain: boolean
  count: number
  isProtected: boolean
  mayRelease: boolean
}
/** Which branch of its project this is. Null: the project has never had a second one. */
export async function ownBranch(tx: OrgTx, projectId: string): Promise<OwnBranch | null> {
  const [row] = await tx.named('studio.branches.own')<OwnBranch>`
    select ${NAME(tx)} as name, coalesce(p.branch_of, p.id) as "mainId", p.branch_of is null as "isMain", ${IS_PROTECTED(tx)} as "isProtected", coalesce(${MAY_RELEASE(tx)}, false) as "mayRelease",
      (select count(*)::int from studio_projects o where o.org_id = p.org_id and (o.branch_of = coalesce(p.branch_of, p.id) or o.id = case when p.branch_of is null then p.id else p.branch_of end) and o.deleted_at is null) as count
    from studio_projects p left join studio_branches b on b.org_id = p.org_id and b.project_id = p.id cross join lateral (select ${STEP(tx)} as step) w
    where p.org_id = ${tx.orgId} and p.id = ${projectId} and (p.branch_of is not null or b.project_id is not null)`
  return row ?? null
}

/** Writes the row of the main branch, when a project gets its second one or somebody says what holds for it. */
export async function beginBranches(tx: OrgTx, mainId: string): Promise<void> {
  await tx.named('studio.branches.name_main')`update studio_projects p set branch_name = ${NAME(tx)} where p.org_id = ${tx.orgId} and p.id = ${mainId} and p.branch_name is null`
  await tx.named('studio.branches.begin')`
    insert into studio_branches (org_id, project_id, may_release, made_by, made_at) select org_id, id, true, created_by, created_at from studio_projects where org_id = ${tx.orgId} and id = ${mainId} on conflict do nothing`
}

export interface NewBranch {
  id: string
  name: string
  mainId: string
  from: Pick<BranchRow, 'id' | 'name'>
  fromVersion: number
  mainVersion: number
  userId: string | null
  at: Date
}
/** The project of a new branch, as large as the version that it is made from, with the files of that version as its first one. */
export async function insertBranch(tx: OrgTx, b: NewBranch): Promise<void> {
  await tx.named('studio.branches.insert_project')`
    insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, created_at, updated_at, access, unit_id, branch_of, branch_name)
    select ${b.id}, m.org_id, m.title, m.description, 1, v.file_count, v.size_bytes, v.size_bytes, ${b.userId}, ${b.at}, ${b.at}, m.access, m.unit_id, m.id, ${b.name}
    from studio_projects m join studio_versions v on v.org_id = m.org_id and v.project_id = ${b.from.id} and v.version = ${b.fromVersion} where m.org_id = ${tx.orgId} and m.id = ${b.mainId}`
  await tx.named('studio.branches.insert')`
    insert into studio_branches (org_id, project_id, made_from, made_from_name, made_from_version, main_version, own_version, made_by, made_at)
    values (${tx.orgId}, ${b.id}, ${b.from.id}, ${b.from.name}, ${b.fromVersion}, ${b.mainVersion}, 1, ${b.userId}, ${b.at})`
}

export async function renameBranch(tx: OrgTx, id: string, name: string): Promise<void> {
  await tx.named('studio.branches.rename')`update studio_projects set branch_name = ${name} where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('studio.branches.rename_made_from')`update studio_branches set made_from_name = ${name} where org_id = ${tx.orgId} and made_from = ${id}`
}

export async function setRules(tx: OrgTx, id: string, to: { isProtected: boolean; mayRelease: boolean }): Promise<void> {
  await tx.named('studio.branches.set_rules')`update studio_branches set is_protected = ${to.isProtected}, may_release = ${to.mayRelease} where org_id = ${tx.orgId} and project_id = ${id}`
}

/** Deletes the branches of a project with it, or brings those back that went with it: the others were deleted before, by somebody else. */
export async function markAllDeleted(tx: OrgTx, mainId: string, by: { userId: string | null; at: Date } | { back: Date }): Promise<void> {
  if ('back' in by) {
    await tx.named('studio.branches.all_back')`update studio_projects set deleted_at = null, deleted_by = null where org_id = ${tx.orgId} and branch_of = ${mainId} and deleted_at = ${by.back}`
    return
  }
  await tx.named('studio.branches.all_gone')`update studio_projects set deleted_at = ${by.at}, deleted_by = ${by.userId} where org_id = ${tx.orgId} and branch_of = ${mainId} and deleted_at is null`
}

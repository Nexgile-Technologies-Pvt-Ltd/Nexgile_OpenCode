/**
 * Which projects are in a programme (SGN-4, `programme_projects`), and what a reader may know of each. A programme is a
 * project of the kind `programme`: everything it has of its own (documents, members, search) is read by the project's
 * code. Being in one gives no right: `programmeProjects` looks at the reader's role on every project, and without one
 * their name, whether they are archived and whether they publish their numbers is all it answers.
 */
import type { OrgTx, SpecProjectRow } from '@nexgile/db'
import type { OrgRole, ProgrammeListItem, ProgrammeProject, ProjectProgramme } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { combineRoles, viewableProjectCondition, type SpecsRole } from '../authz.ts'
import { projectJson } from '../http.ts'
import { getProject, PROJECT_COLUMNS } from '../store.ts'

export const PROGRAMMES_FLAG = 'specs.programmes'

const iso = (d: Date): string => new Date(d).toISOString()

/** SGN-4.2: the project is a programme (what an Ask the agent turn is told of its tools depends on it). */
export async function isProgramme(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.programmes.is')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and kind = 'programme'`
  return row !== undefined
}

/** The live programme with this id; 404 for anything else, a project too. */
export async function requireProgramme(tx: OrgTx, programmeId: string, opts: { forUpdate?: boolean } = {}): Promise<SpecProjectRow> {
  const found = await getProject(tx, programmeId, opts)
  if (found?.kind !== 'programme') throw new ApiError('not_found')
  return found
}

/** What the person is in the organisation; 404 for nobody of it. */
export async function orgRoleOf(tx: OrgTx, userId: string): Promise<OrgRole> {
  const [me] = await tx.named('specs.programmes.org_role')<{ role: OrgRole }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!me) throw new ApiError('not_found')
  return me.role
}

/** The live programmes the person can open, by name. */
export async function listProgrammes(tx: OrgTx, userId: string, orgRole: OrgRole): Promise<ProgrammeListItem[]> {
  const rows = await tx.named('specs.programmes.list')<SpecProjectRow & { projectRole: SpecsRole | null; projectsCount: number }>`
    with mine as (
      select p.id as programme_id, pm.role as project_role, (select count(*)::int from programme_projects pp where pp.org_id = p.org_id and pp.programme_id = p.id) as projects
      from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
      where p.org_id = ${tx.orgId} and p.kind = 'programme' and p.archived_at is null and ${viewableProjectCondition(tx, orgRole)}
    )
    select ${PROJECT_COLUMNS(tx)}, mine.project_role as "projectRole", mine.projects as "projectsCount"
    from spec_projects join mine on mine.programme_id = id order by lower(name), id`
  return rows.map((r) => ({ ...projectJson(r), myRole: combineRoles(orgRole, r.projectRole, r.visibility)!, projectsCount: r.projectsCount }))
}

/** The projects of a programme by name, each with what `userId` may know of it. */
export async function programmeProjects(tx: OrgTx, programmeId: string, userId: string): Promise<ProgrammeProject[]> {
  const orgRole = await orgRoleOf(tx, userId)
  const rows = await tx.named('specs.programmes.projects')<{
    id: string
    name: string
    key: string
    visibility: 'private' | 'organisation'
    projectRole: SpecsRole | null
    archived: boolean
    publishes: boolean
    addedAt: Date
  }>`
    select p.id, p.name, p.key, p.visibility, pm.role as "projectRole", p.archived_at is not null as archived, pp.publishes, pp.added_at as "addedAt"
    from programme_projects pp
    join spec_projects p on p.org_id = pp.org_id and p.id = pp.project_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where pp.org_id = ${tx.orgId} and pp.programme_id = ${programmeId}
    order by lower(p.name), p.id`
  return rows.map((r) => {
    // an archived project has no pages, whoever asks
    const myRole = r.archived ? null : combineRoles(orgRole, r.projectRole, r.visibility)
    return { id: r.id, name: r.name, key: myRole ? r.key : null, myRole, archived: r.archived, publishes: r.publishes, addedAt: iso(r.addedAt) }
  })
}

/** The live programmes a project is in, by name; a programme's key only for a reader with a role on it. */
export async function programmesOf(tx: OrgTx, projectId: string, userId: string): Promise<ProjectProgramme[]> {
  const orgRole = await orgRoleOf(tx, userId)
  const rows = await tx.named('specs.programmes.of_project')<{
    id: string
    name: string
    key: string
    visible: boolean | null
    publishes: boolean
    addedAt: Date
    addedByName: string | null
  }>`
    select p.id, p.name, p.key, ${viewableProjectCondition(tx, orgRole)} as visible, pp.publishes, pp.added_at as "addedAt", u.display_name as "addedByName"
    from programme_projects pp
    join spec_projects p on p.org_id = pp.org_id and p.id = pp.programme_id and p.archived_at is null
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    left join users u on u.id = pp.added_by
    where pp.org_id = ${tx.orgId} and pp.project_id = ${projectId}
    order by lower(p.name), p.id`
  return rows.map((r) => ({ id: r.id, name: r.name, key: r.visible ? r.key : null, publishes: r.publishes, addedAt: iso(r.addedAt), addedByName: r.addedByName?.slice(0, 200) ?? null }))
}

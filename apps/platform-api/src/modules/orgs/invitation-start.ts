/**
 * What an invited person sees first (docs/cloud/organisations-and-roles.md#what-they-see-first): a spec, or an agent of
 * Studio, that whoever invites them names. The first page shows it to the new member in their first week.
 *
 * Every member sees Studio's agents, except those that only some people see (ORG-1): whoever invites gives access to one of those in the
 * project itself, and until then the new member's first page leaves it out. A spec is in a project, and a member of the organisation can at most read the
 * projects that are open to all: so whoever accepts an invitation that names a spec gets a role on its project, Editor for
 * an Editor and Viewer for a Viewer of a private one. Only owners and administrators invite (`member.invite`), and they
 * manage the members of every project, so nothing is given that they could not give on the project's own page. An
 * administrator needs no role there: they have one on every project.
 */
import type { OrgTx } from '@nexgile/db'
import { INVITATION_START_LIMIT as LIMIT, type InvitableRole, type InvitationStartChoice, type InvitationStartRef, type OrgHomeWelcomeEntry, type SpecsRole } from '@nexgile/platform-client'
import { roleAllows } from '../../authz/policy.ts'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { effectiveRole, findOpenProject, roleAllowsSpecs, viewableProjectCondition } from '../../specs/authz.ts'
import { memberRole, putMember, type SpecsChangeActor, type SpecsContext } from '../../specs/store.ts'
import type { HomePerson } from '../home/waiting.ts'

type Deps = Pick<AppDeps, 'now' | 'flags'>

/** For how long the first page names who invited the person. */
const WELCOME_DAYS = 7

const isOn = (deps: Deps, tx: OrgTx, userId: string, kind: InvitationStartRef['kind']) =>
  deps.flags.isEnabled(kind === 'spec' ? 'specs.enabled' : 'studio.enabled', { orgId: tx.orgId, userId })

/** What an invitation can name, the newest first: only products that are on for the person who invites. */
export async function invitationStarts(tx: OrgTx, deps: Deps, person: HomePerson): Promise<InvitationStartChoice[]> {
  const specs = isOn(deps, tx, person.userId, 'spec')
    ? await tx.named('orgs.invite_start_specs')<Omit<InvitationStartChoice, 'kind'>>`
        select s.id, left(s.title, 200) as name, left(p.name, 200) as place, p.visibility = 'private' as "isPrivate"
        from specs s
        join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
        left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
        where s.org_id = ${tx.orgId} and s.deleted_at is null and ${viewableProjectCondition(tx, person.role)}
        order by s.updated_at desc, s.id limit ${LIMIT.spec}`
    : []
  const agents = isOn(deps, tx, person.userId, 'agent')
    ? await tx.named('orgs.invite_start_agents')<{ id: string; name: string; isPrivate: boolean }>`
        select id, left(title, 200) as name, access = 'people' or unit_id is not null as "isPrivate" from studio_projects where org_id = ${tx.orgId} and deleted_at is null
        order by updated_at desc, id limit ${LIMIT.agent}`
    : []
  return [...specs.map((s) => ({ kind: 'spec' as const, ...s })), ...agents.map((a) => ({ kind: 'agent' as const, ...a, place: null }))]
}

/** The project of a spec that is still there and can be changed; null otherwise. */
async function projectOfSpec(tx: OrgTx, specId: string) {
  const rows = await tx.named('orgs.invite_start_spec')<{ projectId: string }>`
    select project_id::text as "projectId" from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  return rows[0] ? findOpenProject(tx, rows[0].projectId) : null
}

/** 400 for a spec or an agent that is not there (any more), or whose product is off for the person who invites. */
export async function checkInvitationStart(tx: OrgTx, deps: Deps, userId: string, start: InvitationStartRef): Promise<void> {
  const found = isOn(deps, tx, userId, start.kind) && (start.kind === 'spec'
    ? (await projectOfSpec(tx, start.id)) !== null
    : (await tx.named('orgs.invite_start_agent')`select 1 from studio_projects where org_id = ${tx.orgId} and id = ${start.id} and deleted_at is null`).length > 0)
  if (!found) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.start.id', message: 'is not there any more' }] })
}

/**
 * Lets a new member into the project of the spec that their invitation named, in the transaction that made them a member.
 * A spec that is gone, a project that is full or a role they have already changes nothing: joining never fails for it.
 */
export async function letIntoStart(tx: OrgTx, sctx: SpecsContext, actor: SpecsChangeActor, member: { role: InvitableRole; start: InvitationStartRef | null }): Promise<void> {
  if (member.start?.kind !== 'spec' || member.role === 'admin') return
  const project = await projectOfSpec(tx, member.start.id)
  if (!project || (member.role === 'viewer' && project.visibility === 'organisation') || (await memberRole(tx, project.id, actor.userId))) return
  const role: SpecsRole = member.role === 'editor' ? 'editor' : 'viewer'
  try {
    await putMember(tx, sctx, actor, project.id, actor.userId, role)
  } catch (error) {
    // refused before anything was written
    if (!(error instanceof ApiError)) throw error
  }
}

interface WelcomeRow {
  invitedBy: string | null
  kind: InvitationStartRef['kind'] | null
  id: string | null
}

/** Who invited the person in the last week, and what they were invited to see when they can (still) open it; null for everybody else. */
export async function welcomeFor(tx: OrgTx, deps: Deps, person: HomePerson): Promise<OrgHomeWelcomeEntry | null> {
  const rows = await tx.named('home.welcome')<WelcomeRow>`
    select left(u.display_name, 200) as "invitedBy", i.start_kind as kind, i.start_id::text as id
    from invitations i
    join organizations o on o.id = i.org_id and not o.personal
    left join users u on u.id = i.invited_by and u.deleted_at is null
    where i.org_id = ${tx.orgId} and i.accepted_by = ${person.userId} and i.accepted_at > ${new Date(deps.now() - WELCOME_DAYS * 86_400_000)}
    order by i.accepted_at desc limit 1`
  const row = rows[0]
  if (!row) return null
  return { invitedBy: row.invitedBy, start: row.kind && row.id ? await startOf(tx, deps, person, { kind: row.kind, id: row.id }) : null }
}

async function startOf(tx: OrgTx, deps: Deps, person: HomePerson, { kind, id }: InvitationStartRef): Promise<OrgHomeWelcomeEntry['start']> {
  if (!isOn(deps, tx, person.userId, kind)) return null
  if (kind === 'agent') {
    const agent = (await tx.named('home.welcome_agent')<{ name: string }>`select left(title, 200) as name from studio_projects where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`)[0]
    const standing = { role: person.role, studioProject: await studioProjectGrant(tx, id, person.userId, person.role) }
    return agent ? { kind, studioProjectId: id, name: agent.name, mayWrite: allowsInProject(standing, 'studio.package.edit') } : null
  }
  const spec = (await tx.named('home.welcome_spec')<{ projectId: string; projectKey: string; projectName: string; specSlug: string; specName: string }>`
    select p.id::text as "projectId", p.key as "projectKey", left(p.name, 200) as "projectName", s.slug as "specSlug", left(s.title, 200) as "specName"
    from specs s
    join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
    where s.org_id = ${tx.orgId} and s.id = ${id} and s.deleted_at is null and ${viewableProjectCondition(tx, person.role)}`)[0]
  if (!spec) return null
  const { projectId, ...fields } = spec
  const project = await findOpenProject(tx, projectId)
  const role = project && (await effectiveRole(tx, person, project))
  return { kind, ...fields, mayWrite: role !== null && roleAllowsSpecs(role, 'document.edit') }
}

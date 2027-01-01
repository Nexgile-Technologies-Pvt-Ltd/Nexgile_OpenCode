/**
 * CWK-1: what a Cowork workspace knows of Specs by itself, and who there gets it.
 *
 * A workspace whose repositories are connected to projects gives each person in it those of the projects that they can open
 * (`specsOfWorkspace`), and an access for the calls of their sessions (`modules/oauth/cowork.ts`). The person always counts,
 * never the workspace: a project they cannot open is not named, not even as one that is there.
 *
 * A person's own workspace, the one that Cowork makes for their chats, has no repository to go by. While it has none that is
 * connected to a project they can open, it knows the projects that they can open, the last worked on first (`projectsOfPerson`).
 *
 * Who a runner may ask for (`worksHere`): somebody on the workspace's access list now, who is its owner, was connected to it
 * in the last 24 hours (with the browser, the app, or SSH from their own computer, CLI-4), or asked for a cloud run or a
 * thread from outside (DOR-1) in it that works or ended in the last 24 hours. A runner that was taken over by what runs in it
 * can so not read as a colleague who has a place in the workspace and is not there.
 *
 * Every call with such an access is checked again (`coworkCall`, from mcp/route.ts): the operator's switch
 * (`specs.cowork_connected`), the organisation's setting (`settings.specs.cowork`), and that the person still has a role on
 * the workspace. What they may read and change is decided by each tool, with their role in the project at that moment.
 *
 * docs/security/cowork-specs-access.md says what this protects against.
 */
import { asReader, type Db, type OrgTx } from '@nexgile/db'
import { ownsIt } from '@nexgile/platform-client'
import { SPECS_ACCESS_PROJECTS_MAX, type RunnerSpecsProject } from '@nexgile/platform-client/internal'
import { standingIn, type Who } from '../authz/own-roles.ts'
import type { FlagService } from '../flags/flags.ts'
import { placeFor } from '../modules/runners/access.ts'
import { personalWorkspaceId } from '../modules/runners/store.ts'
import { viewableProjectCondition } from '../specs/authz.ts'

export const COWORK_SPECS_FLAG = 'specs.cowork_connected' as const

/** How long after somebody left a workspace (or after their run ended there) their sessions still get an access. */
export const COWORK_PRESENCE_HOURS = 24

export interface CoworkDeps {
  db: Db
  flags: Pick<FlagService, 'isEnabled'>
}

/** Who switched it off; null: it is on. */
export type OffBy = 'operator' | 'organisation' | null

/** Whether the specs in Cowork are switched off for this person in the transaction's organisation, and by whom. */
export async function offBy(flags: CoworkDeps['flags'], tx: OrgTx, userId: string): Promise<OffBy> {
  const scope = { orgId: tx.orgId, userId }
  if (!flags.isEnabled('specs.enabled', scope) || !flags.isEnabled('specs.mcp', scope) || !flags.isEnabled(COWORK_SPECS_FLAG, scope)) return 'operator'
  const [org] = await tx.named('cowork.specs_setting')<{ enabled: unknown }>`
    select settings->'specs'->'cowork' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return org?.enabled === false ? 'organisation' : null
}

/** Whether a runner may ask for something as this person: see the head of this file. */
export async function worksHere(tx: OrgTx, workspaceId: string, userId: string, now: Date): Promise<boolean> {
  const place = await placeFor(tx, workspaceId, userId)
  if (place === null) return false
  if (ownsIt(place)) return true
  const since = new Date(now.getTime() - COWORK_PRESENCE_HOURS * 3_600_000)
  const [row] = await tx.named('cowork.present')<{ present: boolean }>`
    select exists (
        select 1 from gateway_connections c
        where c.org_id = ${tx.orgId} and c.workspace_id = ${workspaceId} and c.user_id = ${userId} and (c.closed_at is null or c.closed_at > ${since}))
      or exists (
        select 1 from tunnel_visits v
        where v.org_id = ${tx.orgId} and v.workspace_id = ${workspaceId} and v.user_id = ${userId} and v.last_at > ${since})
      or exists (
        select 1 from work_item_runs r
        where r.org_id = ${tx.orgId} and r.workspace_id = ${workspaceId} and r.requested_by = ${userId} and (r.finished_at is null or r.finished_at > ${since}))
      or exists (
        select 1 from cowork_threads t
        where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.acts_for = ${userId} and t.is_followed and (t.ended_at is null or t.ended_at > ${since})) as present`
  return row?.present === true
}

/** The live projects that a repository of the workspace is connected to and that the person can open, in the order of its repositories. */
export async function projectsOfWorkspace(tx: OrgTx, workspaceId: string, userId: string, who: Who, orgSlug: string): Promise<RunnerSpecsProject[]> {
  const rows = await tx.named('cowork.projects')<{ id: string; key: string; name: string; repositories: string[] }>`
    select p.id, p.key, p.name, array_agg(r.full_name order by wr.position) as repositories
    from workspace_repositories wr
      join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id and r.removed_at is null
      join spec_project_repositories c on c.org_id = wr.org_id and c.git_repository_id = wr.repository_id
      join spec_projects p on p.id = c.project_id and p.org_id = c.org_id and p.archived_at is null
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and ${viewableProjectCondition(tx, who)}
    group by p.id, p.key, p.name, p.created_at
    order by min(wr.position), p.created_at, p.id
    limit ${SPECS_ACCESS_PROJECTS_MAX}`
  return rows.map((r) => named(r, orgSlug))
}

const named = (r: { id: string; key: string; name: string; repositories: string[] }, orgSlug: string): RunnerSpecsProject => ({
  id: r.id, key: r.key, name: r.name.slice(0, 200), path: `/o/${encodeURIComponent(orgSlug)}/specs/${encodeURIComponent(r.key)}`, repositories: r.repositories.slice(0, 20),
})

/** The live projects that the person can open, the last worked on first, for the workspace of their own chats. No repository is named: none of them is there. */
async function projectsOfPerson(tx: OrgTx, userId: string, who: Who, orgSlug: string): Promise<RunnerSpecsProject[]> {
  const rows = await tx.named('cowork.projects_of_person')<{ id: string; key: string; name: string }>`
    select p.id, p.key, p.name
    from spec_projects p
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.archived_at is null and ${viewableProjectCondition(tx, who)}
    order by coalesce((select a.at from spec_activity a where a.org_id = p.org_id and a.project_id = p.id order by a.id desc limit 1), p.updated_at) desc, p.id desc
    limit ${SPECS_ACCESS_PROJECTS_MAX}`
  return rows.map((r) => named({ ...r, repositories: [] }, orgSlug))
}

export interface SpecsOfWorkspace {
  state: 'on' | 'off' | 'none'
  offBy: OffBy
  projects: RunnerSpecsProject[]
}

const NOTHING: SpecsOfWorkspace = { state: 'none', offBy: null, projects: [] }

/**
 * What the workspace knows of Specs for this person. `off` is said only to somebody who would have a project here: for everyone
 * else there is nothing to switch, and nothing to tell.
 */
export async function specsOfWorkspace(deps: CoworkDeps, who: { orgId: string; workspaceId: string; userId: string }, now: Date): Promise<SpecsOfWorkspace> {
  // as the person, so that somebody with a role on a part of a project (SGN-7) finds it as they find it everywhere else
  const areas = deps.flags.isEnabled('specs.areas', { orgId: who.orgId, userId: who.userId })
  return asReader({ userId: who.userId, areas }, () =>
    deps.db.withOrg(
      who.orgId,
      async (tx) => {
        if (!(await worksHere(tx, who.workspaceId, who.userId, now))) return NOTHING
        const member = await standingIn(tx, who.userId)
        const [org] = await tx.named('cowork.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId} and deleted_at is null and suspended_at is null and key_locked_at is null`
        if (!member || !org) return NOTHING
        const connected = await projectsOfWorkspace(tx, who.workspaceId, who.userId, member, org.slug)
        const isOwnPlace = connected.length === 0 && (await personalWorkspaceId(tx, who.userId)) === who.workspaceId
        const projects = isOwnPlace ? await projectsOfPerson(tx, who.userId, member, org.slug) : connected
        if (projects.length === 0) return NOTHING
        const off = await offBy(deps.flags, tx, who.userId)
        return off ? { state: 'off' as const, offBy: off, projects: [] } : { state: 'on' as const, offBy: null, projects }
      },
      { userId: who.userId, name: 'cowork.specs_of_workspace' },
    ),
  )
}

/** A call of a workspace's session: where it comes from, and why it is refused (null: it is not). */
export interface CoworkCall {
  orgId: string
  workspaceId: string
  refusal: string | null
}

const SWITCHED_OFF: Record<Exclude<OffBy, null>, string> = {
  operator: 'The specs in Cowork are turned off for now. Go on without them and tell the person.',
  organisation: 'This organisation turned the specs in Cowork off. Go on without them and tell the person.',
}

/** What each call with a workspace's access is checked for before its tool runs. */
export async function coworkCall(deps: CoworkDeps, bound: { orgId: string; workspaceId: string }, userId: string): Promise<CoworkCall> {
  const refusal = await deps.db.withOrg(
    bound.orgId,
    async (tx) => {
      const off = await offBy(deps.flags, tx, userId)
      if (off) return SWITCHED_OFF[off]
      return (await placeFor(tx, bound.workspaceId, userId)) === null ? 'The person of this session is no longer in this workspace, so nothing of their projects can be read from it.' : null
    },
    { userId, name: 'cowork.call' },
  )
  return { ...bound, refusal }
}

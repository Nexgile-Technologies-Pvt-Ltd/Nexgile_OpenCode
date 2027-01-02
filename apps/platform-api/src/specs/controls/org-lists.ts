/**
 * The lists of controls that belong to the organisation (SCP-7): its Owners and Admins keep them, and projects use them.
 * They live in the organisation's knowledge project (org-knowledge-project.ts), so the routes of a list of demands work
 * for them as they are. Each project that uses one has answers, requirements and proofs of its own; the organisation's
 * own answer to a control (its owner, or that it is not relevant) is the one of the knowledge project.
 *
 * Locks: the list, then the project that begins or stops using it.
 */
import type { OrgTx } from '@nexgile/db'
import { CONTROL_LIMITS, DEMAND_LIMITS, type ControlQuery, type CreateDemandListBody, type DemandList, type OrgControl, type OrgControlList, type OrgControlPage } from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { viewableProjectCondition } from '../authz.ts'
import { createList, deleteList } from '../demands/lists.ts'
import { listJson, readDemands, requireList } from '../demands/store.ts'
import { ensureOrgKnowledgeProject, findOrgKnowledgeProject } from '../org-knowledge-project.ts'
import { limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { loadControls } from './chain.ts'
import { asksFor, countStates, foundControls, organisationsReasons, pageOf } from './page.ts'
import { weakest } from './state.ts'
import { nameOrder } from '../../text-search/name-order.ts'

interface UsingProject {
  listId: string
  id: string
  key: string
  name: string
  visible: boolean
}

/** The live projects that use the organisation's lists (or one of them), by name, and whether the person can open each. */
async function usingProjects(tx: OrgTx, userId: string, who: Who, listId?: string): Promise<UsingProject[]> {
  return tx.named('specs.controls.using_projects')<UsingProject>`
    select u.list_id as "listId", p.id, p.key, left(p.name, 200) as name, coalesce(${viewableProjectCondition(tx, who)}, false) as visible
    from demand_list_projects u join spec_projects p on p.org_id = u.org_id and p.id = u.project_id and p.archived_at is null
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where u.org_id = ${tx.orgId} ${listId === undefined ? tx.fragment`` : tx.fragment`and u.list_id = ${listId}`} order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`
}

const projectJson = ({ id, key, name }: UsingProject) => ({ id, key, name })

/** The organisation's lists of controls, the newest first, each with the projects that use it. */
export async function orgLists(tx: OrgTx, userId: string, who: Who): Promise<{ projectId: string | null; items: OrgControlList[] }> {
  const project = await findOrgKnowledgeProject(tx)
  if (!project) return { projectId: null, items: [] }
  const using = Map.groupBy(await usingProjects(tx, userId, who), (p) => p.listId)
  const items = (await listJson(tx, userId, project.id)).map((list) => {
    const projects = using.get(list.id) ?? []
    return { list, projects: projects.filter((p) => p.visible).map(projectJson), projectCount: projects.length }
  })
  return { projectId: project.id, items }
}

/** Makes a list of the organisation, from its own knowledge files or empty. */
export async function createOrgList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, body: CreateDemandListBody): Promise<DemandList> {
  const project = await ensureOrgKnowledgeProject(tx, { now: new Date(ctx.now()) })
  const id = await createList(tx, ctx, actor, project.id, body)
  return (await listJson(tx, actor.userId, project.id, id))[0]!
}

async function requireOrgProject(tx: OrgTx): Promise<string> {
  const project = await findOrgKnowledgeProject(tx)
  if (!project) throw new ApiError('not_found')
  return project.id
}

/** Deletes a list of the organisation, with what every project that uses it answered, linked and proved. */
export async function deleteOrgList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, listId: string): Promise<void> {
  await deleteList(tx, ctx, actor, await requireOrgProject(tx), listId)
}

/** A project uses a list of the organisation. Doing it twice changes nothing. */
export async function takeUpList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string): Promise<void> {
  // each list of the organisation is a regulation (`createList`, `updateList`)
  await requireList(tx, await requireOrgProject(tx), listId, true)
  await tx.named('specs.controls.use_lock')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  const [count] = await tx.named('specs.controls.use_counts')<{ here: boolean; lists: number; projects: number }>`
    select coalesce(bool_or(list_id = ${listId} and project_id = ${projectId}), false) as here, (count(*) filter (where project_id = ${projectId}))::int as lists, (count(*) filter (where list_id = ${listId}))::int as projects
    from demand_list_projects where org_id = ${tx.orgId} and (list_id = ${listId} or project_id = ${projectId})`
  if (count!.here) return
  if (count!.lists >= CONTROL_LIMITS.usedListsPerProject) throw limitReached(ctx, 'control_lists_per_project', CONTROL_LIMITS.usedListsPerProject)
  if (count!.projects >= CONTROL_LIMITS.projectsPerList) throw limitReached(ctx, 'projects_per_control_list', CONTROL_LIMITS.projectsPerList)
  const at = new Date(ctx.now())
  await tx.named('specs.controls.use')`insert into demand_list_projects (org_id, list_id, project_id, added_by, added_at) values (${tx.orgId}, ${listId}, ${projectId}, ${actor.userId}, ${at})`
  await recordUse(tx, ctx, actor, projectId, listId, 'specs.demand_list.taken_up', at)
}

/** A project stops using a list of the organisation: its answers, requirements and proofs for the list go, for good. */
export async function leaveList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string): Promise<void> {
  await requireList(tx, await requireOrgProject(tx), listId, true)
  const gone = await tx.named('specs.controls.leave')<{ id: string }>`delete from demand_list_projects where org_id = ${tx.orgId} and list_id = ${listId} and project_id = ${projectId} returning list_id as id`
  if (gone.length === 0) throw new ApiError('not_found')
  const [project, demands] = [tx.fragment`org_id = ${tx.orgId} and project_id = ${projectId}`, tx.fragment`demand_id in (select id from demands where org_id = ${tx.orgId} and list_id = ${listId})`]
  // the requirements before the answers, as they follow the text of a page
  await tx.named('specs.controls.leave_requirements')`delete from demand_requirements where ${project} and ${demands}`
  await tx.named('specs.controls.leave_answers')`delete from demand_answers where ${project} and ${demands}`
  await tx.named('specs.controls.leave_proofs')`delete from control_proofs where ${project} and ${demands}`
  await tx.named('specs.controls.leave_states')`delete from control_states where ${project} and ${demands}`
  await tx.named('specs.controls.leave_follow')`delete from control_follows where ${project} and list_id = ${listId}`
  await recordUse(tx, ctx, actor, projectId, listId, 'specs.demand_list.left', new Date(ctx.now()))
}

async function recordUse(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, verb: 'specs.demand_list.taken_up' | 'specs.demand_list.left', at: Date): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId, objectType: 'demand_list', objectId: listId, ...eventActor(actor), meta: actor.meta, verb, data: { project_id: projectId } })
  await touchProject(tx, projectId, at)
}

const cut = (text: string) => {
  const chars = Array.from(text)
  return chars.length > DEMAND_LIMITS.shortTextChars ? `${chars.slice(0, DEMAND_LIMITS.shortTextChars).join('')}…` : text
}

/** One page of the controls of an organisation's list, each with its state for the organisation and in the projects the person can open. */
export async function orgControlPage(tx: OrgTx, userId: string, who: Who, listId: string, query: ControlQuery, today: string): Promise<OrgControlPage> {
  const own = await requireOrgProject(tx)
  const list = await requireList(tx, own, listId)
  const using = await usingProjects(tx, userId, who, listId)
  const shown = using.filter((p) => p.visible)
  const states = await loadControls(tx, { listId, projectIds: [own, ...using.map((p) => p.id)] }, today)
  const all = [...states.get(own)!.values()].map((c) => {
    const each = using.map((p) => ({ projectId: p.id, visible: p.visible, control: states.get(p.id)!.get(c.demandId)! }))
    if (c.facts.notRelevant !== null) return { demandId: c.demandId, position: c.position, each, state: 'not_relevant' as const, reasons: ['organisation' as const] }
    const state = weakest(each.map((e) => e.control.state))
    const reasons = new Set(each.filter((e) => e.control.state === state).flatMap((e) => e.control.reasons))
    return { demandId: c.demandId, position: c.position, each, state, reasons: each.length === 0 ? ['no_requirement' as const] : [...reasons] }
  })
  const found = await foundControls(tx, list, query)
  const page = pageOf(all.filter(asksFor(query, found)), query)
  const ids = page.items.map((c) => c.demandId)
  const rows = new Map((await readDemands(tx, list, ids)).map((d) => [d.id, d]))
  const said = await organisationsReasons(tx, ids)
  const items = page.items.map((c): OrgControl => {
    const row = rows.get(c.demandId)!
    const why = said.get(c.demandId)
    return {
      demandId: c.demandId,
      number: row.number,
      title: row.title,
      text: cut(row.body),
      state: c.state,
      reasons: c.reasons,
      notRelevant: why ? { by: 'organisation', reason: why.reason, userId: why.userId, name: why.name?.slice(0, 200) ?? null, at: why.at?.toISOString() ?? null } : null,
      ownerUserId: row.ownerUserId,
      ownerName: row.ownerName?.slice(0, 200) ?? null,
      projects: c.each.filter((e) => e.visible).map((e) => ({ projectId: e.projectId, state: e.control.state, reasons: e.control.reasons })),
    }
  })
  return { counts: countStates(all), projects: shown.map(projectJson), hiddenProjects: using.length - shown.length, ...page, items }
}

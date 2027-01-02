/**
 * CWK-8 (#1922): "start the next one". `get_next_work_item` says which item of a project is next, and why
 * (`specs/work-items/next.ts`, the same function as the button in the list), and changes nothing: an agent that only talks with
 * the person, such as the panel's, gives them the address where Cowork's run is started, which shows first what it may cost.
 * `start_next_work_item` is for an agent that builds the item itself: the item is its person's and In progress from then on, so
 * two agents that ask at the same moment get two different ones. Neither starts a run.
 *
 * Seeing the project (`project.view`) is enough for the first; the second needs `workItem.write` in it and `specs:write`.
 */
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import type { OrgTx } from '@nexgile/db'
import type { WorkItemNext } from '@nexgile/platform-client'
import { isReadOnly } from '../../specs/authz.ts'
import { readNextOf, takeNext, whyNext, whyNone, type NextAsked } from '../../specs/work-items/next.ts'
import { projectPhases } from '../../specs/work-items/planning.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, itemBuildUrl, itemUrl, organisationsOf, requireScope } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

type Project = { id: string; key: string; name: string }

/** What is asked, with the phase found by its name or its id. Today is UTC's: a tool knows no time zone. */
async function askedOf(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, project: Project, phase: string | undefined): Promise<NextAsked> {
  const asked = { projectId: project.id, me: ctx.principal.userId, today: new Date(deps.app.now()).toISOString().slice(0, 10) }
  if (phase === undefined) return asked
  const phases = await projectPhases(tx, project.id)
  const wanted = phase.toLowerCase()
  const found = phases.find((p) => p.id === wanted) ?? phases.find((p) => p.name.trim().toLowerCase() === wanted)
  if (!found) throw new McpToolFailure('not_found', phases.every((p) => p.fromPast) ? `${project.key} has no phases: ask without one.` : `${project.key} has no phase of this name. It has: ${phases.filter((p) => !p.fromPast).map((p) => p.name).join(', ')}.`)
  return { ...asked, phaseId: found.id }
}

const projectOut = (project: Project) => ({ id: project.id, key: project.key, name: project.name.slice(0, 200) })
const itemOut = (deps: McpToolDeps, org: McpOrganisation, project: Project, item: NonNullable<WorkItemNext['item']>) => ({
  key: item.key,
  title: item.title,
  url: itemUrl(deps, org.slug, project.key, item.key),
  phase: item.phase?.name ?? null,
  priority: item.priority,
  isMine: item.isMine,
})
const wayOut = (deps: McpToolDeps, org: McpOrganisation, project: Project, { way }: WorkItemNext): SpecsMcpToolOutput<'get_next_work_item'>['way'] =>
  way && { key: way.key, title: way.title, url: itemUrl(deps, org.slug, project.key, way.key), heldBy: way.heldBy }

/** What to say when nothing can start, with the shortest way out. */
const noneText = (project: Project, next: WorkItemNext, url: string | undefined): string => `No item of ${project.key} can start now. ${whyNone(next)}.${url ? `\n${url}` : ''}`

const SWITCHED_OFF = 'The system of this project was switched off, so the project can only be read'

export const getNextWorkItemTool = defineSpecsTool('get_next_work_item', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const { org, hit: project } = await findOne(deps, ctx, orgs, 'get_next_work_item', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { next, isOff } = await inOrg(deps, ctx, org, 'get_next_work_item', async (tx) => ({ next: await readNextOf(tx, await askedOf(deps, tx, ctx, project, input.phase)), isOff: await isReadOnly(tx, project.id) }))
  if (isOff) return { result: { project: projectOut(project), item: null, why: SWITCHED_OFF, way: null }, text: `No item of ${project.key} can start. ${SWITCHED_OFF}.` }
  const way = wayOut(deps, org, project, next)
  if (!next.item) return { result: { project: projectOut(project), item: null, why: whyNone(next), way }, text: noneText(project, next, way?.url) }
  const item = { ...itemOut(deps, org, project, next.item), buildUrl: itemBuildUrl(deps, org.slug, project.key, next.item.key) }
  const why = whyNext(next.item)
  return {
    result: { project: projectOut(project), item, why, way: null },
    text: `Next in ${project.key}: **${item.key}** ${item.title}. Why: ${why}.\n${item.url}\n\nNothing has started. To have Cowork build it, the person opens ${item.buildUrl}, which shows what it may cost and asks them.${ctx.agentTurn ? '' : ' To build it yourself in this session, take it with start_next_work_item.'}`,
  }
})

export const startNextWorkItemTool = defineSpecsTool('start_next_work_item', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const { org, hit: project } = await findOne(deps, ctx, orgs, 'start_next_work_item', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { next, taken } = await inOrg(deps, ctx, org, 'start_next_work_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: project.id })
    return takeNext(tx, workItemsContextOf(deps, ctx), changeActorOf(ctx), await askedOf(deps, tx, ctx, project, input.phase))
  })
  const way = wayOut(deps, org, project, next)
  if (!next.item || !taken) return { result: { project: projectOut(project), item: null, why: whyNone(next), way }, text: `${noneText(project, next, way?.url)}\n\nNothing was changed.` }
  const item = { ...itemOut(deps, org, project, next.item), isMine: true, version: taken.version }
  const why = whyNext(next.item)
  return {
    result: { project: projectOut(project), item, why, way: null },
    text: `**${item.key}** ${item.title} is yours now and in progress (version ${item.version}). Why this one: ${why}.\n${item.url}\n\nTell the person which item it is and why, and read it with get_work_item before you build.`,
  }
})

/**
 * `create_work_item` (CAG-1): a coding agent records work the team has not planned yet (a missing task, a follow-up of
 * its change) as a new work item, through SPC-10's `createWorkItem` with source `mcp`: in a spec (an item of a spec
 * with a task list gets its task line, as one made in the web app does) or in the project's backlog, with Purpose,
 * Acceptance and Out of scope, the spec's criteria it meets, type, priority, labels, a parent and the items it waits
 * for. It starts in the project's default status, unassigned: the agent claims it with `update_work_item_status`. Its
 * history's first row says "created … via <client>" (the client's registered name, as every MCP change).
 *
 * Needs `specs.workItem.write` on the project (an Editor, Admin or Owner, with `specs:write`): a Viewer or Commenter
 * gets `forbidden`, a project the person cannot see `not_found`. SPC-10's limits answer `limit_reached` (20,000 items
 * a project, 500 labels, 50 dependencies an item); a dependency that would make a loop, or an item of another project,
 * `invalid_input`, with nothing made (one transaction), as is an item for requirements that are "not now" (SCP-11). `feature_disabled` while `specs.coding_agent_writes` is off.
 */
import { scopeOn } from '../../specs/scope/flag.ts'
import { addDependency, createWorkItem } from '../../specs/work-items/service.ts'
import { readItem } from '../../specs/work-items/records.ts'
import { McpToolFailure } from '../errors.ts'
import { asToolArguments, dependencyFailure, requireCodingAgentWrites, workItemWritten } from './coding-agent-writes.ts'
import { defineSpecsTool } from './define.ts'
import { itemCriteria } from './item-criteria.ts'
import { authorizeAction, findOne, findSpec, findVisibleProject, inOrg, organisationsOf } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

export const createWorkItemTool = defineSpecsTool('create_work_item', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'create_work_item', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  requireCodingAgentWrites(deps, ctx, found.org)
  const item = await inOrg(deps, ctx, found.org, 'create_work_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: found.hit.id })
    const spec = input.spec !== undefined ? await findSpec(tx, found.hit.id, input.spec) : null
    if (input.spec !== undefined && !spec) throw new McpToolFailure('not_found', `The spec ${input.spec} is not a spec of ${found.hit.key}, or it was deleted.`)
    const c = workItemsContextOf(deps, ctx)
    const actor = changeActorOf(ctx)
    const description = {
      ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
      ...(input.acceptance !== undefined ? { acceptance: input.acceptance } : {}),
      ...(input.outOfScope !== undefined ? { outOfScope: input.outOfScope } : {}),
    }
    const [criteria] = await itemCriteria(tx, spec, [input.criteria], () => 'criteria', scopeOn(deps.app.flags, found.org.id, ctx.principal.userId))
    const row = await createWorkItem(tx, c, actor, found.hit.id, {
      title: input.title,
      ...(spec ? { specId: spec.id } : {}),
      ...(criteria!.length > 0 ? { requirementIds: criteria! } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.labels?.length ? { labels: input.labels } : {}),
      ...(input.parent ? { parent: input.parent } : {}),
      ...(Object.keys(description).length > 0 ? { description } : {}),
    }).catch((err: unknown) => {
      throw asToolArguments(err)
    })
    for (const ref of input.dependsOn ?? []) {
      try {
        await addDependency(tx, c, actor, row.id, ref)
      } catch (err) {
        throw dependencyFailure(err, ref, 'dependsOn')
      }
    }
    const after = await readItem(tx, row.id)
    if (!after) throw new McpToolFailure('not_found', 'The work item was removed while it was made.')
    return workItemWritten(deps, tx, found.org, after)
  })
  const where = item.spec ? `the spec ${item.spec}` : `the backlog of ${found.hit.key}`
  return { result: { item }, text: `Created **${item.key}** ${item.title} in ${where} (${item.statusName}, unassigned): ${item.url}` }
}, { isTried: true })

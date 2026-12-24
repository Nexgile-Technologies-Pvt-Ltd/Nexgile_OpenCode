/**
 * `update_work_item` (CAG-1): a coding agent corrects a work item (a wrong assumption, a missing criterion, a better
 * title) through SPC-10's `updateWorkItem` with source `mcp`: title, Purpose, Acceptance, Out of scope, type, priority
 * and labels (each given field replaces the old one), and the items it waits for (`addDependencies`,
 * `removeDependencies`). Each change is a history row "via <client>", as in the web app.
 *
 * The status is not changed here: an argument of a status change (`status`, `statusId`, `blockedReason`, `takeOver`)
 * answers `invalid_input` naming `update_work_item_status`, which keeps SPC-10's agent rules (Done only with a merged
 * pull request, Blocked with a reason, claims). Nor the assignee: the agent claims an item by setting In progress.
 *
 * Needs `specs.workItem.write` on the item's project (`forbidden` for a Viewer or Commenter). `expectedVersion` checks
 * the version first (`version_conflict`). A title of an item linked to a spec's task line is the tasks document's
 * (`invalid_input`, as the route answers). A dependency that would make a loop, an item of another project, or one the
 * item does not wait for answers `invalid_input`; the whole call is one transaction, so nothing of it is changed.
 * `feature_disabled` while `specs.coding_agent_writes` is off.
 */
import { ApiError } from '../../http/errors.ts'
import { lockCircles } from '../../specs/project-requests/links.ts'
import { dependenciesOf, readItem } from '../../specs/work-items/records.ts'
import { addDependency, removeDependency, updateWorkItem } from '../../specs/work-items/service.ts'
import { McpToolFailure } from '../errors.ts'
import { asToolArguments, dependencyFailure, requireCodingAgentWrites, workItemWritten } from './coding-agent-writes.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleItem, inOrg, organisationsOf } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

type Changed = 'title' | 'purpose' | 'acceptance' | 'outOfScope' | 'type' | 'priority' | 'labels' | 'dependencies'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const updateWorkItemTool = defineSpecsTool('update_work_item', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'update_work_item', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  requireCodingAgentWrites(deps, ctx, found.org)
  const out = await inOrg(deps, ctx, found.org, 'update_work_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: found.hit.projectId })
    if (input.addDependencies?.length) await lockCircles(tx, found.hit.projectId)
    const before = await readItem(tx, found.hit.id, { forUpdate: true })
    if (!before) throw new McpToolFailure('not_found', `The work item ${input.item} was not found, or you cannot open it.`)
    const waitsBefore = (await dependenciesOf(tx, before.id)).waitsFor.map((d) => d.key)
    const c = workItemsContextOf(deps, ctx)
    const actor = changeActorOf(ctx)
    const description = {
      ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
      ...(input.acceptance !== undefined ? { acceptance: input.acceptance } : {}),
      ...(input.outOfScope !== undefined ? { outOfScope: input.outOfScope } : {}),
    }
    // the version is checked even when only dependencies change (an empty patch changes nothing else)
    await updateWorkItem(tx, c, actor, before.id, {
      ...(input.expectedVersion !== undefined ? { version: input.expectedVersion } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.labels !== undefined ? { labels: input.labels } : {}),
      ...(Object.keys(description).length > 0 ? { description } : {}),
    }).catch((err: unknown) => {
      throw asToolArguments(err)
    })
    for (const ref of input.removeDependencies ?? []) {
      try {
        await removeDependency(tx, c, actor, before.id, ref)
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') throw new McpToolFailure('invalid_input', `${input.item} does not wait for ${ref}: nothing was changed.`, { reason: 'not_a_dependency', item: ref })
        throw err
      }
    }
    for (const ref of input.addDependencies ?? []) {
      try {
        await addDependency(tx, c, actor, before.id, ref)
      } catch (err) {
        throw dependencyFailure(err, ref, 'addDependencies')
      }
    }
    const after = await readItem(tx, before.id)
    if (!after) throw new McpToolFailure('not_found', `The work item ${input.item} was removed meanwhile.`)
    const item = await workItemWritten(deps, tx, found.org, after)
    const changed: Changed[] = []
    if (after.title !== before.title) changed.push('title')
    if (after.purpose !== before.purpose) changed.push('purpose')
    if (!same(after.acceptance, before.acceptance)) changed.push('acceptance')
    if (after.outOfScope !== before.outOfScope) changed.push('outOfScope')
    if (after.type !== before.type) changed.push('type')
    if (after.priority !== before.priority) changed.push('priority')
    if (!same(after.labels.map((l) => l.id).sort(), before.labels.map((l) => l.id).sort())) changed.push('labels')
    if (!same([...item.dependsOn].sort(), [...waitsBefore].sort())) changed.push('dependencies')
    return { item, changed }
  })
  const text = out.changed.length > 0 ? `Changed **${out.item.key}**: ${out.changed.join(', ')} (version ${out.item.version}): ${out.item.url}` : `**${out.item.key}** already was so; nothing changed (version ${out.item.version}).`
  return { result: out, text }
}, { isTried: true })

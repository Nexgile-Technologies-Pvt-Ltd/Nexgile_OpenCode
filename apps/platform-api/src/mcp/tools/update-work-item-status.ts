/**
 * `update_work_item_status` (HND-01 step 4): an agent says where its work is, through SPC-10's `updateWorkItem` with
 * source `mcp`, so SPC-10's agent rules apply: In progress, In review and Blocked (with a reason); Done only once a
 * linked pull request is merged (`needs_person` otherwise); In progress on an unassigned item assigns it to the
 * person, on someone else's item answers `assigned_to_other` unless `takeOver`, and the claim checks other issues
 * register (HND-02's `run_active`) run too. SPC-10 claims only on the change to In progress, so an item that is
 * already In progress is claimed here, under the row lock a second agent's claim waits on: the agent of its assignee
 * changes nothing, another agent gets `assigned_to_other` (or takes it over). `note` is added as a comment when the
 * status changes, and is Blocked's reason.
 */
import { claimInProgress } from '../../specs/work-items/claims.ts'
import { keyOf, readItem } from '../../specs/work-items/records.ts'
import { addComment, updateWorkItem } from '../../specs/work-items/service.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { statusText, statusWord } from './list-work-items.ts'
import { authorizeAction, findOne, findVisibleItem, inOrg, organisationsOf } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

export const updateWorkItemStatusTool = defineSpecsTool('update_work_item_status', async (deps, input, ctx) => {
  if (input.status === 'blocked' && !input.note) throw new McpToolFailure('blocked_reason_required', 'Say what blocks the item: blocked needs a note, which becomes its reason.')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'update_work_item_status', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  const after = await inOrg(deps, ctx, found.org, 'update_work_item_status', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: found.hit.projectId })
    const c = workItemsContextOf(deps, ctx)
    const actor = changeActorOf(ctx)
    const before = await readItem(tx, found.hit.id, { forUpdate: true })
    if (!before) throw new McpToolFailure('not_found', `The work item ${input.item} was not found, or you cannot open it.`)
    const claim = input.status === 'in_progress' && before.status === 'in_progress' ? await claimInProgress(tx, before, actor, { takeOver: input.takeOver === true }) : {}
    const row = await updateWorkItem(tx, c, actor, found.hit.id, {
      status: input.status,
      ...(claim.assigneeId ? { assigneeId: claim.assigneeId } : {}),
      ...(input.expectedVersion !== undefined ? { version: input.expectedVersion } : {}),
      ...(input.takeOver ? { takeOver: true } : {}),
      ...(input.status === 'blocked' ? { blockedReason: input.note } : {}),
    })
    // the note goes with a change: a repeated call adds no second comment
    if (input.note && row.version !== before.version) await addComment(tx, c, actor, row.id, { body: input.note })
    return row
  })
  const result = {
    key: keyOf(after),
    status: after.status,
    statusName: after.statusName ?? statusWord(after.status),
    assignee: after.assigneeId ? { id: after.assigneeId, name: after.assigneeName ? after.assigneeName.slice(0, 200) : null } : null,
    version: after.version,
  }
  const who = result.assignee ? `, assigned to ${result.assignee.name ?? 'someone'}` : ''
  return { result, text: `**${result.key}** is ${statusText(result)}${who} (version ${result.version}).` }
}, { isTried: true })

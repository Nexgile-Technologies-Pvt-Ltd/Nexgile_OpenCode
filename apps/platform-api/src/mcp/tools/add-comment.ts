/**
 * `add_comment` (HND-01 step 4): a comment in an item's discussion through SPC-10's `addComment` with source `mcp`:
 * SPC-05's limits (4,000 characters, 30 a minute, 200 an item) and its credential check (`secret_found`, naming the
 * rule and never the value). Needs `specs.document.comment` (a Commenter or above, and `specs:write`). From an Ask the
 * agent turn (AGT-2) it is the person's chat agent's comment (source `agent`, `agent-chat:<chat id>`), in the chat's
 * project only (agent-turn.ts), and one of the turn's 20 comments (AGT-2.3, `limit_reached` past them).
 */
import { addComment } from '../../specs/work-items/service.ts'
import { keyOf, readItem } from '../../specs/work-items/records.ts'
import { getProject } from '../../specs/store.ts'
import { checkTurnWrite, withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleItem, inOrg, itemUrl, organisationsOf } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

export const addCommentTool = defineSpecsTool('add_comment', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'add_comment', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
  const out = await withTurnWrite(deps, ctx, { kind: 'comment', documentId: null }, () => inOrg(deps, ctx, found.org, 'add_comment', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.comment', { projectId: found.hit.projectId })
    const comment = await addComment(tx, workItemsContextOf(deps, ctx), changeActorOf(ctx), found.hit.id, { body: input.body })
    const row = await readItem(tx, found.hit.id)
    const project = await getProject(tx, found.hit.projectId)
    if (!row || !project) throw new McpToolFailure('not_found', `The work item ${input.item} was not found, or you cannot open it.`)
    return { id: comment.id, key: keyOf(row), projectKey: project.key }
  }))
  const url = `${itemUrl(deps, found.org.slug, out.projectKey, out.key)}#comment-${out.id}`
  return { result: { comment: { id: out.id, url } }, text: `Comment added to **${out.key}**: ${url}` }
}, { isTried: true })

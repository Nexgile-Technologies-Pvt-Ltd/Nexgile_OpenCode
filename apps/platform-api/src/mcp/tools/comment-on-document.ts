/**
 * `comment_on_document` (AGT-2): a comment thread on a passage of a spec, product, steering or system design document,
 * or on the whole document, through SPC-05's `createThread`: the quote is found in the live document
 * (`anchor_not_found`, `anchor_ambiguous`; a quote copied with Markdown marks is also looked for without them), the body checked for credentials (`secret_found`) and mentions, SPC-05's
 * limits apply (4,000 characters, 30 comments a minute per person, 2,000 threads a document). Needs
 * `specs.document.comment` (a Commenter or above, and `specs:write`). From an Ask the agent turn it is the person's
 * chat agent's comment (source `agent`, the chat and the answer on its badge), in the chat's project only.
 */
import type { CommentAnchorInput } from '@nexgile/platform-client'
import { McpToolFailure } from '../errors.ts'
import { checkTurnWrite } from '../agent-turn.ts'
import { createThread } from '../../specs/comments.ts'
import { firstFoundForm, quoteForms } from './quote-forms.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentPlaceOf, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf } from './lookup.ts'
import { changeActorOf, commentsEnvOf } from './services.ts'

export const commentOnDocumentTool = defineSpecsTool('comment_on_document', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'comment_on_document', `The document ${input.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, input.document))
  const where = await inOrg(deps, ctx, found.org, 'comment_on_document', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.comment', { projectId: found.hit.projectId, documentId: found.hit.id })
    return documentPlaceOf(tx, found.hit.id)
  })
  if (!where) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
  const q = input.quote
  const start = (anchor: CommentAnchorInput) => createThread(commentsEnvOf(deps), changeActorOf(ctx), found.org.id, found.hit.id, { anchor, body: input.body })
  // a quote copied with its Markdown marks is looked for without them too (quote-forms.ts)
  const thread = q
    ? await firstFoundForm(quoteForms({ exact: q.exact, ...(q.prefix !== undefined ? { prefix: q.prefix } : {}), ...(q.suffix !== undefined ? { suffix: q.suffix } : {}) }), (form) =>
        start({ type: 'quote', quote: form.quote }),
      )
    : await start({ type: 'document' })
  const url = `${documentUrl(deps, found.org.slug, where.projectKey, where.specSlug, found.hit.kind)}?thread=${thread.id}`
  return { result: { thread: { id: thread.id, url } }, text: `Comment thread started on the ${found.hit.kind} document${q ? '' : ' (on the whole document)'}: ${url}` }
})

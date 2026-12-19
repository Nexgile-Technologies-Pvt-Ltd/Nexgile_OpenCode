/**
 * `submit_feedback` (SAG-05 step 4): an item in a project's feedback inbox with source `mcp`, from a coding agent or
 * a person's MCP client: submitter `{ kind: 'mcp_client', clientName, userId }`, numbered `FB-<n>` like every other
 * item. A write tool (`specs:write`, checked by the endpoint before any tool runs); the person needs a role on the
 * project (`feedback.submit`: Viewers and above), else the project is not found. SAG-05's field limits apply (title
 * one line of 1 to 200 characters, body 1 to 10,000, metadata at most 4 KB of flat values: `invalid_input` naming the
 * field), and 120 items an hour per grant or personal API token (the API's limit per token, which a personal token
 * shares between the API and MCP). The activity event `specs.feedback.created` and the audit row
 * `feedback.item_created` (actor the person) are written as for any other item.
 */
import { checkItemFields, createFeedbackItem, mcpIntake } from '../../feedback/service.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { TOKEN_POSTS } from '../../feedback/limits.ts'
import { hitLimit } from '../../feedback/public-form.ts'
import { callerKeyOf } from '../actor.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl } from './lookup.ts'

export const submitFeedbackTool = defineSpecsTool('submit_feedback', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'submit_feedback', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const fields = { title: input.title, body: input.body, ...(input.metadata ? { metadata: input.metadata } : {}) }
  checkItemFields(fields)
  // counted after the lookup (a project that is not found counts nothing) and before the write
  await hitLimit(deps.app, 'token', TOKEN_POSTS, callerKeyOf(ctx.principal))
  const app = deps.app
  const row = await inOrg(deps, ctx, found.org, 'submit_feedback', async (tx) => {
    if (!(await mayOnFeedback(tx, ctx.principal.userId, found.hit.id, 'feedback.submit'))) throw new McpToolFailure('not_found', `The project ${input.project} was not found, or you cannot open it.`)
    const intake = mcpIntake(ctx.client?.name ?? ctx.principal.clientName, ctx.principal.userId)
    return createFeedbackItem(
      tx,
      {
        audit: app.auditSink,
        now: app.now,
        requestId: ctx.requestId,
        log: ctx.log,
        onItem: (source) => app.metrics.feedbackItems.inc({ source }),
        onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      },
      intake,
      found.hit.id,
      fields,
    )
  })
  const key = `FB-${row.number}`
  // the web app's item page takes the key (`…/feedback/FB-12`, apps/web/src/specs/paths.ts)
  const url = `${projectUrl(deps, found.org.slug, found.hit.key)}/feedback/${key}`
  return { result: { item: { id: row.id, key, url } }, text: `Feedback **${key}** sent to ${found.hit.key}: ${url}` }
})

/**
 * `create_feedback_theme` (CAG-1): a coding agent that read the project's feedback groups items that ask for the same
 * thing into a new theme (`THM-<n>`), through SAG-05's `createTheme` and `triageItem`, the services of the web app's
 * Feedback page: the audit rows `feedback.theme_created` and one `feedback.item_updated` an item, as the person (the
 * client's name is on the call's `mcp.tool_called` row). An item given moves into the theme (out of another theme it was
 * in), and a new item becomes triaged, as when a person sets its theme; a duplicate stays a duplicate.
 *
 * Needs `feedback.triage` on the project (an Editor, Admin or Owner, with `specs:write`): `forbidden` otherwise,
 * `not_found` for a project the person cannot see. The title and description have the web app's limits (200 and 1000
 * characters, counted as code points). A key that is not an item of the project answers `invalid_input`
 * (`details.reason` `unknown_item`, `details.items`) and nothing is made: the theme and its items are one transaction.
 * `feature_disabled` while `specs.coding_agent_writes` is off.
 */
import { checkThemeFields } from '@nexgile/platform-client'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { createTheme, triageItem, type FeedbackActor, type FeedbackEnv } from '../../feedback/service.ts'
import { McpToolFailure } from '../errors.ts'
import { requireCodingAgentWrites } from './coding-agent-writes.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl } from './lookup.ts'

/** The person of a call, and the program that acts for them: the history of the project names it. */
export const feedbackActorOf = (ctx: McpToolContext): FeedbackActor => {
  const { source, sourceRef, chainDepth } = ctx.actor
  return { userId: ctx.principal.userId, userAgent: ctx.meta.userAgent ?? null, by: { source, ...(sourceRef ? { sourceRef } : {}), ...(chainDepth ? { chainDepth } : {}) } }
}

/** SAG-05's services' context for a change made through MCP (FB-3's feedback writes use it too). */
export function feedbackEnvOf(deps: McpToolDeps, ctx: McpToolContext): FeedbackEnv {
  const app = deps.app
  return {
    audit: app.auditSink,
    now: app.now,
    requestId: ctx.requestId,
    log: ctx.log,
    onItem: (source) => app.metrics.feedbackItems.inc({ source }),
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

export const createFeedbackThemeTool = defineSpecsTool('create_feedback_theme', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'create_feedback_theme', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  requireCodingAgentWrites(deps, ctx, found.org)
  // the web app's limits, in code points, named as the tool's arguments
  const fields = { title: input.title, ...(input.description !== undefined ? { description: input.description } : {}) }
  const problems = checkThemeFields(fields, 'input')
  if (problems.length > 0) {
    const first = problems[0] as (typeof problems)[number]
    const field = first.field.replace(/^input\./, '')
    throw new McpToolFailure('invalid_input', `${field}: ${first.max !== undefined ? `at most ${first.max} characters` : first.rule.replace(/_/g, ' ')}.`, { issues: problems.map((p) => `${p.field.replace(/^input\./, '')}: ${p.rule}`) })
  }
  const env = feedbackEnvOf(deps, ctx)
  const actor = feedbackActorOf(ctx)
  const made = await inOrg(deps, ctx, found.org, 'create_feedback_theme', async (tx) => {
    if (!(await mayOnFeedback(tx, ctx.principal.userId, found.hit.id, 'feedback.triage'))) {
      throw new McpToolFailure('forbidden', `Your role in ${found.hit.key} does not allow grouping feedback: an Editor, Admin or Owner can.`)
    }
    const keys = input.items ?? []
    // the keys matched FEEDBACK_KEY_PATTERN, so these are whole numbers (an int[] literal: Bun binds an array as text)
    const numbers = keys.map((k) => Number(k.slice(3)))
    const rows =
      numbers.length > 0
        ? await tx.named('mcp.feedback_theme.items')<{ id: string; number: number; updatedAt: Date }>`
            select id, number, updated_at as "updatedAt" from feedback_items
            where org_id = ${tx.orgId} and project_id = ${found.hit.id} and number = any(${`{${numbers.join(',')}}`}::int[])`
        : []
    const byNumber = new Map(rows.map((r) => [r.number, r]))
    const missing = keys.filter((_, i) => !byNumber.has(numbers[i] as number))
    if (missing.length > 0) {
      throw new McpToolFailure('invalid_input', `${missing.join(', ')} ${missing.length === 1 ? 'is not a feedback item' : 'are not feedback items'} of ${found.hit.key}: nothing was made.`, { reason: 'unknown_item', items: missing })
    }
    const theme = await createTheme(tx, env, actor, found.hit.id, fields)
    for (const n of numbers) {
      const row = byNumber.get(n) as { id: string; updatedAt: Date }
      await triageItem(tx, env, actor, row.id, { themeId: theme.id, updatedAt: new Date(row.updatedAt).toISOString() })
    }
    return { theme, items: keys }
  })
  const key = `THM-${made.theme.number}`
  // the web app's theme page takes the key (`…/feedback/themes/THM-3`, apps/web/src/specs/paths.ts)
  const url = `${projectUrl(deps, found.org.slug, found.hit.key)}/feedback/themes/${key}`
  const held = made.items.length > 0 ? ` with ${made.items.join(', ')}` : ''
  return { result: { theme: { id: made.theme.id, key, url }, items: made.items }, text: `Created the feedback theme **${key}** ${made.theme.title} in ${found.hit.key}${held}: ${url}` }
}, { isTried: true })

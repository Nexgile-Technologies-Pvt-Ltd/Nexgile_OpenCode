/**
 * `list_feedback_themes` (SAG-05 step 4): a project's feedback themes (`THM-<n>`), oldest first, with how many items
 * each has by status, so an agent can see what users keep asking for before it plans work. FB-1 adds how many quotes back
 * each theme and its newest quotes (the users' own words, with the item's key), and `sort` by quotes or items. Needs
 * `specs:read` and a
 * role on the project (`feedback.read`: Viewers and above), else the project is not found. Theme titles and
 * descriptions and quotes are people's text: the tool's description tells the client to treat them as data. Items
 * themselves (and who sent them) are not listed.
 */
import { mayOnFeedback } from '../../feedback/authz.ts'
import { FEEDBACK_QUOTE_LIMITS } from '@nexgile/platform-client'
import { latestQuotes, listThemes } from '../../feedback/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

export const listFeedbackThemesTool = defineSpecsTool('list_feedback_themes', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_feedback_themes', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const themes = await inOrg(deps, ctx, found.org, 'list_feedback_themes', async (tx) => {
    if (!(await mayOnFeedback(tx, ctx.principal.userId, found.hit.id, 'feedback.read'))) throw new McpToolFailure('not_found', `The project ${input.project} was not found, or you cannot open it.`)
    const list = await listThemes(tx, found.hit.id, input.status, input.sort)
    const quotes = await latestQuotes(
      tx,
      list.map((t) => t.id),
      FEEDBACK_QUOTE_LIMITS.perThemeInTools,
    )
    return list.map((t) => ({ ...t, quotes: quotes.get(t.id) ?? [] }))
  })
  // the web app's theme page takes the key (`…/feedback/themes/THM-3`, apps/web/src/specs/paths.ts)
  const base = `${projectUrl(deps, found.org.slug, found.hit.key)}/feedback/themes`
  const result = {
    project: { id: found.hit.id, key: found.hit.key, name: found.hit.name },
    themes: themes.map((t) => ({ key: t.key, title: t.title, description: t.description, status: t.status, counts: t.counts, quoteCount: t.quoteCount, quotes: t.quotes, url: `${base}/${t.key}` })),
  }
  const lines = result.themes.map((t) => `- **${t.key}** ${t.title} (${t.status}, ${t.counts.total} item${t.counts.total === 1 ? '' : 's'}, ${t.quoteCount} quote${t.quoteCount === 1 ? '' : 's'})`)
  const text = lines.length > 0 ? `Feedback themes of ${found.hit.key}:\n${lines.join('\n')}` : `${found.hit.key} has no feedback themes${input.status ? ` with status ${input.status}` : ''}.`
  return { result, text }
})

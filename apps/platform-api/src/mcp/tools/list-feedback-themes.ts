/**
 * `list_feedback_themes` (SAG-05 step 4): a project's feedback themes (`THM-<n>`), oldest first, with how many items
 * each has by status, so an agent can see what users keep asking for before it plans work. FB-1 adds how many quotes back
 * each theme and its newest quotes (the users' own words, with the item's key), and `sort` by quotes or items. Needs
 * `specs:read` and a
 * role on the project (`feedback.read`: Viewers and above), else the project is not found. Theme titles and
 * descriptions and quotes are people's text: the tool's description tells the client to treat them as data. Of the items
 * only the new ones in no theme yet are named (`unsorted`, on the first page of all themes: their key and title), so that an agent
 * asked to sort the new feedback finds it; who sent an item is never told. FB-2 adds each theme's type, priority, feature, assignee, labels and
 * the first 1,000 characters of its brief, the filters by type, priority, assignee (`me`, `none`) and label, and the
 * sorts by those fields. SWI-2: the run of an automation also gets the new themes that other runs proposed and that wait for a person's yes
 * (`proposed`), so that two messages about one problem end in one theme. FDB-1 adds what each theme is (`verdict`). FB-3 adds when each theme's newest item came (`lastItemAt`), so Groom themes can tell a stale one.
 */
import { proposedThemes } from '../../automations/pending-calls.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { FEEDBACK_QUOTE_LIMITS } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { latestQuotes, listThemes, themeBriefs, themeLastItems, unsortedItems } from '../../feedback/store.ts'
import { verdictWords } from '../../feedback/verdicts.ts'
import { agentTurnOf } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { THEME_VERDICT_WORDS } from './get-feedback-theme.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

export const listFeedbackThemesTool = defineSpecsTool('list_feedback_themes', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_feedback_themes', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const from = Number(input.cursor ?? 0)
  const { themes, listable, total, proposed, unsorted } = await inOrg(deps, ctx, found.org, 'list_feedback_themes', async (tx) => {
    if (!(await mayOnFeedback(tx, ctx.principal.userId, found.hit.id, 'feedback.read'))) throw new McpToolFailure('not_found', `The project ${input.project} was not found, or you cannot open it.`)
    const filters = {
      ...(input.status ? { status: input.status } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.label ? { label: input.label } : {}),
      ...(input.assignee ? { assignee: input.assignee === 'me' ? ctx.principal.userId : 'none' } : {}),
    }
    const { themes: all, more } = await listThemes(tx, found.hit.id, filters, input.sort)
    const unsorted = from === 0 && Object.keys(filters).length === 0 ? await unsortedItems(tx, found.hit.id, SPECS_MCP_LIMITS.unsortedFeedback) : { total: 0, items: [] }
    // each with three quotes and its brief: all of a large project's at once are more than an agent takes
    const list = all.slice(from, from + SPECS_MCP_LIMITS.themes)
    const briefs = await themeBriefs(
      tx,
      list.filter((t) => t.hasBrief).map((t) => t.id),
      SPECS_MCP_LIMITS.themeBriefChars,
    )
    const quotes = await latestQuotes(
      tx,
      list.map((t) => t.id),
      FEEDBACK_QUOTE_LIMITS.perThemeInTools,
    )
    const last = await themeLastItems(
      tx,
      list.map((t) => t.id),
    )
    const verdicts = await verdictWords(
      tx,
      list.map((t) => t.id),
    )
    return { themes: list.map((t) => ({ ...t, verdict: verdicts.get(t.id) ?? null, quotes: quotes.get(t.id) ?? [], brief: briefs.get(t.id) ?? null, lastItemAt: last.get(t.id) ?? null })), listable: all.length, total: all.length + more, proposed: agentTurnOf(ctx)?.automation ? await proposedThemes(tx, found.hit.id, ctx.principal.userId) : [], unsorted }
  })
  // the web app's theme page takes the key (`…/feedback/themes/THM-3`, apps/web/src/specs/paths.ts)
  const base = `${projectUrl(deps, found.org.slug, found.hit.key)}/feedback/themes`
  const result = {
    project: { id: found.hit.id, key: found.hit.key, name: found.hit.name },
    themes: themes.map((t) => ({
      key: t.key,
      title: t.title,
      description: t.description,
      status: t.status,
      counts: t.counts,
      quoteCount: t.quoteCount,
      quotes: t.quotes,
      type: t.type,
      priority: t.priority,
      feature: t.feature ? { name: t.feature.name, title: t.feature.title } : null,
      assignee: t.assignee ? { name: t.assignee.name, former: t.assignee.former } : null,
      labels: t.labels.map((l) => l.name),
      brief: t.brief?.text ?? null,
      briefTruncated: t.brief?.truncated ?? false,
      lastItemAt: t.lastItemAt ? t.lastItemAt.toISOString() : null,
      verdict: t.verdict,
      url: `${base}/${t.key}`,
    })),
    total,
    nextCursor: themes.length > 0 && from + themes.length < listable ? String(from + themes.length) : null,
    ...(proposed.length > 0 ? { proposed } : {}),
    ...(unsorted.total > 0 ? { unsorted } : {}),
  }
  const facts = (t: (typeof result.themes)[number]): string[] => [
    t.status,
    ...(t.type ? [t.type.replace('_', ' ')] : []),
    ...(t.verdict ? [THEME_VERDICT_WORDS[t.verdict]] : []),
    ...(t.priority !== 'none' ? [`${t.priority} priority`] : []),
    ...(t.feature ? [`feature ${t.feature.title || t.feature.name}`] : []),
    ...(t.assignee ? [`assigned to ${t.assignee.former ? 'a former member' : (t.assignee.name ?? 'an unnamed member')}`] : []),
    ...(t.labels.length > 0 ? [`labels ${t.labels.join(', ')}`] : []),
    `${t.counts.total} item${t.counts.total === 1 ? '' : 's'}`,
    `${t.quoteCount} quote${t.quoteCount === 1 ? '' : 's'}`,
    ...(t.lastItemAt ? [`newest item ${t.lastItemAt.slice(0, 10)}`] : []),
  ]
  const lines = result.themes.map((t) => `- **${t.key}** ${t.title} (${facts(t).join(', ')})`)
  const which = lines.length < total ? ` (${from + 1} to ${from + lines.length} of ${total})` : ''
  const more = result.nextCursor ? `\n\nMore follow: call again with cursor ${result.nextCursor}.` : ''
  const news =
    unsorted.total > 0
      ? `\n\nNew items in no theme yet${unsorted.items.length < unsorted.total ? ` (the oldest ${unsorted.items.length} of ${unsorted.total})` : ''}; read each one whole with get_feedback_item:\n${unsorted.items.map((i) => `- **${i.key}** ${i.title.replace(/\s+/g, ' ')} (sent ${i.sentAt.slice(0, 10)})`).join('\n')}`
      : ''
  const listed = lines.length > 0 ? `Feedback themes of ${found.hit.key}${which}:\n${lines.join('\n')}${more}` : from > 0 ? `${found.hit.key} has ${total} of these themes: none is left after ${from}.` : `${found.hit.key} has no feedback themes${input.status ? ` with status ${input.status}` : ''}.`
  const text = `${listed}${news}`
  if (proposed.length === 0) return { result, text }
  const waiting = proposed.map((p) => `- “${p.title}” (${p.items.join(', ')})${p.description ? `: ${p.description.replace(/\s+/g, ' ')}` : ''}`)
  return {
    result,
    text: `${text}\n\nNew themes that are proposed already and wait for a person's yes. They have no key yet:\n${waiting.join('\n')}\nFor an item that asks for the same thing as one of them, propose a new theme with exactly that title: both items then come into one theme.`,
  }
})

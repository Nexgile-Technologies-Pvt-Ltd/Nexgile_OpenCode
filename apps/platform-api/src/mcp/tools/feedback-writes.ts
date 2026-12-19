/**
 * FB-3: the project agent's feedback writes, for the skills Triage feedback, Groom themes and Theme work item and the
 * Recommended automation Triage feedback:
 *
 * - `triage_feedback`: one item into the theme that asks for the same thing (or a new theme), a quote of its words in
 *   that theme, and a link to a work item that already covers it;
 * - `update_feedback_theme`: a theme's brief, feature, type, priority or status (archive a stale theme);
 * - `merge_feedback_themes`: themes that ask for the same thing merged into one (feedback/agent-changes.ts).
 *
 * Only the Ask the agent chat's own client lists them (`agentOnly`), and only a call with a turn's token makes one:
 * - **In a chat**, the call checks everything and adds a `feedback` proposal to the answer; nothing changes until the
 *   person applies it (agent-chat/service.ts `applyProposal`), as themselves, and a proposal applied once the item was
 *   triaged otherwise, or a theme archived, answers 409 `stale`.
 * - **In an automation's run**, the call is made as the run-as person, by default only once a person approved it (the
 *   run's policy, Confirm: automations/agent-prompt.ts; it waits under Needs attention). `beforeHold` makes the same
 *   checks first, so a call that would be refused is refused before it is kept for anyone. An approved call runs the tool
 *   again: it reads the item and themes as they are then.
 *
 * Both need `feedback.triage` on the project (an Editor or above) for the person (the one who asked, or the run-as
 * person): `forbidden` otherwise. The project must be the chat's (`checkTurnWrite`, which also refuses while
 * `specs.agent_writes` is off or once the answer ended). `feature_disabled` while the kill switch
 * `specs.feedback_agent` is off (they are not listed then). The item, themes and work item are named by key: one the
 * project does not have answers `invalid_input`. A quote is the item's own words: the call finds them in its text (the
 * first place they occur) and refuses words the text does not hold. A change that changes nothing answers
 * `invalid_input` (`details.reason` `nothing_to_change`). In an automation, `triage_feedback` triages only an item that
 * is New and in no theme (or adds to the theme it is in): one a person triaged, also while the call waited for
 * approval, answers `version_conflict` (`details.reason` `already_triaged`) and stays as it is.
 */
import type { OrgTx } from '@nexgile/db'
import { checkQuoteFields, checkThemeFields, type AgentChatFeedbackChange } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { applyFeedbackChange } from '../../feedback/agent-changes.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { findQuote, itemByNumber, readTheme, themeByNumber, type ItemRow, type ThemeRow } from '../../feedback/store.ts'
import { addTurnProposal } from '../../specs/agent-chat/proposals.ts'
import { findItem } from '../../specs/work-items/records.ts'
import { agentTurnOf, checkTurnWrite, type AgentTurnRef } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { feedbackEnvOf } from './create-feedback-theme.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl } from './lookup.ts'

export const FEEDBACK_AGENT_FLAG = 'specs.feedback_agent'

/** What a call says while `specs.feedback_agent` is off (the tools are not listed then). */
export const FEEDBACK_AGENT_OFF =
  "The agent's changes to feedback are turned off here: say in your answer which theme, quote, brief or merge you would have proposed, for a person to make on the Feedback page."

const FEEDBACK_WRITE_TOOLS = ['triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'] as const
type FeedbackWriteTool = (typeof FEEDBACK_WRITE_TOOLS)[number]

export const isFeedbackWriteTool = (name: string): name is FeedbackWriteTool => (FEEDBACK_WRITE_TOOLS as readonly string[]).includes(name)

/** Whether the kill switch is on for the person (in `orgId`, when known). */
export function feedbackAgentOn(deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean {
  return deps.app.flags.isEnabled(FEEDBACK_AGENT_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })
}

/** Where the call acts: the turn, and the project (the chat's), after the turn's checks. */
interface Place {
  turn: AgentTurnRef
  org: McpOrganisation
  project: { id: string; key: string; name: string }
}

const invalid = (message: string, details: Record<string, unknown> = {}) => new McpToolFailure('invalid_input', message, details)

async function placeOf(deps: McpToolDeps, ctx: McpToolContext, name: FeedbackWriteTool, input: { organisation?: string | undefined; project: string }): Promise<Place> {
  const turn = agentTurnOf(ctx)
  if (!turn) throw new McpToolFailure('forbidden', `${name} is the project agent's, in an Ask the agent chat or an automation: this sign-in cannot call it.`)
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, name, `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  if (!feedbackAgentOn(deps, ctx, found.org.id)) throw new McpToolFailure('feature_disabled', FEEDBACK_AGENT_OFF, { flag: FEEDBACK_AGENT_FLAG })
  await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.id })
  return { turn, org: found.org, project: found.hit }
}

async function requireTriage(tx: OrgTx, ctx: McpToolContext, place: Place): Promise<void> {
  if (!(await mayOnFeedback(tx, ctx.principal.userId, place.project.id, 'feedback.triage'))) {
    throw new McpToolFailure('forbidden', `Your role in ${place.project.key} does not allow triaging feedback (an Editor, Admin or Owner can): say in your answer what you would change.`)
  }
}

const numberOf = (key: string): number => Number(key.slice(key.indexOf('-') + 1))

async function itemOf(tx: OrgTx, place: Place, key: string, field: string): Promise<ItemRow> {
  const row = await itemByNumber(tx, place.project.id, numberOf(key))
  if (!row) throw invalid(`${key} is not a feedback item of ${place.project.key}.`, { field })
  return row
}

async function themeOf(tx: OrgTx, place: Place, key: string, field: string, opts: { open?: boolean } = {}): Promise<ThemeRow> {
  const row = await themeByNumber(tx, place.project.id, numberOf(key))
  if (!row) throw invalid(`${key} is not a feedback theme of ${place.project.key}: list_feedback_themes lists them.`, { field })
  if (opts.open && row.status === 'archived') throw invalid(`${key} is archived: name a theme that is not, or a new theme.`, { field })
  return row
}

/** A live feature document of the project by its name (FB-2: a theme's feature). */
async function featureNamed(tx: OrgTx, place: Place, name: string, field: string): Promise<{ id: string; name: string; title: string }> {
  const [f] = await tx.named('mcp.feedback_writes.feature')<{ id: string; name: string; title: string }>`
    select id, name, title from spec_documents
    where org_id = ${tx.orgId} and project_id = ${place.project.id} and kind = 'feature' and deleted_at is null and name = ${name}`
  if (!f) throw invalid(`${name} is not a feature of ${place.project.key}: list_spec_documents lists them by name.`, { field })
  return { id: f.id, name: f.name, title: [...f.title].slice(0, 200).join('') }
}

const ref = (row: { id: string; number: number; title: string }) => ({ id: row.id, number: row.number, title: row.title })
const oneLine = (text: string, max = 80): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  const chars = [...one]
  return chars.length <= max ? one : `${chars.slice(0, max - 1).join('')}…`
}

/** The place of `words` in `body`: where they first occur, as they are or without the spaces around them. */
function quoteIn(body: string, words: string): { text: string; start: number; end: number } | null {
  for (const text of [words, words.trim()]) {
    if (!text) continue
    const start = body.indexOf(text)
    if (start >= 0) return { text, start, end: start + text.length }
  }
  return null
}

type TriageInput = SpecsMcpToolInput<'triage_feedback'>
type TriageChange = Extract<AgentChatFeedbackChange, { tool: 'triage_feedback' }>

/** The triage `input` asks for, as a change of the project's feedback (nothing written). */
async function resolveTriage(tx: OrgTx, place: Place, input: TriageInput): Promise<TriageChange> {
  const item = await itemOf(tx, place, input.item, 'item')
  let theme: ThemeRow | null = null
  let newTheme: TriageChange['newTheme'] = null
  if (input.theme) {
    theme = await themeOf(tx, place, input.theme, 'theme', { open: true })
  } else if (input.newTheme) {
    const fields = { title: input.newTheme.title, ...(input.newTheme.description !== undefined ? { description: input.newTheme.description } : {}) }
    const problems = checkThemeFields(fields, 'input.newTheme')
    if (problems.length > 0) {
      const first = problems[0]!
      throw invalid(`${first.field.replace(/^input\./, '')}: ${first.max !== undefined ? `at most ${first.max} characters` : first.rule.replace(/_/g, ' ')}.`, { field: first.field.replace(/^input\./, '') })
    }
    const title = input.newTheme.title.trim()
    const same = await tx.named('mcp.feedback_writes.same_title')<{ number: number }>`
      select number from feedback_themes
      where org_id = ${tx.orgId} and project_id = ${place.project.id} and status <> 'archived' and lower(title) = lower(${title})
      order by number limit 1`
    if (same[0]) throw invalid(`THM-${same[0].number} already has this title: pass theme THM-${same[0].number} instead of a new theme.`, { field: 'newTheme.title', theme: `THM-${same[0].number}` })
    const feature = input.newTheme.feature !== undefined ? await featureNamed(tx, place, input.newTheme.feature, 'newTheme.feature') : null
    newTheme = { title, description: input.newTheme.description?.trim() ? input.newTheme.description.trim() : null, feature }
  }
  // an automation triages only what nobody triaged yet: an item a person put in another theme, marked a duplicate or
  // gave a status stays as it is, also when its call waited for approval meanwhile (it runs on the item as it is then)
  if (place.turn.automation && !(item.status === 'new' && item.themeId === null) && !(theme && item.themeId === theme.id)) {
    const now = item.themeId ? await readTheme(tx, item.themeId) : null
    throw new McpToolFailure(
      'version_conflict',
      `${input.item} was triaged by a person since it came in (it is ${item.status}${now ? ` in THM-${now.number}` : ''}): an automation leaves it as it is. Triage nothing for it, and say so in your answer.`,
      { reason: 'already_triaged', status: item.status, ...(now ? { theme: `THM-${now.number}` } : {}) },
    )
  }
  let quote: TriageChange['quote'] = null
  if (input.quote !== undefined) {
    const at = quoteIn(item.body, input.quote)
    const problem = at ? checkQuoteFields(at, item.body, 'input') : null
    if (!at || problem) {
      const why = problem?.rule === 'max_chars' ? `at most ${problem.max} characters` : `copy the words exactly from ${input.item}'s text (get_feedback_item gives it), one passage`
      throw invalid(`quote: ${why}.`, { field: 'quote' })
    }
    quote = at
  }
  let coveredBy: TriageChange['coveredBy'] = null
  if (input.coveredBy !== undefined) {
    const loc = await findItem(tx, input.coveredBy)
    if (!loc || loc.projectId !== place.project.id) throw invalid(`${input.coveredBy} is not a work item of ${place.project.key}.`, { field: 'coveredBy' })
    const [w] = await tx.named('mcp.feedback_writes.work_item')<{ key: string; title: string }>`
      select p.key || '-' || w.number::text as key, w.title from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
      where w.org_id = ${tx.orgId} and w.id = ${loc.id}`
    coveredBy = { id: loc.id, key: w!.key, title: w!.title }
  }
  // a change that changes nothing is refused, so an answer never carries an empty proposal
  if (theme && item.themeId === theme.id) {
    const quoteThere = !quote || (await findQuote(tx, { themeId: theme.id, itemId: item.id, startOffset: quote.start, endOffset: quote.end })) !== null
    const linkThere =
      !coveredBy ||
      (
        await tx.named('mcp.feedback_writes.link_there')<{ id: string }>`
          select id from feedback_links where org_id = ${tx.orgId} and from_kind = 'item' and from_id = ${item.id} and to_kind = 'work_item' and to_id = ${coveredBy.id}`
      ).length > 0
    if (quoteThere && linkThere) {
      throw invalid(`${input.item} is in THM-${theme.number} already${quote ? ' with that quote' : ''}${coveredBy ? ` and linked to ${coveredBy.key}` : ''}: nothing to change.`, { reason: 'nothing_to_change' })
    }
  }
  return {
    tool: 'triage_feedback',
    item: { ...ref(item), status: item.status, themeId: item.themeId },
    theme: theme ? ref(theme) : null,
    newTheme,
    quote,
    coveredBy,
  }
}

type UpdateInput = SpecsMcpToolInput<'update_feedback_theme'>
type UpdateChange = Extract<AgentChatFeedbackChange, { tool: 'update_feedback_theme' }>
type ThemeField = 'brief' | 'feature' | 'type' | 'priority' | 'status'

/** The theme fields `input` changes, as a change (only the fields that differ from the theme's). */
async function resolveUpdate(tx: OrgTx, place: Place, input: UpdateInput): Promise<{ change: UpdateChange; fields: ThemeField[] }> {
  const theme = await themeOf(tx, place, input.theme, 'theme')
  const change: UpdateChange = { tool: 'update_feedback_theme', theme: ref(theme) }
  const fields: ThemeField[] = []
  if (input.brief !== undefined) {
    const brief = input.brief?.trim() ? input.brief.trim() : null
    const problems = checkThemeFields({ brief }, 'input')
    if (problems.length > 0) throw invalid('brief: at most 8 KB of Markdown, without control characters.', { field: 'brief' })
    if (brief !== theme.brief) {
      change.brief = brief
      fields.push('brief')
    }
  }
  if (input.feature !== undefined) {
    const feature = input.feature === null ? null : await featureNamed(tx, place, input.feature, 'feature')
    if ((feature?.id ?? null) !== theme.featureId) {
      change.feature = feature
      fields.push('feature')
    }
  }
  if (input.type !== undefined && input.type !== theme.type) {
    change.type = input.type
    fields.push('type')
  }
  if (input.priority !== undefined && input.priority !== theme.priority) {
    change.priority = input.priority
    fields.push('priority')
  }
  if (input.status !== undefined && input.status !== theme.status) {
    change.status = input.status
    fields.push('status')
  }
  if (fields.length === 0) throw invalid(`${input.theme} has these values already: nothing to change.`, { reason: 'nothing_to_change' })
  return { change, fields }
}

type MergeInput = SpecsMcpToolInput<'merge_feedback_themes'>
type MergeChange = Extract<AgentChatFeedbackChange, { tool: 'merge_feedback_themes' }>

async function resolveMerge(tx: OrgTx, place: Place, input: MergeInput): Promise<MergeChange> {
  const into = await themeOf(tx, place, input.into, 'into', { open: true })
  const themes: ThemeRow[] = []
  for (const key of input.themes) themes.push(await themeOf(tx, place, key, 'themes', { open: true }))
  return { tool: 'merge_feedback_themes', into: ref(into), themes: themes.map(ref) }
}

/** One line for the proposal (the web app writes its own from the change). */
function summaryOf(change: AgentChatFeedbackChange): string {
  if (change.tool === 'triage_feedback') {
    const where = change.theme ? `THM-${change.theme.number} ${oneLine(change.theme.title, 60)}` : `a new theme ${oneLine(change.newTheme!.title, 60)}`
    return oneLine(`FB-${change.item.number} into ${where}${change.quote ? ', with a quote' : ''}${change.coveredBy ? `, covered by ${change.coveredBy.key}` : ''}`, 300)
  }
  if (change.tool === 'update_feedback_theme') {
    const parts = (['brief', 'feature', 'type', 'priority', 'status'] as const).filter((f) => change[f] !== undefined)
    return oneLine(`THM-${change.theme.number}: ${parts.join(', ')}`, 300)
  }
  return oneLine(`${change.themes.map((t) => `THM-${t.number}`).join(', ')} merged into THM-${change.into.number}`, 300)
}

/** Adds the change to the chat's answer as a `feedback` proposal; answers its id. */
async function proposeChange(tx: OrgTx, place: Place, change: AgentChatFeedbackChange, reason: string | undefined): Promise<string> {
  const made = await addTurnProposal(tx, place.turn.messageId, { kind: 'feedback', summary: summaryOf(change), change, reason: reason?.trim() ? reason.trim() : null })
  return made.id
}

const PROPOSED = ': the person sees it under your answer and decides. Nothing has changed yet.'

export const triageFeedbackTool = defineSpecsTool(
  'triage_feedback',
  async (deps, input, ctx) => {
    const place = await placeOf(deps, ctx, 'triage_feedback', input)
    const chat = !place.turn.automation
    const out = await inOrg(deps, ctx, place.org, 'triage_feedback', async (tx) => {
      await requireTriage(tx, ctx, place)
      const change = await resolveTriage(tx, place, input)
      if (chat) return { change, proposal: await proposeChange(tx, place, change, input.reason), done: null }
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), { userId: ctx.principal.userId, userAgent: ctx.meta.userAgent ?? null }, place.project.id, change, { stale: false })
      return { change, proposal: null, done }
    })
    const base = `${projectUrl(deps, place.org.slug, place.project.key)}/feedback`
    const itemKey = `FB-${out.change.item.number}`
    const themeKey = out.done ? `THM-${out.done.theme.number}` : out.change.theme ? `THM-${out.change.theme.number}` : null
    const themeTitle = out.done?.theme.title ?? out.change.theme?.title ?? out.change.newTheme!.title
    const status = out.proposal || out.change.item.status !== 'new' ? out.change.item.status : 'triaged'
    const result = {
      proposal: out.proposal ? { id: out.proposal } : null,
      item: { key: itemKey, status, url: `${base}/${itemKey}` },
      theme: { key: themeKey, title: themeTitle, created: out.done ? out.done.themeCreated : out.change.theme === null },
      quoted: out.done ? out.done.quoted : out.change.quote !== null,
      coveredBy: out.change.coveredBy?.key ?? null,
    }
    const where = themeKey ? `**${themeKey}**` : 'a new theme'
    const extra = `${result.quoted ? ', with a quote of its words' : ''}${result.coveredBy ? `, linked to ${result.coveredBy}` : ''}`
    const text = out.proposal
      ? `Proposed putting **${itemKey}** in ${where}${extra} as ${out.proposal}${PROPOSED}`
      : `**${itemKey}** is in ${where}${out.done?.themeCreated ? ' (new)' : ''} now${extra}: ${base}/themes/${themeKey}`
    return { result, text }
  },
  {
    async beforeHold(deps, input, ctx) {
      const place = await placeOf(deps, ctx, 'triage_feedback', input)
      await inOrg(deps, ctx, place.org, 'triage_feedback', async (tx) => {
        await requireTriage(tx, ctx, place)
        await resolveTriage(tx, place, input)
      })
    },
  },
)

export const updateFeedbackThemeTool = defineSpecsTool(
  'update_feedback_theme',
  async (deps, input, ctx) => {
    const place = await placeOf(deps, ctx, 'update_feedback_theme', input)
    const chat = !place.turn.automation
    const out = await inOrg(deps, ctx, place.org, 'update_feedback_theme', async (tx) => {
      await requireTriage(tx, ctx, place)
      const { change, fields } = await resolveUpdate(tx, place, input)
      if (chat) return { change, fields, proposal: await proposeChange(tx, place, change, input.reason) }
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), { userId: ctx.principal.userId, userAgent: ctx.meta.userAgent ?? null }, place.project.id, change, { stale: false })
      return { change, fields: done.fields as ThemeField[], proposal: null }
    })
    const key = `THM-${out.change.theme.number}`
    const url = `${projectUrl(deps, place.org.slug, place.project.key)}/feedback/themes/${key}`
    const result = { proposal: out.proposal ? { id: out.proposal } : null, theme: { key, url }, fields: out.fields }
    const text = out.proposal ? `Proposed a change of **${key}** (${out.fields.join(', ')}) as ${out.proposal}${PROPOSED}` : `Changed **${key}** (${out.fields.join(', ') || 'nothing'}): ${url}`
    return { result, text }
  },
  {
    async beforeHold(deps, input, ctx) {
      const place = await placeOf(deps, ctx, 'update_feedback_theme', input)
      await inOrg(deps, ctx, place.org, 'update_feedback_theme', async (tx) => {
        await requireTriage(tx, ctx, place)
        await resolveUpdate(tx, place, input)
      })
    },
  },
)

export const mergeFeedbackThemesTool = defineSpecsTool(
  'merge_feedback_themes',
  async (deps, input, ctx) => {
    const place = await placeOf(deps, ctx, 'merge_feedback_themes', input)
    const chat = !place.turn.automation
    const out = await inOrg(deps, ctx, place.org, 'merge_feedback_themes', async (tx) => {
      await requireTriage(tx, ctx, place)
      const change = await resolveMerge(tx, place, input)
      if (chat) return { change, proposal: await proposeChange(tx, place, change, input.reason), moved: { items: 0, quotes: 0 } }
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), { userId: ctx.principal.userId, userAgent: ctx.meta.userAgent ?? null }, place.project.id, change, { stale: false })
      return { change, proposal: null, moved: done.moved }
    })
    const intoKey = `THM-${out.change.into.number}`
    const url = `${projectUrl(deps, place.org.slug, place.project.key)}/feedback/themes/${intoKey}`
    const keys = out.change.themes.map((t) => `THM-${t.number}`)
    const result = { proposal: out.proposal ? { id: out.proposal } : null, into: { key: intoKey, url }, themes: keys, items: out.moved.items, quotes: out.moved.quotes }
    const text = out.proposal
      ? `Proposed merging ${keys.join(', ')} into **${intoKey}** as ${out.proposal}${PROPOSED}`
      : `Merged ${keys.join(', ')} into **${intoKey}** (${out.moved.items} item${out.moved.items === 1 ? '' : 's'} and ${out.moved.quotes} quote${out.moved.quotes === 1 ? '' : 's'} moved; the merged themes are archived): ${url}`
    return { result, text }
  },
  {
    async beforeHold(deps, input, ctx) {
      const place = await placeOf(deps, ctx, 'merge_feedback_themes', input)
      await inOrg(deps, ctx, place.org, 'merge_feedback_themes', async (tx) => {
        await requireTriage(tx, ctx, place)
        await resolveMerge(tx, place, input)
      })
    },
  },
)

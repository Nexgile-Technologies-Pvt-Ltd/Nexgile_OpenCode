/**
 * FB-3: the project agent's feedback writes, for the skills Triage feedback, Groom themes and Theme work item and the
 * Recommended automation Triage feedback:
 *
 * - `triage_feedback`: one item into the theme that asks for the same thing (or a new theme), a quote of its words in
 *   that theme, and a link to a work item that already covers it. A message with further wishes (`also`, FDB-1) is quoted
 *   in a theme for each of them as well;
 * - `update_feedback_theme`: a theme's brief, feature, type, priority or status (archive a stale theme), or a draft of
 *   its business case (SCP-8), in which every number is marked as given, by an item that has it, or as a guess;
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
import { checkQuoteFields, checkThemeFields, THEME_CASE_TEXT_FIELDS, ThemeCaseDraft as ThemeCaseDraftSchema, type AgentChatFeedbackChange, type ThemeCaseDraft } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { caseDraftSourceKeys, caseNumberSource, caseThemeSource, checkCaseDraft } from '@nexgile/spec-model/theme-case'
import { applyFeedbackChange, seenOfTheme } from '../../feedback/agent-changes.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { caseOfTheme, sameCaseValue, THEME_CASES_FLAG } from '../../feedback/cases.ts'
import { findQuote, itemByNumber, readTheme, themeByNumber, themeCounts, type ItemRow, type ThemeRow } from '../../feedback/store.ts'
import { addTurnProposal } from '../../specs/agent-chat/proposals.ts'
import { findItem } from '../../specs/work-items/records.ts'
import { agentTurnOf, checkTurnWrite, type AgentTurnRef } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { feedbackActorOf, feedbackEnvOf } from './create-feedback-theme.ts'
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
    where org_id = ${tx.orgId} and project_id = ${place.project.id} and kind = 'feature' and deleted_at is null and retired_at is null and name = ${name}`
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

/** The theme a wish goes to: one the project has, or a new one no live theme's title says already. `at` names the input's fields. */
async function wishTheme(tx: OrgTx, place: Place, wish: Pick<TriageInput, 'theme' | 'newTheme'>, at: { theme: string; newTheme: string; title: string }): Promise<{ theme: ThemeRow | null; newTheme: TriageChange['newTheme'] }> {
  if (wish.theme) return { theme: await themeOf(tx, place, wish.theme, at.theme, { open: true }), newTheme: null }
  const fresh = wish.newTheme!
  const problems = checkThemeFields({ title: fresh.title, ...(fresh.description !== undefined ? { description: fresh.description } : {}) }, at.newTheme)
  if (problems.length > 0) {
    const first = problems[0]!
    const field = first.field.endsWith('.title') ? at.title : first.field
    throw invalid(`${field}: ${first.max !== undefined ? `at most ${first.max} characters` : first.rule.replace(/_/g, ' ')}.`, { field })
  }
  const title = fresh.title.trim()
  const same = await tx.named('mcp.feedback_writes.same_title')<{ number: number }>`
    select number from feedback_themes
    where org_id = ${tx.orgId} and project_id = ${place.project.id} and status <> 'archived' and lower(title) = lower(${title})
    order by number limit 1`
  // SWI-2: two runs proposed one new theme, and a person said yes to both: the first yes made it, the second joins it
  if (same[0] && place.turn.automation?.approved) return { theme: await themeOf(tx, place, `THM-${same[0].number}`, at.title, { open: true }), newTheme: null }
  if (same[0]) throw invalid(`THM-${same[0].number} already has this title: pass theme THM-${same[0].number} instead of a new theme.`, { field: at.title, theme: `THM-${same[0].number}` })
  const feature = fresh.feature !== undefined ? await featureNamed(tx, place, fresh.feature, `${at.newTheme}.feature`) : null
  return { theme: null, newTheme: { title, description: fresh.description?.trim() ? fresh.description.trim() : null, feature } }
}

/** What makes two wishes name the same theme: its id, or the title of a new one. */
const wishId = (w: { theme: ThemeRow | null; newTheme: TriageChange['newTheme'] }): string => w.theme?.id ?? w.newTheme!.title.toLowerCase()

/** The words `quote` in the item's text; refused when the text does not hold them or they are too long. */
function wishQuote(item: ItemRow, itemKey: string, quote: string, field: string): NonNullable<TriageChange['quote']> {
  const at = quoteIn(item.body, quote)
  const problem = at ? checkQuoteFields(at, item.body, 'input') : null
  if (at && !problem) return at
  const why = problem?.rule === 'max_chars' ? `at most ${problem.max} characters` : `copy the words exactly from ${itemKey}'s text (get_feedback_item gives it), one passage`
  throw invalid(`${field}: ${why}.`, { field })
}

/** The triage `input` asks for, as a change of the project's feedback (nothing written). */
async function resolveTriage(tx: OrgTx, place: Place, input: TriageInput): Promise<TriageChange> {
  const item = await itemOf(tx, place, input.item, 'item')
  const { theme, newTheme } = await wishTheme(tx, place, input, { theme: 'theme', newTheme: 'newTheme', title: 'newTheme.title' })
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
  const quote = input.quote !== undefined ? wishQuote(item, input.item, input.quote, 'quote') : null
  // FDB-1: each further wish of the message, in a theme of its own
  const also: NonNullable<TriageChange['also']> = []
  const taken = new Set([wishId({ theme, newTheme })])
  let furtherThere = true
  for (const [i, { newTitle, ...wish }] of (input.also ?? []).entries()) {
    const at = `also.${i}`
    const further = await wishTheme(tx, place, newTitle === undefined ? wish : { newTheme: { title: newTitle } }, { theme: `${at}.theme`, newTheme: at, title: `${at}.newTitle` })
    if (taken.has(wishId(further))) {
      throw invalid(`${at}: ${further.theme ? `THM-${further.theme.number}` : `“${oneLine(further.newTheme!.title, 60)}”`} is named for another wish of ${input.item} already: name another theme, or leave this wish out.`, { field: at })
    }
    taken.add(wishId(further))
    const words = wishQuote(item, input.item, wish.quote, `${at}.quote`)
    furtherThere &&= further.theme !== null && (await findQuote(tx, { themeId: further.theme.id, itemId: item.id, startOffset: words.start, endOffset: words.end })) !== null
    also.push({ theme: further.theme ? ref(further.theme) : null, newTheme: further.newTheme, quote: words })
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
    if (quoteThere && linkThere && furtherThere) {
      throw invalid(`${input.item} is in THM-${theme.number} already${quote ? ' with that quote' : ''}${also.length > 0 ? ' and quoted for its further wishes' : ''}${coveredBy ? ` and linked to ${coveredBy.key}` : ''}: nothing to change.`, { reason: 'nothing_to_change' })
    }
  }
  return {
    tool: 'triage_feedback',
    item: { ...ref(item), status: item.status, themeId: item.themeId },
    theme: theme ? ref(theme) : null,
    newTheme,
    quote,
    ...(also.length > 0 ? { also } : {}),
    coveredBy,
  }
}

type UpdateInput = SpecsMcpToolInput<'update_feedback_theme'>
type UpdateChange = Extract<AgentChatFeedbackChange, { tool: 'update_feedback_theme' }>
type ThemeField = 'brief' | 'feature' | 'type' | 'priority' | 'status' | 'case'

/** The theme fields `input` changes, as a change (only the fields that differ from the theme's). */
async function resolveUpdate(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, place: Place, input: UpdateInput): Promise<{ change: UpdateChange; fields: ThemeField[] }> {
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
  if (input.case !== undefined) {
    const drafted = await resolveCase(deps, ctx, tx, place, theme, input.case)
    if (drafted) {
      change.case = drafted.draft
      change.caseSeen = drafted.seen
      fields.push('case')
    }
  }
  if (fields.length === 0) throw invalid(`${input.theme} has these values already: nothing to change.`, { reason: 'nothing_to_change' })
  const seen = seenOfTheme(theme, change)
  return { change: seen ? { ...change, seen } : change, fields }
}

/**
 * SCP-8: the drafted business case, checked: every number of a text is marked in its sentence, every number field says
 * whether it is given (and by which item) or a guess, and a given one is in the text it names. Null when it changes
 * nothing. A decided case is not drafted: a person opens it again first.
 */
async function resolveCase(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, place: Place, theme: ThemeRow, input: NonNullable<UpdateInput['case']>): Promise<{ draft: ThemeCaseDraft; seen: string | null } | null> {
  if (!deps.app.flags.isEnabled(THEME_CASES_FLAG, { orgId: tx.orgId, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Business cases are turned off here: write your draft in your answer instead.', { flag: THEME_CASES_FLAG })
  }
  const now = await caseOfTheme(tx, theme.id, deps.app.now())
  if (now?.decision) throw invalid(`THM-${theme.number}'s case is decided (${now.state}): a person opens it again, with a reason, before it is changed. Say in your answer what you would change.`, { reason: 'case_decided' })
  const amounts = { people: input.people, valueAmount: input.valueAmount, cost: input.cost && 'amount' in input.cost ? input.cost : undefined }
  const numbers = Object.entries(amounts).flatMap(([f, n]) => (n ? [[f as keyof typeof amounts, n] as const] : []))
  const texts = THEME_CASE_TEXT_FIELDS.flatMap((f) => (input[f] === undefined ? [] : [[f, input[f]] as const]))
  const written = { texts, numbers }
  const problem = checkCaseDraft(written, await caseSources(tx, theme, caseDraftSourceKeys(written)))
  if (problem) throw invalid(`case.${problem.message}`, { field: `case.${problem.field}`, problem: problem.problem.kind, number: problem.problem.number })
  const draft = Object.fromEntries([...texts, ...numbers.map(([f, n]) => [f, { ...n, from: caseNumberSource(n) }])]) as ThemeCaseDraft
  if (input.cost && 'size' in input.cost) draft.cost = input.cost
  // the same rules as a person's case (two decimals, one line of a unit)
  const checked = ThemeCaseDraftSchema.safeParse(draft)
  if (!checked.success) {
    const issue = checked.error.issues[0]!
    throw invalid(`case.${issue.path.join('.')}: ${issue.message}.`, { field: `case.${issue.path.join('.')}` })
  }
  const same = now !== null && (Object.keys(checked.data) as Array<keyof ThemeCaseDraft>).every((f) => sameCaseValue(checked.data[f], now[f]))
  return same ? null : { draft: checked.data, seen: now?.updatedAt ?? null }
}

/** The text of the theme (`THM-n`: its own, and how many items it has) and of its items named by key. */
async function caseSources(tx: OrgTx, theme: ThemeRow, keys: readonly string[]): Promise<Map<string, string>> {
  const counts = await themeCounts(tx, [theme.id])
  const out = new Map([[`THM-${theme.number}`, caseThemeSource({ ...theme, items: counts.get(theme.id)?.total ?? 0 })]])
  const wanted = [...new Set(keys.filter((k) => /^FB-[1-9][0-9]{0,8}$/.test(k)).map((k) => Number(k.slice(3))))].slice(0, 200)
  if (wanted.length > 0) {
    const rows = await tx.named('mcp.feedback_writes.case_sources')<{ number: number; title: string; body: string }>`
      select number, title, body from feedback_items where org_id = ${tx.orgId} and theme_id = ${theme.id} and number = any(${`{${wanted.join(',')}}`}::int[])`
    for (const r of rows) out.set(`FB-${r.number}`, `${r.title}\n${r.body}`)
  }
  return out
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
    const further = (change.also ?? []).map((w) => (w.theme ? `THM-${w.theme.number}` : `a new theme ${oneLine(w.newTheme!.title, 60)}`))
    return oneLine(`FB-${change.item.number} into ${where}${change.quote ? ', with a quote' : ''}${further.length > 0 ? `, and quoted in ${further.join(', ')}` : ''}${change.coveredBy ? `, covered by ${change.coveredBy.key}` : ''}`, 300)
  }
  if (change.tool === 'update_feedback_theme') {
    const parts = (['brief', 'feature', 'type', 'priority', 'status', 'case'] as const).filter((f) => change[f] !== undefined)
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
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), feedbackActorOf(ctx), place.project.id, change, { stale: false })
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
      also: out.done
        ? out.done.also.map((a) => ({ key: `THM-${a.number}`, title: a.title, created: a.created }))
        : (out.change.also ?? []).map((w) => ({ key: w.theme ? `THM-${w.theme.number}` : null, title: w.theme?.title ?? w.newTheme!.title, created: w.theme === null })),
      coveredBy: out.change.coveredBy?.key ?? null,
    }
    const where = themeKey ? `**${themeKey}**` : 'a new theme'
    const further = result.also.map((a) => (a.key ? `**${a.key}**${out.proposal || !a.created ? '' : ' (new)'}` : 'a new theme'))
    const extra = `${result.quoted ? ', with a quote of its words' : ''}${further.length > 0 ? `, and quoting it in ${further.join(', ')}` : ''}${result.coveredBy ? `, linked to ${result.coveredBy}` : ''}`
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
      const { change, fields } = await resolveUpdate(deps, ctx, tx, place, input)
      if (chat) return { change, fields, proposal: await proposeChange(tx, place, change, input.reason) }
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), feedbackActorOf(ctx), place.project.id, change, { stale: false })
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
        await resolveUpdate(deps, ctx, tx, place, input)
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
      const done = await applyFeedbackChange(tx, feedbackEnvOf(deps, ctx), feedbackActorOf(ctx), place.project.id, change, { stale: false })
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

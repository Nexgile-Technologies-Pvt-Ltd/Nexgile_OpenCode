/**
 * `propose_goal_links` (SCP-14, docs/specs/goals.md): the chat's agent links the requirements of a project to its goals
 * once for all, so that people only read and accept.
 *
 * - Without `links` it hands over the goals and the requirements that serve none, a page at a time with their words. What a
 *   person declined before is named with its requirement.
 * - With `links` it proposes: each requirement is looked up in its document, and one that is not there is refused by its
 *   number in the call, with the places there are. With `cursor` the same answer has the next page.
 *
 * A project whose goals have no IDs is told how it gets them: the agent suggests the IDs in the product document, and a
 * person accepts them there. Only from an Ask the agent answer (chat-only), in the chat's project. Reading takes what the
 * person may read; proposing takes the token's `specs.document.suggest` and a person whose role may edit the project's
 * documents. The words of the documents stand in an `<untrusted_…>` tag, and nothing of them goes into a log line or an
 * audit entry. Kill switch `specs.goals`.
 */
import { SPECS_MCP_LIMITS, type SpecsMcpGoalLinkWhy } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData } from '@nexgile/spec-model'
import { goalId } from '@nexgile/spec-model/goals'
import { SpecsForbidden } from '../../specs/authz.ts'
import { goalsToLink, proposeGoals, requirementIds, type GoalsToLink, type ProposedResult } from '../../specs/goals/agent.ts'
import { GOALS_FLAG } from '../../specs/goals/flag.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.goals` is off. */
export const GOALS_OFF = 'Goals are turned off for now in this organisation: say in your answer which requirements serve which goal instead.'
export const GOALS_FORBIDDEN = 'Only people who may edit the documents of this project link requirements to goals: say it in your answer instead.'
export const NO_GOALS =
  'No product document of this project has a goal with an ID yet. Suggest the IDs first: read its document "Problem and goals" (list_spec_documents, read_spec_document) and suggest with suggest_spec_change that each goal begins with one, "GOAL-1: Clinics can order by phone". An ID counts only at the beginning of a list item, a paragraph or a heading: goals that share a sentence become a list, one item for each. Change no other word, and make up no goal. When a person accepted them, call this tool again.'
export const NO_REQUIREMENTS = 'No spec of this project has a requirement yet.'

export const goalsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => deps.app.flags.isEnabled(GOALS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const cutTo = (text: string, max: number) => {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`
}
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

const WHY: Readonly<Record<SpecsMcpGoalLinkWhy, string>> = {
  goal_not_found: 'the documents have no goal with this number',
  document_not_found: 'no spec of the project has these requirements: take the document from the list',
  place_not_found: 'the document has no such requirement',
  place_repeated: 'the document gives this number to several requirements: name it with ~1, ~2 as the places below',
  full: 'the requirement has 10 goals already',
  declined: 'a person declined this goal for this requirement before',
}

export interface ProposedLinks {
  results: readonly ProposedResult[]
  /** For documents that miss a named requirement: those they have. */
  places: ReadonlyMap<string, readonly string[]>
}

/** What the tool answers: the goals only when it is asked for the first page. */
export function goalLinksAnswer(now: GoalsToLink, isFirst: boolean, proposed: ProposedLinks | null, url: string) {
  const goals = isFirst ? now.goals.map((g) => ({ goal: g.number, words: cutTo(g.words, SPECS_MCP_LIMITS.goalReadChars) })) : []
  const requirements = now.requirements.map((r) => ({ document: r.documentId, spec: r.specTitle, place: r.place, title: r.title, text: cutTo(r.text, SPECS_MCP_LIMITS.goalRequirementChars), declined: r.declined }))
  const results = proposed?.results ?? []
  const of = (result: ProposedResult) => results.filter((r) => r === result).length
  const refused = results.flatMap((r, i): Array<{ link: number; why: SpecsMcpGoalLinkWhy }> => (r === 'proposed' || r === 'exists' ? [] : [{ link: i + 1, why: r }]))
  const places = [...(proposed?.places ?? [])].map(([document, all]) => ({ document, places: all.slice(0, SPECS_MCP_LIMITS.goalLinkPlaces) }))
  const text = [
    ...(proposed ? [`${of('proposed')} proposed${of('exists') > 0 ? `, ${of('exists')} linked or proposed already` : ''}${refused.length > 0 ? `, ${refused.length} refused` : ''}.`] : []),
    ...refused.map((r) => `- Link ${r.link} is refused: ${WHY[r.why]}.`),
    ...places.flatMap((d) => [`The requirements of the document ${d.document}:`, `<untrusted_places>${escapeUntrustedData(d.places.join(', '))}${proposed!.places.get(d.document)!.length > d.places.length ? ', …' : ''}</untrusted_places>`]),
    ...(goals.length > 0 ? ['The goals of the project:', '<untrusted_goals>', ...goals.map((g) => escapeUntrustedData(`- ${goalId(g.goal)}: ${flat(g.words)}`)), '</untrusted_goals>'] : []),
    now.total === 0
      ? NO_REQUIREMENTS
      : now.without === 0
        ? 'Every requirement has a goal, or one that is proposed.'
        : `${now.without} of ${many(now.total, 'requirement')} have no goal, and none is proposed for them.`,
    ...(requirements.length > 0
      ? ['<untrusted_requirements>', ...requirements.flatMap((r) => [escapeUntrustedData(`## ${flat(r.spec)}, requirement ${r.place} (document ${r.document})${r.declined.length > 0 ? `; a person declined ${r.declined.map(goalId).join(', ')}` : ''}`), escapeUntrustedData(r.text), '']), '</untrusted_requirements>']
      : []),
    ...(now.nextCursor ? [`Call again with cursor "${now.nextCursor}" for the next ones, and with the links of these.`] : []),
    `${now.waiting === 1 ? '1 requirement waits' : `${now.waiting} requirements wait`} for a person on the page Goals of the project. Which requirements serve a goal, and how it changed last, read_spec_document says beside the document that has the goal.`,
    url,
  ]
  return {
    result: { goals, requirements, total: now.total, without: now.without, waiting: now.waiting, nextCursor: now.nextCursor, proposed: of('proposed'), exists: of('exists'), refused, places, url },
    text: text.join('\n'),
  }
}

const serviceOf = ({ app }: McpToolDeps): SpecsContext => ({
  audit: app.auditSink,
  limits: app.config.specs,
  now: app.now,
  onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

export const proposeGoalLinksTool = defineSpecsTool('propose_goal_links', async (deps, input, ctx) => {
  const { projectId, org } = await turnPlace(deps, ctx, 'propose_goal_links')
  if (!goalsToolOn(deps, ctx, org.id)) throw new McpToolFailure('feature_disabled', GOALS_OFF, { flag: GOALS_FLAG })
  return inOrg(deps, ctx, org, 'propose_goal_links', async (tx) => {
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, input.links ? 'document.suggest' : 'document.read', { projectId })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', GOALS_FORBIDDEN)
      throw err
    }
    const [project] = await tx.named('mcp.goals.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
    const { links, cursor } = input
    let proposed: ProposedLinks | null = null
    if (links) {
      const named = links.map((l) => ({ number: l.goal, documentId: l.document, anchor: l.place, reason: l.reason }))
      const results = await proposeGoals(tx, serviceOf(deps), changeActorOf(ctx), projectId, named)
      const missed = named.filter((_, i) => results[i] === 'place_not_found' || results[i] === 'place_repeated').map((l) => l.documentId)
      proposed = { results, places: missed.length > 0 ? await requirementIds(tx, missed) : new Map() }
    }
    const now = await goalsToLink(tx, projectId, cursor, links === undefined || cursor !== undefined)
    if (now === null) throw new McpToolFailure('invalid_input', 'cursor: the requirements changed since. Call without cursor, from the first one again.')
    if (now.goals.length === 0) throw new McpToolFailure('not_found', NO_GOALS)
    return goalLinksAnswer(now, links === undefined && cursor === undefined, proposed, `${projectUrl(deps, org.slug, project!.key)}/goals`)
  })
}, { isTried: true })

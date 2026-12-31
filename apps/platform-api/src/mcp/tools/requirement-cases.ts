/**
 * `record_requirement_cases` (DPH-6): what the chat's agent found out about the cases of a page's requirements
 * (docs/specs/features.md#how-complete-a-page-is): which criteria answer a case, that it is not needed and why, a question, or that
 * nothing answers it. The numbers in the bar of the page, in the tree and on the home follow at once.
 *
 * Only from an Ask the agent answer (chat-only), for a page of the chat's project, with the token's `specs.document.suggest` and by a
 * person whose role may edit the page, as for an answer they give themselves. An answer counts only with a criterion whose words are in
 * the text or in a suggestion that waits, and what a person said stays (`specs/requirement-cases/record.ts`). No word of it goes into a
 * log line or an audit entry. Kill switch `specs.full_depth`.
 */
import type { SpecsMcpCaseWhy } from '@nexgile/platform-client/mcp-tools'
import { hasCases } from '@nexgile/spec-model/cased-requirements'
import { SpecsForbidden } from '../../specs/authz.ts'
import { FULL_DEPTH_FLAG, fullDepthOn } from '../../specs/full-depth.ts'
import { casesSentence } from '../../specs/requirement-cases/note.ts'
import { recordNamedCases, requirementsWithSuggestions, waitingSuggestions, type RecordedNames } from '../../specs/requirement-cases/record.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, documentPlaceOf, findVisibleDocument, inOrg } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.full_depth` is off. */
export const CASES_OFF = 'The list of cases is turned off for now in this organisation: put what you found into your answer instead.'
export const CASES_FORBIDDEN = 'Only people who may edit this page record how its cases stand: put what you found into your answer instead.'

export const casesToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => fullDepthOn(deps.app.flags, orgId, ctx.principal.userId)

const WHY: Readonly<Record<SpecsMcpCaseWhy, string>> = {
  requirement_not_found: 'the page has no such requirement, or more than one with this title: name it by its number',
  case_not_found: "the project's list has no such case: take its id from the list of cases in the writing rules",
  criterion_not_found: 'one of its criteria is neither in the requirement nor in a suggestion that waits: name it by its number, or copy all its words',
  no_criterion: 'an answer needs the criteria that give it',
  no_reason: 'say in reason why the case is not needed',
  twice: 'the call names it twice',
}

/** What the tool answers. */
export function recordedCasesAnswer(named: ReadonlyArray<{ requirement: string; case: string }>, { recorded, waiting, kept, problems, depth }: RecordedNames, url: string) {
  const refused = problems.flatMap((why, i) => (why === null ? [] : [{ item: i + 1, why }]))
  const text = [
    `${recorded} recorded${refused.length > 0 ? `, ${refused.length} refused` : ''}.`,
    ...refused.map((r) => `- Item ${r.item} is refused: ${WHY[r.why]}.`),
    ...(refused.length > 0 && recorded > 0 ? ['The others are kept: send only the corrected ones.'] : []),
    ...(waiting > 0 ? [`${waiting} of them ${waiting === 1 ? 'counts' : 'count'} as answered once a person accepts the suggestion that holds the criterion.`] : []),
    ...(kept > 0 ? [`For ${kept} of them a person said something themselves, and that stays.`] : []),
    `The page now: ${casesSentence(depth)}.`,
    url,
  ]
  return { result: { recorded, refused, waiting, kept, ...depth, url }, text: text.join('\n') }
}

const serviceOf = ({ app }: McpToolDeps): SpecsContext => ({
  audit: app.auditSink,
  limits: app.config.specs,
  now: app.now,
  onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
  onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
})

export const recordRequirementCasesTool = defineSpecsTool('record_requirement_cases', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'record_requirement_cases')
  if (!casesToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', CASES_OFF, { flag: FULL_DEPTH_FLAG })
  const { waiting, url } = await inOrg(deps, ctx, place.org, 'record_requirement_cases', async (tx) => {
    const found = await findVisibleDocument(deps, tx, ctx.actor, input.document)
    if (!found || found.projectId !== place.projectId) throw new McpToolFailure('not_found', `The document ${input.document} was not found in this project, or you cannot open it.`)
    if (!hasCases(found.kind)) throw new McpToolFailure('invalid_input', 'document: only the requirements of a requirements document or of a feature go through the list of cases.')
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId, documentId: found.id })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId: place.projectId, documentId: found.id })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', CASES_FORBIDDEN)
      throw err
    }
    const where = (await documentPlaceOf(tx, found.id))!
    return { waiting: await waitingSuggestions(tx, found.id), url: documentUrl(deps, place.org.slug, where.projectKey, where.specSlug, found.kind, found.id, where.name) }
  })
  const suggested = await requirementsWithSuggestions(place.org.id, input.document, waiting)
  const recorded = await inOrg(deps, ctx, place.org, 'record_requirement_cases', (tx) => recordNamedCases(tx, serviceOf(deps), changeActorOf(ctx), input.document, suggested, input.cases))
  return recordedCasesAnswer(input.cases, recorded, url)
}, { isTried: true })

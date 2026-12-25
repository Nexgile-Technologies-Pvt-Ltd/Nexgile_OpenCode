/**
 * `suggest_measured_targets` (IMP-8): measured values with the margins a person chose, as acceptance criteria of a spec's
 * requirements document, in one suggestion (specs/measurements/targets.ts). The agent names the measurement and the margin; the
 * value, the sentence, today's worst day and the source are the server's, so none of them can be made up.
 *
 * - Every target is checked first; one that cannot be made refuses the whole call `invalid_input` with what is wrong with it.
 * - Only from an Ask the agent answer (chat-only), in the chat's project, with the rights, the writing rules, the limits and the
 *   record of `suggest_spec_change`. Kill switch `specs.measurements`.
 */
import type { MeasuredTargetProblem } from '@nexgile/platform-client'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { MEASUREMENTS_FLAG } from '../../specs/measurements/service.ts'
import { MeasuredTargetsNotWritten, MeasuredTargetsRefused, planTargets, suggestTargets } from '../../specs/measurements/targets.ts'
import { withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { defineSpecsTool } from './define.ts'
import { MEASUREMENTS_OFF, measurementToolsOn } from './list-measurements.ts'
import { authorizeAction, documentUrl, findVisibleDocument, inOrg } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'
import { WAITING } from './suggest-quality-targets.ts'
import { checkRoomAtEnd } from './suggest-spec-change.ts'

export const MEASURED_TARGET_PROBLEM_WORDS: Record<MeasuredTargetProblem, string> = {
  not_found: 'nobody imported a measurement of this name: use a name from list_measurements',
  no_target: 'no target is made of a start time or a share',
  margin: 'the margin is out of range: percent from -90 to 1000, or minutes from -720 to 720 for a time of day',
  words: 'does not read as a requirement with these words',
  twice: 'is in the call twice',
}

/**
 * What an agent reads that names another document, such as the project's constraints. It says what to do next, because an
 * agent that was only refused wrote the sentence with the measured value itself, through `suggest_quality_targets`.
 */
export const MEASURED_TARGETS_NOT_REQUIREMENTS =
  "document: targets out of measured values go into a spec's requirements document, and this document is none. Tell the person so and name the spec whose requirements could take them; write no sentence with a measured value yourself."

export const suggestMeasuredTargetsTool = defineSpecsTool('suggest_measured_targets', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'suggest_measured_targets')
  if (!measurementToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', MEASUREMENTS_OFF, { flag: MEASUREMENTS_FLAG })
  const plan = await inOrg(deps, ctx, place.org, 'suggest_measured_targets', async (tx) => {
    const visible = await findVisibleDocument(deps, tx, ctx.actor, input.document)
    if (visible?.projectId !== place.projectId) throw new McpToolFailure('not_found', `The document ${input.document} was not found in this chat's project, or you cannot open it.`)
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: visible.projectId, documentId: visible.id })
    if (visible.kind !== 'requirements') throw new McpToolFailure('invalid_input', MEASURED_TARGETS_NOT_REQUIREMENTS)
    try {
      return await planTargets(tx, place.projectId, { documentId: input.document, called: input.called, targets: input.targets })
    } catch (err) {
      if (!(err instanceof MeasuredTargetsRefused)) throw err
      throw new McpToolFailure('invalid_input', `Nothing was suggested. ${err.targets.map((t) => `${input.targets[t.index]!.measurement}: ${MEASURED_TARGET_PROBLEM_WORDS[t.problem]}${t.detail ? ` (${t.detail})` : ''}`).join('; ')}.`)
    }
  })
  await checkTurnRules(deps, ctx, { orgId: place.org.id, projectId: place.projectId, action: skillRuleActionOfKind('requirements') })
  checkRoomAtEnd('requirements', plan.sizeBytes, JSON.stringify(plan.targets.map((t) => t.text)))

  const made = await withTurnWrite(deps, ctx, { kind: 'suggestion', documentId: input.document }, async () => {
    try {
      return await suggestTargets(suggestionsEnvOf(deps), changeActorOf(ctx), place.org.id, plan, input.note)
    } catch (err) {
      if (!(err instanceof MeasuredTargetsNotWritten)) throw err
      if (err.reason === 'waiting') throw new McpToolFailure('needs_person', WAITING)
      throw new McpToolFailure('invalid_input', err.reason === 'same' ? 'Nothing was suggested: the document says exactly these targets already.' : 'The document changed while the suggestion was written; read it again and retry.')
    }
  })
  const url = `${documentUrl(deps, place.org.slug, plan.projectKey, plan.specSlug, 'requirements', input.document, null)}?suggestion=${made.suggestionId}`
  const { criteria } = made
  return {
    result: { suggestion: { id: made.suggestionId, status: 'pending' as const, url }, criteria },
    text: [`Suggested ${criteria.length} target${criteria.length === 1 ? '' : 's'} from what was measured; the document changes once the person accepts: ${url}`, ...criteria.map((c) => `- ${c.id}${c.instead ? ' (in place of its words of today)' : ''} ${c.text}`)].join('\n'),
  }
})

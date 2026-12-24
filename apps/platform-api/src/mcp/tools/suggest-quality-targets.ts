/**
 * `suggest_quality_targets` (SCP-5): the person's answers to `list_quality_questions` written into a spec's
 * requirements document, or the project's constraints document, as suggestions they accept in the editor. The agent
 * sends the numbers; the sentences are the catalogue's (`answerQuestions`), so a target is always a requirement the
 * grammar reads, and where it goes and which number it gets is the editor's own (`qualitySection`).
 *
 * - Every answer is checked first: a blank that is empty, no number or out of its range, a text that makes the sentence
 *   vague again, a question the organisation does not have. Anything wrong refuses the whole call `invalid_input`, with
 *   the question and the blank: nothing is written in parts. So does a target that the document has already.
 * - Without `called` the sentences call the system what most criteria of the document call it, else by its kind.
 * - A new section is one suggestion; in a document that has the section, its kind of system, its new targets and its new
 *   reasons are one each. While a suggestion with targets waits, a second one is refused: it would take the same numbers.
 * - Only from an Ask the agent answer (chat-only), in the chat's project, with the rights, the writing rules, the limits
 *   and the record of `suggest_spec_change`. Kill switch `specs.quality_targets`.
 */
import { QUALITY_SYSTEM_NAMES } from '@nexgile/spec-model/quality-catalogue'
import { answerQuestions, type QualityAnswerIssue } from '@nexgile/spec-model/quality-entries'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { qualityTargetsOf, sameTarget, systemCalledIn } from '@nexgile/spec-model/quality-targets'
import { qualitySection, type QualityPlace, type QualitySectionInput } from '@nexgile/spec-editor/quality-section'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { organisationEntries, QUALITY_FLAG } from '../../specs/quality.ts'
import { createBlockSuggestion, suggestionJson } from '../../specs/suggestions.ts'
import { withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentUrl, findVisibleDocument, inOrg } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { QUALITY_OFF, qualityDocument, qualityToolsOn } from './quality-documents.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'
import { checkRoomAtEnd } from './suggest-spec-change.ts'

export const WAITING = 'A suggestion with quality targets waits for a decision in this document, and another one would take the same numbers: ask the person to accept or reject it first.'

const ISSUES: Record<QualityAnswerIssue['problem'], string> = {
  empty: 'has no answer: ask the person',
  too_long: 'is too long',
  not_a_number: 'must be a number, written as digits',
  too_small: 'is below the smallest value',
  too_large: 'is above the largest value',
  not_a_time: 'must be a time of day, such as 22:00',
  marks: 'must not contain { } < or >',
  unknown_entry: 'is not a question of this organisation: use an id from list_quality_questions',
  unknown_blank: 'is not a blank of this question',
  no_sentence: "has no sentence in the document's language",
  no_reason: 'needs a reason',
  twice: 'is answered and called not relevant, or called not relevant twice',
  vague: 'has a vague word',
  not_ears: 'does not read as a requirement with these answers',
  finding: 'does not read as a requirement with these answers',
}

/** The order its parts are suggested in. */
const PARTS: readonly QualityPlace['part'][] = ['section', 'targets', 'system', 'reasons']

export const issueText = (i: QualityAnswerIssue) => `${i.entry}${i.blank ? `, ${i.blank}` : ''}: ${ISSUES[i.problem]}${i.detail ? ` (${i.detail})` : ''}`

export const suggestQualityTargetsTool = defineSpecsTool('suggest_quality_targets', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'suggest_quality_targets')
  if (!qualityToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', QUALITY_OFF, { flag: QUALITY_FLAG })
  const { doc, entries } = await inOrg(deps, ctx, place.org, 'suggest_quality_targets', async (tx) => {
    const visible = await findVisibleDocument(deps, tx, ctx.actor, input.document)
    if (visible?.projectId !== place.projectId) throw new McpToolFailure('not_found', `The document ${input.document} was not found in this chat's project, or you cannot open it.`)
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: visible.projectId, documentId: visible.id })
    return { doc: await qualityDocument(tx, visible.id), entries: await organisationEntries(tx) }
  })
  await checkTurnRules(deps, ctx, { orgId: place.org.id, projectId: place.projectId, action: skillRuleActionOfKind(doc.kind) })

  const { language } = doc
  const names = QUALITY_SYSTEM_NAMES[input.system]
  const parsed = parseRequirementsMd(doc.markdown, { language })
  const answered = answerQuestions(entries, {
    language,
    called: input.called ?? systemCalledIn(parsed) ?? names.called[language],
    targets: input.targets.map((t) => ({ entry: t.question, answers: t.answers, measuredBy: t.measuredBy ?? null })),
    notRelevant: input.notRelevant.map((n) => ({ entry: n.question, reason: n.reason })),
  })
  if (answered.issues.length > 0) throw new McpToolFailure('invalid_input', `Nothing was suggested. ${answered.issues.slice(0, 20).map(issueText).join('; ')}.`)
  const { targets: written } = qualityTargetsOf(doc.markdown, { language, parsed })
  const there = answered.targets.flatMap((t, i) => {
    const same = sameTarget(written, t)
    return same ? [`${input.targets[i]?.question ?? t.name}: ${same.criterionId}`] : []
  })
  if (there.length > 0) throw new McpToolFailure('invalid_input', `Nothing was suggested. The document has ${there.length === 1 ? 'this target' : 'these targets'} already, so leave ${there.length === 1 ? 'it' : 'them'} out: ${there.slice(0, 20).join('; ')}.`)

  const section: QualitySectionInput = { language, idStyle: doc.standard.requirementIds, system: names.name[language], targets: answered.targets, notRelevant: answered.notRelevant }
  // the text is a few hundred bytes a target: about its size, before anything is kept
  checkRoomAtEnd(doc.kind, doc.sizeBytes, JSON.stringify(section))
  const actor = changeActorOf(ctx)
  const env = suggestionsEnvOf(deps)
  const url = documentUrl(deps, place.org.slug, doc.projectKey, doc.specSlug, doc.kind, input.document, doc.name)
  let criteria: Array<{ id: string; text: string; measuredBy: string | null }> = []
  // A document that has the section gets one suggestion for each part of it, its targets first: they are what a waiting
  // suggestion refuses. Each part is placed on the live document when it is written.
  let parts: QualityPlace['part'][] = []
  const suggest = async (part: QualityPlace['part'] | null) => {
    let waiting = false
    const out = await withTurnWrite(
      deps,
      ctx,
      { kind: 'suggestion', documentId: input.document },
      () =>
        createBlockSuggestion(env, actor, place.org.id, input.document, {
          place: (live) => {
            const made = qualitySection(live, doc.kind, part === null ? section : { ...section, targets: part === 'targets' ? section.targets : [], system: part === 'system' ? section.system : null, notRelevant: part === 'reasons' ? section.notRelevant : [] })
            waiting = 'pending' in made
            if ('pending' in made) return null
            if (part === null) {
              parts = PARTS.filter((p) => made.places.some((at) => at.part === p))
              criteria = section.targets.map((t, i) => ({ id: made.criterionIds[i]!, text: t.text, measuredBy: t.measuredBy ?? null }))
            }
            const here = made.places.find((at) => at.part === (part ?? parts[0]))
            return here ? { from: here.at, to: here.at, markdown: here.markdown } : null
          },
          note: input.note,
        }),
      (made) => !('skipped' in made),
    )
    if ('skipped' in out) throw waiting ? new McpToolFailure('needs_person', WAITING) : new McpToolFailure('invalid_input', 'The document changed while the suggestion was written; read it again and retry.')
    const s = suggestionJson(out.row)
    return { id: s.id, status: s.status, url: `${url}?suggestion=${s.id}` }
  }
  const suggestions = [await suggest(null)]
  for (const part of parts.slice(1)) suggestions.push(await suggest(part))
  const text = [
    `Suggested ${answered.targets.length} quality target${answered.targets.length === 1 ? '' : 's'}${answered.notRelevant.length > 0 ? ` and ${answered.notRelevant.length} that ${answered.notRelevant.length === 1 ? 'is' : 'are'} not relevant` : ''}; the document changes once the person accepts: ${suggestions[0]!.url}`,
    ...criteria.map((c) => `- ${c.id} ${c.text}${c.measuredBy ? ` (measured by ${c.measuredBy})` : ' (no proof yet: a test case or a named measurement)'}`),
  ].join('\n')
  return { result: { suggestions, criteria }, text }
})

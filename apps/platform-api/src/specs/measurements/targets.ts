/**
 * IMP-8: targets out of measured values, for the page and for the agent (`suggest_measured_targets`): the value with the margin a
 * person chose, as a requirement that says what is measured today, over which days, with its worst day
 * (`@nexgile/spec-model/measured-targets`).
 *
 * All targets of one call are one suggestion in the requirements document, in its section "Quality targets" (SCP-5), with the
 * next free numbers. Each criterion gets the measurement as its source, which waits with the suggestion and counts once it is
 * accepted (TRC-1). Every target is checked first: one that cannot be made refuses the whole call, so nothing is written in parts.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type MeasuredTargetProblem, type SuggestedMeasuredTargets, type SuggestMeasuredTargetsBody } from '@nexgile/platform-client'
import { qualitySection } from '@nexgile/spec-editor/quality-section'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { hasTarget, kindOfMeasurement, MARGIN_LIMITS, marginUnitOf, measuredTarget, measuredTargetProblems, subjectKey, SYSTEM_WORDS, todayText, type MeasuredTargetText } from '@nexgile/spec-model/measured-targets'
import { measurementKey, type MeasuredSeries } from '@nexgile/spec-model/measurements'
import { ApiError } from '../../http/errors.ts'
import { measurementSource, type SuggestedSources } from '../requirement-sources.ts'
import { createBlockSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { projectWritingStandard, type SavedStandard } from '../templates.ts'
import { readNewest } from './store.ts'

export class MeasuredTargetsRefused extends Error {
  constructor(readonly targets: readonly Refused[]) {
    super('measured_targets_refused')
  }
}
/** `waiting`: a suggestion with quality targets waits in the document, and another would take the same numbers. `changed`: the document did meanwhile. */
export class MeasuredTargetsNotWritten extends Error {
  constructor(readonly reason: 'waiting' | 'changed') {
    super(reason)
  }
}

export interface PlannedTargets {
  documentId: string
  language: SpecLanguage
  standard: SavedStandard
  sizeBytes: number
  /** For a link to the document. */
  projectKey: string
  specSlug: string | null
  targets: Array<MeasuredTargetText & { series: MeasuredSeries; measuredBy: string | null }>
}

type Asked = Pick<SuggestMeasuredTargetsBody, 'documentId' | 'called' | 'targets'>

type Refused = { index: number; problem: MeasuredTargetProblem; detail?: string }

/** The sentence of each target, or why there is none. */
export function writeTargets(input: Pick<Asked, 'called' | 'targets'> & { language: SpecLanguage; measured: (key: string) => MeasuredSeries | undefined; around: readonly MeasuredSeries[] }): { targets: PlannedTargets['targets']; refused: Refused[] } {
  const { language, around } = input
  const refused: Refused[] = []
  const targets: PlannedTargets['targets'] = []
  const named = new Set<string>()
  for (const [index, t] of input.targets.entries()) {
    const key = measurementKey(t.measurement)
    const series = input.measured(key)
    const limits = series && MARGIN_LIMITS[marginUnitOf(series.dimension)]
    if (named.has(key)) refused.push({ index, problem: 'twice' })
    else if (!series || !limits) refused.push({ index, problem: 'not_found' })
    else if (!hasTarget(kindOfMeasurement(series))) refused.push({ index, problem: 'no_target' })
    else if (t.margin < limits.min || t.margin > limits.max) refused.push({ index, problem: 'margin' })
    else {
      const target = measuredTarget({ language, called: input.called ?? SYSTEM_WORDS[language], series, around: around.filter((a) => subjectKey(a.name) === subjectKey(series.name)), margin: t.margin, what: t.what })!
      const problems = measuredTargetProblems(target.text, language)
      if (problems.length > 0) refused.push({ index, problem: 'words', detail: problems.join('; ').slice(0, 300) })
      else targets.push({ ...target, series, measuredBy: t.measuredBy ?? null })
    }
    named.add(key)
  }
  return { targets, refused }
}

/** Names of measurements one project can have beside the ones asked for: when a run starts, on how many records. */
const AROUND = 500

/** The sentences of the targets, checked. The caller has asked whether the person may suggest in the document. */
export async function planTargets(tx: OrgTx, projectId: string, input: Asked): Promise<PlannedTargets> {
  const [doc] = await tx.named('specs.measurements.document')<{ kind: string; markdown: string; sizeBytes: number; projectKey: string; specSlug: string | null }>`
    select d.kind, d.markdown, d.size_bytes::int as "sizeBytes", p.key as "projectKey", s.slug as "specSlug"
    from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${input.documentId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'requirements') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.documentId', message: 'is not a requirements document' }] })
  const standard = await projectWritingStandard(tx, projectId)
  const language = parseRequirementsMd(doc.markdown, { language: standard.language }).language ?? standard.language
  const around = (await readNewest(tx, projectId, { limit: AROUND })).list.map((n) => n.series)
  const asked = await readNewest(tx, projectId, { keys: [...new Set(input.targets.map((t) => measurementKey(t.measurement)))], limit: input.targets.length })
  const byKey = new Map(asked.list.map((n) => [n.series.key, n.series]))

  const { targets, refused } = writeTargets({ language, called: input.called, targets: input.targets, measured: (key) => byKey.get(key), around })
  if (refused.length > 0) throw new MeasuredTargetsRefused(refused)
  return { documentId: input.documentId, language, standard, sizeBytes: doc.sizeBytes, projectKey: doc.projectKey, specSlug: doc.specSlug, targets }
}

/** Writes them as one suggestion, each with its measurement as the source. */
export async function suggestTargets(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, plan: PlannedTargets, note?: string): Promise<SuggestedMeasuredTargets> {
  let ids: string[] = []
  let isWaiting = false
  // the numbers are known once the place is found, in the change that writes the text; the sources are placed after it
  const sources: { items: Array<SuggestedSources['items'][number]>; strict: boolean } = { items: [], strict: true }
  const made = await createBlockSuggestion(env, actor, orgId, plan.documentId, {
    place: (live) => {
      const section = qualitySection(live, 'requirements', { language: plan.language, idStyle: plan.standard.requirementIds, system: null, targets: plan.targets.map(({ name, text, measuredBy }) => ({ name, text, measuredBy })), notRelevant: [] })
      isWaiting = 'pending' in section
      if ('pending' in section) return null
      ids = section.criterionIds
      sources.items = plan.targets.map((t, i) => ({ anchor: ids[i]!, checked: measurementSource(t, todayText(t.series, t.share, plan.language).slice(0, REQUIREMENT_SOURCE_LIMITS.quoteChars)) }))
      const at = section.places.find((p) => p.part === 'section' || p.part === 'targets')
      return at ? { from: at.at, to: at.at, markdown: at.markdown } : null
    },
    ...(note ? { note } : {}),
    sources,
  })
  if ('skipped' in made) throw new MeasuredTargetsNotWritten(isWaiting ? 'waiting' : 'changed')
  return { documentId: plan.documentId, suggestionId: made.row.id, criteria: plan.targets.map((t, i) => ({ id: ids[i]!, measurement: t.series.name, text: t.text })) }
}
